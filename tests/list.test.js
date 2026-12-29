import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSize } from '../src/layout.js';
import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';
import { computeState, createEmptyState, normalizeListEntries } from '../src/state.js';
import { allIconPaths, normalizeSettings } from '../src/store.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return 'Story\n```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function listTracker(overrides = {}) {
    return {
        key: 'quests',
        label: 'Quests',
        prompt: 'Track active quests: title and details.',
        type: 'list',
        enabled: true,
        fields: [
            { key: 'title', label: 'Title', emoji: '', iconPath: '' },
            { key: 'detail', label: 'Detail', emoji: '', iconPath: '' },
        ],
        ...overrides,
    };
}

test('normalizeSettings fills default Title and Detail fields for a List tracker', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Journal',
            items: [
                {
                    id: 'tr_quests',
                    key: 'quests',
                    label: 'Quests',
                    prompt: 'Track quests.',
                    type: 'list',
                    // Legacy / bogus data for other types is dropped.
                    bars: [{ label: 'HP', min: 0, max: 100 }],
                    children: [{ label: 'Name', type: 'text' }],
                },
            ],
        }],
    });

    const tracker = settings.tabs[0].items[0];
    assert.equal(tracker.type, 'list');
    assert.deepEqual(tracker.fields, [
        { key: 'title', label: 'Title', emoji: '', iconPath: '' },
        { key: 'detail', label: 'Detail', emoji: '', iconPath: '' },
    ]);
    assert.deepEqual(tracker.bars, []);
    assert.deepEqual(tracker.children, []);
    assert.equal(tracker.deltaDepth, 2);
});

test('normalizeSettings keeps custom List fields, icons and strips showDelta', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Journal',
            items: [{
                key: 'quests',
                label: 'Quests',
                prompt: 'Track quests.',
                type: 'list',
                fields: [
                    { label: 'Quest name', emoji: '🗺️', showDelta: true },
                    { key: 'reward', label: 'Reward', iconPath: '/user/images/reward.png' },
                    { label: 'Reward' },
                ],
            }],
        }],
    });

    const tracker = settings.tabs[0].items[0];
    assert.deepEqual(tracker.fields, [
        { key: 'quest_name', label: 'Quest name', emoji: '🗺️', iconPath: '' },
        { key: 'reward', label: 'Reward', emoji: '', iconPath: '/user/images/reward.png' },
        { key: 'reward_2', label: 'Reward', emoji: '', iconPath: '' },
    ]);
    assert.equal('showDelta' in tracker.fields[0], false);
    assert.deepEqual(allIconPaths(settings), ['/user/images/reward.png']);
});

test('computeState reads a List tracker from an array of entry objects', () => {
    const tracker = listTracker();
    assert.deepEqual(createEmptyState([tracker]).values.quests, { entries: [] });
    assert.deepEqual(computeState([], [tracker]).values.quests, { entries: [] });

    const state = computeState([
        assistant(block({ quests: [{ title: 'Old quest', detail: 'Ignored' }] })),
        assistant(block({
            quests: [
                { title: 'Find the key', detail: 'The blacksmith lost it.' },
                { title: 'Talk to the elder', detail: 'Ask about\nthe ruins.' },
            ],
        })),
    ], [tracker]);

    assert.deepEqual(state.values.quests, {
        entries: [
            { title: 'Find the key', detail: 'The blacksmith lost it.' },
            { title: 'Talk to the elder', detail: 'Ask about\nthe ruins.' },
        ],
    });
    assert.equal(state.warnings.quests, undefined);
});

test('computeState keeps the previous List on missing or invalid replies and warns', () => {
    const tracker = listTracker();
    const first = assistant(block({ quests: [{ title: 'Find the key', detail: 'Lost.' }] }));

    const missing = computeState([first, assistant('No block here.')], [tracker]);
    assert.deepEqual(missing.values.quests.entries, [{ title: 'Find the key', detail: 'Lost.' }]);
    assert.equal(missing.warnings.quests, 'missing');

    const missingKey = computeState([first, assistant(block({ mood: 'calm' }))], [tracker]);
    assert.deepEqual(missingKey.values.quests.entries, [{ title: 'Find the key', detail: 'Lost.' }]);
    assert.equal(missingKey.warnings.quests, 'missing');

    const invalid = computeState([first, assistant(block({ quests: 42 }))], [tracker]);
    assert.deepEqual(invalid.values.quests.entries, [{ title: 'Find the key', detail: 'Lost.' }]);
    assert.equal(invalid.warnings.quests, 'invalid');

    const invalidJson = computeState([first, assistant('```hud-menu\n{oops\n```')], [tracker]);
    assert.deepEqual(invalidJson.values.quests.entries, [{ title: 'Find the key', detail: 'Lost.' }]);
    assert.equal(invalidJson.warnings.quests, 'invalid');
});

test('computeState accepts an empty list as a valid result', () => {
    const tracker = listTracker();
    const state = computeState([
        assistant(block({ quests: [{ title: 'Done', detail: 'Finished.' }] })),
        assistant(block({ quests: [] })),
    ], [tracker]);
    assert.deepEqual(state.values.quests, { entries: [] });
    assert.equal(state.warnings.quests, undefined);
});

test('computeState skips junk array items but keeps valid entries', () => {
    const tracker = listTracker();
    const state = computeState([
        assistant(block({
            quests: [
                null,
                {},
                [],
                { title: 'Valid quest', detail: 'Still here.' },
                { title: '   ', detail: '' },
            ],
        })),
    ], [tracker]);
    assert.deepEqual(state.values.quests.entries, [{ title: 'Valid quest', detail: 'Still here.' }]);
    assert.equal(state.warnings.quests, undefined);
});

test('normalizeListEntries accepts alias keys and unknown keys in order', () => {
    const tracker = listTracker();
    assert.deepEqual(
        normalizeListEntries(tracker, [
            { name: 'Alias quest', description: 'Described.' },
            { heading: 'Heading quest', content: 'Content.' },
            { q: 'Invented quest', notes: 'Invented details.' },
        ]).entries,
        [
            { title: 'Alias quest', detail: 'Described.' },
            { title: 'Heading quest', detail: 'Content.' },
            { title: 'Invented quest', detail: 'Invented details.' },
        ],
    );

    const custom = listTracker({
        fields: [
            { key: 'quest', label: 'Quest', emoji: '', iconPath: '' },
            { key: 'reward', label: 'Reward', emoji: '', iconPath: '' },
            { key: 'where', label: 'Where', emoji: '', iconPath: '' },
        ],
    });
    assert.deepEqual(
        normalizeListEntries(custom, [{ a: 'Retrieve the sword', b: '50 gold', c: 'Cave' }]).entries,
        [{ quest: 'Retrieve the sword', reward: '50 gold', where: 'Cave' }],
    );
    assert.deepEqual(
        normalizeListEntries(custom, [{ quest: 'A', reward: 'Gold' }]).entries,
        [{ quest: 'A', reward: 'Gold', where: '' }],
    );
});

test('normalizeListEntries accepts objects keyed by entry title', () => {
    const tracker = listTracker();
    assert.deepEqual(
        normalizeListEntries(tracker, {
            'Quest A': 'Details A',
            'Quest B': 'Details B',
        }).entries,
        [
            { title: 'Quest A', detail: 'Details A' },
            { title: 'Quest B', detail: 'Details B' },
        ],
    );
    assert.deepEqual(
        normalizeListEntries(tracker, {
            'Quest A': { description: 'Nested details.' },
            'Quest B': { foo: 'Unknown key details.' },
            'Quest C': { title: 'Quest C', detail: 'Both keys.' },
        }).entries,
        [
            { title: 'Quest A', detail: 'Nested details.' },
            { title: 'Quest B', detail: 'Unknown key details.' },
            { title: 'Quest C', detail: 'Both keys.' },
        ],
    );
});

test('normalizeListEntries accepts a single entry object, strings and empty values', () => {
    const tracker = listTracker();
    assert.deepEqual(
        normalizeListEntries(tracker, { title: 'Only quest', detail: 'Only details.' }).entries,
        [{ title: 'Only quest', detail: 'Only details.' }],
    );
    assert.deepEqual(
        normalizeListEntries(tracker, { name: 'Alias only', description: 'Alias details.' }).entries,
        [{ title: 'Alias only', detail: 'Alias details.' }],
    );
    assert.deepEqual(
        normalizeListEntries(tracker, ['First', 'Second']).entries,
        [
            { title: 'First', detail: '' },
            { title: 'Second', detail: '' },
        ],
    );
    assert.deepEqual(normalizeListEntries(tracker, 'Single string quest').entries, [
        { title: 'Single string quest', detail: '' },
    ]);
    assert.deepEqual(normalizeListEntries(tracker, []), { ok: true, entries: [] });
    assert.deepEqual(normalizeListEntries(tracker, {}), { ok: true, entries: [] });
    assert.deepEqual(normalizeListEntries(tracker, ''), { ok: true, entries: [] });
    assert.equal(normalizeListEntries(tracker, 42).ok, false);
    assert.equal(normalizeListEntries(tracker, [null, {}, []]).ok, false);
});

test('normalizeListEntries keeps non-string field values as text and caps entry count', () => {
    const tracker = listTracker();
    assert.deepEqual(
        normalizeListEntries(tracker, [{ title: 'Level', detail: 12 }]).entries,
        [{ title: 'Level', detail: '12' }],
    );

    const many = Array.from({ length: 80 }, (_, index) => ({ title: `Quest ${index}`, detail: 'x' }));
    const result = normalizeListEntries(tracker, many);
    assert.equal(result.ok, true);
    assert.equal(result.entries.length, 50);
    assert.equal(result.entries[49].title, 'Quest 49');
});

test('computeState uses custom List field keys and ignores list deltas', () => {
    const tracker = listTracker({
        fields: [
            { key: 'quest', label: 'Quest', emoji: '', iconPath: '', showDelta: true },
            { key: 'reward', label: 'Reward', emoji: '', iconPath: '' },
        ],
    });
    const chat = [
        assistant(block({ quests: [{ quest: 'Old', reward: '1' }] })),
        assistant(block({ quests: [{ quest: 'New', reward: '5' }] })),
    ];
    const state = computeState(chat, [tracker]);
    assert.deepEqual(state.values.quests.entries, [{ quest: 'New', reward: '5' }]);
    assert.deepEqual(state.deltas, {});
});

test('buildHudPrompt describes List trackers and echoes their current entries', () => {
    const tracker = listTracker();
    const prompt = buildHudPrompt([tracker]);
    assert.match(prompt, /```hud-menu\n\{"quests":\[\{"title":"","detail":""\}\]\}\n```/);
    assert.match(prompt, /"quests" \| Quests \(list, 2 fields\): Track active quests: title and details\./);
    assert.match(prompt, /Entries of "quests": a JSON array with one object per entry, using these field keys: "title" \(Title, shown as the entry title\), "detail" \(Detail\)\./);
    assert.match(prompt, /Output \[\] when there are no entries\./);
    assert.match(prompt, /List keys: a JSON array of objects using the field keys listed below/);
    assert.match(prompt, /Repeat every entry that is still relevant/);

    const withValues = buildHudPrompt([tracker], {
        quests: {
            entries: [
                { title: 'Find the key', detail: 'Lost in the market.' },
                { title: 'Talk to the elder', detail: '' },
            ],
        },
    });
    assert.match(withValues, /Current values \(latest recorded state, carried from previous replies\):\n\{"quests":\[\{"title":"Find the key","detail":"Lost in the market\."\},\{"title":"Talk to the elder"\}\]\}/);
});

test('currentValuesOf handles List entries and skips empty lists', () => {
    const tracker = listTracker();
    assert.deepEqual(
        currentValuesOf([tracker], {
            quests: { entries: [{ title: 'A', detail: 'B' }, { title: 'C', detail: '' }, null] },
        }),
        { quests: [{ title: 'A', detail: 'B' }, { title: 'C' }] },
    );
    assert.deepEqual(currentValuesOf([tracker], { quests: { entries: [] } }), {});
    assert.deepEqual(currentValuesOf([tracker], {}), {});
});

test('defaultSize gives a List card room for collapsed entries', () => {
    assert.deepEqual(defaultSize({ type: 'list', fieldCount: 2 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'list', fieldCount: 1 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'list', fieldCount: 6 }), { w: 360, h: 520 });
});
