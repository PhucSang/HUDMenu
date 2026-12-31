import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSettings, normalizeFab } from '../src/settings.js';
import { MODULE_NAME } from '../src/config.js';

test('normalizeFab keeps finite coordinates', () => {
    assert.deepEqual(normalizeFab({ x: 12, y: 34 }), { x: 12, y: 34 });
    assert.deepEqual(normalizeFab({ x: 12.5, y: 0 }), { x: 12.5, y: 0 });
});

test('normalizeFab replaces missing or invalid coordinates with null', () => {
    assert.deepEqual(normalizeFab(null), { x: null, y: null });
    assert.deepEqual(normalizeFab({ x: Number.NaN, y: '5' }), { x: null, y: null });
    assert.deepEqual(normalizeFab({ x: Infinity, y: 10 }), { x: null, y: 10 });
});

test('loadSettings creates defaults when nothing is saved', () => {
    const extensionSettings = {};
    const settings = loadSettings(extensionSettings);

    assert.deepEqual(settings, { fab: { x: null, y: null } });
    assert.equal(extensionSettings[MODULE_NAME], settings);
});

test('loadSettings keeps unknown keys and fills in a missing fab', () => {
    const extensionSettings = { [MODULE_NAME]: { futureOption: true } };
    const settings = loadSettings(extensionSettings);

    assert.equal(settings.futureOption, true);
    assert.deepEqual(settings.fab, { x: null, y: null });
});

test('loadSettings keeps a saved position', () => {
    const extensionSettings = { [MODULE_NAME]: { fab: { x: 20, y: 30 } } };
    const settings = loadSettings(extensionSettings);

    assert.deepEqual(settings.fab, { x: 20, y: 30 });
});

test('loadSettings replaces non-object saved settings', () => {
    const extensionSettings = { [MODULE_NAME]: 'broken' };
    const settings = loadSettings(extensionSettings);

    assert.deepEqual(settings, { fab: { x: null, y: null } });
});
