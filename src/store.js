import {
    REFERENCE_LAYOUT_WIDTH,
    legacyGridRectToPx,
    sanitizeLayoutWidth,
    sanitizeRect,
} from './layout.js';
import { cardBaseId, cleanSubjectName, subjectNameKey } from './subjects.js';
import {
    DEFAULT_BAR_COLOR,
    DEFAULT_BAR_MAX,
    DEFAULT_BAR_MIN,
    DEFAULT_SETTINGS,
    LEGACY_DEFAULT_KEEP_REPLIES,
    MAX_BARS,
    MAX_EMOJI_LENGTH,
    MAX_FIELDS,
    MAX_KEY_LENGTH,
    MAX_KEEP_REPLIES,
    MAX_LABEL_LENGTH,
    MAX_PROMPT_LENGTH,
    MAX_SUBJECTS,
    MAX_TAB_NAME_LENGTH,
    METER_COLORS,
    MODULE_NAME,
    SUBJECT_SOURCES,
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
 * Parses an optional positive whole number limit. Empty / null / invalid values mean "no limit".
 * @param {any} value
 * @param {number} max
 * @returns {number | null}
 */
function toOptionalLimit(value, max) {
    if (value === null || value === undefined || value === '') return null;
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num) || num < 1) return null;
    return Math.min(Math.max(Math.round(num), 1), max);
}

function normalizeBarDef(raw, usedKeys, defaults) {
    const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawLabel = typeof data.label === 'string' ? data.label.trim() : '';
    const label = (rawLabel || defaults.label).slice(0, MAX_LABEL_LENGTH);

    let key = isValidKey(data.key) ? data.key : slugify(label);
    key = makeUniqueKey(key, usedKeys);
    usedKeys.add(key);

    const min = toFiniteNumber(data.min, defaults.min);
    let max = toFiniteNumber(data.max, defaults.max);
    if (max <= min) max = min + DEFAULT_BAR_MAX;

    return {
        key,
        label,
        min,
        max,
        color: COLOR_PATTERN.test(data.color) ? data.color : defaults.color,
    };
}

/**
 * Normalizes the bars of a bar tracker, accepting the legacy subject layout
 * (`subject.main` + `subject.meters`) and the legacy number bar (`min`/`max`/`color`).
 * @param {any} raw
 * @returns {{ key: string, label: string, min: number, max: number, color: string }[]}
 */
export function normalizeBars(raw) {
    const rawType = raw?.type;
    const data = raw && typeof raw === 'object' ? raw : {};

    if (rawType === 'number') {
        const usedKeys = new Set();
        return [normalizeBarDef(
            { label: 'Value', min: data.min, max: data.max, color: data.color },
            usedKeys,
            { label: 'Value', min: DEFAULT_BAR_MIN, max: DEFAULT_BAR_MAX, color: COLOR_PATTERN.test(data.color) ? data.color : DEFAULT_BAR_COLOR },
        )];
    }

    const subjectCfg = data.subject && typeof data.subject === 'object' && !Array.isArray(data.subject) ? data.subject : null;
    const legacySubject = rawType === 'subject' || (rawType === 'bar' && !Array.isArray(data.bars) && subjectCfg && (subjectCfg.main || subjectCfg.meters));

    if (!legacySubject && Array.isArray(data.bars)) {
        const usedKeys = new Set();
        const bars = [];
        for (const [index, rawBar] of data.bars.entries()) {
            if (!rawBar || typeof rawBar !== 'object' || Array.isArray(rawBar)) continue;
            bars.push(normalizeBarDef(rawBar, usedKeys, {
                label: index === 0 ? 'Value' : `Bar ${index + 1}`,
                min: DEFAULT_BAR_MIN,
                max: index === 0 ? DEFAULT_BAR_MAX : 10,
                color: METER_COLORS[index % METER_COLORS.length],
            }));
            if (bars.length >= MAX_BARS) break;
        }
        if (bars.length > 0) return bars;
    }

    if (legacySubject && subjectCfg) {
        const usedKeys = new Set();
        const bars = [];
        bars.push(normalizeBarDef(subjectCfg.main, usedKeys, {
            label: 'Value',
            min: DEFAULT_BAR_MIN,
            max: DEFAULT_BAR_MAX,
            color: METER_COLORS[0],
        }));
        for (const rawMeter of Array.isArray(subjectCfg.meters) ? subjectCfg.meters : []) {
            if (!rawMeter || typeof rawMeter !== 'object' || Array.isArray(rawMeter)) continue;
            if (typeof rawMeter.label !== 'string' || !rawMeter.label.trim()) continue;
            bars.push(normalizeBarDef(rawMeter, usedKeys, {
                label: 'Bar',
                min: 0,
                max: 10,
                color: METER_COLORS[bars.length % METER_COLORS.length],
            }));
            if (bars.length >= MAX_BARS) break;
        }
        return bars;
    }

    const usedKeys = new Set();
    return [normalizeBarDef({}, usedKeys, {
        label: 'Value',
        min: DEFAULT_BAR_MIN,
        max: DEFAULT_BAR_MAX,
        color: DEFAULT_BAR_COLOR,
    })];
}

