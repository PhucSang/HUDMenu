import {
    REFERENCE_LAYOUT_WIDTH,
    legacyGridRectToPx,
    sanitizeLayoutWidth,
    sanitizeRect,
} from './layout.js';
import { cardBaseId, cleanSubjectName, subjectNameKey } from './subjects.js';
import {
    BACKGROUND_MODES,
    DEFAULT_BACKGROUND_OPACITY,
    DEFAULT_AGENT_SCAN_DEPTH,
    DEFAULT_BAR_COLOR,
    DEFAULT_BAR_MAX,
    DEFAULT_BAR_MIN,
    DEFAULT_DELTA_DEPTH,
    DEFAULT_FONT_SIZE,
    DEFAULT_LIST_FIELDS,
    DEFAULT_SETTINGS,
    DEFAULT_TRACKING_METHOD,
    IMAGE_BORDERS,
    LEGACY_DEFAULT_KEEP_REPLIES,
    MAX_AGENT_PROMPT_LENGTH,
    MAX_AGENT_SCAN_DEPTH,
    MAX_BARS,
    MAX_DELTA_DEPTH,
    MAX_EMOJI_LENGTH,
    MAX_ENDPOINT_MODEL_LENGTH,
    MAX_ENDPOINT_NAME_LENGTH,
    MAX_ENDPOINT_URL_LENGTH,
    MAX_ENDPOINTS,
    MAX_FIELDS,
    MAX_FONT_SIZE,
    MAX_GROUP_ITEMS,
    MAX_KEY_LENGTH,
    MAX_KEEP_REPLIES,
    MAX_LABEL_LENGTH,
    MAX_PROFILE_NAME_LENGTH,
    MAX_PROMPT_LENGTH,
    MAX_SUBJECTS,
    MAX_TAB_NAME_LENGTH,
    MAX_UNIT_LENGTH,
    METER_COLORS,
    MIN_AGENT_SCAN_DEPTH,
    MIN_DELTA_DEPTH,
    MIN_FONT_SIZE,
    MODULE_NAME,
    SUBJECT_SOURCES,
    TRACKER_TYPES,
    TRACKING_METHODS,
} from './config.js';

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_CHARACTER_LINKS = 200;

/**
 * Stable key for a linked character: avatar filename when available, otherwise the name.
 * @param {{ avatar?: string, name?: string } | null | undefined} entry
 * @returns {string}
 */
export function characterLinkKey(entry) {
    const avatar = typeof entry?.avatar === 'string' ? entry.avatar.trim() : '';
    if (avatar && avatar !== 'none') return `avatar:${avatar}`;
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    return name ? `name:${name.toLowerCase()}` : '';
}

/**
 * Whether a saved character link points at the given character.
 * @param {{ avatar?: string, name?: string }} link
 * @param {{ avatar?: string, name?: string }} character
 */
export function characterMatchesLink(link, character) {
    const linkAvatar = typeof link?.avatar === 'string' ? link.avatar.trim() : '';
    const charAvatar = typeof character?.avatar === 'string' ? character.avatar.trim() : '';
    if (linkAvatar && linkAvatar !== 'none' && charAvatar && charAvatar !== 'none') {
        return linkAvatar === charAvatar;
    }
    const linkName = typeof link?.name === 'string' ? link.name.trim().toLowerCase() : '';
    const charName = typeof character?.name === 'string' ? character.name.trim().toLowerCase() : '';
    return Boolean(linkName && charName) && linkName === charName;
}

/**
 * Normalizes a profile's linked characters list: `[{ avatar, name }]`.
 * @param {any} rawLinks
 * @returns {{ avatar: string, name: string }[]}
 */
export function normalizeCharacterLinks(rawLinks) {
    const links = [];
    const seen = new Set();
    for (const raw of Array.isArray(rawLinks) ? rawLinks : []) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const rawAvatar = typeof raw.avatar === 'string' ? raw.avatar.trim().slice(0, 255) : '';
        const avatar = rawAvatar === 'none' ? '' : rawAvatar;
        const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : '';
        if (!avatar && !name) continue;
        const key = characterLinkKey({ avatar, name });
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ avatar, name });
        if (links.length >= MAX_CHARACTER_LINKS) break;
    }
    return links;
}

