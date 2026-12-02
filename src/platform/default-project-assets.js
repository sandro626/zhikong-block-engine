// 平台自有文件（不是补丁）：把一份作品包里的素材写进引擎的内建缓存。
// 引擎只在 override-default-project.sb3 为空时才把默认作品的素材连同作品一起交给内建缓存
// （src/lib/default-project/index.js）。包非空时默认作品自己靠解包加载（零请求），但素材不进缓存：
// 之后经 JSON 载入的作品一旦引用这些 md5，就会去网络素材路由取，取不到时引擎静默换成占位造型。
// 所以平台入口在渲染界面之前先调这里：按 md5 写进同一个缓存，默认作品与后续作品都零请求。
// 素材数据的形态跟引擎自己解包读素材时一致（scratch-vm deserialize-assets.js）：file.async('uint8array') 给的 Uint8Array。
// 音频引擎解码时直接取 data.buffer（scratch-audio AudioEngine._decodeSound）——给裸 ArrayBuffer 会解码报错，
// 引擎不声不响把音效换成默认的。buffer 里只有这份素材这一点由 test/platform-default-project.test.mjs 断言。
import JSZip from '@turbowarp/jszip';

// 扩展名 → storage 的素材类型与格式（名字取自 storage.AssetType / storage.DataFormat）
const FORMATS = {
    svg: ['ImageVector', 'SVG'],
    png: ['ImageBitmap', 'PNG'],
    jpg: ['ImageBitmap', 'JPG'],
    wav: ['Sound', 'WAV'],
    mp3: ['Sound', 'MP3']
};

/**
 * @param {ArrayBuffer} sb3 作品包。空包（或引擎给的 JSON 字符串）时不做任何事。
 * @param {object} storage 引擎的 scratch-storage 单例。
 * @returns {Promise<string[]>} 写进缓存的素材 id。
 */
const cacheProjectAssets = async (sb3, storage) => {
    if (!(sb3 instanceof ArrayBuffer) || sb3.byteLength === 0) return [];
    const zip = await JSZip.loadAsync(sb3);
    const projectJson = await zip.file('project.json')
        .async('string');
    const project = JSON.parse(projectJson);
    const assets = project.targets.reduce((all, target) => all.concat(target.costumes, target.sounds), []);
    await Promise.all(assets.map(async asset => {
        const format = FORMATS[asset.md5ext.split('.').pop()];
        if (!format) throw new Error(`默认作品素材 ${asset.md5ext} 的格式不受支持`);
        const file = zip.file(asset.md5ext);
        if (!file) throw new Error(`默认作品包缺少素材 ${asset.md5ext}`);
        const data = await file.async('uint8array');
        storage.cache(storage.AssetType[format[0]], storage.DataFormat[format[1]], data, asset.assetId);
    }));
    return assets.map(asset => asset.assetId);
};

export {cacheProjectAssets};
