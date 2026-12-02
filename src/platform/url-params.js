// 平台入口只认白名单地址参数：引擎自带的取稿/嵌入/调试类参数（project_url、project_title、
// settings-button 等）一律在应用代码读到之前剔除。必须在入口的第一个 import 里加载
// （模块求值按 import 顺序深度优先，本文件不依赖任何模块，因此先于引擎代码求值）。
const ALLOWED_KEYS = ['locale'];

const platformSearch = search => {
    const incoming = new URLSearchParams(search);
    const outgoing = new URLSearchParams();
    for (const key of ALLOWED_KEYS) {
        if (incoming.has(key)) outgoing.set(key, incoming.get(key));
    }
    if (!outgoing.has('locale')) outgoing.set('locale', 'zh-cn');
    // 插件全关：带 addons 参数时设置库只读地址、不读不写 localStorage，界面也无入口。
    outgoing.set('addons', '');
    return `?${outgoing.toString()}`;
};

// 入口处就地改写地址。replace 由调用方绑定好（history.replaceState.bind(history)）。
const applyPlatformSearch = (loc, replace) => {
    const next = platformSearch(loc.search);
    if (loc.search !== next) replace(null, '', loc.pathname + next + loc.hash);
};

export {platformSearch, applyPlatformSearch as default};
