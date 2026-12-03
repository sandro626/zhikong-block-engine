import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

// 平台只发布 platform.html 与 credits.html（补丁 0007）。上游靠地址栏路径区分播放页 / 编辑器页 / 全屏页，
// 并在作品状态变化时把地址栏改写成这三个页面之一（补丁 0003）。编辑器跑在 platform.html 上时，路由器必须
// 把它认作编辑器页，否则地址栏会变成未发布的 editor.html：刷新即 404，还会往宿主页的历史记录里塞条目。
test('路由器在 platform.html 上把它当编辑器页：生成的地址不会指向未发布的 editor.html', () => {
    const text = read('src/lib/tw-state-manager-hoc.jsx');
    assert.match(text, /if \(location\.pathname === `\$\{this\.playerPath\}platform\.html`\) \{/);
    const guarded = text.indexOf('if (location.pathname === `${this.playerPath}platform.html`) {');
    const assigned = text.indexOf('this.editorPath = location.pathname;', guarded);
    assert.ok(assigned > guarded, '守卫分支里要把 editorPath 指向当前页');
    assert.ok(assigned - guarded < 400, '赋值就在守卫分支内');
});

// 平台入口只挂一次通话层，且地址守卫排在第一个 import（必须先于引擎代码求值）。
test('平台入口：地址守卫第一个求值，通话层只挂一次', () => {
    const text = read('src/playground/platform-entry.jsx');
    const imports = text.split('\n').filter(line => /^\s*import /.test(line));
    assert.equal(imports.length > 0, true);
    assert.match(imports[0], /^import '\.\/platform-url-params';/);
    assert.equal((text.match(/initBridge\(/g) || []).length, 1);
    // 通话层必须拿到界面状态闸门，而且认的是界面自己的状态仓库。少了它，ready 会在界面自己还在载入
    // 默认作品时广播（平台的作品与之交错），平台载入时界面也不进载入态（编辑器露在外面）。
    assert.match(text, /initBridge\(\{gui: guiLoadGate\}\)/);
    assert.match(text, /createGuiLoadGate\(\(\) => window\.ReduxStore\)/);
});

// 上游的 editor.jsx 已不再是平台入口：通话层不得再挂在那里（否则editor.html 相关的旧路径会被继续依赖）。
test('上游 editor.jsx 不再挂通话层', () => {
    const text = read('src/playground/editor.jsx');
    assert.equal(text.includes('platform/bridge'), false);
});

// 「查看作品页面」按钮（上游 render-gui 默认开启）把界面切成播放页形态：项目输入框、页脚外链，编辑器随之
// 消失。平台没有播放页，入口必须关掉它；且要排在 {...props} 之后才盖得住上游的默认值。
test('平台入口关闭「查看作品页面」按钮', () => {
    const text = read('src/playground/render-interface.jsx');
    const gui = text.indexOf('<GUI');
    const spread = text.indexOf('{...props}', gui);
    const closed = text.indexOf('enableCommunity={false}', gui);
    assert.ok(gui >= 0 && spread > gui, '找到 <GUI 与其 {...props}');
    assert.ok(closed > spread, 'enableCommunity={false} 要排在 {...props} 之后');
});

// 致谢页是第三方链接的唯一合法去处（许可与署名），同时要给出对应源代码的地址（引擎是 GPL v3）。
// 地址是构建变量：不传（或传空串）回落到公开仓地址——对应源码 2026-12-03 起已在
// github.com/sandro626/zhikong-block-engine 公开，credits 页默认就能给出合规链接。
test('致谢页：源代码链接由构建变量给定，不传回落到公开仓地址', () => {
    const text = read('src/playground/credits/credits.jsx');
    assert.match(text, /\{process\.env\.PLATFORM_SOURCE_URL && \(/);
    assert.match(text, /href=\{process\.env\.PLATFORM_SOURCE_URL\}/);
    // 0007 把变量规范成字符串；credits 里的判断只认「非空」，webpack 默认值保证未配置时非空
    const webpackConfig = read('webpack.config.js');
    assert.match(webpackConfig, /'process\.env\.PLATFORM_SOURCE_URL': JSON\.stringify\(process\.env\.PLATFORM_SOURCE_URL \|\| 'https:\/\/github\.com\/sandro626\/zhikong-block-engine'\)/);
});

// 品牌名是构建变量：brand.js（HTML 模板用）与 webpack 常量（浏览器端代码用）取同一个环境变量，
// 不设置时两处都回落到上游名，不会出现模板与界面各叫各的。
test('品牌名是构建变量：brand.js 与 webpack 常量同源，不设置时回落到上游名', () => {
    const brand = read('src/lib/brand.js');
    assert.match(brand, /APP_NAME: process\.env\.PLATFORM_APP_NAME \|\| 'TurboWarp'/);
    const webpackConfig = read('webpack.config.js');
    assert.match(webpackConfig,
        /'process\.env\.PLATFORM_APP_NAME': JSON\.stringify\(process\.env\.PLATFORM_APP_NAME \|\| 'TurboWarp'\)/);
});

// 素材默认先在 worker 里取（@turbowarp/scratch-storage 的 FetchWorkerTool），worker 里解析不了相对地址：
// 取素材失败后 safer-fetch 重试两轮（5–15 秒）才回落到主线程。留空串时每个不在内建缓存里的素材都白等这么久，
// 所以「留空 = 与引擎同源」必须写成绝对的同源地址，不能把空串原样交给界面。
test('平台入口：素材宿主留空时回落到绝对的同源地址，不把空串交给界面', () => {
    const text = read('src/playground/platform-entry.jsx');
    assert.match(text, /const assetHost = process\.env\.PLATFORM_ASSET_HOST \|\| window\.location\.origin;/);
    assert.equal(text.includes("PLATFORM_ASSET_HOST || ''"), false, '不得把空串原样交给界面');
});

// 云变量关死：平台没有云变量服务器。上游外壳（render-gui.jsx）默认带云服务器地址、「允许使用云变量」，
// 还有一个同名的 canUseCloud 开关；cloud-manager-hoc 把自己算的「能不能用云变量」盖在后面，随即又被上游
// 属性里的 canUseCloud 盖回去（src/lib/cloud-manager-hoc.jsx）。所以入口要三项一起给，少一项「建立一个变量」
// 对话框里就会出现可勾选的「云变量」。这里钉住两处：外壳的 {...props} 排在上游默认值之后（入口才盖得住），
// 入口把三项都给了、而且只经这一个对象给。
test('平台入口把云变量关死：云服务器地址、许可、开关三项一起盖掉', () => {
    const shell = read('src/playground/render-gui.jsx');
    const gui = shell.indexOf('<GUI');
    const spread = shell.indexOf('{...props}', gui);
    assert.ok(gui >= 0 && spread > gui, '找到 <GUI 与其 {...props}');
    for (const upstream of ['cloudHost={cloudHost}', 'canUseCloud', 'hasCloudPermission']) {
        const at = shell.indexOf(upstream, gui);
        assert.ok(at > gui && at < spread, `${upstream} 是上游默认值，要排在 {...props} 之前`);
    }
    const entry = read('src/playground/platform-entry.jsx');
    const code = entry.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n'); // 注释里也提到这三个名字
    assert.match(code,
        /const CLOUD_DISABLED = Object\.freeze\(\{\s*cloudHost: null,\s*hasCloudPermission: false,\s*canUseCloud: false\s*\}\);/);
    assert.equal((code.match(/\{\.\.\.CLOUD_DISABLED\}/g) || []).length, 1, 'CLOUD_DISABLED 展开进 <Interface');
    assert.equal((code.match(/canUseCloud|hasCloudPermission|cloudHost/g) || []).length, 3);
});

// 标签页标题只写产品名。上游给默认标题接的是它主页的宣传语（原文 Run Scratch projects faster，
// 各语言译文里带着 Scratch 字样）：界面起来后会盖掉 HTML 里的 <title>，所以必须在盖写的地方改。
test('平台入口：默认标题只写产品名，不接上游的主页宣传语', () => {
    const text = read('src/playground/render-interface.jsx');
    const handler = text.indexOf('handleUpdateProjectTitle (title, isDefault) {');
    assert.ok(handler >= 0, '找到标题处理函数');
    const body = text.slice(handler, text.indexOf('\n    }', handler));
    assert.match(body, /document\.title = APP_NAME;/);
    assert.equal(text.includes('Run Scratch projects faster'), false, '上游宣传语不得留在平台入口里');
});
