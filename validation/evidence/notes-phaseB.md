# 引擎段（Phase B）执行笔记

执行依据：`docs/superpowers/plans/2026-12-01-block-coding-phaseB-engine.md`（平台仓）。本文件累积执行中的发现、
偏离与留给裁定的事项；每完成一个任务追加一段。结论按「发现 → 处置」写，复查时不必重跑。

## 环境

- Node v23.11.0；引擎开发服务 8603（`/tmp/cbe-dev.log`）；验证台 8602。
- 验证台可用 `?engine=<入口页地址>` 指向别的构建（Task 7 的生产构建核对用）；给定后 iframe 启动即改指。

## Task 1 桥层收口

- **Node v23.11.0 的 `mock.timers` 缺陷**：interval 在自己回调里 `clearInterval` 之后，后续 `tick` 仍会触发
  （浏览器不会）。独立 `node -e` 可复现。处置：测试手写假 interval，只 mock `setTimeout`。
- **整仓 lint 基线崩溃（非本次引入）**：`npm run test:lint` 在上游文件 `src/addons/api.js:667` 抛
  `TypeError: Missing required argument: node`（规则 `import/namespace`），`git stash` 后同样崩。处置：lint 门改为
  对动过的文件单独 `npx eslint <files>`——平台自有文件零 error，补丁触及的上游文件与基线比对不新增 error。
  留给裁定：是否处理上游这个崩溃（会动到 `src/addons`，补丁计数 +1）。
- `bridge.js` 自带 59 个 lint error（Phase 0 写它时这道门没真正跑通过）→ 按本仓风格整文件重写，lint 干净。
- 真浏览器核对（1512x804 视口）：舞台 482x362（线 480x360）/ 积木区 684px（线 400）。

## Task 2 平台入口 platform.html

- **计划缺口（已补进补丁 0003）**：上游路由器 `FileHashRouter` 按地址栏路径区分播放页 / 编辑器页 / 全屏页，
  作品状态一变就把地址栏改写成 `editor.html`。编辑器跑在 platform.html 上时地址栏会变成未发布的
  `/editor.html?...`：刷新即 404，还会往宿主页的历史记录里塞条目。计划把 0003 记为「不变」，实测必须追加一段：
  `platform.html` 即编辑器页。修后地址栏稳定在 `platform.html?locale=zh-cn&addons`。守卫测试
  `test/platform-pages.test.mjs`。
- 地址栏里的 `&addons`（无等号）是上游 `searchParamsToString` 把空值参数的 `=` 去掉的结果（`replaceState`，
  不产生历史条目）。入口守卫每次加载都会重新规范成 `?locale=zh-cn&addons=`，两边等价。
- **0007 里带进了 dev 期的 `Cache-Control: no-store` 响应头**（Phase 0 加在 webpack.config.js 上的未冻结改动，
  冻结 diff 时一并进了补丁）。只作用于 devServer，不进生产构建。
