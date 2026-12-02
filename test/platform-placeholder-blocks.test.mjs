// 作品里带着没启用的扩展的积木时，工作区里没有这些积木的定义。压缩版 Blockly 关着断言，会建出
// 没有输入也没有连接的空积木，随后读空连接抛错，整个角色的积木区被清空（补丁 0006 记的根因）。
// 这里给这类积木按「在作品里怎么用」登记灰色占位定义：看得见、能删、取回不丢。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

import {
    buildPlaceholderJson,
    collectPlaceholders,
    registerPlaceholders
} from '../src/platform/placeholder-blocks.js';

// 测试环境没有 DOMParser：按浏览器 XML 文档用到的接口（children / tagName / getAttribute / parentNode）
// 搭一棵最小的树。只认双引号属性，不解实体。
const parseXml = xml => {
    const makeNode = (tagName, parentNode) => ({
        tagName,
        attributes: {},
        children: [],
        parentNode,
        getAttribute (name) {
            return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
        }
    });
    const root = makeNode('xml', null);
    let current = root;
    for (const match of xml.matchAll(/<([^>]+)>/g)) {
        const token = match[1];
        if (token.startsWith('/')) {
            current = current.parentNode;
            continue;
        }
        const selfClosing = token.endsWith('/');
        const [name, ...attrPairs] = token.replace(/\/$/, '').split(/\s+/);
        const node = makeNode(name, current);
        for (const pair of attrPairs) {
            const [key, value] = pair.split('=');
            node.attributes[key] = value.replace(/^"|"$/g, '');
        }
        current.children.push(node);
        if (!selfClosing) current = node;
    }
    return root;
};

const TRANSLATE_XML = `
<xml>
  <block type="event_whenflagclicked" id="h1">
    <next>
      <block type="translate_getTranslate" id="t1">
        <field name="LANGUAGE">Chinese</field>
        <value name="WORDS">
          <shadow type="text"><field name="TEXT">hello</field></shadow>
        </value>
        <next>
          <block type="looks_sayforsecs"><value name="MESSAGE"><shadow type="text"/></value></block>
        </next>
      </block>
    </next>
  </block>
</xml>`;

test('按作品 XML 收集每种积木用到的字段、输入和所处位置', () => {
    const specs = collectPlaceholders(parseXml(TRANSLATE_XML));
    assert.deepEqual([...specs.keys()].sort(),
        ['event_whenflagclicked', 'looks_sayforsecs', 'text', 'translate_getTranslate']);
    const translate = specs.get('translate_getTranslate');
    assert.deepEqual([...translate.fields], ['LANGUAGE']);
    assert.deepEqual([...translate.valueInputs], ['WORDS']);
    assert.deepEqual([...translate.statementInputs], []);
    assert.equal(translate.asValue, false, '夹在两条积木之间的是堆叠积木，不放在取值口里');
    assert.equal(specs.get('text').asValue, true, '影子积木待在取值口里');
});

test('放在取值口里的积木记成有输出口；影子积木的种类也收', () => {
    const specs = collectPlaceholders(parseXml(
        '<xml><block type="looks_say">' +
        '<value name="MESSAGE"><shadow type="mystery_reporter"/></value>' +
        '</block></xml>'));
    assert.equal(specs.get('mystery_reporter').asValue, true);
    assert.equal(specs.get('looks_say').asValue, false);
});

test('同一种积木多处出现时取并集，顺序按首次出现', () => {
    const specs = collectPlaceholders(parseXml(
        '<xml>' +
        '<block type="mystery_a"><field name="SECOND"/><value name="NUM"/></block>' +
        '<block type="mystery_a"><field name="FIRST"/><statement name="SUB"/><value name="NUM"/></block>' +
        '<value name="X"><block type="mystery_b"/></value>' +
        '<block type="mystery_b"/>' +
        '</xml>'));
    const a = specs.get('mystery_a');
    assert.deepEqual([...a.fields], ['SECOND', 'FIRST']);
    assert.deepEqual([...a.valueInputs], ['NUM']);
    assert.deepEqual([...a.statementInputs], ['SUB']);
    // 同一种积木既放在取值口里又接在脚本上：两种用法都记下
    assert.equal(specs.get('mystery_b').asValue, true);
    assert.equal(specs.get('mystery_b').asStatement, true);
    assert.equal(a.asValue, false);
    assert.equal(a.asStatement, true);
});

test('占位定义：既放在取值口里又接在脚本上时，输出口和上下连接都给', () => {
    // 只给输出口的话，接在脚本上的那一处就没有下连接：它后面还接着积木时重建工作区会抛错，整个角色的积木区被清空
    const json = buildPlaceholderJson('mystery_b', collectPlaceholders(parseXml(
        '<xml><value name="X"><block type="mystery_b"/></value>' +
        '<block type="mystery_b"><next><block type="looks_say"/></next></block></xml>')).get('mystery_b'));
    assert.equal(json.output, null);
    assert.equal(json.previousStatement, null);
    assert.equal(json.nextStatement, null);
});

