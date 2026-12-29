import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildProfileExport,
    collectProfileFilePaths,
    parseProfileImport,
    profileExportFileName,
    remapProfileFilePaths,
    PROFILE_EXPORT_FORMAT,
    PROFILE_EXPORT_VERSION,
} from '../src/profile-io.js';
import {
    addImportedProfile,
    getActiveProfile,
    nextImportedProfileName,
    normalizeSettings,
} from '../src/store.js';

function richProfile() {
    return {
        name: 'RPG',
        characters: [{ avatar: 'hero.png', name: 'Hero' }, { avatar: '', name: '' }],
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            background: { path: '/user/files/tab_bg.png', opacity: 0.5 },
            items: [
                {
                    id: 'tr_bar',
                    key: 'hp',
                    label: 'HP',
                    type: 'bar',
                    iconPath: '/user/files/icon_hp.png',
                    background: {
                        mode: 'card',
                        card: { path: '/user/files/card_bg.png', opacity: 0.4 },
                        header: { path: '', opacity: 1 },
                        body: { path: '', opacity: 1 },
                    },
                    bars: [{ key: 'value', label: 'Value', min: 0, max: 100 }],
                    fields: [{ key: 'note', label: 'Note', iconPath: '/user/files/field_a.png' }],
                },
                {
                    id: 'tr_group',
                    key: 'group',
                    label: 'Group',
                    type: 'group',
                    children: [
                        { key: 'mood', label: 'Mood', type: 'text' },
                        { key: 'quests', label: 'Quests', type: 'list', fields: [
                            { key: 'title', label: 'Title', iconPath: '/user/files/quest_icon.png' },
                        ] },
                    ],
                },
            ],
        }],
    };
}

test('collectProfileFilePaths gathers every uploaded image path once', () => {
    const profile = richProfile();
    profile.tabs[0].items[0].fields.push({ key: 'note2', label: 'Note 2', iconPath: '/user/files/field_a.png' });
    profile.tabs[0].items[0].background.body = { path: '/user/files/body_bg.png', opacity: 1 };
    const paths = collectProfileFilePaths(profile);
    assert.deepEqual(paths, [
        '/user/files/tab_bg.png',
        '/user/files/icon_hp.png',
        '/user/files/card_bg.png',
        '/user/files/body_bg.png',
        '/user/files/field_a.png',
        '/user/files/quest_icon.png',
    ]);
    assert.deepEqual(collectProfileFilePaths(null), []);
    assert.deepEqual(collectProfileFilePaths({ tabs: [{ items: [null, {}] }] }), []);
});

test('buildProfileExport wraps a profile copy with embedded files', () => {
    const profile = richProfile();
    const payload = buildProfileExport(profile, {
        '/user/files/icon_hp.png': 'AAAA',
        '/user/files/empty.png': '',
        '/user/files/not-a-string.png': 42,
        '': 'BBBB',
    }, '2026-01-02T03:04:05.000Z');
    assert.equal(payload.format, PROFILE_EXPORT_FORMAT);
    assert.equal(payload.version, PROFILE_EXPORT_VERSION);
    assert.equal(payload.exportedAt, '2026-01-02T03:04:05.000Z');
    assert.equal(payload.profile.name, 'RPG');
    // Blank character links are dropped from the export.
    assert.deepEqual(payload.profile.characters, [{ avatar: 'hero.png', name: 'Hero' }]);
    assert.deepEqual(payload.files, { '/user/files/icon_hp.png': 'AAAA' });
    // The export is a copy: mutating it does not touch the source profile.
    payload.profile.tabs[0].name = 'Changed';
    assert.equal(profile.tabs[0].name, 'Status');
});

test('buildProfileExport falls back to defaults for empty input', () => {
    const payload = buildProfileExport(null, null);
    assert.equal(payload.profile.name, 'Profile');
    assert.deepEqual(payload.profile.tabs, []);
    assert.deepEqual(payload.profile.characters, []);
    assert.deepEqual(payload.files, {});
    assert.equal(typeof payload.exportedAt, 'string');
});

test('parseProfileImport accepts the wrapper format and strips data URLs', () => {
    const text = JSON.stringify(buildProfileExport(richProfile(), {
        '/user/files/icon_hp.png': 'data:image/png;base64,QUJD',
        '/user/files/card_bg.png': 'REVG\n R0g=',
    }));
    const parsed = parseProfileImport(text);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.profile.name, 'RPG');
    assert.equal(parsed.profile.tabs.length, 1);
    assert.deepEqual(parsed.files, {
        '/user/files/icon_hp.png': 'QUJD',
        '/user/files/card_bg.png': 'REVGR0g=',
    });
});