/**
 * Finds the profile linked to a character, if any.
 * @param {object} settings
 * @param {{ avatar?: string, name?: string } | null | undefined} character
 */
export function findProfileForCharacter(settings, character) {
    if (!character || typeof character !== 'object') return null;
    const profiles = Array.isArray(settings?.profiles) ? settings.profiles : [];
    for (const profile of profiles) {
        if ((profile.characters ?? []).some(link => characterMatchesLink(link, character))) return profile;
    }
    return null;
}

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

    const bar = {
        key,
        label,
        min,
        max,
        color: COLOR_PATTERN.test(data.color) ? data.color : defaults.color,
    };
    if (data.showDelta === true) bar.showDelta = true;
    return bar;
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

function normalizeFieldDefs(rawFields, fallbackDefs, allowShowDelta = true) {
    const usedKeys = new Set();
    const fields = [];

    if (Array.isArray(rawFields)) {
        for (const rawField of rawFields) {
            if (!rawField || typeof rawField !== 'object' || Array.isArray(rawField)) continue;
            const rawLabel = typeof rawField.label === 'string' ? rawField.label.trim() : '';
            const label = (rawLabel || (fields.length === 0 ? 'Value' : `Field ${fields.length + 1}`)).slice(0, MAX_LABEL_LENGTH);
            let key = isValidKey(rawField.key) ? rawField.key : slugify(label);
            key = makeUniqueKey(key, usedKeys);
            usedKeys.add(key);
            const emoji = typeof rawField.emoji === 'string' ? rawField.emoji.trim().slice(0, MAX_EMOJI_LENGTH) : '';
            const iconPath = typeof rawField.iconPath === 'string' ? rawField.iconPath : '';
            const field = {
                key,
                label,
                emoji,
                iconPath: emoji ? '' : iconPath,
            };
            if (allowShowDelta && rawField.showDelta === true) field.showDelta = true;
            fields.push(field);
            if (fields.length >= MAX_FIELDS) break;
        }
    }

    if (fields.length === 0) {
        return fallbackDefs.map(def => ({ key: def.key, label: def.label, emoji: '', iconPath: '' }));
    }
    return fields;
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
    return normalizeFieldDefs(data.fields, [{ key: 'value', label: 'Value' }], true);
}

/**
 * Normalizes the entry fields of a List tracker. The first field is shown as the summary
 * title and the remaining fields expand under it. A list without fields gets Title + Detail.
 * @param {any} raw
 * @returns {{ key: string, label: string, emoji: string, iconPath: string, showDelta?: boolean }[]}
 */
export function normalizeListFields(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    return normalizeFieldDefs(data.fields, DEFAULT_LIST_FIELDS, false);
}

/**
 * Normalizes the child items of a Group tracker. Every item is a Text, Value, List,
 * Progress bar or Image block without its own prompt; its key is unique inside the group.
 * @param {any} rawChildren
 */
