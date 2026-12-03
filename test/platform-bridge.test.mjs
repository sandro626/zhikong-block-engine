import {test, afterEach, mock} from 'node:test';
import assert from 'node:assert/strict';

const ORIGIN = 'http://localhost:8602';
let caseNo = 0;

// 轮询定时器手写：Node v23.11 的 mock.timers 有缺陷——interval 在自己的回调里
// clearInterval 之后，后续 tick 仍会触发它（浏览器不会）。「ready 只广播一次」靠的
// 正是 clearInterval，所以这里给一个语义正确的假 interval；等待与防抖用的 setTimeout 走 mock。
let intervals = [];
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;
const realRequestAnimationFrame = globalThis.requestAnimationFrame;

function installIntervalFake () {
    intervals = [];
    globalThis.setInterval = fn => {
        const id = {fn, cleared: false};
        intervals.push(id);
        return id;
    };
    globalThis.clearInterval = id => {
        if (id) id.cleared = true;
    };
}

function runIntervals () {
    for (const id of intervals.slice()) {
        if (!id.cleared) id.fn();
    }
}

// 假浏览器：bridge.js 只用到 window / parent / document / atob / 定时器 / 动画帧
// dom 给了的话，界面元素改由它提供（随查询时的界面状态变化），并装上一个假 MouseEvent。
function installBrowser (elements, dom) {
    const listeners = [];
    const sent = [];
    const makeCanvas = () => ({
        width: 480,
        height: 360,
        getContext: () => ({
            fillRect () {},
            drawImage () {}
        }),
        getBoundingClientRect: () => ({width: 480, height: 360}),
        toDataURL: () => 'data:image/png;base64,AAA'
    });
    globalThis.window = {
        addEventListener: (type, fn) => {
            assert.equal(type, 'message');
            listeners.push(fn);
        },
        deliver: (origin, data) => listeners.forEach(fn => fn({origin, data})),
        innerWidth: 1280,
        innerHeight: 650
    };
    if (dom) window.MouseEvent = dom.MouseEvent;
    globalThis.parent = {
        postMessage: (msg, target) => sent.push({msg, target})
    };
    globalThis.document = {
        createElement: makeCanvas,
        querySelector: sel => (dom ? dom.elements()[sel] : elements[sel]) || null,
        querySelectorAll: sel => (dom ? dom.lists(sel) : []),
        documentElement: {scrollWidth: 1280, scrollHeight: 652}
    };
    // 「等画面画出来」用的是动画帧；这里直接排到定时器里，推进假时钟就能过。
    globalThis.requestAnimationFrame = fn => setTimeout(fn);
    return {sent, makeCanvas, deliver: window.deliver};
}

function makeVM (canvas, log) {
    const vm = {
        flags: 0,
        editingTarget: {id: 'role-1'},
        loads: [], // 每次 loadProject 收到的参数与当时 VM 认为的编辑目标
        loadImpl: null, // 测试里换成挂起或失败的实现
        runtime: {
            _primitives: {motion_movesteps: () => {}},
            _hats: {event_whenflagclicked: () => {}},
            targets: [],
            storage: {
                setAssetHost: host => {
                    vm.host = host;
                },
                AssetType: {ImageVector: 'ImageVector'},
                DataFormat: {SVG: 'SVG'},
                cache: (type, format, bytes, id) => id
            },
            renderer: {
                canvas,
                dirty: false,
                draw: () => {}
            }
        },
        emitTargetsUpdate: triggerProjectChange => {
            vm.targetUpdates = (vm.targetUpdates || 0) + 1;
            vm.lastTriggerProjectChange = triggerProjectChange;
            log.push('targetsUpdate');
        },
        loadProject: json => {
            log.push('load');
            vm.loads.push({json, editingTarget: vm.editingTarget});
            vm.loaded = json;
            return vm.loadImpl ? vm.loadImpl(json) : Promise.resolve();
        },
        toJSON: () => {
            vm.toJsonCalls = (vm.toJsonCalls || 0) + 1;
            return '{"targets":[]}';
        },
        on: (name, fn) => {
            assert.equal(name, 'PROJECT_CHANGED');
            vm.changed = fn;
        },
        greenFlag: () => {
            vm.flags++;
        }
    };
    vm.runtime.targets = [vm.editingTarget];
    return vm;
}

// 让载入失败，并且像真的 clear() 那样已经清了场：角色清空、编辑目标置空、发布一次目标更新
function failAfterClear (vm) {
    vm.loadImpl = () => {
        vm.runtime.targets = [];
        vm.editingTarget = null;
        vm.emitTargetsUpdate(false);
        return Promise.reject(new Error('deserialize blew up'));
    };
    return vm;
}

