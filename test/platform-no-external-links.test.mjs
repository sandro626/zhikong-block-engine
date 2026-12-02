import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// 平台页面可达的界面源文件里不许出现第三方主机（文本守卫，逐任务往 FILES 加行）。
// 注释不计；字符串形式的行内注释（如 'https://example.com'）照算。
const FORBIDDEN = ['scratch.mit.edu', 'turbowarp.org', 'github.com', 'get.webgl.org'];
const FILES = [
    'src/platform/bridge.js',
    'src/platform/url-params.js',
    'src/platform/default-project-assets.js',
    'src/playground/platform-entry.jsx',
    'src/containers/extension-library.jsx',
    'src/components/menu-bar/menu-bar.jsx',
    'src/components/tw-documentation-link/documentation-link.jsx',
    'src/playground/index.ejs'
];

test('平台可达的界面源文件零第三方主机', () => {
    const hits = [];
    for (const file of FILES) {
        const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
        text.split('\n').forEach((line, i) => {
            if (/^\s*(\/\/|\/\*|\*)/.test(line)) return; // 注释不计
            for (const host of FORBIDDEN) {
                if (line.includes(host)) hits.push(`${file}:${i + 1} ${host}`);
            }
        });
    }
    assert.deepEqual(hits, []);
});
