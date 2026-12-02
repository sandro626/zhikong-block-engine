// 作品里带着没启用的扩展的积木时，工作区里没有这些积木的定义。压缩版 Blockly 关着断言，
// workspace.newBlock 会建出一个没有输入也没有连接的空积木，随后 domToBlockHeadless_ 读空连接抛错，
// onWorkspaceUpdate 走进 catch，整个角色的积木区被清空——同一角色里别的脚本也跟着看不见。
// 这里按「这种积木在作品里怎么用」给它登记一个灰色占位定义（输出口、上下连接按作品里的用法给）：
//   · 看得见：文字是「未加载的积木」，原来的字段值和取值口里的积木照常显示；
//   · 能删：拖、删和普通积木一样，事件照常回传给 VM；
//   · 不执行：VM 里没有它的实现，运行到它时被跳过，前后的积木照常执行（VM 自带的处理，这里不改）；
//   · 取回不丢：存盘读的是 VM 自己的数据，不从工作区读。
// 占位定义只存在于本次页面的积木定义表里；真扩展后来加载时，它的真定义会顶掉占位定义。

const LABEL = '未加载的积木';
const COLOUR = '#8a8a8a';

const tagName = node => String(node.tagName).toLowerCase();
const named = node => {
    const name = node.getAttribute('name');
    return name ? name : null;
};

// 记下一种积木在某一处的用法：放在取值口里还是接在脚本上，带哪些字段和输入
const record = (specs, block, parentTag) => {
    const opcode = block.getAttribute('type');
    if (!opcode) return;
    if (!specs.has(opcode)) {
        specs.set(opcode, {
            asValue: false,
            asStatement: false,
            fields: new Set(),
            valueInputs: new Set(),
            statementInputs: new Set()
        });
    }
    const spec = specs.get(opcode);
    if (parentTag === 'value') {
        spec.asValue = true;
    } else {
        spec.asStatement = true;
    }
    for (const child of block.children) {
        const tag = tagName(child);
        if (tag === 'field') {
            const name = named(child);
            if (name) spec.fields.add(name);
        } else if (tag === 'value') {
            const name = named(child);
            if (name) spec.valueInputs.add(name);
        } else if (tag === 'statement') {
            const name = named(child);
            if (name) spec.statementInputs.add(name);
        }
    }
};

const visit = (node, parentTag, specs) => {
    for (const child of node.children) {
        const tag = tagName(child);
        if (tag === 'block' || tag === 'shadow') record(specs, child, parentTag);
        visit(child, tag, specs);
    }
};

/**
 * 遍历一份作品 XML（vm.emitWorkspaceUpdate 给的那份），汇总其中每种积木的用法。
 * 这里不看哪些积木已有定义；筛选留给 registerPlaceholders。
 * @param {Element} dom 作品 XML 的根节点
 * @returns {Map<string, {asValue: boolean, asStatement: boolean, fields: Set<string>,
 *     valueInputs: Set<string>, statementInputs: Set<string>}>} 积木种类 → 用法。字段、输入按首次出现的顺序。
 */
const collectPlaceholders = dom => {
    const specs = new Map();
    if (dom) visit(dom, '', specs);
    return specs;
};

/**
 * 按用法生成一份积木定义 JSON（与扩展用 defineBlocksWithJsonArray 登记的定义同一形态）。
 * 字段一律用只读文字：值从作品 XML 里来，学生改不了，也不会在工作区里新建变量。
 * @param {string} opcode 积木种类
 * @param {object} spec collectPlaceholders 汇总出的用法
 * @returns {object} Blockly 积木定义 JSON
 */
const buildPlaceholderJson = (opcode, spec) => {
    const args = [];
    const parts = [LABEL];
    const add = arg => {
        args.push(arg);
        parts.push(`%${args.length}`);
    };
    for (const name of spec.fields) add({type: 'field_label', name, text: ''});
    for (const name of spec.valueInputs) add({type: 'input_value', name});
    for (const name of spec.statementInputs) add({type: 'input_statement', name});

    const json = {
        type: opcode,
        message0: parts.join(' '),
        args0: args,
        inputsInline: true,
        colour: COLOUR,
        tooltip: `它的扩展在本平台没有启用，运行时这一块不执行（被跳过），前后的积木照常执行。` +
            `不需要就把它删掉。（${opcode}）`
    };
    // 放在取值口里的积木要有输出口，否则连不上去；接在脚本上的要有上下连接，否则它后面接的积木重建时会抛错。
    // 同一种积木两种用法都出现时两种连接都给（真扩展里不会这样，但作品数据坏成这样时也不该清空整个角色）。
    if (spec.asValue) json.output = null;
    if (spec.asStatement) {
        json.previousStatement = null;
        json.nextStatement = null;
    }
    return json;
};

/**
 * 给作品 XML 里还没有定义的积木种类登记占位定义。
 * @param {object} ScratchBlocks scratch-blocks 模块
 * @param {Element} dom 作品 XML 的根节点
 * @returns {string[]} 本次新登记或换了定义的积木种类
 */
const registerPlaceholders = (ScratchBlocks, dom) => {
    const registered = [];
    for (const [opcode, spec] of collectPlaceholders(dom)) {
        const json = buildPlaceholderJson(opcode, spec);
        const key = JSON.stringify(json);
        const existing = ScratchBlocks.Blocks[opcode];
        const isPlaceholder = existing && Object.prototype.hasOwnProperty.call(existing, 'platformPlaceholder');
        // 有真定义的不动（真扩展后来加载时会顶掉占位定义）；占位定义的用法没变也不动
        if (existing && (!isPlaceholder || JSON.stringify(existing.platformPlaceholder) === key)) continue;
        const definition = {
            init () {
                this.jsonInit(json);
            },
            // 标明这是占位定义，并记下它对应的用法，下次比对用
            platformPlaceholder: json
        };
        ScratchBlocks.Blocks[opcode] = definition;
        registered.push(opcode);
    }
    return registered;
};

export {collectPlaceholders, buildPlaceholderJson, registerPlaceholders};
