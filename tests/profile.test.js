import test from 'node:test';
import assert from 'node:assert/strict';

import {
    activeTabs,
    allIconPaths,
    allTrackers,
    characterLinkKey,
    characterMatchesLink,
    copyActiveProfile,
    createBlankProfile,
    deleteProfile,
    findProfileForCharacter,
    findTab,
    getActiveProfile,
    nextCopyProfileName,
    nextNewProfileName,
    normalizeSettings,
    profileNameExists,
    renameProfile,
} from '../src/store.js';

function sampleTab(id = 'tab_1', name = 'Status', trackerLabel = 'Hunger') {
    return {
        id,
        name,
        icon: '❤️',
        items: [{
            id: `tr_${id}`,
            key: 'hunger',
            label: trackerLabel,
            prompt: 'Track hunger',
            type: 'bar',
            bars: [{ key: 'value', label: 'Value', min: 0, max: 100 }],
            subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
            emoji: '🍖',
            iconPath: `/user/files/${id}.png`,
        }],
        layoutWidth: 414,
        layout: { [`tr_${id}`]: { x: 10, y: 20, w: 200, h: 150 } },
    };
}

test('legacy settings without profiles migrate into one Default profile', () => {
    const raw = { tabs: [sampleTab()], ui: { button: { x: 5, y: 6 }, buttonVisible: true } };
    const settings = normalizeSettings(raw);

    assert.equal(settings.profiles.length, 1);
    assert.equal(settings.profiles[0].name, 'Default');
    assert.equal(settings.activeProfileId, settings.profiles[0].id);
    assert.equal(settings.tabs, settings.profiles[0].tabs);
    assert.equal(settings.tabs[0].name, 'Status');
    assert.deepEqual(settings.tabs[0].layout, { tr_tab_1: { x: 10, y: 20, w: 200, h: 150 } });
    assert.equal(settings.tabs[0].layoutWidth, 414);
    assert.equal(settings.ui.button.x, 5);
    assert.equal(allTrackers(settings)[0].label, 'Hunger');
    assert.equal(findTab(settings, 'tab_1').name, 'Status');

    // The tabs getter is runtime-only; persisted JSON holds profiles only.
    const saved = JSON.parse(JSON.stringify(settings));
    assert.equal(saved.tabs, undefined);
    assert.equal(saved.profiles.length, 1);
    assert.equal(saved.activeProfileId, settings.activeProfileId);
});

test('empty settings always get one blank profile', () => {
    for (const input of [{}, { tabs: [] }, { profiles: [] }, null]) {
        const settings = normalizeSettings(input);
        assert.equal(settings.profiles.length, 1);
        assert.equal(settings.profiles[0].name, 'New Profile 1');
        assert.deepEqual(settings.profiles[0].tabs, []);
        assert.equal(settings.activeProfileId, settings.profiles[0].id);
        assert.deepEqual(settings.tabs, []);
    }
});

test('normalizeSettings keeps profiles separate, including copied ids and layouts', () => {
    const tabA = sampleTab('tab_same', 'World A', 'Hunger A');
    const tabB = sampleTab('tab_same', 'World B', 'Hunger B');
    const settings = normalizeSettings({
        activeProfileId: 'pr_b',
        profiles: [
            { id: 'pr_a', name: 'Alpha', tabs: [tabA] },
            { id: 'pr_b', name: 'Beta', tabs: [tabB, { id: 'tab_2', name: 'Extra', items: [] }] },
        ],
    });

    assert.equal(settings.profiles.length, 2);
    assert.equal(settings.activeProfileId, 'pr_b');
    assert.equal(getActiveProfile(settings).name, 'Beta');
    assert.deepEqual(activeTabs(settings).map(tab => tab.name), ['World B', 'Extra']);
    assert.equal(settings.profiles[0].tabs[0].items[0].label, 'Hunger A');
    assert.equal(settings.profiles[1].tabs[0].items[0].label, 'Hunger B');
    // Same tab/tracker ids are allowed in two profiles; layout references stay intact.
    assert.equal(settings.profiles[0].tabs[0].id, settings.profiles[1].tabs[0].id);
    assert.deepEqual(settings.profiles[0].tabs[0].layout, {
        tr_tab_same: { x: 10, y: 20, w: 200, h: 150 },
    });
    assert.deepEqual(settings.profiles[1].tabs[0].layout, {
        tr_tab_same: { x: 10, y: 20, w: 200, h: 150 },
    });

    // Unknown active id falls back to the first profile; duplicate profile ids are repaired.
    const fallback = normalizeSettings({
        activeProfileId: 'missing',
        profiles: [{ id: 'dup', name: 'One', tabs: [] }, { id: 'dup', name: 'Two', tabs: [] }],
    });
    assert.equal(fallback.activeProfileId, fallback.profiles[0].id);
    assert.notEqual(fallback.profiles[0].id, fallback.profiles[1].id);
});

