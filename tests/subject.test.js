import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSize } from '../src/layout.js';
import { buildHudPrompt } from '../src/prompt.js';
import { computeState } from '../src/state.js';
import { cleanSubjectName, subjectCardId, subjectNameKey } from '../src/subjects.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function user(mes) {
    return { mes, is_user: true };
}

function block(data) {
    return '```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function subjectTracker(subjectOverrides = {}) {
    return {
        id: 'tr_bond',
        key: 'bond_level',
        label: 'Bond Level',
        prompt: 'Track the bond of every character.',
        type: 'bar',
        enabled: true,
        bars: [
            { key: 'bond', label: 'Bond', min: 0, max: 20, color: '#4caf6e' },
            { key: 'spark', label: 'Spark', min: 0, max: 10, color: '#e88b3a' },
            { key: 'grudge', label: 'Grudge', min: 0, max: 10, color: '#e05252' },
        ],
        subject: { source: 'dynamic', names: [], keepReplies: 3, maxSubjects: null, ...subjectOverrides },
    };
}

test('subject names normalize case, spacing and diacritics', () => {
    assert.equal(subjectNameKey('  Max  '), 'max');
    assert.equal(subjectNameKey('MAX'), subjectNameKey('max'));
    assert.equal(subjectNameKey('Đạt'), subjectNameKey('đạt'));
    assert.equal(subjectNameKey('Hà Linh'), subjectNameKey('hà   linh'));
    assert.equal(subjectNameKey('Minh'), subjectNameKey('Minh'));
    assert.notEqual(subjectNameKey('Minh'), subjectNameKey('Lan'));
    assert.equal(cleanSubjectName('  A\n B  '), 'A B');
    assert.equal(subjectNameKey(''), '');
    assert.equal(subjectNameKey('   '), '');
    assert.equal(subjectNameKey('a::b'), 'a:b');
    assert.equal(subjectCardId('tr_1', 'max'), 'tr_1::max');
});

test('fixed subjects are always listed in order and ignore unknown names', () => {
    const tracker = subjectTracker({ source: 'fixed', names: ['Max', 'Laura', 'Sam'] });
    const chat = [
        assistant(block({
            bond_level: {
                Max: { bond: 5, spark: '3' },
                laura: { bond: 2, spark: 1, grudge: 9 },
                Ghost: { bond: 9, spark: 9, grudge: 9 },
            },
        })),
        user('Next'),
        assistant(block({
            bond_level: {
                max: { bond: 6, spark: 4, grudge: 1 },
                Laura: { bond: 3 },
            },
        })),
    ];

    const state = computeState(chat, [tracker]);
    const subjects = state.values.bond_level.subjects;
    assert.deepEqual(subjects.map(s => s.name), ['Max', 'Laura', 'Sam']);
    assert.deepEqual(subjects[0].values, { bond: 6, spark: 4, grudge: 1 });
    // Laura's missing bars fall back to the earlier reply.
    assert.deepEqual(subjects[1].values, { bond: 3, spark: 1, grudge: 9 });
    assert.deepEqual(subjects[2].values, { bond: null, spark: null, grudge: null });
    assert.equal(state.warnings.bond_level, undefined);
});

test('fixed subjects are listed with empty bars before any reply', () => {
    const tracker = subjectTracker({ source: 'fixed', names: ['Max', 'Laura'] });
    const state = computeState([], [tracker]);
    assert.equal(state.lastReplyStatus, 'no_reply');
    assert.deepEqual(state.values.bond_level.subjects.map(s => s.name), ['Max', 'Laura']);
    assert.deepEqual(state.values.bond_level.subjects[0].values, { bond: null, spark: null, grudge: null });
    assert.deepEqual(state.warnings, {});
});

test('dynamic subjects are discovered from replies, newest first', () => {
    const tracker = subjectTracker();
    const chat = [
        assistant(block({ bond_level: { Sam: { bond: 1, spark: 2, grudge: 3 } } })),
        assistant(block({ bond_level: { Max: { bond: 5, spark: 1, grudge: 0 } } })),
        user('Go'),
        assistant(block({
            bond_level: {
                Laura: { bond: 2, spark: 7, grudge: 1 },
                Max: { bond: 6, spark: 2, grudge: 0 },
            },
        })),
    ];

    const state = computeState(chat, [tracker]);
    const subjects = state.values.bond_level.subjects;
    assert.deepEqual(subjects.map(s => s.name), ['Laura', 'Max', 'Sam']);
    assert.deepEqual(subjects[0].values, { bond: 2, spark: 7, grudge: 1 });
    assert.deepEqual(subjects[1].values, { bond: 6, spark: 2, grudge: 0 });
    assert.deepEqual(subjects[2].values, { bond: 1, spark: 2, grudge: 3 });
});

