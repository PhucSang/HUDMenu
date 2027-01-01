// Tiny mock of an OpenAI-compatible endpoint for the browser test harness.
// Serves GET /v1/models and POST /v1/chat/completions with CORS enabled, so the
// Custom API tracking method can be exercised without a real provider.
//
// Usage: node tests/harness/mock-api-server.mjs [port]   (default 8899)
import http from 'node:http';

const port = Number(process.argv[2] || 8899);

const MODELS = { data: [{ id: 'mock-tracker-small' }, { id: 'mock-tracker-large' }] };

const server = http.createServer((request, response) => {
    const send = (status, payload) => {
        response.writeHead(status, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
            'Cache-Control': 'no-store',
        });
        response.end(JSON.stringify(payload));
    };

    if (request.method === 'OPTIONS') {
        response.writeHead(204, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
        });
        return response.end();
    }

    const url = new URL(request.url, `http://localhost:${port}`);
    if (request.method === 'GET' && url.pathname === '/v1/models') {
        console.log('mock-api: GET /v1/models');
        return send(200, MODELS);
    }

    if (request.method === 'POST' && url.pathname === '/v1/chat/completions') {
        let body = '';
        request.on('data', chunk => { body += chunk; });
        request.on('end', () => {
            let parsed = {};
            try { parsed = JSON.parse(body); } catch { /* ignore */ }
            const system = parsed.messages?.[0]?.content ?? '';
            // Echo the tracked keys asked for in the system prompt back with fixed values,
            // so the HUD shows a predictable update after each "generation".
            const keyMatches = [...system.matchAll(/- "([A-Za-z0-9_]+)" \| /g)].map(match => match[1]);
            const data = {};
            for (const key of keyMatches) {
                data[key] = key === 'mood' ? 'calm and focused' : 42;
            }
            const content = '```hud-menu\n' + JSON.stringify(data) + '\n```';
            console.log(`mock-api: POST /v1/chat/completions model=${parsed.model} keys=[${keyMatches.join(',')}]`);
            send(200, { id: 'mock-1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] });
        });
        return;
    }

    send(404, { error: { message: `mock-api: no route for ${request.method} ${url.pathname}` } });
});

server.listen(port, '127.0.0.1', () => {
    console.log(`HUD Menu mock API: http://127.0.0.1:${port}/v1/models`);
});
