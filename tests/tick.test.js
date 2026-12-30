import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeSettings, normalizeTickEvery } from '../src/store.js';
import { computeState, computeTickDue } from '../src/state.js';
import { buildHudPrompt } from '../src/prompt.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return '```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function moodTracker(overrides = {}) {
    return {
        key: 'mood',
        label: 'Mood',
        prompt: 'Track mood.',
        type: 'text',
        enabled: true,
        ...overrides,
    };
}

function valueTracker(overrides = {}) {
    return {
        key: 'gold',
        label: 'Gold',
        prompt: 'Track gold.',
        type: 'value',
        enabled: true,
        ...overrides,
    };
}

test('normalizeTickEvery accepts whole numbers and clamps them to 1..50', () => {
    assert.equal(normalizeTickEvery(undefined), null);
    assert.equal(normalizeTickEvery(null), null);
    assert.equal(normalizeTickEvery(''), null);
    assert.equal(normalizeTickEvery('abc'), null);
    assert.equal(normalizeTickEvery(3), 3);
    assert.equal(normalizeTickEvery('4'), 4);
    assert.equal(normalizeTickEvery(2.6), 3);
    assert.equal(normalizeTickEvery(0), 1);
    assert.equal(normalizeTickEvery(999), 50);
});

test('normalizeSettings keeps tickEvery on trackers and Group items, never on Image', () => {
    const settings = normalizeSettings({
        profiles: [{
            id: 'p1',
            name: 'Main',
            tabs: [{
                id: 't1',
                name: 'Status',
                items: [
                    { key: 'a', label: 'A', type: 'text', prompt: 'p', tickEvery: 3 },
                    { key: 'b', label: 'B', type: 'image', tickEvery: 4 },
                    {
                        key: 'c',
                        label: 'C',
                        type: 'group',
                        prompt: 'p',
                        tickEvery: 2,
                        children: [
                            { key: 'd', label: 'D', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 5 },
                            { key: 'e', label: 'E', type: 'image', tickEvery: 6 },
                        ],
                    },
                    { key: 'f', label: 'F', type: 'text', prompt: 'p', tickEvery: 999 },
                    { key: 'g', label: 'G', type: 'text', prompt: 'p', tickEvery: 0 },
                ],
            }],
        }],
    });
    const items = settings.profiles[0].tabs[0].items;
    assert.equal(items[0].tickEvery, 3);
    assert.equal('tickEvery' in items[1], false);
    assert.equal(items[2].tickEvery, 2);
    assert.equal(items[2].children[0].tickEvery, 5);
    assert.equal('tickEvery' in items[2].children[1], false);
    assert.equal(items[3].tickEvery, 50);
    assert.equal(items[4].tickEvery, 1);
});

test('computeTickDue updates on the first reply and then every N replies', () => {
    const tracker = moodTracker({ tickEvery: 3 });
    assert.equal(computeTickDue([], [tracker]).mood.due, true);
    assert.equal(computeTickDue([assistant('story')], [tracker]).mood.due, true);

    const chat = [assistant(block({ mood: 'calm' }))];
    assert.equal(computeTickDue(chat, [tracker]).mood.due, false);
    chat.push(assistant('skipped reply'));
    assert.equal(computeTickDue(chat, [tracker]).mood.due, false);
    chat.push(assistant('skipped reply'));
    assert.equal(computeTickDue(chat, [tracker]).mood.due, true);
    chat.push(assistant(block({ mood: 'happy' })));
    assert.equal(computeTickDue(chat, [tracker]).mood.due, false);
});

test('computeTickDue treats tickEvery 1 as every reply and invalid/missing replies as no update', () => {
    const everyReply = valueTracker({ tickEvery: 1 });
    const chat = [assistant(block({ gold: 5 }))];
    assert.equal(computeTickDue(chat, [everyReply]).gold.due, true);

    const tracker = moodTracker({ tickEvery: 2 });
    const history = [
        assistant(block({ mood: 'calm' })),
        assistant(block({ mood: { bad: true } })),
    ];
    // The invalid value did not reset the schedule: two replies after the last valid one.
    assert.equal(computeTickDue(history, [tracker]).mood.due, true);

    const invalidNoUpdate = [
        assistant(block({ mood: 'calm' })),
        assistant(block({ mood: ['not', 'valid', 'text'] })),
    ];
    assert.equal(computeTickDue(invalidNoUpdate, [tracker]).mood.due, true);
});

test('computeTickDue follows Group item ticks, with the group tick as the item default', () => {
    const group = {
        key: 'hero',
        label: 'Hero',
        prompt: 'Track hero.',
        type: 'group',
        enabled: true,
        tickEvery: 3,
        children: [
            { key: 'hp', label: 'HP', type: 'value' },
            { key: 'mood', label: 'Mood', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 1 },
            { key: 'note', label: 'Note', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 2 },
            { key: 'pic', label: 'Pic', type: 'image' },
        ],
    };
    const chat = [assistant(block({ hero: { hp: 10, mood: 'calm', note: 'ok' } }))];
    const due = computeTickDue(chat, [group]).hero;
    assert.equal(due.due, true);
    assert.deepEqual(due.children, { hp: false, mood: true, note: false });

    // After another reply where only the every-reply item is written, hp/note still wait.
    chat.push(assistant(block({ hero: { mood: 'happy' } })));
    const due2 = computeTickDue(chat, [group]).hero;
    assert.deepEqual(due2.children, { hp: false, mood: true, note: true });
    assert.equal(due2.due, true);

    // Once every item is waiting (only image is ignored), the whole group is not due.
    const waiting = {
        ...group,
        children: [
            { key: 'hp', label: 'HP', type: 'value', tickEvery: 3 },
            { key: 'note', label: 'Note', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 3 },
            { key: 'pic', label: 'Pic', type: 'image' },
        ],
    };
    const chat2 = [assistant(block({ hero: { hp: 10, note: 'ok' } }))];
    assert.deepEqual(computeTickDue(chat2, [waiting]).hero, {
        due: false,
        children: { hp: false, note: false },
    });
});

test('computeState carries a tick tracker value with no warning on skipped replies, warns when due', () => {
    const tracker = moodTracker({ tickEvery: 3 });
    const chat = [
        assistant(block({ mood: 'calm' })),
        assistant('story without a block'),
    ];
    let state = computeState(chat, [tracker]);
    assert.equal(state.values.mood, 'calm');
    assert.equal(state.warnings.mood, undefined);

    chat.push(assistant('story without a block'));
    state = computeState(chat, [tracker]);
    assert.equal(state.values.mood, 'calm');
    assert.equal(state.warnings.mood, undefined);

    // Third reply after the update is a scheduled update turn: a missing key warns again.
    chat.push(assistant('story without a block'));
    state = computeState(chat, [tracker]);
    assert.equal(state.values.mood, 'calm');
    assert.equal(state.warnings.mood, 'missing');

    // A due reply with the value clears the warning and carries the new value.
    chat.push(assistant(block({ mood: 'happy' })));
    state = computeState(chat, [tracker]);
    assert.equal(state.values.mood, 'happy');
    assert.equal(state.warnings.mood, undefined);
});

test('computeState still warns every reply for trackers without Tick update', () => {
    const chat = [
        assistant(block({ mood: 'calm', gold: 5 })),
        assistant('story without a block'),
    ];
    const state = computeState(chat, [moodTracker({ tickEvery: 3 }), valueTracker()]);
    assert.equal(state.warnings.mood, undefined);
    assert.equal(state.warnings.gold, 'missing');
    assert.equal(state.values.gold, 5);
});

test('computeState handles Group items on different Tick update schedules', () => {
    const group = {
        key: 'hero',
        label: 'Hero',
        prompt: 'Track hero.',
        type: 'group',
        enabled: true,
        tickEvery: 3,
        children: [
            { key: 'hp', label: 'HP', type: 'value' },
            { key: 'mood', label: 'Mood', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 1 },
        ],
    };
    const chat = [
        assistant(block({ hero: { hp: 10, mood: 'calm' } })),
        assistant(block({ hero: { mood: 'happy' } })),
    ];
    let state = computeState(chat, [group]);
    assert.deepEqual(state.values.hero.children.hp, 10);
    assert.equal(state.values.hero.children.mood, 'happy');
    assert.equal(state.warnings.hero, undefined);

    // The every-reply item is missing: it is due, so the group warns.
    chat.push(assistant(block({ hero: {} })));
    state = computeState(chat, [group]);
    assert.equal(state.warnings.hero, 'missing');

    // When every tracked item is skipped, an absent group key produces no warning.
    const allTicked = {
        ...group,
        tickEvery: 3,
        children: [
            { key: 'hp', label: 'HP', type: 'value', tickEvery: 3 },
            { key: 'mood', label: 'Mood', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 3 },
        ],
    };
    const skipped = [
        assistant(block({ hero: { hp: 10, mood: 'calm' } })),
        assistant('story without a block'),
    ];
    state = computeState(skipped, [allTicked]);
    assert.deepEqual(state.values.hero.children.hp, 10);
    assert.equal(state.values.hero.children.mood, 'calm');
    assert.equal(state.warnings.hero, undefined);
});

test('buildHudPrompt requests only due trackers and keeps the Tick update rule', () => {
    const trackers = [
        moodTracker({ tickEvery: 3 }),
        valueTracker(),
    ];
    const prompt = buildHudPrompt(
        trackers,
        { mood: 'calm', gold: 5 },
        { mood: { due: false }, gold: { due: true } },
    );
    assert.match(prompt, /```hud-menu\n\{"gold":0\}\n```/);
    // Every current value is always echoed as context, including trackers that are not due.
    assert.match(prompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"mood":"calm","gold":5\}\n/);
    assert.match(prompt, /"gold" \| Gold \(value\): Track gold\./);
    assert.doesNotMatch(prompt, /- "mood" \| Mood/);
    assert.match(prompt, /Only the trackers and group items listed under Trackers below are due in this reply \(Tick update\)/);
});

test('buildHudPrompt includes only due Group items and omits skipped ones', () => {
    const group = {
        key: 'hero',
        label: 'Hero',
        prompt: 'Track hero.',
        type: 'group',
        enabled: true,
        children: [
            { key: 'hp', label: 'HP', type: 'value', tickEvery: 1 },
            { key: 'mood', label: 'Mood', type: 'text', fields: [{ key: 'value', label: 'Value' }], tickEvery: 3 },
        ],
    };
    const prompt = buildHudPrompt(
        [group],
        { hero: { children: { hp: 7, mood: 'calm' } } },
        { hero: { due: true, children: { hp: true, mood: false } } },
    );
    assert.match(prompt, /```hud-menu\n\{"hero":\{"hp":0\}\}\n```/);
    assert.match(prompt, /"hero" \| Hero \(group, 1 item\): Track hero\./);
    assert.match(prompt, /- "hp" \(HP, value\):/);
    assert.match(prompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"hero":\{"hp":7,"mood":"calm"\}\}/);
    assert.doesNotMatch(prompt, /- "mood" \(Mood, text\):/);
    assert.doesNotMatch(prompt, /Mood/);
});

test('buildHudPrompt asks for no block when every tracker is between ticks', () => {
    const prompt = buildHudPrompt(
        [moodTracker({ tickEvery: 3 })],
        { mood: 'calm' },
        { mood: { due: false } },
    );
    assert.match(prompt, /No tracker updates are due in this reply \(Tick update\)/);
    assert.doesNotMatch(prompt, /```hud-menu/);
    assert.match(prompt, /Current values \(latest recorded state, for context only\):\n\{"mood":"calm"\}/);
    assert.doesNotMatch(prompt, /Trackers:/);
});

