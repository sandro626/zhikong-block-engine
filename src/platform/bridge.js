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
        const canvas = vm.runtime && vm.runtime.renderer && vm.runtime.renderer.canvas;
        if (canvas) post({ type: 'stageSnapshot', seq: data.seq, dataUrl: canvas.toDataURL('image/png') });
    } else if (data.type === 'layoutProbe') {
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
