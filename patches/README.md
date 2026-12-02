# 引擎补丁台账

基线：仓库根 `VERSION`（TurboWarp/scratch-gui 无 release tag，以 commit SHA 钉死：scratch-gui `9cd47f1d`，scratch-vm `2581df39` = 2.1.46）。基线提交是本仓的 `dfefe6e17`（上游原样 + VERSION）。
补丁 = `git diff dfefe6e17 -- <文件>` 冻结的 diff，一个编号可以含多个文件；0005 与 0013 例外（见表）。改了上游文件就要重新冻结对应的 .patch，并让下表保持与实际一致。
计数：**13**（设计第 5 节第 2 项：≤25 合格；26-40 先重估引擎工作量；>40 不合格）。其中 0001-0012 是源码与配置补丁，0013 是文件替换。

| 编号 | 冻结文件 | 改动的上游文件 | 目的 |
|---|---|---|---|
| 0001 | `0001-platform-entry.patch` | `src/playground/render-interface.jsx` | 平台入口的界面收口：放行 iframe 嵌入守卫（`isInvalidEmbed=false`——平台设计上以 iframe 嵌入自托管编辑器，通话层已按来源白名单收口）；`canManageFiles={false}`（不出「文件」菜单）、`canEditTitle={false}`（不出作品名输入框）、`enableCommunity={false}`（不出「查看作品页面」按钮，它切到的播放页不发布）；去掉界面上的插件设置入口（通话层改在平台入口 `src/playground/platform-entry.jsx` 挂载，不在本补丁）；标签页标题只写产品名（上游默认标题带宣传语，各语言译文里有 Scratch 字样） |
| 0002 | `0002-expose-vm.patch` | `src/reducers/vm.js` | 暴露 vm 到 `window.__PLATFORM_VM`，通话层经它驱动引擎 |
| 0003 | `0003-extension-param-ignore.patch` | `src/lib/tw-state-manager-hoc.jsx` | 忽略地址里的自定义扩展地址参数（`extension`），平台不加载自定义扩展；`FileHashRouter` 在编辑器跑于 `platform.html` 时把它当作编辑器页路径（否则作品状态一变，地址栏就被改写成未发布的 `editor.html`：刷新 404，还会往宿主页的历史记录里塞条目） |
| 0004 | `0004-extension-library-prune.patch` | `src/lib/libraries/extensions/index.jsx`、`src/containers/extension-library.jsx` | 扩展库裁剪到画笔 + 音乐（按 extensionId 过滤，与 0005 的白名单一致）；整体移除在线扩展画廊的取数与三个画廊占位项（原请求 `extensions.turbowarp.org`），弹窗只剩白名单两项、都没有链接 |
| 0005 | `scratch-vm+2.1.46.patch`（patch-package 格式，文件名不能改，否则 postinstall 匹配不到） | `node_modules/scratch-vm/src/virtual-machine.js` | `_loadExtensions` 白名单过滤（取址之前跳过），并记下跳过名单。由 `package.json` 的 `postinstall: patch-package`（0012）在 `npm ci` / `npm install` 之后自动重放 |
| 0006 | `0006-blocks-residue-cleanup.patch` | `src/containers/blocks.jsx` | 工作区重建（`onWorkspaceUpdate`）三处。① 重建前给作品里没有定义的积木登记灰色占位定义（`registerPlaceholders`，实现在平台自有文件 `src/platform/placeholder-blocks.js`）——否则重建半途抛错，含未加载扩展积木的整个角色脚本在工作区里消失。② 失败路径：以无事件方式清掉残留，并丢弃半建期间入队的 Blockly 事件（延迟 flush 的删除事件会抹掉 `vm.loadProject` 刚建的积木，「取回积木数 0」的根因）。③ 成功路径：丢弃工作区重建排下的回声事件（否则同一份作品再载入、切回代码页签、造型页签打开时载入，VM 都会报假「作品变了」，积木 ID 相同时还会把刚建的积木删了重建） |
| 0007 | `0007-platform-pages-and-build-constants.patch` | `webpack.config.js` | 只出两个页面：`platform.html`（入口 `src/playground/platform-entry.jsx`）与 `credits.html`；平台构建常量 `PLATFORM_ASSET_HOST` / `PLATFORM_ORIGINS` / `PLATFORM_SOURCE_URL` / `PLATFORM_APP_NAME` 全部取自构建环境变量（未设置时回落空串，品牌名回落 `TurboWarp`）；`static/` 拷贝忽略上游品牌图标、PWA 清单、隐私页、嵌入测试页与 micro:bit 固件；dev server 加 `Cache-Control: no-store`（只作用于开发期，不进生产构建） |
| 0008 | `0008-menu-bar-external-links.patch` | `src/components/menu-bar/menu-bar.jsx`、`src/components/tw-documentation-link/documentation-link.jsx` | 外链收口：反馈按钮改成同源的「致谢与许可」（指向 `credits.html`）；删除错误上报链接；文档链接组件渲染为空（设置弹窗里每项帮助末尾的「了解更多」）；不再挂载 `<TWNews />`（上游关于 Chromium 文件对话框缺陷的通告，与平台无关） |
| 0009 | `0009-index-ejs-external-links.patch` | `src/playground/index.ejs` | 启动页模板外链清零：启动失败提示不再指向外部网站，meta description 与 noscript 文案去掉 TurboWarp Desktop 字样；删除 PWA 清单与苹果主屏图标链接（对应文件已不随包发布，0007） |
| 0010 | `0010-credits-source-link.patch` | `src/playground/credits/credits.jsx` | 致谢页加「源代码」一段，由 `PLATFORM_SOURCE_URL` 门控，未设置时不出现 |
| 0011 | `0011-brand-build-variable.patch` | `src/lib/brand.js` | `APP_NAME` 取自构建变量 `PLATFORM_APP_NAME`（未设置时为 `TurboWarp`） |
| 0012 | `0012-package-json-patch-package.patch` | `package.json`、`package-lock.json` | 加 `postinstall: patch-package` 与开发依赖 `patch-package`（0005 重放的前提）；锁文件同步（只增不改，+293 行）——干净检出只打 `package.json` 那一半的话，`npm ci` 会因锁文件不同步直接失败 |
| 0013 | `0013-default-project.sb3`（文件替换，不是 diff） | `src/lib/default-project/override-default-project.sb3` | 默认作品替换：蓝色方块角色 + 白色背景，不含团子猫；背景 白色 / 天空 / 草地 / 夜空，音效 pop。由 `platform-tools/build-default-project.mjs` 产出，改了生成器要重新生成本文件 |