- `CopyWebpackPlugin{from: 'static'}` 加了忽略清单：上游品牌图标（favicon.ico、images/**）、PWA 清单、隐私页、
  嵌入测试页不随平台包发布；`microbit/**`（固件 1.1M）也不发布——micro:bit 不在扩展白名单里，需要时再放开。
- credits.html 标题用 `${APP_NAME} 致谢与许可`（计划原文 `${APP_NAME} Credits`；菜单按钮文案是「致谢与许可」）。
- `measureFirstPaint` 改用 URL 对象拼参数（计划原文是字符串拼接 `ENGINE + '?locale=zh-cn&r='`，
  `?engine=` 指定的地址自带查询串时会拼坏）。

### 控制台基线（不是回归，勿再排查）

- `Failed to load resource: 404`（`internalapi/asset/<md5>.<ext>/get/`）：Phase 0 的旧样例用的造型 /
  背景不是默认作品的内建素材，开发服务没有素材路由。正式样例（后端段 Task 2）只引用 `builtin-assets.json`
  里的素材，不会发这类请求。
- `Blocked script execution in 'about:blank' ... sandboxed` 与紧随的 `Blocked script execution in
  'http://<engine>/platform.html?...' ... sandboxed`：来自 `@turbowarp/scratch-svg-renderer` 的
  `tw-svg-sandbox.js`——它建一个 `sandbox="allow-same-origin"`（不带 allow-scripts）的隐藏 iframe 来渲染 SVG，
  有意不让其中的脚本执行。上游设计如此。
- `Warning: Failed prop type: Invalid prop messages.pen.categoryName of type object`：上游 zh-cn 文案的问题
  （画笔分类名是描述对象而非字符串），只影响一块分类标签的显示。
- React `componentWillMount has been renamed` 系列：上游在 React 17 下的旧生命周期告警，开发构建才有。

## Task 3 扩展画廊外连下线

- **计划的实现不够**：只把 `fetchLibrary` 的返回值改成 `[]` 时，`[]` 是真值，弹窗仍会渲染「查看更多扩展」
  （`galleryMore`，指向 `extensions.turbowarp.org`）；改成 `null` 则永远停在「加载中」。处置 = 整体移除画廊取数与
  三个画廊占位项，列表直接来自 `src/lib/libraries/extensions/index.jsx` 的白名单过滤结果（0004 两个文件）。
- 浏览器核对：扩展库只剩「音乐」「画笔」两项，都没有链接；对 turbowarp 域零请求。

## Task 4 菜单栏与设置弹窗外链收口

- **计划缺口（已补进 0001）**：菜单栏实际渲染着「查看作品页面」按钮（`gui.menuBar.seeProjectPage`）。来源是上游
  `render-gui.jsx` 默认打开 `enableCommunity`，计划只替换了反馈按钮，没覆盖它。点一下界面就切成播放页形态
  （项目输入框 + 页脚外链，编辑器消失，刷新才回来）。处置 = 与 `canManageFiles` / `canEditTitle` 并排加
  `enableCommunity={false}`，守卫测试在 `test/platform-pages.test.mjs`（必须排在 `{...props}` 之后才盖得住）。
- **偏离计划**：`DocumentationLink` 渲染 `null`，不是计划写的纯文本 `<span>`。它唯一的使用处是设置弹窗每项帮助
  末尾的「了解更多」，留一句点不动的文字会让学生去点。实测 9 项帮助全部展开后「了解更多」出现 0 次。
- **计划外追加（同一文件，一并进 0008）**：`<TWNews />` 不再挂载。那是 Chromium 157 文件对话框缺陷的英文通告，
  平台不提供文件打开 / 保存，与平台无关。
- lint：`menu-bar.jsx` 上游基线就有 27 个 error（未用的 import 等）。改后仍是 27 个、零新增；为此删掉了只被反馈
  按钮用到的 `APP_NAME` import。基线对比用 `git show <基线>:<文件> | npx eslint --stdin --stdin-filename <文件>`。
- 浏览器核对（1512x804）：菜单栏为 `Settings | 编辑 | 高级 | 致谢与许可`；「致谢与许可」的地址是同源
  `credits.html`、新标签页打开，点击后新标签页标题「TurboWarp 致谢与许可」；全程 0 个外部请求。

### 外链清点（Task 4 起累积；除注明外本任务不动，留检查点裁定）

| # | 位置 | 指向 | 平台内可达性 | 实测 / 依据 | 建议 |
|---|------|------|-------------|------------|------|
| 1 | 启动页模板 `src/playground/index.ejs` | 启动失败提示里的「Please report」→ MIT Scratch 网站；meta description、noscript 里的 TurboWarp Desktop | 在 DOM 里但 `hidden`，引擎脚本启动失败时才可见 | Task 5（0009）处理 | — |
| 2 | 播放页形态 `src/playground/render-interface.jsx`（页脚文档 / 反馈 / 源码 / 隐私、项目输入框） | docs.turbowarp.org、MIT Scratch 网站、github.com | 不可达：唯一界面入口是「查看作品页面」按钮，0001 已关 | 守卫 `platform-pages.test.mjs` | 不处理 |
| 3 | 打包器集成 `src/lib/tw-packager-integration-hoc.jsx` | packager.turbowarp.org | 按钮在「文件」菜单（平台不显示）。另有一个 message 监听：打包器页面主动打开平台引擎并发 `ready-for-import` 时，会把作品 sb3 回传给该源 | 休眠 | 建议显式关闭（+1 补丁），待裁定 |
| 4 | 教程库与教程卡 `src/containers/tips-library.jsx`、`src/components/cards/cards.jsx` | wistia 视频；同源未发布路径 `/projects/<id>/editor` | 不可达：菜单栏没有教程按钮（`onOpenTipLibrary` 只在高阶组件里定义，无人调用） | — | 不处理 |
| 5 | 云变量主机 `src/playground/render-gui.jsx` | `wss://clouddata.turbowarp.org`（`cloud_host` 参数被入口守卫剔除，恒为默认值） | **Task 8 已处置**：平台入口显式传 `cloudHost={null}` / `hasCloudPermission={false}` / `canUseCloud={false}`（`src/playground/platform-entry.jsx`，零补丁）。处置前连接只差作品 ID（通话层直接 `vm.loadProject`，加载态是 `SHOWING_WITHOUT_ID`） | 修前「建立一个变量」对话框有「云变量」复选框 1 个 → 修后 0 个；VM 云设备无 provider、未连接 | 已处置（见 Task 8） |
| 6 | 云变量说明卡 `src/components/tw-cloud-variable-badge/` | docs.turbowarp.org | 不可达：只在播放页形态渲染 | — | 不处理 |
| 7 | 遥测 `src/containers/tw-windchime-submitter.jsx` | windchimes.turbowarp.org | 不触发：构建变量 `ENABLE_WINDCHIMES` 为空即视为退出，且还需要作品 ID | 0007 把该变量规范成空串 | Task 7 的构建脚本不得设置该变量 |
| 8 | 安全策略 `src/containers/tw-security-manager.jsx` | `*.turbowarp.org`、GitHub / GitLab API、GameJolt 免询问放行；`extensions.turbowarp.org` 的扩展免沙箱自动加载 | 自身不发请求；只对带自定义扩展的作品生效（平台不加载自定义扩展） | — | 休眠；是否换成平台自己的放行清单，待裁定 |
| 9 | 作品加载失败弹窗 `src/components/tw-invalid-project-modal/` | turbowarp.github.io（sb3fix） | 不可达：只有「从文件打开」会弹；通话层直接调 `vm.loadProject` | — | 不处理 |
| 10 | 作品元数据与取稿 `tw-project-meta-fetcher-hoc.jsx`、`project-fetcher-hoc.jsx` | trampoline.turbowarp.org、projects.scratch.mit.edu、assets.scratch.mit.edu | 不可达：只在地址栏带作品 ID 时触发 | — | 不处理 |
| 11 | 致谢页 `credits.html`、`src/playground/credits/credits.jsx`、`users.js` | MIT Scratch 网站、GitHub；头像图 `trampoline.turbowarp.org/avatars/<编号>`；署名链到 `scratch.mit.edu/users/<名>/` | 可达（菜单栏「致谢与许可」，新标签页打开） | 许可与署名按设计保留。Task 8 实测（开发服务直取致谢页）：94 张头像全部加载成功，65 个署名链到个人页，另有 `turbowarp.org`、`scratch.mit.edu/credits`、`scratch.mit.edu/donate` 三个链接。学生点开这一页就向第三域发请求，并且能点出去 | 署名文字保留；头像图与个人页链接是否去掉（改 `credits.jsx` / `users.js`，+1 个被补丁文件），或只在平台侧用内容安全策略拦图片，待裁定 |
| 12 | 设置弹窗帮助文案（zh-cn 上游翻译）、页面标题 | 无链接 | 可达 | 文字含「TurboWarp 编译器」「TurboWarp 加载作品文件时」「Scratch 的 300 个克隆体限制」；标题「TurboWarp - 让 Scratch 作品快如闪电」 | 标题归 Task 6；文案是否改写，待裁定 |
| 13 | 「设置」菜单的语言列表 | 无链接 | 可达：80 多种界面语言可切换 | — | 面向 K12 是否只留中英文，待裁定 |
| 14 | 「编辑」菜单的「更改用户名」 | 无链接（写本地存储） | 可达；用途只有云变量 | — | 平台无云变量时是否隐藏，待裁定 |
| 15 | micro:bit 固件提示 `src/components/connection-modal/update-peripheral-step.jsx` | microbit.org | 不可达：micro:bit 不在扩展白名单 | — | 不处理 |
| 16 | 生产包 `js/pentapod/platform.*.js` 里的字面量 | `clouddata.turbowarp.org` ×2、`packager.turbowarp.org` ×3、`trampoline.turbowarp.org` ×6、`extensions.turbowarp.org` ×32、`docs.turbowarp.org` ×8、`scratch.mit.edu` ×75 | 字符串随包发布；对应的代码路径即本表各行 | 运行期对第三域的请求 0（Task 7、Task 8 两次网络清点） | 不处理：压缩器摇不掉的字面量，清零要改上游源码 |
| 17 | 插件入口分块 `js/pentapod/addon-entry-*.js`（60 个）、`addon-default-entry.*.js`、其余 16 种语言的 `addon-l10n-*.js` | 无外链（个别分块内含插件自己的 `github.com` 地址）；合计 1,096,223 字节，约 1.05 MiB | 永不请求：入口强制 `addons=`（空），没有任何插件启用（见 Task 8） | Task 7、Task 8 两次网络记录里入口分块请求都是 0 | 不进首屏，只占发布体积；是否从产物剔除，待裁定 |

核对方法（可复跑）：`$B newtab http://localhost:8603/platform.html?locale=zh-cn` → 轮询菜单栏出现「致谢与许可」→
`$B eval` 脚本逐个展开菜单与「高级」弹窗读链接 → `$B network` 过滤非 localhost。注意 `$B tabs` 每行格式是
`[id] 标题 — 地址`（标题在前），按钮组件渲染的是 `span[role="button"]` 不是 `<button>`。

## Task 5 启动页模板与致谢页源码链接

- **计划外追加（并入 0009）**：`index.ejs` 里的 PWA 清单链接与苹果主屏图标链接一并删除。0007 已让平台包不出
  `manifest.webmanifest` 与 `images/**`，链接留着只会 404。
- **偏离计划（文案）**：源代码一段不照计划写「{APP_NAME} 以 GNU GPL 协议发布」——整个平台并不是 GPL，受约束的只是
  编辑器。改写为「本编辑器基于 TurboWarp（GNU GPL v3）构建，对应的完整源代码见：<地址>」。许可版本取自引擎仓
  `package.json`（`GPL-3.0`）与 `LICENSE`。
- 致谢页是第三方链接的合法去处，所以**不进**外链守卫的文件清单；另加文本守卫（`platform-pages.test.mjs`）：
  源代码一段必须由构建变量 `PLATFORM_SOURCE_URL` 门控，且 0007 把该变量规范成空串。
- 核对（开发服务直取页面）：`platform.html` 里第三方主机字样 0 处、清单 / 图标链接 0 处，启动失败提示为
  `Something went wrong. The information below may help.`；`credits.html` 标题「TurboWarp 致谢与许可」，未设置
  构建变量时「源代码」一段不出现。**设置了变量时的显示留到 Task 7 的生产构建核对**（那里会带上该变量）。

## Task 6 默认作品替换 + 品牌名构建变量 + package.json 冻结

计划内三步照做：`platform-tools/build-default-project.mjs` 产出 `override-default-project.sb3`（0013）与
`validation/builtin-assets.json`；品牌名走构建变量（0011）；`package.json` 冻结为 0012。计划外追加与偏离如下。

### 默认作品与内建素材

- **计划缺口（缓存，已补）**：引擎只在 `override-default-project.sb3` 为空时才把默认作品的素材连同作品交给内建
  缓存（`src/lib/default-project/index.js`）。包非空后默认作品自己靠解包加载（零请求），但素材不进缓存——之后经
  JSON 载入的作品一旦引用这些 md5 就去网络素材路由取，取不到时**静默换成占位造型**。处置 = 平台自有文件
  `src/platform/default-project-assets.js` 的 `cacheProjectAssets(sb3, storage)`：平台入口在渲染界面之前按 md5 把包里
  的素材写进同一个缓存。默认作品与后续作品都零请求。
- **素材数据形态契约**：必须是 `Uint8Array`（与引擎自己解包读素材一致，`file.async('uint8array')`）。音频引擎解码时
  直接取 `data.buffer`（scratch-audio `AudioEngine._decodeSound`），给裸 `ArrayBuffer` 会解码报错，**引擎不声不响把音效
  换成默认的**（真浏览器实证：修前 `soundAsset` 不是 `pop`，修后为 `d8634068`）。JSZip 4.0.0 对 STORE 与 DEFLATE 条目
  都返回恰好等长的 `Uint8Array`，由测试断言钉住，不另写复制分支。
- 偏离计划（数字）：`buildSb3()` 产出 `Buffer` 不是 `ArrayBuffer`；sb3 实际约 10KB，不是计划写的「约 3xxx bytes」。
- 舞台在作品 JSON 里的 `name` 运行时不生效（界面按译文显示「舞台」）。
- 计划里的方块造型 md5 写错了：方块与平台后端 `makeCodeDrawnCostume()` 逐字节一致，真实 md5 是
  `61afb872300d4e1e8af43334afaee305`；计划里的 `9c713729…` 是 Phase 0 验证台自带样例的另一张 SVG。两份计划已更正。

### 通话层载入流程（计划外，全部由真浏览器核对时暴露）

- **造型 / 背景页签打开时直接 `vm.loadProject`，画图编辑器崩**（`Cannot read properties of undefined (reading 'asset')`）：
  清场时字体管理器发变更事件，画图编辑器同步重渲染去读已销毁角色的造型。加载页只是盖在上面的浮层，编辑器并不卸载，
  所以走界面的载入状态修不了。处置 = 载入前先发布一次「没有编辑目标」（页签因无编辑目标不渲染，编辑器先卸载），
  这一步必须保留。`window.ReduxStore` 是上游无条件暴露的，零补丁可用。
- **启动竞态**：`ready` 原先在 `__PLATFORM_VM` 一出现就广播，早于默认作品载完；`installTargets` 只追加不清场，
  两次载入交错会让运行时同时留有两套角色。实证危害（绕过通话层直连 VM）：两次 `vm.loadProject` 都报「成功」，
  台上留下两个舞台加两套角色，且不报任何错。处置 = `src/platform/gui-load-gate.js`（界面状态闸门：`begin/end/abort`）
  + 通话层排队（在途载入期间的读请求排其后，取回的是新作品而不是清场到一半的空作品）。实证：引擎页第 318ms 时
  通话层已挂上，此刻发载入；`ready` 到 416ms 才广播；载入 445ms 完成，台上恰好是一个舞台加抢先载入的角色。
  **`ready` 因此比原先晚约 100ms**，平台侧等 `ready` 的超时口径须知悉（待告知）。
- **载入在清场之后失败**对引擎自己产出的作品实际到不了：校验（含 TurboWarp 的自动修复）在清场之前，`sb3.js` 里
  没有显式 throw / reject，扩展白名单过滤之后也到不了拒绝分支。单测钉住行为即可，不另做备份回灌。
- **载入失败后页签跳走**：`project-fetcher-hoc.jsx:93` 在「载入态 → 展示态」时一律切到代码页签，不分成败。平台上的
  载入失败多半是 AI 产出的 JSON 没过校验，是一等公民的失败路径；学生正在画造型，失败后被甩到代码页签会被当 bug 报。
  处置 = 闸门新增 `abort()`（载入没开始成 / 清场前失败 → 界面原样退回载入之前，含页签），与 `end()` 分开。
  实证：`ok:false` 后界面与载入前一字不差（停在背景页签、画图编辑器挂着、编辑目标是舞台、舞台像素没变、无错误）。
- 载入**成功**后编辑器回到代码页签：上游行为（回到展示态时切到代码页签），与用户自己打开作品一致，未改。
- 观察项（未处置）：失败载入后界面 store 的「已修改」标记被上游 `onLoadedProject` 流程复位为 `false`，界面自己的
  标记丢失（通话层仍通知了平台）。可在 `gui-load-gate.js` 的 `begin/abort` 里保存并恢复。

### 载入后的假「作品变了」

按发现顺序记，后一条推翻或扩大前一条的结论：

1. **角色重名**：`installTargets`（`virtual-machine.js:851`）对每个角色 `renameSprite` 保证名字唯一，名字真变了走
   `emitTargetsUpdate()`（默认 `triggerProjectChange = true`）→ 平台在 500ms 防抖后收到一条 `projectChanged`。
   第一版处置 = 载入成功时撤掉到那一刻攒下的通知，失败且界面原样退回时保留。
2. **这个处置不够**：`Blocks.createBlock` 每建一块积木就发一次 `PROJECT_CHANGED`，任何带积木的作品载入时都会发。
   实测一次 12602ms 的慢载入，500ms 防抖在 2252ms 就到点，`projectChanged` **在 `loadResult` 之前**发给了平台。
   快载入靠「结束撤回」盖得住，慢载入就漏出去。处置改为**载入进行期间直接按下不发**（`loading = true`），
   载入失败且界面原样退回时补发。
3. **更一般的根因：工作区重建的回声事件**。界面收到 VM 的工作区更新后按 VM 自己的积木 XML 重建 Blockly 工作区
   （`src/containers/blocks.jsx` 的 `onWorkspaceUpdate`）：摘掉 `vm.blockListener` → 清工作区并重建（Blockly 把删除 /
   新建 / 移动事件排队）→ 同步挂回监听 → 一个宏任务后派发 → 事件全部进了 VM。并与上游自己的载入流程并排量过，
   时间线一模一样，**是上游固有时序，不是通话层引入的**。VM 侧：`create` 遇已存在的积木不动；`move` 无变化不报；
   `delete` 只要 VM 里有同 ID 的积木就真删、连带子积木、每删一块报一次。于是：

   | 场景 | 修前 VM 发射 | 修前平台收到 | 修后 VM 发射 | 修后平台收到 |
   |---|---|---|---|---|
   | 首次载入（工作区空） | 5 | 仅 `loadResult` | 5 | 仅 `loadResult` |
   | 同 ID 再载入（重新载入 / 恢复到已存版本） | 16（载入中 5 + 5 删 + 5 建 + 1 挪） | `loadResult` + 假 `projectChanged` | 5 | 仅 `loadResult` |
   | 代码→造型→代码 来回切一次（`vm.refreshWorkspace`） | 11 | 1 条假 `projectChanged`、界面置脏 | 0 | 无 |
   | 造型页签打开时载入 | 5 + 晚到一批 | 载入结束后 508ms 漏 1 条 | 5 | 仅 `loadResult` |
   | 换角色 | — | — | 0 | 无 |

   处置两层：**源头** = 扩展补丁 0006 的成功路径（重建前记下 `Events.FIRE_QUEUE_.length`，重建后 `splice` 掉这一程追加
   的事件；重建前已入队的保留），已重冻；**防线** = 通话层 `settleAfterLoad`（`vm.loadProject` 了结后再让出宏任务，
   直到有一整个宏任务 VM 没再报，上限 `SETTLE_TURNS = 20`）。
   修后回归：挪动 / 改字段 / 删积木带愈合 / 从抽屉拖入新积木 → VM 各收到对应事件、各通知 1 条；绿旗后 x=50；
   同 ID 再载入后步数值保持数字 `50` / `20`（原先被回声删了重建后变成字符串 `"50"`）。
4. **存盘时积木 ID 被改写**：取回的作品 JSON 里积木 ID 是 `c/a/b/d`，不是载入的 `h1/p1/p2/m1`。出处 =
   `scratch-vm/src/serialization/tw-compress-sb3.js`（只压缩积木与注释的 ID，按被引用次数排序，引用最多的拿最短 ID；
   `sb3.js:770` `if (allowOptimization) compress(obj)`）。`vm.toJSON()` 与 `vm.saveProjectSb3()` 同样改写；
   `vm.toJSON(null, {allowOptimization: false})` 可保留原 ID（project.json 变大）。**平台侧不得把积木 ID 当跨存盘的
   持久标识**；是否关掉这项优化待裁定。数字变字符串本身是 Scratch 的合法形态（`Cast.toNumber`），执行结果一致。
5. 顺带记两条基线（不是回归，勿再排查）：工具箱刷新时 VM 的 `blocklyListen` 会收到抽屉积木的 `move` 事件
   （积木 ID = opcode），VM 里没有这些积木，无任何效果；VM 内部输入的形态是对象 `{name, block, shadow}`
   （`sb3.js:939-963`，TurboWarp 的改法），不是 JSON 里的数组——读形态要走 `requestProject` 取 JSON，不读 VM 内部。

### 素材宿主与缺失素材

- **`assetHost` 留空的代价（偏离计划，已改默认值）**：计划把「`PLATFORM_ASSET_HOST` 留空 = 与引擎同源」写成默认接法。
  实测素材取数走 `ProxyTool = [FetchWorkerTool, FetchTool]`：先在 **worker**（`worker-loader?inline` 的 Blob worker）里
  fetch，失败再回落主线程。留空时素材地址是相对路径，在 worker 里解析不了 → reject → `@turbowarp/scratch-storage` 的
  `safer-fetch.js` 把它当网络层失败重试两轮（间隔 `(次数 + 随机 − 1) × 5000` ms，合计 5–15 秒）→ 回落主线程。
  **任何不在内建缓存里的素材都先白等 5–15 秒。** 实测：同一页面留空时缺失素材载入 6288 ms，改成绝对地址后 51 ms
  （干净页面上另一轮 41 ms）。处置 = 留空时回落到
  `window.location.origin`（绝对地址在 worker 里直接出结果），守卫在 `platform-pages.test.mjs`。两份计划已更正。
- **缺失素材静默换占位**：每个缺失素材要等 8.4–9.3 秒才换占位图，且不缓存「缺失」这个结论，每次载入都重等；
  `loadResult` 仍是 `ok:true`，平台无从得知。是否在 `loadResult` 里上报，待裁定。
- 控制台里 `Storage request … failed` 一类警告来自 safer-fetch 的重试（`console.warn`），不是回归。

### 界面文案与元数据

- **标题副标题带 Scratch 字样**：运行时标题是 `${APP_NAME} - ${默认标题}`（`render-interface.jsx:202`），zh-cn 译文是
  「让 Scratch 作品快如闪电」，违反「不出现 Scratch」。处置 = 默认标题只写产品名，并入补丁 0001，测试钉住。
- 菜单栏显示英文 `Settings`：上游 zh-cn 译文表的缺口（`gui.menuBar.settings` 在简体中文表里就是英文原值；同批还有
  `language` / `modeMenu` / `normalMode` / `caturdayMode` 与监视器右键菜单的 `hide`）。平台界面上实际露出来的只有菜单栏
  这一处。归「界面文案残留」待裁定项，未擅自扩范围。
- **存盘元数据 `meta.platform`** 写着 `TurboWarp` 与 `https://turbowarp.org/`：来自 scratch-vm 的 `engine/tw-platform.js`，
  存盘时由 `sb3.js:765` 盖到作品 JSON 上。`sb3.js:1493-1508` 还拿它判「换平台保存」并触发 `PLATFORM_MISMATCH`，
  **不能随手改**，是否替换待裁定。
- **编辑后离开页面会弹浏览器原生的离开确认，而且只要改过就一直弹**：`project-saver-hoc.jsx:60` 挂了
  `window.onbeforeunload`，界面 `projectChanged` 为真时拦导航。通话层没有「平台已存盘」的消息，界面的标记要等下一次
  载入才复位。是否加一条「已存盘」消息来复位，待裁定。

### 工具与测试坑（复查时省时间）

- `$B eval <file>` 只吃文件，行内表达式用 `$B js "<expr>"`；单次上限 30 秒，长流程拆 start / read；探针注释里不能出现
  「数字紧接右括号」（会让 eval 返回空）。
- 每条求值前 `$B tab <id>` 并**确认输出恰为 `Switched to tab <id>`**：出现过瞬时的 `Tab not found`，随后的求值会落到别的
  标签页上。每个探针开头加地址守卫，不在自己的页面上就直接返回。
- 页面有未保存改动时 `goto` 会被离开确认拦下并报 `net::ERR_ABORTED`（页面其实没重载）。重载前先复位界面的
  `projectChanged`，重载后确认探针已不在、`performance.now()` 很小。
- 改源码后开发服务会重编译，但**已打开的页面不会自动重载**。`$B console` 的缓冲跨标签页共享。
- 这个 Blockly 版本没有 `setXY`（用 `moveBy`）；`window.Blockly` 全局只有 6 个键，`Events` 在闭包里取不到；抽屉里的
  积木点一下不会新增，要按下并拖过阈值；角色项选择器只匹配角色（不含舞台）。
- node:test 的 `mock.timers.tick()` 只触发拨之前已排好的定时器，拨的过程中新排的要下一次拨才触发。
- 验证台自带三项在**最终构建**上复测（回声补丁与两处修复都在）：首屏 436 ms（线 10000）；画笔样例载入
  `ok；未识别积木 0`；全回路 x5 跑在带积木的画笔样例上（每轮取回的都是同一份 JSON，积木 ID 相同 = 同 ID 再载入）
  = 40 / 53 / 38 / 44 / 40 ms（线 3000），全程零 `projectChanged`；取回积木数 4、顶层 `extensions=["pen"]`。
  默认作品核对：`舞台 + 角色1`，造型「形状」，背景 白色 / 天空 / 草地 / 夜空，中心 `76,151,255`，四周全白，无团子猫。
- 收尾门：`npm run test:unit` 95/95；`npx eslint src/platform/bridge.js src/playground/platform-entry.jsx
  src/containers/blocks.jsx` 退出码 0；补丁 0006 已重冻（38 行），从基线 `git apply --check` 通过。

## Task 7 生产构建脚本与产物自检

交付：`platform-tools/build.sh`（校验构建期常量 → 默认作品 → webpack 生产构建 → 产物自检）、`validation/check-build.mjs`、
`validation/serve.mjs`（`PORT` / `ROOT` / `ASSET_DIR` / `BACKEND_SAMPLES_DIR` 走环境变量）、
`test/check-build.test.mjs`（计划外补的：自检 12 条失败路径）。

### 发现与处置

- **补丁 0007 里 `static/` 的拷贝排除规则此前从未生效**。Task 5 写的是 `ignore: ['favicon.ico', …]`，产物里照样有
  `embedtest.html`、`embedtestbad.html`、`privacy.html`、`favicon.ico`、`manifest.webmanifest`、`images/`、`microbit/`
  （固件约 1.1M），是产物自检抓出来的。根因：`from` 是目录时，copy-webpack-plugin 6.4.1 把 glob 变成绝对路径并按
  绝对路径匹配文件（`node_modules/copy-webpack-plugin/dist/index.js:136-200`），排除规则必须写成 `**/…`；不带前缀、
  带 `static/` 前缀两种写法实测一条都排不掉。处置：六条规则全部改成 `**/…`，重冻 0007（134 行）。
  **此前「这些文件不出包」的说法以本条为准。**
- **自检比计划稿加强了三处**。计划稿逐个点名不该出的页面（`editor.html`、`player.html`……），漏掉 `privacy.html` 与
  `embedtest*.html` 正是这个原因。改成：页面按白名单查，只许 `credits.html` + `platform.html`；`PLATFORM_ORIGINS`
  是构建期常量，**必须原样在包里**——没进包时包里是开发默认值（localhost），引擎对真实平台一律不回，而页面本身看不出
  任何异常，自检是唯一能拦住它的地方；统计上报的端点不在包里（`ENABLE_WINDCHIMES` 构建时不设，上报代码连同端点一起
  被 `if` 挡在包外）；脚本块查整包而不只 `js/`（通话层的代码被分到哪个块由分包决定）。
- **自检的失败路径要自己有测试**。第一版只用真实产物验过「通过」，直到一次意外构建才碰到第一条断言。补
  `test/check-build.test.mjs`：最小假产物 + 逐条制造失败（多出 / 缺少页面、固件与图标出包、验证通道标记进包、生产通道
  标记缺失、上报端点在包里、入口页残留第三方主机、标题不是品牌名、白名单没进包或只进了一半、没有构建目录）。
- **`build.sh` 的守卫漏了一种写法，导致一次意外的完整构建**：白名单末尾多一个逗号时 `IFS=',' read -r -a` 吞掉末尾空字段，
  没被拦住，脚本一路构建到底。处置：`case` 单独拦开头逗号、末尾逗号、双逗号，三种写法复验都被拦。
- **非内建素材在平台侧必须取得到**。生产包里没有 `registerAsset`，素材只能走素材宿主 `/internalapi/asset/{md5}.{ext}/get/`。
  画笔样例的两张 Scratch 标准素材在冒烟环境里 404 后**静默占位，`loadResult` 仍是 `ok:true`**。后端样例用到的素材都要先在
  平台侧就位（配套计划 Task 3 的前置条件）。

### 生产构建

- 命令：`NO_INSTALL=1 PLATFORM_ORIGINS='http://localhost:5173,http://localhost:8602' PLATFORM_SOURCE_URL='https://example.com/platform-block-engine' ./platform-tools/build.sh`
  → `check-build ok: …/build`、`done: build/ ( 17M)`，退出码 0。日志 0 个 ERROR，WARNING 只有 webpack 的体积提示
  （入口合计 6.82 MiB）。
- 默认作品 sb3 重新生成后与冻结件 `patches/0013-default-project.sb3` 逐字节一致。
- 构建前守卫：12 种写错的配置（不给白名单；白名单带末尾斜杠 / 路径 / 空格 / 末尾逗号 / 双逗号 / 开头逗号 / 非 http；
  素材宿主缺协议 / 带末尾斜杠；源码地址非 http）全部在构建前被拦；`bash -n` 通过。

### 生产包浏览器冒烟（验证台 8602 → 生产包 8604，真实跨源）

| 项 | 结果 |
|---|---|
| 引擎 ready | 日志「引擎 ready」，每次文档载入恰一条 |
| 首屏 ×3 | 244 / 210 / 217 ms（线 10000；开发构建此前 436 ms） |
| 验证通道 | `layoutProbe` / `greenFlag` / `setAssetHost` / `registerAsset` 各等 1.5 秒，全部无回复，期间零消息 |
| 载入 `pen.project.json`（生产通道） | `ok；未识别积木 0；跳过 []`，51 ms |
| 全回路 x5（带积木样例，同 ID 再载入） | 31 / 29 / 30 / 30 / 22 ms（线 3000） |
| 取回 | 积木数 4，顶层 `extensions=["pen"]`，积木 ID `画笔:a,b,c,d` |
| 假「作品变了」 | 全程 `projectChanged` 0 条；收到的消息只有 loadResult 7、projectPayload 6、stageSnapshot 1 |
| 内建方块免注册 | 载入引用 `61afb872…` 的作品 22 ms ok；舞台快照 960x720，中心与边缘像素 `76,151,255`（方块蓝），角落白；对方块与白背景的请求数为 0（内建缓存命中） |
| 网络（验证台页） | 改掉 iframe 写死的 src 之后重载：34 条到 8604、1 条到 8602（验证台页自身），零非 2xx，零 8603 |
| 网络（生产页顶层） | 45 条全部 `localhost:8604`，零非 2xx；零第三域 |

生产入口页顶层（`http://localhost:8604/platform.html?locale=zh-cn`，`parent === window`：把 `window.postMessage` 换成记录器
收通话层的全部回复；伪造平台消息用 `MessageEvent` + 指定 `origin` 走真实的 `onMessage`）：

