// 极简静态服务：npx serve 的替代，避免给引擎仓添依赖。
// 用法：node validation/serve.mjs（PORT=8604 ROOT=build node validation/serve.mjs 冒烟生产包）
// 环境变量：
//   PORT                监听端口，默认 8602
//   ROOT                静态根目录，默认本目录；冒烟生产包时设成 build/
//   ASSET_DIR           素材目录，按 scratch-storage 的地址约定 /internalapi/asset/{md5}.{ext}/get/ 取，
//                       默认本目录下 assets-served
//   BACKEND_SAMPLES_DIR 平台后端仓的样例目录；设了才把 /backend-samples/ 映射过去（后端样例测试用）
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {dirname, extname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.ROOT ? resolve(process.env.ROOT) : HERE;
const PORT = Number(process.env.PORT || 8602);
const ASSET_DIR = process.env.ASSET_DIR ? resolve(process.env.ASSET_DIR) : join(HERE, 'assets-served');
const BACKEND_SAMPLES_DIR = process.env.BACKEND_SAMPLES_DIR ? resolve(process.env.BACKEND_SAMPLES_DIR) : null;
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.b64': 'text/plain; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.sb3': 'application/octet-stream'
};
// 第 11 项：素材也可以来自与引擎跨源的主机（8602 对 8603），CORS 全放行模拟自家存储。
// 把请求路径落到某个根目录下的文件；拼出来落在根目录外（.. 之类）的一律当作不存在。
const fileUnder = (base, relative) => {
    const file = resolve(base, relative);
    return file === base || file.startsWith(base + sep) ? file : null;
};

createServer(async (req, res) => {
    const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET'};
    // 与引擎开发服务一致（webpack.config.js 的 devServer.headers）
    const common = Object.assign({'Document-Isolation-Policy': 'isolate-and-credentialless'}, cors);
    const notFound = () => {
        res.writeHead(404, common);
        res.end('not found');
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, common);
        res.end('method not allowed');
        return;
    }
    try {
        let path = req.url.split('?')[0];
        if (path === '/') path = '/index.html';
        const asset = path.match(/^\/internalapi\/asset\/([^/]+)\/get\/$/);
        const sample = path.match(/^\/backend-samples\/(.+)$/);
        let file = null;
        if (asset) {
            file = fileUnder(ASSET_DIR, decodeURIComponent(asset[1]));
        } else if (sample) {
            file = BACKEND_SAMPLES_DIR ? fileUnder(BACKEND_SAMPLES_DIR, decodeURIComponent(sample[1])) : null;
        } else {
            file = fileUnder(ROOT, decodeURIComponent(path.replace(/^\//, '')));
        }
        if (!file) {
            notFound();
            return;
        }
        const body = await readFile(file);
        res.writeHead(200, Object.assign(
            {'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream'}, common));
        // HEAD 请求只回头部：res.end(null) 结束响应不带正文
        res.end(req.method === 'HEAD' ? null : body);
    } catch {
        notFound();
    }
}).listen(PORT, () => console.log(`validation harness on http://localhost:${PORT} (root ${ROOT})`));