export function normalizeGroupChildren(rawChildren) {
    const children = [];
    const usedKeys = new Set();

    for (const rawChild of Array.isArray(rawChildren) ? rawChildren : []) {
        if (!rawChild || typeof rawChild !== 'object' || Array.isArray(rawChild)) continue;
        const type = ['text', 'bar', 'value', 'list', 'image'].includes(rawChild.type) ? rawChild.type : '';
        if (!type) continue;

        const fallbackLabel = { bar: 'Bar', text: 'Text', value: 'Value', list: 'List', image: 'Image' }[type];
        const rawLabel = typeof rawChild.label === 'string' ? rawChild.label.trim() : '';
        const label = (rawLabel || fallbackLabel).slice(0, MAX_LABEL_LENGTH);
        let key = isValidKey(rawChild.key) ? rawChild.key : slugify(label);
        key = makeUniqueKey(key, usedKeys);
        usedKeys.add(key);

        const child = {
            key,
            label,
            type,
            fields: type === 'text' ? normalizeTextFields(rawChild) : type === 'list' ? normalizeListFields(rawChild) : [],
            bars: type === 'bar' ? normalizeBars(rawChild) : [],
            subject: normalizeSubjectConfig(rawChild, type),
            emoji: '',
            iconPath: '',
        };
        if (type === 'image') {
            // An Image item is decoration only: it has no value, no prompt and no icon of its own.
            child.imagePath = typeof rawChild.imagePath === 'string' ? rawChild.imagePath : '';
            child.imageBorder = IMAGE_BORDERS.includes(rawChild.imageBorder) ? rawChild.imageBorder : 'normal';
        } else {
            const emoji = typeof rawChild.emoji === 'string' ? rawChild.emoji.trim().slice(0, MAX_EMOJI_LENGTH) : '';
            child.emoji = emoji;
            child.iconPath = emoji ? '' : (typeof rawChild.iconPath === 'string' ? rawChild.iconPath : '');
            const fontSize = normalizeFontSize(rawChild.fontSize, null);
            if (fontSize !== null) child.fontSize = fontSize;
        }
        if (type === 'value') {
            child.unit = normalizeValueUnit(rawChild.unit);
            if (rawChild.showDelta === true) child.showDelta = true;
        }
        children.push(child);
        if (children.length >= MAX_GROUP_ITEMS) break;
    }

    return children;
}

/**
 * Normalizes the saved freeform layout of a Group card's items. Rectangles for items that
 * no longer exist (or are unusable) are dropped; an empty layout means default flow.
 * @param {any} raw
 * @param {object[]} [children] normalized Group children
 * @returns {{ width: number, items: Record<string, { x: number, y: number, w: number, h: number }> }}
 */
export function normalizeGroupLayout(raw, children = []) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const validKeys = new Set(
        (Array.isArray(children) ? children : [])
            .map(child => (child && typeof child.key === 'string' ? child.key : ''))
            .filter(Boolean),
    );
    const rawItems = source.items && typeof source.items === 'object' && !Array.isArray(source.items) ? source.items : {};
    const items = {};
    for (const [key, rawRect] of Object.entries(rawItems)) {
        if (!validKeys.has(key)) continue;
        const rect = sanitizeRect(rawRect);
        if (rect) items[key] = rect;
    }
    return { width: sanitizeLayoutWidth(source.width), items };
}

function normalizeBackgroundOpacity(value, fallback = DEFAULT_BACKGROUND_OPACITY) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.round(Math.min(1, Math.max(0, number)) * 100) / 100;
}

function normalizeBackgroundSlot(raw) {
    const slot = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
        path: typeof slot.path === 'string' ? slot.path : '',
        opacity: normalizeBackgroundOpacity(slot.opacity),
    };
}

/**
 * Normalizes a tracker's background image settings.
 * @param {any} raw
 */
export function normalizeTrackerBackground(raw) {
    const bg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const mode = BACKGROUND_MODES.includes(bg.mode) ? bg.mode : 'none';
    return {
        mode,
        card: normalizeBackgroundSlot(bg.card),
        header: normalizeBackgroundSlot(bg.header),
        body: normalizeBackgroundSlot(bg.body),
    };
}

/**
 * Normalizes a tab button's background image settings.
 * @param {any} raw
 */
export function normalizeTabBackground(raw) {
    return normalizeBackgroundSlot(raw);
}

/**
 * Normalizes the change-indicator scan depth of a tracker: number of latest AI replies
 * compared (2 = newest reply vs the one before it).
 * @param {any} raw
 * @returns {number}
 */
export function normalizeDeltaDepth(raw) {
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num)) return DEFAULT_DELTA_DEPTH;
    return Math.min(MAX_DELTA_DEPTH, Math.max(MIN_DELTA_DEPTH, Math.round(num)));
}

/**
 * Normalizes the display unit of a Value tracker (appended after the number on the HUD).
 * @param {any} raw
 * @returns {string}
 */