| 场景 | 结果 |
|---|---|
| 外观 | 标题「积木编程」；菜单栏「Settings 编辑 高级 致谢与许可」，唯一链接是「致谢与许可」→ `credits.html`（`target=_blank`、`rel=noreferrer`）；页内无站外 `<a>` |
| 来源校验 | 真自发一条（来源是引擎自己的源 8604）无回复；伪造非白名单来源 8601 无回复；白名单 8602、5173 都回 `projectPayload` |
| 验证通道 | 四类各发一条，无回复 |
| 代码页签载入 → 同 ID 再载入 | 都 ok，零通知 |
| 造型页签打开时载入 | ok；画图编辑器确已打开，成功后回到代码页签 |
| 造型 → 代码 → 造型 → 代码 | 零通知，界面未置脏 |
| 用户改动（挪帽子积木） | 收到 1 条 `projectChanged`，界面置脏 |
| 载入失败（发一份不是作品的字符串） | `ok:false`（`SyntaxError`）；界面仍在展示态、加载页未开、停在造型页签、角色不变、不报错；**「已修改」标记被复位**（见 Task 6 观察项） |
| 失败后再载入 → 绿旗 | ok；x=50 |
| 页面错误 | `window` 的 error / unhandledrejection 监听为空 |

致谢页（带 `PLATFORM_SOURCE_URL` 构建）：标题「积木编程 致谢与许可」；「源代码」一段为「本编辑器基于 TurboWarp（GNU GPL v3）
构建，对应的完整源代码见：<地址>」（地址是链接）。