// 假的界面闸门：记录调用顺序，ready 由测试拨动
function makeGate (log, {ready = true} = {}) {
    const gate = {
        ready,
        beginResult: true,
        begins: 0,
        isReady: () => gate.ready,
        begin: () => {
            log.push('begin');
            gate.begins++;
            return gate.beginResult;
        },
        end: success => {
            log.push(`end:${success}`);
        },
        abort: () => {
            log.push('abort');
        }
    };
    return gate;
}

// 假界面（云变量项用）：工具箱的两个类别、「变量」类别出料口里的按钮、对话框，各自对点击怎么反应。
// withCheckbox 为 true 时对话框里多一个「云变量」复选框（上游默认的样子）。
function makeDialogUI ({withCheckbox = false, cancelCloses = true, dialogOpen = false} = {}) {
    const ui = {selected: 'motion', dialog: dialogOpen ? {} : null, flyout: [], clicks: []};
    const element = (name, onClick, text) => {
        const el = {
            textContent: text || '',
            innerText: text || '',
            getBoundingClientRect: () => ({left: 10, top: 10, width: 60, height: 40})
        };
        el.click = () => {
            ui.clicks.push(name);
            if (onClick) onClick();
        };
        // clickLikeUser 发的是 mousedown / mouseup / click 三连，界面在最后一下才反应
        el.dispatchEvent = e => {
            if (e.type === 'click') el.click();
            return true;
        };
        return el;
    };
    const makeDialog = () => {
        const inputs = [{type: 'text'}, {type: 'radio'}, {type: 'radio'}];
        if (withCheckbox) inputs.push({type: 'checkbox'});
        const cancel = element('button:cancel', cancelCloses ? () => {
            ui.dialog = null;
        } : null, '取消');
        return {
            innerText: '新建变量 新变量名： 取消确定',
            querySelectorAll: sel => (sel === 'input' ? inputs : (sel === 'button' ? [cancel] : []))
        };
    };
    const categories = {};
    for (const id of ['motion', 'variables']) {
        categories[id] = element(`category:${id}`, () => {
            ui.selected = id;
            ui.flyout = id === 'variables' ? [element('button:new-variable', () => {
                ui.dialog = makeDialog();
            }, '建立一个变量')] : [];
        });
    }
    const overlay = {};
    return {
        ui,
        dom: {
            MouseEvent: class {
                constructor (type, init) {
                    this.type = type;
                    Object.assign(this, init);
                }
            },
            // 界面元素随状态变：对话框没开就是没有，选中的类别是哪一个
            elements: () => ({
                '.ReactModal__Overlay': ui.dialog ? overlay : null,
                '.ReactModal__Overlay .ReactModal__Content': ui.dialog,
                '.scratchCategoryMenuItem.scratchCategoryId-variables': categories.variables,
                '.scratchCategoryMenuItem.categorySelected': categories[ui.selected]
            }),
            lists: sel => (sel === '.blocklyFlyoutButton' ? ui.flyout : [])
        }
    };
}

// 探针每等一次界面反应要 500ms 假时钟：发消息后把时钟拨到回复为止
async function drainUntilAck (ctx, type) {
    ctx.fire(ORIGIN, {type, seq: 7});
    for (let i = 0; i < 10 && !ctx.sent.some(m => m.msg.type === 'ack'); i++) await ctx.settle();
}

async function boot ({prod = false, elements = {}, vmReady = true, gui = 'default', ready = true, dom = null} = {}) {
    mock.timers.enable({apis: ['setTimeout']});
    installIntervalFake();
    const browser = installBrowser(elements, dom);
    const log = []; // 闸门与 VM 的调用都记在这里，断言先后顺序
    process.env.NODE_ENV = prod ? 'production' : 'test';
    const {initBridge, requestAssetTicket} = await import(`../src/platform/bridge.js?case=${++caseNo}`);
    const vm = makeVM(browser.makeCanvas(), log);
    const gate = gui === 'default' ? makeGate(log, {ready}) : gui;
    if (vmReady) window.__PLATFORM_VM = vm;
    initBridge(gate ? {gui: gate} : undefined);
    runIntervals();
    // 每轮先排空微任务，再把假时钟拨 100ms（载入前的「等画面」与就绪轮询都靠它走完）
    const settle = async () => {
        for (let i = 0; i < 4; i++) {
            await new Promise(resolve => setImmediate(resolve));
            mock.timers.tick(100);
        }
    };
    const deliver = async (type, payload) => {
        browser.deliver(ORIGIN, Object.assign({type, seq: 7}, payload));
        await settle();
    };
    return {vm, gate, log, sent: browser.sent, deliver, settle, fire: browser.deliver, requestAssetTicket};
}

afterEach(() => {
    mock.timers.reset();
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
    globalThis.requestAnimationFrame = realRequestAnimationFrame;
});

test('ready：VM 出现前不广播；出现后向任意来源广播且只广播一次', async () => {
    const {vm, sent} = await boot({vmReady: false});
    runIntervals();
    assert.equal(sent.length, 0);
    window.__PLATFORM_VM = vm;
    runIntervals();
    runIntervals();
    runIntervals();
    assert.deepEqual(sent, [{msg: {type: 'ready'}, target: '*'}]);
});