export function normalizeValueUnit(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/\s+/g, ' ').trim().slice(0, MAX_UNIT_LENGTH);
}

/**
 * Normalizes a font size percentage (100 = normal size).
 * Group items pass `fallback = null` so a missing value means "inherit from group".
 * @param {any} raw
 * @param {number | null} [fallback]
 * @returns {number | null}
 */
export function normalizeFontSize(raw, fallback = DEFAULT_FONT_SIZE) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(num)));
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

    /** @type {'text' | 'list' | 'bar' | 'group' | 'value' | 'image'} */
    let type;
    if (raw.type === 'group') type = 'group';
    else if (raw.type === 'list') type = 'list';
    else if (raw.type === 'value') type = 'value';
    else if (raw.type === 'image') type = 'image';
    else if (raw.type === 'bar' || raw.type === 'subject') type = 'bar';
    else if (raw.type === 'number') type = raw.display === 'bar' ? 'bar' : 'value';
    else type = 'text';
    if (!TRACKER_TYPES.includes(type)) type = 'text';

    let key = isValidKey(raw.key) ? raw.key : slugify(label);
    key = makeUniqueKey(key, usedKeys);
    usedKeys.add(key);

    const tracker = {
        id,
        key,
        label,
        prompt: typeof raw.prompt === 'string' ? raw.prompt.slice(0, MAX_PROMPT_LENGTH) : '',
        type,
        fields: type === 'text' ? normalizeTextFields(raw) : type === 'list' ? normalizeListFields(raw) : [],
        bars: type === 'bar' ? normalizeBars(raw) : [],
        subject: normalizeSubjectConfig(raw, type),
        children: type === 'group' ? normalizeGroupChildren(raw.children) : [],
        emoji: typeof raw.emoji === 'string' ? raw.emoji.slice(0, MAX_EMOJI_LENGTH) : '',
        iconPath: typeof raw.iconPath === 'string' ? raw.iconPath : '',
        iconShape: raw.iconShape === 'circle' ? 'circle' : 'default',
        background: normalizeTrackerBackground(raw.background),
        deltaDepth: normalizeDeltaDepth(raw.deltaDepth),
        fontSize: normalizeFontSize(raw.fontSize),
        hScroll: raw.hScroll === true,
        enabled: raw.enabled !== false,
    };
    if (type === 'value') {
        tracker.unit = normalizeValueUnit(raw.unit);
        if (raw.showDelta === true) tracker.showDelta = true;
    }
    if (type === 'image') {
        // An Image block is decoration only: no prompt, no value and no icon of its own.
        tracker.imagePath = typeof raw.imagePath === 'string' ? raw.imagePath : '';
        tracker.imageBorder = IMAGE_BORDERS.includes(raw.imageBorder) ? raw.imageBorder : 'normal';
        tracker.emoji = '';
        tracker.iconPath = '';
    }
    if (type === 'group') {
        const groupLayout = normalizeGroupLayout(raw.groupLayout, tracker.children);
        if (Object.keys(groupLayout.items).length > 0) tracker.groupLayout = groupLayout;
    }
    return tracker;
}

function normalizeTabs(rawTabs) {
    const tabs = [];
    const usedTabIds = new Set();
    const usedTrackerIds = new Set();
    const usedKeys = new Set();

    for (const rawTab of Array.isArray(rawTabs) ? rawTabs : []) {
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
            background: normalizeTabBackground(rawTab.background),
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

        tabs.push(tab);
    }

    return tabs;
}

/**
 * Repairs one custom API endpoint entry.
 * @param {any} raw
 * @param {Set<string>} usedIds
 * @param {number} index 0-based position, used for the default name
 * @returns {{ id: string, name: string, baseUrl: string, model: string }}
 */
