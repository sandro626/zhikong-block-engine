import {test} from 'node:test';
import assert from 'node:assert/strict';

import {createGuiLoadGate} from '../src/platform/gui-load-gate.js';
import editorTab, {activateTab, BLOCKS_TAB_INDEX, COSTUMES_TAB_INDEX} from '../src/reducers/editor-tab.js';
import modals, {closeLoadingProject, openLoadingProject} from '../src/reducers/modals.js';
import projectState, {LoadingState, onLoadedProject, requestProjectUpload} from '../src/reducers/project-state.js';

const INIT = {type: 'test-init'};
const nextTick = () => new Promise(resolve => setTimeout(resolve, 5));

// 只装载入会碰到的三个子状态，用的都是界面自己的真 reducer（不是测试里另写一套状态机）。
const makeStore = (loadingState, activeTabIndex) => {
    const store = {
        state: {
            scratchGui: {
                projectState: Object.assign(projectState(undefined, INIT), {
                    loadingState,
                    projectId: loadingState === LoadingState.SHOWING_WITHOUT_ID ? '0' : null
                }),
                modals: modals(undefined, INIT),
                editorTab: editorTab(undefined, activeTabIndex === undefined ? INIT : activateTab(activeTabIndex))
            }
        },
        actions: [],
        subscribers: [],
        dispatch (action) {
            this.actions.push(action);
            this.state.scratchGui.projectState = projectState(this.state.scratchGui.projectState, action);
            this.state.scratchGui.modals = modals(this.state.scratchGui.modals, action);
            this.state.scratchGui.editorTab = editorTab(this.state.scratchGui.editorTab, action);
            for (const fn of this.subscribers.slice()) fn();
        },
        getState () {
            return this.state;
        }
    };
    return store;
};

const showingState = store => store.state.scratchGui.projectState.loadingState;
const loadingScreenUp = store => store.state.scratchGui.modals.loadingProject;
const activeTab = store => store.state.scratchGui.editorTab.activeTabIndex;
const tabSwitches = store => store.actions.filter(action => action.type === 'scratch-gui/navigation/ACTIVATE_TAB');

// 模拟界面的行为（src/lib/project-fetcher-hoc.jsx）：从载入态一回到展示态就切到代码页签，不分成败
function switchToCodeTabOnReturn (store) {
    let wasLoading = false;
    store.subscribers.push(() => {
        const loading = showingState(store) !== LoadingState.SHOWING_WITHOUT_ID;
        const justReturned = wasLoading && !loading;
        wasLoading = loading;
        if (justReturned) store.dispatch(activateTab(BLOCKS_TAB_INDEX));
    });
}

test('isReady：只有「正在展示作品」时为真', () => {
    for (const state of [LoadingState.SHOWING_WITHOUT_ID, LoadingState.SHOWING_WITH_ID]) {
        assert.equal(createGuiLoadGate(() => makeStore(state)).isReady(), true, state);
    }
    for (const state of [
        LoadingState.NOT_LOADED,
        LoadingState.FETCHING_NEW_DEFAULT,
        LoadingState.LOADING_VM_NEW_DEFAULT,
        LoadingState.LOADING_VM_FILE_UPLOAD,
        LoadingState.ERROR
    ]) {
        assert.equal(createGuiLoadGate(() => makeStore(state)).isReady(), false, state);
    }
});

test('isReady：界面的状态仓库还没建好（或不支持这个浏览器）时为假，不抛错', () => {
    assert.equal(createGuiLoadGate(() => undefined).isReady(), false);
    assert.equal(createGuiLoadGate(() => ({getState: () => ({locales: {}})})).isReady(), false);
});

test('begin / end：从展示态进入载入态并盖加载页，成功后回到展示态', () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID);
    const gate = createGuiLoadGate(() => store);
    assert.equal(gate.begin(), true);
    assert.equal(showingState(store), LoadingState.LOADING_VM_FILE_UPLOAD);
    assert.equal(loadingScreenUp(store), true);
    assert.equal(gate.isReady(), false);

    gate.end(true);
    assert.equal(showingState(store), LoadingState.SHOWING_WITHOUT_ID);
    assert.equal(loadingScreenUp(store), false);
    // 动作序列与 TurboWarp 恢复点载入一致：打开加载页、请求载入；载入完成、关闭加载页。
    // 第二个参数 false = 不进「载入后保存」分支（平台不往任何服务器存作品）。
    assert.deepEqual(store.actions, [
        openLoadingProject(),
        requestProjectUpload(LoadingState.SHOWING_WITHOUT_ID),
        onLoadedProject(LoadingState.LOADING_VM_FILE_UPLOAD, false, true),
        closeLoadingProject()
    ]);
});

