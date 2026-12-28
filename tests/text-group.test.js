import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSize } from '../src/layout.js';
import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';
import { computeState } from '../src/state.js';
import { normalizeSettings } from '../src/store.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return '```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function textGroup(overrides = {}) {
    return {
        key: 'world_status',
        label: 'World Status',
        prompt: 'Track the current time, location and weather.',
        type: 'text',
        enabled: true,
        fields: [
            { key: 'time', label: 'Time' },
            { key: 'location', label: 'Location' },
            { key: 'weather', label: 'Weather' },
        ],
        ...overrides,
    };
}

test('normalizeSettings normalizes text group fields and fills legacy text trackers', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'World',
            items: [
                {
                    id: 'tr_world',
                    key: 'world_status',
                    label: 'World Status',
                    prompt: 'Track the world.',
                    type: 'text',
                    fields: [
                        { label: 'Time', key: 'clock' },
                        { label: '' },
                        { label: 'Location' },
                        { label: 'location' },
                        { label: '' },
                        'junk',
                    ],
                },
                { id: 'tr_old', key: 'money', label: 'Money', type: 'number', display: 'value' },
                { id: 'tr_bar', key: 'energy', label: 'Energy', type: 'bar', bars: [{ label: 'Value', min: 0, max: 100 }] },
            ],
        }],
    });

    const [world, old, bar] = settings.tabs[0].items;
    assert.equal(world.type, 'text');
    assert.deepEqual(world.fields, [
        { key: 'clock', label: 'Time', emoji: '', iconPath: '' },
        { key: 'field_2', label: 'Field 2', emoji: '', iconPath: '' },
        { key: 'location', label: 'Location', emoji: '', iconPath: '' },
        { key: 'location_2', label: 'location', emoji: '', iconPath: '' },
        { key: 'field_5', label: 'Field 5', emoji: '', iconPath: '' },
    ]);

    assert.deepEqual(old.fields, [{ key: 'value', label: 'Value', emoji: '', iconPath: '' }]);
    assert.deepEqual(bar.fields, []);
});

test('computeState resolves text groups field by field with fallback and warnings', () => {
    const tracker = textGroup();
    const empty = computeState([], [tracker]);
    assert.deepEqual(empty.values.world_status, { fields: { time: null, location: null, weather: null } });

    const chat = [
        assistant(block({ world_status: { time: 'Morning', location: 'Market', weather: 'Sunny' } })),
        assistant(block({ world_status: { time: 'Noon', location: 'Tavern' } })),
    ];
    const state = computeState(chat, [tracker]);
    assert.deepEqual(state.values.world_status, {
        fields: { time: 'Noon', location: 'Tavern', weather: 'Sunny' },
    });
    assert.equal(state.warnings.world_status, 'missing');

    const invalid = computeState([
        assistant(block({ world_status: { time: 'Morning', location: 'Market', weather: 'Sunny' } })),
        assistant(block({ world_status: 'oops' })),
    ], [tracker]);
    assert.deepEqual(invalid.values.world_status.fields, { time: 'Morning', location: 'Market', weather: 'Sunny' });
    assert.equal(invalid.warnings.world_status, 'invalid');

    const partialInvalid = computeState([
        assistant(block({ world_status: { time: 'Morning', location: 'Market', weather: 'Sunny' } })),
        assistant(block({ world_status: { time: ['bad'], location: { bad: true }, weather: 'Rainy' } })),
    ], [tracker]);
    assert.deepEqual(partialInvalid.values.world_status.fields, { time: 'Morning', location: 'Market', weather: 'Rainy' });
    assert.equal(partialInvalid.warnings.world_status, 'invalid');

    const none = computeState([
        assistant(block({ world_status: { time: 'Morning', location: 'Market', weather: 'Sunny' } })),
        assistant('No block here.'),
    ], [tracker]);
    assert.equal(none.warnings.world_status, 'missing');
    assert.equal(none.values.world_status.fields.weather, 'Sunny');
});

test('single-field text trackers keep the flat string contract', () => {
    const single = textGroup({ key: 'mood', label: 'Mood', fields: [{ key: 'value', label: 'Value' }] });
    const state = computeState([assistant(block({ mood: 'calm' }))], [single]);
    assert.equal(state.values.mood, 'calm');
    assert.equal(state.warnings.mood, undefined);

    const prompt = buildHudPrompt([single]);
    assert.match(prompt, /```hud-menu\n\{"mood":""\}\n```/);
    assert.match(prompt, /"mood" \| Mood \(text\):/);
    assert.doesNotMatch(prompt, /Fields of "mood"/);
});

test('buildHudPrompt describes text groups and echoes their current values', () => {
    const prompt = buildHudPrompt([textGroup()], {
        world_status: { fields: { time: 'Noon', location: 'Tavern', weather: null } },
    });
    assert.match(prompt, /```hud-menu\n\{"world_status":\{"time":"","location":"","weather":""\}\}\n```/);
    assert.match(prompt, /"world_status" \| World Status \(text group, 3 fields\): Track the current time, location and weather\./);
    assert.match(prompt, /Fields of "world_status": "time" \(Time\), "location" \(Location\), "weather" \(Weather\)\. Output an object of strings using these field keys\./);
    assert.match(prompt, /"text" keys with several fields: an object whose keys are the field keys listed below/);
    assert.match(prompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"world_status":\{"time":"Noon","location":"Tavern"\}\}/);
});

test('currentValuesOf handles text groups and skips empty groups', () => {
    assert.deepEqual(
        currentValuesOf([textGroup()], { world_status: { fields: { time: 'Noon', location: '', weather: null } } }),
        { world_status: { time: 'Noon', location: '' } },
    );
    assert.deepEqual(
        currentValuesOf([textGroup()], { world_status: { fields: { time: null, location: null, weather: null } } }),
        {},
    );
    assert.deepEqual(
        currentValuesOf([textGroup()], { world_status: { fields: { time: 5, location: {}, weather: null } } }),
        {},
    );
});

test('defaultSize gives text groups room for their field count', () => {
    assert.deepEqual(defaultSize({ type: 'text', fieldCount: 1 }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'text', fieldCount: 3 }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'text', fieldCount: 4 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'text', fieldCount: 6 }), { w: 360, h: 414 });
});

test('normalizeSettings keeps text field emoji and uploaded icon paths', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'World',
            items: [{
                key: 'world_status',
                label: 'World Status',
                prompt: 'Track the world.',
                type: 'text',
                fields: [
                    { label: 'Time', emoji: '🕐', iconPath: '/user/images/ignored.png' },
                    { label: 'Location', iconPath: '/user/images/loc.png' },
                    { label: 'Weather', emoji: '  ☀️  ' },
                ],
            }],
        }],
    });
    assert.deepEqual(settings.tabs[0].items[0].fields, [
        { key: 'time', label: 'Time', emoji: '🕐', iconPath: '' },
        { key: 'location', label: 'Location', emoji: '', iconPath: '/user/images/loc.png' },
        { key: 'weather', label: 'Weather', emoji: '☀️', iconPath: '' },
    ]);
});
