# 引擎补丁台账

基线：见仓库根 VERSION（TurboWarp/scratch-gui 无 release tag，以 commit SHA 钉死：scratch-gui 9cd47f1d，scratch-vm 2581df39 = 2.1.46）。补丁 = `git diff <基线> -- <文件>` 冻结的 diff。
计数规则（设计第 5 节第 2 项）：预估 15-25 个合格；26-40 个先重估引擎工作量；>40 不合格。
本 Phase 0 只含验证必需的最小集，其余补丁在引擎段（12-03~12-09）补齐。

| 编号 | 文件 | 目的 | 对应验证项 |
|---|---|---|---|
| 0001 | src/index.jsx | 平台入口：关文件菜单/标题输入框、关统计上报、默认中文、挂通话层 | 1 |
| 0002 | src/containers/gui.jsx | 暴露 vm 到 window.__PLATFORM_VM | 1、6 |
| 0003 | src/lib/tw-state-manager-hoc.jsx | 忽略地址里的 extension 参数 | 1 |
| 0004 | src/lib/libraries/extensions/index.jsx | 扩展库裁剪到画笔+音乐 | 12 |
| 0005 | node_modules/scratch-vm（patch-package） | _loadExtensions 白名单过滤，记跳过名单 | 1、6 |
