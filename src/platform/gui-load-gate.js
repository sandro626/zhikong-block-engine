// 平台载入作品时与界面状态机之间的闸门（给 bridge.js 用；通话层不认识界面，只认下面这几个方法）。
//
// 为什么平台载入要走界面自己的载入状态，而不是直接调 vm.loadProject：
// 界面的约定是「VM 只在载入状态下被换作品」（src/containers/tw-restore-point-manager.jsx 的
// canLoadProject：Loading a project now will break the state machine）。进了载入状态，界面会盖一层
// 加载页，载入期间碰不到编辑器（往正在装载的作品里加角色、往已销毁的角色上拖积木都发生不了）；
// 结束时再回到「正在展示作品」。TurboWarp 自己的程序化载入（恢复点）发的就是这几个 action，
// 这里照搬，不新增状态值。
//
// 状态机只允许从「正在展示作品」进入载入（src/reducers/project-state.js requestProjectUpload），
// 所以进之前要先问 isReady；不在展示态时由调用方等。

import {getIsLoadingUpload, getIsShowingProject, LoadingState, onLoadedProject, requestProjectUpload} from
    '../reducers/project-state';
import {closeLoadingProject, openLoadingProject} from '../reducers/modals';
import {activateTab} from '../reducers/editor-tab';

// 平台不往任何服务器存作品：载入结束后不进「载入后保存」分支（恢复点载入同样传 false）。
const CAN_SAVE = false;

const createGuiLoadGate = getStore => {
    const scratchGui = () => {
        const store = getStore();
        const state = store && store.getState().scratchGui;
        return state || null; // 状态仓库还没建好，或浏览器不支持时只建了语言状态：都算界面未就绪
    };
    let previousTabIndex = null; // 进入载入态时停在哪个页签；载入没能开始时切回去
    return {
        isReady: () => {
            const state = scratchGui();
            return !!state && getIsShowingProject(state.projectState.loadingState);
        },
        begin: () => {
            const state = scratchGui();
            if (!state) return false;
            const store = getStore();
            previousTabIndex = state.editorTab ? state.editorTab.activeTabIndex : null;
            store.dispatch(openLoadingProject());
            store.dispatch(requestProjectUpload(state.projectState.loadingState));
            // 界面里别的载入流程可能当场把载入态复位（src/lib/sb-file-uploader-hoc.jsx 的 componentDidUpdate
            // 对正等着文件的那一个实例会取消这次载入）。没进成就不能往下走：编辑器还露在外面，
            // 清场会让它读到已销毁的角色。加载页是这里打开的，也只能由这里收回。
            const entered = getIsLoadingUpload(store.getState().scratchGui.projectState.loadingState);
            if (!entered) store.dispatch(closeLoadingProject());
            return entered;
        },
        end: success => {
            const store = getStore();
            store.dispatch(onLoadedProject(LoadingState.LOADING_VM_FILE_UPLOAD, CAN_SAVE, success));
            store.dispatch(closeLoadingProject());
        },
        // 载入没能开始（作品没进 VM，台上还是载入前的那一份）：界面原样退回载入之前。
        // 与 end 分开是因为界面一回到展示态就会切到代码页签（src/lib/project-fetcher-hoc.jsx）：
        // 新作品载进来后落在代码页签是对的，作品没变时页签也不该变。
        abort: () => {
            const store = getStore();
            store.dispatch(onLoadedProject(LoadingState.LOADING_VM_FILE_UPLOAD, CAN_SAVE, false));
            store.dispatch(closeLoadingProject());
            const tabIndex = previousTabIndex;
            setTimeout(() => {
                // 等界面自己切完再切回来。这期间如果又开始了别的载入（界面不在展示态），这次作废
                const state = scratchGui();
                if (tabIndex === null || !state || !getIsShowingProject(state.projectState.loadingState)) return;
                if (state.editorTab.activeTabIndex !== tabIndex) store.dispatch(activateTab(tabIndex));
            }, 0);
        }
    };
};

export {createGuiLoadGate};
