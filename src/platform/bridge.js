// 平台与引擎之间的通话层。消息定义见平台仓 Phase 0 计划「消息标识符定名」。
// 来源校验：只接收允许的平台来源；回复只发给已验证的来源（ready 用 '*' 首播）。
// 父 → 引擎：loadProject / requestProject / requestStageSnapshot / setAssetHost（生产走 GUI prop）
//   + assetTicket（回带引擎 requestAssetTicket 的 seq，素材上传票，见下方「素材上传票」段）。
// 引擎 → 父：ready / projectPayload / loadResult / stageSnapshot / projectChanged
//   + requestAssetTicket（上传素材前要票，src/lib/storage.js 取用）。
// ready 的含义：VM 已建好，且界面已停在「正在展示作品」。界面启动时自己也在载入默认作品，
// 在那之前把平台的作品载进去，两份会交错；所以 ready 之前平台不要发 loadProject（发了也会等）。
const PLATFORM_ORIGINS = (process.env.PLATFORM_ORIGINS ||
    'http://localhost:5173,http://localhost:8602').split(',');

const EXTENSION_NAMES = {
    pen: '画笔',
    music: '音乐',
    translate: '翻译',
    text2speech: '文字朗读',
    videoSensing: '视频侦测',
    microbit: 'micro:bit',
    ev3: 'LEGO EV3',
    boost: 'LEGO BOOST',
    wedo2: 'WeDo 2.0',
    gdxfor: 'Go Direct 力与加速度'
};

const POLL_MS = 100;
// 等界面空闲的上限：超时就明确回失败，不让一次等不到空闲的载入把后面的请求全堵死。
// 正常使用下界面只会在启动载入默认作品时短暂离开展示态，30 秒是留给慢机器的余量。
const IDLE_WAIT_MS = 30000;
// vm.loadProject 了结之后最多再等这么多个宏任务（见 settleAfterLoad）。实测一两个就安静，上限只为保证一定回结果。
const SETTLE_TURNS = 20;

let platformOrigin = null;
let changedTimer = null;
let loading = false; // 平台载入进行中：这期间 VM 报的「作品变了」是载入本身引起的，不是用户改的
let swallowedChanged = 0; // 载入期间按下不发的次数；载入没能开始时据此补发
let gui = null; // 界面状态闸门（src/platform/gui-load-gate.js），由入口注入；不传 = 没有界面，只看 VM
let loadQueue = Promise.resolve(); // 在途的平台载入；后来的载入与读作品的请求都排在它后面

// 向已验证的平台来源发消息；还没收到过平台消息（来源未验证）时丢弃。
const post = msg => {
    if (platformOrigin) parent.postMessage(msg, platformOrigin);
};

// 用户改了台面上的作品：500ms 内连续的改动合并成一条通知。
const armChanged = () => {
    clearTimeout(changedTimer);
    changedTimer = setTimeout(() => {
        changedTimer = null;
        post({type: 'projectChanged'});
    }, 500);
};

// 载入成功时撤掉攒下的「有改动」通知。载入成功 = 台面上换成了一份没改过的作品，
// 载入之前用户对旧作品的改动不该记到新载入的这份头上。界面自己的口径相同：
// 回到展示态时把「已修改」复位（src/lib/project-fetcher-hoc.jsx）。
// 载入失败、界面原样退回时不撤：那是对仍在台上的旧作品的真实改动。
const dropPendingChanged = () => {
    if (changedTimer === null) return;
    clearTimeout(changedTimer);
    changedTimer = null;
};

// —— 素材上传票（block-assets 上传鉴权）——
// 引擎 iframe 拿不到平台的 Authorization 头（scratch-storage 的上传请求只有 URL 可控），平台又是
// Bearer/票制而非 cookie 制。上传前由平台宿主页面用平台 JWT 换一张仅限 block-assets、短时效的上传票
// （平台仓 POST /block-assets/upload-ticket 签发），引擎把它拼进上传 URL 的 query（src/lib/storage.js）。
// 请求挂 pending 表按 seq 配对，10 秒不回按失败结算（与 ready/loadResult 的既有形状一致）。
// 注意：这是生产通道，不进「验证通道」分支（那支在生产构建里是死代码）。
const assetTicketRequests = new Map();
let assetTicketSeq = 0;
const ASSET_TICKET_TIMEOUT_MS = 10000;

