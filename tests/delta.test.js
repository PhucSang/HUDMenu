import test from 'node:test';
import assert from 'node:assert/strict';

import { computeState, createEmptyState } from '../src/state.js';
import { normalizeDeltaDepth, normalizeTracker } from '../src/store.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return assistant('Story\n```hud-menu\n' + JSON.stringify(data) + '\n```');
}

function singleBar(overrides = {}) {
    return {
        key: 'hp',
        label: 'HP',
        type: 'bar',
        enabled: true,
        bars: [{ key: 'value', label: 'HP', min: 0, max: 100, showDelta: true }],
        subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
        deltaDepth: 2,
        ...overrides,
    };
}

function singleText(overrides = {}) {
    return {
        key: 'mood',
        label: 'Mood',
        type: 'text',
        enabled: true,
        fields: [{ key: 'value', label: 'Value', emoji: '', iconPath: '', showDelta: true }],
        deltaDepth: 2,
        ...overrides,
    };
}

test('normalizeDeltaDepth defaults and clamps the scan depth', () => {
    assert.equal(normalizeDeltaDepth(undefined), 2);
    assert.equal(normalizeDeltaDepth(''), 2);
    assert.equal(normalizeDeltaDepth(1), 2);
    assert.equal(normalizeDeltaDepth(0), 2);
    assert.equal(normalizeDeltaDepth(3.4), 3);
    assert.equal(normalizeDeltaDepth(99), 50);
});

test('normalizeTracker keeps showDelta flags and defaults deltaDepth', () => {
    const tracker = normalizeTracker({
        key: 'stats',
        label: 'Stats',
        type: 'bar',
        deltaDepth: 7,
        bars: [
            { label: 'HP', min: 0, max: 100, showDelta: true },
            { label: 'MP', min: 0, max: 100, showDelta: false },
        ],
    }, new Set(), new Set());
    assert.equal(tracker.deltaDepth, 7);
    assert.equal(tracker.bars[0].showDelta, true);
    assert.equal('showDelta' in tracker.bars[1], false);

    const plain = normalizeTracker({ key: 'mood', label: 'Mood', type: 'text' }, new Set(), new Set());
    assert.equal(plain.deltaDepth, 2);
    assert.equal('showDelta' in plain.fields[0], false);
});

test('normalizeTracker keeps showDelta on text fields and group children', () => {
    const tracker = normalizeTracker({
        key: 'world',
        label: 'World',
        type: 'text',
        fields: [{ label: 'Gold', showDelta: true }, { label: 'Time' }],
    }, new Set(), new Set());
    assert.equal(tracker.fields[0].showDelta, true);
    assert.equal('showDelta' in tracker.fields[1], false);

    const group = normalizeTracker({
        key: 'hero',
        label: 'Hero',
        type: 'group',
        children: [
            { label: 'Mood', type: 'text', fields: [{ label: 'Mood', showDelta: true }] },
            { label: 'HP', type: 'bar', bars: [{ label: 'HP', min: 0, max: 100, showDelta: true }] },
        ],
    }, new Set(), new Set());
    assert.equal(group.children[0].fields[0].showDelta, true);
    assert.equal(group.children[1].bars[0].showDelta, true);
});

test('computeState reports the change for a single bar at depth 2', () => {
    const chat = [
        block({ hp: 70 }),
        assistant('Some story reply without a block.'),
        block({ hp: 85 }),
    ];
    const state = computeState(chat, [singleBar()]);
    assert.deepEqual(state.values.hp, { bars: { value: 85 } });
    assert.deepEqual(state.deltas.hp, { bars: { value: 15 } });
});

test('computeState reports negative and zero changes for numeric text', () => {
    const down = computeState([block({ mood: '10' }), block({ mood: '7' })], [singleText()]);
    assert.equal(down.values.mood, '7');
    assert.deepEqual(down.deltas.mood, { value: -3 });

    const flat = computeState([block({ mood: '7' }), block({ mood: '7' })], [singleText()]);
    assert.deepEqual(flat.deltas.mood, { value: 0 });

    const text = computeState([block({ mood: 'calm' }), block({ mood: 'happy' })], [singleText()]);
    assert.deepEqual(text.deltas.mood, { value: null });
});