function normalizeEndpointEntry(raw, usedIds, index) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    let id = typeof source.id === 'string' && source.id ? source.id.slice(0, 80) : uid('ep');
    while (usedIds.has(id)) id = uid('ep');
    usedIds.add(id);
    const rawName = typeof source.name === 'string' ? source.name.trim() : '';
    const baseUrl = typeof source.baseUrl === 'string'
        ? source.baseUrl.trim().slice(0, MAX_ENDPOINT_URL_LENGTH)
        : '';
    const model = typeof source.model === 'string'
        ? source.model.trim().slice(0, MAX_ENDPOINT_MODEL_LENGTH)
        : '';
    return {
        id,
        name: (rawName || `Endpoint ${index + 1}`).slice(0, MAX_ENDPOINT_NAME_LENGTH),
        baseUrl,
        model,
    };
}

/**
 * Normalizes the tracking settings: method, scan depth, tracker agent system prompt and
 * custom API endpoints. Mutates and returns `raw`.
 * @param {any} raw
 */
export function normalizeTracking(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const method = TRACKING_METHODS.includes(source.method) ? source.method : DEFAULT_TRACKING_METHOD;

    const scanRaw = typeof source.scanDepth === 'number' ? source.scanDepth : Number(source.scanDepth);
    const scanDepth = Number.isFinite(scanRaw)
        ? Math.min(MAX_AGENT_SCAN_DEPTH, Math.max(MIN_AGENT_SCAN_DEPTH, Math.round(scanRaw)))
        : DEFAULT_AGENT_SCAN_DEPTH;

    const systemPrompt = typeof source.systemPrompt === 'string'
        ? source.systemPrompt.slice(0, MAX_AGENT_PROMPT_LENGTH)
        : '';

    const endpoints = [];
    const usedIds = new Set();
    for (const entry of Array.isArray(source.endpoints) ? source.endpoints : []) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        endpoints.push(normalizeEndpointEntry(entry, usedIds, endpoints.length));
        if (endpoints.length >= MAX_ENDPOINTS) break;
    }

    let activeEndpointId = typeof source.activeEndpointId === 'string' ? source.activeEndpointId : null;
    if (!endpoints.some(endpoint => endpoint.id === activeEndpointId)) {
        activeEndpointId = endpoints[0]?.id ?? null;
    }

    return { method, scanDepth, systemPrompt, activeEndpointId, endpoints };
}

/**
 * Repairs stored settings so older or partial data keeps working. Mutates and returns `raw`.
 *
 * Settings hold `profiles[]` (each with its own tabs, trackers and layout) plus
 * `activeProfileId`. `settings.tabs` is exposed as a non-enumerable getter for the active
 * profile so the rest of the extension and saved JSON stay simple.
 * @param {any} raw
 */
export function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};

    raw.version = 2;

    if (!raw.ui || typeof raw.ui !== 'object') raw.ui = {};
    const button = raw.ui.button && typeof raw.ui.button === 'object' ? raw.ui.button : {};
    raw.ui.button = {
        x: Number.isFinite(button.x) ? button.x : null,
        y: Number.isFinite(button.y) ? button.y : null,
    };
    raw.ui.buttonVisible = raw.ui.buttonVisible !== false;

    raw.tracking = normalizeTracking(raw.tracking);

    const rawProfiles = Array.isArray(raw.profiles) ? raw.profiles : null;
    const profiles = [];
    const usedProfileIds = new Set();
    const claimedCharacters = [];

    if (rawProfiles) {
        for (const rawProfile of rawProfiles) {
            if (!rawProfile || typeof rawProfile !== 'object' || Array.isArray(rawProfile)) continue;
            let id = typeof rawProfile.id === 'string' && rawProfile.id ? rawProfile.id : uid('pr');
            while (usedProfileIds.has(id)) id = uid('pr');
            usedProfileIds.add(id);
            const rawName = typeof rawProfile.name === 'string' ? rawProfile.name.trim() : '';
            // A character card can be linked to only one profile; the first profile keeps it.
            const characters = normalizeCharacterLinks(rawProfile.characters).filter(link => {
                if (claimedCharacters.some(claimed => characterMatchesLink(claimed, link))) return false;
                claimedCharacters.push(link);
                return true;
            });
            profiles.push({
                id,
                name: (rawName || `Profile ${profiles.length + 1}`).slice(0, MAX_PROFILE_NAME_LENGTH),
                tabs: normalizeTabs(rawProfile.tabs),
                characters,
            });
        }
    }

    if (!rawProfiles) {
        // Settings from the single-layout version kept their tabs at the top level.
        const legacyTabs = normalizeTabs(raw.tabs);
        if (legacyTabs.length > 0) {
            let id = uid('pr');
            while (usedProfileIds.has(id)) id = uid('pr');
            profiles.push({ id, name: 'Default', tabs: legacyTabs, characters: [] });
        }
    }

    // There is always at least one profile, even if it is blank.
    if (profiles.length === 0) {
        profiles.push({ id: uid('pr'), name: 'New Profile 1', tabs: [], characters: [] });
    }

    raw.profiles = profiles;
    if (!profiles.some(profile => profile.id === raw.activeProfileId)) {
        raw.activeProfileId = profiles[0].id;
    }

    delete raw.tabs;
    Object.defineProperty(raw, 'tabs', {
        configurable: true,
        enumerable: false,
        get() {
            const profile = getActiveProfile(raw);
            return profile ? profile.tabs : [];
        },
    });

    return raw;
}

