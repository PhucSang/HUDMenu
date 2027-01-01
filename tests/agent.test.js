import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildAgentChatPrompt,
    collectRecentChatMessages,
    endpointHost,
    extractAgentTrackerData,
    extractCompletionContent,
    fetchEndpointModels,
    isValidEndpointUrl,
    normalizeEndpointUrl,
    requestTrackerCompletion,
    withTrackerBlock,
} from '../src/agent.js';

/* ---------- URL helpers ---------- */

test('normalizeEndpointUrl trims slashes and a chat/completions suffix', () => {
    assert.equal(normalizeEndpointUrl('https://api.example.com/v1/'), 'https://api.example.com/v1');
    assert.equal(normalizeEndpointUrl('https://api.example.com/v1/chat/completions'), 'https://api.example.com/v1');
    assert.equal(normalizeEndpointUrl('  http://localhost:5001/v1/// '), 'http://localhost:5001/v1');
    assert.equal(normalizeEndpointUrl(''), '');
    assert.equal(normalizeEndpointUrl(null), '');
});

test('isValidEndpointUrl accepts absolute http(s) only', () => {
    assert.equal(isValidEndpointUrl('https://api.example.com/v1'), true);
    assert.equal(isValidEndpointUrl('http://localhost:5001'), true);
    assert.equal(isValidEndpointUrl('ftp://api.example.com'), false);
    assert.equal(isValidEndpointUrl('api.example.com/v1'), false);
    assert.equal(isValidEndpointUrl(''), false);
});

test('endpointHost returns the host with port', () => {
    assert.equal(endpointHost('https://api.example.com/v1'), 'api.example.com');
    assert.equal(endpointHost('http://localhost:5001/v1'), 'localhost:5001');
    assert.equal(endpointHost('not a url'), '');
});

/* ---------- Recent chat collection ---------- */

const chat = [
    { mes: 'old assistant', is_user: false },
    { mes: 'hello there', is_user: true, name: 'Max' },
    { mes: 'system note', is_user: false, is_system: true },
    { mes: 'story ```hud-menu\n{"hunger": 30}\n``` continues', is_user: false },
    { mes: 'the latest reply', is_user: false },
];

test('collectRecentChatMessages reads the newest messages oldest-first', () => {
    // Depth 2 from the last message: the two newest chat messages, oldest first.
    const messages = collectRecentChatMessages(chat, 2, { endIndex: 4, userName: 'User', charName: 'Mira' });
    assert.deepEqual(messages, [
        { isUser: false, name: 'Mira', text: 'story  continues' },
        { isUser: false, name: 'Mira', text: 'the latest reply' },
    ]);
});

test('collectRecentChatMessages strips HUD blocks and skips system messages', () => {
    // Depth 2 from index 3: the user message and the reply with the HUD block
    // (the system message in between is skipped), oldest first.
    const messages = collectRecentChatMessages(chat, 2, { endIndex: 3, userName: 'User', charName: 'Mira' });
    assert.deepEqual(messages, [
        { isUser: true, name: 'Max', text: 'hello there' },
        { isUser: false, name: 'Mira', text: 'story  continues' },
    ]);
});

test('collectRecentChatMessages defaults to the whole chat and depth 2', () => {
    const messages = collectRecentChatMessages(chat, undefined, { userName: 'User', charName: 'Mira' });
    assert.equal(messages.length, 2);
    assert.equal(messages[1].text, 'the latest reply');
});

test('collectRecentChatMessages skips tool call and empty messages', () => {
    const local = [
        { mes: 'tool output', is_user: false, extra: { tool_invocations: [{ name: 'x' }] } },
        { mes: 'real reply', is_user: false },
        { mes: '   ', is_user: true },
    ];
    const messages = collectRecentChatMessages(local, 5, { userName: 'User', charName: 'Mira' });
    assert.deepEqual(messages, [{ isUser: false, name: 'Mira', text: 'real reply' }]);
});

test('buildAgentChatPrompt labels messages and ends with the update request', () => {
    const prompt = buildAgentChatPrompt([
        { isUser: true, name: 'Max', text: 'hi' },
        { isUser: false, name: 'Mira', text: 'hello' },
    ]);
    assert.match(prompt, /Recent chat messages \(oldest first, newest last\):/);
    assert.match(prompt, /\[User\]\nhi/);
    assert.match(prompt, /\[Mira\]\nhello/);
    assert.match(prompt, /output the JSON block now\.$/);
});

