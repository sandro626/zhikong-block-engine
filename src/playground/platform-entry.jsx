// 平台入口（平台自有文件，不是补丁）：平台 iframe 只加载这一个页面（platform.html）。
import './platform-url-params'; // 必须第一个求值：赶在引擎代码读地址参数之前收口
import './import-first';
import React from 'react';

import Interface from './render-interface.jsx';
import render from './app-target';
import defaultProject from '../lib/default-project';
import storage from '../lib/storage';
import {initBridge} from '../platform/bridge';
import {createGuiLoadGate} from '../platform/gui-load-gate';
import {cacheProjectAssets} from '../platform/default-project-assets';

// 界面的状态仓库由上游挂在 window.ReduxStore（src/lib/app-state-hoc.jsx，无条件）。通话层靠它判断
// 「界面是否停在正在展示作品」，以及载入时让界面进入载入态（见 platform/gui-load-gate.js）。
const guiLoadGate = createGuiLoadGate(() => window.ReduxStore);

// 素材宿主：构建期常量。留空 = 与引擎同源（/internalapi/asset/{md5}.{ext}/get/ 由站点反代到存储）。
// 同源也要写成绝对地址：素材默认先在 worker 里取（@turbowarp/scratch-storage 的 FetchWorkerTool），
// worker 里解析不了相对地址，要等 safer-fetch 重试两轮（5–15 秒）才回落到主线程，每个不在内建缓存里的
// 素材都白等这么久。绝对地址在 worker 里直接出结果。
const assetHost = process.env.PLATFORM_ASSET_HOST || window.location.origin;

// 云变量关死：平台没有云变量服务器。上游的界面外壳（src/playground/render-gui.jsx）默认带三样东西——
// TurboWarp 的云服务器地址、「允许使用云变量」、以及一个同名的 canUseCloud 开关。照单全收的话
// 「建立一个变量」对话框里会出现可勾选的「云变量」选项：学生建出来的云变量永远不同步，只是存进作品。
// 三个都要在入口里盖掉，缺一不可（src/lib/cloud-manager-hoc.jsx）：
// • hasCloudPermission / cloudHost 决定它自己算出来的「能不能用云变量」；
// • 它算出来的值会被随后展开的上游属性里的 canUseCloud 盖回去，所以这个开关也要直接关。
// 都写在入口里、放在上游默认值之后覆盖，不改上游文件。
const CLOUD_DISABLED = Object.freeze({
    cloudHost: null,
    hasCloudPermission: false,
    canUseCloud: false
});

// 默认作品的素材要先于界面进内建缓存（见 platform/default-project-assets.js）：引擎不会替我们缓存它们，
// 而平台经 JSON 载入的作品会直接引用这些 md5。进缓存失败不拦启动（退回网络取材），但要让错误可见。
cacheProjectAssets(defaultProject()[0].data, storage)
    .catch(err => console.error('platform: 默认作品素材进缓存失败', err))
    .then(() => {
        render(<Interface
            assetHost={assetHost}
            {...CLOUD_DISABLED}
        />);
        initBridge({gui: guiLoadGate});
    });
