// 极简静态服务：npx serve 的替代，避免给引擎仓添依赖。端口 8602。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const ROOT = new URL('.', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript',
                '.json': 'application/json; charset=utf-8', '.b64': 'text/plain; charset=utf-8',
                '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.sb3': 'application/octet-stream' };
// 第 11 项：素材从本服务（8602，与引擎 8603 跨源）按 scratch-storage web store 的
// URL 约定 {host}/internalapi/asset/{md5}.{ext}/get/ 提供服务；CORS 全放行模拟自家存储。
createServer(async (req, res) => {
    const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET'};
    try {
        let path = req.url.split('?')[0];
        if (path === '/') path = '/index.html';
        let local = path.replace(/^\//, '');
        const m = path.match(/^\/internalapi\/asset\/([^/]+)\/get\/$/);
        if (m) local = join('assets-served', decodeURIComponent(m[1]));
        const body = await readFile(join(ROOT, local));
        res.writeHead(200, Object.assign({'Content-Type': TYPES[extname(local)] || 'application/octet-stream'}, cors));
        res.end(body);
    } catch { res.writeHead(404, cors); res.end('not found'); }
}).listen(8602, () => console.log('validation harness on http://localhost:8602'));
