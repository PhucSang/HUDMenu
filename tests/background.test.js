import test from 'node:test';
import assert from 'node:assert/strict';

import {
    allIconPaths,
    copyActiveProfile,
    createTab,
    createTracker,
    normalizeSettings,
    normalizeTabBackground,
    normalizeTrackerBackground,
} from '../src/store.js';

test('normalizeTrackerBackground defaults to no images with a default opacity', () => {
    const bg = normalizeTrackerBackground(undefined);
    assert.equal(bg.mode, 'none');
    assert.deepEqual(bg.card, { path: '', opacity: 0.4 });
    assert.deepEqual(bg.header, { path: '', opacity: 0.4 });
    assert.deepEqual(bg.body, { path: '', opacity: 0.4 });
});

test('normalizeTrackerBackground keeps mode, paths and clamps opacity', () => {
    const bg = normalizeTrackerBackground({
        mode: 'split',
        card: { path: '/user/files/card.png', opacity: 0.25 },
        header: { path: '/user/files/header.png', opacity: 2 },
        body: { path: '/user/files/body.png', opacity: -1 },
    });
    assert.equal(bg.mode, 'split');
    assert.deepEqual(bg.card, { path: '/user/files/card.png', opacity: 0.25 });
    assert.deepEqual(bg.header, { path: '/user/files/header.png', opacity: 1 });
    assert.deepEqual(bg.body, { path: '/user/files/body.png', opacity: 0 });
});

test('normalizeTrackerBackground repairs invalid modes and values', () => {
    const bg = normalizeTrackerBackground({ mode: 'banner', card: { path: 42, opacity: 'oops' }, header: null });
    assert.equal(bg.mode, 'none');
    assert.deepEqual(bg.card, { path: '', opacity: 0.4 });
    assert.deepEqual(bg.header, { path: '', opacity: 0.4 });
    assert.deepEqual(bg.body, { path: '', opacity: 0.4 });
});

test('normalizeTabBackground keeps a tab background path and opacity', () => {
    assert.deepEqual(normalizeTabBackground(undefined), { path: '', opacity: 0.4 });
    assert.deepEqual(
        normalizeTabBackground({ path: '/user/files/tab.png', opacity: 0.75 }),
        { path: '/user/files/tab.png', opacity: 0.75 },
    );
    assert.deepEqual(normalizeTabBackground({ path: '/user/files/tab.png', opacity: 5 }), { path: '/user/files/tab.png', opacity: 1 });
});

test('normalizeSettings gives trackers and tabs background defaults and keeps saved values', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            background: { path: '/user/files/tab.png', opacity: 0.6 },
            items: [
                {
                    id: 'tr_1',
                    key: 'mood',
                    label: 'Mood',
                    prompt: 'Track mood.',
                    type: 'text',
                    background: {
                        mode: 'card',
                        card: { path: '/user/files/card.png', opacity: 0.3 },
                    },
                },
                {
                    id: 'tr_2',
                    key: 'notes',
                    label: 'Notes',
                    prompt: 'Track notes.',
                    type: 'text',
                },
            ],
        }],
    });
    const tab = settings.tabs[0];
    assert.deepEqual(tab.background, { path: '/user/files/tab.png', opacity: 0.6 });
    assert.equal(tab.items[0].background.mode, 'card');
    assert.deepEqual(tab.items[0].background.card, { path: '/user/files/card.png', opacity: 0.3 });
    assert.deepEqual(tab.items[0].background.header, { path: '', opacity: 0.4 });
    assert.equal(tab.items[1].background.mode, 'none');
    assert.deepEqual(tab.items[1].background.body, { path: '', opacity: 0.4 });
});

test('createTab and createTracker include normalized background defaults', () => {
    const tab = createTab('Status', '❤️');
    assert.deepEqual(tab.background, { path: '', opacity: 0.4 });

    const tracker = createTracker({ key: 'mood', label: 'Mood', prompt: 'Track mood.', type: 'text' });
    assert.deepEqual(tracker.background, {
        mode: 'none',
        card: { path: '', opacity: 0.4 },
        header: { path: '', opacity: 0.4 },
        body: { path: '', opacity: 0.4 },
    });
});

test('allIconPaths includes tab and tracker background images', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            background: { path: '/user/files/tab.png' },
            items: [{
                id: 'tr_1',
                key: 'mood',
                label: 'Mood',
                prompt: 'Track mood.',
                type: 'text',
                iconPath: '/user/files/icon.png',
                background: {
                    mode: 'split',
                    card: { path: '/user/files/card.png' },
                    header: { path: '/user/files/header.png' },
                    body: { path: '/user/files/body.png' },
                },
            }],
        }],
    });
    const paths = allIconPaths(settings).sort();
    assert.deepEqual(paths, [
        '/user/files/body.png',
        '/user/files/card.png',
        '/user/files/header.png',
        '/user/files/icon.png',
        '/user/files/tab.png',
    ]);
});

test('copyActiveProfile copies background settings without sharing the objects', () => {
    const settings = normalizeSettings({
        profiles: [{
            id: 'pr_1',
            name: 'Default',
            tabs: [{
                id: 'tab_1',
                name: 'Status',
                background: { path: '/user/files/tab.png', opacity: 0.6 },
                items: [{
                    id: 'tr_1',
                    key: 'mood',
                    label: 'Mood',
                    prompt: 'Track mood.',
                    type: 'text',
                    background: { mode: 'card', card: { path: '/user/files/card.png', opacity: 0.3 } },
                }],
            }],
        }],
        activeProfileId: 'pr_1',
    });
    const copy = copyActiveProfile(settings);
    assert.deepEqual(copy.tabs[0].background, { path: '/user/files/tab.png', opacity: 0.6 });
    assert.deepEqual(copy.tabs[0].items[0].background.card, { path: '/user/files/card.png', opacity: 0.3 });
    copy.tabs[0].background.opacity = 0.1;
    assert.equal(settings.profiles[0].tabs[0].background.opacity, 0.6);
});
