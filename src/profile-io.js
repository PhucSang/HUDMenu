/**
 * Pure helpers for exporting and importing Menu Profiles as JSON files.
 * The exported JSON holds a copy of one profile plus base64 data of every uploaded
 * icon / background image it references, so it can be imported on another device.
 */

export const PROFILE_EXPORT_FORMAT = 'hud-menu-profile';
export const PROFILE_EXPORT_VERSION = 1;

/**
 * Lists every uploaded image path referenced by a profile's tabs, trackers, fields,
 * Group items, Image blocks and backgrounds (insertion order, no duplicates).
 * @param {{ tabs?: any[] } | null | undefined} profile
 * @returns {string[]}
 */
export function collectProfileFilePaths(profile) {
    const paths = new Set();
    const add = value => {
        if (typeof value === 'string' && value) paths.add(value);
    };
    const tabs = Array.isArray(profile?.tabs) ? profile.tabs : [];
    for (const tab of tabs) {
        add(tab?.background?.path);
        for (const item of Array.isArray(tab?.items) ? tab.items : []) {
            add(item?.iconPath);
            add(item?.imagePath);
            add(item?.background?.card?.path);
            add(item?.background?.header?.path);
            add(item?.background?.body?.path);
            for (const field of Array.isArray(item?.fields) ? item.fields : []) add(field?.iconPath);
            for (const child of Array.isArray(item?.children) ? item.children : []) {
                add(child?.iconPath);
                add(child?.imagePath);
                for (const field of Array.isArray(child?.fields) ? child.fields : []) add(field?.iconPath);
            }
        }
    }
    return [...paths];
}

/**
 * Builds the JSON payload written by the Export button.
 * @param {{ name?: string, tabs?: any[], characters?: any[] }} profile
 * @param {Record<string, string>} [files] base64 data keyed by original file path
 * @param {string} [exportedAt] ISO timestamp
 */
export function buildProfileExport(profile, files = {}, exportedAt = new Date().toISOString()) {
    const tabs = Array.isArray(profile?.tabs) ? profile.tabs : [];
    const characters = Array.isArray(profile?.characters)
        ? profile.characters
            .filter(link => link && typeof link === 'object')
            .map(link => ({
                avatar: typeof link.avatar === 'string' ? link.avatar : '',
                name: typeof link.name === 'string' ? link.name : '',
            }))
            .filter(link => link.avatar || link.name)
        : [];
    const cleanFiles = {};
    const sourceFiles = files && typeof files === 'object' && !Array.isArray(files) ? files : {};
    for (const [path, data] of Object.entries(sourceFiles)) {
        if (typeof path !== 'string' || !path) continue;
        if (typeof data !== 'string' || !data) continue;
        cleanFiles[path] = data;
    }
    return {
        format: PROFILE_EXPORT_FORMAT,
        version: PROFILE_EXPORT_VERSION,
        exportedAt: typeof exportedAt === 'string' && exportedAt ? exportedAt : new Date().toISOString(),
        profile: {
            name: typeof profile?.name === 'string' && profile.name ? profile.name : 'Profile',
            tabs: JSON.parse(JSON.stringify(tabs)),
            characters,
        },
        files: cleanFiles,
    };
}

/**
 * Parses the text of a profile export file. Accepts the standard export wrapper
 * (`{ format, version, profile, files }`) and a raw profile object (`{ name, tabs }`).
 * @param {string} text
 * @returns {{ ok: true, profile: { name: string, tabs: any[], characters: any[] }, files: Record<string, string> } | { ok: false, error: string }}
 */
export function parseProfileImport(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        return { ok: false, error: 'The file is empty.' };
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { ok: false, error: 'This file is not valid JSON.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'This file is not a HUD Menu profile export.' };
    }

    const wrapped = parsed.format === PROFILE_EXPORT_FORMAT;
    if (wrapped && parsed.version !== undefined && parsed.version !== PROFILE_EXPORT_VERSION) {
        return { ok: false, error: 'This HUD Menu profile export uses an unsupported format version.' };
    }
    const rawProfile = wrapped ? parsed.profile : parsed;
    if (
        !rawProfile
        || typeof rawProfile !== 'object'
        || Array.isArray(rawProfile)
        || !Array.isArray(rawProfile.tabs)
    ) {
        return { ok: false, error: 'This file is not a HUD Menu profile export.' };
    }

    const rawFiles = wrapped && parsed.files && typeof parsed.files === 'object' && !Array.isArray(parsed.files)
        ? parsed.files
        : {};
    const files = {};
    for (const [path, data] of Object.entries(rawFiles)) {
        if (typeof path !== 'string' || !path) continue;
        if (typeof data !== 'string') continue;
        const base64 = data.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
        if (!base64) continue;
        files[path] = base64;
    }

    return {
        ok: true,
        profile: {
            name: typeof rawProfile.name === 'string' ? rawProfile.name : '',
            tabs: rawProfile.tabs,
            characters: Array.isArray(rawProfile.characters) ? rawProfile.characters : [],
        },
        files,
    };
}

/**
 * Replaces every image path found in `pathMap` inside a profile (tabs, trackers,
 * fields, Group item icons / images and background slots). Mutates and returns `profile`.
 * @param {any} profile
 * @param {Map<string, string>} pathMap old path -> new path
 */
export function remapProfileFilePaths(profile, pathMap) {
    if (!profile || typeof profile !== 'object' || !pathMap || typeof pathMap.get !== 'function') return profile;
    const remap = value => (typeof value === 'string' && pathMap.has(value) ? pathMap.get(value) : value);
    for (const tab of Array.isArray(profile.tabs) ? profile.tabs : []) {
        if (!tab || typeof tab !== 'object') continue;
        if (tab.background && typeof tab.background === 'object') tab.background.path = remap(tab.background.path);
        for (const item of Array.isArray(tab.items) ? tab.items : []) {
            if (!item || typeof item !== 'object') continue;
            if (typeof item.iconPath === 'string') item.iconPath = remap(item.iconPath);
            if (typeof item.imagePath === 'string') item.imagePath = remap(item.imagePath);
            if (item.background && typeof item.background === 'object') {
                for (const slot of ['card', 'header', 'body']) {
                    if (item.background[slot] && typeof item.background[slot] === 'object') {
                        item.background[slot].path = remap(item.background[slot].path);
                    }
                }
            }
            for (const field of Array.isArray(item.fields) ? item.fields : []) {
                if (field && typeof field.iconPath === 'string') field.iconPath = remap(field.iconPath);
            }
            for (const child of Array.isArray(item.children) ? item.children : []) {
                if (!child || typeof child !== 'object') continue;
                if (typeof child.iconPath === 'string') child.iconPath = remap(child.iconPath);
                if (typeof child.imagePath === 'string') child.imagePath = remap(child.imagePath);
                for (const field of Array.isArray(child.fields) ? child.fields : []) {
                    if (field && typeof field.iconPath === 'string') field.iconPath = remap(field.iconPath);
                }
            }
        }
    }
    return profile;
}

/**
 * Download file name for a profile export: `hud-menu-profile-<slug>.json`.
 * @param {string} name
 */
export function profileExportFileName(name) {
    const slug = String(name ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    return `hud-menu-profile-${slug || 'profile'}.json`;
}