test('createBlankProfile adds an empty profile with a unique New Profile N name', () => {
    const settings = normalizeSettings({ tabs: [sampleTab()] });
    const original = getActiveProfile(settings);

    const first = createBlankProfile(settings);
    assert.equal(first.name, 'New Profile 1');
    assert.deepEqual(first.tabs, []);
    assert.equal(settings.activeProfileId, first.id);
    assert.deepEqual(activeTabs(settings), []);
    assert.equal(settings.profiles[0], original);
    assert.equal(settings.profiles[0].tabs.length, 1);

    const second = createBlankProfile(settings);
    assert.equal(second.name, 'New Profile 2');
    assert.notEqual(first.id, second.id);
    assert.equal(new Set(settings.profiles.map(profile => profile.id)).size, 3);

    // Existing names are skipped.
    const named = normalizeSettings({
        profiles: [{ id: 'p1', name: 'New Profile 1', tabs: [] }, { id: 'p2', name: 'new profile 2', tabs: [] }],
    });
    assert.equal(nextNewProfileName(named.profiles), 'New Profile 3');
});

test('copyActiveProfile deep copies tabs, trackers and layout with Copy (x) names', () => {
    const settings = normalizeSettings({ tabs: [sampleTab()], activeProfileId: undefined });
    const source = getActiveProfile(settings);
    source.name = 'World';

    const copy1 = copyActiveProfile(settings);
    assert.equal(copy1.name, 'World Copy (1)');
    assert.notEqual(copy1.id, source.id);
    assert.equal(settings.activeProfileId, copy1.id);
    assert.deepEqual(copy1.tabs, source.tabs);
    assert.notEqual(copy1.tabs[0], source.tabs[0]);
    assert.notEqual(copy1.tabs[0].layout, source.tabs[0].layout);

    // Editing the copy does not touch the source.
    copy1.tabs[0].name = 'Changed';
    copy1.tabs[0].items[0].label = 'Changed Tracker';
    copy1.tabs[0].layout['tr_tab_1'].w = 300;
    assert.equal(source.tabs[0].name, 'Status');
    assert.equal(source.tabs[0].items[0].label, 'Hunger');
    assert.equal(source.tabs[0].layout.tr_tab_1.w, 200);

    // Copying the source again picks the next free number.
    settings.activeProfileId = source.id;
    const copy2 = copyActiveProfile(settings);
    assert.equal(copy2.name, 'World Copy (2)');

    // If a copy was renamed, its number is free again.
    renameProfile(settings, copy1.id, 'Renamed');
    settings.activeProfileId = source.id;
    const copy3 = copyActiveProfile(settings);
    assert.equal(copy3.name, 'World Copy (1)');

    // Names are compared case-insensitively.
    assert.equal(nextCopyProfileName([{ name: 'world copy (1)' }, { name: 'World Copy (3)' }], 'World'), 'World Copy (2)');
});

test('renameProfile validates names and profileNameExists ignores the renamed profile', () => {
    const settings = normalizeSettings({
        profiles: [
            { id: 'p1', name: 'One', tabs: [] },
            { id: 'p2', name: 'Two', tabs: [] },
        ],
    });
    assert.equal(profileNameExists(settings.profiles, 'one'), true);
    assert.equal(profileNameExists(settings.profiles, ' one ', 'p1'), false);
    assert.equal(profileNameExists(settings.profiles, 'new'), false);

    assert.equal(renameProfile(settings, 'p1', '  Renamed  '), true);
    assert.equal(settings.profiles[0].name, 'Renamed');
    assert.equal(renameProfile(settings, 'p1', '   '), false);
    assert.equal(settings.profiles[0].name, 'Renamed');
    assert.equal(renameProfile(settings, 'nope', 'X'), false);
    assert.equal(renameProfile(settings, 'p1', 'x'.repeat(100)), true);
    assert.equal(settings.profiles[0].name.length, 60);
});