### 新发现的观察项（未处置，留检查点）

- 入口合计 6.82 MiB（webpack 体积 WARNING 的口径）；生产站点要开 gzip / brotli，首屏才有余量。
- `build/sw.js`（173 字节）是上游 `src/playground/service-worker.js` 的产物，只在设了 `ENABLE_SERVICE_WORKER` 时才登记，
  不设即无害；要彻底不出包需再加一条拷贝排除规则。
- `<html>` 没有 `lang` 属性；启动页模板（`index.ejs`）里的兜底报错文案仍是英文（`Something went wrong…`、
  `Click here to reset caches`、`… requires JavaScript`）。
- 致谢页正文是上游英文（`Credits`、`The 积木编程 project is made possible by the work of many volunteers.`），其中
  「Scratch」出现 5 次（署名所需）；菜单栏 `Settings` 英文（Task 6 已记）。
- 页面地址会被上游状态管理追加成 `platform.html?locale=zh-cn&addons`（Task 2 已记，不影响）。

### 工具坑（本任务新增）

- copy-webpack-plugin 目录型 `from` 的排除规则必须 `**/` 前缀（见上）。改排除规则后要看产物清单，不能只看构建成功。
- `$B closetab <id>` 在浏览工具守护进程刚起来时报 `Tab <id> not found`，标签页其实还在：关完用 `$B tab <id>` 复核
  （输出须恰为 `Switched to tab <id>`）。
- 验证台用 `/引擎 ready/g` 数 ready 会把初始日志行「页面就绪，等待引擎 ready…」算进去；数的时候跳过第一行。
- 顶层生产页要再导航时先 `window.onbeforeunload = null`（离开确认挂在 `project-saver-hoc.jsx`）；dispatch
  `SET_PROJECT_CHANGED false` 复位不了界面的「已修改」标记。
- 本仓 `.eslintignore` 忽略 `test/*`；`.mjs` 显式传给 eslint 时会按仓库规则查（`object-property-newline`、
  `newline-per-chained-call`、`no-undefined`），`res.end(undefined)` 要写成 `res.end(null)`。
- 验证台的 iframe 不再写死 `src`，由脚本按 `?engine=` 统一赋值：写死的话改指生产包时浏览器仍会先向开发引擎发一条请求。

### 收尾门

- `npm run test:unit` 107/107（95 + 自检 12）；`npx eslint validation/serve.mjs validation/check-build.mjs webpack.config.js` 退出码 0。
- 真浏览器核对见上两表。`validation/serve.mjs` 改动后重启了 8602 / 8604 两个服务，GET / HEAD / 405 / 越界 404 / 素材路由复核通过。

## Task 8 验证遗留量测

交付：验证台新增 `measureMinWidth`（六档）/ `measureMinWidthFine`（二分细查）/ `layoutAt`（单档量测）/ `withPinnedDocument`
（把文档钉成目标大小）/ `countChanged`（载入期「作品变了」计数）；通话层 `layoutProbe` 多回 `viewport`（视口与文档尺寸）和
`edges`（舞台、外框下沿）。**计划外两处引擎改动**：占位积木（新模块 `src/platform/placeholder-blocks.js` +
`src/containers/blocks.jsx` 两行钩子，并入 0006）与云变量关死（`src/playground/platform-entry.jsx`，零补丁）。另：七个样例按
sb3 线格式改写、新增 `cloud-variable.project.json`、补 `test/validation-samples.test.mjs`（17 个）。计划稿写的「截图存
`validation/evidence/phaseB-*.png`」全部改成记量测数据（本次执行不产图）。

### 发现与处置

- **未加载扩展的积木：修前不是「变灰」，是整个角色的脚本消失**（计划稿的合格口径在引擎原生行为下不成立）。translate 样例
  载入后小猫工作区 0 块，VM 里 8 块，而 `loadResult` 照样 `ok:true`。机制链：opcode 没有定义 → 压缩版 Blockly 关着断言，
  `workspace.newBlock` 建出一个没有输入也没有连接的空积木 → `domToBlockHeadless_`（压缩 Blockly `core/xml.js:671-837`）读
  空连接抛 `Cannot read properties of null (reading 'isConnected')` → `src/containers/blocks.jsx` 的 `onWorkspaceUpdate`
  走进 catch，清空整个角色的工作区，同一角色里别的脚本也跟着看不见。
- **处置 = 占位积木**（`src/platform/placeholder-blocks.js`，140 行）。`onWorkspaceUpdate` 在把作品 XML 转成工作区积木之前，
  按这份 XML 里每种积木的实际用法，给还没有定义的 opcode 登记一个灰色（`#8a8a8a`）占位定义：首行文字「未加载的积木」；
  字段一律只读文字（`field_label`，值取自作品，学生改不了，也不会在工作区里凭空建变量）；`<value>` → `input_value`，
  `<statement>` → `input_statement`；连接按父节点定——放在取值口里的给输出口，接在脚本上的给上下连接，两种用法都出现时
  两种都给；tooltip「它的扩展在本平台没有启用，运行时这一块不执行（被跳过），前后的积木照常执行。不需要就把它删掉。
  （opcode）」。有真定义的不动；占位定义的用法没变也不重建；真扩展后来加载时顶掉占位定义。首版只给上下连接，放在取值口里
  的未知积木接不上，工作区照样被清空（混合样例的甲角色抓到），修成按父节点区分。钩子在 `src/containers/blocks.jsx:47`
  （import）与 `:484`（`registerPlaceholders(this.ScratchBlocks, dom)`，在 try 内、清空工作区之前），**属补丁 0006 的扩展**。
- **运行时行为如实记：没有实现的积木被跳过，后面的积木照常执行**（`node_modules/scratch-vm/src/engine/execute.js:384-386`，
  只有登记过实现的积木才进执行序列；VM 原生行为，本次没改）。取值口里的未知取值块取不到值（说话气泡显示 `undefined`）；
  非帽子型的未知积木在栈顶时，它下面那段没有启动点，不会运行。要不要改成「停在没加载的积木处」得动 VM，留给裁定。
- **云变量：修前「不合格」**——「建立一个变量」对话框里有「云变量」复选框（控件 text/radio/radio/checkbox，文案含
  「云变量 (存储在服务器上)」）。计划稿写的 `runtime.cloudManager` 这个属性不存在：云设备在 `runtime.ioDevices.cloud`，
  连接看 `provider.connection`。根因是上游外壳 `src/playground/render-gui.jsx:5-11` 默认带
  `cloudHost='wss://clouddata.turbowarp.org'`、`canUseCloud`、`hasCloudPermission`，平台入口原先照单传给了 GUI。能不能用云
  变量的判定在 `src/lib/cloud-manager-hoc.jsx:78-85`：`cloudHost && username && vm && projectId && hasCloudPermission &&
  !cloudVariablesDisabledByUser`，其中 `cloudVariablesDisabledByUser = !state.scratchGui.tw.cloud`（`:198`）。`tw.cloud` 是
  用户层开关，默认 true，只有「编辑」菜单的切换项和**默认不启用**的插件 `tw-disable-cloud-variables` 会改它；平台入口强制
  `addons=` 后没有任何插件运行，所以它恒为 true——云变量只能靠入口显式关。
