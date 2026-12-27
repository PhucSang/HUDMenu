import { sanitizeRect } from './layout.js';
import {
    DEFAULT_BAR_COLOR,
    DEFAULT_BAR_MAX,
    DEFAULT_BAR_MIN,
    DEFAULT_SETTINGS,
    DISPLAY_MODES,
    MAX_EMOJI_LENGTH,
    MAX_KEY_LENGTH,
    MAX_LABEL_LENGTH,
    MAX_PROMPT_LENGTH,
    MAX_TAB_NAME_LENGTH,
    MAX_UNIT_LENGTH,
    MODULE_NAME,
    TRACKER_TYPES,
} from './config.js';

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * Creates a short unique id such as `tr_a1b2c3d4`.
 * @param {string} prefix
 * @returns {string}
 */
export function uid(prefix = 'id') {
    let random;
    try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            random = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
        }
    } catch {
        random = undefined;
    }
    if (!random) {
        random = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
    }
    return `${prefix}_${random}`;
}

/**
 * Turns a display name into a valid JSON key candidate.
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
    const raw = String(text ?? '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, MAX_KEY_LENGTH - 4);
    if (!raw) return 'tracker';
    return /^[0-9]/.test(raw) ? `t_${raw}` : raw;
}

/**
 * @param {string} key
 * @returns {boolean}
 */
export function isValidKey(key) {
    return typeof key === 'string' && key.length <= MAX_KEY_LENGTH && KEY_PATTERN.test(key);
}

/**
 * Makes sure a key does not collide with already used keys.
 * @param {string} base
 * @param {Set<string> | string[]} taken
 * @returns {string}
 */
export function makeUniqueKey(base, taken) {
    const used = taken instanceof Set ? taken : new Set(taken ?? []);
    let candidate = isValidKey(base) ? base : slugify(base);
    if (!used.has(candidate)) return candidate;
    for (let i = 2; i < 10000; i++) {
        const suffix = `_${i}`;
        const next = `${candidate.slice(0, MAX_KEY_LENGTH - suffix.length)}${suffix}`;
        if (!used.has(next)) return next;
    }
    return `${candidate.slice(0, MAX_KEY_LENGTH - 9)}_${Date.now().toString(36).slice(-6)}`;
}

function toFiniteNumber(value, fallback) {
    const num = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(num) ? num : fallback;
}

/**
 * Normalizes one tracker object in place and returns it.
 * @param {object} raw
 * @param {Set<string>} usedIds
 * @param {Set<string>} usedKeys
 */
export function normalizeTracker(raw, usedIds = new Set(), usedKeys = new Set()) {
    let id = typeof raw.id === 'string' && raw.id ? raw.id : uid('tr');
    while (usedIds.has(id)) id = uid('tr');
    usedIds.add(id);

    const label = typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim().slice(0, MAX_LABEL_LENGTH)
        : 'Tracker';
    const type = TRACKER_TYPES.includes(raw.type) ? raw.type : 'number';
    const display = type === 'number' && DISPLAY_MODES.includes(raw.display) && raw.display === 'bar'
        ? 'bar'
        : 'value';

    const min = toFiniteNumber(raw.min, DEFAULT_BAR_MIN);
    let max = toFiniteNumber(raw.max, DEFAULT_BAR_MAX);
    if (max <= min) max = min + DEFAULT_BAR_MAX || min + 100;

    let key = isValidKey(raw.key) ? raw.key : slugify(label);
    key = makeUniqueKey(key, usedKeys);
    usedKeys.add(key);

    return {
        id,
        key,
        label,
        prompt: typeof raw.prompt === 'string' ? raw.prompt.slice(0, MAX_PROMPT_LENGTH) : '',
        type,
        display,
        min,
        max,
        unit: typeof raw.unit === 'string' ? raw.unit.slice(0, MAX_UNIT_LENGTH) : '',
        color: COLOR_PATTERN.test(raw.color) ? raw.color : DEFAULT_BAR_COLOR,
        emoji: typeof raw.emoji === 'string' ? raw.emoji.slice(0, MAX_EMOJI_LENGTH) : '',
        iconPath: typeof raw.iconPath === 'string' ? raw.iconPath : '',
        enabled: raw.enabled !== false,
    };
}

/**
 * Repairs stored settings so older or partial data keeps working. Mutates and returns `raw`.
 * @param {any} raw
 */
