import test from 'node:test';
import assert from 'node:assert/strict';

import {
    addEndpoint,
    deleteEndpoint,
    getActiveEndpoint,
    normalizeSettings,
} from '../src/store.js';
import { DEFAULT_TRACKER_SYSTEM_PROMPT } from '../src/prompt.js';

function makeSettings(raw = {}) {
    return normalizeSettings(raw);
}

test('normalizeSettings fills default tracking settings', () => {
    const settings = makeSettings();
    assert.deepEqual(settings.tracking, {
        method: 'default',
        scanDepth: 2,
        systemPrompt: '',
        activeEndpointId: null,
        endpoints: [],
    });
});

test('normalizeSettings keeps a valid custom-api configuration', () => {
    const settings = makeSettings({
        tracking: {
            method: 'custom-api',
            scanDepth: 5,
            systemPrompt: 'be strict',
            endpoints: [{ id: 'ep_1', name: 'Local', baseUrl: 'http://localhost:5001/v1', model: 'qwen' }],
            activeEndpointId: 'ep_1',
        },
    });
    assert.equal(settings.tracking.method, 'custom-api');
    assert.equal(settings.tracking.scanDepth, 5);
    assert.equal(settings.tracking.systemPrompt, 'be strict');
    assert.equal(settings.tracking.activeEndpointId, 'ep_1');
    assert.deepEqual(settings.tracking.endpoints, [
        { id: 'ep_1', name: 'Local', baseUrl: 'http://localhost:5001/v1', model: 'qwen' },
    ]);
});

test('normalizeSettings repairs invalid tracking values', () => {
    const settings = makeSettings({
        tracking: {
            method: 'nonsense',
            scanDepth: 999,
            systemPrompt: 42,
            endpoints: [
                null,
                'junk',
                { baseUrl: 'https://a.example.com/v1', model: 'm1' },
                { name: '', baseUrl: 'not set', model: '' },
                { id: 'ep_x', name: 'X', baseUrl: 'https://x.example.com/v1', model: 'mx' },
                { id: 'ep_x', name: 'Dupe', baseUrl: 'https://d.example.com/v1', model: 'md' },
            ],
            activeEndpointId: 'missing',
        },
    });

    assert.equal(settings.tracking.method, 'default');
    assert.equal(settings.tracking.scanDepth, 50);
    assert.equal(settings.tracking.systemPrompt, '');

    assert.equal(settings.tracking.endpoints.length, 4);
    // Non-object entries are skipped; names and ids are repaired.
    // URLs are only trimmed here: the endpoint sheet validates them on save.
    assert.ok(settings.tracking.endpoints[0].id);
    assert.equal(settings.tracking.endpoints[0].name, 'Endpoint 1');
    assert.equal(settings.tracking.endpoints[1].baseUrl, 'not set');
    assert.equal(settings.tracking.endpoints[1].name, 'Endpoint 2');
    // A duplicate id gets a fresh unique id.
    assert.equal(settings.tracking.endpoints[2].id, 'ep_x');
    assert.notEqual(settings.tracking.endpoints[3].id, 'ep_x');

    // The stale active endpoint id falls back to the first endpoint.
    assert.equal(settings.tracking.activeEndpointId, settings.tracking.endpoints[0].id);
});

test('normalizeSettings clamps scan depth to 1-50 and falls back to 2', () => {
    assert.equal(makeSettings({ tracking: { scanDepth: 0 } }).tracking.scanDepth, 1);
    assert.equal(makeSettings({ tracking: { scanDepth: -3 } }).tracking.scanDepth, 1);
    assert.equal(makeSettings({ tracking: { scanDepth: 51 } }).tracking.scanDepth, 50);
    assert.equal(makeSettings({ tracking: { scanDepth: '8' } }).tracking.scanDepth, 8);
    assert.equal(makeSettings({ tracking: { scanDepth: 'abc' } }).tracking.scanDepth, 2);
    assert.equal(makeSettings({ tracking: { scanDepth: 2.7 } }).tracking.scanDepth, 3);
    assert.equal(makeSettings({ tracking: {} }).tracking.scanDepth, 2);
});

test('normalizeSettings caps the number of endpoints', () => {
    const endpoints = Array.from({ length: 14 }, (_, i) => ({
        name: `E${i}`,
        baseUrl: `https://e${i}.example.com/v1`,
        model: `m${i}`,
    }));
    const settings = makeSettings({ tracking: { method: 'custom-api', endpoints } });
    assert.equal(settings.tracking.endpoints.length, 10);
    assert.equal(settings.tracking.activeEndpointId, settings.tracking.endpoints[0].id);
});

test('addEndpoint appends and activates the first endpoint only', () => {
    const settings = makeSettings();
    const first = addEndpoint(settings, { name: 'One', baseUrl: 'https://one.example.com/v1', model: 'a' });
    assert.equal(settings.tracking.activeEndpointId, first.id);

    const second = addEndpoint(settings, { name: 'Two', baseUrl: 'https://two.example.com/v1', model: 'b' });
    assert.equal(settings.tracking.activeEndpointId, first.id);
    assert.equal(getActiveEndpoint(settings).id, first.id);
    assert.equal(second.name, 'Two');
});

test('getActiveEndpoint falls back to the first endpoint when the active id is stale', () => {
    const settings = makeSettings({
        tracking: {
            method: 'custom-api',
            endpoints: [
                { id: 'ep_a', name: 'A', baseUrl: 'https://a.example.com/v1', model: 'ma' },
                { id: 'ep_b', name: 'B', baseUrl: 'https://b.example.com/v1', model: 'mb' },
            ],
            activeEndpointId: 'ep_b',
        },
    });
    assert.equal(getActiveEndpoint(settings).id, 'ep_b');

    settings.tracking.activeEndpointId = 'gone';
    assert.equal(getActiveEndpoint(settings).id, 'ep_a');

    settings.tracking.endpoints = [];
    assert.equal(getActiveEndpoint(settings), null);
});

test('deleteEndpoint removes entries and repairs the active id', () => {
    const settings = makeSettings({
        tracking: {
            method: 'custom-api',
            endpoints: [
                { id: 'ep_a', name: 'A', baseUrl: 'https://a.example.com/v1', model: 'ma' },
                { id: 'ep_b', name: 'B', baseUrl: 'https://b.example.com/v1', model: 'mb' },
            ],
            activeEndpointId: 'ep_a',
        },
    });

    assert.equal(deleteEndpoint(settings, 'ep_missing'), null);

    const removed = deleteEndpoint(settings, 'ep_a');
    assert.equal(removed.id, 'ep_a');
    assert.equal(settings.tracking.endpoints.length, 1);
    assert.equal(settings.tracking.activeEndpointId, 'ep_b');

    deleteEndpoint(settings, 'ep_b');
    assert.equal(settings.tracking.endpoints.length, 0);
    assert.equal(settings.tracking.activeEndpointId, null);
});

test('the default tracker agent prompt keeps the core output rules', () => {
    assert.match(DEFAULT_TRACKER_SYSTEM_PROMPT, /\[HUD Menu - tracker agent\]/);
    assert.match(DEFAULT_TRACKER_SYSTEM_PROMPT, /exactly one fenced code block/);
    assert.match(DEFAULT_TRACKER_SYSTEM_PROMPT, /Start from the Current values below\. Carry them forward/);
});