/**
 * Returns the profile currently selected in settings.
 * @param {object} settings
 */
export function getActiveProfile(settings) {
    const profiles = Array.isArray(settings?.profiles) ? settings.profiles : [];
    if (profiles.length === 0) return null;
    return profiles.find(profile => profile.id === settings.activeProfileId) ?? profiles[0];
}

/**
 * Tabs of the active profile.
 * @param {object} settings
 */
export function activeTabs(settings) {
    return getActiveProfile(settings)?.tabs ?? [];
}

/**
 * The custom API endpoint currently selected for the tracker agent, or null.
 * @param {object} settings
 * @returns {{ id: string, name: string, baseUrl: string, model: string } | null}
 */
export function getActiveEndpoint(settings) {
    const tracking = settings?.tracking;
    const endpoints = Array.isArray(tracking?.endpoints) ? tracking.endpoints : [];
    if (endpoints.length === 0) return null;
    return endpoints.find(endpoint => endpoint.id === tracking.activeEndpointId) ?? endpoints[0] ?? null;
}

/**
 * Adds a custom API endpoint and returns it. The first endpoint becomes the active one.
 * @param {object} settings
 * @param {{ name?: string, baseUrl?: string, model?: string }} [data]
 */
export function addEndpoint(settings, data = {}) {
    const tracking = settings.tracking;
    const usedIds = new Set(tracking.endpoints.map(endpoint => endpoint.id));
    const endpoint = normalizeEndpointEntry(data, usedIds, tracking.endpoints.length);
    tracking.endpoints.push(endpoint);
    if (!tracking.endpoints.some(item => item.id === tracking.activeEndpointId)) {
        tracking.activeEndpointId = endpoint.id;
    }
    return endpoint;
}

/**
 * Removes a custom API endpoint. Returns the removed endpoint, or null when it did not exist.
 * When the active endpoint is removed, the first remaining endpoint becomes active.
 * @param {object} settings
 * @param {string} endpointId
 */
export function deleteEndpoint(settings, endpointId) {
    const tracking = settings.tracking;
    const index = tracking.endpoints.findIndex(endpoint => endpoint.id === endpointId);
    if (index === -1) return null;
    const [removed] = tracking.endpoints.splice(index, 1);
    if (tracking.activeEndpointId === endpointId) {
        tracking.activeEndpointId = tracking.endpoints[0]?.id ?? null;
    }
    return removed;
}

function profileNamesLower(profiles, extraNames = []) {
    const used = new Set();
    for (const profile of profiles ?? []) {
        if (profile && typeof profile.name === 'string') used.add(profile.name.trim().toLowerCase());
    }
    for (const name of extraNames) {
        if (name) used.add(String(name).trim().toLowerCase());
    }
    return used;
}

