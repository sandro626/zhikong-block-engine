#!/usr/bin/env bash
# 生产构建：产出 build/ 下可整目录发布的静态站点（platform.html + credits.html）。
# 用法：
#   PLATFORM_ORIGINS='https://platform.example.com' \
#   PLATFORM_SOURCE_URL='https://example.com/platform-block-engine' \
#   ./platform-tools/build.sh
# 可选：PLATFORM_ASSET_HOST（素材宿主；留空 = 回落到绝对的同源地址 window.location.origin，
#       由站点把 /internalapi/asset/ 反代到存储。不能是空串：素材默认先在 worker 里取，相对地址在 worker 里解析不了）、
#       PLATFORM_APP_NAME（默认 积木编程）、NO_INSTALL=1（跳过 npm ci，本机已装依赖时用）。
# 统计上报（ENABLE_WINDCHIMES）在本脚本里永不设置，产物自检会查它的端点不在包里。
set -euo pipefail
cd "$(dirname "$0")/.."

# 以下三个都是构建期常量，烤进包里就改不了，所以先于装依赖和构建来查，错了当场停。
# 平台来源白名单：不给的话包里会是开发默认值（localhost），引擎对真实平台一律不回。
# 通话层拿它和每条消息的来源做整串比较，带路径、末尾斜杠或空格的写法永远匹配不上。
: "${PLATFORM_ORIGINS:?必须设置 PLATFORM_ORIGINS：允许嵌入引擎的平台来源，逗号分隔，例如 https://platform.example.com}"
export PLATFORM_ORIGINS
# 末尾或中间多出的逗号在拆分时会被吞掉，这里单独拦：白名单里不该有空项。
case "$PLATFORM_ORIGINS" in
    ,*|*,,*|*,) echo "PLATFORM_ORIGINS 里有空项（逗号只写在两个来源之间）：$PLATFORM_ORIGINS" >&2; exit 1 ;;
esac
IFS=',' read -r -a origins <<< "$PLATFORM_ORIGINS"
for origin in "${origins[@]}"; do
    if [[ ! "$origin" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
        echo "PLATFORM_ORIGINS 里有一项不是纯来源（协议://主机名或 IP[:端口]，不带路径与末尾斜杠）：$origin" >&2
        exit 1
    fi
done
if [ -n "${PLATFORM_ASSET_HOST:-}" ]; then
    # 素材地址是直接拼出来的（src/lib/storage.js：${assetHost}/internalapi/asset/…），末尾多一个斜杠地址就错一位。
    case "$PLATFORM_ASSET_HOST" in
        http://*|https://*) ;;
        *) echo "PLATFORM_ASSET_HOST 必须是 http(s) 绝对地址：$PLATFORM_ASSET_HOST" >&2; exit 1 ;;
    esac
    case "$PLATFORM_ASSET_HOST" in
        */|*[[:space:]]*|*\?*|*\#*)
            echo "PLATFORM_ASSET_HOST 末尾不能带斜杠，也不能含空白、? 或 #：$PLATFORM_ASSET_HOST" >&2
            exit 1 ;;
    esac
    export PLATFORM_ASSET_HOST
fi
if [ -n "${PLATFORM_SOURCE_URL:-}" ]; then
    case "$PLATFORM_SOURCE_URL" in
        https://*|http://*) ;;
        *) echo "PLATFORM_SOURCE_URL 必须是 http(s) 绝对地址：$PLATFORM_SOURCE_URL" >&2; exit 1 ;;
    esac
    export PLATFORM_SOURCE_URL
fi

if [ -z "${NO_INSTALL:-}" ]; then
    export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 # e2e 浏览器与平台无关，受限网络下必超时
    npm ci
fi
# 默认作品先于 webpack 生成：sb3 在构建期被打进 bundle；清单给后端仓样例测试用。
node platform-tools/build-default-project.mjs --emit-manifest validation/builtin-assets.json
export NODE_ENV=production
export PLATFORM_APP_NAME="${PLATFORM_APP_NAME:-积木编程}"
npm run build
node validation/check-build.mjs build
echo "done: build/ ($(du -sh build | cut -f1))"