test('ready：VM 已建好但界面还在启动载入时不广播；界面进入展示态后才广播，且只广播一次', async () => {
    const {gate, sent} = await boot({ready: false});
    runIntervals();
    runIntervals();
    assert.equal(sent.length, 0);
    gate.ready = true;
    runIntervals();
    runIntervals();
    assert.deepEqual(sent, [{msg: {type: 'ready'}, target: '*'}]);
});

test('非白名单来源的消息一律忽略，不回复', async () => {
    const {vm, sent, settle} = await boot();
    window.deliver('https://evil.example', {type: 'greenFlag', seq: 8});
    await settle();
    assert.equal(vm.flags, 0);
    assert.equal(sent.length, 1); // 只有 ready
});

test('来源白名单：来源不在 PLATFORM_ORIGINS 里时，连生产通道也不理', async () => {
    const {vm, sent, settle} = await boot();
    window.deliver('http://localhost:9999', {type: 'loadProject', seq: 8, projectJson: {targets: [{}]}});
    await settle();
    assert.equal(vm.loads.length, 0);
    assert.equal(sent.length, 1);
});

test('loadProject → loadResult（带未识别积木数与跳过名单）', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.deepEqual(vm.loads.map(load => load.json), [{targets: []}]);
    const reply = sent.find(m => m.msg.type === 'loadResult');
    assert.equal(reply.target, ORIGIN);
    assert.deepEqual(reply.msg, {
        type: 'loadResult', seq: 7, ok: true, unrecognizedBlockCount: 0, skippedExtensions: []
    });
});

test('loadProject：先让界面进入载入态，再发布「没有编辑目标」并清场载入；成功后退出载入态', async () => {
    const {vm, log, deliver} = await boot();
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.deepEqual(log, ['begin', 'targetsUpdate', 'load', 'end:true']);
    // 调 vm.loadProject 的那一刻编辑目标已是空的：订阅了目标更新的界面组件（造型页签里的画图编辑器）
    // 在这一步同步重渲染并卸载，清场时不再有组件去读已销毁角色的造型。
    assert.equal(vm.loads[0].editingTarget, null);
    assert.equal(vm.lastTriggerProjectChange, false);
});

test('loadProject 失败且 VM 没被清场（校验没过）：还原编辑目标，界面原样退回载入之前，回 ok:false', async () => {
    const {vm, gate, log, sent, deliver} = await boot();
    vm.loadImpl = () => Promise.reject(new Error('bad project'));
    await deliver('loadProject', {projectJson: {}});
    const reply = sent.find(m => m.msg.type === 'loadResult');
    assert.deepEqual(reply.msg, {type: 'loadResult', seq: 7, ok: false, error: 'Error: bad project'});
    // 原来的角色还在：先把编辑目标还原，再让界面原样退回（abort 而不是 end：页签也留在原来的地方）
    assert.deepEqual(log, ['begin', 'targetsUpdate', 'load', 'targetsUpdate', 'abort']);
    assert.equal(vm.editingTarget, vm.runtime.targets[0]);
});

test('loadProject 失败且 VM 已被清场：没有可还原的目标，界面照常以失败退出载入态', async () => {
    const {vm, gate, log, sent, deliver} = await boot();
    failAfterClear(vm);
    await deliver('loadProject', {projectJson: {}});
    const reply = sent.find(m => m.msg.type === 'loadResult');
    assert.equal(reply.msg.ok, false);
    assert.equal(reply.msg.error, 'Error: deserialize blew up');
    // 一次是通话层清场前发布的，一次是 VM 的 clear() 自己发布的；没有第三次。
    // VM 已经空了，没有可还原的东西：按「载入结束」退出载入态
    assert.deepEqual(log, ['begin', 'targetsUpdate', 'load', 'targetsUpdate', 'end:false']);
    assert.equal(vm.editingTarget, null);
    assert.equal(gate.begins, 1);
});

test('界面进不了载入态：不动 VM，回 ok:false', async () => {
    const {vm, gate, log, sent, deliver} = await boot();
    gate.beginResult = false;
    await deliver('loadProject', {projectJson: {targets: []}});
    const reply = sent.find(m => m.msg.type === 'loadResult');
    assert.equal(reply.msg.ok, false);
    assert.match(reply.msg.error, /载入别的作品/);
    assert.equal(vm.loads.length, 0);
    assert.equal(vm.targetUpdates, undefined);
    assert.deepEqual(log, ['begin']); // 收尾归闸门自己：这里没有 end
});