const requestAssetTicket = () => new Promise((resolve, reject) => {
    if (!platformOrigin) {
        reject(new Error('平台来源未验证，无法请求上传票'));
        return;
    }
    assetTicketSeq += 1;
    const seq = assetTicketSeq;
    const timer = setTimeout(() => {
        assetTicketRequests.delete(seq);
        reject(new Error(`上传票响应超时（${ASSET_TICKET_TIMEOUT_MS}ms）`));
    }, ASSET_TICKET_TIMEOUT_MS);
    assetTicketRequests.set(seq, {resolve, reject, timer});
    post({type: 'requestAssetTicket', seq});
});

const getVM = () => window.__PLATFORM_VM || null;

// 引擎可以接活：VM 已建好，界面停在「正在展示作品」。后半句由界面的状态机说话
// （src/reducers/project-state.js）：界面自己载入作品的整段时间里 VM 都在，但这时往里载另一份会两份交错。
const engineReady = () => !!getVM() && (!gui || gui.isReady());

// 每 100ms 看一次条件，成立即继续；超过上限以错误结束。
const waitUntil = (predicate, limitMs) => new Promise((resolve, reject) => {
    let settled = false;
    const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        settle(value);
    };
    const deadline = setTimeout(
        () => finish(reject, new Error(`界面 ${limitMs}ms 内没有空下来（没有回到「正在展示作品」）`)),
        limitMs
    );
    const check = () => {
        if (settled) return;
        if (predicate()) {
            clearTimeout(deadline);
            finish(resolve);
        } else {
            setTimeout(check, POLL_MS);
        }
    };
    check();
});

// 让浏览器先把加载页画出来，再去做会卡住主线程的解析与清场（与界面自己打开作品时的等待相同，
// 见 src/lib/sb-file-uploader-hoc.jsx 的 waitForPaint）。窗口被遮挡时动画帧不会来，100ms 后照常继续。
const waitForPaint = () => new Promise(resolve => {
    requestAnimationFrame(() => setTimeout(resolve));
    setTimeout(resolve, 100);
});

// vm.loadProject 的 promise 了结，不等于 VM 因这次载入报的「作品变了」都报完了。界面收到 VM 的工作区更新后
// 重建 Blockly 工作区（src/containers/blocks.jsx 的 onWorkspaceUpdate），重建排下的删除、新建、移动事件由
// Blockly 延迟一个宏任务才派发回 VM。要载入的作品与工作区里正显示的积木 ID 相同时（同一份作品在同一页面
// 会话里再载一次，例如「恢复到已存版本」），VM 会把刚装好的积木删了重建，报十几次「作品变了」。
// 这一批已知来源由补丁 0006 在源头去掉（重建这一程的事件不再派发回 VM）；这里接着按住、让出宏任务，
// 直到有一整个宏任务里 VM 没再报，是为界面重建工作区可能带出的其他迟到通知留的防线。
const settleAfterLoad = async () => {
    for (let turn = 0; turn < SETTLE_TURNS; turn++) {
        const seen = swallowedChanged;
        await new Promise(resolve => setTimeout(resolve, 0));
        if (swallowedChanged === seen) return;
    }
};

// 排到在途载入之后执行，并让链保持「已完成」：任务自己负责把错误变成回复，链上任何一环都不拒绝。
const afterCurrentLoads = task => {
    const result = loadQueue.then(task);
    loadQueue = result.catch(() => {});
    return result;
};