test('end 失败：同样回到展示态并收起加载页，不留在载入态', () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID);
    const gate = createGuiLoadGate(() => store);
    gate.begin();
    gate.end(false);
    assert.equal(showingState(store), LoadingState.SHOWING_WITHOUT_ID);
    assert.equal(loadingScreenUp(store), false);
    assert.deepEqual(store.actions.slice(2), [
        onLoadedProject(LoadingState.LOADING_VM_FILE_UPLOAD, false, false),
        closeLoadingProject()
    ]);
});

test('abort：载入没能开始时界面原样退回，页签切回载入前停的那个（界面自己切到代码页签之后再切回）',
    async () => {
        const store = makeStore(LoadingState.SHOWING_WITHOUT_ID, COSTUMES_TAB_INDEX);
        switchToCodeTabOnReturn(store);
        const gate = createGuiLoadGate(() => store);
        assert.equal(gate.begin(), true);
        assert.equal(activeTab(store), COSTUMES_TAB_INDEX, '进入载入态不切页签');
        gate.abort();
        assert.equal(showingState(store), LoadingState.SHOWING_WITHOUT_ID);
        assert.equal(loadingScreenUp(store), false);
        assert.equal(activeTab(store), BLOCKS_TAB_INDEX, '此刻是界面自己切的');
        await nextTick();
        assert.equal(activeTab(store), COSTUMES_TAB_INDEX);
        // 界面切到代码页签发生在「回到展示态」那一次派发的内部，早于加载页收回；闸门随后才切回来
        assert.deepEqual(store.actions.slice(2), [
            onLoadedProject(LoadingState.LOADING_VM_FILE_UPLOAD, false, false),
            activateTab(BLOCKS_TAB_INDEX),
            closeLoadingProject(),
            activateTab(COSTUMES_TAB_INDEX)
        ]);
    });

test('abort：本来就停在代码页签时，不另发切页签的动作', async () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID, BLOCKS_TAB_INDEX);
    const gate = createGuiLoadGate(() => store);
    gate.begin();
    gate.abort();
    await nextTick();
    assert.equal(tabSwitches(store).length, 0);
});

test('abort：界面随即又进入别的载入（排队中的下一条）时，不再切回原来的页签', async () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID, COSTUMES_TAB_INDEX);
    const gate = createGuiLoadGate(() => store);
    gate.begin();
    gate.abort();
    assert.equal(gate.begin(), true);
    await nextTick();
    assert.equal(showingState(store), LoadingState.LOADING_VM_FILE_UPLOAD);
    assert.equal(tabSwitches(store).length, 0);
    gate.end(true);
});

test('abort：状态里没有页签信息时不抛错，也不发切页签的动作', async () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID);
    delete store.state.scratchGui.editorTab;
    const gate = createGuiLoadGate(() => store);
    assert.equal(gate.begin(), true);
    gate.abort();
    await nextTick();
    assert.equal(showingState(store), LoadingState.SHOWING_WITHOUT_ID);
    assert.equal(tabSwitches(store).length, 0);
});

test('begin：载入态被别的载入流程当场复位时返回 false，并收回加载页', () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID);
    // 模拟 src/lib/sb-file-uploader-hoc.jsx 对正等着文件的那个实例会做的事：取消这次「上传」。
    store.subscribers.push(() => {
        if (showingState(store) === LoadingState.LOADING_VM_FILE_UPLOAD) {
            store.subscribers.length = 0; // 只复位这一次
            store.dispatch(onLoadedProject(LoadingState.LOADING_VM_FILE_UPLOAD, false, false));
        }
    });
    const gate = createGuiLoadGate(() => store);
    assert.equal(gate.begin(), false);
    assert.equal(showingState(store), LoadingState.SHOWING_WITHOUT_ID);
    assert.equal(loadingScreenUp(store), false);
});

test('begin：界面的状态仓库还没建好时返回 false，什么都不发', () => {
    const actions = [];
    assert.equal(createGuiLoadGate(() => undefined).begin(), false);
    assert.equal(createGuiLoadGate(() => ({
        getState: () => ({locales: {}}),
        dispatch: action => actions.push(action)
    })).begin(), false);
    assert.deepEqual(actions, []);
});

test('动作对象里的类型串与界面 reducer 一致（闸门发的就是界面自己的 action）', () => {
    const store = makeStore(LoadingState.SHOWING_WITHOUT_ID);
    const gate = createGuiLoadGate(() => store);
    gate.begin();
    gate.end(true);
    assert.deepEqual(store.actions.map(action => action.type), [
        'scratch-gui/modals/OPEN_MODAL',
        'scratch-gui/project-state/START_LOADING_VM_FILE_UPLOAD',
        'scratch-gui/project-state/DONE_LOADING_VM_WITHOUT_ID',
        'scratch-gui/modals/CLOSE_MODAL'
    ]);
});