test('parseProfileImport accepts a raw profile object without files', () => {
    const parsed = parseProfileImport(JSON.stringify({ name: 'Bare', tabs: [{ id: 't', name: 'T', items: [] }] }));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.profile.name, 'Bare');
    assert.deepEqual(parsed.files, {});
    assert.deepEqual(parsed.profile.characters, []);
});

test('parseProfileImport rejects malformed files with clear errors', () => {
    assert.deepEqual(parseProfileImport(''), { ok: false, error: 'The file is empty.' });
    assert.deepEqual(parseProfileImport('   '), { ok: false, error: 'The file is empty.' });
    assert.deepEqual(parseProfileImport('{oops'), { ok: false, error: 'This file is not valid JSON.' });
    assert.deepEqual(parseProfileImport('[]'), { ok: false, error: 'This file is not a HUD Menu profile export.' });
    assert.deepEqual(parseProfileImport('{"name":"X"}'), { ok: false, error: 'This file is not a HUD Menu profile export.' });
    assert.deepEqual(
        parseProfileImport(JSON.stringify({ format: 'other', profile: { tabs: [] } })),
        { ok: false, error: 'This file is not a HUD Menu profile export.' },
    );
    assert.deepEqual(
        parseProfileImport(JSON.stringify({ format: PROFILE_EXPORT_FORMAT, version: 99, profile: { tabs: [] } })),
        { ok: false, error: 'This HUD Menu profile export uses an unsupported format version.' },
    );
    assert.equal(parseProfileImport(null).ok, false);
});

test('remapProfileFilePaths rewrites paths in every image slot', () => {
    const profile = richProfile();
    const map = new Map([
        ['/user/files/tab_bg.png', '/user/files/new_tab.png'],
        ['/user/files/icon_hp.png', '/user/files/new_icon.png'],
        ['/user/files/card_bg.png', '/user/files/new_card.png'],
        ['/user/files/field_a.png', '/user/files/new_field.png'],
        ['/user/files/quest_icon.png', '/user/files/new_quest.png'],
    ]);
    remapProfileFilePaths(profile, map);
    const tab = profile.tabs[0];
    const bar = tab.items[0];
    assert.equal(tab.background.path, '/user/files/new_tab.png');
    assert.equal(bar.iconPath, '/user/files/new_icon.png');
    assert.equal(bar.background.card.path, '/user/files/new_card.png');
    assert.equal(bar.background.header.path, '');
    assert.equal(bar.fields[0].iconPath, '/user/files/new_field.png');
    assert.equal(tab.items[1].children[1].fields[0].iconPath, '/user/files/new_quest.png');
    // Unmapped paths are left untouched.
    assert.equal(remapProfileFilePaths(profile, new Map()), profile);
});

test('profileExportFileName produces a safe slug', () => {
    assert.equal(profileExportFileName('RPG'), 'hud-menu-profile-rpg.json');
    assert.equal(profileExportFileName('Hồ sơ Chính / 2'), 'hud-menu-profile-ho-so-chinh-2.json');
    assert.equal(profileExportFileName(''), 'hud-menu-profile-profile.json');
    assert.equal(profileExportFileName(null), 'hud-menu-profile-profile.json');
});

test('nextImportedProfileName avoids collisions', () => {
    const profiles = [{ name: 'RPG' }, { name: 'RPG (Imported)' }];
    assert.equal(nextImportedProfileName(profiles, 'Fantasy'), 'Fantasy');
    assert.equal(nextImportedProfileName(profiles, 'RPG'), 'RPG (Imported 2)');
    assert.equal(nextImportedProfileName([], ''), 'Imported Profile');
});

test('addImportedProfile normalizes tabs, selects it and drops conflicting character links', () => {
    const settings = normalizeSettings({
        activeProfileId: 'p1',
        profiles: [{ id: 'p1', name: 'RPG', tabs: [], characters: [{ avatar: 'hero.png', name: 'Hero' }] }],
    });
    const imported = addImportedProfile(settings, {
        name: 'RPG',
        characters: [{ avatar: 'hero.png', name: 'Hero' }, { avatar: 'ally.png', name: 'Ally' }],
        tabs: [{
            id: 'old_tab',
            name: 'Status',
            items: [{
                key: 'hp',
                label: 'HP',
                prompt: 'Track HP',
                type: 'value',
                value: 10,
                subject: { source: 'single' },
            }],
        }],
    });
    assert.equal(imported.name, 'RPG (Imported)');
    assert.equal(settings.activeProfileId, imported.id);
    assert.equal(getActiveProfile(settings).id, imported.id);
    assert.notEqual(imported.id, 'p1');
    assert.deepEqual(imported.characters, [{ avatar: 'ally.png', name: 'Ally' }]);
    assert.equal(imported.tabs.length, 1);
    assert.equal(imported.tabs[0].name, 'Status');
    assert.equal(imported.tabs[0].items[0].key, 'hp');
    assert.equal(imported.tabs[0].items[0].type, 'value');
});
