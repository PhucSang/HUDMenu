import test from 'node:test';
import assert from 'node:assert/strict';

import { defaultSize } from '../src/layout.js';
import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';
import { collectProfileFilePaths, remapProfileFilePaths } from '../src/profile-io.js';
import { computeState, createEmptyState } from '../src/state.js';
import { allIconPaths, normalizeSettings } from '../src/store.js';

function assistant(mes) {
    return { mes, is_user: false, extra: {} };
}

function block(data) {
    return '```hud-menu\n' + JSON.stringify(data) + '\n```';
}

function tabItems(items) {
    const settings = normalizeSettings({
        tabs: [{ id: 'tab_1', name: 'Status', items }],
    });
    return settings.tabs[0].items;
}

function imageTracker(overrides = {}) {
    return {
        key: 'portrait',
        label: 'Portrait',
        type: 'image',
        enabled: true,
        imagePath: '/user/files/portrait.png',
        imageBorder: 'round',
        ...overrides,
    };
}

function groupWithImage(overrides = {}) {
    return {
        key: 'stats',
        label: 'Stats',
        prompt: 'Track the party stats.',
        type: 'group',
        enabled: true,
        children: [
            { key: 'portrait', label: 'Portrait', type: 'image', imagePath: '/user/files/pic.png' },
            { key: 'gold', label: 'Gold', type: 'value', unit: 'g' },
        ],
        ...overrides,
    };
}

test('normalizeSettings normalizes Image trackers and keeps them out of other types', () => {
    const [image, text] = tabItems([
        {
            id: 'tr_img',
            key: 'portrait',
            label: 'Portrait',
            prompt: 'ignored',
            type: 'image',
            imagePath: '/user/files/portrait.png',
            imageBorder: 'round',
            emoji: '😀',
            iconPath: '/user/files/icon.png',
        },
        { id: 'tr_text', key: 'mood', label: 'Mood', type: 'text', imagePath: '/user/files/other.png' },
    ]);

    assert.equal(image.type, 'image');
    assert.equal(image.imagePath, '/user/files/portrait.png');
    assert.equal(image.imageBorder, 'round');
    assert.equal(image.emoji, '');
    assert.equal(image.iconPath, '');
    assert.equal(image.prompt, 'ignored');
    assert.deepEqual(image.fields, []);
    assert.deepEqual(image.children, []);

    assert.equal(text.type, 'text');
    assert.equal('imagePath' in text, false);
    assert.equal('imageBorder' in text, false);

    const [fallback, invalid] = tabItems([
        { key: 'a', label: 'A', type: 'image' },
        { key: 'b', label: 'B', type: 'image', imageBorder: 'circle' },
    ]);
    assert.equal(fallback.imageBorder, 'normal');
    assert.equal(fallback.imagePath, '');
    assert.equal(invalid.imageBorder, 'normal');
});

test('normalizeSettings keeps icon, emoji and Image data on Group items', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Character',
            items: [{
                id: 'tr_party',
                key: 'party',
                label: 'Party',
                type: 'group',
                children: [
                    { key: 'pic', label: 'Pic', type: 'image', imagePath: '/user/files/pic.png', imageBorder: 'round', fontSize: 200 },
                    { key: 'mood', label: 'Mood', type: 'text', emoji: '😀', iconPath: '/user/files/ignored.png' },
                    { key: 'hp', label: 'HP', type: 'bar', iconPath: '/user/files/hp.png' },
                    { type: 'image' },
                ],
            }],
        }],
    });

    const tracker = settings.tabs[0].items[0];
    const children = tracker.children;
    assert.deepEqual(children.map(child => child.type), ['image', 'text', 'bar', 'image']);

    const [pic, mood, hp, blank] = children;
    assert.equal(pic.imagePath, '/user/files/pic.png');
    assert.equal(pic.imageBorder, 'round');
    assert.equal('fontSize' in pic, false);
    assert.equal(pic.emoji, '');
    assert.equal(pic.iconPath, '');

    assert.equal(mood.emoji, '😀');
    assert.equal(mood.iconPath, '');

    assert.equal(hp.iconPath, '/user/files/hp.png');
    assert.equal(hp.emoji, '');

    assert.equal(blank.key, 'image');
    assert.equal(blank.label, 'Image');
    assert.equal(blank.imageBorder, 'normal');

    const twice = normalizeSettings(JSON.parse(JSON.stringify(settings)));
    const again = twice.tabs[0].items[0].children;
    assert.equal(again[0].imagePath, '/user/files/pic.png');
    assert.equal(again[0].imageBorder, 'round');
    assert.equal(again[1].emoji, '😀');
    assert.equal(again[2].iconPath, '/user/files/hp.png');
});