test('buildAgentChatPrompt handles an empty message list', () => {
    const prompt = buildAgentChatPrompt([]);
    assert.match(prompt, /\(No chat messages found\.\)/);
});

/* ---------- Agent reply extraction ---------- */

test('extractAgentTrackerData reads the hud-menu fence first', () => {
    const result = extractAgentTrackerData('done\n```hud-menu\n{"hunger": 5}\n```');
    assert.deepEqual(result, { status: 'ok', data: { hunger: 5 } });
});

test('extractAgentTrackerData falls back to any fence and then raw JSON', () => {
    const fenced = extractAgentTrackerData('```json\n{"hunger": 5}\n```');
    assert.equal(fenced.status, 'ok');

    const raw = extractAgentTrackerData('sure!\n{"hunger": 7}');
    assert.deepEqual(raw, { status: 'ok', data: { hunger: 7 } });
});

test('extractAgentTrackerData reports none and invalid', () => {
    assert.equal(extractAgentTrackerData('no json here').status, 'none');
    assert.equal(extractAgentTrackerData('').status, 'none');
    assert.equal(extractAgentTrackerData('```hud-menu\n{oops}\n```').status, 'invalid');
});

test('withTrackerBlock replaces an existing block and appends a new one', () => {
    const replaced = withTrackerBlock('story ```hud-menu\n{"hunger": 1}\n``` the end', { hunger: 2 });
    assert.equal(replaced, 'story  the end\n\n```hud-menu\n{"hunger":2}\n```');

    const appended = withTrackerBlock('just story', { hunger: 3 });
    assert.equal(appended, 'just story\n\n```hud-menu\n{"hunger":3}\n```');

    const empty = withTrackerBlock('', { hunger: 4 });
    assert.equal(empty, '```hud-menu\n{"hunger":4}\n```');
});

/* ---------- Completion response parsing ---------- */

test('extractCompletionContent reads string, array and legacy shapes', () => {
    assert.equal(extractCompletionContent({ choices: [{ message: { content: 'a' } }] }), 'a');
    assert.equal(extractCompletionContent({ choices: [{ text: 'b' }] }), 'b');
    assert.equal(extractCompletionContent({ choices: [{ message: { content: [{ type: 'text', text: 'x' }, 'y'] } }] }), 'xy');
    assert.equal(extractCompletionContent({ content: { text: 'z' } }), 'z');
    assert.equal(extractCompletionContent(null), '');
});

/* ---------- Request helpers with a fake transport ---------- */

function jsonResponse(payload, status = 200) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

const endpoint = { baseUrl: 'https://api.example.com/v1', model: 'tracker-model' };

test('requestTrackerCompletion posts to <baseUrl>/chat/completions and returns the content', async () => {
    const calls = [];
    const content = await requestTrackerCompletion(endpoint, [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
    ], {
        transport: {
            fetchImpl: async (url, init) => {
                calls.push({ url, init });
                return jsonResponse({ choices: [{ message: { content: '```hud-menu\n{"a":1}\n```' } }] });
            },
        },
    });
    assert.equal(content, '```hud-menu\n{"a":1}\n```');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
    const body = JSON.parse(calls[0].init.body);
    assert.equal(body.model, 'tracker-model');
    assert.equal(body.stream, false);
    assert.deepEqual(body.messages, [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hi' },
    ]);
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
});

test('requestTrackerCompletion rejects invalid endpoint data', async () => {
    await assert.rejects(
        requestTrackerCompletion({ baseUrl: 'nope', model: 'm' }, []),
        /not valid/,
    );
    await assert.rejects(
        requestTrackerCompletion({ baseUrl: 'https://api.example.com/v1', model: '' }, []),
        /No model is set/,
    );
});

test('requestTrackerCompletion surfaces HTTP errors with the provider message', async () => {
    await assert.rejects(
        requestTrackerCompletion(endpoint, [], {
            transport: {
                fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), {
                    status: 401,
                    headers: { 'Content-Type': 'application/json' },
                }),
            },
        }),
        /HTTP 401: bad key/,
    );
});

test('requestTrackerCompletion wraps network failures with a CORS hint', async () => {
    await assert.rejects(
        requestTrackerCompletion(endpoint, [], {
            transport: {
                fetchImpl: async () => {
                    throw new TypeError('Failed to fetch');
                },
            },
        }),
        /Could not reach the endpoint/,
    );
});