/**
 * Checks whether another profile already uses this name (case-insensitive).
 * @param {object[]} profiles
 * @param {string} name
 * @param {string | null} excludeId
 */
export function profileNameExists(profiles, name, excludeId = null) {
    const key = String(name ?? '').trim().toLowerCase();
    if (!key) return false;
    return (profiles ?? []).some(profile =>
        profile && profile.id !== excludeId && String(profile.name ?? '').trim().toLowerCase() === key);
}

/**
 * First free "New Profile N" name.
 * @param {object[]} profiles
 * @param {string[]} [extraNames]
 */
export function nextNewProfileName(profiles, extraNames = []) {
    const used = profileNamesLower(profiles, extraNames);
    for (let i = 1; i < 100000; i++) {
        const name = `New Profile ${i}`;
        if (!used.has(name.toLowerCase())) return name;
    }
    return `New Profile ${Date.now()}`;
}

/**
 * First free "<source> Copy (N)" name.
 * @param {object[]} profiles
 * @param {string} sourceName
 */
export function nextCopyProfileName(profiles, sourceName) {
    const used = profileNamesLower(profiles);
    const base = String(sourceName ?? 'Profile').trim() || 'Profile';
    for (let i = 1; i < 100000; i++) {
        const name = `${base} Copy (${i})`;
        if (!used.has(name.toLowerCase())) return name;
    }
    return `${base} Copy (${Date.now()})`;
}

/**
 * Creates a blank profile and selects it.
 * @param {object} settings
 */
export function createBlankProfile(settings) {
    const profile = {
        id: uid('pr'),
        name: nextNewProfileName(settings.profiles),
        tabs: [],
        characters: [],
    };
    settings.profiles.push(profile);
    settings.activeProfileId = profile.id;
    return profile;
}

/**
 * Copies the active profile (tabs, trackers and layout) into a new profile and selects it.
 * @param {object} settings
 */
export function copyActiveProfile(settings) {
    const source = getActiveProfile(settings);
    if (!source) return null;
    // Character links are not copied: a character card belongs to at most one profile.
    const profile = {
        id: uid('pr'),
        name: nextCopyProfileName(settings.profiles, source.name),
        tabs: structuredClone(source.tabs),
        characters: [],
    };
    settings.profiles.push(profile);
    settings.activeProfileId = profile.id;
    return profile;
}

/**
 * First free name for an imported profile: keeps the original name when it is free,
 * otherwise appends " (Imported)" / " (Imported N)".
 * @param {object[]} profiles
 * @param {string} name
 */
export function nextImportedProfileName(profiles, name) {
    const used = profileNamesLower(profiles);
    const base = (String(name ?? '').trim().slice(0, MAX_PROFILE_NAME_LENGTH) || 'Imported Profile');
    if (!used.has(base.toLowerCase())) return base;
    for (let i = 1; i < 100000; i++) {
        const candidate = `${base} (Imported${i === 1 ? '' : ` ${i}`})`.slice(0, MAX_PROFILE_NAME_LENGTH);
        if (!used.has(candidate.toLowerCase())) return candidate;
    }
    return `Imported Profile ${Date.now()}`.slice(0, MAX_PROFILE_NAME_LENGTH);
}

/**
 * Adds an imported profile (already parsed from a JSON file) as a new profile and selects it.
 * Tabs and trackers are normalized like any other profile; character links that already
 * belong to another profile are dropped.
 * @param {object} settings
 * @param {{ name?: string, tabs?: any[], characters?: any[] }} rawProfile
 */
export function addImportedProfile(settings, rawProfile) {
    const source = rawProfile && typeof rawProfile === 'object' && !Array.isArray(rawProfile) ? rawProfile : {};
    const claimed = [];
    for (const profile of settings.profiles ?? []) {
        for (const link of Array.isArray(profile?.characters) ? profile.characters : []) claimed.push(link);
    }
    const characters = normalizeCharacterLinks(source.characters).filter(link => {
        if (claimed.some(existing => characterMatchesLink(existing, link))) return false;
        claimed.push(link);
        return true;
    });
    let id = uid('pr');
    while ((settings.profiles ?? []).some(profile => profile.id === id)) id = uid('pr');
    const profile = {
        id,
        name: nextImportedProfileName(settings.profiles, source.name),
        tabs: normalizeTabs(source.tabs),
        characters,
    };
    settings.profiles.push(profile);
    settings.activeProfileId = profile.id;
    return profile;
}