- **处置**：`src/playground/platform-entry.jsx:31-35` 的 `CLOUD_DISABLED = Object.freeze({cloudHost: null,
  hasCloudPermission: false, canUseCloud: false})`，展开在 `assetHost` 之后（`:43-44`）。三项都要给：只关前两项时对话框里
  的复选框还在（hoc 自己算的「能不能用云变量」会被随后展开的上游属性里的同名开关盖回去），第一次修得不完整，补上第三项
  才关净。改动在平台入口文件里，不占补丁数。
- **插件固定：计划稿的表述要更正**。口径写的是「无 `static/addons-*.js` 分块请求」；实际是分块在 `js/pentapod/` 下，而且
  确实被请求了两个：`addons.*.js`（67,714 字节，插件管理器模块本体）与 `addon-l10n-zh-cn.*.js`（14,060 字节，中文文案）。
  要紧的事实是**没有任何插件运行**：`addon-entry-*` / `addon-default-entry` 分块请求 0 个，菜单栏无插件按钮，默认启用插件的
  界面痕迹（鼠标坐标、克隆体计数、调试器、积木计数、可搜索下拉、斑马纹等的选择器）全部 0 个。原因读源码确认：入口强制
  `addons=`（`src/platform/url-params.js:13-14`，Task 3 落地）→ `src/addons/settings-store-singleton.js:5-6` 走
  `parseUrlParameter('')`：`remote = true`，逐个插件 `setAddonEnabled(id, false)`，不读不写 localStorage
  （`settings-store.js:373-379`）。按「没有插件运行」的口径合格。60 个入口分块加默认入口共 1,096,223 字节随包发布但永不
  请求（外链清点表第 17 行）。
- **第 5 项：1440x900 及以上合格；1366x768 在 330px 对话栏下不合格，卡在舞台**。计划稿写的「1366x768 减顶栏工况须合格」
  不成立（见下表前两行）。

| 文档（括号内 = 计划稿的档名） | 330px 对话栏：舞台 / 积木区 / 判定 / 装得下 | 0px 对话栏：舞台 / 积木区 / 判定 / 装得下 |
|---|---|---|
| 1280x650（1280x720） | 408x306 / 598px / 不合格 / 装不下（文档宽 1024 > 视口宽 950） | 480x360 / 782px / 合格 / 装得下 |
| 1280x700（1366x768 减顶栏） | 408x306 / 598px / 不合格 / 装不下（同上） | 480x360 / 782px / 合格 / 装得下 |
| 1366x768（1366x768） | 408x306 / 610px / 不合格（卡在舞台）/ 装得下 | 480x360 / 868px / 合格 / 装得下 |
| 1440x789（1440x900） | 480x360 / 612px / 合格 / 装得下 | 480x360 / 942px / 合格 / 装得下 |
| 1536x830（1920x1080 缩放 125%） | 480x360 / 708px / 合格 / 装得下 | 480x360 / 1038px / 合格 / 装得下 |
| 1920x969（1920x1080） | 480x360 / 1092px / 合格 / 装得下 | 480x360 / 1422px / 合格 / 装得下 |

「文档」是验证台页的大小，引擎视口 = 文档减去对话栏。开发构建上两遍一致；生产包对关键几档复量（直接读 iframe 的
DOM，见工具坑）一致：视口 950x650 → 408x306 / 598px / 横向装不下；1036x700（1366 屏 + 330 对话栏）→ 408x306 / 610px /
装得下；1095x700 → 408x306 / 669px；1096x700 → 480x360 / 598px；1110x789 → 480x360 / 612px；1366x700 → 480x360 / 868px。

- 规律与机制：细查（高 700）**330px 对话栏刚好合格的最小宽度 1426px**（1425px 时舞台 408x306、积木区 669px），
  **0px 对话栏 1096px**（1095px 时 408x306）。门槛来自 `src/lib/layout-constants.js:41,46`（`FIXED_WIDTH = 480`、
  `UNCONSTRAINED_NON_STAGE_WIDTH = 616`）和 `src/components/gui/gui.jsx:177-182`：引擎视口宽 ≥ 616 + 480 = 1096 才给满尺寸
  舞台，否则 85%（408x306）；视口宽 < 1024 时编辑器内容横向装不下（引擎页不滚动，被裁掉）。积木区宽随视口宽单调变宽，
  从来不是卡点。外框高最大 652px：平台页给引擎 iframe 的高度要 ≥ 640px，否则舞台下沿被裁。
- 1366 宽的屏要合格，对话栏须 ≤ 270px（1366 − 1096）。三条处置都没量过，列出待裁定：对话栏做成 ≤270px 或可折叠
  （平台侧改动，零引擎补丁）；接受 85% 舞台（要改设计定的合格线，不建议）；补丁改 `UNCONSTRAINED_NON_STAGE_WIDTH`
  （1096 → 1024，新增 1 个被补丁文件，副作用未量）。
- **恢复点（TurboWarp Restore Points）在平台页仍启用**。`src/components/gui/gui.jsx:188` 挂着 `<TWRestorePointManager />`，
  `src/containers/tw-restore-point-manager.jsx:83` 监听 `PROJECT_CHANGED`，每次改动后按间隔（默认 300000 ms）把整个作品写进
  浏览器 IndexedDB（库名 `TW_RestorePoints`，`src/lib/tw-restore-point-api.js:23`；每组上限 12、总共 24，`:200-201`）。
  界面入口已关（「文件」菜单不显示），学生看不到也用不了这些记录，但它们会写进机房浏览器的存储里。实测（开发构建）：
  经引擎接口手动创建 7 → 8，删掉本次建的 1 条回到 7。关闭办法两选一，待裁定：(a) 给 `gui.jsx` 打补丁不挂管理器
  （新增 1 个被补丁文件，彻底，**推荐**）；(b) 零补丁，平台入口渲染前写 `localStorage['tw:restore-point-interval'] = '-1'`
  （`tw-restore-point-api.js:698-702`，负数 = 从不；等于平台代码替学生写一条浏览器存储）。

### 实测记录

| 项 | 开发构建 | 生产包（Task 8 重新构建后复核，验证台 8602 → 8604） |
|---|---|---|
| translate 样例 | 载入 `ok`、未识别 1；工作区 8 = VM 8（修前 0）；灰块 1（`translate_getTranslate`）；绿旗后 53 ms 气泡「世界」，线程停在说话块上到约 2037 ms，x 0 → 10（翻译块被跳过，移动照常）；取回 4 块、顶层 `extensions=["translate"]` | 载入 28 ms，`ok`、未识别 1、跳过 `[{"id":"translate","name":"翻译"}]`；iframe 内工作区 8 = VM 8，灰块描述「未加载的积木 Chinese hello」（字段 `LANGUAGE=Chinese`，`WORDS` 口里是原来的影子文字块），链 `h1 → t1 → s1 → m1`，tooltip 为新文案；`getOpcodeFunction('translate_getTranslate')` 为 undefined；取回 4 块 |
| 手删灰块 | — | `t1.dispose(true)` 后工作区 6 = VM 6、灰块 0、链愈合为 `h1.next=s1`；取回 3 块（帽子 / 说话 / 移动）且 `extensions: []`；平台收到 1 条 `projectChanged` |
| 混合样例（探针构造，两个角色，未启用的扩展 `mystery`） | 甲 14 块全可见：栈中的未知块 `VARIABLE=分数, KIND=big`、取值口里的未知取值块带输出口、两种用法都有的块、同角色另一段正常脚本；乙 6 = 6；甲 → 乙 → 甲切换后清单一致；灰块几何全部渲染（m3 112x48、u1 231x56、m4 112x48、r1 / r2 112x40）；绿旗后甲气泡 `say:"undefined"`、乙气泡「乙」、变量「分数」保持 5；取回甲 11 + 乙 4 块全部保留（`MESSAGE: [3,"f",[10,"问"]]`、`{"v1":["分数",5]}`、`extensions:["mystery"]`） | — |
| pen（回归） | 工作区 5 = VM 5、灰块 0；全回路 x3 = 49 / 47 / 40 ms；布局 舞台 482x362 / 积木区 684px；首屏 350–371 ms | 载入 31 ms `ok`、未识别 0；全回路 x3 = 38 / 23 / 34 ms；取回 4 块 `画笔:a,b,c,d`、`extensions=["pen"]`；首屏 ready 328 ms |
| 云变量 | 修后对话框控件 text/radio/radio、复选框 0、无「云变量」字样；先载入 `cloud-variable.project.json` 再测：云变量 1 个、云连接无 | 顶层生产页：对话框 text/radio/radio、复选框 0、无「云变量」字样，点「取消」后关闭；VM 云设备无 provider、未连接、云变量 0 |
| 插件 | 无插件入口分块请求，无插件界面痕迹 | 全新载入：`addons.*.js`、`addon-l10n-zh-cn.*.js` 被请求，入口分块 0 个；菜单栏 `Settings 编辑 高级 致谢与许可` |
| 载入期 projectChanged | 画笔、翻译样例载入期间各 0 条（计数从点「开始计数」到载入完成） | 全程 0 条 |
| 方块免注册 | — | 载入引用内建方块 `61afb872…` 的作品 19 ms `ok`；快照 960x720，中心与边缘像素 `76,151,255,255`（方块蓝），角落 `255,255,255,255` |
| 验证通道 | 五类消息都回复 | `layoutProbe` / `greenFlag` / `setAssetHost` / `cloudState` / `probeNewVariableDialog` 各发一条，全部无回复、期间零消息（`registerAsset` Task 7 已验） |
| 网络（顶层生产页全新载入） | — | 请求全部落在 `localhost:8604`：`platform.html`、`vendors~credits~platform.*.js`（165021B）、`platform.*.js`（6987561B）、blob、`addons.*.js`、`sb.*.js`（2052078B）、`addon-l10n-zh-cn.*.js`、字体与图标；零第三域；页面无新增错误 |
| 致谢页（开发服务直取） | 94 张头像全部加载成功；65 个署名链到个人页；另有 `turbowarp.org`、`scratch.mit.edu/credits`、`scratch.mit.edu/donate` | 同一份源码构建（外链清点表第 11 行） |

- 手删后是 6 不是 7：样例在两次量测之间改过，现在是 4 个非影子 + 4 个影子，删一块连带它的影子。
- 取回形态（`requestProject` 回的 `projectJson`）：`meta.platform` 为 TurboWarp、`meta.vm` 为 `"0.2.0"`、`meta.agent` 为空
  字符串；块 ID 全部重写（如 `画笔:a,b,c,d`）；被跳过的扩展出现在顶层 `extensions`。平台存回的应当是这份取回结果，
  块 ID 不能当稳定标识。
- 素材缺失：造型素材取不到时 `node_modules/scratch-vm/src/import/load-costume.js:346-380` 给造型打 `broken` 标记并静默
  占位，`loadResult` 仍是 `ok:true`（Task 7 已记）。上报口径现成：
  `vm.runtime.targets.flatMap(t => t.sprite.costumes).filter(c => c.broken && !c.broken.asset)`。是否让 `loadResult` 带
  「缺素材数」，待裁定（建议带，归接桥任务）。
- 校验器拒收（生产包实测）：积木缺 `opcode` / 取值口类型码乱写 / 角色缺 `variables` 三种都回 `ok:false`，`error` 是 620 字符
  的 JSON 串（`validationError` + `sb3Errors` 2 条 + `sb2Errors` 1 条，带每个出错位置）。**拒收后编辑器里仍是原先的作品**
  （取回不变），随后再载入正常。面向学生的提示要从这段原文里提取或改写，归接桥任务。