test('Image trackers and items stay out of state values and warnings', () => {
    const trackers = tabItems([imageTracker(), groupWithImage()]);
    const image = trackers[0];
    const group = trackers[1];

    const empty = createEmptyState(trackers);
    assert.equal('portrait' in empty.values, false);
    assert.equal(empty.values.stats.children.gold, null);

    // The AI only reports the Value item; no warning about the missing image key.
    const state = computeState([assistant(block({ stats: { gold: 12 } }))], trackers);
    assert.equal(state.lastReplyStatus, 'ok');
    assert.deepEqual(state.warnings, {});
    assert.equal(state.values.stats.children.gold, 12);
    assert.equal(state.values.stats.children.portrait, null);
    assert.equal('portrait' in state.values, false);
    assert.equal(image.type, 'image');
    assert.equal(group.type, 'group');
});

test('a Group that only contains Image items produces no values, warnings or prompt', () => {
    const onlyImages = groupWithImage({
        key: 'gallery',
        label: 'Gallery',
        children: [{ key: 'pic', label: 'Pic', type: 'image', imagePath: '/user/files/pic.png' }],
    });
    const trackers = tabItems([onlyImages]);

    const empty = createEmptyState(trackers);
    assert.deepEqual(empty.values, {});

    const state = computeState([assistant(block({}))], trackers);
    assert.deepEqual(state.warnings, {});
    assert.deepEqual(state.values, {});

    const prompt = buildHudPrompt(trackers);
    assert.equal(prompt, '');
});

test('buildHudPrompt and currentValuesOf skip Image trackers and Group image items', () => {
    const trackers = tabItems([imageTracker(), groupWithImage()]);

    const prompt = buildHudPrompt(trackers);
    assert.equal(prompt.includes('"portrait"'), false);
    assert.equal(prompt.includes('/user/files'), false);
    assert.match(prompt, /"stats" \| Stats \(group, 1 item\)/);
    assert.match(prompt, /"gold" \(Gold, value\)/);

    // Image blocks are ignored even if a stored value somehow exists for them.
    const values = currentValuesOf(trackers, {
        portrait: 'should be ignored',
        stats: { children: { portrait: 'ignored', gold: 7 } },
    });
    assert.deepEqual(values, { stats: { gold: 7 } });
});

test('defaultSize gives Image blocks a banner-like default size', () => {
    assert.deepEqual(defaultSize({ type: 'image' }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'image' }, 300), { w: 300, h: 202 });
});

test('allIconPaths and profile import/export include Group item icons and Image blocks', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            items: [
                imageTracker(),
                groupWithImage({
                    children: [
                        {
                            key: 'mood',
                            label: 'Mood',
                            type: 'text',
                            iconPath: '/user/files/mood.png',
                            fields: [{ label: 'Mood' }],
                        },
                        { key: 'pic', label: 'Pic', type: 'image', imagePath: '/user/files/pic.png' },
                        { key: 'hp', label: 'HP', type: 'bar', iconPath: '/user/files/hp.png' },
                    ],
                }),
            ],
        }],
    });
    const paths = allIconPaths(settings).sort();
    assert.deepEqual(paths, [
        '/user/files/hp.png',
        '/user/files/mood.png',
        '/user/files/pic.png',
        '/user/files/portrait.png',
    ]);

    const profile = { tabs: JSON.parse(JSON.stringify(settings.tabs)) };
    assert.deepEqual(collectProfileFilePaths(profile), [
        '/user/files/portrait.png',
        '/user/files/mood.png',
        '/user/files/pic.png',
        '/user/files/hp.png',
    ]);

    const map = new Map([
        ['/user/files/portrait.png', '/user/files/new_portrait.png'],
        ['/user/files/pic.png', '/user/files/new_pic.png'],
        ['/user/files/mood.png', '/user/files/new_mood.png'],
        ['/user/files/hp.png', '/user/files/new_hp.png'],
    ]);
    remapProfileFilePaths(profile, map);
    const [image, group] = profile.tabs[0].items;
    assert.equal(image.imagePath, '/user/files/new_portrait.png');
    assert.equal(group.children[0].iconPath, '/user/files/new_mood.png');
    assert.equal(group.children[1].imagePath, '/user/files/new_pic.png');
    assert.equal(group.children[2].iconPath, '/user/files/new_hp.png');
});