test('requestTrackerCompletion rejects responses that are not JSON', async () => {
    await assert.rejects(
        requestTrackerCompletion(endpoint, [], {
            transport: {
                fetchImpl: async () => new Response('<html>oops</html>', {
                    status: 200,
                    headers: { 'Content-Type': 'text/html' },
                }),
            },
        }),
        /was not valid JSON/,
    );
});

test('requestTrackerCompletion rejects an empty reply', async () => {
    await assert.rejects(
        requestTrackerCompletion(endpoint, [], {
            transport: {
                fetchImpl: async () => jsonResponse({ choices: [{ message: { content: '  ' } }] }),
            },
        }),
        /empty reply/,
    );
});

test('requestTrackerCompletion reports a timeout when the endpoint stalls', async () => {
    await assert.rejects(
        requestTrackerCompletion(endpoint, [], {
            timeoutMs: 40,
            transport: {
                fetchImpl: (url, init) => new Promise((resolve, reject) => {
                    const timer = setTimeout(() => resolve(jsonResponse({})), 1000);
                    init.signal?.addEventListener('abort', () => {
                        clearTimeout(timer);
                        reject(new Error('The operation was aborted'));
                    });
                }),
            },
        }),
        /did not answer in time/,
    );
});

test('requestTrackerCompletion routes through providerRequests when a key is saved', async () => {
    const sent = [];
    const content = await requestTrackerCompletion(endpoint, [{ role: 'user', content: 'hi' }], {
        transport: {
            providerRequests: {
                hasKey: () => true,
                send: async (request) => {
                    sent.push(request);
                    return jsonResponse({ choices: [{ message: { content: 'ok' } }] });
                },
            },
        },
    });
    assert.equal(content, 'ok');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, 'https://api.example.com/v1/chat/completions');
    assert.equal(sent[0].method, 'POST');
    assert.equal(JSON.parse(JSON.stringify(sent[0].body)).model, 'tracker-model');
});

test('requestTrackerCompletion falls back to direct fetch when no key is saved', async () => {
    const sent = [];
    const fetched = [];
    await requestTrackerCompletion(endpoint, [], {
        transport: {
            providerRequests: {
                hasKey: () => false,
                send: async (request) => {
                    sent.push(request);
                    return jsonResponse({});
                },
            },
            fetchImpl: async (url, init) => {
                fetched.push({ url, init });
                return jsonResponse({ choices: [{ message: { content: 'ok' } }] });
            },
        },
    });
    assert.equal(sent.length, 0);
    assert.equal(fetched.length, 1);
});

/* ---------- Model listing ---------- */

test('fetchEndpointModels lists, sorts and dedupes model ids', async () => {
    const models = await fetchEndpointModels('https://api.example.com/v1/', {
        transport: {
            fetchImpl: async () => jsonResponse({ data: [{ id: 'zeta' }, { id: 'alpha' }, { id: 'alpha' }] }),
        },
    });
    assert.deepEqual(models, ['alpha', 'zeta']);
});

test('fetchEndpointModels accepts bare arrays and models[] shapes', async () => {
    const bare = await fetchEndpointModels('https://api.example.com/v1', {
        transport: { fetchImpl: async () => jsonResponse(['b', 'a']) },
    });
    assert.deepEqual(bare, ['a', 'b']);

    const named = await fetchEndpointModels('https://api.example.com/v1', {
        transport: { fetchImpl: async () => jsonResponse({ models: [{ name: 'm' }] }) },
    });
    assert.deepEqual(named, ['m']);
});

test('fetchEndpointModels sends a GET without a body', async () => {
    const calls = [];
    await fetchEndpointModels(endpoint, {
        transport: {
            fetchImpl: async (url, init) => {
                calls.push({ url, init });
                return jsonResponse({ data: [] });
            },
        },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.example.com/v1/models');
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(calls[0].init.body, undefined);
});

test('fetchEndpointModels requires a valid URL and surfaces HTTP errors', async () => {
    await assert.rejects(fetchEndpointModels(''), /valid endpoint URL/);
    await assert.rejects(
        fetchEndpointModels('https://api.example.com/v1', {
            transport: {
                fetchImpl: async () => new Response('nope', { status: 500, headers: { 'Content-Type': 'text/plain' } }),
            },
        }),
        /HTTP 500/,
    );
});
