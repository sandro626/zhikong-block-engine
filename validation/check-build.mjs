// 生产构建自检（platform-tools/build.sh 的最后一步）：查这份产物能不能对外发布。
// 查五件事：只出两个页面；平台来源白名单确实进了包；生产通道在、验证通道不在；
// 入口页不引第三方主机，统计上报的端点不在包里；标题是平台品牌名。
// 用法：node validation/check-build.mjs [构建目录，默认 build]
//      构建目录由 build.sh 传入时，环境里带着 PLATFORM_ORIGINS 就一并核对白名单。
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join, relative, resolve} from 'node:path';

const BUILD = resolve(process.argv[2] || 'build');
assert.ok(existsSync(BUILD), `没有构建目录：${BUILD}`);

const walk = dir => readdirSync(dir, {withFileTypes: true})
    .flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const files = walk(BUILD);

// 1. 只出两个页面。按白名单查：上游其余页面（player、fullscreen、embed、addon-settings、privacy……）
//    多出哪一个都不行，逐个点名容易漏。
const pages = files
    .filter(f => f.endsWith('.html'))
    .map(f => relative(BUILD, f))
    .sort();
assert.deepEqual(pages, ['credits.html', 'platform.html'], `页面清单不对：${pages.join(', ') || '（没有页面）'}`);
// 上游的品牌图标、PWA 清单与 micro:bit 固件同样不随平台包发布（webpack.config.js 里 static/ 的拷贝排除规则）。
for (const name of ['favicon.ico', 'manifest.webmanifest', 'images', 'microbit']) {
    assert.ok(!existsSync(join(BUILD, name)), `不应出包：${name}`);
}

// 整包的脚本都查，不限主包：通话层的代码被分到哪个块由分包决定。
const js = files
    .filter(f => f.endsWith('.js'))
    .map(f => readFileSync(f, 'utf8'))
    .join('\n');
const quoted = marker => new RegExp(`['"]${marker}['"]`).test(js);

// 2. 平台来源白名单是构建期常量，必须原样在包里。没进包时包里是开发默认值（localhost），
//    引擎对真实平台一律不回，而页面本身看不出任何异常。
if (process.env.PLATFORM_ORIGINS) {
    const origins = process.env.PLATFORM_ORIGINS;
    assert.ok(js.includes(`'${origins}'`) || js.includes(`"${origins}"`), '平台来源白名单没进包：PLATFORM_ORIGINS');
}

// 3. 通道：生产通道的消息类型在包里（带引号的字符串字面量），验证通道的不在。
for (const marker of ['loadProject', 'requestProject', 'requestStageSnapshot', 'projectPayload', 'stageSnapshot']) {
    assert.ok(quoted(marker), `生产通道缺失：${marker}`);
}
// 最后两类（cloudState / probeNewVariableDialog）在引擎代码里别处没有同名字面量，进了包一眼能认出来。
for (const marker of [
    'registerAsset', 'setAssetHost', 'layoutProbe', 'layoutReport', 'cloudState', 'probeNewVariableDialog'
]) {
    assert.ok(!quoted(marker), `验证通道进了生产包：${marker}`);
}

// 4. 统计上报（src/containers/tw-windchime-submitter.jsx）：构建时不设 ENABLE_WINDCHIMES，上报代码连同端点一起不进包。
assert.ok(!js.includes('windchimes.turbowarp.org'), '统计上报的端点在包里：构建时不能设 ENABLE_WINDCHIMES');

// 5. 入口页：不引第三方主机，标题是平台品牌名。致谢页保留上游项目的署名与许可链接，不在此列。
const html = readFileSync(join(BUILD, 'platform.html'), 'utf8');
assert.ok(!/scratch\.mit\.edu|turbowarp\.org/.test(html), 'platform.html 残留第三方主机');
assert.ok(html.includes('<title>积木编程</title>'), '标题不是平台品牌名');

console.log(`check-build ok: ${BUILD}`);