test('deleteProfile removes the selected profile and selects a neighbour', () => {
    const settings = normalizeSettings({
        activeProfileId: 'p1',
        profiles: [
            { id: 'p1', name: 'One', tabs: [sampleTab()] },
            { id: 'p2', name: 'Two', tabs: [] },
            { id: 'p3', name: 'Three', tabs: [] },
        ],
    });

    const result = deleteProfile(settings, 'p1');
    assert.equal(result.removed.name, 'One');
    assert.equal(result.replacement, null);
    assert.deepEqual(settings.profiles.map(profile => profile.name), ['Two', 'Three']);
    assert.equal(settings.activeProfileId, 'p2');

    deleteProfile(settings, 'p2');
    assert.equal(settings.activeProfileId, 'p3');

    // Deleting a non-active profile keeps the active selection.
    settings.activeProfileId = 'p3';
    deleteProfile(settings, 'p3');
    assert.equal(settings.profiles.length, 1);
    assert.equal(settings.activeProfileId, settings.profiles[0].id);
});

test('deleting the last profile leaves a blank profile with a fresh New Profile N name', () => {
    const settings = normalizeSettings({ tabs: [sampleTab()] });
    const only = getActiveProfile(settings);
    only.name = 'Default';
    deleteProfile(settings, only.id);
    assert.equal(settings.profiles.length, 1);
    assert.notEqual(settings.profiles[0].id, only.id);
    assert.equal(settings.profiles[0].name, 'New Profile 1');
    assert.deepEqual(settings.profiles[0].tabs, []);
    assert.equal(settings.activeProfileId, settings.profiles[0].id);

    const blank = normalizeSettings({});
    const namedNew = getActiveProfile(blank);
    assert.equal(namedNew.name, 'New Profile 1');
    deleteProfile(blank, namedNew.id);
    assert.equal(blank.profiles.length, 1);
    assert.equal(blank.profiles[0].name, 'New Profile 2');
    assert.deepEqual(blank.profiles[0].tabs, []);
});

test('allIconPaths collects tracker and field icons across every profile once', () => {
    const settings = normalizeSettings({
        profiles: [
            {
                id: 'p1',
                name: 'One',
                tabs: [{
                    id: 't1',
                    name: 'T',
                    items: [{
                        id: 'a', key: 'a', label: 'A', type: 'text',
                        fields: [
                            { key: 'f1', label: 'F1', iconPath: '/user/files/shared.png' },
                            { key: 'f2', label: 'F2', emoji: '😀' },
                        ],
                        iconPath: '/user/files/tracker.png',
                    }],
                }],
            },
            {
                id: 'p2',
                name: 'Two',
                tabs: [{
                    id: 't1',
                    name: 'T',
                    items: [{
                        id: 'a', key: 'a', label: 'A', type: 'text',
                        fields: [{ key: 'f1', label: 'F1', iconPath: '/user/files/shared.png' }],
                        iconPath: '/user/files/other.png',
                    }],
                }],
            },
        ],
    });
    const paths = allIconPaths(settings).sort();
    assert.deepEqual(paths, ['/user/files/other.png', '/user/files/shared.png', '/user/files/tracker.png']);
});

