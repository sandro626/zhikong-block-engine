import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {spawnSync} from 'node:child_process';

// 产物自检（validation/check-build.mjs）是发布前的最后一道门。门只会「通过」等于没有门：
// 这里用一份最小的假产物，逐条核对每个断言在该失败的时候确实失败、报出对应的原因。
const SCRIPT = new URL('../validation/check-build.mjs', import.meta.url).pathname;
const ORIGINS = 'https://platform.example.com';
const PRODUCTION_MARKERS = ['loadProject', 'requestProject', 'requestStageSnapshot', 'projectPayload', 'stageSnapshot'];
const ENTRY = '<!doctype html><html><head><title>积木编程</title></head><body></body></html>';

// 一份恰好合格的假产物：两个页面、一个脚本块（含全部生产通道标记与平台来源白名单）。
const passing = () => ({
    'platform.html': ENTRY,
    'credits.html': '<!doctype html><html><head><title>致谢</title></head><body></body></html>',
    'js/main.js': `${PRODUCTION_MARKERS.map(m => `'${m}'`).join(';')};"${ORIGINS}";`,
    'static/assets/a.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>'
});

const roots = [];
after(() => {
    for (const root of roots) rmSync(root, {recursive: true, force: true});
});

// 按路径到内容的对照表生成一份产物；返回产物目录。
const build = files => {
    const root = mkdtempSync(join(tmpdir(), 'cbe-check-build-'));
    roots.push(root);
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, file)), {recursive: true});
        writeFileSync(join(root, file), content);
    }
    return root;
};

// 跑一次自检，返回退出码与合并输出。origins 给了就当构建期常量带进环境（build.sh 里的情形）。
const check = (root, origins) => {
    const env = Object.assign({}, process.env);
    delete env.PLATFORM_ORIGINS;
    if (origins) env.PLATFORM_ORIGINS = origins;
    const run = spawnSync(process.execPath, [SCRIPT, root], {env});
    return {status: run.status, out: `${run.stdout}${run.stderr}`};
};

// 保留全部生产通道标记，再接一段脚本字面量（白名单各例共用；把标记弄丢会先撞上「生产通道缺失」）。
const packageWith = literal => Object.assign(passing(), {
    'js/main.js': `${PRODUCTION_MARKERS.map(m => `'${m}'`).join(';')};${literal};`
});

// 某个断言必须失败：退出码非 0，输出里有对应原因。
const fails = (root, reason, origins) => {
    const run = check(root, origins);
    assert.notEqual(run.status, 0, `应当失败：${reason}\n${run.out}`);
    assert.ok(run.out.includes(reason), `失败原因不对，期望「${reason}」，实际：\n${run.out}`);
};

test('合格的产物通过：两个页面、生产通道在、验证通道不在、标题是品牌名', () => {
    const run = check(build(passing()));
    assert.equal(run.status, 0, run.out);
    assert.match(run.out, /^check-build ok: /m);
});

test('脚本块被查的是全部 .js，不限目录：标记分到哪个块都算在包里', () => {
    const files = passing();
    // 主块里一个生产标记都不留，全部挪到另一个目录下的块里
    files['js/main.js'] = `"${ORIGINS}";`;
    files['static/chunks/extra-chunk.js'] = PRODUCTION_MARKERS.map(m => `"${m}"`).join(';');
    const run = check(build(files));
    assert.equal(run.status, 0, run.out);
});

test('标记按带引号的整串字面量认：出现在别的标识符或更长的字符串里不算', () => {
    const files = passing();
    files['js/main.js'] += 'const layoutProbeResult = loadProjectFoo("requestProjectX");';
    const run = check(build(files));
    assert.equal(run.status, 0, run.out);
});

test('页面按白名单查：多出任何一个页面都不过，原因里列出全部页面', () => {
    for (const page of ['privacy.html', 'embedtest.html', 'player.html', 'nested/extra.html']) {
        const files = passing();
        files[page] = '<!doctype html><html></html>';
        const run = check(build(files));
        assert.notEqual(run.status, 0, `多出 ${page} 应当失败`);
        assert.ok(run.out.includes('页面清单不对'), run.out);
        for (const name of ['credits.html', page, 'platform.html']) {
            assert.ok(run.out.includes(name), `原因里应当列出 ${name}：${run.out}`);
        }
    }
});