const countUnrecognized = vm => {
    // 引擎口径：opcode 未登记进 runtime 原语表的积木数（vm.runtime._primitives）。
    // 两个登记口径以外的合法形态不算未识别：帽子积木登记在 _hats；shadow=true 的是
    // 输入占位（text/math_number 等），sb3 反序列化会把内联输入物化成 shadow 块。
    // 若钉死版本上 _primitives 不可用，改用同义的登记表并把结论记进验证报告第 6 行。
    const registered = vm.runtime && vm.runtime._primitives ? Object.keys(vm.runtime._primitives) : null;
    if (!registered) return -1; // 报不出来：按设计第 288 行的替代办法办
    const set = new Set(registered);
    const hats = new Set(vm.runtime && vm.runtime._hats ? Object.keys(vm.runtime._hats) : []);
    let n = 0;
    for (const target of vm.runtime.targets || []) {
        const container = target.blocks;
        if (!container || !container._blocks) continue;
        for (const id of Object.keys(container._blocks)) {
            const block = container._blocks[id];
            if (!block || !block.opcode || block.shadow) continue;
            if (set.has(block.opcode) || hats.has(block.opcode)) continue;
            n++;
        }
    }
    return n;
};

const skippedExtensionReport = () => {
    const ids = (window.__PLATFORM_SKIPPED_EXTENSIONS || []).slice();
    return ids.map(id => ({
        id,
        name: EXTENSION_NAMES[id] || '自定义扩展'
    }));
};

// —— 验证通道 ——
// 只给验证台用，不进生产包：NODE_ENV 由构建期内联成字面量，生产构建下这段连同
// handleValidationMessage 整体是死代码，压缩器直接摇掉（validation/check-build.mjs 查产物）。
// 生产接线另走正路：素材宿主走 GUI assetHost prop（platform-entry.jsx），默认作品素材进内建缓存。
const ack = (seq, ok, extra) => {
    post(Object.assign({type: 'ack', seq, ok}, extra || {}));
};

// 验证台专用（云变量项）：VM 的云设备有没有挂着连接。挂了连接才可能连到云服务器。
const cloudStateReport = vm => {
    const cloud = vm.runtime && vm.runtime.ioDevices && vm.runtime.ioDevices.cloud;
    const provider = cloud ? cloud.provider : null;
    return {
        connected: !!(provider && provider.connection),
        cloudVariables: typeof vm.runtime.getNumberOfCloudVariables === 'function' ?
            vm.runtime.getNumberOfCloudVariables() : null
    };
};

// 验证台专用（云变量项）：打开「建立一个变量」对话框，读出里面的控件，再点「取消」关掉。
// 合格的样子：一个名字输入框、两个适用范围单选，没有复选框（对话框里的复选框只可能是「云变量」选项）。
// 对话框只能从界面打开（积木库出料口里的按钮），所以照用户点的顺序发鼠标事件。
const VARIABLES_CATEGORY = '.scratchCategoryMenuItem.scratchCategoryId-variables';
const SELECTED_CATEGORY = '.scratchCategoryMenuItem.categorySelected';
const NEW_VARIABLE_BUTTON = '建立一个变量';
const DIALOG_CANCEL = '取消';
const DIALOG_OPEN = '.ReactModal__Overlay';
const UI_SETTLE_MS = 500; // 出料口重绘、对话框出现与消失都在几百毫秒内
const clickLikeUser = el => {
    const {left, top, width, height} = el.getBoundingClientRect();
    const init = {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: left + (width / 2),
        clientY: top + (height / 2),
        button: 0
    };
    el.dispatchEvent(new window.MouseEvent('mousedown', Object.assign({buttons: 1}, init)));
    el.dispatchEvent(new window.MouseEvent('mouseup', init));
    el.dispatchEvent(new window.MouseEvent('click', init));
};
const settleUI = () => new Promise(resolve => setTimeout(resolve, UI_SETTLE_MS));

