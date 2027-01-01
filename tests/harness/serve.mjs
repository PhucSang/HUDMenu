// Tiny static server for the browser test harness: node tests/harness/serve.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = Number(process.argv[2] || 8765);

const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
};

const server = http.createServer((request, response) => {
    try {
        const url = new URL(request.url, 'http://localhost');
        let pathname = decodeURIComponent(url.pathname);
        if (pathname === '/') pathname = '/tests/harness/index.html';
        const target = path.resolve(root, `.${pathname}`);
        if (!target.startsWith(root)) {
            response.writeHead(403);
            response.end('Forbidden');
            return;
        }
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
            response.writeHead(404);
            response.end('Not found');
            return;
        }
        const type = mimeTypes[path.extname(target).toLowerCase()] || 'application/octet-stream';
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        fs.createReadStream(target).pipe(response);
    } catch (error) {
        response.writeHead(500);
        response.end(String(error));
    }
});

server.listen(port, '127.0.0.1', () => {
    console.log(`HUD Menu harness: http://127.0.0.1:${port}/tests/harness/index.html`);
});
