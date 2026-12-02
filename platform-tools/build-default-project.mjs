// 产出平台默认作品 src/lib/default-project/override-default-project.sb3（非空即被引擎采用，零补丁）。
// 用法：node platform-tools/build-default-project.mjs [--emit-manifest <path>]
//   默认作品 = 舞台（白色/天空/草地/夜空 4 个背景 + 代码合成的「pop」音效）+ 角色1（代码画的蓝色方块，无积木）。
//   包里的素材不随作品自动进引擎内建缓存：平台入口启动时解包写入（src/platform/default-project-assets.js），
//   之后默认作品与引用这些 md5 的作品都零网络请求。
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import JSZip from '@turbowarp/jszip';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'src/lib/default-project/override-default-project.sb3');
// zip 头里带文件时间：钉死才能逐字节复现（单测比对落盘产物）。
const FIXED_DATE = new Date(Date.UTC(2026, 11, 1));
const md5 = data => createHash('md5')
    .update(data)
    .digest('hex');

// —— 代码画的素材：内容即身份（md5 = 内容哈希）——
// 方块与平台后端 makeCodeDrawnCostume() 的 SQUARE_SVG 逐字节一致，改动须两边同步。
export const SQUARE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40">' +
    '<rect width="40" height="40" rx="6" fill="#4C97FF"/></svg>';
const scene = (sky, ground, groundHeight) =>
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360">' +
    `<rect width="480" height="360" fill="${sky}"/>` +
    `<rect y="${360 - groundHeight}" width="480" height="${groundHeight}" fill="${ground}"/></svg>`;

// 「pop」：22050Hz 单声道 16bit，200ms，880Hz 线性下滑到 440Hz，指数衰减。
const popWav = () => {
    const rate = 22050;
    const count = 4410;
    const data = Buffer.alloc(44 + (count * 2));
    data.write('RIFF', 0);
    data.writeUInt32LE(36 + (count * 2), 4);
    data.write('WAVEfmt ', 8);
    data.writeUInt32LE(16, 16);
    data.writeUInt16LE(1, 20);
    data.writeUInt16LE(1, 22);
    data.writeUInt32LE(rate, 24);
    data.writeUInt32LE(rate * 2, 28);
    data.writeUInt16LE(2, 32);
    data.writeUInt16LE(16, 34);
    data.write('data', 36);
    data.writeUInt32LE(count * 2, 40);
    for (let i = 0; i < count; i++) {
        const t = i / rate;
        // 相位 = 2π·(880t − 1100t²)：频率 = 相位对时间的导数 ÷ 2π = 880 − 2200t，200ms 时降到 440Hz。
        const phase = (2 * Math.PI) * ((880 * t) - ((1100 * t) * t));
        const sample = (Math.sin(phase) * Math.exp(-(t * 22))) * 0.6;
        data.writeInt16LE(Math.round(sample * 32767), 44 + (i * 2));
    }
    return data;
};

const whiteSvg = readFileSync(join(ROOT, 'src/lib/default-project/cd21514d0531fdffb22204e0ec5ed84a.svg'));
const image = (name, svg, cx, cy) => {
    const id = md5(svg);
    return {
        svg,
        costume: {
            name,
            assetId: id,
            dataFormat: 'svg',
            md5ext: `${id}.svg`,
            // 引擎自己的 vm.toJSON() 每个造型都带这一项（矢量 1、位图 2）。位图缺了它按 2 处理，1 倍图会缩成一半；
            // 矢量运行时不用它，但缺了界面每次载入都报一条属性告警，读控制台时添噪声。
            bitmapResolution: 1,
            rotationCenterX: cx,
            rotationCenterY: cy
        }
    };
};
const pop = popWav();
const popId = md5(pop);

export const COSTUMES = [image('形状', SQUARE_SVG, 20, 20)];
export const BACKDROPS = [
    image('白色', whiteSvg, 240, 180),
    image('天空', scene('#8DD5FF', '#7CCE55', 90), 240, 180),
    image('草地', scene('#BEEFFF', '#5CB82E', 140), 240, 180),
    image('夜空', scene('#0B1D3A', '#17365C', 90), 240, 180)
];
export const SOUNDS = [{
    bytes: pop,
    sound: {
        name: 'pop',
        assetId: popId,
        dataFormat: 'wav',
        format: '',
        rate: 22050,
        sampleCount: 4410,
        md5ext: `${popId}.wav`
    }
}];

export const buildManifest = () => ({
    version: 1,
    costumes: COSTUMES.map(i => i.costume),
    backdrops: BACKDROPS.map(i => i.costume),
    sounds: SOUNDS.map(s => s.sound)
});

// 作品结构同 scratch-vm 的 toJSON() 产出：舞台在前，角色无积木、无变量。
export const buildProjectJson = () => ({
    targets: [
        {
            isStage: true,
            name: '舞台',
            variables: {},
            lists: {},
            broadcasts: {},
            blocks: {},
            comments: {},
            currentCostume: 0,
            costumes: BACKDROPS.map(i => i.costume),
            sounds: SOUNDS.map(s => s.sound),
            volume: 100,
            layerOrder: 0,
            tempo: 60,
            videoTransparency: 50,
            videoState: 'on',
            textToSpeechLanguage: null
        },
        {
            isStage: false,
            name: '角色1',
            variables: {},
            lists: {},
            broadcasts: {},
            blocks: {},
            comments: {},
            currentCostume: 0,
            costumes: COSTUMES.map(i => i.costume),
            sounds: [],
            volume: 100,
            layerOrder: 1,
            x: 0,
            y: 0,
            size: 100,
            direction: 90,
            draggable: false,
            rotationStyle: 'all around'
        }
    ],
    monitors: [],
    extensions: [],
    meta: {
        semver: '3.0.0'
    }
});

export const buildSb3 = () => {
    const zip = new JSZip();
    const options = {
        date: FIXED_DATE
    };
    zip.file('project.json', JSON.stringify(buildProjectJson()), options);
    for (const item of [...BACKDROPS, ...COSTUMES]) zip.file(item.costume.md5ext, item.svg, options);
    for (const item of SOUNDS) zip.file(item.sound.md5ext, item.bytes, options);
    return zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        mimeType: 'application/x.scratch.sb3'
    });
};

const main = async args => {
    const out = await buildSb3();
    writeFileSync(OUT, out);
    console.log(`wrote ${OUT} (${out.byteLength} bytes)`);
    const i = args.indexOf('--emit-manifest');
    if (i !== -1) {
        mkdirSync(dirname(resolve(args[i + 1])), {
            recursive: true
        });
        writeFileSync(resolve(args[i + 1]), `${JSON.stringify(buildManifest(), null, 2)}\n`);
        console.log(`wrote ${args[i + 1]}`);
    }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2)).catch(err => {
        console.error(err);
        process.exitCode = 1;
    });
}