const probeNewVariableDialog = async () => {
    if (document.querySelector(DIALOG_OPEN)) throw new Error('已有对话框打开，先关掉再测');
    const category = document.querySelector(VARIABLES_CATEGORY);
    if (!category) throw new Error('工具箱里没有「变量」类别（界面不在积木页签）');
    // 测完把原来选中的类别点回去，界面恢复原样
    const previouslySelected = document.querySelector(SELECTED_CATEGORY);
    const clickBack = previouslySelected && previouslySelected !== category ? previouslySelected : null;
    clickLikeUser(category);
    await settleUI();
    const button = [...document.querySelectorAll('.blocklyFlyoutButton')]
        .find(el => (el.textContent || '').includes(NEW_VARIABLE_BUTTON));
    if (!button) throw new Error('「变量」类别的出料口里找不到「建立一个变量」按钮');
    clickLikeUser(button);
    await settleUI();
    const dialog = document.querySelector(`${DIALOG_OPEN} .ReactModal__Content`);
    if (!dialog) throw new Error('点了「建立一个变量」没有出现对话框');
    const inputs = [...dialog.querySelectorAll('input')];
    const report = {
        text: (dialog.innerText || '').replace(/\s+/g, ' ').trim(),
        inputTypes: inputs.map(input => input.type),
        checkboxCount: inputs.filter(input => input.type === 'checkbox').length
    };
    const cancel = [...dialog.querySelectorAll('button')]
        .find(el => (el.innerText || '').trim() === DIALOG_CANCEL);
    if (!cancel) throw new Error('对话框里找不到「取消」按钮');
    cancel.click();
    await settleUI();
    if (document.querySelector(DIALOG_OPEN)) throw new Error('点了「取消」对话框还在');
    if (clickBack) clickLikeUser(clickBack);
    return report;
};

