import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSize } from '../src/layout.js';
import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';
import { coerceTrackerValue, computeState, createEmptyState } from '../src/state.js';
import { normalizeSettings, normalizeTracker, normalizeValueUnit } from '../src/store.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return 'Story\n```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function valueTracker(overrides = {}) {
    return {
        key: 'money',
        label: 'Money',
        prompt: 'Track the money the party carries.',
        type: 'value',
        enabled: true,
        unit: '$',
        showDelta: true,
        deltaDepth: 2,
        ...overrides,
    };
}

test('normalizeValueUnit trims, collapses spaces and caps the unit', () => {
    assert.equal(normalizeValueUnit('  gold  '), 'gold');
    assert.equal(normalizeValueUnit('gold\n coins'), 'gold coins');
    assert.equal(normalizeValueUnit(undefined), '');
    assert.equal(normalizeValueUnit(42), '');
    assert.equal(normalizeValueUnit('x'.repeat(80)), 'x'.repeat(24));
});

test('normalizeTracker keeps unit and showDelta for Value trackers only', () => {
    const value = normalizeTracker({
        key: 'money',
        label: 'Money',
        type: 'value',
        unit: '  gold  ',
        showDelta: true,
        fields: [{ label: 'Ignored' }],
        bars: [{ label: 'Ignored', min: 0, max: 100 }],
    }, new Set(), new Set());
    assert.equal(value.type, 'value');
    assert.equal(value.unit, 'gold');
    assert.equal(value.showDelta, true);
    assert.deepEqual(value.fields, []);
    assert.deepEqual(value.bars, []);

    const plainValue = normalizeTracker({ key: 'score', label: 'Score', type: 'value', unit: '$', showDelta: false }, new Set(), new Set());
    assert.equal(plainValue.unit, '$');
    assert.equal('showDelta' in plainValue, false);

    const text = normalizeTracker({ key: 'mood', label: 'Mood', type: 'text', unit: '$', showDelta: true }, new Set(), new Set());
    assert.equal('unit' in text, false);
    assert.equal('showDelta' in text, false);
});

test('normalizeSettings migrates legacy number trackers to Value and keeps their unit', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            items: [
                { id: 'tr_money', key: 'money', label: 'Money', type: 'number', display: 'value', unit: ' $ ', showDelta: true },
                { id: 'tr_hunger', key: 'hunger', label: 'Hunger', type: 'number', display: 'bar', min: 0, max: 100 },
            ],
        }],
    });
    const [money, hunger] = settings.tabs[0].items;
    assert.equal(money.type, 'value');
    assert.equal(money.unit, '$');
    assert.equal(money.showDelta, true);
    assert.deepEqual(money.fields, []);
    assert.equal(hunger.type, 'bar');
    assert.equal(hunger.bars.length, 1);
});

test('coerceTrackerValue accepts any finite number, including 0, negatives and numeric strings', () => {
    const value = { type: 'value' };
    assert.deepEqual(coerceTrackerValue(value, 42), { ok: true, value: 42 });
    assert.deepEqual(coerceTrackerValue(value, -3.5), { ok: true, value: -3.5 });
    assert.deepEqual(coerceTrackerValue(value, 0), { ok: true, value: 0 });
    assert.deepEqual(coerceTrackerValue(value, '12.75'), { ok: true, value: 12.75 });
    assert.deepEqual(coerceTrackerValue(value, ' 0 '), { ok: true, value: 0 });

    assert.equal(coerceTrackerValue(value, null).ok, false);
    assert.equal(coerceTrackerValue(value, true).ok, false);
    assert.equal(coerceTrackerValue(value, '').ok, false);
    assert.equal(coerceTrackerValue(value, '$12').ok, false);
    assert.equal(coerceTrackerValue(value, '12 gold').ok, false);
    assert.equal(coerceTrackerValue(value, '1,234').ok, false);
    assert.equal(coerceTrackerValue(value, [5]).ok, false);
    assert.equal(coerceTrackerValue(value, { value: 5 }).ok, false);
});

test('computeState reads Value trackers and treats 0 as a real value', () => {
    const tracker = valueTracker();
    assert.deepEqual(createEmptyState([tracker]).values.money, null);
    assert.deepEqual(computeState([], [tracker]).values.money, null);

    const state = computeState([
        assistant(block({ money: 10 })),
        assistant(block({ money: 0 })),
    ], [tracker]);
    assert.equal(state.values.money, 0);
    assert.equal(state.warnings.money, undefined);

    const decimal = computeState([assistant(block({ money: 12.345 }))], [tracker]);
    assert.equal(decimal.values.money, 12.345);
});

test('computeState keeps the previous Value on missing or invalid replies and warns', () => {
    const tracker = valueTracker();
    const first = assistant(block({ money: 25 }));

    const missing = computeState([first, assistant('No block here.')], [tracker]);
    assert.equal(missing.values.money, 25);
    assert.equal(missing.warnings.money, 'missing');

    const missingKey = computeState([first, assistant(block({ mood: 'calm' }))], [tracker]);
    assert.equal(missingKey.values.money, 25);
    assert.equal(missingKey.warnings.money, 'missing');

    for (const bad of ['$25', '25 gold', true, null, { amount: 25 }, [25]]) {
        const invalid = computeState([first, assistant(block({ money: bad }))], [tracker]);
        assert.equal(invalid.values.money, 25, `expected fallback for ${JSON.stringify(bad)}`);
        assert.equal(invalid.warnings.money, 'invalid', `expected invalid warning for ${JSON.stringify(bad)}`);
    }

    const invalidJson = computeState([first, assistant('```hud-menu\n{oops\n```')], [tracker]);
    assert.equal(invalidJson.values.money, 25);
    assert.equal(invalidJson.warnings.money, 'invalid');
});

test('computeState reports Value deltas with scan depth', () => {
    const chat = [
        assistant(block({ money: 100 })),
        assistant('No HUD block.'),
        assistant(block({ money: 112.5 })),
        assistant(block({ money: 90.25 })),
    ];
    const depth2 = computeState(chat, [valueTracker({ deltaDepth: 2 })]);
    assert.equal(depth2.values.money, 90.25);
    assert.deepEqual(depth2.deltas.money, { value: -22.25 });

    const depth3 = computeState(chat, [valueTracker({ deltaDepth: 3 })]);
    assert.deepEqual(depth3.deltas.money, { value: -9.75 });

    const depth4 = computeState(chat, [valueTracker({ deltaDepth: 4 })]);
    assert.deepEqual(depth4.deltas.money, { value: -9.75 });

    const depth5 = computeState(chat, [valueTracker({ deltaDepth: 5 })]);
    assert.deepEqual(depth5.deltas.money, { value: null });

    const up = computeState([assistant(block({ money: 10 })), assistant(block({ money: 12.5 }))], [valueTracker()]);
    assert.deepEqual(up.deltas.money, { value: 2.5 });

    const flat = computeState([assistant(block({ money: 12 }))], [valueTracker()]);
    assert.deepEqual(flat.deltas.money, { value: null });

    const unchanged = computeState([assistant(block({ money: 12 })), assistant('No block.')], [valueTracker()]);
    assert.equal(unchanged.values.money, 12);
    assert.deepEqual(unchanged.deltas.money, { value: 0 });
});

test('computeState skips Value deltas when Show change is off', () => {
    const chat = [assistant(block({ money: 10 })), assistant(block({ money: 15 }))];
    const state = computeState(chat, [valueTracker({ showDelta: false })]);
    assert.equal(state.values.money, 15);
    assert.deepEqual(state.deltas, {});
});

test('buildHudPrompt asks for a plain number for Value trackers and echoes current values', () => {
    const tracker = valueTracker();
    const prompt = buildHudPrompt([tracker]);
    assert.match(prompt, /```hud-menu\n\{"money":0\}\n```/);
    assert.match(prompt, /"money" \| Money \(value\): Track the money the party carries\./);
    assert.match(prompt, /Value of "money": output only a plain JSON number \(integer or decimal, e\.g\. 12 or 12\.5\)\./);
    assert.match(prompt, /Do not include a unit, currency symbol, commas, quotes or any text/);
    assert.match(prompt, /Value keys: a plain JSON number only/);

    const withZero = buildHudPrompt([tracker], { money: 0 });
    assert.match(withZero, /Current values \(latest recorded state, carried from previous replies\):\n\{"money":0\}/);

    const withValue = buildHudPrompt([tracker], { money: 125.5 });
    assert.match(withValue, /Current values \(latest recorded state, carried from previous replies\):\n\{"money":125\.5\}/);

    assert.deepEqual(currentValuesOf([tracker], { money: 125.5 }), { money: 125.5 });
    assert.deepEqual(currentValuesOf([tracker], { money: 0 }), { money: 0 });
    assert.deepEqual(currentValuesOf([tracker], { money: null }), {});
});

test('defaultSize gives a Value card a comfortable size', () => {
    assert.deepEqual(defaultSize({ type: 'value' }), { w: 360, h: 202 });
});
