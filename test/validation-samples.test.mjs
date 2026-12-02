// 手写样例（validation/samples/*.project.json）的形态要与引擎自己产出的 sb3 一致。
// 引擎载入时对形态不对的字段不报错、按默认值处理，样例照样「载入 ok」，量出来的结论却是空的：
//   · 积木字段在文件里是 [值] / [值, id]；写成对象 {name, value} 会被反序列化跳过，字段无声丢失；
//   · 云变量在文件里是 [名字, 值, true]；写成两元素就按普通变量载入；
//   · 造型要带 bitmapResolution：位图缺了按 2 处理（1 倍图缩成一半），矢量缺了每次载入报一条属性告警。
// 另查几样 AI 按名字、按编号改作品时要用的：角色名不重复，积木编号全作品不重复，字段里的变量、广播引用能解析。
// 最后一道：过引擎载入时用的 sb3 校验器（scratch-vm 依赖的 scratch-parser，带 sb3fix 自动修复）。不过校验的作品引擎直接
// 拒收，报的是「Could not parse as a valid SB2 or SB3 project」。实测被拒收的写法：积木缺 opcode、取值口类型码乱写、
// 角色缺 variables。
// 下面几样校验器也放行（实测），照样「载入 ok」，只能靠写样例时守规矩（前两样本文件查，后两样查不了）：
//   · 舞台的 name 只能是 "Stage"；角色的 layerOrder 从 1 起；
//   · 取值口的写法：[1, 原始值]（只有影子）、[2, 积木编号]（积木、无影子）、[3, 积木编号, 影子编号]（积木盖住影子）；
//     影子编号指向的影子积木要真的写在 blocks 里。
// 校验器的调用办法（离线复现引擎的判定时照抄）：从 scratch-vm 的位置取 scratch-parser，
// validate(false, 项目对象, 回调)，回调的第一个参数非空即拒收。
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const DIR = new URL('../validation/samples/', import.meta.url);
const samples = readdirSync(DIR).filter(file => file.endsWith('.project.json'));
const load = name => JSON.parse(readFileSync(new URL(name, DIR), 'utf8'));
const isBlock = block => Boolean(block) && typeof block === 'object' && !Array.isArray(block);

// scratch-parser 是 scratch-vm 的依赖，从它的位置去取
const requireFromVm = createRequire(createRequire(import.meta.url).resolve('scratch-vm'));
const validateSb3 = project => new Promise((resolve, reject) => {
    requireFromVm('scratch-parser/lib/validate')(false, project, (error, result) => {
        if (error) {
            const detail = error.sb3Errors ? JSON.stringify(error.sb3Errors) : JSON.stringify(error);
            reject(new Error(detail.slice(0, 600)));
            return;
        }
        resolve(result);
    });
});

test('验证台的样例都在形态检查之内', () => {
    for (const name of ['translate.project.json', 'cloud-variable.project.json', 'pen.project.json']) {
        assert.ok(samples.includes(name), `缺 ${name}`);
    }
});

for (const name of samples) {
    test(`${name}：形态与引擎产出的 sb3 一致`, () => {
        const project = load(name);
        assert.equal(project.meta && project.meta.semver, '3.0.0', 'meta.semver');
        assert.ok(Array.isArray(project.extensions), '顶层 extensions 是数组');
        assert.ok(Array.isArray(project.monitors), '顶层 monitors 是数组');
        assert.ok(project.targets.length >= 1, '至少有舞台');
        assert.equal(project.targets[0].isStage, true, '舞台在前');
        const stage = project.targets[0];
        assert.equal(stage.name, 'Stage', '舞台的 name 只能是 "Stage"（校验器放行，引擎按规范写）');

        const spriteNames = new Set();
        const blockIds = new Set();
        for (const target of project.targets) {
            const where = `${target.name}：`;
            if (!target.isStage) {
                assert.ok(Number.isInteger(target.layerOrder) && target.layerOrder >= 1,
                    `${where}layerOrder 要从 1 起（校验器放行，引擎按规范写）`);
            }
            assert.ok(!spriteNames.has(target.name), `角色名重复：${target.name}`);
            spriteNames.add(target.name);

            for (const [id, def] of Object.entries(target.variables)) {
                assert.ok(Array.isArray(def) && def.length >= 2, `${where}变量 ${id} 要写成 [名字, 值]`);
                if (String(def[0]).startsWith('☁ ') || def.length > 2) {
                    assert.deepEqual(def.slice(2), [true], `${where}云变量 ${id} 要写成 [名字, 值, true]`);
                    assert.equal(target.isStage, true, `${where}云变量 ${id} 只能在舞台`);
                } else {
                    assert.equal(def.length, 2, `${where}变量 ${id} 是 [名字, 值]`);
                }
            }
            for (const [id, def] of Object.entries(target.lists)) {
                assert.ok(Array.isArray(def) && def.length === 2 && Array.isArray(def[1]),
                    `${where}列表 ${id} 要写成 [名字, [项]]`);
            }
            for (const costume of target.costumes) {
                assert.ok(Number.isInteger(costume.bitmapResolution), `${where}造型「${costume.name}」缺 bitmapResolution`);
                const expected = costume.dataFormat === 'svg' ? 1 : 2;
                assert.equal(costume.bitmapResolution, expected, `${where}造型「${costume.name}」的 bitmapResolution`);
            }

            const variableOwners = [target, stage];
            for (const [id, block] of Object.entries(target.blocks)) {
                if (!isBlock(block)) continue;
                assert.ok(!blockIds.has(id), `积木编号重复：${id}`);
                blockIds.add(id);
                for (const [key, field] of Object.entries(block.fields || {})) {
                    const at = `${where}${block.opcode}.${key} `;
                    assert.ok(Array.isArray(field), `${at}字段要写成 [值] 或 [值, id]；对象形态会被引擎丢掉`);
                    assert.ok(['string', 'number', 'boolean'].includes(typeof field[0]), `${at}字段的值是字符串、数字或布尔`);
                    if (key === 'VARIABLE' || key === 'LIST') {
                        const table = key === 'VARIABLE' ? 'variables' : 'lists';
                        const kind = key === 'VARIABLE' ? '变量' : '列表';
                        assert.ok(variableOwners.some(owner => owner[table][field[1]]),
                            `${at}引用的${kind} ${field[1]} 不存在`);
                    }
                    if (key === 'BROADCAST_OPTION' || key === 'BROADCAST_INPUT') {
                        assert.ok(stage.broadcasts[field[1]], `${at}引用的广播 ${field[1]} 不存在`);
                    }
                }
                for (const [key, input] of Object.entries(block.inputs || {})) {
                    assert.ok(Array.isArray(input) && Number.isInteger(input[0]),
                        `${where}${block.opcode}.${key} 输入要写成 [类型, …]`);
                }
            }
        }
    });

    test(`${name}：过引擎载入时用的 sb3 校验器`, async () => {
        await validateSb3(load(name));
    });
}
