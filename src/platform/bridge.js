// 平台与引擎之间的通话层。消息定义见平台仓 Phase 0 计划「消息标识符定名」。
// 来源校验：只接收允许的平台来源；回复只发给已验证的来源（ready 用 '*' 首播）。
const PLATFORM_ORIGINS = (process.env.PLATFORM_ORIGINS ||
    'http://localhost:5173,http://localhost:8602').split(',');

const EXTENSION_NAMES = {
    pen: '画笔', music: '音乐', translate: '翻译', text2speech: '文字朗读',
    videoSensing: '视频侦测', microbit: 'micro:bit', ev3: 'LEGO EV3',
    boost: 'LEGO BOOST', wedo2: 'WeDo 2.0', gdxfor: 'Go Direct 力与加速度'
};

let platformOrigin = null;
let changedTimer = null;

function post (msg) {
    if (platformOrigin) parent.postMessage(msg, platformOrigin);
}

function getVM () { return window.__PLATFORM_VM || null; }

function countUnrecognized (vm) {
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
}

function skippedExtensionReport () {
    const ids = (window.__PLATFORM_SKIPPED_EXTENSIONS || []).slice();
    return ids.map(id => ({ id, name: EXTENSION_NAMES[id] || '自定义扩展' }));
}

function onMessage (ev) {
    if (!PLATFORM_ORIGINS.includes(ev.origin)) return;
    platformOrigin = ev.origin;
    const vm = getVM();
    const data = ev.data || {};
    if (data.type === 'loadProject' && vm) {
        window.__PLATFORM_SKIPPED_EXTENSIONS = []; // platform: 跳过名单按次报告，不跨载入累积
        vm.loadProject(data.projectJson)
            .then(() => post({
                type: 'loadResult', seq: data.seq, ok: true,
                unrecognizedBlockCount: countUnrecognized(vm),
                skippedExtensions: skippedExtensionReport()
            }))
            .catch(err => post({ type: 'loadResult', seq: data.seq, ok: false, error: String(err) }));
    } else if (data.type === 'requestProject' && vm) {
        post({ type: 'projectPayload', seq: data.seq, projectJson: vm.toJSON() });
    } else if (data.type === 'requestStageSnapshot' && vm) {
        const renderer = vm.runtime && vm.runtime.renderer;
        const canvas = renderer && renderer.canvas;
        if (canvas && renderer) {
            // scratch-render 的 WebGL 上下文没开 preserveDrawingBuffer，帧呈现后缓冲被清空，
            // 直接 toDataURL 读回全透明。正规路径 requestSnapshot 走下一帧 RAF，而窗口被
            // 遮挡时 RAF 暂停、回调停摆；改为手动置脏同步重绘（绕开 draw 的 !dirty 早退），
            // 并在同一任务里读取（呈现前的缓冲仍有效）。
            renderer.dirty = true;
            renderer.draw();
            // alpha:true 下无背景的像素是透明的；铺白底产出不透明 PNG（封面/证据图直接可用）。
            const out = document.createElement('canvas');
            out.width = canvas.width; out.height = canvas.height;
            const g = out.getContext('2d');
            g.fillStyle = '#ffffff';
            g.fillRect(0, 0, out.width, out.height);
            g.drawImage(canvas, 0, 0);
            post({ type: 'stageSnapshot', seq: data.seq, dataUrl: out.toDataURL('image/png') });
        }
    } else if (data.type === 'setAssetHost' && vm) {
        // 验证台专用（第 8/11 项）：生产接线走 GUI assetHost prop（project-fetcher-hoc），
        // 这里走同一 storage 单例的同一方法注入，等价验证素材装载链路。
        const storage = vm.runtime && vm.runtime.storage;
        if (storage && typeof storage.setAssetHost === 'function') {
            storage.setAssetHost(data.host);
            post({ type: 'ack', seq: data.seq, ok: true });
        } else {
            post({ type: 'ack', seq: data.seq, ok: false, error: 'storage 不可用' });
        }
    } else if (data.type === 'registerAsset' && vm) {
        // 验证台专用（第 8 项）：把程序生成的资产注入 storage 内建缓存
        //（与 cacheDefaultProject 同机制，同源零请求），验证代码画形状过素材检查。
        const storage = vm.runtime && vm.runtime.storage;
        if (!storage || !storage.AssetType || !storage.DataFormat || !storage.cache) {
            post({ type: 'ack', seq: data.seq, ok: false, error: 'storage 不可用' });
        } else {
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
                post({ type: 'ack', seq: data.seq, ok: true, assetId: id });
            } catch (e) {
                post({ type: 'ack', seq: data.seq, ok: false, error: String(e) });
            }
        }
    } else if (data.type === 'greenFlag' && vm) {
        // 验证台专用（第 12/13 项）：跑绿旗观察扩展运行与外连。
        try { vm.greenFlag(); post({ type: 'ack', seq: data.seq, ok: true }); }
        catch (e) { post({ type: 'ack', seq: data.seq, ok: false, error: String(e) }); }
    } else if (data.type === 'requestStageSnapshot' && vm) {
        const stage = document.querySelector('[class*="stage_"]');
        const gui = document.querySelector('[class*="gui_stage-and-target-wrapper"]');
        const blocks = document.querySelector('[class*="blocks_blocks"]');
        const rect = el => (el ? (({ width: w, height: h }) => ({ w, h }))(el.getBoundingClientRect()) : null);
        post({ type: 'layoutReport', seq: data.seq, stage: rect(stage), blocksArea: rect(blocks), wrapper: rect(gui) });
    }
}

export function initBridge () {
    window.addEventListener('message', onMessage);
    const notifyReady = () => { parent.postMessage({ type: 'ready' }, '*'); };
    const poll = setInterval(() => {
        if (getVM()) {
            clearInterval(poll);
            getVM().on('PROJECT_CHANGED', () => {
                clearTimeout(changedTimer);
                changedTimer = setTimeout(() => post({ type: 'projectChanged' }), 500);
            });
            notifyReady();
        }
    }, 100);
}
