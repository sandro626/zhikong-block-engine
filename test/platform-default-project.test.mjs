import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import JSZip from '@turbowarp/jszip';
import ScratchStorage from '@turbowarp/scratch-storage';
import {buildManifest, buildSb3, SQUARE_SVG} from '../platform-tools/build-default-project.mjs';
import {cacheProjectAssets} from '../src/platform/default-project-assets.js';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const md5 = data => createHash('md5')
    .update(data instanceof ArrayBuffer ? new Uint8Array(data) : data)
    .digest('hex');
// 浏览器里 arraybuffer-loader 交给引擎的是 ArrayBuffer；这里把构建脚本的 Buffer 转成同样的形态
const toArrayBuffer = buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

test('默认作品：已落盘的 sb3 与构建脚本产出逐字节一致（改了脚本没重跑会被发现）', async () => {
    const onDisk = readFileSync(new URL('../src/lib/default-project/override-default-project.sb3', import.meta.url));
    assert.ok(onDisk.byteLength > 0, 'override-default-project.sb3 为空：默认作品还是上游的团子猫');
    assert.deepEqual(onDisk, await buildSb3());
});

test('默认作品：无积木、无上游角色素材，包内每个素材文件名 = 内容 md5', async () => {
    const zip = await JSZip.loadAsync(await buildSb3());
    const project = JSON.parse(await zip.file('project.json').async('string'));
    assert.deepEqual(project.targets.map(t => t.name), ['舞台', '角色1']);
    assert.ok(project.targets.every(t => Object.keys(t.blocks).length === 0));
    assert.deepEqual(project.targets[0].costumes.map(c => c.name), ['白色', '天空', '草地', '夜空']);
    assert.deepEqual(project.targets[1].costumes.map(c => c.name), ['形状']);
    assert.deepEqual(project.targets[0].sounds.map(s => s.name), ['pop']);
    const assets = [...project.targets[0].costumes, ...project.targets[1].costumes, ...project.targets[0].sounds];
    assert.ok(!assets.some(a => a.assetId.startsWith('927d6729')), '不得含上游团子猫');
    for (const asset of assets) {
        const bytes = await zip.file(asset.md5ext).async('nodebuffer');
        assert.equal(md5(bytes), asset.assetId, asset.md5ext);
    }
    assert.deepEqual(Object.keys(zip.files).sort(), ['project.json', ...assets.map(a => a.md5ext)].sort());
});

test('清单：方块造型 md5 与平台后端 makeCodeDrawnCostume() 一致', () => {
    // 另一边：平台仓 packages/backend/src/topic-block/scratch3-core.ts 的 SQUARE_SVG（运行时现算 md5）
    assert.equal(md5(SQUARE_SVG), '61afb872300d4e1e8af43334afaee305');
    assert.equal(buildManifest().costumes[0].assetId, '61afb872300d4e1e8af43334afaee305');
    assert.deepEqual(buildManifest().backdrops[0].assetId, 'cd21514d0531fdffb22204e0ec5ed84a');
});

// 引擎在 override-default-project.sb3 非空时只把作品本身交给内建缓存（src/lib/default-project/index.js）：
// 默认作品自己靠解包加载，但作品里的造型 / 背景 / 音效不进缓存。平台经 JSON 载入的作品引用这些 md5 时会落到
// 网络素材路由，取不到就被静默换成占位造型。平台入口因此要在渲染前调 cacheProjectAssets。
test('默认作品素材进内建缓存：不挂网络来源也能从 storage 取到每个素材', async () => {
    const manifest = buildManifest();
    const storage = new ScratchStorage(); // 不注册网络来源：只有内建缓存能响应 load
    const first = manifest.costumes[0];
    assert.equal(await storage.load(storage.AssetType.ImageVector, first.assetId), null, '进缓存前取不到');

    const cached = await cacheProjectAssets(toArrayBuffer(await buildSb3()), storage);

    const all = [...manifest.costumes, ...manifest.backdrops, ...manifest.sounds];
    assert.deepEqual(cached.slice().sort(), all.map(a => a.assetId).sort());
    for (const asset of all) {
        const type = storage.AssetType[asset.dataFormat === 'svg' ? 'ImageVector' : 'Sound'];
        const loaded = await storage.load(type, asset.assetId);
        assert.ok(loaded, `${asset.name}（${asset.md5ext}）不在内建缓存`);
        assert.equal(md5(loaded.data), asset.assetId, `${asset.name} 缓存内容与 id 不符`);
        // 数据形态契约：引擎自己解包读素材用的是 uint8array，音频引擎解码时直接取 data.buffer（scratch-audio
        // AudioEngine._decodeSound）。给裸 ArrayBuffer 的话声音解码报错，引擎不声不响换成默认音效。
        assert.ok(loaded.data instanceof Uint8Array, `${asset.name} 缓存数据必须是 Uint8Array`);
        assert.equal(loaded.data.byteOffset, 0, `${asset.name} 缓存数据必须从 buffer 开头起`);
        assert.equal(loaded.data.buffer.byteLength, loaded.data.byteLength, `${asset.name} 缓存数据的 buffer 不得带别的素材的字节`);
        assert.equal(md5(loaded.data.buffer.slice(0)), asset.assetId, `${asset.name} 按 data.buffer.slice(0) 取到的内容不对`);
    }
});

test('cacheProjectAssets：空包不动；包里缺素材或格式不认识就报错，不静默退回网络', async () => {
    const storage = new ScratchStorage();
    assert.deepEqual(await cacheProjectAssets(new ArrayBuffer(0), storage), []);
    assert.deepEqual(await cacheProjectAssets('{"targets":[]}', storage), [], 'sb3 为空时引擎给的是 JSON 字符串');

    const build = files => {
        const zip = new JSZip();
        for (const [name, data] of Object.entries(files)) zip.file(name, data);
        return zip.generateAsync({type: 'arraybuffer'});
    };
    const project = costumes => JSON.stringify({targets: [{costumes: costumes, sounds: []}]});
    const missing = await build({'project.json': project([{assetId: 'abc', md5ext: 'abc.svg'}])});
    await assert.rejects(cacheProjectAssets(missing, storage), /缺少素材 abc\.svg/);
    const unknown = await build({
        'project.json': project([{assetId: 'abc', md5ext: 'abc.webp'}]),
        'abc.webp': 'x'
    });
    await assert.rejects(cacheProjectAssets(unknown, storage), /abc\.webp 的格式不受支持/);
});

// 顺序错了（先渲染再进缓存），经 JSON 载入的作品就可能赶在素材进缓存前取材：必须先进缓存，再渲染界面、再挂通话层。
test('平台入口：默认作品素材进缓存之后才渲染界面、才挂通话层', () => {
    const text = read('src/playground/platform-entry.jsx');
    const cached = text.indexOf('cacheProjectAssets(');
    const rendered = text.indexOf('render(<Interface');
    const bridged = text.indexOf('initBridge(');
    assert.ok(cached >= 0, '入口要调 cacheProjectAssets');
    assert.ok(rendered > cached && bridged > rendered, '顺序：进缓存 → 渲染界面 → 挂通话层');
    assert.match(text.slice(cached, rendered), /\.then\(\(\) => \{/, '渲染要在进缓存的 promise 完成之后');
});