function cleanNames(rawNames) {
    const names = [];
    const seen = new Set();
    for (const rawName of Array.isArray(rawNames) ? rawNames : []) {
        const name = cleanSubjectName(rawName);
        if (!name) continue;
        const nameKey = subjectNameKey(name);
        if (!nameKey || seen.has(nameKey)) continue;
        seen.add(nameKey);
        names.push(name);
        if (names.length >= MAX_SUBJECTS) break;
    }
    return names;
}

/**
 * Normalizes the subject settings of a tracker. Legacy types are migrated:
 * number with a bar display becomes a single-value bar tracker, number values / text / prose become text,
 * old subject trackers become bar trackers with a fixed or dynamic subject list.
 * @param {any} raw
 * @param {'text' | 'bar'} type
 */
export function normalizeSubjectConfig(raw, type = 'bar') {
    const data = raw?.subject && typeof raw.subject === 'object' && !Array.isArray(raw.subject) ? raw.subject : {};
    const rawType = raw?.type;

    if (type !== 'bar') {
        return { source: 'single', names: [], keepReplies: null, maxSubjects: null };
    }

    const names = cleanNames(data.names);
    const legacySubject = rawType === 'subject' || (rawType === 'bar' && !Array.isArray(raw?.bars) && (data.main || data.meters));
    const legacyNumberBar = rawType === 'number';

    let source;
    if (legacyNumberBar) {
        source = 'single';
    } else if (legacySubject) {
        source = data.source === 'fixed' && names.length > 0 ? 'fixed' : 'dynamic';
    } else if (data.source === 'fixed') {
        source = names.length > 0 ? 'fixed' : 'dynamic';
    } else if (data.source === 'dynamic') {
        source = 'dynamic';
    } else {
        source = SUBJECT_SOURCES.includes(data.source) ? data.source : 'single';
    }

    let keepReplies;
    let maxSubjects;
    if (legacySubject) {
        keepReplies = Math.min(
            Math.max(Math.round(toFiniteNumber(data.keepReplies, LEGACY_DEFAULT_KEEP_REPLIES)), 1),
            MAX_KEEP_REPLIES,
        );
        maxSubjects = null;
    } else if (legacyNumberBar) {
        keepReplies = null;
        maxSubjects = null;
    } else {
        keepReplies = toOptionalLimit(data.keepReplies, MAX_KEEP_REPLIES);
        maxSubjects = toOptionalLimit(data.maxSubjects, MAX_SUBJECTS);
    }

    return {
        source,
        names: source === 'fixed' ? names : [],
        keepReplies,
        maxSubjects,
    };
}

