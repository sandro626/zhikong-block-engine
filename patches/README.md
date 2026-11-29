# 引擎补丁台账

基线：见仓库根 VERSION（TurboWarp/scratch-gui 无 release tag，以 commit SHA 钉死：scratch-gui 9cd47f1d，scratch-vm 2581df39 = 2.1.46）。补丁 = `git diff <基线> -- <文件>` 冻结的 diff；0005 由 patch-package 管理（npm ci 后 postinstall 自动重放）。
计数规则（设计第 5 节第 2 项）：预估 15-25 个合格；26-40 个先重估引擎工作量；>40 不合格。
本 Phase 0 只含验证必需的最小集，其余补丁在引擎段（12-03~12-09）补齐。

## 与原计划的落点差异（实测钉死版本结构后调整）

- 计划写 `src/index.jsx` —— 该文件是库导出面，编辑器真实入口链是 `src/playground/editor.jsx → render-interface.jsx`。0001 落在 render-interface.jsx（GUI 收口 props）+ editor.jsx（挂桥）。
- 计划写 gui.jsx 的 `new VM(` —— VM 单例实际在 `src/reducers/vm.js`。0002 落在那里。
- 统计上报（TWWindchime）：组件自带 `process.env.ENABLE_WINDCHIMES` 门（不设该 env 即完全不上报），零补丁达成，构建时永不设置即可。
- 默认中文：detect-locale 支持 URL `?locale=zh-cn` 覆盖，平台 iframe 地址带参即可，零补丁。
- 编辑器页面是 `/editor.html`（`/` 是 player 入口），平台 iframe 与验证台一律指向 `http://<engine>/editor.html`。
- 0005 文件名保留 patch-package 的 `scratch-vm+2.1.46.patch` 命名（改名会导致 postinstall 匹配不到而不重放）；本台账以编号 0005 指代它。

| 编号 | 文件 | 目的 | 对应验证项 |
|---|---|---|---|
| 0001 | src/playground/render-interface.jsx + src/playground/editor.jsx | 平台入口：关文件菜单/标题输入框（GUI 收口 props）、挂通话层、放行 iframe 嵌入守卫（`isInvalidEmbed=false`，自托管引擎由平台嵌入是设计内场景，通信桥已按来源白名单收口） | 1 |
| 0002 | src/reducers/vm.js | 暴露 vm 到 window.__PLATFORM_VM | 1、6 |
| 0003 | src/lib/tw-state-manager-hoc.jsx | 忽略地址里的 extension 参数 | 1 |
| 0004 | src/lib/libraries/extensions/index.jsx | 扩展库裁剪到画笔+音乐（按 extensionId 过滤） | 12 |
| 0005 | node_modules/scratch-vm（patch-package，= scratch-vm+2.1.46.patch） | _loadExtensions 白名单过滤（取址之前 continue），记跳过名单 | 1、6 |
| 0006 | src/containers/blocks.jsx | 工作区更新失败路径善后：未知 opcode 令 domToWorkspace 半途抛错后，以无事件方式清残留并丢弃半建期间入队的 Blockly 事件，防止延迟 flush 的 delete 事件在 blockListener 重挂后抹掉 vm.loadProject 刚建的积木（「取回积木数 0」根因） | 1、6 |

另：`src/platform/bridge.js` 为新增文件（非补丁，随仓库提交）；dev 环境需 `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci`（playwright-chromium 的浏览器下载在受限网络下超时，e2e 浏览器与本平台无关）；仓库级 git config 设了 ghfast.top 镜像重写（lockfile 里 git+ssh 直连 GitHub 会挂）。