test('dynamic subjects drop out after N replies without being mentioned', () => {
    const chat = [
        assistant(block({ bond_level: { Sam: { bond: 1, spark: 5, grudge: 0 }, Max: { bond: 2, spark: 0, grudge: 0 } } })),
        user('...'),
        assistant(block({ bond_level: { Max: { bond: 3, spark: 1, grudge: 0 } } })),
        user('...'),
        assistant(block({ bond_level: { Max: { bond: 4, spark: 2, grudge: 1 } } })),
    ];

    // Sam is 2 replies old: kept when keepReplies is 3, dropped when it is 2.
    const kept = computeState(chat, [subjectTracker({ keepReplies: 3 })]);
    assert.deepEqual(kept.values.bond_level.subjects.map(s => s.name), ['Max', 'Sam']);
    assert.deepEqual(kept.values.bond_level.subjects[1].values, { bond: 1, spark: 5, grudge: 0 });

    const dropped = computeState(chat, [subjectTracker({ keepReplies: 2 })]);
    assert.deepEqual(dropped.values.bond_level.subjects.map(s => s.name), ['Max']);

    // A subject that speaks again comes back with fresh values.
    const chatWithSam = [...chat, assistant(block({ bond_level: { Sam: { bond: 7, spark: 0, grudge: 0 } } }))];
    const back = computeState(chatWithSam, [subjectTracker({ keepReplies: 2 })]);
    assert.deepEqual(back.values.bond_level.subjects.map(s => s.name), ['Sam', 'Max']);
    assert.deepEqual(back.values.bond_level.subjects[0].values, { bond: 7, spark: 0, grudge: 0 });
});

test('dynamic subjects are kept forever when keepReplies is null', () => {
    const chat = [
        assistant(block({ bond_level: { Sam: { bond: 1, spark: 5, grudge: 0 } } })),
        assistant(block({ bond_level: { Max: { bond: 2, spark: 0, grudge: 0 } } })),
        assistant(block({ bond_level: { Max: { bond: 3, spark: 1, grudge: 0 } } })),
        assistant(block({ bond_level: { Max: { bond: 4, spark: 2, grudge: 1 } } })),
    ];
    const state = computeState(chat, [subjectTracker({ keepReplies: null })]);
    assert.deepEqual(state.values.bond_level.subjects.map(s => s.name), ['Max', 'Sam']);
    assert.deepEqual(state.values.bond_level.subjects[1].values, { bond: 1, spark: 5, grudge: 0 });
});

test('dynamic subjects can be capped to the most recently active ones', () => {
    const chat = [
        assistant(block({ bond_level: { Sam: { bond: 1, spark: 5, grudge: 0 } } })),
        assistant(block({ bond_level: { Laura: { bond: 2, spark: 1, grudge: 0 } } })),
        assistant(block({ bond_level: { Max: { bond: 4, spark: 2, grudge: 1 } } })),
    ];
    const capped = computeState(chat, [subjectTracker({ keepReplies: null, maxSubjects: 2 })]);
    assert.deepEqual(capped.values.bond_level.subjects.map(s => s.name), ['Max', 'Laura']);
    assert.deepEqual(capped.values.bond_level.subjects.map(s => s.values.bond), [4, 2]);

    const all = computeState(chat, [subjectTracker({ keepReplies: null, maxSubjects: null })]);
    assert.deepEqual(all.values.bond_level.subjects.map(s => s.name), ['Max', 'Laura', 'Sam']);

    // Both limits together: newest reply only, then capped.
    const both = computeState(chat, [subjectTracker({ keepReplies: 2, maxSubjects: 1 })]);
    assert.deepEqual(both.values.bond_level.subjects.map(s => s.name), ['Max']);
    assert.equal(both.values.bond_level.subjects[0].values.bond, 4);
});

test('subject tracker keeps previous values and warns when the newest reply misses it', () => {
    const tracker = subjectTracker({ source: 'fixed', names: ['Max', 'Laura'] });
    const chat = [
        assistant(block({ bond_level: { Max: { bond: 5, spark: 3, grudge: 0 }, Laura: { bond: 2, spark: 1, grudge: 0 } } })),
        assistant('Just story text.'),
    ];
    const state = computeState(chat, [tracker]);
    assert.equal(state.lastReplyStatus, 'none');
    assert.equal(state.warnings.bond_level, 'missing');
    assert.deepEqual(state.values.bond_level.subjects[0].values, { bond: 5, spark: 3, grudge: 0 });
    assert.deepEqual(state.values.bond_level.subjects[1].values, { bond: 2, spark: 1, grudge: 0 });
});