## 重放

```bash
# 在基线的干净检出上重放全部补丁（换上游版本、核对公开源码时用）
git worktree add --detach ../cbe-base dfefe6e17
./apply-patches.sh ../cbe-base          # 0001-0004、0006-0012，再加 0013 的文件覆盖；先全部 --check 再落盘
cd ../cbe-base && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci   # postinstall 跑 patch-package，重放 0005
grep -c __PLATFORM_SKIPPED_EXTENSIONS node_modules/scratch-vm/src/virtual-machine.js   # 应为 3；0 = 0005 没打上
```

脚本对任何一份补丁都会先 `git apply --check`：不适用（多半是目标里已经打过）就原样报错退出，不动源码。目标目录不是本仓时，脚本会把 `patches/` 整目录拷过去——基线提交里没有这个目录，不拷的话 patch-package 找不到补丁文件，不报错也不打，`scratch-vm` 就是没补丁的状态。

2026-12-02 按上面四步在干净检出上端到端重放过一次（`validation/evidence/notes-phaseB.md` 的 Task 9 段）：`npm ci` 退出码 0，日志里 `scratch-vm@2.1.46 ✔`，打补丁后的 `virtual-machine.js` 与本仓逐字节相同；15 个被补丁的上游文件与本仓逐个比对全部相同，重放出的树相对基线只多出这 15 处改动和 `patches/`。

