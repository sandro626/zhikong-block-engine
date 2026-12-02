import {test} from 'node:test';
import assert from 'node:assert/strict';
import applyPlatformSearch, {platformSearch} from '../src/platform/url-params.js';

test('平台入口只保留 locale，其余地址参数剔除', () => {
    const out = platformSearch('?project_url=https://evil.example/x.json&locale=zh-cn&settings-button');
    assert.equal(out, '?locale=zh-cn&addons=');
});

test('未指定 locale 时默认中文', () => {
    assert.equal(platformSearch(''), '?locale=zh-cn&addons=');
    assert.equal(platformSearch('?locale=en'), '?locale=en&addons=');
});

test('addons 固定全关：外界给的 addons 参数不生效', () => {
    assert.equal(platformSearch('?addons=editor-dev-tools,gamepad'), '?locale=zh-cn&addons=');
});

test('引擎自带的取稿、嵌入、调试类参数一个都留不下', () => {
    const keys = ['project_url', 'project_title', 'settings-button', 'interpolate', 'stuck', 'extension', 'addon'];
    const out = new URLSearchParams(platformSearch(`?${keys.map(k => `${k}=x`).join('&')}`));
    assert.deepEqual([...out.keys()], ['locale', 'addons']);
});

test('入口处就地改写地址：有变化才调用 replaceState，保留 hash', () => {
    const calls = [];
    applyPlatformSearch(
        {search: '?project_url=x#1', pathname: '/platform.html', hash: '#abc'},
        (state, title, url) => calls.push(url)
    );
    assert.deepEqual(calls, ['/platform.html?locale=zh-cn&addons=#abc']);
    calls.length = 0;
    applyPlatformSearch({search: '?locale=zh-cn&addons=', pathname: '/platform.html', hash: ''}, () => calls.push(1));
    assert.deepEqual(calls, []);
});

test('已经是规范地址时不改写（避免入口处多余的一次历史记录替换）', () => {
    let called = 0;
    applyPlatformSearch({search: '?locale=en&addons=', pathname: '/a/platform.html', hash: ''}, () => called++);
    assert.equal(called, 0);
});