test('subject tracker warns on an invalid block and on a non-object value', () => {
    const tracker = subjectTracker();
    const invalid = computeState([assistant('```hud-menu\n{oops}\n```')], [tracker]);
    assert.equal(invalid.lastReplyStatus, 'invalid');
    assert.equal(invalid.warnings.bond_level, 'invalid');
    assert.deepEqual(invalid.values.bond_level.subjects, []);

    const chat = [
        assistant(block({ bond_level: { Max: { bond: 5, spark: 3, grudge: 0 } } })),
        assistant(block({ bond_level: 'oops' })),
    ];
    const badValue = computeState(chat, [subjectTracker({ keepReplies: 5 })]);
    assert.equal(badValue.lastReplyStatus, 'ok');
    assert.equal(badValue.warnings.bond_level, 'invalid');
    // Values still come from the earlier reply.
    assert.deepEqual(badValue.values.bond_level.subjects.map(s => s.name), ['Max']);
});

test('subject tracker ignores junk entries and invalid bar values', () => {
    const tracker = subjectTracker({ source: 'fixed', names: ['Max'] });
    const chat = [
        assistant(block({ bond_level: { Max: { bond: 5, spark: 3, grudge: 0 } } })),
        assistant(block({
            bond_level: {
                Max: { bond: 'oops', spark: 6, grudge: null },
                Empty: null,
                Blank: { bond: 1 },
                '   ': { bond: 2 },
            },
        })),
    ];
    const state = computeState(chat, [tracker]);
    const max = state.values.bond_level.subjects[0];
    assert.deepEqual(state.values.bond_level.subjects.map(s => s.name), ['Max']);
    // bond/grudge fall back to the earlier reply, spark uses the newest value.
    assert.deepEqual(max.values, { bond: 5, spark: 6, grudge: 0 });
});

test('text, single bar and subject trackers work together', () => {
    const trackers = [
        { key: 'mood', label: 'Mood', type: 'text', enabled: true },
        {
            key: 'hunger',
            label: 'Hunger',
            type: 'bar',
            enabled: true,
            bars: [{ key: 'value', label: 'Value', min: 0, max: 100, color: '#e05252' }],
            subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
        },
        subjectTracker(),
    ];
    const chat = [
        assistant(block({
            mood: 'calm',
            hunger: 40,
            bond_level: { Max: { bond: 5, spark: 3, grudge: 0 } },
        })),
    ];
    const state = computeState(chat, trackers);
    assert.equal(state.values.mood, 'calm');
    assert.deepEqual(state.values.hunger, { bars: { value: 40 } });
    assert.deepEqual(state.values.bond_level.subjects[0].values, { bond: 5, spark: 3, grudge: 0 });
    assert.equal(state.lastReplyStatus, 'ok');
});

test('buildHudPrompt describes fixed and dynamic subject trackers', () => {
    const fixed = buildHudPrompt([subjectTracker({ source: 'fixed', names: ['Max', 'Laura', 'Sam'] })]);
    assert.match(fixed, /"bond_level" \| Bond Level \(progress bar\): Track the bond of every character\./);
    assert.match(fixed, /```hud-menu\n\{"bond_level":\{"Max":\{"bond":0,"spark":0,"grudge":0\}\}\}\n```/);
    assert.match(fixed, /Bars of "bond_level": "bond" \(Bond, 0 to 20\), "spark" \(Spark, 0 to 10\), "grudge" \(Grudge, 0 to 10\)\./);
    assert.match(fixed, /Subjects of "bond_level": Max, Laura, Sam\. Use exactly these names as keys/);

    const dynamic = buildHudPrompt([subjectTracker({ keepReplies: 4, maxSubjects: 6 })]);
    assert.match(dynamic, /\{"bond_level":\{"Name":\{"bond":0,"spark":0,"grudge":0\}\}\}/);
    assert.match(dynamic, /Subjects of "bond_level": use one key per subject the story currently involves/);
    assert.match(dynamic, /Leave out subjects that have not appeared for the last 4 replies\./);
    assert.match(dynamic, /Report at most 6 subjects at a time/);

    const always = buildHudPrompt([subjectTracker({ keepReplies: null, maxSubjects: null })]);
    assert.match(always, /keep every subject that has appeared so far, even if it is not in the current scene\./);
    assert.doesNotMatch(always, /Report at most/);
});

test('defaultSize sizes text and bar cards', () => {
    assert.deepEqual(defaultSize({ type: 'text' }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-single', barCount: 1 }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-single', barCount: 5 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 3 }), { w: 175, h: 202 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 4 }), { w: 175, h: 308 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 6 }), { w: 175, h: 414 });
    assert.deepEqual(defaultSize({ type: 'bar-empty', kind: 'bar-empty', barCount: 1 }), { w: 360, h: 96 });
});