test('排队：前一次没出结果前后一次不动 VM；两次结果按先后回复，最终是后一次', async () => {
    const {vm, gate, log, sent, deliver, settle} = await boot();
    const pending = [];
    vm.loadImpl = () => new Promise(resolve => pending.push(resolve));
    // 同一拍连发两次（seq 不同，便于对号）
    window.deliver(ORIGIN, {type: 'loadProject', seq: 11, projectJson: {name: '甲'}});
    window.deliver(ORIGIN, {type: 'loadProject', seq: 12, projectJson: {name: '乙'}});
    await settle();
    assert.deepEqual(vm.loads.map(load => load.json.name), ['甲']);
    assert.equal(gate.begins, 1);
    assert.deepEqual(log, ['begin', 'targetsUpdate', 'load']);

    pending.shift()(); // 甲出结果
    await settle();
    assert.deepEqual(vm.loads.map(load => load.json.name), ['甲', '乙']);
    assert.deepEqual(log, [
        'begin', 'targetsUpdate', 'load', 'end:true',
        'begin', 'targetsUpdate', 'load'
    ]);
    assert.deepEqual(sent.filter(m => m.msg.type === 'loadResult').map(m => [m.msg.seq, m.msg.ok]), [[11, true]]);

    pending.shift()(); // 乙出结果
    await settle();
    assert.deepEqual(log, [
        'begin', 'targetsUpdate', 'load', 'end:true',
        'begin', 'targetsUpdate', 'load', 'end:true'
    ]);
    assert.deepEqual(sent.filter(m => m.msg.type === 'loadResult').map(m => [m.msg.seq, m.msg.ok]), [
        [11, true], [12, true]
    ]);
});

test('界面忙时收到 loadProject：等界面空闲再载入', async () => {
    const {vm, gate, deliver, settle} = await boot();
    gate.ready = false; // 例如界面自己正在载入默认作品
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.equal(vm.loads.length, 0);
    assert.equal(gate.begins, 0);
    gate.ready = true;
    await settle();
    assert.equal(vm.loads.length, 1);
    assert.equal(gate.begins, 1);
});

test('界面一直不空闲：超时回 ok:false，并且不堵住后面的请求', async () => {
    const {vm, gate, sent, deliver, settle} = await boot();
    gate.ready = false;
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.equal(sent.filter(m => m.msg.type === 'loadResult').length, 0);
    for (let i = 0; i < 80; i++) await settle(); // 80 × 400ms = 32 秒（假时钟）
    const reply = sent.find(m => m.msg.type === 'loadResult');
    assert.equal(reply.msg.ok, false);
    assert.match(reply.msg.error, /30000/);
    assert.equal(vm.loads.length, 0);

    gate.ready = true;
    await deliver('requestProject');
    assert.ok(sent.some(m => m.msg.type === 'projectPayload'));
});

test('requestProject / requestStageSnapshot 排在在途载入之后，不读清场到一半的 VM', async () => {
    const {vm, sent, deliver, settle} = await boot();
    let finishLoad = null;
    vm.loadImpl = () => new Promise(resolve => {
        finishLoad = resolve;
    });
    await deliver('loadProject', {projectJson: {targets: [{name: '新'}]}});
    await deliver('requestProject');
    await deliver('requestStageSnapshot');
    assert.equal(vm.toJsonCalls, undefined, '载入没出结果前不该读 VM');
    assert.deepEqual(sent.map(m => m.msg.type), ['ready']);

    finishLoad();
    await settle();
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'loadResult', 'projectPayload', 'stageSnapshot']);
});

test('快照拿不到也回包（终审 T9-③）：渲染器未建好与无 VM 都立即回 dataUrl:null', async () => {
    const {vm, sent, deliver} = await boot();
    vm.runtime.renderer = null; // 引擎已就绪但舞台渲染器还没建好（真实失效模式）
    await deliver('requestStageSnapshot', {seq: 21});
    window.__PLATFORM_VM = null; // 更极端：连 VM 都没有
    await deliver('requestStageSnapshot', {seq: 22});
    assert.deepEqual(sent.filter(m => m.msg.type === 'stageSnapshot').map(m => m.msg), [
        {type: 'stageSnapshot', seq: 21, dataUrl: null},
        {type: 'stageSnapshot', seq: 22, dataUrl: null}
    ]);
});

test('没有界面闸门（独立运行）：ready 与载入只看 VM，不进也不退载入态', async () => {
    const {vm, log, sent, deliver} = await boot({gui: null, ready: false});
    assert.deepEqual(sent.map(m => m.msg.type), ['ready']);
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.equal(vm.loads.length, 1);
    assert.deepEqual(log, ['targetsUpdate', 'load']);
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'loadResult']);
    assert.equal(sent[1].msg.ok, true, sent[1].msg.error);
});

test('PROJECT_CHANGED 防抖：500ms 内多次只发一次 projectChanged', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject'); // 先有已验证的来源，回复才发得出去
    vm.changed();
    vm.changed();
    vm.changed();
    mock.timers.tick(499);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 0);
    mock.timers.tick(1);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 1);
});

