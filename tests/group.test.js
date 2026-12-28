import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSize } from '../src/layout.js';
import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';
import { computeState } from '../src/state.js';
import { allIconPaths, normalizeSettings } from '../src/store.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return '```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function textChild(key, label, overrides = {}) {
    return {
        key,
        label,
        type: 'text',
        fields: [{ key: 'value', label: 'Value' }],
        ...overrides,
    };
}

function barChild(key, label, overrides = {}) {
    return {
        key,
        label,
        type: 'bar',
        bars: [{ key: 'value', label, min: 0, max: 100, color: '#e05252' }],
        subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
        ...overrides,
    };
}

function maxGroup(overrides = {}) {
    return {
        key: 'max_henderson',
        label: 'Max Henderson',
        prompt: 'Track Max Henderson: name, HP, MP and status. HP and MP change with fights and casting.',
        type: 'group',
        enabled: true,
        children: [
            textChild('name', 'Name'),
            barChild('hp', 'HP', { bars: [{ key: 'value', label: 'HP', min: 0, max: 100, color: '#e05252' }] }),
            barChild('mp', 'MP', { bars: [{ key: 'value', label: 'MP', min: 0, max: 50, color: '#4f8ff7' }] }),
            textChild('status', 'Status'),
        ],
        ...overrides,
    };
}

test('normalizeSettings normalizes Group items and keeps their keys unique', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Character',
            items: [{
                id: 'tr_char',
                key: 'max_henderson',
                label: 'Max Henderson',
                prompt: 'Track Max.',
                type: 'group',
                children: [
                    { label: 'Name', type: 'text', fields: [{ label: 'Value' }] },
                    { key: 'hp', label: 'HP', type: 'bar', bars: [{ label: 'HP', min: 0, max: 100 }] },
                    { label: 'HP', type: 'text' },
                    { label: 'No Type' },
                    null,
                    { label: 'Mood', type: 'text', fields: [{ label: 'Mood' }, { label: 'Energy', emoji: '⚡' }] },
                    { label: 'Stats', type: 'bar', bars: [{ label: 'Attack' }, { label: 'Defense' }], subject: { source: 'fixed', names: ['Max', 'Laura'] } },
                    { key: 'bad key', label: 'Other', type: 'text' },
                ],
            }],
        }],
    });

    const tracker = settings.tabs[0].items[0];
    assert.equal(tracker.type, 'group');
    assert.equal(tracker.key, 'max_henderson');
    assert.deepEqual(tracker.fields, []);
    assert.deepEqual(tracker.bars, []);
    assert.deepEqual(tracker.children.map(child => [child.key, child.type]), [
        ['name', 'text'],
        ['hp', 'bar'],
        ['hp_2', 'text'],
        ['mood', 'text'],
        ['stats', 'bar'],
        ['other', 'text'],
    ]);

    const [name, hp, hpText, mood, stats, other] = tracker.children;
    assert.deepEqual(name.fields, [{ key: 'value', label: 'Value', emoji: '', iconPath: '' }]);
    assert.deepEqual(hp.bars, [{ key: 'hp', label: 'HP', min: 0, max: 100, color: '#4caf6e' }]);
    assert.deepEqual(hp.subject, { source: 'single', names: [], keepReplies: null, maxSubjects: null });
    assert.equal(hpText.fields.length, 1);
    assert.deepEqual(mood.fields.map(field => field.key), ['mood', 'energy']);
    assert.equal(mood.fields[1].emoji, '⚡');
    assert.deepEqual(stats.bars.map(bar => bar.key), ['attack', 'defense']);
    assert.deepEqual(stats.subject, {
        source: 'fixed',
        names: ['Max', 'Laura'],
        keepReplies: null,
        maxSubjects: null,
    });
    assert.equal(other.key, 'other');

    // A Group can hold at most 20 items.
    const many = Array.from({ length: 30 }, (_, index) => ({ label: `Item ${index}`, type: 'text' }));
    const capped = normalizeSettings({
        tabs: [{ id: 't', name: 'T', items: [{ key: 'g', label: 'G', type: 'group', children: many }] }],
    });
    assert.equal(capped.tabs[0].items[0].children.length, 20);
});

test('computeState resolves Group items with per-item fallback and warnings', () => {
    const tracker = maxGroup();
    const empty = computeState([], [tracker]);
    assert.deepEqual(empty.values.max_henderson, {
        children: {
            name: null,
            hp: { bars: { value: null } },
            mp: { bars: { value: null } },
            status: null,
        },
    });
    assert.deepEqual(empty.warnings, {});

    const full = computeState([
        assistant(block({
            max_henderson: { name: 'Max Henderson', hp: 80, mp: 30, status: 'healthy' },
        })),
    ], [tracker]);
    assert.deepEqual(full.values.max_henderson.children, {
        name: 'Max Henderson',
        hp: { bars: { value: 80 } },
        mp: { bars: { value: 30 } },
        status: 'healthy',
    });
    assert.equal(full.warnings.max_henderson, undefined);

    // The newest reply updates name/HP and omits MP/Status: missing items keep older values.
    const partial = computeState([
        assistant(block({
            max_henderson: { name: 'Max Henderson', hp: 80, mp: 30, status: 'healthy' },
        })),
        assistant(block({ max_henderson: { name: 'Max', hp: 65 } })),
    ], [tracker]);
    assert.deepEqual(partial.values.max_henderson.children, {
        name: 'Max',
        hp: { bars: { value: 65 } },
        mp: { bars: { value: 30 } },
        status: 'healthy',
    });
    assert.equal(partial.warnings.max_henderson, 'missing');

    // An invalid item falls back while valid items update; invalid wins over missing.
    const invalid = computeState([
        assistant(block({
            max_henderson: { name: 'Max Henderson', hp: 80, mp: 30, status: 'healthy' },
        })),
        assistant(block({ max_henderson: { hp: 'oops', mp: 10 } })),
    ], [tracker]);
    assert.deepEqual(invalid.values.max_henderson.children, {
        name: 'Max Henderson',
        hp: { bars: { value: 80 } },
        mp: { bars: { value: 10 } },
        status: 'healthy',
    });
    assert.equal(invalid.warnings.max_henderson, 'invalid');

    // A non-object group value is invalid and falls back to the previous block.
    const wrongShape = computeState([
        assistant(block({ max_henderson: { name: 'Max', hp: 50, mp: 20, status: 'fine' } })),
        assistant(block({ max_henderson: 'broken' })),
    ], [tracker]);
    assert.equal(wrongShape.values.max_henderson.children.hp.bars.value, 50);
    assert.equal(wrongShape.warnings.max_henderson, 'invalid');

    // Missing group key in the newest reply keeps everything and warns.
    const missing = computeState([
        assistant(block({ max_henderson: { name: 'Max', hp: 50, mp: 20, status: 'fine' } })),
        assistant(block({ mood: 'calm' })),
    ], [tracker]);
    assert.equal(missing.values.max_henderson.children.status, 'fine');
    assert.equal(missing.warnings.max_henderson, 'missing');
});

test('Group items support multi-field text, multi-bar and subject bars nested inside the group', () => {
    const tracker = {
        key: 'party',
        label: 'Party',
        prompt: 'Track the party.',
        type: 'group',
        enabled: true,
        children: [
            {
                key: 'leader',
                label: 'Leader',
                type: 'text',
                fields: [
                    { key: 'name', label: 'Name' },
                    { key: 'title', label: 'Title' },
                ],
            },
            {
                key: 'stats',
                label: 'Stats',
                type: 'bar',
                bars: [
                    { key: 'attack', label: 'Attack', min: 0, max: 20, color: '#e05252' },
                    { key: 'defense', label: 'Defense', min: 0, max: 20, color: '#4f8ff7' },
                ],
                subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
            },
            {
                key: 'bonds',
                label: 'Bonds',
                type: 'bar',
                bars: [{ key: 'bond', label: 'Bond', min: 0, max: 10, color: '#4caf6e' }],
                subject: { source: 'fixed', names: ['Max', 'Laura'], keepReplies: null, maxSubjects: null },
            },
        ],
    };

    const empty = computeState([], [tracker]);
    assert.deepEqual(empty.values.party.children.leader, { fields: { name: null, title: null } });
    assert.deepEqual(empty.values.party.children.stats, { bars: { attack: null, defense: null } });
    assert.deepEqual(empty.values.party.children.bonds, {
        subjects: [
            { key: 'max', name: 'Max', values: { bond: null } },
            { key: 'laura', name: 'Laura', values: { bond: null } },
        ],
    });

    const chat = [
        assistant(block({
            party: {
                leader: { name: 'Max', title: 'Captain' },
                stats: { attack: 12, defense: 7 },
                bonds: { Max: { bond: 8 }, Laura: { bond: 4 } },
            },
        })),
        assistant(block({
            party: {
                leader: { name: 'Max' },
                stats: { attack: 14 },
                bonds: { Max: { bond: 9 } },
            },
        })),
    ];
    const state = computeState(chat, [tracker]);
    assert.deepEqual(state.values.party.children.leader, {
        fields: { name: 'Max', title: 'Captain' },
    });
    assert.deepEqual(state.values.party.children.stats, {
        bars: { attack: 14, defense: 7 },
    });
    assert.deepEqual(state.values.party.children.bonds, {
        subjects: [
            { key: 'max', name: 'Max', values: { bond: 9 } },
            { key: 'laura', name: 'Laura', values: { bond: 4 } },
        ],
    });
    assert.equal(state.warnings.party, 'missing');
});

test('buildHudPrompt describes Group schema, items and echoed values', () => {
    const tracker = maxGroup();
    const prompt = buildHudPrompt([tracker]);
    assert.match(prompt, /```hud-menu\n\{"max_henderson":\{"name":"","hp":0,"mp":0,"status":""\}\}\n```/);
    assert.match(prompt, /"max_henderson" \| Max Henderson \(group, 4 items\): Track Max Henderson/);
    assert.match(prompt, /Items of "max_henderson": output an object using these item keys:/);
    assert.match(prompt, /"name" \(Name, text\): output a string of any length\./);
    assert.match(prompt, /"hp" \(HP, progress bar\): range 0 to 100\. Output a plain JSON number\./);
    assert.match(prompt, /"mp" \(MP, progress bar\): range 0 to 50\. Output a plain JSON number\./);
    assert.match(prompt, /"status" \(Status, text\): output a string of any length\./);
    assert.match(prompt, /Group keys: an object using the item keys listed for that group/);

    const withValues = buildHudPrompt([tracker], {
        max_henderson: {
            children: {
                name: 'Max',
                hp: { bars: { value: 80 } },
                mp: { bars: { value: 30 } },
                status: 'healthy',
            },
        },
    });
    assert.match(
        withValues,
        /Current values \(latest recorded state, carried from previous replies\):\n\{"max_henderson":\{"name":"Max","hp":80,"mp":30,"status":"healthy"\}\}/,
    );
    assert.deepEqual(currentValuesOf([tracker], {
        max_henderson: {
            children: {
                name: 'Max',
                hp: { bars: { value: 0 } },
                mp: { bars: { value: null } },
                status: '',
            },
        },
    }), {
        max_henderson: { name: 'Max', hp: 0, status: '' },
    });
});

test('buildHudPrompt describes complex Group items and currentValuesOf handles them', () => {
    const tracker = {
        key: 'party',
        label: 'Party',
        prompt: 'Track the party.',
        type: 'group',
        enabled: true,
        children: [
            {
                key: 'leader',
                label: 'Leader',
                type: 'text',
                fields: [
                    { key: 'name', label: 'Name' },
                    { key: 'title', label: 'Title' },
                ],
            },
            {
                key: 'stats',
                label: 'Stats',
                type: 'bar',
                bars: [
                    { key: 'attack', label: 'Attack', min: 0, max: 20, color: '#e05252' },
                    { key: 'defense', label: 'Defense', min: 0, max: 20, color: '#4f8ff7' },
                ],
                subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
            },
            {
                key: 'bonds',
                label: 'Bonds',
                type: 'bar',
                bars: [{ key: 'bond', label: 'Bond', min: 0, max: 10, color: '#4caf6e' }],
                subject: { source: 'fixed', names: ['Max'], keepReplies: null, maxSubjects: null },
            },
        ],
    };

    const prompt = buildHudPrompt([tracker]);
    assert.match(
        prompt,
        /```hud-menu\n\{"party":\{"leader":\{"name":"","title":""\},"stats":\{"attack":0,"defense":0\},"bonds":\{"Max":\{"bond":0\}\}\}\}\n```/,
    );
    assert.match(prompt, /"leader" \(Leader, text group, 2 fields\): fields "name" \(Name\), "title" \(Title\)\./);
    assert.match(prompt, /"stats" \(Stats, progress bar\): bars "attack" \(Attack, 0 to 20\), "defense" \(Defense, 0 to 20\)\./);
    assert.match(prompt, /"bonds" \(Bonds, progress bar with subjects\):/);
    assert.match(prompt, /Subjects of "bonds": Max\. Use exactly these names as keys/);

    const values = {
        party: {
            children: {
                leader: { fields: { name: 'Max', title: null } },
                stats: { bars: { attack: 12, defense: 7 } },
                bonds: { subjects: [{ name: 'Max', values: { bond: 8 } }] },
            },
        },
    };
    assert.deepEqual(currentValuesOf([tracker], values), {
        party: {
            leader: { name: 'Max' },
            stats: { attack: 12, defense: 7 },
            bonds: { Max: { bond: 8 } },
        },
    });
    // Empty value is omitted.
    assert.deepEqual(currentValuesOf([tracker], { party: { children: {} } }), {});
});

test('Group subject items with dynamic subjects read nested replies', () => {
    const tracker = {
        key: 'squad',
        label: 'Squad',
        prompt: 'Track the squad bonds.',
        type: 'group',
        enabled: true,
        children: [{
            key: 'bonds',
            label: 'Bonds',
            type: 'bar',
            bars: [{ key: 'bond', label: 'Bond', min: 0, max: 20, color: '#4caf6e' }],
            subject: { source: 'dynamic', names: [], keepReplies: 2, maxSubjects: null },
        }],
    };

    const chat = [
        assistant(block({ squad: { bonds: { Sam: { bond: 1 }, Max: { bond: 5 } } } })),
        assistant(block({ squad: { bonds: { Max: { bond: 6 }, Laura: { bond: 2 } } } })),
    ];
    const state = computeState(chat, [tracker]);
    const subjects = state.values.squad.children.bonds.subjects;
    assert.deepEqual(subjects.map(subject => subject.name), ['Max', 'Laura', 'Sam']);
    assert.deepEqual(subjects.map(subject => subject.values.bond), [6, 2, 1]);
    assert.equal(state.warnings.squad, undefined);

    const prompt = buildHudPrompt([tracker]);
    assert.match(prompt, /```hud-menu\n\{"squad":\{"bonds":\{"Name":\{"bond":0\}\}\}\}\n```/);
    assert.match(prompt, /"bonds" \(Bonds, progress bar with subjects\):/);
    assert.match(prompt, /Leave out subjects that have not appeared for the last 2 replies\./);
});

test('defaultSize gives Group cards room based on their item count', () => {
    assert.deepEqual(defaultSize({ type: 'group', childCount: 1 }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'group', childCount: 4 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'group', childCount: 12 }), { w: 360, h: 626 });
});

test('allIconPaths includes icons used inside Group text items', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Character',
            items: [{
                key: 'max_henderson',
                label: 'Max Henderson',
                type: 'group',
                iconPath: '/user/files/group.png',
                children: [
                    {
                        label: 'Mood',
                        type: 'text',
                        fields: [
                            { label: 'Mood', iconPath: '/user/files/mood.png' },
                            { label: 'Energy', emoji: '⚡' },
                        ],
                    },
                    { label: 'HP', type: 'bar' },
                ],
            }],
        }],
    });
    const paths = allIconPaths(settings).sort();
    assert.deepEqual(paths, ['/user/files/group.png', '/user/files/mood.png']);
});