- 校验器放行（离线，与引擎同一个 `scratch-parser`）：字段写成对象、造型缺 `bitmapResolution`、云变量两元素、舞台改名、
  `layerOrder=0`（取回仍是 `[0, 1]`）、`[2, 积木, 影子]`。放行不等于对：字段对象会被反序列化丢掉，云变量两元素按普通
  变量载入。所以样例守卫（`test/validation-samples.test.mjs`）自己查形态，不只依赖校验器；舞台名与 `layerOrder` 两条
  断言是看着它在写错的样例上失败之后才留下的。

### 界面文案与残留（本任务见到的新增项，未处置，留检查点）

- 设置弹窗的帮助文案里有「TurboWarp」字样；菜单栏「Settings」仍是英文；「编辑」菜单里有「更改用户名」。
- 「编辑」菜单的云变量项在编辑器里点了会弹浏览器原生提示框（`src/containers/tw-cloud-toggler.jsx:25-31`）。
- 「设置」里可切换 80 多种界面语言；「高级设置」弹窗里有一批上游危险功能开关。
- 恢复点的提示文案指向「文件」菜单，而平台不显示这个菜单。`tw.username` 默认是一个随机名（`player` 加数字），写进
  浏览器存储。

### 待裁定（本任务新增）

1. 占位积木是新增的引擎行为改动（回退 = 去掉 `blocks.jsx` 的两行钩子与 import、重冻 0006）。
2. 未加载积木运行时「跳过继续」是 VM 原生行为，建议保持；要改成「停下」需动 VM。
3. 云变量已由入口三项关死；用户层开关 `tw.cloud` 仍为 true 且在编辑器里改不了。
4. 恢复点管理器仍挂载，推荐方案 (a)。
5. 1366 宽的屏在 330px 对话栏下舞台不合格（三条处置见上）。
6. 致谢页的头像外连与个人页链接（外链清点表第 11 行）。
7. 永不请求的插件分块是否从产物剔除（第 17 行）。
8. 界面文案与残留清单（见上）。
9. `loadResult` 是否上报缺素材数；校验器拒收的报错原文怎么呈现给学生。

### 工具坑（本任务新增）

- **生产包上不能调验证台的量测按钮**：验证通道被摇掉，`send()` 的 Promise 永不 resolve，页面会停在钉住的尺寸上。生产包
  要量布局就在 iframe 里直接读 DOM（`$B frame '#frame'`），尺寸由顶层页分步改、iframe 里挂 `resize` 监听记录。
- `$B frame --url <字样>` 是对所有 frame 的地址做子串匹配，顶层页地址的查询串里含同样字样时会切进主帧；切 iframe 用
  `$B frame '<iframe 的 CSS 选择器>'`，回顶层用 `$B frame main`。`$B frame --help` 会超时。
- `$B network` 与 `$B console` 的缓冲跨标签页共享；network 行没有时间戳，只能看缓冲尾部、按主机名过滤。
- 生产包里 `window.Blockly.getMainWorkspace()` 可用；生产构建里 `block.getHeightWidth()` 的值不是屏幕像素，不要引用。
- webpack 4 的 jsonp 全局名带项目名后缀；往它里面塞假分块时，模块键必须与执行入口用同一个 id，否则取到的是空对象；
  `export default` 的模块从 `[]` 取出后要再取 `.default`。
- `requestProject` 回的是 `{projectJson: "<字符串>"}`，探针里要取 `.projectJson` 再 `JSON.parse`。
- 气泡状态在 `target._customState['Scratch.looks']`，是普通对象；线程状态 0 RUNNING / 1 PROMISE_WAIT / 2 YIELD /
  3 YIELD_TICK / 4 DONE；恢复点元数据的 `created` 是秒。压缩版 Blockly 缺字段只告警不抛错；占位块的字段如果用
  `field_variable`，会以空名新建变量，所以一律用 `field_label`。
- sb3 线格式：积木字段是 `[值]` / `[值, id]`，云变量 `[名字, 值, true]`，造型带 `bitmapResolution`（位图 2、矢量 1）；
  取值口 `[1, 原始值]`（只有影子）、`[2, 积木编号]`（积木、无影子）、`[3, 积木编号, 影子编号]`（积木盖住影子，影子要
  真写在 `blocks` 里）。离线复现校验器的办法记在 `test/validation-samples.test.mjs` 文件头。
- 本仓 `test/*` 在 `.eslintignore` 里；显式 `--no-ignore` 查时，早先任务写的 `platform-bridge.test.mjs` 用例与
  `platform-pages.test.mjs` 有一批既有 error（`window` / `globalThis` 未声明、换行风格），不属 lint 范围，未动。

### 收尾门

- `npm run test:unit` 144/144；`npx eslint src/platform/bridge.js src/platform/placeholder-blocks.js
  src/playground/platform-entry.jsx src/containers/blocks.jsx validation/serve.mjs validation/check-build.mjs
  webpack.config.js` 退出码 0；新测试文件 `--no-ignore` 退出码 0（`platform-placeholder-blocks`、`validation-samples`），
  `platform-bridge.test.mjs` 本任务新增用例在 `--no-ignore` 下零 error。
- 生产构建（Task 8 改动后重新构建）：`NO_INSTALL=1 PLATFORM_ORIGINS='http://localhost:5173,http://localhost:8602'
  PLATFORM_SOURCE_URL='https://example.com/platform-block-engine' ./platform-tools/build.sh` → `check-build ok`、
  `done: build/ ( 17M)`，退出码 0，日志 0 个 ERROR。
- 真浏览器核对见上表。

## Task 9 台账闭环

日期 2026-12-02。计划里本任务只写了「重冻补丁、整理台账、干净检出重放、收尾门」；实际多出「发现与处置」里的 4、6、7 三条，都是按文档流程重放时才暴露的。

### 交付

- `apply-patches.sh` 重写：先对全部补丁 `git apply --check`，全部适用才落盘（任何一份不适用就原样报错退出，不动源码；在已打过补丁的本仓上实测退出码 1，停在 `--check`）；末尾做 0013 的文件覆盖；目标目录不是本仓时把 `patches/` 整目录拷过去（原因见发现 4）；支持目标目录参数。
- `patches/README.md` 重写为台账：13 行（编号 / 冻结文件 / 改动的上游文件 / 目的）、计数与合格线、重放四步、与原计划的落点差异、平台自有文件清单（不是补丁，不计补丁数）、装机备注。
- 重冻三份：`0006-blocks-residue-cleanup.patch`（并入占位积木钩子，3367 字节）、`0012-package-json-patch-package.patch`（补上 `package-lock.json`，14538 字节）、`0013-default-project.sb3`（重新拷贝，10329 字节）。
- 冻结核对：`0001`–`0012` 十二份与 `git diff dfefe6e17 -- <文件>` 逐字节一致；`0005` 是 patch-package 格式，单独核对（见「重放」）。

### 发现与处置

1. **0012 冻结件缺锁文件。** `0012` 只含 `package.json`，而 `package-lock.json` 相对基线有 +293 行（patch-package 及其依赖）。干净检出只重放 `0012` 的话，`npm ci` 会因锁文件与 `package.json` 不同步而失败。处置：`0012` 改为两个文件一起冻结，台账写明。锁文件根条目与 `package.json` 核对一致（dependencies 66 / 66、devDependencies 26 / 26、lockfileVersion 3、patch-package 8.0.1）。
2. **0013 陈旧。** Task 8 给生成器加了 `bitmapResolution: 1` 并重新生成了工作区的 sb3（10:34），`patches/0013-default-project.sb3` 还是 12-01 的版本（`project.json` 1620 对 1725 字节）。处置：重新拷贝，`cmp` 一致。改了生成器要同步重冻文件替换型补丁，已写进台账该行。
3. **0006 陈旧。** Task 6、Task 8 三次扩展了 `src/containers/blocks.jsx`，冻结件停在 Phase 0。处置：重冻。
4. **台账里的重放步骤会静默漏掉 0005。** 原步骤是 `./apply-patches.sh ../cbe-base` 再 `cd ../cbe-base && npm ci`。基线提交里没有 `patches/` 目录，脚本只往目标里落了 sb3；而 patch-package 找不到补丁文件时不报错——没有 `patches/` 时输出 `No patch files found` 退出码 0，只有它不认识的文件名时报 warning 后同样退出码 0（两种情形都用本仓装的 patch-package 8.0.1 实测）。结果会是 `scratch-vm` 没打白名单补丁而安装「成功」。之前只做过 0005 的正反向核对，没按文档流程端到端跑过，所以一直没发现。处置：目标目录不是本仓时脚本把 `patches/` 拷过去；重放步骤加第四步（数 `__PLATFORM_SKIPPED_EXTENSIONS` 出现次数，应为 3）；按新步骤端到端重放通过（见下）。
5. **`src/playground/editor.jsx` 相对 HEAD 是改动，但不是补丁。** Phase 0 的 HEAD（`d83456d5c`）在它里面加过两行 `initBridge()`，没有编号、不在台账里。工作区已还原成与基线逐字节相同（平台入口改走 `platform-entry.jsx`，`editor.html` 不再发布）。提交后相对 HEAD 的 diff 是删这两行，属还原，不计数。
6. **整仓 lint 崩在上游文件上，不止一处。** `npm run test:lint` 退出码 2。先前只记了 `src/addons/api.js:667`，实际跳过它之后 `src/lib/themes/index.js:40` 同样让 `import/namespace` 规则抛 `Missing required argument: node`。两个文件用基线内容跑同样崩，且与基线逐字节相同——是工具链（eslint 8.55 与锁定的 eslint-plugin-import）和这两份上游代码不合，不是平台改动引入。未处置，留检查点（待裁定 1）。
7. **干净安装有一次安装期外连，产物里带着 micro:bit 固件。** 上游的 `prepublish` 钩子在 `npm ci` 时从 `packagerdata.turbowarp.org` 下载 `scratch-microbit-1.2.0.hex.zip`（SHA-256 校验），生成被 git 忽略的 `src/generated/microbit-hex-url.cjs` 与 `static/microbit/`，以前没记过。构建机因此要能访问这个域名；下载或校验失败时脚本以退出码 1 结束（读 `scripts/prepublish.mjs` 得出，没有断网复现）。另外 0007 只是不把 `static/microbit/` 拷进产物，webpack 仍把这份固件发成 `static/assets/30d09ba32a17082ef820b57d52d60b7b.hex`（1,158,668 字节，与下载的文件逐字节相同，只被主分块 `platform.80841f81….js` 引用，在那里是一个下载链接的地址）。生产页启动时不请求它（见冒烟）。属包里的死重量，与「永不请求的插件分块」同类，留检查点（待裁定 2）。两件事都补进了 README 的装机备注。
8. **7 个已跟踪的样例 json 相对 HEAD 有改动（+15 / −7 行）。** Task 8 写样例守卫时给造型补了 `bitmapResolution`（位图 2、矢量 1），并把 translate 样例的字段从对象形态改成数组形态。Task 8 段记过校验器对这两种形态放行但载入结果不等价，这里只补改动归属。

