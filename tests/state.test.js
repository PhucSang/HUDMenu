import test from 'node:test';
import assert from 'node:assert/strict';

import { computeState, coerceTrackerValue } from '../src/state.js';

function barTracker(overrides = {}) {
    return {
        key: 'hunger',
        label: 'Hunger',
        type: 'bar',
        enabled: true,
        bars: [{ key: 'value', label: 'Value', min: 0, max: 100, color: '#e05252' }],
        subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
        ...overrides,
    };
}

const textTracker = { key: 'thought', label: 'Thought', type: 'text', enabled: true };
const trackers = [barTracker(), textTracker];

function assistant(mes, extra = {}) {
    return { mes, is_user: false, extra };
}

function user(mes) {
    return { mes, is_user: true };
}

test('coerceTrackerValue handles text strings and scalars', () => {
    const text = { type: 'text' };
    assert.deepEqual(coerceTrackerValue(text, 'hi'), { ok: true, value: 'hi' });
    assert.deepEqual(coerceTrackerValue(text, 7), { ok: true, value: '7' });
    assert.deepEqual(coerceTrackerValue(text, true), { ok: true, value: 'true' });
    assert.equal(coerceTrackerValue(text, { a: 1 }).ok, false);
    assert.equal(coerceTrackerValue(text, null).ok, false);
});

test('computeState reads the newest reply and fills missing keys from older replies', () => {
    const chat = [
        assistant('One\n```hud-menu\n{"hunger": 10, "thought": "old"}\n```'),
        user('Go'),
        assistant('Two\n```hud-menu\n{"hunger": 25}\n```'),
    ];
    const state = computeState(chat, trackers);
    assert.deepEqual(state.values.hunger, { bars: { value: 25 } });
    assert.equal(state.values.thought, 'old');
    assert.equal(state.warnings.thought, 'missing');
    assert.equal(state.warnings.hunger, undefined);
    assert.equal(state.lastReplyStatus, 'ok');
});

test('computeState treats value 0 as a real value', () => {
    const chat = [assistant('```hud-menu\n{"hunger": 0}\n```')];
    const state = computeState(chat, [barTracker()]);
    assert.deepEqual(state.values.hunger, { bars: { value: 0 } });
});

test('computeState keeps the previous value and warns on invalid type', () => {
    const chat = [
        assistant('```hud-menu\n{"hunger": 30}\n```'),
        assistant('```hud-menu\n{"hunger": "very"}\n```'),
    ];
    const state = computeState(chat, [barTracker()]);
    assert.deepEqual(state.values.hunger, { bars: { value: 30 } });
    assert.equal(state.warnings.hunger, 'invalid');
});

test('computeState warns for every key when the last reply has no block', () => {
    const chat = [
        assistant('```hud-menu\n{"hunger": 30, "thought": "x"}\n```'),
        assistant('Just story text.'),
    ];
    const state = computeState(chat, trackers);
    assert.deepEqual(state.values.hunger, { bars: { value: 30 } });
    assert.equal(state.values.thought, 'x');
    assert.equal(state.warnings.hunger, 'missing');
    assert.equal(state.warnings.thought, 'missing');
    assert.equal(state.lastReplyStatus, 'none');
});

test('computeState warns for every key when the last block is invalid JSON', () => {
    const chat = [assistant('```hud-menu\n{oops}\n```')];
    const state = computeState(chat, trackers);
    assert.deepEqual(state.values.hunger, { bars: { value: null } });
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
    assert.deepEqual(computeState(chat, [barTracker()]).values.hunger, { bars: { value: 100 } });
    chat.splice(2, 2);
    assert.deepEqual(computeState(chat, [barTracker()]).values.hunger, { bars: { value: 10 } });
});

test('computeState returns empty values for an empty or switched chat', () => {
    const state = computeState([], trackers);
    assert.deepEqual(state.values, { hunger: { bars: { value: null } }, thought: null });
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
    const state = computeState(chat, [barTracker()]);
    assert.deepEqual(state.values.hunger, { bars: { value: 44 } });
    assert.equal(state.lastReplyStatus, 'ok');
});

test('computeState uses only the current swipe stored in mes', () => {
    const message = assistant('Swipe two\n```hud-menu\n{"hunger": 77}\n```');
    const state = computeState([message], [barTracker()]);
    assert.deepEqual(state.values.hunger, { bars: { value: 77 } });
});

test('computeState uses the last block of a continued message', () => {
    const chat = [assistant('Part one\n```hud-menu\n{"hunger": 5}\n```\nPart two\n```hud-menu\n{"hunger": 15}\n```')];
    assert.deepEqual(computeState(chat, [barTracker()]).values.hunger, { bars: { value: 15 } });
});

test('a single bar tracker with several bars reads and falls back bar by bar', () => {
    const stats = barTracker({
        key: 'stats',
        label: 'Stats',
        bars: [
            { key: 'hp', label: 'HP', min: 0, max: 100, color: '#e05252' },
            { key: 'mp', label: 'MP', min: 0, max: 50, color: '#4f8ff7' },
        ],
    });
    const chat = [
        assistant('```hud-menu\n{"stats": {"hp": 80, "mp": 30}}\n```'),
        assistant('```hud-menu\n{"stats": {"hp": 55}}\n```'),
    ];
    const state = computeState(chat, [stats]);
    assert.deepEqual(state.values.stats, { bars: { hp: 55, mp: 30 } });
    assert.equal(state.warnings.stats, 'missing');

    const invalid = computeState([
        assistant('```hud-menu\n{"stats": {"hp": 80, "mp": 30}}\n```'),
        assistant('```hud-menu\n{"stats": "oops"}\n```'),
    ], [stats]);
    assert.deepEqual(invalid.values.stats, { bars: { hp: 80, mp: 30 } });
    assert.equal(invalid.warnings.stats, 'invalid');

    const flat = computeState([assistant('```hud-menu\n{"stats": 42}\n```')], [stats]);
    assert.deepEqual(flat.values.stats, { bars: { hp: null, mp: null } });
    assert.equal(flat.warnings.stats, 'invalid');
});
