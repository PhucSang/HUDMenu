import test from 'node:test';
import assert from 'node:assert/strict';

import { FONT_SIZE_OPTIONS, MAX_FONT_SIZE, MIN_FONT_SIZE } from '../src/config.js';
import { normalizeFontSize, normalizeSettings, normalizeTracker } from '../src/store.js';

test('normalizeFontSize defaults to 100 and clamps to 25-250', () => {
    assert.equal(MIN_FONT_SIZE, 25);
    assert.equal(MAX_FONT_SIZE, 250);
    assert.ok(FONT_SIZE_OPTIONS.includes(25));
    assert.ok(FONT_SIZE_OPTIONS.includes(50));
    assert.ok(FONT_SIZE_OPTIONS.includes(100));
    assert.equal(normalizeFontSize(undefined), 100);
    assert.equal(normalizeFontSize(null), 100);
    assert.equal(normalizeFontSize(''), 100);
    assert.equal(normalizeFontSize('nope'), 100);
    assert.equal(normalizeFontSize(130), 130);
    assert.equal(normalizeFontSize('115'), 115);
    assert.equal(normalizeFontSize(129.6), 130);
    assert.equal(normalizeFontSize(25), 25);
    assert.equal(normalizeFontSize(50), 50);
    assert.equal(normalizeFontSize(10), 25);
    assert.equal(normalizeFontSize(999), 250);
    assert.equal(normalizeFontSize(undefined, null), null);
    assert.equal(normalizeFontSize('', null), null);
});

test('normalizeTracker stores a normalized fontSize on every tracker', () => {
    const regular = normalizeTracker({ key: 'mood', label: 'Mood', type: 'text' });
    assert.equal(regular.fontSize, 100);

    const large = normalizeTracker({ key: 'mood', label: 'Mood', type: 'text', fontSize: 150 });
    assert.equal(large.fontSize, 150);

    const clamped = normalizeTracker({ key: 'mood', label: 'Mood', type: 'text', fontSize: 5 });
    assert.equal(clamped.fontSize, 25);
});

test('Group items keep their own font size and otherwise inherit from the group', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            items: [{
                id: 'tr_party',
                key: 'party',
                label: 'Party',
                type: 'group',
                fontSize: 130,
                children: [
                    { label: 'Name', type: 'text' },
                    { label: 'Money', type: 'value', fontSize: 80 },
                    { label: 'Quests', type: 'list', fontSize: '175' },
                    { label: 'HP', type: 'bar', fontSize: 0 },
                    { label: 'Text 100', type: 'text', fontSize: 100 },
                ],
            }],
        }],
    });

    const tracker = settings.tabs[0].items[0];
    assert.equal(tracker.fontSize, 130);
    const [name, money, quests, hp, text100] = tracker.children;
    assert.equal('fontSize' in name, false);
    assert.equal(money.fontSize, 80);
    assert.equal(quests.fontSize, 175);
    assert.equal(hp.fontSize, 25);
    // An explicit 100% overrides the group setting, so it must stay on the item.
    assert.equal(text100.fontSize, 100);
});

test('fontSize survives a settings normalize round-trip', () => {
    const once = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            items: [
                { id: 'tr_a', key: 'a', label: 'A', type: 'value', fontSize: 85 },
                {
                    id: 'tr_b',
                    key: 'b',
                    label: 'B',
                    type: 'group',
                    fontSize: 115,
                    children: [{ key: 'x', label: 'X', type: 'text', fontSize: 200 }],
                },
            ],
        }],
    });
    const twice = normalizeSettings(JSON.parse(JSON.stringify(once)));
    assert.equal(twice.tabs[0].items[0].fontSize, 85);
    assert.equal(twice.tabs[0].items[1].fontSize, 115);
    assert.equal(twice.tabs[0].items[1].children[0].fontSize, 200);
});
