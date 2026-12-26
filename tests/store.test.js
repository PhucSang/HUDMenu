import test from 'node:test';
import assert from 'node:assert/strict';

import { isValidKey, makeUniqueKey, normalizeSettings, slugify } from '../src/store.js';

test('slugify produces valid keys and strips accents', () => {
    assert.equal(slugify('Hunger'), 'hunger');
    assert.equal(slugify('Đói bụng'), 'doi_bung');
    assert.equal(slugify('Affinity (char)'), 'affinity_char');
    assert.equal(slugify('123'), 't_123');
    assert.equal(slugify(''), 'tracker');
    assert.equal(isValidKey(slugify('Mana')), true);
    assert.equal(isValidKey('bad key'), false);
    assert.equal(isValidKey('1bad'), false);
});

test('makeUniqueKey avoids collisions', () => {
    assert.equal(makeUniqueKey('hunger', new Set(['hunger'])), 'hunger_2');
    assert.equal(makeUniqueKey('hunger', new Set(['hunger', 'hunger_2'])), 'hunger_3');
    assert.equal(makeUniqueKey('hunger', new Set()), 'hunger');
});

test('normalizeSettings repairs missing and duplicate data', () => {
    const settings = normalizeSettings({
        tabs: [
            {
                id: 'tab_1',
                name: 'Status',
                items: [
                    { id: 'a', key: 'hunger', label: 'Hunger', type: 'number', display: 'bar', min: 0, max: 100 },
                    { id: 'b', key: 'hunger', label: 'Hunger 2', type: 'unknown', display: 'bar', min: 5, max: 1 },
                    { id: 'c', label: 'Thought', type: 'prose', enabled: false, emoji: '💭', iconPath: '/user/files/x.png' },
                ],
            },
            null,
            { icon: '❤️' },
        ],
        ui: { button: { x: 'oops', y: 120 }, buttonVisible: false },
    });

    assert.equal(settings.tabs.length, 2);
    assert.equal(settings.tabs[0].items.length, 3);
    assert.equal(settings.tabs[0].items[0].key, 'hunger');
    assert.equal(settings.tabs[0].items[1].key, 'hunger_2');
    assert.equal(settings.tabs[0].items[1].type, 'number');
    assert.equal(settings.tabs[0].items[1].max, 105);
    assert.equal(settings.tabs[0].items[2].enabled, false);
    assert.equal(settings.tabs[0].items[2].emoji, '💭');
    assert.equal(settings.tabs[0].items[2].iconPath, '/user/files/x.png');
    assert.equal(settings.tabs[1].name, 'Tab');
    assert.equal(settings.ui.button.x, null);
    assert.equal(settings.ui.button.y, 120);
    assert.equal(settings.ui.buttonVisible, false);
});