test('computeState keeps per-field deltas for a text group', () => {
    const tracker = {
        key: 'world',
        label: 'World',
        type: 'text',
        enabled: true,
        deltaDepth: 2,
        fields: [
            { key: 'gold', label: 'Gold', showDelta: true },
            { key: 'time', label: 'Time', showDelta: true },
            { key: 'weather', label: 'Weather' },
        ],
    };
    const state = computeState([
        block({ world: { gold: '100', time: '8', weather: 'Sunny' } }),
        block({ world: { gold: '85', time: '12', weather: 'Rain' } }),
    ], [tracker]);
    assert.deepEqual(state.deltas.world, {
        fields: { gold: -15, time: 4, weather: null },
    });
});

test('computeState uses deltaDepth to compare further back', () => {
    const chat = [
        block({ hp: 50 }),
        block({ hp: 70 }),
        block({ hp: 80 }),
    ];
    const depth2 = computeState(chat, [singleBar({ deltaDepth: 2 })]);
    assert.deepEqual(depth2.deltas.hp, { bars: { value: 10 } });

    const depth3 = computeState(chat, [singleBar({ deltaDepth: 3 })]);
    assert.deepEqual(depth3.deltas.hp, { bars: { value: 30 } });

    const depth4 = computeState(chat, [singleBar({ deltaDepth: 4 })]);
    assert.deepEqual(depth4.deltas.hp, { bars: { value: null } });
});

test('computeState skips delta work when no field or bar has Show change ticked', () => {
    const chat = [block({ hp: 50 }), block({ hp: 80 })];
    const state = computeState(chat, [singleBar({
        bars: [{ key: 'value', label: 'HP', min: 0, max: 100 }],
    })]);
    assert.deepEqual(state.values.hp, { bars: { value: 80 } });
    assert.deepEqual(state.deltas, {});
});

test('computeState reports zero change when the newest reply falls back to the previous value', () => {
    const state = computeState([block({ hp: 70 }), assistant('No block here.')], [singleBar()]);
    assert.deepEqual(state.values.hp, { bars: { value: 70 } });
    assert.deepEqual(state.deltas.hp, { bars: { value: 0 } });
});

test('computeState reports changes per subject for subject bar trackers', () => {
    const tracker = singleBar({
        key: 'party',
        label: 'Party',
        bars: [{ key: 'hp', label: 'HP', min: 0, max: 100, showDelta: true }],
        subject: { source: 'dynamic', names: [], keepReplies: null, maxSubjects: null },
    });
    const state = computeState([
        block({ party: { Max: { hp: 50 }, Laura: { hp: 80 } } }),
        block({ party: { Max: { hp: 65 }, Laura: { hp: 70 }, Sam: { hp: 20 } } }),
    ], [tracker]);
    assert.deepEqual(state.deltas.party, {
        subjects: {
            max: { hp: 15 },
            laura: { hp: -10 },
            sam: { hp: null },
        },
    });
});

test('computeState reports deltas for group text and bar items', () => {
    const tracker = {
        key: 'hero',
        label: 'Hero',
        type: 'group',
        enabled: true,
        deltaDepth: 2,
        children: [
            {
                key: 'mood',
                label: 'Mood',
                type: 'text',
                fields: [{ key: 'value', label: 'Mood', emoji: '', iconPath: '', showDelta: true }],
            },
            {
                key: 'hp',
                label: 'HP',
                type: 'bar',
                bars: [{ key: 'value', label: 'HP', min: 0, max: 100, color: '#e05252', showDelta: true }],
                subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
            },
            {
                key: 'name',
                label: 'Name',
                type: 'text',
                fields: [{ key: 'value', label: 'Name', emoji: '', iconPath: '' }],
            },
        ],
    };
    const state = computeState([
        block({ hero: { mood: '5', hp: 80, name: 'Max' } }),
        block({ hero: { mood: '8', hp: 72, name: 'Max' } }),
    ], [tracker]);
    assert.deepEqual(state.deltas.hero, {
        children: {
            mood: { value: 3 },
            hp: { bars: { value: -8 } },
            name: { value: null },
        },
    });
});

test('createEmptyState and empty chats include empty deltas', () => {
    const tracker = singleBar();
    assert.deepEqual(createEmptyState([tracker]).deltas, {});
    const state = computeState([], [tracker]);
    assert.deepEqual(state.deltas, {});
});