/**
 * Normalizes the fields of a text tracker. A text tracker with one field writes a plain
 * string to the JSON block; with two or more fields it writes an object keyed by field keys.
 * Trackers from older versions (no `fields`) become one field named "Value".
 * @param {any} raw
 * @returns {{ key: string, label: string }[]}
 */
export function normalizeTextFields(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const usedKeys = new Set();
    const fields = [];

    if (Array.isArray(data.fields)) {
        for (const [index, rawField] of data.fields.entries()) {
            if (!rawField || typeof rawField !== 'object' || Array.isArray(rawField)) continue;
            const rawLabel = typeof rawField.label === 'string' ? rawField.label.trim() : '';
            const label = (rawLabel || (fields.length === 0 ? 'Value' : `Field ${fields.length + 1}`)).slice(0, MAX_LABEL_LENGTH);
            let key = isValidKey(rawField.key) ? rawField.key : slugify(label);
            key = makeUniqueKey(key, usedKeys);
            usedKeys.add(key);
            const emoji = typeof rawField.emoji === 'string' ? rawField.emoji.trim().slice(0, MAX_EMOJI_LENGTH) : '';
            const iconPath = typeof rawField.iconPath === 'string' ? rawField.iconPath : '';
            fields.push({
                key,
                label,
                emoji,
                iconPath: emoji ? '' : iconPath,
            });
            if (fields.length >= MAX_FIELDS) break;
        }
    }

    if (fields.length === 0) return [{ key: 'value', label: 'Value', emoji: '', iconPath: '' }];
    return fields;
}

/**
 * Normalizes one tracker object and returns the clean shape.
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

    /** @type {'text' | 'bar'} */
    let type;
    if (raw.type === 'bar' || raw.type === 'subject') type = 'bar';
    else if (raw.type === 'number') type = raw.display === 'bar' ? 'bar' : 'text';
    else type = 'text';
    if (!TRACKER_TYPES.includes(type)) type = 'text';

    let key = isValidKey(raw.key) ? raw.key : slugify(label);
    key = makeUniqueKey(key, usedKeys);
    usedKeys.add(key);

    return {
        id,
        key,
        label,
        prompt: typeof raw.prompt === 'string' ? raw.prompt.slice(0, MAX_PROMPT_LENGTH) : '',
        type,
        fields: type === 'text' ? normalizeTextFields(raw) : [],
        bars: type === 'bar' ? normalizeBars(raw) : [],
        subject: normalizeSubjectConfig(raw, type),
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
            layoutWidth: REFERENCE_LAYOUT_WIDTH,
        };

        const rawItems = Array.isArray(rawTab.items) ? rawTab.items : [];
        for (const rawItem of rawItems) {
            if (!rawItem || typeof rawItem !== 'object') continue;
            tab.items.push(normalizeTracker(rawItem, usedTrackerIds, usedKeys));
        }

        const rawLayout = rawTab.layout && typeof rawTab.layout === 'object' && !Array.isArray(rawTab.layout)
            ? rawTab.layout
            : {};
        // Layouts saved without a layoutWidth came from the old 6-column grid.
        const hasPixelLayout = Number.isFinite(Number(rawTab.layoutWidth)) && Number(rawTab.layoutWidth) > 0;
        tab.layoutWidth = hasPixelLayout
            ? sanitizeLayoutWidth(rawTab.layoutWidth)
            : REFERENCE_LAYOUT_WIDTH;
        const trackerIds = new Set(tab.items.map(item => item.id));
        tab.layout = {};
        for (const [cardId, rawRect] of Object.entries(rawLayout)) {
            if (!trackerIds.has(cardBaseId(cardId))) continue;
            const rect = hasPixelLayout ? sanitizeRect(rawRect) : legacyGridRectToPx(rawRect);
            if (rect) tab.layout[cardId] = rect;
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
        layoutWidth: REFERENCE_LAYOUT_WIDTH,
    };
}