## 与原计划的落点差异（实测钉死版本结构后调整）

- 计划写 `src/index.jsx`——该文件是库导出面。Phase 0 时编辑器的入口链是 `src/playground/editor.jsx → render-interface.jsx`，0001 落在 `render-interface.jsx`。Phase B 起平台入口是平台自有文件 `src/playground/platform-entry.jsx`（复用 `render-interface.jsx`），通话层在那里挂载。
- 计划写 `gui.jsx` 的 `new VM(`——VM 单例实际在 `src/reducers/vm.js`，0002 落在那里。
- 统计上报（TWWindchime）：组件自带 `process.env.ENABLE_WINDCHIMES` 门，不设即完全不上报，零补丁达成；0007 把该变量规范成空串，构建脚本不得设置它。
- 默认中文：detect-locale 支持 `?locale=zh-cn` 覆盖，入口守卫（`src/platform/url-params.js`）默认就带上，零补丁。
- 编辑器页面：Phase 0 用上游的 `/editor.html`；Phase B 起平台只发布 `platform.html`（0007），平台 iframe 与验证台一律指向 `http://<engine>/platform.html`。
- 0005 文件名保留 patch-package 的 `scratch-vm+2.1.46.patch` 命名；本台账以编号 0005 指代它。

## 平台自有文件（不是补丁，随仓库提交，不计补丁数）

- `src/platform/bridge.js`——通话层（与平台 iframe 之间的 postMessage 协议）。
- `src/platform/url-params.js`、`src/playground/platform-url-params.js`——平台入口的地址参数守卫（只认白名单参数，强制 `addons=` 让插件全关）。
- `src/playground/platform-entry.jsx`——平台入口（挂通话层、关云变量、渲染前把默认作品素材写进内建缓存）。
- `src/platform/gui-load-gate.js`——平台载入作品时与界面状态机之间的闸门。
- `src/platform/default-project-assets.js`——把作品包里的素材按 md5 写进引擎的内建缓存。
- `src/platform/placeholder-blocks.js`——未加载扩展的积木在工作区里的灰色占位定义（0006 的钩子调用它）。
- `platform-tools/`——`build.sh`（生产构建）与 `build-default-project.mjs`（产出 0013 与素材清单）。
- `validation/`——验证台（`index.html`、`serve.mjs`）、产物自检（`check-build.mjs`）、样例与内建素材清单、证据与执行笔记（`evidence/`）。
- `test/platform-*.test.mjs`、`test/check-build.test.mjs`、`test/validation-samples.test.mjs`——平台文件与样例的守卫测试。
- `apply-patches.sh`、`patches/`、`VERSION`——补丁冻结与重放。

另：开发环境需 `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci`（playwright-chromium 的浏览器下载在受限网络下超时，e2e 浏览器与本平台无关）；仓库级 git config 设了 ghfast.top 镜像重写（lockfile 里 git+ssh 直连 GitHub 会挂）。`npm ci` 还有两件事是上游自带的，不是故障：① postinstall 里 patch-package 对 `patches/` 下 11 个编号文件各报一句 `Unrecognized patch file`（它只认 `包名+版本.patch` 这一种命名，0005 照常打上）；② 上游的 `prepublish` 钩子在安装期从 `packagerdata.turbowarp.org` 下载 micro:bit 固件（SHA-256 校验），生成被 git 忽略的 `src/generated/microbit-hex-url.cjs` 与 `static/microbit/`。构建机因此要能访问这个域名；下载或校验失败时该脚本以退出码 1 结束（读 `scripts/prepublish.mjs` 得出，没有断网复现过）。0007 只是不把 `static/microbit/` 拷进产物，webpack 仍会把这份固件发成 `static/assets/<哈希>.hex`（约 1.1 MB，主分块里一个下载链接的地址，插件全关时不会请求）。
