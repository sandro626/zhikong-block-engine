import ScratchStorage from '@turbowarp/scratch-storage';

import defaultProject from './default-project';
import {requestAssetTicket} from '../platform/bridge';

// —— 素材上传票（block-assets 上传鉴权）——
// 平台素材通道（block-assets）的 POST 只认平台 JWT 或短时效上传票；引擎 iframe 拿不到
// Authorization 头（scratch-storage 的上传请求只有 URL 可控），故上传前经通话层向平台要票
// （bridge.js 的 requestAssetTicket → 平台宿主页面 POST /block-assets/upload-ticket 换票），
// 把票拼进上传 URL 的 ?ticket=（见 getAssetCreateConfig）。
// 票按新鲜度缓存（服务端 10 分钟有效，按 9 分钟用，留余量避免贴着过期边发出）；
// 401（票刚过期/被平台作废）时作废重取再试一次（见 store 覆写）。
const TICKET_FRESH_MS = 9 * 60 * 1000;
let cachedTicket = null; // {value, at} | null
let ticketInflight = null; // 并发上传共用一次取票

const freshUploadTicket = () => {
    if (cachedTicket && Date.now() - cachedTicket.at < TICKET_FRESH_MS) return Promise.resolve(cachedTicket.value);
    if (!ticketInflight) {
        ticketInflight = requestAssetTicket()
            .then(ticket => {
                if (!ticket) throw new Error('平台没有返回上传票');
                cachedTicket = {value: ticket, at: Date.now()};
                return ticket;
            })
            .finally(() => {
                ticketInflight = null;
            });
    }
    return ticketInflight;
};

// scratch-storage 的工具层（FetchTool/FetchWorkerTool）对非 2xx 一律 reject(response.status)——
// 401 可能裸到（数字）、也可能是字符串/Error 形态，按这几种认。
const isUnauthorized = err => err === 401 || String(err) === '401' ||
    (!!(err && typeof err === 'object') && (err.status === 401 || String(err.status) === '401'));

/**
 * Wrapper for ScratchStorage which adds default web sources.
 * @todo make this more configurable
 */
class Storage extends ScratchStorage {
    constructor () {
        super();
        this.cacheDefaultProject();
    }
    addOfficialScratchWebStores () {
        this.addWebStore(
            [this.AssetType.Project],
            this.getProjectGetConfig.bind(this),
            this.getProjectCreateConfig.bind(this),
            this.getProjectUpdateConfig.bind(this)
        );
        this.addWebStore(
            [this.AssetType.ImageVector, this.AssetType.ImageBitmap, this.AssetType.Sound, this.AssetType.Font],
            this.getAssetGetConfig.bind(this),
            // We set both the create and update configs to the same method because
            // storage assumes it should update if there is an assetId, but the
            // asset store uses the assetId as part of the create URI.
            this.getAssetCreateConfig.bind(this),
            this.getAssetCreateConfig.bind(this)
        );
    }
    setProjectHost (projectHost) {
        this.projectHost = projectHost;
    }
    setProjectToken (projectToken) {
        this.projectToken = projectToken;
    }
    getProjectGetConfig (projectAsset) {
        const path = `${this.projectHost}/${projectAsset.assetId}`;
        const qs = this.projectToken ? `?token=${this.projectToken}` : '';
        return path + qs;
    }
    getProjectCreateConfig () {
        return {
            url: `${this.projectHost}/`,
            withCredentials: true
        };
    }
    getProjectUpdateConfig (projectAsset) {
        return {
            url: `${this.projectHost}/${projectAsset.assetId}`,
            withCredentials: true
        };
    }
    setAssetHost (assetHost) {
        this.assetHost = assetHost;
    }
    getAssetGetConfig (asset) {
        return `${this.assetHost}/internalapi/asset/${asset.assetId}.${asset.dataFormat}/get/`;
    }
    getAssetCreateConfig (asset) {
        // 上传票由 store() 覆写先行备好（getAssetCreateConfig 是同步契约，取票只能提前）；
        // 极端情况下票未就绪也照发——平台按无票 401，由 store() 捕获后重取重试。
        // withCredentials 关掉：鉴权走票 query，平台是 Bearer/票制不靠 cookie，
        // 也免去跨源带 cookie 的 CORS credentials 约束。
        const qs = cachedTicket ? `?ticket=${encodeURIComponent(cachedTicket.value)}` : '';
        return {
            // There is no such thing as updating assets, but storage assumes it
            // should update if there is an assetId, and the asset store uses the
            // assetId as part of the create URI. So, force the method to POST.
            // Then when storage finds this config to use for the "update", still POSTs
            method: 'post',
            url: `${this.assetHost}/${asset.assetId}.${asset.dataFormat}${qs}`,
            withCredentials: false
        };
    }
    async store (assetType, dataFormat, data, assetId) {
        // 上传（web store 的 POST/PUT）前先备好上传票。未接平台素材宿主时维持原行为
        // （assetHost 未设，取票必然失败也无处可用）。401 时作废重取再试一次。
        if (!this.assetHost) return super.store(assetType, dataFormat, data, assetId);
        await freshUploadTicket();
        try {
            return await super.store(assetType, dataFormat, data, assetId);
        } catch (err) {
            if (!isUnauthorized(err)) throw err;
            cachedTicket = null; // 票被拒（过期/作废）：作废重取
            await freshUploadTicket();
            return super.store(assetType, dataFormat, data, assetId);
        }
    }
    setTranslatorFunction (translator) {
        this.translator = translator;
        this.cacheDefaultProject();
    }
    cacheDefaultProject () {
        const defaultProjectAssets = defaultProject(this.translator);
        defaultProjectAssets.forEach(asset => this.builtinHelper._store(
            this.AssetType[asset.assetType],
            this.DataFormat[asset.dataFormat],
            asset.data,
            asset.id
        ));
    }
}

const storage = new Storage();

export default storage;