test('PROJECT_CHANGED 防抖：窗口内又来一次变更则重新计时', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject');
    vm.changed();
    mock.timers.tick(300);
    vm.changed();
    mock.timers.tick(300);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 0);
    mock.timers.tick(200);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 1);
});

test('载入过程里 VM 自己发的 PROJECT_CHANGED 不通知平台（VM 给重名角色改名时会发）', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject'); // 先有已验证的来源，回复才发得出去
    vm.loadImpl = () => {
        vm.changed(); // 真的 VM 在 installTargets 里给重名角色改名时就这样发
        return Promise.resolve();
    };
    await deliver('loadProject', {projectJson: {targets: []}});
    mock.timers.tick(1000);
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload', 'loadResult']);
});

test('载入成功之前攒下的「有改动」通知作废，载入之后的改动照常通知', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject');
    vm.changed(); // 载入之前：用户改了台上那份旧作品
    await deliver('loadProject', {projectJson: {targets: []}});
    mock.timers.tick(1000);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 0);

    vm.changed(); // 载入之后：用户动了新载入的这份
    mock.timers.tick(500);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 1);
});

test('载入没开始成、界面原样退回时，之前攒下的「有改动」通知保留', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject');
    vm.changed();
    vm.loadImpl = () => Promise.reject(new Error('校验没过')); // 清场之前就失败，旧作品还在台上
    await deliver('loadProject', {projectJson: {}});
    assert.equal(sent.find(m => m.msg.type === 'loadResult').msg.ok, false);
    mock.timers.tick(500);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 1);
});

test('载入很慢（超过防抖窗口）：载入期间 VM 发的 PROJECT_CHANGED 不会提前通知平台', async () => {
    const {vm, sent, deliver, settle} = await boot();
    await deliver('requestProject');
    let finishLoad = null;
    vm.loadImpl = () => {
        vm.changed(); vm.changed(); vm.changed(); // 装 4 块积木，每块都报一次「作品变了」
        return new Promise(resolve => {
            finishLoad = resolve; // 素材还在取，载入停在半路
        });
    };
    await deliver('loadProject', {projectJson: {targets: []}});
    mock.timers.tick(8000); // 远超 500ms 的防抖窗口
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload'], '载入没出结果前不该有 projectChanged');

    finishLoad();
    await settle();
    mock.timers.tick(1000);
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload', 'loadResult']);
    assert.equal(sent[2].msg.ok, true, sent[2].msg.error);
});

test('载入期间按下的通知不丢：载入失败、界面原样退回时补发', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject');
    vm.loadImpl = () => {
        vm.changed(); // 载入途中 VM 报过「作品变了」
        return Promise.reject(new Error('deserialize blew up')); // 清场之前就失败，旧作品还在
    };
    await deliver('loadProject', {projectJson: {}});
    assert.equal(sent.find(m => m.msg.type === 'loadResult').msg.ok, false);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 0, '补发的也走防抖');
    mock.timers.tick(500);
    assert.equal(sent.filter(m => m.msg.type === 'projectChanged').length, 1);
});

// 真的 VM：vm.loadProject 的 promise 了结之后，界面重建 Blockly 工作区时排下的删除、新建、移动事件才由
// Blockly 延迟一个宏任务派发回 VM。要载入的作品与工作区里正显示的积木 ID 相同时（同一份作品在同一页面
// 会话里再载一次，例如「恢复到已存版本」），VM 把刚装好的积木删了重建，报十几次「作品变了」。
test('载入了结后才派发回 VM 的那批「作品变了」不通知平台：同 ID 再载入只回 loadResult，之后的真实改动照常通知', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject');
    let resultBeforeLateBatch = null;
    vm.loadImpl = () => {
        setTimeout(() => {
            resultBeforeLateBatch = sent.some(m => m.msg.type === 'loadResult');
            for (let i = 0; i < 11; i++) vm.changed(); // 5 删 + 5 建 + 1 挪
        }, 0);
        return Promise.resolve();
    };
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.equal(resultBeforeLateBatch, false, '那一批落地之前不回 loadResult');
    mock.timers.tick(1000);
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload', 'loadResult']);

    vm.changed(); // 载入之后：用户动了刚载入的这份
    mock.timers.tick(500);
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload', 'loadResult', 'projectChanged']);
});

test('载入了结后的「作品变了」分几批到（一批自己排下一批）：等到 VM 安静一个宏任务才放平', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('requestProject');
    let batches = 0;
    vm.loadImpl = () => {
        const wave = () => {
            batches++;
            if (batches < 3) setTimeout(wave, 0);
            vm.changed();
        };
        setTimeout(wave, 0);
        return Promise.resolve();
    };
    await deliver('loadProject', {projectJson: {targets: []}});
    assert.equal(batches, 3);
    mock.timers.tick(1000);
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload', 'loadResult']);
});

