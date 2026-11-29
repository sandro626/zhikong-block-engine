// 极简静态服务：npx serve 的替代，避免给引擎仓添依赖。端口 8602。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const ROOT = new URL('.', import.meta.url).pathname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript',
                '.json': 'application/json; charset=utf-8' };
createServer(async (req, res) => {
    try {
        const path = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
        const body = await readFile(join(ROOT, path.replace(/^\//, '')));
        res.writeHead(200, {'Content-Type': TYPES[extname(path)] || 'application/octet-stream'});
        res.end(body);
    } catch { res.writeHead(404); res.end('not found'); }
}).listen(8602, () => console.log('validation harness on http://localhost:8602'));
