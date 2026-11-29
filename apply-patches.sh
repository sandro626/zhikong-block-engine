#!/usr/bin/env bash
# 在钉死基线的干净克隆上重放全部平台补丁（发布源码用同一份）。
# 用法：干净克隆（checkout 到 VERSION 记录的 scratch-gui SHA）后，npm ci 之前不需要本脚本
# 的 0001-0004（git apply 到源码）；0005 由 postinstall 的 patch-package 自动重放，
# 本脚本把它留给 patch-package，只在直接运行时兜底。
set -euo pipefail
cd "$(dirname "$0")"
git apply patches/0001-platform-entry.patch
git apply patches/0002-expose-vm.patch
git apply patches/0003-extension-param-ignore.patch
git apply patches/0004-extension-library-prune.patch
echo "applied 4 source patches; 0005 (scratch-vm) replays via 'postinstall: patch-package' during npm ci"