test('载入了结后 VM 一直报「作品变了」：等待有上限，到点照常回 loadResult，之后的改动照常通知', async () => {
    const {vm, sent, deliver, settle} = await boot();
    await deliver('requestProject');
    let emitting = true;
    vm.loadImpl = () => {
        const forever = () => {
            vm.changed();
            if (emitting) setTimeout(forever, 20);
        };
        setTimeout(forever, 20);
        return Promise.resolve();
    };
    await deliver('loadProject', {projectJson: {targets: []}});
    for (let i = 0; i < 60 && !sent.some(m => m.msg.type === 'loadResult'); i++) await settle();
    const reply = sent.find(m => m.msg.type === 'loadResult');
    assert.equal(reply && reply.msg.ok, true, '有上限：不会一直等下去');
    assert.deepEqual(sent.map(m => m.msg.type), ['ready', 'projectPayload', 'loadResult'],
        'loadResult 之前一条 projectChanged 都不发');

    // 到点放平之后 VM 再报「作品变了」就是真改动了：照常通知，不因为它曾是载入引起的而吞掉。
    // 先让尾巴上最后一次报完（走防抖，500ms 内合并成一条），再单独报一次，应当是第二条。
    emitting = false;
    for (let i = 0; i < 10; i++) mock.timers.tick(100); // 分几次拨：假时钟只触发拨之前已排好的定时器
    assert.deepEqual(sent.map(m => m.msg.type),
        ['ready', 'projectPayload', 'loadResult', 'projectChanged']);
    vm.changed();
    mock.timers.tick(500);
    assert.deepEqual(sent.map(m => m.msg.type),
        ['ready', 'projectPayload', 'loadResult', 'projectChanged', 'projectChanged']);
});

test('开发构建：layoutProbe → layoutReport（元素尺寸 + 视口与文档尺寸 + 下沿）', async () => {
    const {sent, deliver} = await boot({elements: {
        '[class*="stage_"]': {getBoundingClientRect: () => ({width: 470, height: 352, bottom: 690})},
        '[class*="gui_stage-and-target-wrapper"]': {
            getBoundingClientRect: () => ({width: 482, height: 640, bottom: 690})
        },
        '[class*="blocks_blocks"]': {getBoundingClientRect: () => ({width: 640, height: 500, bottom: 640})}
    }});
    await deliver('layoutProbe');
    const reply = sent.find(m => m.msg.type === 'layoutReport');
    assert.deepEqual(reply.msg, {
        type: 'layoutReport',
        seq: 7,
        stage: {w: 470, h: 352},
        canvas: {w: 480, h: 360},
        blocksArea: {w: 640, h: 500},
        wrapper: {w: 482, h: 640},
        viewport: {w: 1280, h: 650, scrollW: 1280, scrollH: 652},
        // 舞台下沿 690 > 视口高 650：装不下、被裁掉 40px（文档只多出 2px，看文档尺寸发现不了）
        edges: {stage: 690, wrapper: 690}
    });
});

test('开发构建：VM 未就绪时 layoutProbe 也回复（不依赖 VM）', async () => {
    const {sent, deliver} = await boot({vmReady: false});
    await deliver('layoutProbe');
    const reply = sent.find(m => m.msg.type === 'layoutReport');
    assert.deepEqual(reply.msg, {
        type: 'layoutReport',
        seq: 7,
        stage: null,
        canvas: null,
        blocksArea: null,
        wrapper: null,
        viewport: {w: 1280, h: 650, scrollW: 1280, scrollH: 652},
        edges: {stage: null, wrapper: null}
    });
});

test('开发构建：cloudState → ack 报云设备的连接与云变量数（没挂连接、VM 不数云变量时 connected:false）', async () => {
    const {sent, deliver} = await boot();
    await deliver('cloudState');
    assert.deepEqual(sent.find(m => m.msg.type === 'ack').msg,
        {type: 'ack', seq: 7, ok: true, connected: false, cloudVariables: null});
});

test('开发构建：cloudState → 云设备挂了连接、台上有云变量时如实报出来', async () => {
    const {vm, sent, deliver} = await boot();
    vm.runtime.ioDevices = {cloud: {provider: {connection: {readyState: 1}}}};
    vm.runtime.getNumberOfCloudVariables = () => 2;
    await deliver('cloudState');
    assert.deepEqual(sent.find(m => m.msg.type === 'ack').msg,
        {type: 'ack', seq: 7, ok: true, connected: true, cloudVariables: 2});
});

test('开发构建：probeNewVariableDialog → ack 报对话框里的控件；读完点「取消」，再点回原来选中的类别', async () => {
    const {ui, dom} = makeDialogUI();
    const ctx = await boot({dom});
    await drainUntilAck(ctx, 'probeNewVariableDialog');
    assert.deepEqual(ctx.sent.filter(m => m.msg.type === 'ack').map(m => m.msg), [{
        type: 'ack',
        seq: 7,
        ok: true,
        text: '新建变量 新变量名： 取消确定',
        inputTypes: ['text', 'radio', 'radio'],
        checkboxCount: 0
    }]);
    assert.equal(ui.dialog, null); // 对话框已关
    assert.equal(ui.selected, 'motion'); // 界面恢复原样
    assert.deepEqual(ui.clicks, ['category:variables', 'button:new-variable', 'button:cancel', 'category:motion']);
});