test('没有写 type 的积木节点跳过', () => {
    const specs = collectPlaceholders(parseXml('<xml><block id="x"/></xml>'));
    assert.equal(specs.size, 0);
});

test('占位定义：堆叠用法给上下连接，灰色，先写占位文字再排字段和输入', () => {
    const json = buildPlaceholderJson('mystery_a', collectPlaceholders(parseXml(
        '<xml><block type="mystery_a"><field name="FIRST">一</field>' +
        '<value name="NUM"/><statement name="SUB"/></block></xml>')).get('mystery_a'));
    assert.equal(json.type, 'mystery_a');
    assert.equal('output' in json, false);
    assert.equal(json.previousStatement, null);
    assert.equal(json.nextStatement, null);
    assert.equal(json.colour, '#8a8a8a');
    assert.deepEqual(json.args0, [
        {type: 'field_label', name: 'FIRST', text: ''},
        {type: 'input_value', name: 'NUM'},
        {type: 'input_statement', name: 'SUB'}
    ]);
    // 消息里的 %n 与参数一一对应（Blockly 要求每个参数都被引用且只引用一次）
    assert.deepEqual(json.message0.match(/%\d+/g), ['%1', '%2', '%3']);
    assert.equal(json.message0.startsWith('未加载的积木 %1'), true);
    assert.match(json.tooltip, /mystery_a/);
    // 提示要如实说运行时的表现：VM 里没有这种积木的实现，运行到它时被跳过，前后的积木照常执行
    assert.match(json.tooltip, /不执行/);
    assert.match(json.tooltip, /跳过/);
});

test('占位定义：取值用法给输出口，不给堆叠连接', () => {
    const json = buildPlaceholderJson('mystery_r', collectPlaceholders(parseXml(
        '<xml><value name="X"><block type="mystery_r"/></value></xml>')).get('mystery_r'));
    assert.equal(json.output, null);
    assert.equal('previousStatement' in json, false);
    assert.equal('nextStatement' in json, false);
    assert.deepEqual(json.args0, []);
    assert.equal(json.message0, '未加载的积木');
});

test('登记：只补没有定义的积木种类，已有真定义的不动', () => {
    const ScratchBlocks = {Blocks: {event_whenflagclicked: {init () {}}}};
    const registered = registerPlaceholders(ScratchBlocks, parseXml(TRANSLATE_XML));
    assert.deepEqual(registered.sort(), ['looks_sayforsecs', 'text', 'translate_getTranslate']);
    assert.equal(ScratchBlocks.Blocks.event_whenflagclicked.init.name, 'init', '真定义原样保留');
    for (const opcode of registered) {
        assert.equal(typeof ScratchBlocks.Blocks[opcode].init, 'function');
        assert.ok(ScratchBlocks.Blocks[opcode].platformPlaceholder, '占位定义要有标记');
    }
});

test('登记：同一种积木后来用到了新的字段或输入时换新定义，没变就不换', () => {
    const ScratchBlocks = {Blocks: {}};
    const first = parseXml('<xml><block type="mystery_a"><field name="FIRST"/></block></xml>');
    registerPlaceholders(ScratchBlocks, first);
    const definition = ScratchBlocks.Blocks.mystery_a;
    assert.deepEqual(registerPlaceholders(ScratchBlocks, first), []);
    assert.equal(ScratchBlocks.Blocks.mystery_a, definition, '规格没变时保留原定义对象');
    const grown = parseXml('<xml><block type="mystery_a"><field name="FIRST"/><field name="SECOND"/>' +
        '<value name="NUM"/></block></xml>');
    assert.deepEqual(registerPlaceholders(ScratchBlocks, grown), ['mystery_a']);
    assert.notEqual(ScratchBlocks.Blocks.mystery_a, definition);
    assert.deepEqual(ScratchBlocks.Blocks.mystery_a.platformPlaceholder.args0.map(arg => arg.name),
        ['FIRST', 'SECOND', 'NUM']);
});

test('登记：占位定义后来被真定义顶掉时，不再改回去', () => {
    const ScratchBlocks = {Blocks: {}};
    registerPlaceholders(ScratchBlocks, parseXml(TRANSLATE_XML));
    const real = {init () {}};
    ScratchBlocks.Blocks.translate_getTranslate = real;
    assert.deepEqual(registerPlaceholders(ScratchBlocks, parseXml(TRANSLATE_XML)), []);
    assert.equal(ScratchBlocks.Blocks.translate_getTranslate, real);
});

test('积木区重建前先登记占位定义', () => {
    const source = readFileSync(new URL('../src/containers/blocks.jsx', import.meta.url), 'utf8');
    const hookAt = source.indexOf('registerPlaceholders(this.ScratchBlocks, dom)');
    const loadAt = source.indexOf('this.ScratchBlocks.Xml.clearWorkspaceAndLoadFromXml(dom, this.workspace)');
    assert.ok(hookAt > 0, 'blocks.jsx 里没有调用 registerPlaceholders');
    assert.ok(loadAt > hookAt, 'registerPlaceholders 要在重建工作区之前调用');
});