export function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};

    raw.version = 1;

    if (!raw.ui || typeof raw.ui !== 'object') raw.ui = {};
    const button = raw.ui.button && typeof raw.ui.button === 'object' ? raw.ui.button : {};
    raw.ui.button = {
        x: Number.isFinite(button.x) ? button.x : null,
        y: Number.isFinite(button.y) ? button.y : null,
    };
    raw.ui.buttonVisible = raw.ui.buttonVisible !== false;

    const rawTabs = Array.isArray(raw.tabs) ? raw.tabs : [];
    raw.tabs = [];

    const usedTabIds = new Set();
    const usedTrackerIds = new Set();
    const usedKeys = new Set();

    for (const rawTab of rawTabs) {
        if (!rawTab || typeof rawTab !== 'object') continue;

        let tabId = typeof rawTab.id === 'string' && rawTab.id ? rawTab.id : uid('tab');
        while (usedTabIds.has(tabId)) tabId = uid('tab');
        usedTabIds.add(tabId);

        const tab = {
            id: tabId,
            name: typeof rawTab.name === 'string' && rawTab.name.trim()
                ? rawTab.name.trim().slice(0, MAX_TAB_NAME_LENGTH)
                : 'Tab',
            icon: typeof rawTab.icon === 'string' ? rawTab.icon.slice(0, MAX_EMOJI_LENGTH) : '',
            items: [],
            layout: {},
        };

        const rawItems = Array.isArray(rawTab.items) ? rawTab.items : [];
        for (const rawItem of rawItems) {
            if (!rawItem || typeof rawItem !== 'object') continue;
            tab.items.push(normalizeTracker(rawItem, usedTrackerIds, usedKeys));
        }

        const rawLayout = rawTab.layout && typeof rawTab.layout === 'object' ? rawTab.layout : {};
        tab.layout = {};
        for (const tracker of tab.items) {
            const rect = sanitizeRect(rawLayout[tracker.id]);
            if (rect) tab.layout[tracker.id] = rect;
        }

        raw.tabs.push(tab);
    }

    return raw;
}

/**
 * Returns the settings object stored in SillyTavern's extensionSettings, creating and
 * normalizing it when needed.
 */
export function getSettings() {
    const context = SillyTavern.getContext();
    const store = context.extensionSettings;
    if (!store[MODULE_NAME] || typeof store[MODULE_NAME] !== 'object') {
        store[MODULE_NAME] = structuredClone(DEFAULT_SETTINGS);
    }
    return normalizeSettings(store[MODULE_NAME]);
}

export function saveSettings() {
    SillyTavern.getContext().saveSettingsDebounced();
}

/**
 * Flattens every tracker of every tab.
 * @param {object} settings
 * @returns {object[]}
 */
export function allTrackers(settings) {
    const result = [];
    for (const tab of settings?.tabs ?? []) {
        for (const item of tab.items ?? []) result.push(item);
    }
    return result;
}

/**
 * @param {object} settings
 * @param {string | null | undefined} tabId
 */
export function findTab(settings, tabId) {
    if (!tabId) return null;
    return (settings?.tabs ?? []).find(tab => tab.id === tabId) ?? null;
}

/**
 * @param {object} settings
 * @param {string} trackerId
 * @returns {{ tab: object, tracker: object, index: number } | null}
 */
export function findTracker(settings, trackerId) {
    for (const tab of settings?.tabs ?? []) {
        const index = (tab.items ?? []).findIndex(item => item.id === trackerId);
        if (index !== -1) return { tab, tracker: tab.items[index], index };
    }
    return null;
}

/**
 * Checks whether a key is free among every tracker (optionally excluding one tracker by id).
 * @param {object} settings
 * @param {string} key
 * @param {string | null} excludeTrackerId
 */
export function isKeyTaken(settings, key, excludeTrackerId = null) {
    return allTrackers(settings).some(item => item.id !== excludeTrackerId && item.key === key);
}

/**
 * Creates a tracker with safe defaults. The caller is responsible for key uniqueness.
 * @param {Partial<object>} data
 */
export function createTracker(data) {
    const usedIds = new Set();
    const usedKeys = new Set();
    return normalizeTracker({ ...data, id: data.id || uid('tr') }, usedIds, usedKeys);
}

/**
 * Creates an empty tab.
 * @param {string} name
 * @param {string} icon
 */
export function createTab(name, icon = '') {
    return {
        id: uid('tab'),
        name: String(name).trim().slice(0, MAX_TAB_NAME_LENGTH),
        icon: String(icon ?? '').slice(0, MAX_EMOJI_LENGTH),
        items: [],
        layout: {},
    };
}