test('normalizeSettings stores linked characters and keeps each card in one profile', () => {
    const settings = normalizeSettings({
        profiles: [
            {
                id: 'p1',
                name: 'RPG',
                tabs: [],
                characters: [
                    { avatar: 'hero.png', name: 'Hero' },
                    { avatar: 'hero.png', name: 'Hero' },
                    { avatar: 'none', name: 'Mage' },
                    { avatar: '', name: '' },
                    null,
                    'bad',
                ],
            },
            {
                id: 'p2',
                name: 'Slice of Life',
                tabs: [],
                characters: [
                    { avatar: 'hero.png', name: 'Hero' },
                    { avatar: 'neighbor.png', name: 'Neighbor' },
                ],
            },
        ],
    });

    // Duplicates and invalid entries are dropped; the first profile keeps a shared card.
    assert.deepEqual(settings.profiles[0].characters, [
        { avatar: 'hero.png', name: 'Hero' },
        { avatar: '', name: 'Mage' },
    ]);
    assert.deepEqual(settings.profiles[1].characters, [
        { avatar: 'neighbor.png', name: 'Neighbor' },
    ]);

    // Missing lists become empty arrays and survive JSON persistence.
    const fresh = normalizeSettings({});
    assert.deepEqual(fresh.profiles[0].characters, []);
    const saved = JSON.parse(JSON.stringify(fresh));
    assert.deepEqual(saved.profiles[0].characters, []);

    // A profile can hold at most 200 linked characters.
    const many = Array.from({ length: 230 }, (_, index) => ({ avatar: `c${index}.png`, name: `C${index}` }));
    const capped = normalizeSettings({ profiles: [{ id: 'p', name: 'P', tabs: [], characters: many }] });
    assert.equal(capped.profiles[0].characters.length, 200);
});

test('characterMatchesLink prefers avatars and findProfileForCharacter picks the linked profile', () => {
    assert.equal(characterMatchesLink({ avatar: 'a.png', name: 'A' }, { avatar: 'a.png', name: 'Renamed' }), true);
    assert.equal(characterMatchesLink({ avatar: 'a.png', name: 'A' }, { avatar: 'b.png', name: 'A' }), false);
    // Without an avatar on one side, the name decides (case-insensitive, trimmed).
    assert.equal(characterMatchesLink({ avatar: '', name: 'Mage' }, { avatar: 'x.png', name: ' mage ' }), true);
    assert.equal(characterMatchesLink({ avatar: '', name: 'Mage' }, { avatar: 'x.png', name: 'Other' }), false);
    assert.equal(characterMatchesLink({ avatar: 'a.png', name: 'A' }, null), false);
    assert.equal(characterLinkKey({ avatar: 'a.png', name: 'A' }), 'avatar:a.png');
    assert.equal(characterLinkKey({ avatar: 'none', name: 'Mage' }), 'name:mage');

    const settings = normalizeSettings({
        activeProfileId: 'p1',
        profiles: [
            { id: 'p1', name: 'RPG', tabs: [], characters: [{ avatar: 'hero.png', name: 'Hero' }] },
            { id: 'p2', name: 'Slice of Life', tabs: [], characters: [{ avatar: 'neighbor.png', name: 'Neighbor' }] },
        ],
    });
    assert.equal(findProfileForCharacter(settings, { avatar: 'hero.png', name: 'Hero' }).id, 'p1');
    assert.equal(findProfileForCharacter(settings, { avatar: 'neighbor.png', name: 'Neighbor' }).id, 'p2');
    assert.equal(findProfileForCharacter(settings, { avatar: 'stranger.png', name: 'Stranger' }), null);
    assert.equal(findProfileForCharacter(settings, null), null);
});

test('copying, creating and replacing profiles do not copy character links', () => {
    const settings = normalizeSettings({
        activeProfileId: 'p1',
        profiles: [{
            id: 'p1',
            name: 'RPG',
            tabs: [sampleTab()],
            characters: [{ avatar: 'hero.png', name: 'Hero' }],
        }],
    });

    const copy = copyActiveProfile(settings);
    assert.equal(copy.name, 'RPG Copy (1)');
    assert.deepEqual(copy.characters, []);
    assert.deepEqual(settings.profiles[0].characters, [{ avatar: 'hero.png', name: 'Hero' }]);

    settings.activeProfileId = 'p1';
    const blank = createBlankProfile(settings);
    assert.deepEqual(blank.characters, []);

    settings.activeProfileId = 'p1';
    deleteProfile(settings, 'p1');
    assert.equal(settings.profiles.length, 2);
    assert.equal(settings.profiles.some(profile => (profile.characters ?? []).length > 0), false);
});