const handleValidationMessage = (data, vm) => {
    if (data.type === 'setAssetHost' && vm) {
        // 验证台专用（第 8/11 项）：走 storage 单例的同一方法注入，等价验证素材装载链路。
        const storage = vm.runtime && vm.runtime.storage;
        if (storage && typeof storage.setAssetHost === 'function') {
            storage.setAssetHost(data.host);
            ack(data.seq, true);
        } else {
            ack(data.seq, false, {error: 'storage 不可用'});
        }
    } else if (data.type === 'registerAsset' && vm) {
        // 验证台专用（第 8 项）：把程序生成的资产注入 storage 内建缓存
        // （与 cacheDefaultProject 同机制，同源零请求），验证代码画形状过素材检查。
        const storage = vm.runtime && vm.runtime.storage;
        if (storage && storage.AssetType && storage.DataFormat && storage.cache) {
            try {
                const bin = atob(data.dataBase64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                const id = storage.cache(
                    storage.AssetType[data.assetType],
                    storage.DataFormat[data.dataFormat],
                    bytes,
                    data.assetId
                );
                ack(data.seq, true, {assetId: id});
            } catch (e) {
                ack(data.seq, false, {error: String(e)});
            }
        } else {
            ack(data.seq, false, {error: 'storage 不可用'});
        }
    } else if (data.type === 'greenFlag' && vm) {
        // 验证台专用（第 12/13 项）：跑绿旗观察扩展运行与外连。
        try {
            vm.greenFlag();
            ack(data.seq, true);
        } catch (e) {
            ack(data.seq, false, {error: String(e)});
        }
    } else if (data.type === 'cloudState' && vm) {
        // 验证台专用（云变量项）：云设备有没有挂连接、台上有几个云变量。
        ack(data.seq, true, cloudStateReport(vm));
    } else if (data.type === 'probeNewVariableDialog') {
        // 验证台专用（云变量项）：「建立一个变量」对话框里有哪些控件。
        probeNewVariableDialog()
            .then(report => ack(data.seq, true, report),
                err => ack(data.seq, false, {error: (err && err.message) || String(err)}));
    } else if (data.type === 'layoutProbe') {
        // 验证台专用（第 5 项）：舞台画布与积木区的实际尺寸。不依赖 VM 是否就绪。
        const canvas = vm && vm.runtime && vm.runtime.renderer && vm.runtime.renderer.canvas;
        const stageEl = document.querySelector('[class*="stage_"]');
        const wrapperEl = document.querySelector('[class*="gui_stage-and-target-wrapper"]');
        const blocks = document.querySelector('[class*="blocks_blocks"]');
        const rect = el => {
            if (el) {
                const {width, height} = el.getBoundingClientRect();
                return {w: width, h: height};
            }
            return null;
        };
        // 视口与文档尺寸一并报：文档比视口大就是内容装不下。引擎页不滚动，装不下的部分是被裁掉而不是出滚动条，
        // 所以舞台与外框的下沿（相对引擎视口）也要报，和视口高度比。
        const doc = document.documentElement;
        const bottom = el => (el ? el.getBoundingClientRect().bottom : null);
        post({
            type: 'layoutReport',
            seq: data.seq,
            stage: rect(stageEl || canvas),
            canvas: rect(canvas),
            blocksArea: rect(blocks),
            wrapper: rect(wrapperEl),
            viewport: {
                w: window.innerWidth,
                h: window.innerHeight,
                scrollW: doc ? doc.scrollWidth : null,
                scrollH: doc ? doc.scrollHeight : null
            },
            edges: {
                stage: bottom(stageEl || canvas),
                wrapper: bottom(wrapperEl)
            }
        });
    }
};

// 手动置脏同步重绘舞台，并把当前帧读成不透明 PNG 的 data URL；渲染器还没建好时返回 null。
const stageSnapshot = () => {
    const renderer = getVM().runtime && getVM().runtime.renderer;
    const canvas = renderer && renderer.canvas;
    if (!canvas || !renderer) return null;
    // scratch-render 的 WebGL 上下文没开 preserveDrawingBuffer，帧呈现后缓冲被清空，
    // 直接 toDataURL 读回全透明。正规路径 requestSnapshot 走下一帧 RAF，而窗口被
    // 遮挡时 RAF 暂停、回调停摆；改为手动置脏同步重绘（绕开 draw 的 !dirty 早退），
    // 并在同一任务里读取（呈现前的缓冲仍有效）。
    renderer.dirty = true;
    renderer.draw();
    // alpha:true 下无背景的像素是透明的；铺白底产出不透明 PNG（封面/证据图直接可用）。
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const g = out.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(canvas, 0, 0);
    return out.toDataURL('image/png');
};

// 平台载入一份作品：等引擎可以接活 → 让界面进入载入态 → 清场前先发布「没有编辑目标」→ vm.loadProject。
// 中间两步是给界面看的，缺一不可：
// • 不进载入态：加载页不盖上来，载入期间编辑器还能点，会往正在装载的作品里加角色、
//   往已销毁的角色上拖积木。
// • 不先发布「没有编辑目标」：造型/背景页签里的画图编辑器还挂着（加载页只是盖在上面，编辑器不卸载）。
//   清场时字体管理器发变更事件，它同步重渲染去读已销毁角色的造型，报 TypeError。
//   先发布一次，页签因「没有编辑目标」不渲染，编辑器在清场之前就卸载了。
const runLoad = async data => {
    try {
        await waitUntil(engineReady, IDLE_WAIT_MS);
    } catch (err) {
        return {ok: false, error: err.message || String(err)};
    }
    const vm = getVM();
    const gate = gui;
    if (gate && !gate.begin()) {
        return {ok: false, error: '界面正在载入别的作品，这次载入没有开始'};
    }

    let result;
    let previousTarget = null;
    // 载入本身会让 VM 一路报「作品变了」：装积木时每块都报一次（scratch-vm 的 Blocks.createBlock），
    // 作品里角色重名时 VM 给它们改名也报。这些都不是用户改的。载入慢的时候防抖窗口等不到载入结束
    // 就到点，所以当场按下，不靠事后撤。
    loading = true;
    swallowedChanged = 0;
    try {
        await waitForPaint();
        previousTarget = vm.editingTarget || null;
        vm.editingTarget = null;
        vm.emitTargetsUpdate(false /* 不触发 projectChanged */);
        window.__PLATFORM_SKIPPED_EXTENSIONS = []; // platform: 跳过名单按次报告，不跨载入累积
        await vm.loadProject(data.projectJson);
        result = {
            ok: true,
            unrecognizedBlockCount: countUnrecognized(vm),
            skippedExtensions: skippedExtensionReport()
        };
    } catch (err) {
        result = {ok: false, error: String(err)};
    }
    await settleAfterLoad();
    loading = false;

    // 载入在清场之前就失败了（多半是校验没过）：原来的角色都还在。把编辑目标还回去、
    // 让界面原样退回载入之前，用户看到的仍是载入前的那份作品，停在同一页签。
    const intact = !!previousTarget && !result.ok && vm.runtime.targets.includes(previousTarget);
    if (intact) {
        vm.editingTarget = previousTarget;
        vm.emitTargetsUpdate(false);
    }
    if (gate) {
        if (intact) {
            gate.abort();
        } else {
            gate.end(result.ok);
        }
    }
    // 作品没换成：载入期间按下的通知不能丢，台上的旧作品可能真的变了。
    if (intact && swallowedChanged) armChanged();
    if (result.ok) dropPendingChanged();
    return result;
};

// 每条 loadProject 恰好回一条 loadResult，成败都回。
const loadProject = async data => {
    let result;
    try {
        result = await runLoad(data);
    } catch (err) {
        // 走到这里说明是通话层或界面这一侧出了错，不是作品的问题：打出来便于排查。
        console.error('platform: 载入流程出错', err);
        result = {ok: false, error: String(err)};
    }
    post(Object.assign({type: 'loadResult', seq: data.seq}, result));
};

const onMessage = ev => {
    if (!PLATFORM_ORIGINS.includes(ev.origin)) return;
    platformOrigin = ev.origin;
    const data = ev.data || {};
    if (data.type === 'loadProject') {
        // 一次只载一份。vm.loadProject 没有并发保护（先清场，装完素材再把角色追加进运行时），
        // 两份交错会把两套角色留在台上，或者让平台这份被悄悄盖掉。
        afterCurrentLoads(() => loadProject(data));
    } else if (data.type === 'assetTicket') {
        // 平台回的上传票（对应 requestAssetTicket 的 seq）：结算挂起的请求；成败都回——
        // 失败回 ticket:null，取票方立即报「平台没有返回上传票」，不必等超时。
        const entry = assetTicketRequests.get(data.seq);
        if (entry) {
            assetTicketRequests.delete(data.seq);
            clearTimeout(entry.timer);
            entry.resolve(typeof data.ticket === 'string' && data.ticket ? data.ticket : null);
        }
    } else if (data.type === 'requestProject' && getVM()) {
        // 读作品的请求同样排在在途载入之后：清场到一半的 VM 存下来是一份空作品。
        // vm.toJSON() 返回 JSON 字符串（sb3.serialize 再 stringify），而通话层契约是作品对象
        // （平台侧 isValidProject 验 targets 数组、后端 apply-ops 直接改对象）：parse 后再回。
        afterCurrentLoads(() =>
            post({type: 'projectPayload', seq: data.seq, projectJson: JSON.parse(getVM().toJSON())})
        );
    } else if (data.type === 'requestStageSnapshot' && getVM()) {
        afterCurrentLoads(() => {
            // 成败都回（终审 T9-③）：渲染器未建好/截图失败回 dataUrl:null，
            // 父侧立即收 null，不再白等 15s 超时兜底。
            post({type: 'stageSnapshot', seq: data.seq, dataUrl: stageSnapshot() || null});
        });
    } else if (data.type === 'requestStageSnapshot') {
        // VM 还没建好同样回 null 包（对称契约：快照请求必有回包）。
        post({type: 'stageSnapshot', seq: data.seq, dataUrl: null});
    } else if (process.env.NODE_ENV !== 'production') {
        handleValidationMessage(data, getVM());
    }
};

// gui：界面状态闸门（src/platform/gui-load-gate.js），由入口注入。
const initBridge = options => {
    gui = (options && options.gui) || null;
    window.addEventListener('message', onMessage);
    const notifyReady = () => {
        parent.postMessage({type: 'ready'}, '*');
    };
    const poll = setInterval(() => {
        if (engineReady()) {
            clearInterval(poll);
            getVM().on('PROJECT_CHANGED', () => {
                if (loading) {
                    swallowedChanged++;
                    return;
                }
                armChanged();
            });
            notifyReady();
        }
    }, POLL_MS);
};

export {initBridge, requestAssetTicket};