test('开发构建：probeNewVariableDialog → 对话框里有复选框时如实报数（合格与否由验证台判）', async () => {
    const {ui, dom} = makeDialogUI({withCheckbox: true});
    const ctx = await boot({dom});
    await drainUntilAck(ctx, 'probeNewVariableDialog');
    const reply = ctx.sent.find(m => m.msg.type === 'ack').msg;
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.inputTypes, ['text', 'radio', 'radio', 'checkbox']);
    assert.equal(reply.checkboxCount, 1);
    assert.equal(ui.dialog, null);
});

test('开发构建：probeNewVariableDialog → 已有对话框打开时回 ok:false 带原因，界面一下都不点', async () => {
    const {ui, dom} = makeDialogUI({dialogOpen: true});
    const ctx = await boot({dom});
    await drainUntilAck(ctx, 'probeNewVariableDialog');
    assert.deepEqual(ctx.sent.find(m => m.msg.type === 'ack').msg,
        {type: 'ack', seq: 7, ok: false, error: '已有对话框打开，先关掉再测'});
    assert.deepEqual(ui.clicks, []);
});

test('开发构建：probeNewVariableDialog → 点了「取消」对话框还在时回 ok:false，不报成成功', async () => {
    const {ui, dom} = makeDialogUI({cancelCloses: false});
    const ctx = await boot({dom});
    await drainUntilAck(ctx, 'probeNewVariableDialog');
    assert.deepEqual(ctx.sent.find(m => m.msg.type === 'ack').msg,
        {type: 'ack', seq: 7, ok: false, error: '点了「取消」对话框还在'});
    assert.ok(ui.dialog);
    assert.deepEqual(ui.clicks, ['category:variables', 'button:new-variable', 'button:cancel']); // 不点回原类别
});

test('开发构建：VM 未就绪时 probeNewVariableDialog 照常回复（只动界面）；cloudState 与其它依赖 VM 的消息一样不回复', async () => {
    const {ui, dom} = makeDialogUI();
    const ctx = await boot({dom, vmReady: false});
    await ctx.deliver('cloudState');
    assert.equal(ctx.sent.filter(m => m.msg.type === 'ack').length, 0);
    await drainUntilAck(ctx, 'probeNewVariableDialog');
    const replies = ctx.sent.filter(m => m.msg.type === 'ack').map(m => m.msg);
    assert.equal(replies.length, 1);
    assert.equal(replies[0].ok, true);
    assert.equal(replies[0].checkboxCount, 0);
    assert.deepEqual(ui.clicks, ['category:variables', 'button:new-variable', 'button:cancel', 'category:motion']);
});

test('生产构建：验证通道的 cloudState / probeNewVariableDialog 也不处理（不回复、不点界面）', async () => {
    const {ui, dom} = makeDialogUI();
    const ctx = await boot({prod: true, dom});
    await ctx.deliver('cloudState');
    ctx.fire(ORIGIN, {type: 'probeNewVariableDialog', seq: 7});
    await ctx.settle();
    await ctx.settle();
    assert.equal(ctx.sent.length, 1); // 只有 ready
    assert.deepEqual(ui.clicks, []);
    assert.equal(ui.dialog, null);
});

test('开发构建：setAssetHost / registerAsset / greenFlag → ack ok', async () => {
    const {vm, sent, deliver} = await boot();
    await deliver('setAssetHost', {host: 'http://localhost:8602'});
    await deliver('registerAsset', {
        assetType: 'ImageVector', dataFormat: 'SVG', dataBase64: 'PHN2Zy8+', assetId: 'abc'
    });
    await deliver('greenFlag');
    assert.equal(vm.host, 'http://localhost:8602');
    assert.equal(vm.flags, 1);
    assert.deepEqual(sent.filter(m => m.msg.type === 'ack').map(m => m.msg), [
        {type: 'ack', seq: 7, ok: true},
        {type: 'ack', seq: 7, ok: true, assetId: 'abc'},
        {type: 'ack', seq: 7, ok: true}
    ]);
});

test('开发构建：storage 不可用时 ack ok:false', async () => {
    const {vm, sent, deliver} = await boot();
    vm.runtime.storage = null;
    await deliver('setAssetHost', {host: 'x'});
    const reply = sent.find(m => m.msg.type === 'ack');
    assert.deepEqual(reply.msg, {type: 'ack', seq: 7, ok: false, error: 'storage 不可用'});
});

