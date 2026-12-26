import test from 'node:test';
import assert from 'node:assert/strict';

import { computeState, coerceTrackerValue } from '../src/state.js';

const trackers = [
    { key: 'hunger', label: 'Hunger', type: 'number', enabled: true },
    { key: 'thought', label: 'Thought', type: 'prose', enabled: true },
];

function assistant(mes, extra = {}) {
    return { mes, is_user: false, extra };
}

function user(mes) {
    return { mes, is_user: true };
}

test('coerceTrackerValue handles numbers and strings', () => {
    const number = { type: 'number' };
    assert.deepEqual(coerceTrackerValue(number, 42), { ok: true, value: 42 });
    assert.deepEqual(coerceTrackerValue(number, '42.5'), { ok: true, value: 42.5 });
    assert.equal(coerceTrackerValue(number, 'abc').ok, false);
    assert.equal(coerceTrackerValue(number, '').ok, false);
    assert.equal(coerceTrackerValue(number, null).ok, false);
    assert.equal(coerceTrackerValue(number, Infinity).ok, false);

    const prose = { type: 'prose' };
    assert.deepEqual(coerceTrackerValue(prose, 'hi'), { ok: true, value: 'hi' });
    assert.deepEqual(coerceTrackerValue(prose, 7), { ok: true, value: '7' });
    assert.equal(coerceTrackerValue(prose, { a: 1 }).ok, false);
});

test('computeState reads the newest reply and fills missing keys from older replies', () => {
    const chat = [
        assistant('One\n```hud-menu\n{"hunger": 10, "thought": "old"}\n```'),
        user('Go'),
        assistant('Two\n```hud-menu\n{"hunger": 25}\n```'),
    ];
    const state = computeState(chat, trackers);
    assert.equal(state.values.hunger, 25);
    assert.equal(state.values.thought, 'old');
    assert.equal(state.warnings.thought, 'missing');
    assert.equal(state.warnings.hunger, undefined);
    assert.equal(state.lastReplyStatus, 'ok');
});

test('computeState treats value 0 as a real value', () => {
    const chat = [assistant('```hud-menu\n{"hunger": 0}\n```')];
    const state = computeState(chat, [trackers[0]]);
    assert.equal(state.values.hunger, 0);
});

test('computeState keeps the previous value and warns on invalid type', () => {
    const chat = [
        assistant('```hud-menu\n{"hunger": 30}\n```'),
        assistant('```hud-menu\n{"hunger": "very"}\n```'),
    ];
    const state = computeState(chat, [trackers[0]]);
    assert.equal(state.values.hunger, 30);
    assert.equal(state.warnings.hunger, 'invalid');
});

test('computeState warns for every key when the last reply has no block', () => {
    const chat = [
        assistant('```hud-menu\n{"hunger": 30, "thought": "x"}\n```'),
        assistant('Just story text.'),
    ];
    const state = computeState(chat, trackers);
    assert.equal(state.values.hunger, 30);
    assert.equal(state.values.thought, 'x');
    assert.equal(state.warnings.hunger, 'missing');
    assert.equal(state.warnings.thought, 'missing');
    assert.equal(state.lastReplyStatus, 'none');
});

test('computeState warns for every key when the last block is invalid JSON', () => {
    const chat = [assistant('```hud-menu\n{oops}\n```')];
    const state = computeState(chat, trackers);
    assert.equal(state.values.hunger, null);
    assert.equal(state.values.thought, null);
    assert.equal(state.warnings.hunger, 'invalid');
    assert.equal(state.warnings.thought, 'invalid');
    assert.equal(state.lastReplyStatus, 'invalid');
});

test('computeState rolls back after messages are deleted', () => {
    const chat = [
        assistant('```hud-menu\n{"hunger": 10}\n```'),
        user('Eat'),
        assistant('```hud-menu\n{"hunger": 90}\n```'),
        assistant('```hud-menu\n{"hunger": 100}\n```'),
    ];
    assert.equal(computeState(chat, [trackers[0]]).values.hunger, 100);
    chat.splice(2, 2);
    assert.equal(computeState(chat, [trackers[0]]).values.hunger, 10);
});

test('computeState returns null values for an empty or switched chat', () => {
    const state = computeState([], trackers);
    assert.deepEqual(state.values, { hunger: null, thought: null });
    assert.equal(state.lastReplyStatus, 'no_reply');
    assert.deepEqual(state.warnings, {});
});

test('computeState skips user, system and tool call messages', () => {
    const chat = [
        assistant('```hud-menu\n{"hunger": 44}\n```'),
        user('```hud-menu\n{"hunger": 1}\n```'),
        { mes: 'tool', is_user: false, is_system: true, extra: {} },
        assistant('tool call', { tool_invocations: [{ name: 'x' }] }),
    ];
    const state = computeState(chat, [trackers[0]]);
    assert.equal(state.values.hunger, 44);
    assert.equal(state.lastReplyStatus, 'ok');
});

test('computeState uses only the current swipe stored in mes', () => {
    const message = assistant('Swipe two\n```hud-menu\n{"hunger": 77}\n```');
    const state = computeState([message], [trackers[0]]);
    assert.equal(state.values.hunger, 77);
});

test('computeState uses the last block of a continued message', () => {
    const chat = [assistant('Part one\n```hud-menu\n{"hunger": 5}\n```\nPart two\n```hud-menu\n{"hunger": 15}\n```')];
    assert.equal(computeState(chat, [trackers[0]]).values.hunger, 15);
});
