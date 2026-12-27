import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSpan } from '../src/layout.js';
import { buildHudPrompt } from '../src/prompt.js';
import { computeState } from '../src/state.js';
import { normalizeSettings } from '../src/store.js';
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

function subjectTracker(overrides = {}) {
    return {
        id: 'tr_bond',
        key: 'bond_level',
        label: 'Bond Level',
        prompt: 'Track the bond of every character.',
        type: 'subject',
        enabled: true,
        subject: {
            source: 'dynamic',
            names: [],
            keepReplies: 3,
            main: { key: 'bond', label: 'Bond', min: 0, max: 20, color: '#4caf6e' },
            meters: [
                { key: 'spark', label: 'Spark', min: 0, max: 10, color: '#e88b3a' },
                { key: 'grudge', label: 'Grudge', min: 0, max: 10, color: '#e05252' },
            ],
            ...overrides,
        },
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
    const returned = computeState(chat, [
        subjectTracker({ keepReplies: 2 }),
        { key: 'other', type: 'text', enabled: true },
    ]);
    assert.equal(returned.values.other, null);

    const chatWithSam = [...chat, assistant(block({ bond_level: { Sam: { bond: 7, spark: 0, grudge: 0 } } }))];
    const back = computeState(chatWithSam, [subjectTracker({ keepReplies: 2 })]);
    assert.deepEqual(back.values.bond_level.subjects.map(s => s.name), ['Sam', 'Max']);
    assert.deepEqual(back.values.bond_level.subjects[0].values, { bond: 7, spark: 0, grudge: 0 });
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

test('subject trackers and plain trackers work together', () => {
    const trackers = [
        { key: 'hunger', label: 'Hunger', type: 'number', display: 'bar', min: 0, max: 100, enabled: true },
        subjectTracker(),
    ];
    const chat = [
        assistant(block({
            hunger: 40,
            bond_level: { Max: { bond: 5, spark: 3, grudge: 0 } },
        })),
    ];
    const state = computeState(chat, trackers);
    assert.equal(state.values.hunger, 40);
    assert.deepEqual(state.values.bond_level.subjects[0].values, { bond: 5, spark: 3, grudge: 0 });
    assert.equal(state.lastReplyStatus, 'ok');
});

test('normalizeSettings repairs subject tracker configuration', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Story',
            items: [{
                id: 'tr_bond',
                key: 'bond_level',
                label: 'Bond Level',
                prompt: 'Track bonds',
                type: 'subject',
                subject: {
                    source: 'fixed',
                    names: [' Max ', 'max', '', 'Laura', 'LAURA', 'Sam'],
                    keepReplies: 999,
                    main: { label: '', min: 5, max: 2 },
                    meters: [
                        { label: 'Spark', min: 0, max: 10, color: '#e88b3a' },
                        { label: 'spark', min: 0, max: 10 },
                        { label: '', min: 0, max: 5 },
                        { label: 'Grudge', min: 0, max: 10, color: 'nope' },
                        { label: 'Bad', min: 0, max: 5 },
                    ],
                },
            }],
            layout: {
                'tr_bond::max': { x: 0, y: 0, w: 3, h: 2 },
                'tr_bond::laura': { x: 3, y: 0, w: 3, h: 2 },
                'tr_other::max': { x: 0, y: 0, w: 3, h: 2 },
            },
        }],
    });

    const tracker = settings.tabs[0].items[0];
    assert.equal(tracker.type, 'subject');
    assert.equal(tracker.subject.source, 'fixed');
    assert.deepEqual(tracker.subject.names, ['Max', 'Laura', 'Sam']);
    assert.equal(tracker.subject.keepReplies, 50);
    assert.equal(tracker.subject.main.label, 'Value');
    assert.equal(tracker.subject.main.key, 'value');
    assert.equal(tracker.subject.main.min, 5);
    assert.equal(tracker.subject.main.max, 105);
    assert.equal(tracker.subject.main.color, '#4caf6e');
    assert.equal(tracker.subject.meters.length, 4);
    assert.deepEqual(tracker.subject.meters.map(m => m.label), ['Spark', 'spark', 'Grudge', 'Bad']);
    assert.equal(new Set(tracker.subject.meters.map(m => m.key)).size, 4);
    assert.equal(tracker.subject.meters[0].key, 'spark');
    assert.equal(tracker.subject.meters[1].key, 'spark_2');
    assert.equal(tracker.subject.meters[0].color, '#e88b3a');
    assert.equal(tracker.subject.meters[2].color, '#e05252');

    // Layout entries for subject cards survive; entries for unknown trackers are dropped.
    assert.deepEqual(settings.tabs[0].layout, {
        'tr_bond::max': { x: 0, y: 0, w: 3, h: 2 },
        'tr_bond::laura': { x: 3, y: 0, w: 3, h: 2 },
    });
    // A fixed source without names falls back to dynamic.
    const noNames = normalizeSettings({
        tabs: [{ id: 't', name: 'T', items: [{ key: 'b', label: 'B', type: 'subject', subject: { source: 'fixed', names: [] } }] }],
    });
    assert.equal(noNames.tabs[0].items[0].subject.source, 'dynamic');
    assert.equal(noNames.tabs[0].items[0].subject.keepReplies, 3);
});

test('buildHudPrompt describes subject trackers', () => {
    const fixed = buildHudPrompt([subjectTracker({ source: 'fixed', names: ['Max', 'Laura', 'Sam'] })]);
    assert.match(fixed, /"bond_level" \| Bond Level \(subject progress\): Track the bond of every character\./);
    assert.match(fixed, /```hud-menu\n\{"bond_level":\{"Max":\{"bond":0,"spark":0,"grudge":0\}\}\}\n```/);
    assert.match(fixed, /"subject" keys: an object whose keys are subject names/);
    assert.match(fixed, /Bars of "bond_level": "bond" \(Bond, 0 to 20\), "spark" \(Spark, 0 to 10\), "grudge" \(Grudge, 0 to 10\)\./);
    assert.match(fixed, /Subjects of "bond_level": Max, Laura, Sam\. Use exactly these names as keys/);

    const dynamic = buildHudPrompt([subjectTracker()]);
    assert.match(dynamic, /\{"bond_level":\{"Name":\{"bond":0,"spark":0,"grudge":0\}\}\}/);
    assert.match(dynamic, /Subjects of "bond_level": use one key per subject the story currently involves/);
});

test('defaultSpan gives subject cards half width and one row per two extra bars', () => {
    assert.deepEqual(defaultSpan({ type: 'subject', meterCount: 0 }), { w: 3, h: 2 });
    assert.deepEqual(defaultSpan({ type: 'subject', meterCount: 2 }), { w: 3, h: 2 });
    assert.deepEqual(defaultSpan({ type: 'subject', meterCount: 3 }), { w: 3, h: 3 });
    assert.deepEqual(defaultSpan({ type: 'subject', meterCount: 5 }), { w: 3, h: 4 });
    assert.deepEqual(defaultSpan({ type: 'subject-empty' }), { w: 6, h: 1 });
});
