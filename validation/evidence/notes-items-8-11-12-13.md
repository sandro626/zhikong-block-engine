# Task 11 浏览器量测记录（第 8/11/12/13 项，2026-12-01）

量测环境：gstack headed 浏览器（WEBGL=yes）+ 验证台 8602 + 引擎 dev-server 8603。
样例全部先过官方同款校验器（node_modules/scratch-parser/lib/generated/sb3_validators.js，读入对象而非字符串）。

## 第 8 项：代码画形状过素材检查 —— 通过

- registerAsset 把 SVG 注入 storage 内建缓存（同源零请求路径）→ 载入 svg-costume.project.json →
  `ok；未识别积木 0；跳过 []`
- 舞台快照 ok（item8-stage.png，22462 字节，白底不透明 + 橙色星星内容，像素直方图：独立色 22，
  top3 = 255,255,255 / 255,136,0 x9129 / 204,85,0 x5619）
- 网络证据：非本地请求 0、internalapi 0（同源缓存零请求成立）
- 证据：item8-stage.png、item8-bench.png

**量测期间发现并修复的引擎缺陷**（bridge.js，随本次提交）：
WebGL 上下文未开 preserveDrawingBuffer，帧呈现后缓冲清空，直接 `canvas.toDataURL()` 读回全透明
（21862 字节恒定长度 = 空白读回）。正规路径 requestSnapshot 走下一帧 RAF，窗口被遮挡时 RAF 暂停、
回调停摆。修法：手动置脏（renderer.dirty=true）同步 draw() 后在同一任务里 toDataURL，再铺白底
产出不透明 PNG。此修复是平台封面/截图能力的真实前置，非验证台专用。

## 第 11 项：素材同源/跨源头 —— 通过

- setAssetHost(8602) → 载入 cross-origin.project.json → `ok；未识别积木 0；跳过 []`
- 网络证据：`GET http://localhost:8602/internalapi/asset/3b4ce293760cc2146b01635c7e00eaa1.wav/get/ → 200`
  （scratch-storage web store 按 {host}/internalapi/asset/{md5}.{ext}/get/ 约定取素材，跨源命中 1 次）
- 快照 ok（item11-stage.png）= 渲染画布未被跨源污染（toDataURL 可读）
- 非本地请求 0
- 证据：item11-stage.png、item11-bench.png

## 第 12 项：外连检查 —— 通过（附两个记录项）

- 页面加载期（tab 全新载入，42 个请求）：全部 localhost:8602/8603，零第三域
- 载入 music.project.json → `ok；未识别积木 0；跳过 []` → 绿旗触发 → 运行期非本地请求 0
- 音乐外连核对：music 扩展运行期零外连（音色资源内建 bundle，无在线取样）
- 控制台错误核对：02:11 出现过一次 401 + 一次 404（旧页面/旧 bundle 时代）；全新页面载入复测
  无 401/404，判一次性现象。余下为 React 弃用生命周期告警（上游固有，无害）。

**记录项 1（静态审计结论，动态度量受限）**：extension-library.jsx（0004 裁剪补丁的目标文件）
componentDidMount :99 会 fetch extensions.turbowarp.org/generated-metadata。触发条件 = 扩展库
面板挂载；平台收口后用户不可达面板 → 常态不触发（页面加载期实测零外连佐证）。$B 无法穿透跨源
iframe 点击面板按钮，动态验证受限。处置：列入引擎段（12-03~12-09）补丁清单——0004 追加一道
fetch 门禁，杜绝未来 UI 变动 resurrect 该外连。

**记录项 2**：text2speech 的合成端点为 trampoline.turbowarp.org/tts（TurboWarp 自建代理），与设计
文档写的 synthesis-service.scratch.mit.edu 不同。text2speech 不在白名单（0005 会跳过），仅在
设计差异记录里留档。

## 第 13 项：文件互通 —— 通过（13a/13b/13c 三段）

### 13a 官方 sb3 正向载入（官方 → 引擎）
- scratch-pen.sb3 → `ok；未识别积木 0；跳过 []`
- scratch-nopen.sb3 → `ok；未识别积木 0；跳过 []`

### 13b 带返回值自制积木（TurboWarp 特性）—— 修到通
- 最终量测：载入 `ok；未识别积木 0；跳过 []`；绿旗后变量 分数=99（自制积木调用返回值全链路：
  whenflag → set 分数 to(call 计算得分) → procedures_return 99 → 变量收到 99）