test('生产构建：验证通道不存在（不回复、不执行）', async () => {
    const {vm, sent, deliver} = await boot({prod: true});
    await deliver('setAssetHost', {host: 'x'});
    await deliver('registerAsset', {
        assetType: 'ImageVector', dataFormat: 'SVG', dataBase64: 'PHN2Zy8+', assetId: 'abc'
    });
    await deliver('greenFlag');
    await deliver('layoutProbe');
    assert.equal(vm.host, undefined);
    assert.equal(vm.flags, 0);
    assert.equal(sent.length, 1); // 只有 ready
});

test('生产构建：生产通道照常', async () => {
    const {vm, sent, deliver} = await boot({prod: true});
    await deliver('loadProject', {projectJson: {targets: [{}]}});
    await deliver('requestProject');
    assert.equal(vm.loads[0].json.targets.length, 1);
    assert.ok(sent.some(m => m.msg.type === 'loadResult' && m.msg.ok));
    assert.ok(sent.some(m => m.msg.type === 'projectPayload'));
});

// —— 素材上传票通道（block-assets 上传鉴权，src/lib/storage.js 取用）——
// 引擎→父 requestAssetTicket（带自增 seq），父→引擎 assetTicket（回带 seq）。
test('上传票：向已验证来源发 requestAssetTicket（自增 seq），assetTicket 回包按 seq 结算', async () => {
    const {sent, settle, fire, deliver, requestAssetTicket} = await boot();
    await deliver('requestProject'); // 先有已验证的来源，要票请求才发得出去
    const p = requestAssetTicket();
    const req = sent.find(m => m.msg.type === 'requestAssetTicket');
    assert.equal(req.target, ORIGIN);
    assert.equal(req.msg.seq, 1);
    fire(ORIGIN, {type: 'assetTicket', seq: req.msg.seq, ticket: 'tkt-1'});
    await settle();
    assert.equal(await p, 'tkt-1');
});

test('上传票：平台取票失败回 ticket:null → resolve null（取票方据此报错，不等超时）', async () => {
    const {sent, settle, fire, deliver, requestAssetTicket} = await boot();
    await deliver('requestProject');
    const p = requestAssetTicket();
    const req = sent.find(m => m.msg.type === 'requestAssetTicket');
    fire(ORIGIN, {type: 'assetTicket', seq: req.msg.seq, ticket: null});
    await settle();
    assert.equal(await p, null);
});

test('上传票：10 秒不回 reject 带明确错误，表项清干净不影响后续要票', async () => {
    const {sent, settle, fire, deliver, requestAssetTicket} = await boot();
    await deliver('requestProject');
    // settle() 会把假时钟拨快 400ms，会把 10s 超时提前触发；检查「还没结算」只用微任务冲刷
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const p1 = requestAssetTicket();
    let settled1 = false;
    p1.then(() => { settled1 = true; }, () => { settled1 = true; });
    await flush();
    mock.timers.tick(9999); // 还差 1ms 到 10s
    await flush();
    assert.equal(settled1, false);
    mock.timers.tick(1);
    await assert.rejects(p1, /上传票响应超时/);
    // 后续请求照常：seq 自增、配对不受上一个失败影响
    const p2 = requestAssetTicket();
    const req2 = sent.filter(m => m.msg.type === 'requestAssetTicket').pop();
    assert.equal(req2.msg.seq, 2);
    fire(ORIGIN, {type: 'assetTicket', seq: req2.msg.seq, ticket: 'tkt-2'});
    await settle();
    assert.equal(await p2, 'tkt-2');
});

test('上传票：未知 seq 的 assetTicket 回包忽略（不炸、不串线）', async () => {
    const {settle, fire, deliver, requestAssetTicket} = await boot();
    await deliver('requestProject');
    const p = requestAssetTicket();
    fire(ORIGIN, {type: 'assetTicket', seq: 99, ticket: 'noise'});
    await settle();
    let settled = false;
    p.then(() => { settled = true; }, () => { settled = true; });
    await settle();
    assert.equal(settled, false, '未知 seq 不结算在途请求');
    mock.timers.tick(10000);
    await assert.rejects(p, /超时/);
});

test('上传票：平台来源未验证（还没收到过平台消息）时立即 reject', async () => {
    const {requestAssetTicket} = await boot();
    await assert.rejects(requestAssetTicket(), /平台来源未验证/);
});

test('生产构建：上传票通道照常（不进验证通道死代码）', async () => {
    const {sent, settle, fire, deliver, requestAssetTicket} = await boot({prod: true});
    await deliver('requestProject');
    const p = requestAssetTicket();
    const req = sent.find(m => m.msg.type === 'requestAssetTicket');
    assert.ok(req, '生产构建也发出要票请求');
    fire(ORIGIN, {type: 'assetTicket', seq: req.msg.seq, ticket: 'prod-tkt'});
    await settle();
    assert.equal(await p, 'prod-tkt');
});