### 完整性与重放的实测记录

- **归类**：工作区相对基线的全部差异文件 = 已跟踪且相对基线有改动 47 个 + 未跟踪 28 个 = 75 个。逐个归类：被补丁的上游文件 15 个（与台账一一对应，台账里没有「与基线无差异」的空补丁）；其余 60 个全在平台自有清单内（`patches/` 14、`validation/` 27、测试 9、`src/platform/` 5、`src/playground/platform-*` 2、`platform-tools/` 2、`apply-patches.sh` 1）。没有归类不了的文件。平台自有路径下没有被 `.gitignore` 吞掉的文件，提交时不会漏。
- **端到端重放**（台账「重放」四步原样执行）：`git worktree add --detach /tmp/cbe-base dfefe6e17` → `./apply-patches.sh /tmp/cbe-base` 退出码 0（`applied 0001`–`0012`、`applied 0013-default-project.sb3 (file override)`、`copied patches/ (14 entries)`、`done: 11 patches + 1 file override`）→ `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci` 退出码 0（`added 1607 packages in 37s`，缓存是热的；`node_modules` 960 项、315M）→ 标记数 3，与本仓相同。
  - `npm ci` 日志：postinstall 里 `patch-package 8.0.1` 报 `scratch-vm@2.1.46` 打上；对 `patches/` 下 11 个编号文件各报一句 `Unrecognized patch file`（它只认 `包名+版本.patch` 这一种命名，无害；0005 的文件名不能改，别为了消警告去动它）。
  - 0005：重放出的树里 `node_modules/scratch-vm/src/virtual-machine.js` 与本仓已安装的逐字节相同。
  - 15 个被补丁的上游文件与本仓工作区逐个 `cmp`：15 / 15 相同。
  - 重放出的树相对基线：恰好 15 个已跟踪文件被改，加未跟踪的 `patches/`；安装另外生成被忽略的 `src/generated/` 与 `static/microbit/`。
  - worktree 已移除（`remove --force` + `prune`），`/tmp/cbe-base` 不存在，主仓暂存区仍为空。
  - 没有在重放出的树上跑构建与单测：那棵树只有补丁、没有平台自有文件（入口、通话层、测试钩子都不在），`test:unit` 的 `--import ./test/register-hooks.mjs` 起不来。另有一处没验：主仓的 `node_modules` 是 Phase 0 装的，后来只追加装过 patch-package，没有在主仓里重跑过 `npm ci` 再构建；首次公开构建时以整仓干净装一次的结果为准。
- **生产包冒烟**（`http://localhost:8604/platform.html?locale=zh-cn&addons`，重载）：HTTP 200，标题「积木编程」，VM 就绪、2 个角色、默认作品 0 块积木。网络缓冲里本次加载 33 个请求（哈希资源走浏览器缓存）：非本机主机 0、固件请求 0、非 200 为 0。
- **舞台名观察项的结论**：默认作品包里舞台叫「舞台」；引擎载入后直接规范成 `Stage`（`getName()` 与 `sprite.name` 都是），取回（通话层用的 `vm.toJSON()`）也写 `"Stage"`。包里的「舞台」只存在于包内，不影响任何行为，不需要处置。

### lint 全貌（逐文件，464 个在 `eslint . --ext .js,.jsx` 范围内的文件）

| 类别 | 文件数 | 有 error 的文件 | error 数 |
|---|---|---|---|
| 平台自有 | 7 | 0 | 0 |
| 被补丁的上游 | 11 | 1（`menu-bar.jsx`，基线 25 → 现状 25） | 25 |
| 未动的上游 | 446 | 5 | 14 |
| 未动的上游，且让 linter 自己崩 | 2 | — | — |

- 被补丁的 11 个 JS/JSX 文件按「规则 + 行内容」逐条与基线比对：新增 0。
- `menu-bar.jsx` 的数：Task 4 段记 27 → 27，本次同口径是 25 → 25。差 2 的来源没有追出来；两次结论一致（零新增），而且本次是按条比对，不只比数量。
- 口径不变：本仓 `npm test` 过不了（整仓 lint 崩），门禁继续用「`npm run test:unit` 全绿 + 动过的文件单独 lint」。

### 待裁定（本任务新增）

1. 整仓 lint：两个上游文件让 `import/namespace` 抛错，`npm test` 在本仓永远过不了。要修有两条路——动那两个上游文件（补丁计数 +2），或改 ESLint 配置给这条规则加例外（计数 +1）；不动就维持分开跑。
2. micro:bit 固件 1.1 MB 在产物里但不会请求：与「永不请求的插件分块」一并裁定（剔除要再动 `webpack.config.js`，属 0007 内追加，不新增补丁编号）。
3. 构建机的安装期外连（`packagerdata.turbowarp.org`）：接受，还是把固件文件随仓保存并改 `prepublish` 不联网（后者计数 +1）。

### 工具坑（本任务新增）

- zsh 里未加引号的变量不分词：`files=$(… | tr '\n' ' ')` 之后 `git diff dfefe6e17 -- $files` 拿到的是「路径加空格」一个参数，返回空，补丁陈旧检查首轮 12 份全误报 STALE。用数组 `files=($(/usr/bin/grep … | sed …))`，或逐份循环。macOS 自带 bash 是 3.2，没有 `mapfile`；`cat` 在 `/bin`（`/usr/bin/cat` 不存在）。
- eslint 8.55（eslintrc 模式）的 Node API：`lintFiles` 不认 `!` 前缀的排除，构造参数 `ignorePatterns` 只在没有 eslintrc 时可用，排除要走 `ignorePath`（一份 = `.eslintignore` 原文加要排除的文件）。整仓 lint 会崩时，改成逐文件 `lintText` 并捕获异常，才能把「有 error」和「让 linter 崩」分开。
- patch-package 找不到补丁文件不报错（见发现 4），所以「装完数标记」这一步不能省。
- TurboWarp 的 VM 没有 `saveProjectSb3Json`，取回作品用 `vm.toJSON()`；`scratch-vm` 的 `src/index.js` 是 ESM，Node 里 `require('scratch-vm')` 直接失败，离线读 sb3 用根目录的 `@turbowarp/jszip`。
- `$B` 守护进程会在两次调用之间自行重启（输出里出现 `[browse] Starting server...`），重启后当前上下文丢失；每次求值前先 `$B tab <id>` 并确认输出 `Switched to tab <id>`。
- `$B network` 缓冲跨标签页、跨时间共享，不随单次加载清空：按「最后一次 `GET <入口页>` 的行号」切片再数，别对整份缓冲下结论（整份缓冲里有 977 行致谢页头像请求 `trampoline.turbowarp.org/avatars/…`，是早先多次加载致谢页留下的，见外链清点表）。

### 收尾门

- `npm run test:unit` 144/144（退出码 0）。本任务没有改引擎源码与测试。
- `npm run test:lint` 退出码 2（上游两个文件让 linter 崩，见 lint 全貌）；平台自有 7 个文件 0 error，被补丁的上游文件零新增。
- 生产构建未重做：本任务只动了 `patches/`、`apply-patches.sh` 与 `validation/` 下的笔记；按修改时间核对，构建（12-02 10:34:55）之后没有任何构建输入被改过，现有产物与源码一致。生产包冒烟见上。
- `git status`：已跟踪 28 个文件有改动（含 `editor.jsx` 的还原），未跟踪 28 个文件，全部归类；暂存区为空；当时未提交（提交记录见文末「后端段」的收尾门）。

## 后端段（Phase B）正式样例：真引擎验证

对应后端段计划 `docs/superpowers/plans/2026-12-01-block-coding-phaseB-samples.md` Task 3。样例文件在平台仓 `packages/backend/src/__tests__/topic-block/fixtures/samples/*.project.json`（六个 `.project.json` 加 `builtin-assets.json`），由 `sample-builder.ts` 生成，验证台经 `BACKEND_SAMPLES_DIR` 每次请求现读。环境同上：验证台 8602 → 引擎开发服务 8603，真实跨源；画布 960×720 对应逻辑 480×360。量测全部按数据读（`vm.toJSON()`、运行时事件、角色自定义状态、快照像素统计），不落盘成图。日期 2026-12-02。

### 实测记录（最终落盘的六个文件）

| 样例 | 载入 | 未识别 | 跳过 | 取回比对 | 绿旗后实测 |
|---|---|---|---|---|---|
| catch-fruit 接水果 | 53 ms | 0 | 无 | 0 处 | 篮子 x 始终等于鼠标 x；鼠标横向跟着水果走时每次下落都接住，分数 0→9（约 1.68 秒一次）；音效源 10 个，起于 0、1683、3366…15147 ms，没有被停；在跑线程 2 |
| maze 走迷宫 | 60 ms | 0 | 无 | 0 处 | 开场气泡「用方向键走到终点！」约 2 秒；按键步长 30；沿 y=−150 右 13 步、上 10 步到 (190,150) 碰到终点（两次都成功）；在 (70,−150) 按上两次被墙 2 挡回原位；胜利：`SAY「你赢啦！」` 之后 2014 ms 才 `PROJECT_STOP_ALL`，期间松键后 +0…+1814 ms 采样 10 次气泡都在，音效起后没有被停，随后线程 0 |
| click-score 点击计分 | 54 ms | 0 | 无 | 0 处 | 点中目标两次：分数 0→1→2，位置 (0,0)→(66,−105)→(111,−145)；点空白处分数不变；`PROJECT_RUN_START` 后 30.06 秒 `PROJECT_RUN_STOP`，其后目标隐藏、背景由「白色」变「夜空」（广播「游戏结束」被舞台收到）；两次命中各起一个音效源 |
| quiz 问答 | 53 ms | 0 | 无 | 0 处 | 绿旗后 1.5 秒：出题者气泡「3 加 4 等于几？」、提问框已渲染并自动获焦点、监视器「得分 0」。答 7 → 提交后 100 ms 气泡「答对啦！」、得分 1、提问框关闭，1200 ms 出第二题；答 8 →「答案是7」、得分仍 1；答 北京 →「答对啦！」、得分 2，随后说「你的得分是2」；末次说话后约 3 秒 `PROJECT_RUN_STOP`；监视器 0→1→1→2；结束线程 0 |
| dance-animation 舞台动画 | 62 ms | 0 | 无 | 0 处 | 背景由「白色」变「夜空」；主角沿 y=−40 在 x=−120…120 之间往返（0.5 秒一趟），吹音符期间大小 120/80 交替；伴舞颜色特效 50→100 循环；16 个音符各在起音后 750 ms 定时停止；在跑线程 3→2（音符循环 8 次后结束） |
| pen-polygon 画多边形 | 56–90 ms | 0 | 无 | 0 处 | 小画家隐藏、停在 (0,140)，提问框带题面「想画几条边？（3 到 10）」并自动获焦点。答 5：墨迹外接框 `414,76-745,391`、非白 9304 px（预期 x[414,746] y[76,392]）；答 10：`252,76-907,699`、19052 px（预期 x[252,908] y[76,700]），全在舞台内；答 0：只有起点一个 8×8 墨点（64 px）；答 11：外接框下沿到 719，被舞台下沿裁掉 |