- 引擎 vm 原生支持 return（scratch3_procedures.js call() 的 isReporter 分支 + irgen.js 编译路径）
- **样例四处形态错误（全部是样例错，非引擎错，已修）**：
  1. `music_playDrum`/`music_playNote` 是 sb2 旧名——TurboWarp/LLK 正规 opcode 为
     `music_playDrumForBeats`/`music_playNoteForBeats`（sb2_specmap 才做旧名映射，sb3 无别名层）
  2. obscured 输入顺序写反：sb3 type 3 = `[3, 遮蔽块, 影子]`（serializeInputs 的权威顺序）；
     写反后 call 变影子、text 当主块 → 变量置 0 + text 影子被计为未识别
  3. procedures_definition 必须经 `custom_block` 输入指向 **procedures_prototype 影子块**，且
     prototype 的 mutation 需带 argumentnames/argumentids/argumentdefaults 三件套
     （populateProcedureCache 直接 JSON.parse 三个字段，缺了抛异常毒化缓存）
  4. 输入键名是 `custom_block`（下划线）——`_getCustomBlockInternal` 读
     `defineBlock.inputs.custom_block`
- **跳过名单实测口径**（与设计预期「跳过 [{id:'procedures_enable_return'}]」不同，记实测）：
  - 导入侧待载清单来自 **opcode 前缀推导**（getExtensionIdForOpcode），不读 extensions 数组；
    数组里无积木引用的未知 id 被静默忽略，不进跳过名单
  - `procedures` 前缀在 sb3.js 本地 CORE_EXTENSIONS 名单（含 argument/colour/control/data/event/
    looks/math/motion/operator/procedures/sensing/sound）→ 自制积木是核心积木，永不进扩展装载链
  - 0005 跳过+记录机制本身已直调验证可用（喂 ['procedures','procedures_enable_return','music']
    → 名单正确记录前两者）
- 证据：procedures-return-stage.png

### 13c 引擎取回/导出 + 官方编辑器互验
- 取回 ok：8 块、顶层 extensions=[]（procedures 视为核心不进数组，与 sb3.js CORE_EXTENSIONS 一致）
- 导出形状与引擎约定一致：obscured 顺序 [遮蔽块, 影子]、custom_block 下划线、return:"true" 保留、
  导出会重生成块 id（d,a,b,c,...）
- **导出文件通过官方 sb3 schema 校验**（scratch-parser = 官方流水线同款校验器）
- 官方编辑器（scratch.mit.edu/projects/editor）UI 级互验：站点可达（页面完整加载），但生产 GUI
  不暴露 window.vm、文件选择器为原生对话框（CDP 无法无拦截驱动）→ 按「工具受限待补」记 12-09。
  已知差异留档：procedures_return/return:true 是 TurboWarp 特性，官方 Scratch 无此功能，
  文件可载但返回值积木会降级显示。
- 证据：exported-procedures-return.json（在 .superpowers/sdd/，随报告引用）

## 环境事故记录（不影响判定）

1. 快照空白根因链：preserveDrawingBuffer 缺省 → toDataURL 全透明 → requestSnapshot 依赖 RAF，
   窗口遮挡时停摆 → 最终同步置脏方案（见第 8 项）
2. dev-server 无 Cache-Control 头，bundle 更新后 iframe 重载可能拿到旧代码 → webpack.config.js
   devServer.headers 追加 `Cache-Control: no-store`
3. 浏览器会话标签被钉死在首次来源，同源同 URL 的 location.reload/href 静默不导航，跨源导航
   ERR_ABORTED——只能用 newtab 开新标签（本量测多次重建标签的根因）
4. 浏览器守护进程两次重启丢标签（空闲回收），重连后按新标签继续

## 顺带验收（Task 10 收尾修复轮，实现者返回后主会话复验）

- 门禁亲测：topic-block vitest **258 passed / 1 skipped**；`tsc --noEmit` 0 错误
- 离线重放（不调模型）与第八轮逐任务一致：一次做对 16/20（=合格线）、重交后收敛 17/20、infra 0
- 实现者提交：4a250bd3（显式 pathspec 11 文件，+600/−94）
