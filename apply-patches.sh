#!/usr/bin/env bash
# 在钉死基线的干净检出上重放全部平台补丁（公开发布源码时用同一份脚本、同一份补丁）。
# 用法：./apply-patches.sh [目标目录]    省略目标目录 = 当前仓库。
#
# 重放范围：patches/ 下四位编号的 .patch 文件（0001-0004、0006-0012），按编号顺序 git apply；
# 外加 0013 的默认作品文件覆盖。每份补丁改的文件互不重叠。
# 0005（scratch-vm）不在本脚本里直接打：它是 patch-package 格式，由 package.json 的 postinstall
# 在 npm ci / npm install 之后自动重放（文件 patches/scratch-vm+2.1.46.patch）。
#
# 目标目录不是本仓时，脚本会把 patches/ 整目录拷到目标里：基线提交没有这个目录，不拷的话
# patch-package 在目标里找不到补丁文件，不报错、直接跳过，scratch-vm 就是没打补丁的状态。
#
# 基线：仓库根 VERSION 记录的上游提交。先对全部补丁做 --check，再落盘——任何一份不适用
# （多半是目标里已经打过）都会原样报错退出，不动到源码。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="${1:-$HERE}"
PATCHES=("$HERE"/patches/[0-9][0-9][0-9][0-9]-*.patch)
DEFAULT_PROJECT=src/lib/default-project/override-default-project.sb3

cd "$TARGET"
TARGET="$(pwd)"
for patch in "${PATCHES[@]}"; do
    git apply --check "$patch"
done
for patch in "${PATCHES[@]}"; do
    git apply "$patch"
    echo "applied $(basename "$patch")"
done
cp "$HERE/patches/0013-default-project.sb3" "$DEFAULT_PROJECT"
echo "applied 0013-default-project.sb3 (file override)"
if [ "$TARGET" != "$HERE" ]; then
    mkdir -p patches
    cp "$HERE"/patches/* patches/
    echo "copied patches/ ($(ls patches | wc -l | tr -d ' ') entries) so 'npm ci' in $TARGET replays 0005"
fi
echo "done: ${#PATCHES[@]} patches + 1 file override; 0005 (scratch-vm) replays via 'postinstall: patch-package' during npm ci"
