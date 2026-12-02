// 平台入口的地址守卫。单独成文件且不依赖任何模块：platform-entry.jsx 把它放在第一个 import，
// 模块求值按 import 顺序深度优先，于是它一定先于引擎里在模块顶层读 location.search 的代码运行。
import applyPlatformSearch from '../platform/url-params';

applyPlatformSearch(location, history.replaceState.bind(history));