/**
 * Renames a profile. Returns false when the profile does not exist or the name is empty.
 * @param {object} settings
 * @param {string} profileId
 * @param {string} name
 */
export function renameProfile(settings, profileId, name) {
    const profile = (settings.profiles ?? []).find(item => item.id === profileId);
    if (!profile) return false;
    const clean = String(name ?? '').trim().slice(0, MAX_PROFILE_NAME_LENGTH);
    if (!clean) return false;
    profile.name = clean;
    return true;
}

/**
 * Deletes a profile. Deleting the last profile creates a blank one so one always exists.
 * @param {object} settings
 * @param {string} profileId
 */
export function deleteProfile(settings, profileId) {
    const index = (settings.profiles ?? []).findIndex(item => item.id === profileId);
    if (index === -1) return null;
    const [removed] = settings.profiles.splice(index, 1);
    let replacement = null;
    if (settings.profiles.length === 0) {
        replacement = {
            id: uid('pr'),
            name: nextNewProfileName([], [removed?.name]),
            tabs: [],
            characters: [],
        };
        settings.profiles.push(replacement);
    }
    if (!settings.profiles.some(profile => profile.id === settings.activeProfileId)) {
        const fallback = replacement
            ?? settings.profiles[Math.min(index, settings.profiles.length - 1)]
            ?? settings.profiles[0];
        settings.activeProfileId = fallback.id;
    }
    return { removed, replacement, activeProfile: getActiveProfile(settings) };
}

/**
 * Every uploaded icon file referenced by any profile (tracker icons, field icons, Group item
 * icons and Image blocks).
 * @param {object} settings
 */
export function allIconPaths(settings) {
    const paths = new Set();
    const profiles = Array.isArray(settings?.profiles)
        ? settings.profiles
        : [{ tabs: settings?.tabs ?? [] }];
    for (const profile of profiles) {
        for (const tab of profile?.tabs ?? []) {
            if (typeof tab?.background?.path === 'string' && tab.background.path) paths.add(tab.background.path);
            for (const item of tab?.items ?? []) {
                if (typeof item?.iconPath === 'string' && item.iconPath) paths.add(item.iconPath);
                for (const slot of ['card', 'header', 'body']) {
                    const bgPath = item?.background?.[slot]?.path;
                    if (typeof bgPath === 'string' && bgPath) paths.add(bgPath);
                }
                for (const field of Array.isArray(item?.fields) ? item.fields : []) {
                    if (typeof field?.iconPath === 'string' && field.iconPath) paths.add(field.iconPath);
                }
                if (typeof item?.imagePath === 'string' && item.imagePath) paths.add(item.imagePath);
                for (const child of Array.isArray(item?.children) ? item.children : []) {
                    if (typeof child?.iconPath === 'string' && child.iconPath) paths.add(child.iconPath);
                    if (typeof child?.imagePath === 'string' && child.imagePath) paths.add(child.imagePath);
                    for (const field of Array.isArray(child?.fields) ? child.fields : []) {
                        if (typeof field?.iconPath === 'string' && field.iconPath) paths.add(field.iconPath);
                    }
                }
            }
        }
    }
    return [...paths];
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
    for (const tab of activeTabs(settings)) {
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
    return activeTabs(settings).find(tab => tab.id === tabId) ?? null;
}

/**
 * @param {object} settings
 * @param {string} trackerId
 * @returns {{ tab: object, tracker: object, index: number } | null}
 */
export function findTracker(settings, trackerId) {
    for (const tab of activeTabs(settings)) {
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
        background: normalizeTabBackground(),
        items: [],
        layout: {},
        layoutWidth: REFERENCE_LAYOUT_WIDTH,
    };
}