test('少一个页面不过；一个页面都没有时原因写明「没有页面」', () => {
    const files = passing();
    delete files['credits.html'];
    fails(build(files), '页面清单不对');
    const none = passing();
    delete none['platform.html'];
    delete none['credits.html'];
    fails(build(none), '页面清单不对：（没有页面）');
});

test('上游的品牌图标、PWA 清单、micro:bit 固件不随包发布', () => {
    for (const [file, name] of [
        ['favicon.ico', 'favicon.ico'],
        ['manifest.webmanifest', 'manifest.webmanifest'],
        ['images/logo.png', 'images'],
        ['microbit/firmware.hex', 'microbit']
    ]) {
        const files = passing();
        files[file] = 'x';
        fails(build(files), `不应出包：${name}`);
    }
});

test('验证通道的任何一类标记进了包都不通过，原因点出是哪一类', () => {
    for (const marker of ['registerAsset', 'setAssetHost', 'layoutProbe', 'layoutReport', 'cloudState', 'probeNewVariableDialog']) {
        const files = passing();
        files['js/chunk.js'] = `const type = "${marker}";`;
        fails(build(files), `验证通道进了生产包：${marker}`);
    }
});

test('生产通道缺任何一类标记都不通过', () => {
    for (const marker of PRODUCTION_MARKERS) {
        const files = passing();
        files['js/main.js'] = PRODUCTION_MARKERS.filter(m => m !== marker).map(m => `'${m}'`).join(';');
        files['js/main.js'] += `;"${ORIGINS}";`;
        fails(build(files), `生产通道缺失：${marker}`);
    }
});

test('统计上报的端点在包里就不通过，不管它在哪个块', () => {
    const files = passing();
    files['js/vendors.js'] = 'fetch("https://windchimes.turbowarp.org/api/chime")';
    fails(build(files), '统计上报的端点在包里');
});

test('入口页引第三方主机、或标题不是平台品牌名，都不通过；致谢页的署名链接不在此列', () => {
    const linked = passing();
    linked['platform.html'] = ENTRY.replace('</body>', '<a href="https://scratch.mit.edu/">x</a></body>');
    fails(build(linked), 'platform.html 残留第三方主机');
    const unbranded = passing();
    unbranded['platform.html'] = ENTRY.replace('积木编程', 'TurboWarp');
    fails(build(unbranded), '标题不是平台品牌名');
    // 致谢页保留上游署名与许可链接（补丁 0010）
    const credited = passing();
    credited['credits.html'] = '<a href="https://turbowarp.org/">TurboWarp</a> <a href="https://scratch.mit.edu/">Scratch</a>';
    assert.equal(check(build(credited)).status, 0);
});

test('平台来源白名单：构建期给了就必须原样在包里，单引号双引号都算', () => {
    const root = build(passing());
    assert.equal(check(root, ORIGINS).status, 0, '包里有白名单：通过');
    // 没进包时包里是开发默认值（localhost），页面本身看不出异常：自检是唯一能拦住它的地方
    fails(build(packageWith("'http://localhost:5173'")), '平台来源白名单没进包：PLATFORM_ORIGINS', ORIGINS);
    // 白名单差一点也不算进包：包里多一项、或者只有其中一项，通话层拿它做整串比较，行为都不一样
    for (const packed of ["'https://platform.example.com,https://other.example.com'",
        "'https://other.example.com,https://platform.example.com'", "'https://platform.example.com'"]) {
        fails(build(packageWith(packed)), '平台来源白名单没进包：PLATFORM_ORIGINS',
            `${ORIGINS},https://cdn.example.com`);
    }
    // 多项白名单整串在包里即可（空项由构建脚本在构建前拦）
    const two = `${ORIGINS},https://cdn.example.com`;
    assert.equal(check(build(packageWith(`'${two}'`)), two).status, 0);
});

test('没给白名单时不核对（直接跑自检的场合）；没有构建目录时直接报错', () => {
    assert.equal(check(build(packageWith("'http://localhost:5173'"))).status, 0);
    fails(join(tmpdir(), 'cbe-check-build-does-not-exist'), '没有构建目录');
});
