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

test('normalizeSettings repairs missing data and migrates legacy tracker types', () => {
    const settings = normalizeSettings({
        tabs: [
            {
                id: 'tab_1',
                name: 'Status',
                items: [
                    { id: 'a', key: 'hunger', label: 'Hunger', type: 'number', display: 'bar', min: 0, max: 100 },
                    { id: 'b', key: 'hunger', label: 'Hunger 2', type: 'number', display: 'bar', min: 5, max: 1 },
                    { id: 'c', label: 'Thought', type: 'prose', enabled: false, emoji: '💭', iconPath: '/user/files/x.png' },
                    { id: 'd', key: 'money', label: 'Money', type: 'number', display: 'value', unit: '$' },
                ],
            },
            null,
            { icon: '❤️' },
        ],
        ui: { button: { x: 'oops', y: 120 }, buttonVisible: false },
    });

    assert.equal(settings.tabs.length, 2);
    assert.equal(settings.tabs[0].items.length, 4);

    const hunger = settings.tabs[0].items[0];
    assert.equal(hunger.key, 'hunger');
    assert.equal(hunger.type, 'bar');
    assert.deepEqual(hunger.bars, [{ key: 'value', label: 'Value', min: 0, max: 100, color: '#e05252' }]);
    assert.deepEqual(hunger.subject, { source: 'single', names: [], keepReplies: null, maxSubjects: null });

    const hunger2 = settings.tabs[0].items[1];
    assert.equal(hunger2.key, 'hunger_2');
    assert.equal(hunger2.type, 'bar');
    assert.equal(hunger2.bars[0].min, 5);
    assert.equal(hunger2.bars[0].max, 105);

    const thought = settings.tabs[0].items[2];
    assert.equal(thought.type, 'text');
    assert.equal(thought.enabled, false);
    assert.equal(thought.emoji, '💭');
    assert.equal(thought.iconPath, '/user/files/x.png');
    assert.deepEqual(thought.bars, []);

    const money = settings.tabs[0].items[3];
    assert.equal(money.type, 'value');
    assert.equal(money.unit, '$');
    assert.deepEqual(money.fields, []);
    assert.deepEqual(money.bars, []);

    assert.equal(settings.tabs[1].name, 'Tab');
    assert.equal(settings.ui.button.x, null);
    assert.equal(settings.ui.button.y, 120);
    assert.equal(settings.ui.buttonVisible, false);
});

test('normalizeSettings migrates legacy subject trackers into bar trackers', () => {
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
    assert.equal(tracker.type, 'bar');
    assert.deepEqual(tracker.subject, {
        source: 'fixed',
        names: ['Max', 'Laura', 'Sam'],
        keepReplies: 50,
        maxSubjects: null,
    });
    assert.deepEqual(tracker.bars.map(bar => bar.label), ['Value', 'Spark', 'spark', 'Grudge', 'Bad']);
    assert.deepEqual(tracker.bars.map(bar => bar.key), ['value', 'spark', 'spark_2', 'grudge', 'bad']);
    assert.equal(tracker.bars[0].min, 5);
    assert.equal(tracker.bars[0].max, 105);
    assert.equal(tracker.bars[0].color, '#4caf6e');
    assert.equal(tracker.bars[1].color, '#e88b3a');
    assert.equal(tracker.bars[3].color, '#e05252');
    assert.equal(tracker.bars[4].color, '#9b6ef3');

    // Legacy grid layout entries are migrated to pixels for subject cards; unknown trackers are dropped.
    assert.deepEqual(settings.tabs[0].layout, {
        'tr_bond::max': { x: 0, y: 0, w: 175, h: 202 },
        'tr_bond::laura': { x: 185, y: 0, w: 175, h: 202 },
    });
    assert.equal(settings.tabs[0].layoutWidth, 360);

    // A legacy fixed source without names falls back to dynamic and keeps the old default.
    const noNames = normalizeSettings({
        tabs: [{ id: 't', name: 'T', items: [{ key: 'b', label: 'B', type: 'subject', subject: { source: 'fixed', names: [] } }] }],
    });
    assert.equal(noNames.tabs[0].items[0].subject.source, 'dynamic');
    assert.equal(noNames.tabs[0].items[0].subject.keepReplies, 3);
});

test('normalizeSettings repairs new bar tracker bars and optional subject limits', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Story',
            items: [{
                id: 'tr_stats',
                key: 'stats',
                label: 'Stats',
                prompt: 'Track stats',
                type: 'bar',
                bars: [
                    { label: '', min: null, max: null },
                    { label: 'Spark', key: 'spark', min: 0, max: 10 },
                    { label: 'spark', min: 0, max: 10, color: 'nope' },
                    { label: 'Zero', min: 0, max: 5 },
                ],
                subject: { source: 'dynamic', names: ['ignored'], keepReplies: '', maxSubjects: '4' },
            }, {
                id: 'tr_b',
                key: 'other',
                label: 'Other',
                type: 'bar',
                bars: [{ label: 'HP', min: 0, max: 100, color: '#4f8ff7' }],
                subject: { source: 'dynamic', keepReplies: 999, maxSubjects: 999 },
            }],
        }],
    });

    const [stats, other] = settings.tabs[0].items;
    assert.equal(stats.type, 'bar');
    assert.deepEqual(stats.bars.map(bar => bar.label), ['Value', 'Spark', 'spark', 'Zero']);
    assert.deepEqual(stats.bars.map(bar => bar.key), ['value', 'spark', 'spark_2', 'zero']);
    assert.deepEqual(stats.bars[0], { key: 'value', label: 'Value', min: 0, max: 100, color: '#4caf6e' });
    assert.equal(stats.bars[2].color, '#4f8ff7');
    assert.deepEqual(stats.subject, { source: 'dynamic', names: [], keepReplies: null, maxSubjects: 4 });

    assert.deepEqual(other.subject, { source: 'dynamic', names: [], keepReplies: 50, maxSubjects: 30 });
    assert.deepEqual(other.bars, [{ key: 'hp', label: 'HP', min: 0, max: 100, color: '#4f8ff7' }]);
});

test('normalizeSettings migrates old grid layouts and keeps pixel layouts', () => {
    const settings = normalizeSettings({
        tabs: [
            {
                id: 'tab_1',
                name: 'Status',
                items: [
                    { id: 'a', key: 'money', label: 'Money', type: 'number' },
                    { id: 'b', key: 'energy', label: 'Energy', type: 'number', display: 'bar' },
                ],
                layout: {
                    a: { x: 0, y: 0, w: 3, h: 1 },
                    b: { x: 9, y: 1, w: 'bad', h: 2 },
                    ghost: { x: 0, y: 3, w: 6, h: 1 },
                },
            },
            {
                id: 'tab_2',
                name: 'Freeform',
                items: [{ id: 'c', key: 'mood', label: 'Mood', type: 'text' }],
                layoutWidth: 414,
                layout: {
                    c: { x: 12.4, y: 80, w: 300, h: 150 },
                    bad: { x: 'nope', y: 0, w: 100, h: 100 },
                },
            },
            { id: 'tab_3', name: 'No layout', items: [] },
        ],
    });

    assert.deepEqual(settings.tabs[0].layout, { a: { x: 0, y: 0, w: 175, h: 96 } });
    assert.equal(settings.tabs[0].layoutWidth, 360);
    assert.deepEqual(settings.tabs[1].layout, { c: { x: 12, y: 80, w: 300, h: 150 } });
    assert.equal(settings.tabs[1].layoutWidth, 414);
    assert.deepEqual(settings.tabs[2].layout, {});
    assert.equal(settings.tabs[2].layoutWidth, 360);
});