test('Tick update travels with profile export and import', async () => {
    const { buildProfileExport, parseProfileImport } = await import('../src/profile-io.js');
    const profile = {
        name: 'RPG',
        tabs: [{
            id: 't1',
            name: 'Status',
            items: [
                { key: 'mood', label: 'Mood', type: 'text', prompt: 'p', tickEvery: 3 },
                {
                    key: 'hero',
                    label: 'Hero',
                    type: 'group',
                    prompt: 'p',
                    tickEvery: 5,
                    children: [{ key: 'hp', label: 'HP', type: 'value', tickEvery: 2 }],
                },
            ],
        }],
    };
    const parsed = parseProfileImport(JSON.stringify(buildProfileExport(profile, {})));
    assert.equal(parsed.ok, true);
    const exported = parsed.profile.tabs[0].items;
    assert.equal(exported[0].tickEvery, 3);
    assert.equal(exported[1].tickEvery, 5);
    assert.equal(exported[1].children[0].tickEvery, 2);

    const normalized = normalizeSettings({
        profiles: [{ id: 'p', name: 'RPG', tabs: parsed.profile.tabs }],
        activeProfileId: 'p',
    });
    const items = normalized.profiles[0].tabs[0].items;
    assert.equal(items[0].tickEvery, 3);
    assert.equal(items[1].tickEvery, 5);
    assert.equal(items[1].children[0].tickEvery, 2);
});