预期值算法（画多边形）：起点 (0,140)、方向 90，每边走 100 后右转 360/n；顶点逻辑坐标换算到画布（x 加 240、y 用 180 减，各乘 2），笔宽 4 逻辑即半宽 2 逻辑。n=5 的外接框就是上表；n=10 的最低点 y=−167.8（舞台下沿 −180），所以起点抬到 (0,140) 是必要的，实测确认。

### 字段形态实证（遗留⑤）

同一段脚本（按下空格键 → 说「好」），帽子积木的字段各写一种形态载一次：

| 字段写法 | 取回 `fields.KEY_OPTION` | 未识别 | 按空格 |
|---|---|---|---|
| 数组 `[值]` | `["space"]` | 0 | 说「好」 |
| 数组 `[值, null]` | `["space", null]` | 0 | （未按键） |
| 对象 `{name, value}` | `undefined` | 0 | 无反应 |
| 对象 `{name, value, id}` | `undefined` | 0 | （未按键） |

结论：对象形态的字段被引擎静默丢掉，载入不报错、「未识别积木」也不计。后端 `parse.ts` 先归一成数组再交给引擎，样例文件本身全是数组，往返恒等。

### 广播积木的写法 × 执行方式（八组）

小作品：角色甲 [绿旗] → 广播「问好」 → 说「发了」；角色乙 [当收到「问好」] → 说「收到」。编译开关用 `vm.setCompilerOptions({enabled})`，绿旗瞬间记线程走编译还是解释。

| 广播积木的写法 | 编译开（默认） | 编译关 |
|---|---|---|
| 文本字面量 `BROADCAST_INPUT = [1, [10, 名字]]` | 认 | **不认**：甲连「发了」都没说，每帧抛 `TypeError: Cannot read properties of undefined (reading 'id')`，线程卡住不结束 |
| 原始值 `BROADCAST_INPUT = [1, [11, 名字, 编号]]`（引擎自己存盘的写法） | 认 | 认 |
| 阴影菜单块 `BROADCAST_INPUT = [1, 菜单块编号]` | 认 | 认（取回会被压成原始值） |
| 名字写在广播积木自身字段 `BROADCAST_OPTION` | 不认（乙没收到） | 认 |

原因（源码）：编译路径读输入槽（`compiler/irgen.js` 的 `descendInputOfBlock(block, 'BROADCAST_INPUT')`），解释路径读 `args.BROADCAST_OPTION.id / .name`，两者只在该写法同时提供这两样时才都认——那就是原始值形态。

### 引擎行为结论（写样例、写生成器、写评审规则都照这些来）

1. **值槽里的变量 / 列表 / 广播菜单 / 数字 / 文本 / 颜色积木，存盘时一律压成原始值**（`serialization/sb3.js` 的 `serializePrimitiveBlock` + `compressInputTree`，不看是否阴影）：变量 `[12, 名字, 编号]`、列表 `[13, …]`、广播 `[11, …]`，被引用的积木从块表删掉。往返恒等的写法就是直接写原始值：值槽里读变量 `[2, [12, 名字, 编号]]`，广播 `[1, [11, 名字, 编号]]`。真引擎实证：问答样例把变量写成积木块时取回比对 2 处，改原始值后 0 处。
2. **「停止全部脚本」会清掉所有说话气泡、停掉所有声音**：`runtime.stopAll()` 先发 `PROJECT_STOP_ALL` 再清线程，`scratch3_looks` / `scratch3_sound` 监听这个事件。所以「说 → 播放音效 → 停止全部」在同一帧连着执行时，提示在发出的同一毫秒就被清掉。真引擎实证见下一节。
3. **提问**：出题的角色可见且不是舞台时，题面走气泡、`QUESTION` 事件载荷是空串（输入框不带题面）；角色隐藏时 `QUESTION` 事件带题面，界面把它显示在输入框上方。两条路径样例各占一个（问答 / 画多边形），都实测通过。
4. **「未识别积木 0」不等于功能正常**：字段写成对象、广播名字写错位置、变量积木会被压扁，三种情况载入都静默通过。形态要靠落盘文件的结构守卫和取回逐键比对来保证，不能只看载入结果。
5. **音效有没有播出来，要看 `stop` 调用的时间参数**：只在同一毫秒记到 `start` 和 `stop` 不能下结论——音符是 `stop(+750ms)`（定时在将来停，正常），被「停止全部」截断的音效是 `stop` 立即生效。

### 样例缺陷与处置（Task 3 发现，回 Task 2 按 TDD 修，修完在真引擎复验）

| 缺陷 | 真引擎现象 | 处置 |
|---|---|---|
| 走迷宫的胜利反馈玩家看不到也听不到（写法出自计划稿） | 修复前：`8245ms SAY「你赢啦！」` 与 `8246ms PROJECT_STOP_ALL` 相隔 1 ms；松键后 +0…+950 ms 每次采样气泡都是空；音效 `start` 与 `stop` 同一毫秒立即生效 | 音效和停止之间加一块「等待 2 秒」；加按样例的结构守卫（同一段顺序执行里，「说」或「播放音效」之后、「停止全部」之前要有不少于 2 秒的等待），并在样例集级确认这条规则有实例 |
| 值槽里的变量写成积木块（`[2, 积木编号]` + 非阴影 `data_variable`） | 取回比对 2 处（问答） | 改原始值形态；加结构守卫「输入槽不引用任何会被引擎压成原始值的积木」 |
| 广播名字写在广播积木自身字段上 | 「未识别 0」，但编译执行下一条接收脚本都不启动 | 改回输入槽 `BROADCAST_INPUT` 的原始值 `[11, 名字, 编号]`；加结构守卫。中途试过阴影菜单块形态：运行正常，但取回比对 67 处（引擎压成原始值） |
| `control_stop` 缺 mutation | 取回比对 1 处（引擎载入时补写 `{tagName, hasnext, children}`） | 构建器按引擎的形态写；加结构守卫 |

### 未复现的观察

- 问答样例有一次跑完后「得分」监视器从舞台上消失（当次结束时监视器列表子元素数为 0）。读源码：监视器状态只在清场（载入新作品）与右键菜单「隐藏」时消失。之后做了 5 轮复现（同页连续载入七个样例、跑完后分别再等 19 / 45 / 90 秒、挂着提问 90 秒、长挂起后作答、多次量测探针前后），监视器都在且数值正确，没有复现。原因未明，先记在这里；再出现时记下当时的操作序列。

### 待裁定（本任务新增，均未处置）

1. 画多边形不校验范围：题面写「3 到 10」，脚本照单全收。答 11 及以上时多边形下沿被舞台裁掉，答 0 或 1、2 时画不出多边形。要不要在样例里加「不在范围内就重问」，属于样例设计，超出计划稿。
2. 平台通用路径执行器把广播名写成文本字面量 `[1, [10, 名字]]`：只在编译执行下生效。用户在设置里关掉编译器后，带广播的作品会每帧报错、线程卡死。建议改发 `[1, [11, 名字, 广播编号]]`（两种执行都认，取回恒等）。不在本计划范围。
3. `types.ts` 的 `Sb3Input` / `Sb3Primitive` 没有三元原始值形态，通用路径执行器没有别的选择，只能把变量报告器写成积木块；引擎取回时会被压成 `[12, …]`，往返不恒等。是否扩类型，待定。
4. 引擎对「广播积木缺输入」「字段写成对象」静默吞掉。通话层或校验器要不要加一道形态检查（发现即报，而不是算作载入成功），待定。
5. 由模型生成的脚本只要在「停止全部脚本」前发提示或音效，反馈就会被立刻清掉。这是会反复出现的作品质量陷阱，建议写进后端的提示词与评审规则。

### 工具坑（本任务新增）

- `$B` 的可执行文件是 `~/.claude/skills/gstack/browse/dist/browse`。上下文停在 iframe 时 `$B goto` 被拒绝（`Cannot use goto inside a frame`）；另一种情况是 `$B goto` 返回 `net::ERR_ABORTED`（导航被中止）——两种情况下页面都还是原来那一页，之后的探针照常跑，结果看着也像新的。每次 `goto` 后读一次 `location.href` 确认。
- `ERR_ABORTED` 那次的经过：在 iframe 里直接调 `vm.loadProject` 做了八组小实验（绕过通话层）之后，导航被中止；经通话层（`send('loadProject')`）载入任意一份作品之后再导航就成功。推断是引擎的离开确认（`project-saver-hoc.jsx` 给 `window.onbeforeunload` 赋值，作品处于「已修改」时弹确认，无人值守的浏览器按取消处理）——通话层的载入流程会复位「已修改」记账，直接调 VM 不会。没有进一步验证。做实验尽量经通话层载入。
- 顶层 `window` 与引擎 iframe 的 `window` 是两个对象。给 iframe 探针准备的参数（`window.__answer` 等）必须在 iframe 上下文里设，设在顶层不生效，而探针读到的是上一轮的旧值——输出看着像正常结果。参数设完当场回显一次。
- `$B eval` 不等异步脚本，结果要写进 `window.__xxx` 再读；读之前核对这一轮确实重写过（探针开头先把结果置 `null`）。
- 说话气泡画在画布里，DOM 上没有元素；读角色自定义状态 `Scratch.looks`。舞台画布是 WebGL，拿不到 2D 上下文，像素统计用验证台顶层的 `stageStats()`（返回字符串）。提问框的 class 是 `question_question-container_*`，题面在同级的 `question_question-label_*`。
- 按样例跑的用例里不能放「样例集里有实例」这类非空转检查，没有该积木的样例会全部失败；放到样例集级那一条里去。

### 收尾门

- 平台仓（后端）：`npx vitest run src/__tests__/topic-block` 20 个文件通过、3 个跳过，481 通过、5 跳过；`npx tsc --noEmit` 零错误。`samples.test.ts` 86 个用例。
- 本仓：`npm run test:unit` 144/144（退出码 0）。本任务只在本笔记追加这一节，没有改引擎源码、测试与 `validation/index.html`，lint 无需重跑。
- `git status`（提交前清点）：已跟踪 28 个文件有改动、未跟踪 28 个文件（与 Task 9 收尾时相同）；暂存区为空。
- 提交（2026-12-02，经用户确认）：这 56 个文件按主题分 9 个提交进入 `platform` 分支，顺序按依赖排——占位积木（0006）→ 通话层 → 扩展库（0004）→ 品牌名（0011）→ 平台入口与两个页面（0001/0003/0007/0010）→ 默认作品（0013）→ 菜单栏与启动页外链（0008/0009）→ 台账与重放 → 验证台与本文。致谢页源码链接（0010）与默认作品素材缓存模块 `src/platform/default-project-assets.js` 并在「平台入口」那个提交里：页面守卫测试要读致谢页源码，平台入口 import 素材缓存模块。每个提交点各在干净检出（临时 worktree，软链 `node_modules`）上跑一遍 `npm run test:unit`，前 8 个提交点依次 44 / 82 / 82 / 82 / 120 / 126 / 127 / 127，全部通过；本提交是第 9 个。
- 远端：`origin` 指向公司仓 `git@git.cdyzyc.com:creator/turbowarp.git`，TurboWarp 公开仓改名为 `upstream`。平台仓的后端段改动按显式路径另行提交。
