import {
    BACKGROUND_MODES,
    DEFAULT_AGENT_SCAN_DEPTH,
    DEFAULT_BACKGROUND_OPACITY,
    DEFAULT_BAR_COLOR,
    DEFAULT_BAR_MAX,
    DEFAULT_DELTA_DEPTH,
    DEFAULT_FONT_SIZE,
    DEFAULT_LIST_FIELDS,
    FONT_SIZE_OPTIONS,
    ICON_ACCEPT,
    MAX_AGENT_SCAN_DEPTH,
    MAX_BARS,
    MAX_DELTA_DEPTH,
    MAX_EMOJI_LENGTH,
    MAX_ENDPOINT_MODEL_LENGTH,
    MAX_ENDPOINT_NAME_LENGTH,
    MAX_ENDPOINT_URL_LENGTH,
    MAX_ENDPOINTS,
    MAX_FIELDS,
    MAX_GROUP_ITEMS,
    MAX_KEEP_REPLIES,
    MAX_LABEL_LENGTH,
    MAX_PROFILE_IMPORT_BYTES,
    MAX_PROFILE_NAME_LENGTH,
    MAX_SUBJECTS,
    MAX_TAB_NAME_LENGTH,
    MAX_UNIT_LENGTH,
    METER_COLORS,
    MIN_AGENT_SCAN_DEPTH,
    MIN_DELTA_DEPTH,
    MODULE_NAME,
    TRACKING_METHODS,
} from './config.js';
import {
    allIconPaths,
    addEndpoint,
    addImportedProfile,
    characterLinkKey,
    characterMatchesLink,
    copyActiveProfile,
    createBlankProfile,
    createTab,
    createTracker,
    deleteEndpoint,
    deleteProfile,
    findTab,
    findTracker,
    getActiveEndpoint,
    getActiveProfile,
    getSettings,
    isKeyTaken,
    isValidKey,
    normalizeCharacterLinks,
    normalizeFontSize,
    normalizeGroupChildren,
    normalizeGroupLayout,
    profileNameExists,
    renameProfile,
    saveSettings,
    slugify,
    uid,
} from './store.js';
import { DEFAULT_TRACKER_SYSTEM_PROMPT } from './prompt.js';
import { endpointHost, fetchEndpointModels, isValidEndpointUrl, normalizeEndpointUrl } from './agent.js';
import {
    ICON_CROP_MAX_ZOOM,
    backgroundCropOutputSize,
    deleteIconFile,
    openIconImage,
    prepareIconFile,
    readIconFile,
    renderCroppedIcon,
    renderCroppedImage,
    resolveIconCrop,
    uploadIconFile,
} from './icons.js';
import {
    buildProfileExport,
    collectProfileFilePaths,
    parseProfileImport,
    profileExportFileName,
    remapProfileFilePaths,
} from './profile-io.js';
import {
    CARD_GAP,
    MAX_CARD_HEIGHT,
    MIN_CARD_HEIGHT,
    MIN_CARD_WIDTH,
    REFERENCE_LAYOUT_WIDTH,
    canPlace,
    defaultSize,
    resolveLayout,
    sanitizeRect,
} from './layout.js';
import { cardBaseId, cleanSubjectName, subjectCardId, subjectNameKey } from './subjects.js';

const EMPTY_SNAPSHOT = { values: {}, warnings: {}, lastReplyStatus: 'no_reply', deltas: {} };
/** Title row (32px icon) and top/bottom padding of a split-background title block (12px + 8px). */
const SPLIT_HEAD_CONTENT_H = 32;
const SPLIT_HEAD_CHROME_H = 20;

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function formatNumber(value) {
    if (!Number.isFinite(value)) return '—';
    const rounded = Math.round(value * 100) / 100;
    return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/** Formats a Value tracker number, keeping decimals instead of rounding to 2 places. */
function formatValueNumber(value) {
    if (!Number.isFinite(value)) return '—';
    return value.toLocaleString('en-US', { maximumFractionDigits: 20 });
}

/** CSS scale factor for a saved font size percentage (100% -> 1). */
function fontScaleOf(value) {
    return normalizeFontSize(value) / 100;
}

/**
 * Fills a Font size <select>. Group items pass `allowDefault` so "Default" follows the group size;
 * a saved custom percentage outside the presets is kept as an extra option.
 */
function renderFontSizeOptions(select, value, options = {}) {
    if (!select) return;
    const allowDefault = options.allowDefault === true;
    const current = normalizeFontSize(value, null);
    select.replaceChildren();
    if (allowDefault) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = options.defaultLabel ?? 'Default (same as group)';
        select.append(option);
    }
    const sizes = [...FONT_SIZE_OPTIONS];
    if (current !== null && !sizes.includes(current)) {
        sizes.push(current);
        sizes.sort((a, b) => a - b);
    }
    for (const size of sizes) {
        const option = document.createElement('option');
        option.value = String(size);
        option.textContent = `${size}%`;
        select.append(option);
    }
    select.value = current === null ? '' : String(current);
}

function readFontSizeSelect(select, options = {}) {
    const raw = select?.value ?? '';
    if (options.allowDefault === true && raw === '') return null;
    return normalizeFontSize(raw);
}

function barsOf(tracker) {
    return (Array.isArray(tracker?.bars) ? tracker.bars : [])
        .filter(bar => bar && typeof bar === 'object' && typeof bar.key === 'string' && bar.key);
}

function fieldsOf(tracker) {
    const list = (Array.isArray(tracker?.fields) ? tracker.fields : [])
        .filter(field => field && typeof field === 'object' && typeof field.key === 'string' && field.key);
    return list.length > 0 ? list : [{ key: 'value', label: 'Value', emoji: '', iconPath: '' }];
}

function listFieldsOf(tracker) {
    const list = (Array.isArray(tracker?.fields) ? tracker.fields : [])
        .filter(field => field && typeof field === 'object' && typeof field.key === 'string' && field.key);
    return list.length > 0
        ? list
        : DEFAULT_LIST_FIELDS.map(field => ({ key: field.key, label: field.label, emoji: '', iconPath: '' }));
}

function groupChildrenOf(tracker) {
    return (Array.isArray(tracker?.children) ? tracker.children : [])
        .filter(child => child && typeof child === 'object' && typeof child.key === 'string' && child.key);
}

function fieldIconPathsOf(tracker) {
    const paths = [];
    for (const field of Array.isArray(tracker?.fields) ? tracker.fields : []) {
        if (field && typeof field.iconPath === 'string' && field.iconPath) paths.push(field.iconPath);
    }
    for (const child of groupChildrenOf(tracker)) {
        if (typeof child.iconPath === 'string' && child.iconPath) paths.push(child.iconPath);
        for (const field of Array.isArray(child.fields) ? child.fields : []) {
            if (field && typeof field.iconPath === 'string' && field.iconPath) paths.push(field.iconPath);
        }
    }
    return paths;
}

/** Uploaded Image block files of a tracker and its Group image items. */
function imagePathsOf(tracker) {
    const paths = [];
    if (typeof tracker?.imagePath === 'string' && tracker.imagePath) paths.push(tracker.imagePath);
    for (const child of groupChildrenOf(tracker)) {
        if (child.type === 'image' && typeof child.imagePath === 'string' && child.imagePath) paths.push(child.imagePath);
    }
    return paths;
}

function backgroundSlotPaths(background) {
    const paths = [];
    if (!background || typeof background !== 'object') return paths;
    for (const slot of ['card', 'header', 'body']) {
        const path = background?.[slot]?.path;
        if (typeof path === 'string' && path) paths.push(path);
    }
    return paths;
}

function backgroundPathsOf(tracker) {
    return backgroundSlotPaths(tracker?.background);
}

function iconPathsOf(tracker) {
    const paths = [];
    if (typeof tracker?.iconPath === 'string' && tracker.iconPath) paths.push(tracker.iconPath);
    paths.push(...fieldIconPathsOf(tracker));
    paths.push(...backgroundPathsOf(tracker));
    paths.push(...imagePathsOf(tracker));
    return paths;
}

function tabIconPathsOf(tab) {
    const paths = [];
    if (typeof tab?.background?.path === 'string' && tab.background.path) paths.push(tab.background.path);
    for (const item of Array.isArray(tab?.items) ? tab.items : []) paths.push(...iconPathsOf(item));
    return paths;
}

function backgroundOpacityValue(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return DEFAULT_BACKGROUND_OPACITY;
    return Math.min(1, Math.max(0, number));
}

function cssImageUrl(path) {
    const escaped = String(path).split('\\').join('\\\\').split('"').join('\\"');
    return `url("${escaped}")`;
}

function subjectSourceOf(tracker) {
    const source = tracker?.subject?.source;
    return source === 'fixed' || source === 'dynamic' ? source : 'single';
}

function trackerSummary(tracker) {
    if (tracker.type === 'group') {
        const children = groupChildrenOf(tracker);
        const counts = { text: 0, value: 0, list: 0, bar: 0, image: 0 };
        for (const child of children) {
            if (child.type === 'bar') counts.bar++;
            else if (child.type === 'value') counts.value++;
            else if (child.type === 'list') counts.list++;
            else if (child.type === 'image') counts.image++;
            else counts.text++;
        }
        const parts = [];
        if (counts.text > 0) parts.push(`${counts.text} text`);
        if (counts.value > 0) parts.push(`${counts.value} value${counts.value === 1 ? '' : 's'}`);
        if (counts.list > 0) parts.push(`${counts.list} list${counts.list === 1 ? '' : 's'}`);
        if (counts.bar > 0) parts.push(`${counts.bar} bar${counts.bar === 1 ? '' : 's'}`);
        if (counts.image > 0) parts.push(`${counts.image} image${counts.image === 1 ? '' : 's'}`);
        const suffix = parts.length > 0 ? ` (${parts.join(', ')})` : '';
        return `Group · ${tracker.key} · ${children.length} item${children.length === 1 ? '' : 's'}${suffix}`;
    }
    if (tracker.type === 'bar') {
        const count = barsOf(tracker).length;
        const barsText = `${count} bar${count === 1 ? '' : 's'}`;
        const source = subjectSourceOf(tracker);
        if (source === 'fixed') {
            const names = tracker.subject?.names?.length ?? 0;
            return `Progress bar · ${tracker.key} · ${barsText} · fixed (${names})`;
        }
        if (source === 'dynamic') {
            const cfg = tracker.subject ?? {};
            const limits = [];
            if (Number.isFinite(cfg.maxSubjects)) limits.push(`max ${cfg.maxSubjects}`);
            if (Number.isFinite(cfg.keepReplies)) limits.push(`keep ${cfg.keepReplies}`);
            const suffix = limits.length > 0 ? ` (${limits.join(', ')})` : '';
            return `Progress bar · ${tracker.key} · ${barsText} · from story${suffix}`;
        }
        return `Progress bar · ${tracker.key} · ${barsText}`;
    }
    if (tracker.type === 'list') {
        const count = listFieldsOf(tracker).length;
        return `List · ${tracker.key} · ${count} field${count === 1 ? '' : 's'}`;
    }
    if (tracker.type === 'value') {
        const unit = typeof tracker.unit === 'string' ? tracker.unit.trim() : '';
        return `Value · ${tracker.key}${unit ? ` · ${unit}` : ''}`;
    }
    if (tracker.type === 'image') {
        return `Image · ${tracker.key}${tracker.imageBorder === 'round' ? ' · round' : ''}`;
    }
    const fields = fieldsOf(tracker).length;
    return fields > 1 ? `Text · ${tracker.key} · ${fields} fields` : `Text · ${tracker.key}`;
}

/**
 * Creates the HUD user interface mounted on the template root element.
 * @param {HTMLElement} root Element containing templates/hud.html markup.
 * @param {{
 *   getSnapshot?: () => { values: Record<string, any>, warnings: Record<string, 'missing' | 'invalid'>, lastReplyStatus: string },
 *   requestRecompute?: () => void,
 *   onTrackersChanged?: () => void,
 * }} [options]
 */
export function createHudUI(root, options = {}) {
    const byId = (id) => root.querySelector(`#${id}`);
    const make = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined && text !== null) element.textContent = text;
        return element;
    };
    const makeIcon = (className) => {
        const element = document.createElement('i');
        element.className = className;
        element.setAttribute('aria-hidden', 'true');
        return element;
    };
    const setHidden = (element, hidden) => {
        if (element) element.classList.toggle('hud-menu-hidden', Boolean(hidden));
    };

    let snapshot = EMPTY_SNAPSHOT;
    let snapshotJson = '';
    let view = 'main';
    let activeTabId = null;
    let editingTabId = null;
    let sheet = null;
    let confirmResolve = null;
    let profileRenamingId = null;
    let characterSheetOpen = false;
    let characterQuery = '';
    let suppressClick = false;
    let drag = null;
    let layoutEditing = false;
    let layoutDrag = null;
    let crop = null;
    let tabBgDraft = null;
    let endpointEditingId = null;
    const tabBoxCache = new Map();
    const cardBoxCache = new Map();
    const expandedListEntries = new Set();
    let initialized = false;
    const cleanupFns = [];

    function notify(type, message) {
        const toastr = globalThis.toastr;
        if (toastr && typeof toastr[type] === 'function') {
            try {
                toastr[type](message);
            } catch {
                // Notifications are optional.
            }
        }
    }

    function showError(element, message) {
        if (!element) return;
        element.textContent = message;
        setHidden(element, !message);
    }

    function commitTrackerChange() {
        saveSettings();
        options.onTrackersChanged?.();
        options.requestRecompute?.();
    }

    /**
     * Deletes uploaded icon files that no profile references anymore.
     * @param {string[]} paths
     */
    function releaseIconPaths(paths) {
        const candidates = (paths ?? []).filter(Boolean);
        if (candidates.length === 0) return;
        const stillUsed = new Set(allIconPaths(getSettings()));
        for (const path of new Set(candidates)) {
            if (!stillUsed.has(path)) deleteIconFile(path);
        }
    }

    function isOpen() {
        const overlay = byId('hud_menu_overlay');
        return Boolean(overlay) && !overlay.classList.contains('hud-menu-hidden');
    }

    /* ---------- Icons and cards ---------- */

    function appendIcon(container, tracker, defaultIconClass) {
        container.replaceChildren();
        container.classList.toggle('hud-menu-icon-circle', tracker?.iconShape === 'circle');
        if (tracker.iconPath) {
            const img = document.createElement('img');
            img.src = tracker.iconPath;
            img.alt = '';
            img.loading = 'lazy';
            img.className = 'hud-menu-icon-img';
            container.append(img);
            return;
        }
        if (tracker.emoji) {
            container.append(document.createTextNode(tracker.emoji));
            return;
        }
        container.append(makeIcon(defaultIconClass));
    }

    function createCardValue() {
        const valueEl = make('div', 'hud-menu-card-value');
        const bg = make('div', 'hud-menu-card-value-bg');
        bg.setAttribute('aria-hidden', 'true');
        const scrollEl = make('div', 'hud-menu-card-value-scroll');
        valueEl.append(bg, scrollEl);
        return { valueEl, bg, scrollEl };
    }

    function makeDeltaBadge(delta) {
        if (typeof delta !== 'number' || !Number.isFinite(delta)) return null;
        const rounded = Math.round(delta * 1e6) / 1e6;
        if (!Number.isFinite(rounded) || rounded === 0) return null;
        const up = rounded > 0;
        const amount = formatValueNumber(Math.abs(rounded));
        const badge = make('span', `hud-menu-delta ${up ? 'is-up' : 'is-down'}`);
        badge.textContent = `${up ? '↑' : '↓'} ${up ? '+' : '-'}${amount}`;
        badge.setAttribute('aria-label', `${up ? 'Increased' : 'Decreased'} by ${amount}`);
        return badge;
    }

    function trackerDeltaOf(tracker) {
        return snapshot.deltas?.[tracker.key] ?? null;
    }

    /**
     * Builds the big number row of a Value tracker or Value group item:
     * number (or placeholder), optional display unit and optional change badge.
     */
    function buildValueRow(value, unit, delta = null) {
        const hasValue = typeof value === 'number' && Number.isFinite(value);
        const row = make('div', 'hud-menu-value-row');
        row.append(make(
            'div',
            `hud-menu-value-number${hasValue ? '' : ' hud-menu-placeholder'}`,
            hasValue ? formatValueNumber(value) : '—',
        ));
        if (hasValue && unit) row.append(make('div', 'hud-menu-value-unit', unit));
        const badge = makeDeltaBadge(delta);
        if (badge) row.append(badge);
        return { row, hasValue };
    }

    function buildTextFieldRows(fields, fieldValues, deltaState = null) {
        const wrap = make('div', 'hud-menu-text-fields');
        for (const field of fields) {
            const row = make('div', 'hud-menu-text-field');
            const label = make('div', 'hud-menu-text-field-label');
            if (field.iconPath) {
                const img = document.createElement('img');
                img.src = field.iconPath;
                img.alt = '';
                img.loading = 'lazy';
                img.className = 'hud-menu-text-field-icon hud-menu-icon-img';
                label.append(img);
            } else if (field.emoji) {
                label.append(make('span', 'hud-menu-text-field-icon', field.emoji));
            }
            label.append(make('span', 'hud-menu-text-field-label-text', field.label));
            row.append(label);
            const value = fieldValues[field.key];
            const hasFieldValue = typeof value === 'string' && value.length > 0;
            const valueRow = make('div', 'hud-menu-text-field-value-row');
            valueRow.append(make(
                'div',
                `hud-menu-text-field-value${hasFieldValue ? '' : ' hud-menu-placeholder'}`,
                hasFieldValue ? value : '—',
            ));
            if (field.showDelta === true) {
                const delta = fields.length > 1 ? deltaState?.fields?.[field.key] : deltaState?.value;
                const badge = makeDeltaBadge(delta);
                if (badge) valueRow.append(badge);
            }
            row.append(valueRow);
            wrap.append(row);
        }
        return wrap;
    }

    function buildTextCard(tracker) {
        const card = make('article', 'hud-menu-card');
        card.dataset.trackerId = tracker.id;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-align-left');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        const fields = fieldsOf(tracker);
        const rawValue = Object.hasOwn(snapshot.values ?? {}, tracker.key) ? snapshot.values[tracker.key] : null;
        const warning = snapshot.warnings?.[tracker.key];
        const deltaState = trackerDeltaOf(tracker);
        const { valueEl, scrollEl } = createCardValue();
        let hasValue = false;

        if (fields.length > 1) {
            const fieldValues = rawValue?.fields && typeof rawValue.fields === 'object' ? rawValue.fields : {};
            hasValue = fields.some(field => typeof fieldValues[field.key] === 'string' && fieldValues[field.key].length > 0);
            scrollEl.append(buildTextFieldRows(fields, fieldValues, deltaState));
        } else {
            hasValue = typeof rawValue === 'string' && rawValue.length > 0;
            const textRow = make('div', 'hud-menu-text-row');
            textRow.append(make(
                'div',
                `hud-menu-text${hasValue ? '' : ' hud-menu-placeholder'}`,
                hasValue ? rawValue : '—',
            ));
            if (fields[0]?.showDelta === true) {
                const badge = makeDeltaBadge(deltaState?.value);
                if (badge) textRow.append(badge);
            }
            scrollEl.append(textRow);
        }
        card.append(valueEl);

        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, hasValue));
        }

        appendResizeGrip(card);
        return card;
    }

    function buildSingleBarCard(tracker) {
        const card = make('article', 'hud-menu-card');
        card.dataset.trackerId = tracker.id;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-chart-simple');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        const bars = barsOf(tracker);
        const state = snapshot.values?.[tracker.key];
        const values = state?.bars ?? {};
        const warning = snapshot.warnings?.[tracker.key];
        const deltaState = trackerDeltaOf(tracker);
        const hasValue = bars.some(bar => typeof values[bar.key] === 'number' && Number.isFinite(values[bar.key]));

        const { valueEl, scrollEl } = createCardValue();
        if (bars.length <= 1) {
            const bar = bars[0] ?? { key: 'value', label: 'Value', min: 0, max: 100, color: DEFAULT_BAR_COLOR };
            const rawValue = values[bar.key];
            const hasBarValue = typeof rawValue === 'number' && Number.isFinite(rawValue);
            const span = bar.max - bar.min;
            const percent = hasBarValue && span > 0 ? clamp(((rawValue - bar.min) / span) * 100, 0, 100) : 0;

            const row = make('div', 'hud-menu-bar-row');
            const valueGroup = make('div', 'hud-menu-bar-value-group');
            valueGroup.append(make(
                'div',
                `hud-menu-number${hasBarValue ? '' : ' hud-menu-placeholder'}`,
                hasBarValue ? formatNumber(rawValue) : '—',
            ));
            if (bar.showDelta === true) {
                const badge = makeDeltaBadge(deltaState?.bars?.[bar.key]);
                if (badge) valueGroup.append(badge);
            }
            row.append(valueGroup);
            if (hasBarValue) {
                row.append(make('div', 'hud-menu-range', `/ ${formatNumber(bar.max)}`));
            }

            const barEl = make('div', 'hud-menu-bar');
            const fill = make('div', 'hud-menu-bar-fill');
            fill.style.width = `${percent}%`;
            fill.style.background = bar.color;
            barEl.append(fill);

            scrollEl.append(row, barEl);
        } else {
            const barsEl = make('div', 'hud-menu-subject-bars');
            bars.forEach((bar, index) => barsEl.append(buildMeterRow(
                bar,
                values[bar.key],
                index === 0,
                bar.label,
                bar.showDelta === true ? deltaState?.bars?.[bar.key] : null,
            )));
            scrollEl.append(barsEl);
        }
        card.append(valueEl);

        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, hasValue));
        }

        appendResizeGrip(card);
        return card;
    }

    function appendGroupItemIcon(container, child) {
        if (child?.iconPath) {
            const img = document.createElement('img');
            img.src = child.iconPath;
            img.alt = '';
            img.loading = 'lazy';
            img.className = 'hud-menu-group-item-icon hud-menu-icon-img';
            container.append(img);
        } else if (child?.emoji) {
            container.append(make('span', 'hud-menu-group-item-icon', child.emoji));
        }
    }

    function buildGroupItemTitle(child) {
        const title = make('div', 'hud-menu-group-item-title');
        appendGroupItemIcon(title, child);
        title.append(make('span', 'hud-menu-group-item-title-text', child.label));
        return title;
    }

    function buildGroupTextItem(child, value, deltaState = null) {
        const item = make('div', 'hud-menu-group-item');
        const fields = fieldsOf(child);
        if (fields.length > 1) {
            item.append(buildGroupItemTitle(child));
            const fieldValues = value?.fields && typeof value.fields === 'object' ? value.fields : {};
            item.append(buildTextFieldRows(fields, fieldValues, deltaState));
        } else {
            const singleField = {
                key: 'value',
                label: child.label,
                emoji: typeof child.emoji === 'string' ? child.emoji : '',
                iconPath: typeof child.iconPath === 'string' ? child.iconPath : '',
            };
            if (fields[0]?.showDelta === true) singleField.showDelta = true;
            item.append(buildTextFieldRows(
                [singleField],
                { value: typeof value === 'string' ? value : null },
                deltaState,
            ));
        }
        return item;
    }

    function buildGroupImageItem(child) {
        const item = make(
            'div',
            `hud-menu-group-item hud-menu-group-image-item ${child.imageBorder === 'round' ? 'is-round' : 'is-normal'}`,
        );
        if (child.imagePath) {
            const img = document.createElement('img');
            img.src = child.imagePath;
            img.alt = '';
            img.loading = 'lazy';
            img.className = 'hud-menu-image-fill';
            item.append(img);
        } else {
            const empty = make('div', 'hud-menu-image-empty');
            empty.append(makeIcon('fa-solid fa-image'));
            item.append(empty);
        }
        return item;
    }

    function buildGroupValueItem(child, value, deltaState = null) {
        const item = make('div', 'hud-menu-group-item');
        item.append(buildGroupItemTitle(child));
        const unit = typeof child.unit === 'string' ? child.unit : '';
        const { row } = buildValueRow(
            value,
            unit,
            child.showDelta === true ? deltaState?.value : null,
        );
        item.append(row);
        return item;
    }

    function buildGroupBarItem(child, value, deltaState = null) {
        const item = make('div', 'hud-menu-group-item');
        const bars = barsOf(child);
        const source = subjectSourceOf(child);

        if (source === 'single') {
            const values = value?.bars ?? {};
            if (bars.length <= 1) {
                const bar = bars[0] ?? { key: 'value', label: child.label, min: 0, max: 100, color: DEFAULT_BAR_COLOR };
                item.append(buildMeterRow(
                    bar,
                    values[bar.key],
                    true,
                    child.label,
                    bar.showDelta === true ? deltaState?.bars?.[bar.key] : null,
                    child,
                ));
            } else {
                item.append(buildGroupItemTitle(child));
                const wrap = make('div', 'hud-menu-subject-bars');
                bars.forEach((bar, index) => wrap.append(buildMeterRow(
                    bar,
                    values[bar.key],
                    index === 0,
                    bar.label,
                    bar.showDelta === true ? deltaState?.bars?.[bar.key] : null,
                )));
                item.append(wrap);
            }
            return item;
        }

        item.append(buildGroupItemTitle(child));
        const subjects = Array.isArray(value?.subjects) ? value.subjects : [];
        if (subjects.length === 0) {
            item.append(make('div', 'hud-menu-subject-empty-text', 'No subjects yet. They appear here as soon as the AI reports them.'));
            return item;
        }
        const wrap = make('div', 'hud-menu-group-subjects');
        for (const subject of subjects) {
            const block = make('div', 'hud-menu-group-subject-block');
            block.append(make('div', 'hud-menu-group-subject-name', subject.name));
            const barsWrap = make('div', 'hud-menu-subject-bars');
            const subjectDelta = deltaState?.subjects?.[subject.key];
            bars.forEach((bar, index) => barsWrap.append(buildMeterRow(
                bar,
                subject.values?.[bar.key],
                index === 0,
                bar.label,
                bar.showDelta === true ? subjectDelta?.[bar.key] : null,
            )));
            block.append(barsWrap);
            wrap.append(block);
        }
        item.append(wrap);
        return item;
    }

    function groupHasValue(tracker, childValues) {
        for (const child of groupChildrenOf(tracker)) {
            if (child.type === 'image') continue;
            const value = childValues?.[child.key];
            if (child.type === 'bar') {
                if (subjectSourceOf(child) === 'single') {
                    const bars = barsOf(child);
                    const values = value?.bars ?? {};
                    if (bars.some(bar => typeof values[bar.key] === 'number' && Number.isFinite(values[bar.key]))) return true;
                } else {
                    const subjects = Array.isArray(value?.subjects) ? value.subjects : [];
                    if (subjects.some(subject =>
                        Object.values(subject.values ?? {}).some(num => typeof num === 'number' && Number.isFinite(num)))) {
                        return true;
                    }
                }
                continue;
            }
            if (child.type === 'value') {
                if (typeof value === 'number' && Number.isFinite(value)) return true;
                continue;
            }
            if (child.type === 'list') {
                const entries = Array.isArray(value?.entries) ? value.entries : [];
                const listFields = listFieldsOf(child);
                if (entries.some(entry => listFields.some(field =>
                    typeof entry?.[field.key] === 'string' && entry[field.key].trim() !== ''))) {
                    return true;
                }
                continue;
            }
            const fields = fieldsOf(child);
            if (fields.length > 1) {
                const fieldValues = value?.fields && typeof value.fields === 'object' ? value.fields : {};
                if (fields.some(field => typeof fieldValues[field.key] === 'string' && fieldValues[field.key].length > 0)) return true;
            } else if (typeof value === 'string' && value.length > 0) {
                return true;
            }
        }
        return false;
    }

    function buildGroupCard(tracker) {
        const card = make('article', 'hud-menu-card');
        card.dataset.trackerId = tracker.id;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-layer-group');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        const { valueEl, scrollEl } = createCardValue();
        const list = make('div', 'hud-menu-group-list');
        const children = groupChildrenOf(tracker);
        const state = snapshot.values?.[tracker.key];
        const childValues = state?.children ?? {};
        const childDeltas = trackerDeltaOf(tracker)?.children ?? {};

        if (children.length === 0) {
            list.append(make('div', 'hud-menu-subject-empty-text', 'No items in this group yet.'));
        } else {
            for (const child of children) {
                const childValue = childValues[child.key];
                let item;
                if (child.type === 'bar') item = buildGroupBarItem(child, childValue, childDeltas[child.key] ?? null);
                else if (child.type === 'value') item = buildGroupValueItem(child, childValue, childDeltas[child.key] ?? null);
                else if (child.type === 'list') item = buildGroupListItem(tracker, child, childValue);
                else if (child.type === 'image') item = buildGroupImageItem(child);
                else item = buildGroupTextItem(child, childValue, childDeltas[child.key] ?? null);
                item.dataset.childKey = child.key;
                if (Number.isFinite(child.fontSize)) {
                    item.style.setProperty('--hud-font-scale', String(fontScaleOf(child.fontSize)));
                }
                if (layoutEditing) item.append(make('div', 'hud-menu-group-resize'));
                list.append(item);
            }
        }
        scrollEl.append(list);
        card.append(valueEl);

        const warning = snapshot.warnings?.[tracker.key];
        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, groupHasValue(tracker, childValues)));
        }
        appendResizeGrip(card);
        return card;
    }

    function listEntryIdentity(scopeKey, titleKey, entry, counts) {
        const title = String(entry?.[titleKey] ?? '').trim().toLowerCase();
        const base = `${scopeKey}::${title}`;
        const seen = counts.get(base) ?? 0;
        counts.set(base, seen + 1);
        return `${base}::${seen}`;
    }

    /**
     * Renders the collapsible summary entries shared by List trackers and List items
     * inside a Group. `scopeKey` keeps expanded state separate per tracker / group item.
     */
    function buildListEntries(scopeKey, fields, entries) {
        const titleField = fields[0];
        const detailFields = fields.slice(1);
        const listEl = make('div', 'hud-menu-list-entries');

        if (entries.length === 0) {
            listEl.append(make('div', 'hud-menu-subject-empty-text', 'No entries yet.'));
            return listEl;
        }

        const identityCounts = new Map();
        for (const rawEntry of entries) {
            const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry) ? rawEntry : {};
            const key = listEntryIdentity(scopeKey, titleField.key, entry, identityCounts);
            const expanded = expandedListEntries.has(key);
            const entryEl = make('div', `hud-menu-list-entry${expanded ? ' is-expanded' : ''}`);
            const titleText = typeof entry[titleField.key] === 'string' ? entry[titleField.key].trim() : '';
            const hasTitle = titleText.length > 0;

            const titleWrap = make('span', 'hud-menu-list-title-wrap');
            if (titleField.iconPath) {
                const img = document.createElement('img');
                img.src = titleField.iconPath;
                img.alt = '';
                img.loading = 'lazy';
                img.className = 'hud-menu-list-title-icon hud-menu-icon-img';
                titleWrap.append(img);
            } else if (titleField.emoji) {
                titleWrap.append(make('span', 'hud-menu-list-title-icon', titleField.emoji));
            }
            titleWrap.append(make(
                'span',
                `hud-menu-list-title${hasTitle ? '' : ' hud-menu-placeholder'}`,
                hasTitle ? titleText : 'Untitled',
            ));

            if (detailFields.length === 0) {
                const summary = make('div', 'hud-menu-list-summary is-static');
                summary.append(titleWrap);
                entryEl.append(summary);
            } else {
                const button = make('button', 'hud-menu-list-summary interactable');
                button.type = 'button';
                button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
                button.append(titleWrap, makeIcon('fa-solid fa-chevron-down hud-menu-list-chevron'));
                const detail = make('div', 'hud-menu-list-detail');
                detail.append(buildTextFieldRows(detailFields, entry, null));
                button.addEventListener('click', () => {
                    if (layoutEditing) return;
                    const next = !entryEl.classList.contains('is-expanded');
                    entryEl.classList.toggle('is-expanded', next);
                    button.setAttribute('aria-expanded', next ? 'true' : 'false');
                    if (next) expandedListEntries.add(key);
                    else expandedListEntries.delete(key);
                });
                entryEl.append(button, detail);
            }
            listEl.append(entryEl);
        }
        return listEl;
    }

    function buildGroupListItem(tracker, child, value) {
        const item = make('div', 'hud-menu-group-item');
        item.append(buildGroupItemTitle(child));
        const fields = listFieldsOf(child);
        const entries = Array.isArray(value?.entries) ? value.entries : [];
        item.append(buildListEntries(`${tracker.key}::${child.key}`, fields, entries));
        return item;
    }

    function buildListCard(tracker) {
        const card = make('article', 'hud-menu-card');
        card.dataset.trackerId = tracker.id;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-list');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        const fields = listFieldsOf(tracker);
        const rawState = snapshot.values?.[tracker.key];
        const entries = Array.isArray(rawState?.entries) ? rawState.entries : [];
        const warning = snapshot.warnings?.[tracker.key];
        const { valueEl, scrollEl } = createCardValue();
        scrollEl.append(buildListEntries(tracker.key, fields, entries));
        card.append(valueEl);

        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, entries.length > 0));
        }
        appendResizeGrip(card);
        return card;
    }

    function buildValueCard(tracker) {
        const card = make('article', 'hud-menu-card');
        card.dataset.trackerId = tracker.id;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-hashtag');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        const rawValue = snapshot.values?.[tracker.key];
        const hasValue = typeof rawValue === 'number' && Number.isFinite(rawValue);
        const unit = typeof tracker.unit === 'string' ? tracker.unit : '';
        const warning = snapshot.warnings?.[tracker.key];
        const { valueEl, scrollEl } = createCardValue();
        const { row } = buildValueRow(
            rawValue,
            unit,
            tracker.showDelta === true ? trackerDeltaOf(tracker)?.value : null,
        );
        scrollEl.append(row);
        card.append(valueEl);

        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, hasValue));
        }
        appendResizeGrip(card);
        return card;
    }

    function buildImageCard(tracker) {
        const card = make(
            'article',
            `hud-menu-card hud-menu-image-card ${tracker.imageBorder === 'round' ? 'hud-menu-image-round' : 'hud-menu-image-normal'}`,
        );
        card.dataset.trackerId = tracker.id;
        if (tracker.imagePath) {
            const img = document.createElement('img');
            img.src = tracker.imagePath;
            img.alt = '';
            img.loading = 'lazy';
            img.className = 'hud-menu-image-fill';
            card.append(img);
        } else {
            const empty = make('div', 'hud-menu-image-empty');
            empty.append(makeIcon('fa-solid fa-image'));
            card.append(empty);
        }
        appendResizeGrip(card);
        return card;
    }

    function applyTrackerBackground(card, background) {
        const mode = background?.mode;
        if (mode === 'card') {
            const path = background.card?.path;
            if (!path) return;
            card.classList.add('hud-menu-card-has-bg');
            card.style.setProperty('--hud-card-bg', cssImageUrl(path));
            card.style.setProperty('--hud-card-bg-opacity', String(backgroundOpacityValue(background.card.opacity)));
            return;
        }
        if (mode !== 'split') return;
        const head = card.querySelector('.hud-menu-card-head');
        const headerPath = background.header?.path;
        const bodyPath = background.body?.path;
        if (headerPath || bodyPath) card.classList.add('hud-menu-card-bg-split');
        if (head && headerPath) {
            head.classList.add('hud-menu-has-bg');
            head.style.setProperty('--hud-part-bg', cssImageUrl(headerPath));
            head.style.setProperty('--hud-part-bg-opacity', String(backgroundOpacityValue(background.header.opacity)));
        }
        const valueBg = card.querySelector('.hud-menu-card-value-bg');
        if (valueBg && bodyPath) {
            valueBg.classList.add('is-visible');
            valueBg.style.backgroundImage = cssImageUrl(bodyPath);
            valueBg.style.opacity = String(backgroundOpacityValue(background.body.opacity));
        }
    }

    function buildWarningElement(warning, hasValue) {
        const warnEl = make('div', 'hud-menu-card-warn');
        warnEl.append(makeIcon('fa-solid fa-triangle-exclamation'));
        let text;
        if (warning === 'invalid') {
            text = hasValue ? 'Invalid value in last reply — showing previous value' : 'Invalid value in last reply';
        } else {
            text = hasValue ? 'Not updated in last reply — showing previous value' : 'Not updated in last reply';
        }
        warnEl.append(document.createTextNode(text));
        return warnEl;
    }

    function appendResizeGrip(card) {
        const resizeGrip = make('div', 'hud-menu-resize');
        resizeGrip.dataset.resize = '1';
        resizeGrip.setAttribute('aria-hidden', 'true');
        card.append(resizeGrip);
    }

    function buildMeterRow(bar, value, isMain, displayLabel = bar.label, delta = null, iconSource = null) {
        const block = make('div', `hud-menu-meter${isMain ? ' is-main' : ''}`);
        const head = make('div', 'hud-menu-meter-head');
        const hasValue = typeof value === 'number' && Number.isFinite(value);
        const valueGroup = make('div', 'hud-menu-meter-value-group');
        valueGroup.append(make(
            'span',
            `hud-menu-meter-value${hasValue ? '' : ' hud-menu-placeholder'}`,
            hasValue ? `${formatNumber(value)} / ${formatNumber(bar.max)}` : `— / ${formatNumber(bar.max)}`,
        ));
        if (bar.showDelta === true) {
            const badge = makeDeltaBadge(delta);
            if (badge) valueGroup.append(badge);
        }
        const labelEl = make('span', 'hud-menu-meter-label');
        if (iconSource) appendGroupItemIcon(labelEl, iconSource);
        labelEl.append(make('span', 'hud-menu-meter-label-text', displayLabel));
        head.append(labelEl, valueGroup);

        const span = bar.max - bar.min;
        const percent = hasValue && span > 0 ? clamp(((value - bar.min) / span) * 100, 0, 100) : 0;
        const barEl = make('div', `hud-menu-bar${isMain ? '' : ' hud-menu-bar-thin'}`);
        const fill = make('div', 'hud-menu-bar-fill');
        fill.style.width = `${percent}%`;
        fill.style.background = bar.color;
        barEl.append(fill);

        block.append(head, barEl);
        return block;
    }

    function buildBarSubjectCard(item) {
        const { tracker, subject } = item;
        const card = make('article', 'hud-menu-card hud-menu-subject-card');
        card.dataset.trackerId = item.id;
        card.dataset.subjectKey = subject.key;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-user');
        head.append(icon, make('div', 'hud-menu-card-label', subject.name));
        card.append(head);

        const bars = barsOf(tracker);
        const values = subject.values ?? {};
        const subjectDelta = trackerDeltaOf(tracker)?.subjects?.[subject.key] ?? null;
        const { valueEl, scrollEl } = createCardValue();
        const barsEl = make('div', 'hud-menu-subject-bars');
        if (bars.length === 0) {
            barsEl.append(make('div', 'hud-menu-subject-empty-text', 'No bars configured.'));
        } else {
            bars.forEach((bar, index) => barsEl.append(buildMeterRow(
                bar,
                values[bar.key],
                index === 0,
                bar.label,
                bar.showDelta === true ? subjectDelta?.[bar.key] : null,
            )));
        }
        scrollEl.append(barsEl);
        card.append(valueEl);

        const warning = snapshot.warnings?.[tracker.key];
        if (item.showWarning && warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, Boolean(item.hasValue)));
        }
        appendResizeGrip(card);
        return card;
    }

    function buildBarEmptyCard(tracker) {
        const card = make('article', 'hud-menu-card hud-menu-subject-empty-card');
        card.dataset.trackerId = `${tracker.id}::__empty`;

        const head = make('div', 'hud-menu-card-head');
        const icon = make('div', 'hud-menu-card-icon');
        appendIcon(icon, tracker, 'fa-solid fa-users');
        head.append(icon, make('div', 'hud-menu-card-label', tracker.label));
        card.append(head);

        card.append(make('div', 'hud-menu-subject-empty-text', 'No subjects yet. They appear here as soon as the AI reports them.'));

        const warning = snapshot.warnings?.[tracker.key];
        if (warning && snapshot.lastReplyStatus !== 'no_reply') {
            card.append(buildWarningElement(warning, false));
        }
        appendResizeGrip(card);
        return card;
    }

    function renderEmpty(title, text, buttonLabel, onClick) {
        const wrap = make('div', 'hud-menu-empty');
        wrap.append(make('h3', 'hud-menu-empty-title', title), make('p', 'hud-menu-empty-text', text));
        if (buttonLabel && onClick) {
            const button = make('button', 'hud-menu-btn interactable', buttonLabel);
            button.type = 'button';
            button.addEventListener('click', onClick);
            wrap.append(button);
        }
        return wrap;
    }

    function getActiveTab() {
        const settings = getSettings();
        let tab = findTab(settings, activeTabId);
        if (!tab && settings.tabs.length > 0) {
            tab = settings.tabs[0];
            activeTabId = tab.id;
        }
        if (!tab) activeTabId = null;
        return tab;
    }

    function renderTabbar() {
        const settings = getSettings();
        const bar = byId('hud_menu_tabbar');
        bar.replaceChildren();
        tabBoxCache.clear();
        if (settings.tabs.length === 0) {
            setHidden(bar, true);
            return;
        }
        setHidden(bar, false);
        const active = getActiveTab();

        for (const tab of settings.tabs) {
            const button = make('button', 'hud-menu-tab interactable');
            button.type = 'button';
            button.setAttribute('role', 'tab');
            const isActive = tab.id === active?.id;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
            const tabBgPath = typeof tab.background?.path === 'string' ? tab.background.path : '';
            if (tabBgPath) {
                button.classList.add('hud-menu-tab-has-bg');
                button.style.setProperty('--hud-tab-bg', cssImageUrl(tabBgPath));
                button.style.setProperty('--hud-tab-bg-opacity', String(backgroundOpacityValue(tab.background.opacity)));
            }
            if (tab.icon) button.append(make('span', 'hud-menu-tab-icon', tab.icon));
            button.append(document.createTextNode(tab.name));
            button.addEventListener('click', () => {
                if (activeTabId === tab.id) return;
                layoutEditing = false;
                cancelLayoutDrag();
                activeTabId = tab.id;
                renderMain();
            });
            bar.append(button);
            if (button.offsetWidth > 0 && button.offsetHeight > 0) {
                tabBoxCache.set(tab.id, { w: button.offsetWidth, h: button.offsetHeight });
            }
        }
    }

    /* ---------- Card layout ---------- */

    function applyCardRect(card, rect) {
        const clean = sanitizeRect(rect);
        if (!clean) return;
        card.style.left = `${clean.x}px`;
        card.style.top = `${clean.y}px`;
        card.style.width = `${clean.w}px`;
        card.style.height = `${clean.h}px`;
        card.dataset.x = String(clean.x);
        card.dataset.y = String(clean.y);
        card.dataset.w = String(clean.w);
        card.dataset.h = String(clean.h);
    }

    function readCardRect(card) {
        return sanitizeRect({
            x: card.dataset.x,
            y: card.dataset.y,
            w: card.dataset.w,
            h: card.dataset.h,
        });
    }

    function getCardsWidth(container = byId('hud_menu_cards')) {
        if (!container) return REFERENCE_LAYOUT_WIDTH;
        const style = getComputedStyle(container);
        const padLeft = parseFloat(style.paddingLeft) || 0;
        const padRight = parseFloat(style.paddingRight) || 0;
        const measured = container.clientWidth - padLeft - padRight;
        return measured > 0 ? Math.max(MIN_CARD_WIDTH, Math.round(measured)) : REFERENCE_LAYOUT_WIDTH;
    }

    function updateCanvasHeight(container, bottom) {
        const canvas = container?.querySelector('.hud-menu-canvas');
        if (!canvas) return;
        const value = Number.isFinite(bottom) ? bottom : 0;
        canvas.style.height = `${Math.max(0, Math.ceil(value))}px`;
    }

    function saveTabLayout(tab, placements, width) {
        const layout = {};
        const areaWidth = Math.max(MIN_CARD_WIDTH, Math.round(width || REFERENCE_LAYOUT_WIDTH));
        const trackerIds = new Set(tab.items.map(item => item.id));
        for (const [cardId, rect] of Object.entries(placements)) {
            if (!trackerIds.has(cardBaseId(cardId))) continue;
            const clean = sanitizeRect(rect);
            if (!clean) continue;
            const w = Math.min(clean.w, areaWidth);
            layout[cardId] = {
                x: Math.round(Math.min(clean.x, Math.max(0, areaWidth - w))),
                y: clean.y,
                w: Math.round(w),
                h: clean.h,
            };
        }
        tab.layout = layout;
        tab.layoutWidth = areaWidth;
        saveSettings();
    }

    /**
     * Expands the enabled trackers of a tab into the cards that are actually rendered.
     * A subject-based bar tracker yields one card per subject (or one placeholder card when empty);
     * a single-value bar tracker yields one card with all of its bars; a text tracker yields one card.
     */
    function buildRenderItems(tab) {
        const items = [];
        for (const tracker of tab.items) {
            if (!tracker.enabled) continue;
            if (tracker.type === 'bar') {
                const barCount = barsOf(tracker).length;
                const source = subjectSourceOf(tracker);
                if (source === 'single') {
                    items.push({ id: tracker.id, kind: 'bar-single', type: 'bar', tracker, barCount });
                    continue;
                }
                const state = snapshot.values?.[tracker.key];
                const subjects = Array.isArray(state?.subjects) ? state.subjects : [];
                if (subjects.length === 0) {
                    items.push({ id: `${tracker.id}::__empty`, kind: 'bar-empty', type: 'bar-empty', tracker, barCount });
                    continue;
                }
                const hasValue = subjects.some(subject =>
                    Object.values(subject.values ?? {}).some(value => typeof value === 'number' && Number.isFinite(value)),
                );
                subjects.forEach((subject, index) => {
                    items.push({
                        id: subjectCardId(tracker.id, subject.key),
                        kind: 'bar-subject',
                        type: 'bar',
                        tracker,
                        subject,
                        barCount,
                        showWarning: index === 0,
                        hasValue,
                    });
                });
            } else if (tracker.type === 'group') {
                items.push({
                    id: tracker.id,
                    kind: 'group',
                    type: 'group',
                    tracker,
                    childCount: groupChildrenOf(tracker).length,
                });
            } else if (tracker.type === 'list') {
                items.push({
                    id: tracker.id,
                    kind: 'list',
                    type: 'list',
                    tracker,
                    fieldCount: listFieldsOf(tracker).length,
                });
            } else if (tracker.type === 'value') {
                items.push({ id: tracker.id, kind: 'value', type: 'value', tracker });
            } else if (tracker.type === 'image') {
                items.push({ id: tracker.id, kind: 'image', type: 'image', tracker });
            } else {
                items.push({ id: tracker.id, kind: 'tracker', type: 'text', tracker, fieldCount: fieldsOf(tracker).length });
            }
        }
        return items;
    }

    function renderCards() {
        const settings = getSettings();
        const container = byId('hud_menu_cards');
        const scrollTop = container.scrollTop;
        container.replaceChildren();
        container.classList.toggle('is-editing', layoutEditing);

        if (settings.tabs.length === 0) {
            container.append(renderEmpty(
                'No tabs yet',
                'Open Settings to create your first tab, then add trackers to it.',
                'Open Settings',
                () => setView('settings'),
            ));
            return;
        }

        const tab = getActiveTab();
        if (!tab) return;
        const renderItems = buildRenderItems(tab);
        if (renderItems.length === 0) {
            container.append(renderEmpty(
                'No trackers in this tab',
                'Open Settings to add a tracker to this tab.',
                'Open Settings',
                () => {
                    editingTabId = tab.id;
                    setView('tabEditor');
                },
            ));
            return;
        }

        const width = getCardsWidth(container);
        const placements = resolveLayout(renderItems, tab.layout, { width, storedWidth: tab.layoutWidth });
        const canvas = make('div', 'hud-menu-canvas');
        let bottom = 0;
        for (const item of renderItems) {
            let card;
            if (item.kind === 'bar-subject') card = buildBarSubjectCard(item);
            else if (item.kind === 'bar-empty') card = buildBarEmptyCard(item.tracker);
            else if (item.kind === 'bar-single') card = buildSingleBarCard(item.tracker);
            else if (item.kind === 'group') card = buildGroupCard(item.tracker);
            else if (item.kind === 'list') card = buildListCard(item.tracker);
            else if (item.kind === 'value') card = buildValueCard(item.tracker);
            else if (item.kind === 'image') card = buildImageCard(item.tracker);
            else card = buildTextCard(item.tracker);

            if (item.tracker?.hScroll === true) card.classList.add('hud-menu-hscroll');
            applyTrackerBackground(card, item.tracker?.background);
            card.style.setProperty('--hud-font-scale', String(fontScaleOf(item.tracker?.fontSize)));

            const rect = placements[item.id];
            if (rect) {
                applyCardRect(card, rect);
                bottom = Math.max(bottom, rect.y + rect.h);
            }
            canvas.append(card);
        }
        canvas.style.height = `${bottom}px`;
        container.append(canvas);
        for (const card of canvas.querySelectorAll('.hud-menu-card')) {
            if (!card.dataset.trackerId) continue;
            const tracker = tab.items.find(item => item.id === card.dataset.trackerId);
            if (tracker?.type === 'group') applyGroupLayout(card, tracker);
        }
        cacheCardBoxes(tab, canvas);
        container.scrollTop = scrollTop;
    }

    /**
     * Remembers the rendered box sizes of the current tab's cards so the background crop
     * dialog can match the card's current on-screen resize.
     */
    function cacheCardBoxes(tab, canvas) {
        const prefix = `${tab.id}:`;
        for (const key of [...cardBoxCache.keys()]) {
            if (key.startsWith(prefix)) cardBoxCache.delete(key);
        }
        const seen = new Set();
        for (const card of canvas.querySelectorAll('.hud-menu-card')) {
            const trackerId = cardBaseId(card.dataset.trackerId || '');
            if (!trackerId || seen.has(trackerId)) continue;
            const cardRect = card.getBoundingClientRect();
            if (!(cardRect.width > 0 && cardRect.height > 0)) continue;
            const head = card.querySelector('.hud-menu-card-head');
            const value = card.querySelector('.hud-menu-card-value');
            const groupList = card.querySelector('.hud-menu-group-list');
            const headRect = head?.getBoundingClientRect();
            const valueRect = value?.getBoundingClientRect();
            // Measured picture area of an Image block / each Group image item, so the crop
            // frame matches the block exactly as the user sized it in Customize layout.
            const mediaEl = card.classList.contains('hud-menu-image-card')
                ? card.querySelector('.hud-menu-image-fill')
                : null;
            const mediaRect = mediaEl?.getBoundingClientRect();
            const groupImages = {};
            for (const itemEl of card.querySelectorAll('.hud-menu-group-image-item')) {
                const childKey = itemEl.dataset.childKey || '';
                if (!childKey) continue;
                const target = itemEl.querySelector('.hud-menu-image-fill') || itemEl;
                const rect = target.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                    groupImages[childKey] = { w: Math.round(rect.width), h: Math.round(rect.height) };
                }
            }
            seen.add(trackerId);
            cardBoxCache.set(`${tab.id}:${trackerId}`, {
                cardW: Math.max(1, Math.round(cardRect.width)),
                cardH: Math.max(1, Math.round(cardRect.height)),
                headW: headRect && headRect.width > 0 ? Math.round(headRect.width) : 0,
                headH: headRect && headRect.height > 0 ? Math.round(headRect.height) : 0,
                headHasBg: Boolean(head?.classList.contains('hud-menu-has-bg')),
                cardHasSplitBg: card.classList.contains('hud-menu-card-bg-split'),
                valueW: valueRect && valueRect.width > 0 ? Math.round(valueRect.width) : 0,
                valueH: valueRect && valueRect.height > 0 ? Math.round(valueRect.height) : 0,
                valueHasBg: Boolean(card.querySelector('.hud-menu-card-value-bg.is-visible')),
                listW: groupList && groupList.clientWidth > 0 ? Math.round(groupList.clientWidth) : 0,
                imageW: mediaRect && mediaRect.width > 0 ? Math.round(mediaRect.width) : 0,
                imageH: mediaRect && mediaRect.height > 0 ? Math.round(mediaRect.height) : 0,
                groupImages,
            });
        }
    }

    function renderLayoutBar() {
        const tab = getActiveTab();
        const hasItems = Boolean(tab && tab.items.some(item => item.enabled));
        setHidden(byId('hud_menu_layout_bar'), !hasItems);
        setHidden(byId('hud_menu_customize'), layoutEditing);
        setHidden(byId('hud_menu_edit_actions'), !layoutEditing);
        setHidden(byId('hud_menu_edit_hint'), !layoutEditing);
    }

    function renderMain() {
        renderTabbar();
        renderLayoutBar();
        renderCards();
    }

    /* ---------- Layout editing ---------- */

    function setGroupListHeight(groupList, rects) {
        if (!groupList) return;
        let bottom = 0;
        for (const rect of rects) {
            if (!rect) continue;
            bottom = Math.max(bottom, rect.y + rect.h);
        }
        groupList.style.height = `${Math.round(bottom)}px`;
    }

    /**
     * Applies a saved Group item layout (tracker.groupLayout) inside the Group card.
     * Rectangles are stored relative to the group list width and scale horizontally with it.
     * Children without a saved rectangle are placed below the others.
     */
    function applyGroupLayout(card, tracker) {
        const stored = tracker?.groupLayout;
        if (!stored || !stored.items) return;
        if (Object.keys(stored.items).length === 0) return;
        const list = card.querySelector('.hud-menu-group-list');
        if (!list) return;
        const width = Math.round(list.clientWidth);
        if (!(width > 0)) return;
        const storedWidth = Math.max(MIN_CARD_WIDTH, Math.round(Number(stored.width) || width));
        const scaleX = width / storedWidth;
        const items = [...list.querySelectorAll('.hud-menu-group-item')];

        // Measure natural heights of new children before absolute positioning takes over.
        const naturalHeights = new Map();
        for (const item of items) {
            if (!sanitizeRect(stored.items[item.dataset.childKey || ''])) {
                naturalHeights.set(item, Math.max(MIN_CARD_HEIGHT, Math.round(item.getBoundingClientRect().height) || 64));
            }
        }

        list.classList.add('is-freeform');
        let bottom = 0;
        const missing = [];
        for (const item of items) {
            const rect = sanitizeRect(stored.items[item.dataset.childKey || '']);
            if (!rect) {
                missing.push(item);
                continue;
            }
            const w = clamp(Math.round(rect.w * scaleX), MIN_CARD_WIDTH, width);
            const next = {
                x: clamp(Math.round(rect.x * scaleX), 0, Math.max(0, width - w)),
                y: rect.y,
                w,
                h: rect.h,
            };
            applyCardRect(item, next);
            bottom = Math.max(bottom, next.y + next.h);
        }
        for (const item of missing) {
            const h = naturalHeights.get(item) || 64;
            const next = { x: 0, y: bottom + CARD_GAP, w: width, h };
            applyCardRect(item, next);
            bottom = next.y + next.h;
        }
        list.style.height = `${bottom}px`;
    }

    /**
     * Converts a Group's flow layout into absolute rectangles so items can be moved and
     * resized independently. Returns the measured entries.
     */
    function materializeGroupFreeform(groupList) {
        const base = groupList.getBoundingClientRect();
        const entries = [];
        for (const el of groupList.querySelectorAll('.hud-menu-group-item')) {
            const rect = el.getBoundingClientRect();
            entries.push({
                el,
                key: el.dataset.childKey || '',
                startRect: sanitizeRect({
                    x: Math.max(0, Math.round(rect.left - base.left)),
                    y: Math.max(0, Math.round(rect.top - base.top)),
                    w: Math.max(MIN_CARD_WIDTH, Math.round(rect.width)),
                    h: Math.max(MIN_CARD_HEIGHT, Math.round(rect.height)),
                }),
            });
        }
        groupList.classList.add('is-freeform');
        const rects = [];
        for (const entry of entries) {
            applyCardRect(entry.el, entry.startRect);
            rects.push(entry.startRect);
        }
        setGroupListHeight(groupList, rects);
        return entries;
    }

    function readGroupItemEntries(groupList) {
        const entries = [];
        for (const el of groupList.querySelectorAll('.hud-menu-group-item')) {
            const startRect = readCardRect(el);
            if (!startRect) continue;
            entries.push({ el, key: el.dataset.childKey || '', startRect });
        }
        return entries;
    }

    function revertGroupFreeform(groupList, entries) {
        if (!groupList) return;
        groupList.classList.remove('is-freeform');
        groupList.style.removeProperty('height');
        for (const entry of entries ?? []) {
            const el = entry.el;
            if (!el) continue;
            el.classList.remove('is-dragging', 'is-resizing', 'is-invalid');
            for (const prop of ['left', 'top', 'width', 'height']) el.style.removeProperty(prop);
            delete el.dataset.x;
            delete el.dataset.y;
            delete el.dataset.w;
            delete el.dataset.h;
        }
    }

    function restoreGroupEntries(groupList, entries) {
        for (const entry of entries ?? []) {
            entry.el.classList.remove('is-dragging', 'is-resizing', 'is-invalid');
            applyCardRect(entry.el, entry.startRect);
        }
        setGroupListHeight(groupList, (entries ?? []).map(entry => entry.startRect));
    }

    function onGroupItemPointerDown(event, tab, trackerId, groupItem, groupList) {
        const tracker = tab.items.find(item => item.id === trackerId);
        if (!tracker || tracker.type !== 'group' || !groupItem.dataset.childKey) return;
        const width = Math.round(groupList.clientWidth);
        if (!(width > 0)) return;

        const materialized = !groupList.classList.contains('is-freeform');
        const entries = materialized ? materializeGroupFreeform(groupList) : readGroupItemEntries(groupList);
        const target = entries.find(entry => entry.el === groupItem);
        if (!target) {
            if (materialized) revertGroupFreeform(groupList, entries);
            return;
        }
        const others = entries.filter(entry => entry !== target).map(entry => entry.startRect);

        layoutDrag = {
            scope: 'group',
            tracker,
            tabId: tab.id,
            groupList,
            childKey: target.key,
            itemEl: groupItem,
            materialized,
            items: entries,
            others,
            width,
            startRect: target.startRect,
            rect: target.startRect,
            valid: true,
            moved: false,
            pointerId: event.pointerId,
            resizing: Boolean(event.target.closest?.('.hud-menu-group-resize')),
            startX: event.clientX,
            startY: event.clientY,
        };
        groupItem.classList.add('is-dragging');
        if (layoutDrag.resizing) groupItem.classList.add('is-resizing');
        event.preventDefault();
    }

    function cancelLayoutDrag() {
        if (!layoutDrag) return;
        const drag = layoutDrag;
        layoutDrag = null;
        if (drag.scope === 'group') {
            if (drag.materialized) revertGroupFreeform(drag.groupList, drag.items);
            else restoreGroupEntries(drag.groupList, drag.items);
            return;
        }
        const { card, startRect, others } = drag;
        card.classList.remove('is-dragging', 'is-resizing', 'is-invalid');
        if (startRect) {
            applyCardRect(card, startRect);
            const container = byId('hud_menu_cards');
            if (container) {
                const bottom = Math.max(startRect.y + startRect.h, ...others.map(rect => rect.y + rect.h));
                updateCanvasHeight(container, bottom);
            }
        }
    }

    function enterLayoutEdit() {
        const tab = getActiveTab();
        if (!tab || !tab.items.some(item => item.enabled)) return;
        layoutEditing = true;
        renderMain();
    }

    function exitLayoutEdit() {
        cancelLayoutDrag();
        if (!layoutEditing) return;
        layoutEditing = false;
        renderMain();
    }

    function resetLayout() {
        const tab = getActiveTab();
        if (!tab) return;
        cancelLayoutDrag();
        tab.layout = {};
        tab.layoutWidth = getCardsWidth();
        for (const tracker of tab.items) {
            if (tracker?.type === 'group') delete tracker.groupLayout;
        }
        saveSettings();
        renderCards();
        notify('success', 'Layout reset');
    }

    function onCardsPointerDown(event) {
        if (!layoutEditing || layoutDrag) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const container = byId('hud_menu_cards');
        const card = event.target.closest?.('.hud-menu-card');
        if (!card || !container.contains(card)) return;
        const tab = getActiveTab();
        const trackerId = card.dataset.trackerId;
        if (!tab || !trackerId) return;

        // Items inside a Group card can be moved and resized on their own.
        const groupItem = event.target.closest?.('.hud-menu-group-item');
        const groupList = groupItem?.closest?.('.hud-menu-group-list');
        if (groupItem && groupList && card.contains(groupList)) {
            onGroupItemPointerDown(event, tab, trackerId, groupItem, groupList);
            return;
        }

        const startRect = readCardRect(card);
        if (!startRect) return;

        const width = getCardsWidth(container);
        const placements = resolveLayout(buildRenderItems(tab), tab.layout, { width, storedWidth: tab.layoutWidth });
        const others = Object.entries(placements)
            .filter(([id]) => id !== trackerId)
            .map(([, rect]) => rect);

        layoutDrag = {
            pointerId: event.pointerId,
            card,
            trackerId,
            tab,
            others,
            width,
            startRect,
            rect: startRect,
            valid: true,
            moved: false,
            resizing: Boolean(event.target.closest?.('.hud-menu-resize')),
            startX: event.clientX,
            startY: event.clientY,
        };
        card.classList.add('is-dragging');
        if (layoutDrag.resizing) card.classList.add('is-resizing');
        event.preventDefault();
    }

    function onLayoutPointerMove(event) {
        if (!layoutDrag || event.pointerId !== layoutDrag.pointerId) return;
        const drag = layoutDrag;
        const container = byId('hud_menu_cards');
        if (!container) {
            cancelLayoutDrag();
            return;
        }
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;

        const start = drag.startRect;
        let next;
        if (drag.resizing) {
            // Free resize in pixels: the card follows the pointer continuously.
            next = {
                x: start.x,
                y: start.y,
                w: clamp(Math.round(start.w + dx), MIN_CARD_WIDTH, Math.max(MIN_CARD_WIDTH, drag.width - start.x)),
                h: clamp(Math.round(start.h + dy), MIN_CARD_HEIGHT, MAX_CARD_HEIGHT),
            };
        } else {
            next = {
                x: clamp(Math.round(start.x + dx), 0, Math.max(0, drag.width - start.w)),
                y: Math.max(0, Math.round(start.y + dy)),
                w: start.w,
                h: start.h,
            };
        }

        drag.rect = next;
        drag.valid = canPlace(drag.others, next, drag.width);
        if (drag.scope === 'group') {
            applyCardRect(drag.itemEl, next);
            drag.itemEl.classList.toggle('is-invalid', !drag.valid);
            setGroupListHeight(drag.groupList, [...drag.others, next]);
        } else {
            applyCardRect(drag.card, next);
            drag.card.classList.toggle('is-invalid', !drag.valid);
            const bottom = Math.max(next.y + next.h, ...drag.others.map(rect => rect.y + rect.h));
            updateCanvasHeight(container, bottom);
        }
        event.preventDefault();
    }

    function onLayoutPointerUp(event) {
        if (!layoutDrag || event.pointerId !== layoutDrag.pointerId) return;
        const drag = layoutDrag;
        layoutDrag = null;
        const tab = getActiveTab();

        if (drag.scope === 'group') {
            if (!drag.moved || !drag.valid || !tab || tab.id !== drag.tabId) {
                if (drag.materialized) revertGroupFreeform(drag.groupList, drag.items);
                else restoreGroupEntries(drag.groupList, drag.items);
                return;
            }
            const tracker = tab.items.find(item => item.id === drag.tracker.id);
            if (!tracker) {
                if (drag.materialized) revertGroupFreeform(drag.groupList, drag.items);
                else restoreGroupEntries(drag.groupList, drag.items);
                return;
            }
            const items = {};
            for (const entry of drag.items) {
                items[entry.key] = entry.el === drag.itemEl ? drag.rect : entry.startRect;
            }
            tracker.groupLayout = {
                width: Math.max(MIN_CARD_WIDTH, Math.round(drag.width)),
                items,
            };
            saveSettings();
            renderCards();
            return;
        }

        drag.card.classList.remove('is-dragging', 'is-resizing', 'is-invalid');
        if (!drag.moved || !drag.valid || !tab || tab.id !== drag.tab.id) {
            applyCardRect(drag.card, drag.startRect);
            const container = byId('hud_menu_cards');
            if (container) {
                const bottom = Math.max(drag.startRect.y + drag.startRect.h, ...drag.others.map(rect => rect.y + rect.h));
                updateCanvasHeight(container, bottom);
            }
            return;
        }

        const placements = {
            ...resolveLayout(buildRenderItems(tab), tab.layout, { width: drag.width, storedWidth: tab.layoutWidth }),
        };
        placements[drag.trackerId] = drag.rect;
        saveTabLayout(tab, placements, drag.width);
        renderCards();
    }

    /* ---------- Settings ---------- */

    function renderSettings() {
        const settings = getSettings();
        renderProfileSelect(settings);
        renderProfileLinks(settings);
        renderTrackingSettings(settings);

        const list = byId('hud_menu_settings_tabs');
        list.replaceChildren();

        if (settings.tabs.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No tabs yet. Add a tab to organize your trackers.'));
        }

        for (const tab of settings.tabs) {
            const row = make('button', 'hud-menu-list-row interactable');
            row.type = 'button';

            const icon = make('span', 'hud-menu-row-icon');
            if (tab.icon) icon.textContent = tab.icon;
            else icon.append(makeIcon('fa-solid fa-folder'));

            const main = make('span', 'hud-menu-row-main');
            main.append(
                make('span', 'hud-menu-row-title', tab.name),
                make('span', 'hud-menu-row-sub', `${tab.items.length} tracker${tab.items.length === 1 ? '' : 's'}`),
            );

            const chevron = makeIcon('fa-solid fa-chevron-right hud-menu-row-chevron');
            row.append(icon, main, chevron);
            row.addEventListener('click', () => {
                editingTabId = tab.id;
                setView('tabEditor');
            });
            list.append(row);
        }

        byId('hud_menu_show_fab').checked = settings.ui.buttonVisible !== false;
    }

    /* ---------- Tracking method and tracker agent ---------- */

    function renderTrackingSettings(settings) {
        const tracking = settings.tracking;
        setSelectedSeg('hud_menu_tracking_method', tracking.method);
        const isCustom = tracking.method === 'custom-api';
        setHidden(byId('hud_menu_custom_api_opts'), !isCustom);
        const hint = byId('hud_menu_tracking_hint');
        if (hint) {
            hint.textContent = isCustom
                ? 'A separate tracker AI reads the latest messages and the current tracker values after every AI reply, then writes the updated JSON into that reply.'
                : 'The roleplay AI writes the tracker JSON block at the end of each reply, as before.';
        }
        if (!isCustom) return;

        const summary = byId('hud_menu_agent_endpoint_summary');
        if (summary) {
            const endpoint = getActiveEndpoint(settings);
            if (endpoint) {
                const host = endpointHost(endpoint.baseUrl);
                summary.textContent = `${endpoint.name} · ${endpoint.model || 'No model'}${host ? ` · ${host}` : ''}`;
            } else {
                summary.textContent = 'No endpoint yet. Open Configure API to add an endpoint and choose a model.';
            }
        }

        const promptBox = byId('hud_menu_agent_system_prompt');
        if (promptBox && document.activeElement !== promptBox) {
            promptBox.value = tracking.systemPrompt || DEFAULT_TRACKER_SYSTEM_PROMPT;
        }
        const depthInput = byId('hud_menu_agent_scan_depth');
        if (depthInput && document.activeElement !== depthInput) {
            depthInput.value = String(tracking.scanDepth);
        }
    }

    /* ---------- Custom API endpoints ---------- */

    function renderApiPage() {
        const settings = getSettings();
        const list = byId('hud_menu_endpoint_list');
        if (!list) return;
        list.replaceChildren();
        const endpoints = settings.tracking.endpoints;

        if (endpoints.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No endpoints yet. Add an OpenAI-compatible endpoint and choose its model.'));
        }

        for (const endpoint of endpoints) {
            const active = endpoint.id === settings.tracking.activeEndpointId;
            const row = make('div', `hud-menu-list-row is-static${active ? ' is-active' : ''}`);

            const icon = make('span', 'hud-menu-row-icon');
            icon.append(makeIcon('fa-solid fa-plug'));

            const main = make('span', 'hud-menu-row-main');
            const host = endpointHost(endpoint.baseUrl);
            main.append(
                make('span', 'hud-menu-row-title', endpoint.name),
                make('span', 'hud-menu-row-sub', `${endpoint.model || 'No model'}${host ? ` · ${host}` : ''}`),
            );

            const actions = make('span', 'hud-menu-row-actions');

            const useButton = make('button', `hud-menu-icon-btn interactable${active ? ' is-active' : ''}`);
            useButton.type = 'button';
            useButton.title = active ? 'Active endpoint' : 'Use this endpoint';
            useButton.setAttribute('aria-label', active ? `${endpoint.name} is active` : `Use ${endpoint.name}`);
            useButton.append(makeIcon('fa-solid fa-circle-check'));
            useButton.addEventListener('click', () => activateEndpoint(endpoint.id));

            const editButton = make('button', 'hud-menu-icon-btn interactable');
            editButton.type = 'button';
            editButton.title = 'Edit';
            editButton.setAttribute('aria-label', `Edit ${endpoint.name}`);
            editButton.append(makeIcon('fa-solid fa-pen'));
            editButton.addEventListener('click', () => openEndpointSheet(endpoint));

            const deleteButton = make('button', 'hud-menu-icon-btn is-danger interactable');
            deleteButton.type = 'button';
            deleteButton.title = 'Delete';
            deleteButton.setAttribute('aria-label', `Delete ${endpoint.name}`);
            deleteButton.append(makeIcon('fa-solid fa-trash'));
            deleteButton.addEventListener('click', () => { void deleteEndpointFlow(endpoint); });

            actions.append(useButton, editButton, deleteButton);
            row.append(icon, main, actions);
            list.append(row);
        }
    }

    function activateEndpoint(endpointId) {
        const settings = getSettings();
        if (!settings.tracking.endpoints.some(endpoint => endpoint.id === endpointId)) return;
        if (settings.tracking.activeEndpointId === endpointId) return;
        settings.tracking.activeEndpointId = endpointId;
        saveSettings();
        renderApiPage();
        options.onTrackingChanged?.();
    }

    async function deleteEndpointFlow(endpoint) {
        const ok = await confirmDialog({
            title: 'Delete endpoint?',
            text: `Delete "${endpoint.name}"? Its API key stays in SillyTavern's key manager.`,
            confirmLabel: 'Delete',
        });
        if (!ok) return;
        const settings = getSettings();
        const removed = deleteEndpoint(settings, endpoint.id);
        if (!removed) return;
        saveSettings();
        renderApiPage();
        options.onTrackingChanged?.();
        notify('success', 'Endpoint deleted');
    }

    function updateEndpointKeyButton() {
        const container = byId('hud_menu_ep_key_button');
        const hint = byId('hud_menu_ep_key_hint');
        if (!container || !hint) return;
        container.replaceChildren();
        const url = normalizeEndpointUrl(byId('hud_menu_ep_url')?.value ?? '');
        if (!isValidEndpointUrl(url)) {
            hint.textContent = 'Enter a valid endpoint URL first, then save its API key in SillyTavern\'s key manager.';
            return;
        }

        let providerRequests = null;
        try {
            providerRequests = globalThis.SillyTavern?.getContext?.().providerRequests ?? null;
        } catch {
            providerRequests = null;
        }

        const host = endpointHost(url);
        if (providerRequests && typeof providerRequests.createKeyButton === 'function') {
            const button = providerRequests.createKeyButton(url, { label: 'API Key' });
            if (button) container.append(button);
            let hasKey = false;
            try {
                hasKey = Boolean(providerRequests.hasKey?.(url));
            } catch {
                hasKey = false;
            }
            hint.textContent = hasKey
                ? `A key is saved for ${host}. Requests are sent through SillyTavern.`
                : `No key saved for ${host}. Leave it empty for keyless local endpoints, or save a key here (a placeholder works for local servers) so SillyTavern sends the request instead of the browser.`;
            return;
        }
        hint.textContent = 'API key management needs SillyTavern 1.20+. Without a saved key, requests are sent directly from the browser.';
    }

    function openEndpointSheet(endpoint = null) {
        endpointEditingId = endpoint?.id ?? null;
        const title = byId('hud_menu_endpoint_sheet_title');
        if (title) title.textContent = endpoint ? 'Edit endpoint' : 'New endpoint';
        const nameInput = byId('hud_menu_ep_name');
        const urlInput = byId('hud_menu_ep_url');
        const modelInput = byId('hud_menu_ep_model');
        if (nameInput) nameInput.value = endpoint?.name ?? '';
        if (urlInput) urlInput.value = endpoint?.baseUrl ?? '';
        if (modelInput) modelInput.value = endpoint?.model ?? '';
        const select = byId('hud_menu_ep_model_select');
        if (select) select.replaceChildren();
        setHidden(select, true);
        const modelHint = byId('hud_menu_ep_model_hint');
        if (modelHint) modelHint.textContent = 'Tap Load models to list the models offered by the endpoint, or type a model ID.';
        showError(byId('hud_menu_ep_error'), '');
        updateEndpointKeyButton();
        setHidden(byId('hud_menu_endpoint_backdrop'), false);
        setHidden(byId('hud_menu_endpoint_sheet'), false);
    }

    function closeEndpointSheet() {
        endpointEditingId = null;
        setHidden(byId('hud_menu_endpoint_backdrop'), true);
        setHidden(byId('hud_menu_endpoint_sheet'), true);
        showError(byId('hud_menu_ep_error'), '');
    }

    async function loadModelsFromSheet() {
        const errorEl = byId('hud_menu_ep_error');
        showError(errorEl, '');
        const button = byId('hud_menu_ep_load_models');
        if (!button || button.disabled) return;

        const url = normalizeEndpointUrl(byId('hud_menu_ep_url')?.value ?? '');
        if (!isValidEndpointUrl(url)) {
            showError(errorEl, 'Enter a valid endpoint URL starting with http:// or https:// first.');
            return;
        }

        updateEndpointKeyButton();
        const originalHtml = button.innerHTML;
        button.disabled = true;
        button.textContent = 'Loading…';
        try {
            const models = await fetchEndpointModels({ baseUrl: url });
            const select = byId('hud_menu_ep_model_select');
            const hint = byId('hud_menu_ep_model_hint');
            if (select) select.replaceChildren();
            if (models.length === 0) {
                setHidden(select, true);
                if (hint) hint.textContent = 'The endpoint did not list any models. Type the model ID manually.';
                return;
            }
            if (select) {
                const placeholder = document.createElement('option');
                placeholder.value = '';
                placeholder.textContent = `Choose a model (${models.length})`;
                select.append(placeholder);
                for (const model of models) {
                    const option = document.createElement('option');
                    option.value = model;
                    option.textContent = model;
                    select.append(option);
                }
                const current = (byId('hud_menu_ep_model')?.value ?? '').trim();
                select.value = models.includes(current) ? current : '';
            }
            setHidden(select, false);
            if (hint) hint.textContent = `Loaded ${models.length} model${models.length === 1 ? '' : 's'}. Pick one or edit the model ID.`;
        } catch (error) {
            const hint = byId('hud_menu_ep_model_hint');
            if (hint) hint.textContent = '';
            showError(errorEl, `Could not load models: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            button.disabled = false;
            button.innerHTML = originalHtml;
        }
    }

    function saveEndpointFromSheet() {
        const errorEl = byId('hud_menu_ep_error');
        showError(errorEl, '');
        const settings = getSettings();
        const rawUrl = (byId('hud_menu_ep_url')?.value ?? '').trim();
        if (!isValidEndpointUrl(rawUrl)) {
            showError(errorEl, 'Enter a valid endpoint URL starting with http:// or https://.');
            return;
        }
        const model = (byId('hud_menu_ep_model')?.value ?? '').trim().slice(0, MAX_ENDPOINT_MODEL_LENGTH);
        if (!model) {
            showError(errorEl, 'Choose a model or type its model ID.');
            return;
        }
        const baseUrl = normalizeEndpointUrl(rawUrl).slice(0, MAX_ENDPOINT_URL_LENGTH);
        const rawName = (byId('hud_menu_ep_name')?.value ?? '').trim().slice(0, MAX_ENDPOINT_NAME_LENGTH);
        const name = rawName || endpointHost(baseUrl) || 'Endpoint';
        const existing = endpointEditingId
            ? settings.tracking.endpoints.find(endpoint => endpoint.id === endpointEditingId)
            : null;

        if (existing) {
            existing.name = name;
            existing.baseUrl = baseUrl;
            existing.model = model;
        } else {
            if (settings.tracking.endpoints.length >= MAX_ENDPOINTS) {
                showError(errorEl, `You can add at most ${MAX_ENDPOINTS} endpoints.`);
                return;
            }
            addEndpoint(settings, { name, baseUrl, model });
        }

        saveSettings();
        closeEndpointSheet();
        renderApiPage();
        options.onTrackingChanged?.();
        notify('success', existing ? 'Endpoint saved' : 'Endpoint added');
    }

    /* ---------- Profiles ---------- */

    function renderProfileSelect(settings) {
        const select = byId('hud_menu_profile_select');
        if (!select) return;
        const active = getActiveProfile(settings);
        select.replaceChildren();
        for (const profile of settings.profiles) {
            const option = document.createElement('option');
            option.value = profile.id;
            option.textContent = profile.name;
            select.append(option);
        }
        if (active) select.value = active.id;
    }

    function resetProfileState() {
        cancelLayoutDrag();
        if (sheet) closeTrackerSheet();
        closeEndpointSheet();
        closeProfileRenameDialog();
        closeCharacterPicker();
        cardBoxCache.clear();
        tabBoxCache.clear();
        layoutEditing = false;
        editingTabId = null;
        activeTabId = null;
    }

    function afterProfileChange(message) {
        resetProfileState();
        renderSettings();
        options.onTrackersChanged?.();
        options.requestRecompute?.();
        if (message) notify('success', message);
    }

    function switchProfile(profileId) {
        const settings = getSettings();
        if (!settings.profiles.some(profile => profile.id === profileId)) return;
        if (settings.activeProfileId === profileId) return;
        settings.activeProfileId = profileId;
        saveSettings();
        afterProfileChange();
    }

    function createProfile() {
        const settings = getSettings();
        createBlankProfile(settings);
        saveSettings();
        afterProfileChange('Profile created');
    }

    function copyProfile() {
        const settings = getSettings();
        const profile = copyActiveProfile(settings);
        if (!profile) return;
        saveSettings();
        afterProfileChange(`Copied to "${profile.name}"`);
    }

    function openProfileRenameDialog() {
        const settings = getSettings();
        const profile = getActiveProfile(settings);
        if (!profile) return;
        profileRenamingId = profile.id;
        const input = byId('hud_menu_profile_name_input');
        if (!input) return;
        input.value = profile.name;
        showError(byId('hud_menu_profile_error'), '');
        setHidden(byId('hud_menu_profile_dialog'), false);
        input.focus();
        input.select?.();
    }

    function closeProfileRenameDialog() {
        profileRenamingId = null;
        setHidden(byId('hud_menu_profile_dialog'), true);
    }

    function saveProfileRename() {
        if (!profileRenamingId) return;
        const settings = getSettings();
        const input = byId('hud_menu_profile_name_input');
        const name = (input?.value ?? '').trim().slice(0, MAX_PROFILE_NAME_LENGTH);
        if (!name) {
            showError(byId('hud_menu_profile_error'), 'Name is required.');
            return;
        }
        if (profileNameExists(settings.profiles, name, profileRenamingId)) {
            showError(byId('hud_menu_profile_error'), 'A profile with this name already exists.');
            return;
        }
        if (!renameProfile(settings, profileRenamingId, name)) {
            showError(byId('hud_menu_profile_error'), 'This profile no longer exists.');
            return;
        }
        saveSettings();
        closeProfileRenameDialog();
        renderSettings();
        notify('success', 'Profile renamed');
    }

    async function deleteActiveProfile() {
        const initial = getSettings();
        const profile = getActiveProfile(initial);
        if (!profile) return;
        const profileCount = initial.profiles.length;
        const tabCount = profile.tabs.length;
        const ok = await confirmDialog({
            title: 'Delete profile?',
            text: profileCount <= 1
                ? `Delete "${profile.name}"? It is your only profile, so a blank profile will take its place.`
                : `Delete "${profile.name}"${tabCount > 0 ? ` and its ${tabCount} tab${tabCount === 1 ? '' : 's'}` : ''}?`,
            confirmLabel: 'Delete profile',
        });
        if (!ok) return;

        const settings = getSettings();
        const target = settings.profiles.find(item => item.id === profile.id);
        if (!target) return;
        const stalePaths = target.tabs.flatMap(tab => tabIconPathsOf(tab));
        deleteProfile(settings, profile.id);
        saveSettings();
        releaseIconPaths(stalePaths);
        afterProfileChange('Profile deleted');
    }

    /* ---------- Profile import / export ---------- */

    async function exportActiveProfile() {
        const settings = getSettings();
        const profile = getActiveProfile(settings);
        if (!profile) return;
        const errorEl = byId('hud_menu_profile_io_error');
        showError(errorEl, '');
        const paths = collectProfileFilePaths(profile);
        const files = {};
        let missing = 0;
        for (const path of paths) {
            try {
                const data = await readIconFile(path);
                if (data) files[path] = data;
                else missing += 1;
            } catch (error) {
                missing += 1;
                console.warn(`[${MODULE_NAME}] Could not read ${path} for profile export`, error);
            }
        }
        let payload;
        try {
            payload = buildProfileExport(profile, files);
        } catch (error) {
            showError(errorEl, 'Could not build the export file.');
            console.error(`[${MODULE_NAME}] Failed to build profile export`, error);
            return;
        }
        try {
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = profileExportFileName(profile.name);
            link.style.display = 'none';
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
        } catch (error) {
            showError(errorEl, 'Could not download the export file.');
            console.error(`[${MODULE_NAME}] Failed to download profile export`, error);
            return;
        }
        const note = missing > 0
            ? `Exported "${profile.name}" (${missing} image${missing === 1 ? '' : 's'} could not be read)`
            : `Exported "${profile.name}"`;
        notify(missing > 0 ? 'warning' : 'success', note);
    }

    function openProfileImportPicker() {
        const input = byId('hud_menu_profile_import_file');
        if (!input) return;
        showError(byId('hud_menu_profile_io_error'), '');
        input.value = '';
        input.click();
    }

    async function importProfileFromFile(file) {
        if (!file) return;
        const errorEl = byId('hud_menu_profile_io_error');
        showError(errorEl, '');
        if (file.size > MAX_PROFILE_IMPORT_BYTES) {
            const message = 'This file is too large to be a HUD Menu profile export.';
            showError(errorEl, message);
            notify('error', message);
            return;
        }
        let parsed;
        try {
            parsed = parseProfileImport(await file.text());
        } catch (error) {
            console.error(`[${MODULE_NAME}] Failed to read the import file`, error);
            parsed = { ok: false, error: 'Could not read this file.' };
        }
        if (!parsed.ok) {
            showError(errorEl, parsed.error);
            notify('error', parsed.error);
            return;
        }

        // Re-upload embedded images so they live in this device's user files.
        const pathMap = new Map();
        let failedUploads = 0;
        for (const [oldPath, base64] of Object.entries(parsed.files)) {
            try {
                const newPath = await uploadIconFile(base64, 'profile');
                if (newPath) pathMap.set(oldPath, newPath);
                else failedUploads += 1;
            } catch (error) {
                failedUploads += 1;
                console.warn(`[${MODULE_NAME}] Could not upload imported image ${oldPath}`, error);
            }
        }
        remapProfileFilePaths(parsed.profile, pathMap);

        let profile;
        try {
            const settings = getSettings();
            profile = addImportedProfile(settings, parsed.profile);
            saveSettings();
        } catch (error) {
            console.error(`[${MODULE_NAME}] Failed to save imported profile`, error);
            const message = 'Could not save the imported profile.';
            showError(errorEl, message);
            notify('error', message);
            return;
        }
        afterProfileChange(`Imported profile "${profile.name}"`);
        if (failedUploads > 0) {
            showError(errorEl, `${failedUploads} image${failedUploads === 1 ? '' : 's'} could not be uploaded; those images will not show until you add them again.`);
        }
    }

    /* ---------- Linked characters ---------- */

    function characterDisplayName(character) {
        const name = typeof character?.name === 'string' ? character.name.trim() : '';
        if (name) return name;
        const avatar = typeof character?.avatar === 'string' ? character.avatar.trim() : '';
        if (avatar && avatar !== 'none') return avatar.replace(/\.[^.]+$/, '');
        return 'Unnamed character';
    }

    function characterAvatarUrl(character) {
        const avatar = typeof character?.avatar === 'string' ? character.avatar.trim() : '';
        if (!avatar || avatar === 'none') return '';
        try {
            return options.getThumbnailUrl?.(avatar) || '';
        } catch {
            return '';
        }
    }

    function appendCharacterAvatar(container, character) {
        container.replaceChildren();
        const url = characterAvatarUrl(character);
        if (url) {
            const img = document.createElement('img');
            img.src = url;
            img.alt = '';
            img.loading = 'lazy';
            img.addEventListener('error', () => {
                container.replaceChildren(makeIcon('fa-solid fa-user'));
            }, { once: true });
            container.append(img);
            return;
        }
        container.append(makeIcon('fa-solid fa-user'));
    }

    function getAvailableCharacters() {
        let raw = [];
        try {
            raw = options.getCharacters?.() ?? [];
        } catch {
            raw = [];
        }
        const result = [];
        const seen = new Set();
        for (const character of Array.isArray(raw) ? raw : []) {
            if (!character || typeof character !== 'object') continue;
            const rawAvatar = typeof character.avatar === 'string' ? character.avatar.trim() : '';
            const avatar = rawAvatar === 'none' ? '' : rawAvatar;
            const name = typeof character.name === 'string' ? character.name.trim() : '';
            if (!avatar && !name) continue;
            const key = characterLinkKey({ avatar, name });
            if (!key || seen.has(key)) continue;
            seen.add(key);
            result.push({ avatar, name });
        }
        return result;
    }

    function characterOwner(settings, character) {
        for (const profile of settings.profiles) {
            if ((profile.characters ?? []).some(link => characterMatchesLink(link, character))) return profile;
        }
        return null;
    }

    function addCharacterLink(character) {
        const settings = getSettings();
        const profile = getActiveProfile(settings);
        if (!profile) return;
        const current = profile.characters ?? [];
        if (current.some(link => characterMatchesLink(link, character))) return;
        // A character card can be linked to only one profile, so claim it from the previous owner.
        for (const other of settings.profiles) {
            if (other === profile || !Array.isArray(other.characters)) continue;
            other.characters = other.characters.filter(link => !characterMatchesLink(link, character));
        }
        const avatar = typeof character.avatar === 'string' && character.avatar !== 'none' ? character.avatar.trim() : '';
        const name = typeof character.name === 'string' ? character.name.trim() : '';
        profile.characters = normalizeCharacterLinks([...current, { avatar, name }]);
        saveSettings();
        renderProfileLinks(settings);
        if (characterSheetOpen) renderCharacterList();
    }

    function removeCharacterLink(character) {
        const settings = getSettings();
        const profile = getActiveProfile(settings);
        if (!profile) return;
        const current = profile.characters ?? [];
        const next = current.filter(link => !characterMatchesLink(link, character));
        if (next.length === current.length) return;
        profile.characters = next;
        saveSettings();
        renderProfileLinks(settings);
        if (characterSheetOpen) renderCharacterList();
    }

    function renderProfileLinks(settings) {
        const container = byId('hud_menu_profile_links');
        if (!container) return;
        const profile = getActiveProfile(settings);
        const links = profile?.characters ?? [];
        container.replaceChildren();
        if (links.length === 0) {
            container.append(make('div', 'hud-menu-hint', 'No linked characters yet.'));
            return;
        }
        for (const link of links) {
            const chip = make('div', 'hud-menu-character-chip');
            const avatar = make('span', 'hud-menu-character-avatar');
            appendCharacterAvatar(avatar, link);
            const name = characterDisplayName(link);
            const remove = make('button', 'hud-menu-character-remove interactable');
            remove.type = 'button';
            remove.title = `Unlink ${name}`;
            remove.setAttribute('aria-label', `Unlink ${name}`);
            remove.append(makeIcon('fa-solid fa-xmark'));
            remove.addEventListener('click', () => removeCharacterLink(link));
            chip.append(avatar, make('span', 'hud-menu-character-name', name), remove);
            container.append(chip);
        }
    }

    function renderCharacterList() {
        const list = byId('hud_menu_character_list');
        if (!list) return;
        const settings = getSettings();
        const active = getActiveProfile(settings);
        const characters = getAvailableCharacters();
        const query = characterQuery.trim().toLowerCase();
        const visible = query
            ? characters.filter(character => characterDisplayName(character).toLowerCase().includes(query))
            : characters;
        list.replaceChildren();

        if (characters.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No characters found. Add a character card in SillyTavern first.'));
            return;
        }
        if (visible.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No characters match your search.'));
            return;
        }

        for (const character of visible) {
            const isLinkedHere = Boolean(active)
                && (active.characters ?? []).some(link => characterMatchesLink(link, character));
            const owner = characterOwner(settings, character);

            const row = make('label', 'hud-menu-character-option');
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.className = 'hud-menu-character-check';
            input.checked = isLinkedHere;
            input.addEventListener('change', () => {
                if (input.checked) addCharacterLink(character);
                else removeCharacterLink(character);
            });

            const avatar = make('span', 'hud-menu-character-avatar');
            appendCharacterAvatar(avatar, character);

            const main = make('span', 'hud-menu-character-option-main');
            main.append(make('span', 'hud-menu-character-option-name', characterDisplayName(character)));
            if (owner && owner.id !== active?.id) {
                main.append(make('span', 'hud-menu-character-option-sub', `Linked to "${owner.name}"`));
            } else if (isLinkedHere) {
                main.append(make('span', 'hud-menu-character-option-sub', 'Linked to this profile'));
            }

            row.append(input, avatar, main);
            list.append(row);
        }
    }

    function openCharacterPicker() {
        characterSheetOpen = true;
        characterQuery = '';
        const search = byId('hud_menu_character_search');
        if (search) search.value = '';
        renderCharacterList();
        setHidden(byId('hud_menu_character_backdrop'), false);
        setHidden(byId('hud_menu_character_sheet'), false);
        const scroll = root.querySelector('#hud_menu_character_sheet .hud-menu-sheet-scroll');
        if (scroll) scroll.scrollTop = 0;
    }

    function closeCharacterPicker() {
        characterSheetOpen = false;
        setHidden(byId('hud_menu_character_backdrop'), true);
        setHidden(byId('hud_menu_character_sheet'), true);
    }

    function refreshProfile() {
        resetProfileState();
        if (!isOpen()) return;
        if (view === 'tabEditor') setView('settings');
        else if (view === 'api') renderApiPage();
        else if (view === 'settings') renderSettings();
        else renderMain();
    }

    /* ---------- Tab editor ---------- */

    function renderTabEditor() {
        const settings = getSettings();
        const tab = editingTabId ? findTab(settings, editingTabId) : null;
        const isNew = !tab;

        byId('hud_menu_tab_name').value = tab ? tab.name : '';
        byId('hud_menu_tab_icon').value = tab ? tab.icon : '';
        tabBgDraft = makeBackgroundSlotDraft(tab?.background);
        updateTabBackgroundUI();
        setHidden(byId('hud_menu_tab_delete'), isNew);
        setHidden(byId('hud_menu_tab_trackers_section'), isNew);
        setHidden(byId('hud_menu_tab_new_hint'), !isNew);
        showError(byId('hud_menu_tab_error'), '');

        if (!isNew) renderTabEditorTrackers();
    }

    function renderTabEditorTrackers() {
        const settings = getSettings();
        const tab = findTab(settings, editingTabId);
        const list = byId('hud_menu_tab_trackers');
        list.replaceChildren();
        if (!tab) return;

        if (tab.items.length === 0) {
            list.append(make('div', 'hud-menu-hint', 'No trackers yet. Add one below.'));
        }

        for (const tracker of tab.items) {
            const row = make('div', 'hud-menu-list-row is-static');
            row.classList.toggle('is-disabled', !tracker.enabled);

            const toggle = make('label', 'hud-menu-switch');
            toggle.title = tracker.enabled ? 'Enabled' : 'Disabled';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = tracker.enabled !== false;
            checkbox.setAttribute('aria-label', `Enable ${tracker.label}`);
            const slider = make('span', 'hud-menu-switch-slider');
            toggle.append(checkbox, slider);
            checkbox.addEventListener('change', () => {
                tracker.enabled = checkbox.checked;
                row.classList.toggle('is-disabled', !checkbox.checked);
                toggle.title = checkbox.checked ? 'Enabled' : 'Disabled';
                commitTrackerChange();
            });

            const icon = make('span', 'hud-menu-row-icon');
            appendIcon(icon, tracker, tracker.type === 'image' ? 'fa-solid fa-image' : 'fa-solid fa-chart-simple');

            const main = make('span', 'hud-menu-row-main');
            main.append(
                make('span', 'hud-menu-row-title', tracker.label),
                make('span', 'hud-menu-row-sub', trackerSummary(tracker)),
            );

            const actions = make('span', 'hud-menu-row-actions');

            const editButton = make('button', 'hud-menu-icon-btn interactable');
            editButton.type = 'button';
            editButton.title = 'Edit';
            editButton.setAttribute('aria-label', `Edit ${tracker.label}`);
            editButton.append(makeIcon('fa-solid fa-pen'));
            editButton.addEventListener('click', () => openTrackerSheet(tab.id, tracker.id));

            const deleteButton = make('button', 'hud-menu-icon-btn is-danger interactable');
            deleteButton.type = 'button';
            deleteButton.title = 'Delete';
            deleteButton.setAttribute('aria-label', `Delete ${tracker.label}`);
            deleteButton.append(makeIcon('fa-solid fa-trash'));
            deleteButton.addEventListener('click', () => deleteTracker(tab.id, tracker.id));

            actions.append(editButton, deleteButton);
            row.append(toggle, icon, main, actions);
            list.append(row);
        }
    }

    async function saveTab() {
        const settings = getSettings();
        const errorEl = byId('hud_menu_tab_error');
        showError(errorEl, '');

        const name = byId('hud_menu_tab_name').value.trim();
        const icon = byId('hud_menu_tab_icon').value.trim();
        if (!name) {
            showError(errorEl, 'Tab name is required.');
            return;
        }

        const existing = editingTabId ? findTab(settings, editingTabId) : null;
        const oldBgPath = existing?.background?.path ?? '';
        const draft = tabBgDraft ?? makeBackgroundSlotDraft(existing?.background);
        let backgroundPath = draft.path;
        if (draft.pendingBase64) {
            const saveButton = byId('hud_menu_tab_save');
            if (saveButton) {
                if (saveButton.disabled) return;
                saveButton.disabled = true;
                saveButton.textContent = 'Saving…';
            }
            try {
                backgroundPath = await uploadIconFile(
                    draft.pendingBase64,
                    `${editingTabId || uid('tab')}_bg`,
                );
            } catch (error) {
                if (saveButton) {
                    saveButton.disabled = false;
                    saveButton.textContent = 'Save';
                }
                console.error(`[${MODULE_NAME}] Tab background upload failed`, error);
                showError(errorEl, 'Could not upload the background image. Please try again.');
                return;
            }
            if (saveButton) {
                saveButton.disabled = false;
                saveButton.textContent = 'Save';
            }
            draft.path = backgroundPath;
            draft.pendingBase64 = '';
            draft.pendingDataUrl = '';
        }
        const background = { path: backgroundPath, opacity: backgroundOpacityValue(draft.opacity) };

        if (existing) {
            existing.name = name.slice(0, MAX_TAB_NAME_LENGTH);
            existing.icon = icon.slice(0, MAX_EMOJI_LENGTH);
            existing.background = background;
            saveSettings();
            if (oldBgPath && oldBgPath !== background.path) releaseIconPaths([oldBgPath]);
            notify('success', 'Tab saved');
            setView('tabEditor');
            return;
        }

        const tab = createTab(name, icon);
        tab.background = background;
        settings.tabs.push(tab);
        editingTabId = tab.id;
        activeTabId = tab.id;
        saveSettings();
        notify('success', 'Tab created');
        setView('tabEditor');
    }

    async function deleteTab() {
        const settings = getSettings();
        const tab = findTab(settings, editingTabId);
        if (!tab) return;

        const count = tab.items.length;
        const ok = await confirmDialog({
            title: 'Delete tab?',
            text: count > 0
                ? `Delete "${tab.name}" and its ${count} tracker${count === 1 ? '' : 's'}?`
                : `Delete "${tab.name}"?`,
            confirmLabel: 'Delete tab',
        });
        if (!ok) return;

        const iconPaths = tabIconPathsOf(tab);
        const index = settings.tabs.findIndex(item => item.id === tab.id);
        if (index !== -1) settings.tabs.splice(index, 1);
        if (activeTabId === tab.id) activeTabId = settings.tabs[0]?.id ?? null;
        editingTabId = null;
        saveSettings();
        releaseIconPaths(iconPaths);
        commitTrackerChange();
        notify('success', 'Tab deleted');
        setView('settings');
    }

    async function deleteTracker(tabId, trackerId) {
        const settings = getSettings();
        const found = findTracker(settings, trackerId);
        if (!found) return;

        const ok = await confirmDialog({
            title: 'Delete tracker?',
            text: `Delete "${found.tracker.label}"? Its prompt will no longer be sent to the AI.`,
            confirmLabel: 'Delete',
        });
        if (!ok) return;

        const iconPaths = iconPathsOf(found.tracker);
        found.tab.items.splice(found.index, 1);
        saveSettings();
        releaseIconPaths(iconPaths);
        commitTrackerChange();
        renderTabEditorTrackers();
        notify('success', 'Tracker deleted');
    }

    /* ---------- Views ---------- */

    function setView(next) {
        if (next !== 'main') {
            cancelLayoutDrag();
            layoutEditing = false;
        }
        view = next;
        const isMain = view === 'main';
        const isSettings = view === 'settings';
        const isEditor = view === 'tabEditor';
        const isApi = view === 'api';

        setHidden(byId('hud_menu_main'), !isMain);
        setHidden(byId('hud_menu_settings'), !isSettings);
        setHidden(byId('hud_menu_tab_editor'), !isEditor);
        setHidden(byId('hud_menu_api_page'), !isApi);
        setHidden(byId('hud_menu_back'), isMain);
        setHidden(byId('hud_menu_settings_btn'), !isMain);

        const title = byId('hud_menu_title');
        if (isMain) {
            title.textContent = 'HUD Menu';
        } else if (isSettings) {
            title.textContent = 'Settings';
        } else if (isApi) {
            title.textContent = 'Custom API';
        } else {
            const settings = getSettings();
            const tab = editingTabId ? findTab(settings, editingTabId) : null;
            title.textContent = tab ? tab.name : 'New Tab';
        }

        if (isMain) renderMain();
        else if (isSettings) renderSettings();
        else if (isApi) renderApiPage();
        else renderTabEditor();
    }

    function openOverlay() {
        options.requestRecompute?.();
        // Show the overlay first so the cards container has a real width for the pixel layout.
        byId('hud_menu_overlay').classList.remove('hud-menu-hidden');
        setView('main');
    }

    function closeOverlay() {
        if (sheet) closeTrackerSheet();
        closeEndpointSheet();
        closeCropModal();
        closeProfileRenameDialog();
        closeCharacterPicker();
        cancelLayoutDrag();
        layoutEditing = false;
        byId('hud_menu_overlay').classList.add('hud-menu-hidden');
        view = 'main';
    }

    function toggleOverlay() {
        if (isOpen()) closeOverlay();
        else openOverlay();
    }

    /* ---------- Tracker sheet ---------- */

    function setSelectedSeg(containerId, value) {
        const container = byId(containerId);
        for (const button of container.querySelectorAll('.hud-menu-seg-btn')) {
            const isActive = button.dataset.value === value;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
    }

    function getSelectedSeg(containerId) {
        const active = byId(containerId).querySelector('.hud-menu-seg-btn.is-active');
        return active?.dataset.value ?? '';
    }

    function updateSheetVisibility() {
        const type = getSelectedSeg('hud_menu_tr_type') || 'text';
        const source = getSelectedSeg('hud_menu_tr_subject_source') || 'single';
        const isBar = type === 'bar';
        const isGroup = type === 'group';
        const isList = type === 'list';
        const isImage = type === 'image';
        setHidden(byId('hud_menu_tr_text_opts'), type !== 'text');
        setHidden(byId('hud_menu_tr_value_opts'), type !== 'value');
        setHidden(byId('hud_menu_tr_list_opts'), !isList);
        setHidden(byId('hud_menu_tr_bar_opts'), !isBar);
        setHidden(byId('hud_menu_tr_group_opts'), !isGroup);
        setHidden(byId('hud_menu_tr_image_opts'), !isImage);
        setHidden(byId('hud_menu_tr_prompt_field'), isImage);
        setHidden(byId('hud_menu_tr_font_size_field'), isImage);
        setHidden(byId('hud_menu_tr_hscroll_field'), isImage);
        setHidden(byId('hud_menu_tr_bg_field'), isImage);
        setHidden(byId('hud_menu_tr_icon_field'), isImage);
        setHidden(byId('hud_menu_tr_delta_depth_field'), isList || isImage);
        setHidden(byId('hud_menu_tr_fixed_opts'), !isBar || source !== 'fixed');
        setHidden(byId('hud_menu_tr_dynamic_opts'), !isBar || source !== 'dynamic');

        const hints = {
            text: 'Free text of any length. For several values in one card, add a Group tracker instead.',
            value: 'A single number (integer or decimal) that is safe to calculate with. The AI returns only the number; an optional unit is appended on the HUD.',
            list: 'A list of entries such as quests, inventory notes or log lines. Each entry has a title; tap the title on the HUD to expand its details.',
            bar: 'One or more progress bars, for a single thing or one card per subject.',
            group: 'Related trackers of different types (Text, Value, List, Progress bar or Image) in one group card. Add items below and choose a data type for each.',
            image: 'A decorative image block, e.g. a character portrait. It is not a tracker: nothing is sent to the AI and no JSON is parsed. Upload an image, pick Normal or Round border, and resize the block in Customize layout.',
        };
        byId('hud_menu_tr_type_hint').textContent = hints[type] ?? '';
        if (sheet) updateTrackerImageUI();

        const subjectHints = {
            single: 'One value per bar, e.g. Hunger or HP.',
            fixed: 'One card per listed name.',
            dynamic: 'One card per subject the AI reports from the story.',
        };
        byId('hud_menu_tr_subject_hint').textContent = subjectHints[source] ?? '';
    }

    function makeMeterNumberInput(className, value, label) {
        const input = document.createElement('input');
        input.type = 'number';
        input.step = 'any';
        input.inputMode = 'decimal';
        input.className = className;
        input.value = String(value);
        input.setAttribute('aria-label', label);
        return input;
    }

    function makeMeterField(labelText, input) {
        const label = document.createElement('label');
        label.append(make('span', '', labelText), input);
        return label;
    }

    function makeMoveButtons() {
        const up = make('button', 'hud-menu-move-btn hud-menu-move-up interactable');
        up.type = 'button';
        up.title = 'Move up';
        up.setAttribute('aria-label', 'Move up');
        up.append(makeIcon('fa-solid fa-arrow-up'));
        const down = make('button', 'hud-menu-move-btn hud-menu-move-down interactable');
        down.type = 'button';
        down.title = 'Move down';
        down.setAttribute('aria-label', 'Move down');
        down.append(makeIcon('fa-solid fa-arrow-down'));
        return { up, down };
    }

    function updateMoveButtons(list, rowSelector) {
        if (!list) return;
        const rows = [...list.children].filter(el => el.matches?.(rowSelector));
        const single = rows.length <= 1;
        rows.forEach((row, index) => {
            const head = row.querySelector(':scope > .hud-menu-meter-edit-head, :scope > .hud-menu-group-item-head');
            if (!head) return;
            const up = head.querySelector('.hud-menu-move-up');
            const down = head.querySelector('.hud-menu-move-down');
            if (up) {
                up.classList.toggle('hud-menu-hidden', single);
                up.disabled = index === 0;
            }
            if (down) {
                down.classList.toggle('hud-menu-hidden', single);
                down.disabled = index === rows.length - 1;
            }
        });
    }

    function refreshRowPlaceholders(list, rowSelector) {
        if (!list) return;
        const isBarList = list.id === 'hud_menu_tr_bars' || list.classList.contains('hud-menu-group-bars');
        const rows = [...list.children].filter(el => el.matches?.(rowSelector));
        rows.forEach((row, index) => {
            const input = row.querySelector(':scope > .hud-menu-meter-edit-head .hud-menu-meter-label-input');
            if (!input) return;
            input.placeholder = isBarList
                ? (index === 0 ? 'Main bar name, e.g. Value' : 'Bar name, e.g. Spark')
                : (index === 0 ? 'Field name, e.g. Time' : 'Field name, e.g. Location');
        });
    }

    function moveRow(button) {
        const row = button.closest('.hud-menu-meter-edit, .hud-menu-group-item');
        const list = row?.parentElement;
        if (!row || !list) return;
        const movingUp = button.classList.contains('hud-menu-move-up');
        const sibling = movingUp ? row.previousElementSibling : row.nextElementSibling;
        if (!sibling) return;
        if (movingUp) list.insertBefore(row, sibling);
        else list.insertBefore(sibling, row);
        if (row.classList.contains('hud-menu-group-item')) updateGroupRemoveButtons();
        else if (list.id === 'hud_menu_tr_bars' || list.classList.contains('hud-menu-group-bars')) updateBarRemoveButtons(list);
        else updateFieldRemoveButtons(list);
        setSheetError('');
    }

    function createBarRow(bar = {}, index = 0) {
        const row = make('div', 'hud-menu-meter-edit');
        if (bar.key) row.dataset.key = bar.key;

        const head = make('div', 'hud-menu-meter-edit-head');
        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.maxLength = MAX_LABEL_LENGTH;
        labelInput.autocomplete = 'off';
        labelInput.placeholder = index === 0 ? 'Main bar name, e.g. Value' : 'Bar name, e.g. Spark';
        labelInput.className = 'hud-menu-meter-label-input';
        labelInput.value = bar.label ?? '';
        labelInput.setAttribute('aria-label', 'Bar name');

        const removeBtn = make('button', 'hud-menu-meter-remove interactable');
        removeBtn.type = 'button';
        removeBtn.title = 'Remove bar';
        removeBtn.setAttribute('aria-label', 'Remove bar');
        removeBtn.append(makeIcon('fa-solid fa-trash'));
        const move = makeMoveButtons();
        head.append(labelInput, move.up, move.down, removeBtn);

        const grid = make('div', 'hud-menu-meter-edit-grid');
        const minInput = makeMeterNumberInput('hud-menu-meter-min', bar.min ?? 0, 'Min');
        const maxInput = makeMeterNumberInput('hud-menu-meter-max', bar.max ?? (index === 0 ? DEFAULT_BAR_MAX : 10), 'Max');
        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.className = 'hud-menu-meter-color';
        colorInput.value = bar.color ?? METER_COLORS[index % METER_COLORS.length];
        colorInput.setAttribute('aria-label', 'Bar color');

        grid.append(
            makeMeterField('Min', minInput),
            makeMeterField('Max', maxInput),
            makeMeterField('Color', colorInput),
        );
        const deltaLabel = make('label', 'hud-menu-check hud-menu-meter-delta');
        const deltaInput = document.createElement('input');
        deltaInput.type = 'checkbox';
        deltaInput.className = 'hud-menu-meter-show-delta';
        deltaInput.checked = bar.showDelta === true;
        deltaLabel.append(deltaInput, document.createTextNode('Show change (↑/↓)'));
        row.append(head, grid, deltaLabel);
        return row;
    }

    function updateBarRemoveButtons(list = byId('hud_menu_tr_bars')) {
        if (!list) return;
        const rows = list.querySelectorAll('.hud-menu-meter-edit');
        for (const button of list.querySelectorAll('.hud-menu-meter-remove')) {
            button.classList.toggle('hud-menu-hidden', rows.length <= 1);
        }
        updateMoveButtons(list, '.hud-menu-meter-edit');
        refreshRowPlaceholders(list, '.hud-menu-meter-edit');
    }

    function renderBarRows(bars, list = byId('hud_menu_tr_bars')) {
        if (!list) return;
        list.replaceChildren();
        const items = Array.isArray(bars) && bars.length > 0 ? bars : [{}];
        items.forEach((bar, index) => {
            list.append(createBarRow(bar, index));
        });
        updateBarRemoveButtons(list);
    }

    function readBarRows(list = byId('hud_menu_tr_bars')) {
        const rows = [...(list?.querySelectorAll('.hud-menu-meter-edit') ?? [])];
        if (rows.length === 0) return { error: 'Add at least one bar.' };
        if (rows.length > MAX_BARS) return { error: `A tracker can have at most ${MAX_BARS} bars.` };

        const bars = [];
        for (const [index, row] of rows.entries()) {
            const rawLabel = row.querySelector('.hud-menu-meter-label-input')?.value.trim() ?? '';
            const label = (rawLabel || (index === 0 ? 'Value' : `Bar ${index + 1}`)).slice(0, MAX_LABEL_LENGTH);

            const minRaw = row.querySelector('.hud-menu-meter-min')?.value.trim() ?? '';
            const maxRaw = row.querySelector('.hud-menu-meter-max')?.value.trim() ?? '';
            const min = minRaw === '' ? NaN : Number(minRaw);
            const max = maxRaw === '' ? NaN : Number(maxRaw);
            if (!Number.isFinite(min) || !Number.isFinite(max)) {
                return { error: `"${label}": Min and Max must be numbers.` };
            }
            if (max <= min) return { error: `"${label}": Max must be greater than Min.` };

            const color = row.querySelector('.hud-menu-meter-color')?.value ?? METER_COLORS[index % METER_COLORS.length];
            const bar = { label, min, max, color };
            if (row.dataset.key) bar.key = row.dataset.key;
            if (row.querySelector('.hud-menu-meter-show-delta')?.checked) bar.showDelta = true;
            bars.push(bar);
        }
        return { bars };
    }

    function updateFieldIconPreview(row) {
        const preview = row?.querySelector('.hud-menu-field-icon-preview');
        if (!preview) return;
        const state = row._iconState ?? {};
        preview.replaceChildren();
        if (state.pendingDataUrl || state.iconPath) {
            const img = document.createElement('img');
            img.src = state.pendingDataUrl || state.iconPath;
            img.alt = '';
            img.className = 'hud-menu-icon-img';
            preview.append(img);
        } else if (state.emoji) {
            preview.textContent = state.emoji;
        } else {
            preview.append(makeIcon('fa-solid fa-image'));
        }
    }

    function createFieldRow(field = {}, index = 0, options = {}) {
        const row = make('div', 'hud-menu-meter-edit');
        if (field.key) row.dataset.key = field.key;
        row._iconState = {
            emoji: typeof field.emoji === 'string' ? field.emoji : '',
            iconPath: typeof field.iconPath === 'string' ? field.iconPath : '',
            pendingBase64: '',
            pendingDataUrl: '',
        };

        const head = make('div', 'hud-menu-meter-edit-head');
        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.maxLength = MAX_LABEL_LENGTH;
        labelInput.autocomplete = 'off';
        labelInput.placeholder = index === 0 ? 'Field name, e.g. Time' : 'Field name, e.g. Location';
        labelInput.className = 'hud-menu-meter-label-input';
        labelInput.value = field.label ?? '';
        labelInput.setAttribute('aria-label', 'Field name');

        const removeBtn = make('button', 'hud-menu-meter-remove interactable');
        removeBtn.type = 'button';
        removeBtn.title = 'Remove field';
        removeBtn.setAttribute('aria-label', 'Remove field');
        removeBtn.append(makeIcon('fa-solid fa-trash'));
        const move = makeMoveButtons();
        head.append(labelInput, move.up, move.down, removeBtn);

        const iconRow = make('div', 'hud-menu-field-icon-row');
        const preview = make('span', 'hud-menu-field-icon-preview');
        preview.setAttribute('aria-hidden', 'true');
        const emojiInput = document.createElement('input');
        emojiInput.type = 'text';
        emojiInput.maxLength = 8;
        emojiInput.autocomplete = 'off';
        emojiInput.placeholder = 'Emoji';
        emojiInput.className = 'hud-menu-field-emoji';
        emojiInput.value = row._iconState.emoji;
        emojiInput.setAttribute('aria-label', 'Field icon emoji');
        const uploadBtn = make('button', 'hud-menu-btn hud-menu-field-upload interactable');
        uploadBtn.type = 'button';
        uploadBtn.append(makeIcon('fa-solid fa-upload'), document.createTextNode(' Image'));
        const removeIconBtn = make('button', 'hud-menu-btn hud-menu-field-icon-remove interactable');
        removeIconBtn.type = 'button';
        removeIconBtn.textContent = 'Remove';
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = ICON_ACCEPT;
        fileInput.className = 'hud-menu-field-file hud-menu-hidden';
        iconRow.append(preview, emojiInput, uploadBtn, removeIconBtn, fileInput);

        const deltaLabel = make('label', 'hud-menu-check hud-menu-meter-delta');
        const deltaInput = document.createElement('input');
        deltaInput.type = 'checkbox';
        deltaInput.className = 'hud-menu-meter-show-delta';
        deltaInput.checked = field.showDelta === true;
        deltaLabel.append(deltaInput, document.createTextNode('Show change (↑/↓)'));
        row.append(head, iconRow);
        if (options.allowDelta !== false) row.append(deltaLabel);
        updateFieldIconPreview(row);
        return row;
    }

    function updateFieldRemoveButtons(list = byId('hud_menu_tr_fields')) {
        if (!list) return;
        const rows = list.querySelectorAll('.hud-menu-meter-edit');
        for (const button of list.querySelectorAll('.hud-menu-meter-remove')) {
            button.classList.toggle('hud-menu-hidden', rows.length <= 1);
        }
        // Field icons are only shown on text trackers with two or more fields.
        for (const iconRow of list.querySelectorAll('.hud-menu-field-icon-row')) {
            iconRow.classList.toggle('hud-menu-hidden', rows.length <= 1);
        }
        updateMoveButtons(list, '.hud-menu-meter-edit');
        refreshRowPlaceholders(list, '.hud-menu-meter-edit');
    }

    function renderFieldRows(fields, list = byId('hud_menu_tr_fields'), options = {}) {
        if (!list) return;
        list.replaceChildren();
        const items = Array.isArray(fields) && fields.length > 0 ? fields : [{}];
        items.forEach((field, index) => {
            list.append(createFieldRow(field, index, options));
        });
        updateFieldRemoveButtons(list);
    }

    function readFieldRows(list = byId('hud_menu_tr_fields'), options = {}) {
        const rows = [...(list?.querySelectorAll('.hud-menu-meter-edit') ?? [])];
        if (rows.length === 0) return { error: 'Add at least one field.' };
        const errorSubject = options.errorSubject ?? 'A text group';
        if (rows.length > MAX_FIELDS) return { error: `${errorSubject} can have at most ${MAX_FIELDS} fields.` };

        const fields = [];
        rows.forEach((row, index) => {
            const rawLabel = row.querySelector('.hud-menu-meter-label-input')?.value.trim() ?? '';
            const fallbackLabel = options.defaultLabels?.[index] ?? (index === 0 ? 'Value' : `Field ${index + 1}`);
            const label = (rawLabel || fallbackLabel).slice(0, MAX_LABEL_LENGTH);
            const iconState = row._iconState ?? {};
            const emoji = typeof iconState.emoji === 'string' ? iconState.emoji.trim().slice(0, MAX_EMOJI_LENGTH) : '';
            const field = {
                label,
                emoji,
                iconPath: emoji ? '' : (typeof iconState.iconPath === 'string' ? iconState.iconPath : ''),
            };
            if (!emoji && iconState.pendingBase64) field.pendingBase64 = iconState.pendingBase64;
            if (row.dataset.key) field.key = row.dataset.key;
            if (options.allowDelta !== false && row.querySelector('.hud-menu-meter-show-delta')?.checked) field.showDelta = true;
            fields.push(field);
        });
        return { fields };
    }

    function renderListFieldRows(fields) {
        const defaults = DEFAULT_LIST_FIELDS.map(field => ({
            key: field.key,
            label: field.label,
            emoji: '',
            iconPath: '',
        }));
        renderFieldRows(
            Array.isArray(fields) && fields.length > 0 ? fields : defaults,
            byId('hud_menu_tr_list_fields'),
            {
                allowDelta: false,
                defaultLabels: DEFAULT_LIST_FIELDS.map(field => field.label),
                errorSubject: 'A list',
            },
        );
    }

    function readListFieldRows() {
        return readFieldRows(byId('hud_menu_tr_list_fields'), {
            allowDelta: false,
            defaultLabels: DEFAULT_LIST_FIELDS.map(field => field.label),
            errorSubject: 'A list',
        });
    }

    function updateIconPreview() {
        const preview = byId('hud_menu_tr_icon_preview');
        if (!preview) return;
        preview.replaceChildren();
        if (!sheet) return;
        preview.classList.toggle('hud-menu-icon-circle', sheet.iconShape === 'circle');

        if (sheet.icon.pendingDataUrl || sheet.icon.iconPath) {
            const img = document.createElement('img');
            img.src = sheet.icon.pendingDataUrl || sheet.icon.iconPath;
            img.alt = '';
            img.className = 'hud-menu-icon-img';
            preview.append(img);
        } else if (sheet.icon.emoji) {
            preview.textContent = sheet.icon.emoji;
        } else {
            preview.append(makeIcon('fa-solid fa-image'));
        }
    }

    function updateGroupIconPreview(row) {
        const preview = row?.querySelector('.hud-menu-group-icon-preview');
        if (!preview) return;
        const state = row._iconState ?? {};
        preview.replaceChildren();
        if (state.pendingDataUrl || state.iconPath) {
            const img = document.createElement('img');
            img.src = state.pendingDataUrl || state.iconPath;
            img.alt = '';
            img.className = 'hud-menu-icon-img';
            preview.append(img);
        } else if (state.emoji) {
            preview.textContent = state.emoji;
        } else {
            preview.append(makeIcon('fa-solid fa-image'));
        }
    }

    function updateImageSlotElement(slot, state) {
        if (!slot || !state) return;
        const img = slot.querySelector('.hud-menu-bg-preview-img');
        const empty = slot.querySelector('.hud-menu-bg-preview-empty');
        const removeBtn = slot.querySelector('.hud-menu-bg-remove');
        const src = state.pendingDataUrl || state.path || '';
        if (img) {
            if (src) {
                if (img.getAttribute('src') !== src) img.src = src;
                setHidden(img, false);
            } else {
                img.removeAttribute('src');
                setHidden(img, true);
            }
        }
        if (empty) setHidden(empty, Boolean(src));
        if (removeBtn) setHidden(removeBtn, !src);
    }

    function updateImageSlotUI(containerId, state) {
        const slot = byId(containerId)?.querySelector('.hud-menu-bg-slot[data-bg-slot="image"]');
        if (slot) updateImageSlotElement(slot, state);
    }

    function updateTrackerImageUI() {
        if (!sheet) return;
        updateImageSlotUI('hud_menu_tr_image_opts', sheet.image);
        setSelectedSeg('hud_menu_tr_image_border', sheet.image.border);
    }

    function updateGroupImageUI(row) {
        if (!row?._imageDraft) return;
        updateImageSlotElement(row.querySelector('.hud-menu-image-slot'), row._imageDraft);
        const seg = row.querySelector('.hud-menu-group-image-border');
        if (!seg) return;
        for (const button of seg.querySelectorAll('.hud-menu-seg-btn')) {
            const active = button.dataset.value === (row._imageDraft.border === 'round' ? 'round' : 'normal');
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        }
    }

    function makeBackgroundSlotDraft(slot) {
        const path = typeof slot?.path === 'string' ? slot.path : '';
        const opacity = slot && Number.isFinite(Number(slot.opacity))
            ? backgroundOpacityValue(slot.opacity)
            : DEFAULT_BACKGROUND_OPACITY;
        return { path, opacity, pendingBase64: '', pendingDataUrl: '' };
    }

    function makeTrackerBackgroundDraft(background) {
        const bg = background && typeof background === 'object' ? background : {};
        const mode = BACKGROUND_MODES.includes(bg.mode) ? bg.mode : 'none';
        return {
            mode,
            card: makeBackgroundSlotDraft(bg.card),
            header: makeBackgroundSlotDraft(bg.header),
            body: makeBackgroundSlotDraft(bg.body),
        };
    }

    function backgroundSlotElement(containerId, slotName) {
        return byId(containerId)?.querySelector(`.hud-menu-bg-slot[data-bg-slot="${slotName}"]`) ?? null;
    }

    function updateBackgroundSlotUI(containerId, slotName, state) {
        const slot = backgroundSlotElement(containerId, slotName);
        if (!slot || !state) return;
        const opacity = backgroundOpacityValue(state.opacity);
        const percent = Math.round(opacity * 100);
        const img = slot.querySelector('.hud-menu-bg-preview-img');
        const empty = slot.querySelector('.hud-menu-bg-preview-empty');
        const removeBtn = slot.querySelector('.hud-menu-bg-remove');
        const opacityInput = slot.querySelector('.hud-menu-bg-opacity-input');
        const opacityValue = slot.querySelector('.hud-menu-bg-opacity-value');
        const src = state.pendingDataUrl || state.path || '';
        if (img) {
            if (src) {
                if (img.getAttribute('src') !== src) img.src = src;
                img.style.opacity = String(opacity);
                setHidden(img, false);
            } else {
                img.removeAttribute('src');
                img.style.opacity = '';
                setHidden(img, true);
            }
        }
        if (empty) setHidden(empty, Boolean(src));
        if (removeBtn) setHidden(removeBtn, !src);
        if (opacityInput) opacityInput.value = String(percent);
        if (opacityValue) opacityValue.textContent = `${percent}%`;
    }

    function updateTrackerBackgroundUI() {
        if (!sheet) return;
        const bg = sheet.background;
        setSelectedSeg('hud_menu_tr_bg_mode', bg.mode);
        setHidden(byId('hud_menu_tr_bg_card_opts'), bg.mode !== 'card');
        setHidden(byId('hud_menu_tr_bg_split_opts'), bg.mode !== 'split');
        updateBackgroundSlotUI('hud_menu_tr_bg_controls', 'card', bg.card);
        updateBackgroundSlotUI('hud_menu_tr_bg_controls', 'header', bg.header);
        updateBackgroundSlotUI('hud_menu_tr_bg_controls', 'body', bg.body);
    }

    function updateTabBackgroundUI() {
        if (!tabBgDraft) return;
        updateBackgroundSlotUI('hud_menu_tab_bg_controls', 'tab', tabBgDraft);
    }

    /* ---------- Background crop target boxes ---------- */

    function trackerFormDescriptor() {
        const type = getSelectedSeg('hud_menu_tr_type') || 'text';
        if (type === 'bar') {
            const barCount = byId('hud_menu_tr_bars')?.querySelectorAll('.hud-menu-meter-edit').length || 1;
            const source = getSelectedSeg('hud_menu_tr_subject_source') || 'single';
            return { type: 'bar', barCount, kind: source === 'single' ? 'bar-single' : 'bar-subject' };
        }
        if (type === 'group') {
            const childCount = byId('hud_menu_tr_group_items')?.querySelectorAll('.hud-menu-group-item').length || 1;
            return { type: 'group', childCount };
        }
        if (type === 'list') {
            const fieldCount = byId('hud_menu_tr_list_fields')?.querySelectorAll('.hud-menu-meter-edit').length || 2;
            return { type: 'list', fieldCount };
        }
        if (type === 'value') return { type: 'value' };
        if (type === 'image') return { type: 'image' };
        const fieldCount = byId('hud_menu_tr_fields')?.querySelectorAll('.hud-menu-meter-edit').length || 1;
        return { type: 'text', fieldCount };
    }

    /**
     * Layout rectangle of the tracker's card at the saved layout size.
     * The main view is hidden while the tracker editor is open, so this uses the tab's
     * stored pixel layout instead of measuring the DOM.
     */
    function trackerLayoutRect(tabId, trackerId) {
        const settings = getSettings();
        const tab = findTab(settings, tabId);
        const width = Math.max(MIN_CARD_WIDTH, Math.round(Number(tab?.layoutWidth) || REFERENCE_LAYOUT_WIDTH));
        if (trackerId && tab) {
            const tracker = tab.items.find(item => item.id === trackerId);
            if (tracker) {
                const items = buildRenderItems(tab);
                const placements = resolveLayout(items, tab.layout, { width, storedWidth: tab.layoutWidth });
                const item = items.find(entry => entry.id === tracker.id || cardBaseId(entry.id) === tracker.id);
                if (item && placements[item.id]) return placements[item.id];
                return defaultSize({
                    type: tracker.type,
                    kind: subjectSourceOf(tracker) === 'single' ? 'bar-single' : 'bar-subject',
                    barCount: barsOf(tracker).length,
                    fieldCount: fieldsOf(tracker).length,
                    childCount: groupChildrenOf(tracker).length,
                }, width);
            }
        }
        return defaultSize(trackerFormDescriptor(), width);
    }

    /**
     * Pixel size of the area a background image covers on a tracker card at its current
     * layout size: the whole card (inside the border), the title bar (head content width
     * plus the 8px side overhangs, 44px tall with its background padding) or the content
     * area (inside padding, below the 32px title row and its 8px gap).
     */
    function trackerBackgroundBox(slotName) {
        if (!sheet) return { w: 358, h: 200 };
        const cached = cardBoxCache.get(`${sheet.tabId}:${sheet.trackerId ?? sheet.draftId}`);
        if (cached) {
            if (slotName === 'card') {
                if (cached.imageW > 0 && cached.imageH > 0) return { w: cached.imageW, h: cached.imageH };
                return { w: Math.max(1, cached.cardW - 2), h: Math.max(1, cached.cardH - 2) };
            }
            // Split backgrounds bleed edge to edge: 12px top + title row + 8px bottom.
            // In a split card the head rect already includes that padding; otherwise add it.
            const splitRendered = Boolean(cached.headHasBg || cached.cardHasSplitBg);
            const splitHeadH = SPLIT_HEAD_CONTENT_H + SPLIT_HEAD_CHROME_H;
            const headTotal = splitRendered
                ? (cached.headH > 0 ? cached.headH : splitHeadH)
                : (cached.headH > 0 ? cached.headH : SPLIT_HEAD_CONTENT_H) + SPLIT_HEAD_CHROME_H;
            if (slotName === 'header') {
                if (cached.headHasBg && cached.headW > 0 && cached.headH > 0) {
                    return { w: cached.headW, h: cached.headH };
                }
                return { w: Math.max(1, cached.cardW - 2), h: headTotal };
            }
            if (cached.valueHasBg && cached.valueW > 0 && cached.valueH > 0) {
                return { w: cached.valueW, h: cached.valueH };
            }
            return { w: Math.max(1, cached.cardW - 2), h: Math.max(1, cached.cardH - 2 - headTotal) };
        }
        const rect = trackerLayoutRect(sheet.tabId, sheet.trackerId);
        const cardW = Math.max(MIN_CARD_WIDTH, Math.round(Number(rect?.w) || REFERENCE_LAYOUT_WIDTH));
        const cardH = Math.max(MIN_CARD_HEIGHT, Math.round(Number(rect?.h) || 0));
        if (slotName === 'card') return { w: Math.max(1, cardW - 2), h: Math.max(1, cardH - 2) };
        if (slotName === 'header') return { w: Math.max(1, cardW - 2), h: SPLIT_HEAD_CONTENT_H + SPLIT_HEAD_CHROME_H };
        return { w: Math.max(1, cardW - 2), h: Math.max(1, cardH - 2 - SPLIT_HEAD_CONTENT_H - SPLIT_HEAD_CHROME_H) };
    }

    function tabBackgroundBox(tabId) {
        const cached = tabId ? tabBoxCache.get(tabId) : null;
        if (cached && cached.w > 2 && cached.h > 2) {
            return { w: cached.w - 2, h: cached.h - 2 };
        }
        // New tab (or not rendered yet): approximate the button box from its name/icon.
        const name = byId('hud_menu_tab_name')?.value.trim() || 'Tab';
        const icon = byId('hud_menu_tab_icon')?.value.trim() || '';
        const width = 28 + (icon ? 18 + 6 : 0) + Math.max(1, name.length) * 8.2;
        return { w: Math.max(1, Math.round(width)), h: 36 };
    }

    /** Width of the Group card content area at the tracker's current size. */
    function groupListWidth() {
        if (!sheet) return REFERENCE_LAYOUT_WIDTH - 30;
        const cached = cardBoxCache.get(`${sheet.tabId}:${sheet.trackerId ?? sheet.draftId}`);
        if (cached?.listW > 0) return Math.max(MIN_CARD_WIDTH, cached.listW);
        if (cached?.valueW > 0) return Math.max(MIN_CARD_WIDTH, cached.valueW - 11);
        const rect = trackerLayoutRect(sheet.tabId, sheet.trackerId);
        return Math.max(MIN_CARD_WIDTH, Math.round(Number(rect?.w) || REFERENCE_LAYOUT_WIDTH) - 41);
    }

    /**
     * Pixel size of a Group image item's block: its saved freeform rectangle when there is
     * one, otherwise the default flow block (full group width, 140px tall).
     */
    function groupItemImageBox(row) {
        const childKey = row?.dataset.key || '';
        if (sheet && childKey) {
            const cached = cardBoxCache.get(`${sheet.tabId}:${sheet.trackerId ?? sheet.draftId}`);
            const measured = cached?.groupImages?.[childKey];
            if (measured && measured.w > 0 && measured.h > 0) return { w: measured.w, h: measured.h };
        }
        const tracker = sheet?.trackerId ? findTracker(getSettings(), sheet.trackerId)?.tracker : null;
        const stored = tracker?.groupLayout;
        const rect = childKey && stored?.items ? sanitizeRect(stored.items[childKey]) : null;
        const listWidth = groupListWidth();
        if (rect) {
            const storedWidth = Math.max(MIN_CARD_WIDTH, Math.round(Number(stored.width) || listWidth));
            const scale = listWidth / storedWidth;
            return { w: Math.max(1, Math.round(rect.w * scale)), h: Math.max(1, Math.round(rect.h)) };
        }
        return { w: Math.max(1, Math.round(listWidth)), h: 140 };
    }

    function fitBackgroundCropViewport(boxWidth, boxHeight) {
        const ratio = Math.max(0.01, boxWidth / boxHeight);
        const viewWidth = globalThis.innerWidth || 360;
        const viewHeight = globalThis.innerHeight || 600;
        const maxWidth = Math.max(120, Math.min(300, viewWidth - 96));
        const maxHeight = Math.max(96, Math.min(240, viewHeight * 0.42));
        let width = maxWidth;
        let height = width / ratio;
        if (height > maxHeight) {
            height = maxHeight;
            width = height * ratio;
        }
        // Keep decimals so the crop viewport keeps the exact box aspect ratio.
        return {
            width: Math.max(1, Math.round(width * 100) / 100),
            height: Math.max(1, Math.round(height * 100) / 100),
        };
    }

    /* ---------- Icon crop dialog ---------- */

    function cropPointerList() {
        return crop ? [...crop.pointers.values()] : [];
    }

    function cropPointerDistance(points) {
        if (points.length < 2) return 0;
        return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
    }

    function currentCropLayout() {
        if (!crop) return null;
        return resolveIconCrop({
            imageWidth: crop.source.width,
            imageHeight: crop.source.height,
            viewportSize: crop.viewportSize,
            viewportWidth: crop.viewportWidth,
            viewportHeight: crop.viewportHeight,
            zoom: crop.zoom,
            offsetX: crop.offsetX,
            offsetY: crop.offsetY,
        });
    }

    function clampCropAndRender() {
        if (!crop) return;
        const layout = currentCropLayout();
        crop.zoom = layout.zoom;
        crop.offsetX = layout.offsetX;
        crop.offsetY = layout.offsetY;
        const imgEl = byId('hud_menu_crop_image');
        if (imgEl) {
            imgEl.style.width = `${layout.displayWidth}px`;
            imgEl.style.height = `${layout.displayHeight}px`;
            imgEl.style.left = `${(crop.viewportWidth - layout.displayWidth) / 2 + layout.offsetX}px`;
            imgEl.style.top = `${(crop.viewportHeight - layout.displayHeight) / 2 + layout.offsetY}px`;
        }
        const slider = byId('hud_menu_crop_zoom');
        if (slider) slider.value = String(Math.round(crop.zoom * 100) / 100);
    }

    function closeCropModal() {
        if (!crop) return;
        const active = crop;
        crop = null;
        try {
            active.source.revoke();
        } catch {
            // Ignore revoke errors.
        }
        const imgEl = byId('hud_menu_crop_image');
        if (imgEl) {
            imgEl.removeAttribute('src');
            imgEl.style.width = '';
            imgEl.style.height = '';
            imgEl.style.left = '';
            imgEl.style.top = '';
        }
        const viewport = byId('hud_menu_crop_viewport');
        if (viewport) {
            viewport.style.width = '';
            viewport.style.height = '';
            viewport.style.aspectRatio = '';
        }
        const slider = byId('hud_menu_crop_zoom');
        if (slider) slider.value = '1';
        const dialog = byId('hud_menu_crop');
        dialog.classList.remove('is-background');
        dialog.setAttribute('aria-label', 'Crop icon');
        setHidden(dialog, true);
    }

    async function openCropModal(file, options = {}) {
        if (!sheet) return;
        let source;
        try {
            source = await openIconImage(file);
        } catch (error) {
            if (options.onError) options.onError(error instanceof Error ? error.message : 'Could not read the image.');
            else setSheetError(error instanceof Error ? error.message : 'Could not read the image.');
            return;
        }
        if (!sheet || (options.isActive && !options.isActive())) {
            source.revoke();
            return;
        }
        closeCropModal();

        const shape = options.shape === 'circle'
            ? 'circle'
            : options.onApply ? 'default' : (sheet.iconShape === 'circle' ? 'circle' : 'default');
        crop = {
            mode: 'icon',
            source,
            shape,
            onApply: typeof options.onApply === 'function' ? options.onApply : null,
            onError: typeof options.onError === 'function' ? options.onError : null,
            viewportSize: 1,
            viewportWidth: 1,
            viewportHeight: 1,
            zoom: 1,
            offsetX: 0,
            offsetY: 0,
            pointers: new Map(),
            panStart: null,
            pinchStart: null,
        };

        const title = options.title || (shape === 'circle' ? 'Crop circle avatar' : 'Crop icon');
        const dialog = byId('hud_menu_crop');
        setHidden(dialog, false);
        dialog.classList.remove('is-background', 'is-image-block');
        dialog.style.removeProperty('--hud-crop-radius');
        dialog.classList.toggle('is-circle', shape === 'circle');
        dialog.classList.toggle('is-default', shape !== 'circle');
        dialog.setAttribute('aria-label', title);
        const viewport = byId('hud_menu_crop_viewport');
        viewport.style.width = '';
        viewport.style.height = '';
        viewport.style.aspectRatio = '';
        const rect = viewport.getBoundingClientRect();
        crop.viewportWidth = Math.max(1, Math.round(rect.width || 240));
        crop.viewportHeight = Math.max(1, Math.round(rect.height || rect.width || 240));
        crop.viewportSize = Math.min(crop.viewportWidth, crop.viewportHeight);

        byId('hud_menu_crop_title').textContent = title;
        byId('hud_menu_crop_hint').textContent = options.hint || (shape === 'circle'
            ? 'Drag to move and pinch or slide to zoom. The circle shows how the avatar is framed.'
            : 'Drag to move and pinch or slide to zoom. The frame shows how the icon is cropped.');
        const imgEl = byId('hud_menu_crop_image');
        imgEl.src = source.url;
        const slider = byId('hud_menu_crop_zoom');
        if (slider) {
            slider.min = '1';
            slider.max = String(ICON_CROP_MAX_ZOOM);
            slider.value = '1';
        }
        clampCropAndRender();
    }

    async function openBackgroundCropModal(file, options = {}) {
        let source;
        try {
            source = await openIconImage(file);
        } catch (error) {
            options.onError?.(error instanceof Error ? error.message : 'Could not read the image.');
            return;
        }
        if (options.isActive && !options.isActive()) {
            source.revoke();
            return;
        }
        closeCropModal();

        const boxWidth = Math.max(1, Number(options.box?.w) || 1);
        const boxHeight = Math.max(1, Number(options.box?.h) || 1);
        const output = backgroundCropOutputSize(boxWidth, boxHeight, undefined, globalThis.devicePixelRatio || 1);
        const viewport = fitBackgroundCropViewport(boxWidth, boxHeight);
        crop = {
            mode: 'background',
            source,
            shape: 'default',
            boxWidth,
            boxHeight,
            outputWidth: output.width,
            outputHeight: output.height,
            viewportSize: Math.min(viewport.width, viewport.height),
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            zoom: 1,
            offsetX: 0,
            offsetY: 0,
            pointers: new Map(),
            panStart: null,
            pinchStart: null,
            onApply: options.onApply,
            onError: options.onError,
        };

        const dialog = byId('hud_menu_crop');
        setHidden(dialog, false);
        dialog.classList.remove('is-circle', 'is-image-block');
        dialog.classList.add('is-default', 'is-background');
        dialog.style.removeProperty('--hud-crop-radius');
        dialog.setAttribute('aria-label', options.title || 'Crop background');
        const viewportEl = byId('hud_menu_crop_viewport');
        viewportEl.style.width = `${viewport.width}px`;
        viewportEl.style.height = `${viewport.height}px`;
        viewportEl.style.aspectRatio = 'auto';

        // Image blocks preview the block's own border shape while cropping, so the user
        // sees exactly how the cropped picture will sit in the current layout frame.
        const imageBorder = options.border === 'round' ? 'round' : options.border === 'normal' ? 'normal' : '';
        let cropHint = `Drag to move and pinch or slide to zoom. The frame matches the current box size (${Math.round(boxWidth)} × ${Math.round(boxHeight)} px). If you resize the card later, upload and crop again for a perfect fit.`;
        if (imageBorder) {
            dialog.classList.add('is-image-block');
            const radius = imageBorder === 'round'
                ? '50%'
                : `${Math.max(2, Math.round((Number(options.radiusPx) || 14) * (viewport.width / boxWidth) * 100) / 100)}px`;
            dialog.style.setProperty('--hud-crop-radius', radius);
            cropHint = `Drag to move and pinch or slide to zoom. The frame matches this block's current size (${Math.round(boxWidth)} × ${Math.round(boxHeight)} px) and its ${imageBorder === 'round' ? 'Round' : 'Normal'} border, showing how the picture will look on the HUD. If you resize the block later, upload and crop again for a perfect fit.`;
        }

        const title = options.title || 'Crop background';
        byId('hud_menu_crop_title').textContent = title;
        byId('hud_menu_crop_hint').textContent = cropHint;
        const imgEl = byId('hud_menu_crop_image');
        imgEl.src = source.url;
        const slider = byId('hud_menu_crop_zoom');
        if (slider) {
            slider.min = '1';
            slider.max = String(ICON_CROP_MAX_ZOOM);
            slider.value = '1';
        }
        clampCropAndRender();
    }

    function applyCrop() {
        if (!crop) return;
        const active = crop;
        const layout = currentCropLayout();
        let prepared;
        try {
            prepared = active.mode === 'background'
                ? renderCroppedImage(active.source.img, layout, active.outputWidth, active.outputHeight)
                : renderCroppedIcon(active.source.img, layout);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Could not crop the image.';
            if (active.onError) active.onError(message);
            else setSheetError(message);
            return;
        }
        closeCropModal();
        if (active.mode === 'background' || active.onApply) {
            active.onApply?.(prepared);
            return;
        }
        if (!sheet) return;
        sheet.icon.pendingBase64 = prepared.base64;
        sheet.icon.pendingDataUrl = prepared.dataUrl;
        sheet.icon.iconPath = '';
        sheet.icon.emoji = '';
        const emojiInput = byId('hud_menu_tr_emoji');
        if (emojiInput) emojiInput.value = '';
        setSheetError('');
        updateIconPreview();
    }

    function onCropPointerDown(event) {
        if (!crop) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        crop.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const viewport = byId('hud_menu_crop_viewport');
        try {
            viewport.setPointerCapture(event.pointerId);
        } catch {
            // Pointer capture is optional.
        }
        if (crop.pointers.size === 1) {
            crop.panStart = { x: event.clientX, y: event.clientY, offsetX: crop.offsetX, offsetY: crop.offsetY };
            crop.pinchStart = null;
        } else if (crop.pointers.size === 2) {
            crop.pinchStart = { distance: cropPointerDistance(cropPointerList()), zoom: crop.zoom };
            crop.panStart = null;
        }
    }

    function onCropPointerMove(event) {
        if (!crop || !crop.pointers.has(event.pointerId)) return;
        event.preventDefault();
        crop.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (crop.pointers.size === 1 && crop.panStart) {
            crop.offsetX = crop.panStart.offsetX + (event.clientX - crop.panStart.x);
            crop.offsetY = crop.panStart.offsetY + (event.clientY - crop.panStart.y);
            clampCropAndRender();
        } else if (crop.pointers.size >= 2 && crop.pinchStart) {
            const distance = cropPointerDistance(cropPointerList());
            if (crop.pinchStart.distance > 0 && distance > 0) {
                crop.zoom = clamp(crop.pinchStart.zoom * (distance / crop.pinchStart.distance), 1, ICON_CROP_MAX_ZOOM);
                clampCropAndRender();
            }
        }
    }

    function onCropPointerUp(event) {
        if (!crop) return;
        if (crop.pointers.has(event.pointerId)) crop.pointers.delete(event.pointerId);
        const viewport = byId('hud_menu_crop_viewport');
        try {
            if (viewport?.hasPointerCapture?.(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
        } catch {
            // Pointer capture is optional.
        }
        if (crop.pointers.size === 0) {
            crop.panStart = null;
            crop.pinchStart = null;
        } else if (crop.pointers.size === 1) {
            const [remaining] = cropPointerList();
            crop.panStart = { x: remaining.x, y: remaining.y, offsetX: crop.offsetX, offsetY: crop.offsetY };
            crop.pinchStart = null;
        }
    }

    function onCropWheel(event) {
        if (!crop) return;
        event.preventDefault();
        const step = event.deltaY < 0 ? 0.1 : -0.1;
        crop.zoom = clamp(crop.zoom + step, 1, ICON_CROP_MAX_ZOOM);
        clampCropAndRender();
    }

    function setSheetError(message) {
        showError(byId('hud_menu_tr_error'), message);
        if (message) byId('hud_menu_tr_error').scrollIntoView({ block: 'nearest' });
    }

    function setSheetBusy(busy) {
        const saveButton = byId('hud_menu_tr_save');
        saveButton.disabled = busy;
        saveButton.textContent = busy ? 'Saving…' : 'Save';
    }

    /* ---------- Group item editor ---------- */

    function updateGroupRemoveButtons() {
        const list = byId('hud_menu_tr_group_items');
        if (!list) return;
        const rows = list.querySelectorAll('.hud-menu-group-item');
        for (const button of list.querySelectorAll('.hud-menu-group-remove')) {
            button.classList.toggle('hud-menu-hidden', rows.length <= 1);
        }
        updateMoveButtons(list, '.hud-menu-group-item');
    }

    function groupSubjectSourceOf(row) {
        const active = row?.querySelector('.hud-menu-group-subject .hud-menu-seg-btn.is-active');
        const source = active?.dataset.value;
        return source === 'fixed' || source === 'dynamic' ? source : 'single';
    }

    function updateGroupSubjectVisibility(row) {
        if (!row) return;
        const source = groupSubjectSourceOf(row);
        setHidden(row.querySelector('.hud-menu-group-fixed'), source !== 'fixed');
        setHidden(row.querySelector('.hud-menu-group-dynamic'), source !== 'dynamic');
    }

    function setRowSubjectSource(row, source) {
        if (!row) return;
        const buttons = row.querySelectorAll('.hud-menu-group-subject .hud-menu-seg-btn');
        for (const button of buttons) {
            const isActive = button.dataset.value === source;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        }
        updateGroupSubjectVisibility(row);
    }

    function groupItemTypeLabel(type) {
        if (type === 'bar') return 'Progress bar';
        if (type === 'value') return 'Value';
        if (type === 'list') return 'List';
        if (type === 'image') return 'Image';
        return type === 'text' ? 'Text' : '';
    }

    function updateGroupItemSummary(row) {
        const summary = row?.querySelector('.hud-menu-group-summary');
        if (!summary) return;
        const type = ['text', 'bar', 'value', 'list', 'image'].includes(row.dataset.type) ? row.dataset.type : '';
        if (!type) {
            summary.textContent = '';
            return;
        }
        const name = (row.querySelector('.hud-menu-group-name')?.value ?? row._groupNameDraft ?? '').trim()
            || (type === 'image' ? 'Image' : 'Unnamed');
        let detail = groupItemTypeLabel(type);
        if (type === 'image') {
            detail += row._imageDraft?.border === 'round' ? ' · Round' : ' · Normal';
        } else if (type === 'text') {
            if (row._legacyTextFields) {
                const count = row.querySelectorAll('.hud-menu-group-fields .hud-menu-meter-edit').length;
                if (count > 1) detail += ` · ${count} fields`;
            }
        } else if (type === 'list') {
            const count = row.querySelectorAll('.hud-menu-group-fields .hud-menu-meter-edit').length;
            detail += ` · ${count} field${count === 1 ? '' : 's'}`;
        } else if (type === 'value') {
            const unit = row.querySelector('.hud-menu-group-unit')?.value.replace(/\s+/g, ' ').trim() ?? '';
            if (unit) detail += ` · ${unit}`;
        } else {
            const count = row.querySelectorAll('.hud-menu-group-bars .hud-menu-meter-edit').length;
            const sourceByValue = { single: 'Single', fixed: 'Fixed names', dynamic: 'From story' };
            const source = sourceByValue[groupSubjectSourceOf(row)] ?? 'Single';
            detail += ` · ${count} bar${count === 1 ? '' : 's'} · ${source}`;
        }
        if (Number.isFinite(row._fontSizeDraft)) detail += ` · ${row._fontSizeDraft}%`;
        summary.textContent = `${name} · ${detail}`;
    }

    function applyGroupItemCollapsed(row) {
        if (!row) return;
        const hasBody = Boolean(row.dataset.type && row.querySelector('.hud-menu-group-body'));
        const collapsed = Boolean(row._collapsed) && hasBody;
        row.classList.toggle('is-collapsed', collapsed);
        const button = row.querySelector('.hud-menu-group-collapse');
        if (button) {
            button.classList.toggle('hud-menu-hidden', !hasBody);
            button.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            const label = collapsed ? 'Expand item' : 'Collapse item';
            button.setAttribute('aria-label', label);
            button.title = label;
            const icon = button.querySelector('i');
            if (icon) {
                icon.classList.toggle('fa-chevron-up', !collapsed);
                icon.classList.toggle('fa-chevron-down', collapsed);
            }
        }
        if (collapsed) updateGroupItemSummary(row);
    }

    function makeGroupNameField(row, type) {
        const field = make('div', 'hud-menu-field');
        const label = document.createElement('label');
        if (type === 'image') {
            label.textContent = 'Name (optional)';
        } else {
            label.append('Name ', make('span', 'hud-menu-req', '*'));
        }
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = MAX_LABEL_LENGTH;
        input.autocomplete = 'off';
        input.className = 'hud-menu-group-name';
        input.placeholder = type === 'bar'
            ? 'e.g. HP'
            : type === 'value'
                ? 'e.g. Money'
                : type === 'list'
                    ? 'e.g. Quests'
                    : type === 'image'
                        ? 'e.g. Portrait'
                        : 'e.g. Name';
        input.value = row._groupNameDraft ?? '';
        input.setAttribute('aria-label', 'Item name');
        input.addEventListener('input', () => {
            row._groupNameDraft = input.value;
        });
        label.append(input);
        field.append(label);
        return field;
    }

    function makeGroupIconField(row) {
        const field = make('div', 'hud-menu-field');
        field.append(make('div', 'hud-menu-label', 'Icon (optional)'));
        const iconRow = make('div', 'hud-menu-field-icon-row');
        const preview = make('span', 'hud-menu-field-icon-preview hud-menu-group-icon-preview');
        preview.setAttribute('aria-hidden', 'true');
        const emojiInput = document.createElement('input');
        emojiInput.type = 'text';
        emojiInput.maxLength = 8;
        emojiInput.autocomplete = 'off';
        emojiInput.placeholder = 'Emoji';
        emojiInput.className = 'hud-menu-field-emoji hud-menu-group-emoji';
        emojiInput.value = row._iconState?.emoji ?? '';
        emojiInput.setAttribute('aria-label', 'Item icon emoji');
        const uploadBtn = make('button', 'hud-menu-btn hud-menu-group-icon-upload interactable');
        uploadBtn.type = 'button';
        uploadBtn.append(makeIcon('fa-solid fa-upload'), document.createTextNode(' Image'));
        const removeBtn = make('button', 'hud-menu-btn hud-menu-group-icon-remove interactable');
        removeBtn.type = 'button';
        removeBtn.textContent = 'Remove';
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = ICON_ACCEPT;
        fileInput.className = 'hud-menu-group-icon-file hud-menu-hidden';
        iconRow.append(preview, emojiInput, uploadBtn, removeBtn, fileInput);
        field.append(
            iconRow,
            make('div', 'hud-menu-hint', 'Shown to the left of the item name on the HUD. Upload opens a square crop box; the image is stored as a 128px PNG file.'),
        );
        updateGroupIconPreview(row);
        return field;
    }

    function makeGroupImageField(row) {
        const field = make('div', 'hud-menu-field');
        field.append(make('div', 'hud-menu-label', 'Image'));
        const slot = make('div', 'hud-menu-bg-slot hud-menu-image-slot');
        slot.dataset.bgSlot = 'image';
        const slotRow = make('div', 'hud-menu-bg-slot-row');
        const preview = make('div', 'hud-menu-bg-preview');
        const img = document.createElement('img');
        img.className = 'hud-menu-bg-preview-img hud-menu-hidden';
        img.alt = '';
        const empty = make('span', 'hud-menu-bg-preview-empty');
        empty.append(makeIcon('fa-solid fa-image'));
        preview.append(img, empty);
        const actions = make('div', 'hud-menu-bg-actions');
        const uploadBtn = make('button', 'hud-menu-btn hud-menu-bg-upload hud-menu-group-image-upload interactable');
        uploadBtn.type = 'button';
        uploadBtn.append(makeIcon('fa-solid fa-upload'), document.createTextNode(' Upload'));
        const removeBtn = make('button', 'hud-menu-btn hud-menu-bg-remove hud-menu-group-image-remove interactable hud-menu-hidden');
        removeBtn.type = 'button';
        removeBtn.textContent = 'Remove';
        actions.append(uploadBtn, removeBtn);
        slotRow.append(preview, actions);
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = ICON_ACCEPT;
        fileInput.className = 'hud-menu-bg-file hud-menu-group-image-file hud-menu-hidden';
        slot.append(slotRow, fileInput);
        field.append(
            slot,
            make('div', 'hud-menu-hint', "The image fills this item's block. Upload opens a crop box shaped like the block's current size — resize the item in Customize layout and crop again for a perfect fit."),
        );

        const borderField = make('div', 'hud-menu-field');
        borderField.append(make('div', 'hud-menu-label', 'Border style'));
        const seg = make('div', 'hud-menu-seg hud-menu-group-image-border');
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', 'Border style');
        for (const [value, text] of [['normal', 'Normal'], ['round', 'Round']]) {
            const button = make('button', 'hud-menu-seg-btn interactable', text);
            button.type = 'button';
            button.dataset.value = value;
            seg.append(button);
        }
        borderField.append(
            seg,
            make('div', 'hud-menu-hint', 'Round clips the image to a circle (or an oval when the block is not square); Normal keeps rounded corners.'),
        );
        field.append(borderField);
        return field;
    }

    function makeGroupFontSizeField(row) {
        const field = make('div', 'hud-menu-field');
        const label = document.createElement('label');
        label.textContent = 'Font size';
        const select = document.createElement('select');
        select.className = 'hud-menu-group-font-size hud-menu-font-size-select interactable';
        select.setAttribute('aria-label', 'Font size');
        renderFontSizeOptions(select, row._fontSizeDraft, { allowDefault: true });
        select.addEventListener('change', () => {
            row._fontSizeDraft = readFontSizeSelect(select, { allowDefault: true });
            updateGroupItemSummary(row);
        });
        label.append(select);
        field.append(label, make('div', 'hud-menu-hint', "Default uses the group's font size."));
        return field;
    }

    function renderGroupItemBody(row, type, data = {}) {
        row.querySelector('.hud-menu-group-body')?.remove();
        const validType = ['text', 'bar', 'value', 'list', 'image'].includes(type);
        row.dataset.type = validType ? type : '';
        if (!validType) {
            applyGroupItemCollapsed(row);
            return;
        }
        if (typeof data.label === 'string') row._groupNameDraft = data.label;
        if (Object.hasOwn(data, 'fontSize')) row._fontSizeDraft = normalizeFontSize(data.fontSize, null);
        if (Object.hasOwn(data, 'emoji') || Object.hasOwn(data, 'iconPath')) {
            row._iconState = {
                emoji: typeof data.emoji === 'string' ? data.emoji : '',
                iconPath: typeof data.iconPath === 'string' ? data.iconPath : '',
                pendingBase64: '',
                pendingDataUrl: '',
            };
        }
        if (Object.hasOwn(data, 'imagePath') || Object.hasOwn(data, 'imageBorder')) {
            row._imageDraft = {
                path: typeof data.imagePath === 'string' ? data.imagePath : '',
                border: data.imageBorder === 'round' ? 'round' : 'normal',
                pendingBase64: '',
                pendingDataUrl: '',
            };
        }

        const body = make('div', 'hud-menu-group-body');
        let initialSource = 'single';
        body.append(makeGroupNameField(row, type));
        if (type === 'image') body.append(makeGroupImageField(row));
        else body.append(makeGroupIconField(row), makeGroupFontSizeField(row));

        if (type === 'image') {
            // An Image item only holds a picture and its border style.
        } else if (type === 'text') {
            const fields = data.type === 'text' && Array.isArray(data.fields) ? data.fields : [];
            row._textFieldBase = fields[0] ? { ...fields[0] } : null;
            if (fields.length > 1) {
                row._legacyTextFields = true;
                const fieldWrap = make('div', 'hud-menu-field');
                fieldWrap.append(make('div', 'hud-menu-label', 'Legacy fields'));
                const list = make('div', 'hud-menu-meter-list hud-menu-group-fields');
                renderFieldRows(fields, list);
                fieldWrap.append(
                    list,
                    make('div', 'hud-menu-hint', 'This item still has fields from an older version. New Text items hold one value — add more Text items instead.'),
                );
                body.append(fieldWrap);
            } else {
                row._legacyTextFields = false;
                const deltaLabel = make('label', 'hud-menu-check');
                const deltaInput = document.createElement('input');
                deltaInput.type = 'checkbox';
                deltaInput.className = 'hud-menu-group-text-delta';
                deltaInput.checked = fields[0]?.showDelta === true;
                deltaLabel.append(deltaInput, document.createTextNode('Show change (↑/↓)'));
                body.append(deltaLabel);
            }
        } else if (type === 'list') {
            const fieldWrap = make('div', 'hud-menu-field');
            fieldWrap.append(make('div', 'hud-menu-label', 'Entry fields'));
            const list = make('div', 'hud-menu-meter-list hud-menu-group-fields');
            renderFieldRows(
                listFieldsOf({ fields: data.type === 'list' ? data.fields : [] }),
                list,
                { allowDelta: false },
            );
            const addBtn = make('button', 'hud-menu-btn hud-menu-group-add-field interactable');
            addBtn.type = 'button';
            addBtn.append(makeIcon('fa-solid fa-plus'), document.createTextNode(' Add field'));
            fieldWrap.append(
                list,
                addBtn,
                make('div', 'hud-menu-hint', 'Each entry is a summary row with a title; tapping the title expands the remaining fields. The first field is the title, the rest are the details. The AI returns a JSON array of entries.'),
            );
            body.append(fieldWrap);
        } else if (type === 'value') {
            const unitWrap = make('div', 'hud-menu-field');
            const unitLabel = document.createElement('label');
            unitLabel.textContent = 'Unit (optional)';
            const unitInput = document.createElement('input');
            unitInput.type = 'text';
            unitInput.maxLength = MAX_UNIT_LENGTH;
            unitInput.autocomplete = 'off';
            unitInput.className = 'hud-menu-group-unit';
            unitInput.placeholder = 'e.g. $, %, km, gold';
            unitInput.value = data.type === 'value' && typeof data.unit === 'string' ? data.unit : '';
            unitLabel.append(unitInput);
            unitWrap.append(
                unitLabel,
                make('div', 'hud-menu-hint', 'Appended after the number when shown. The AI returns only the number — leave this empty for no unit.'),
            );
            const deltaLabel = make('label', 'hud-menu-check');
            const deltaInput = document.createElement('input');
            deltaInput.type = 'checkbox';
            deltaInput.className = 'hud-menu-group-value-delta';
            deltaInput.checked = data.type === 'value' && data.showDelta === true;
            deltaLabel.append(deltaInput, document.createTextNode('Show change (↑/↓)'));
            body.append(unitWrap, deltaLabel);
        } else {
            const subjectCfg = data.type === 'bar' ? (data.subject ?? {}) : {};

            const barsWrap = make('div', 'hud-menu-field');
            barsWrap.append(make('div', 'hud-menu-label', 'Bars'));
            const barsList = make('div', 'hud-menu-meter-list hud-menu-group-bars');
            renderBarRows(data.type === 'bar' ? data.bars : [], barsList);
            const addBarBtn = make('button', 'hud-menu-btn hud-menu-group-add-bar interactable');
            addBarBtn.type = 'button';
            addBarBtn.append(makeIcon('fa-solid fa-plus'), document.createTextNode(' Add bar'));
            barsWrap.append(
                barsList,
                addBarBtn,
                make('div', 'hud-menu-hint', 'The first bar is the main bar; extra bars are drawn under it.'),
            );
            body.append(barsWrap);

            const subjectWrap = make('div', 'hud-menu-field');
            subjectWrap.append(make('div', 'hud-menu-label', 'Subjects'));
            const seg = make('div', 'hud-menu-seg hud-menu-group-subject');
            seg.setAttribute('role', 'group');
            seg.setAttribute('aria-label', 'Subjects');
            for (const [value, text] of [['single', 'Single'], ['fixed', 'Fixed names'], ['dynamic', 'From story']]) {
                const button = make('button', 'hud-menu-seg-btn interactable', text);
                button.type = 'button';
                button.dataset.value = value;
                seg.append(button);
            }
            subjectWrap.append(seg);
            body.append(subjectWrap);

            const fixed = make('div', 'hud-menu-group-fixed');
            const fixedField = make('div', 'hud-menu-field');
            const fixedLabel = document.createElement('label');
            fixedLabel.textContent = 'Subject names';
            const namesInput = document.createElement('input');
            namesInput.type = 'text';
            namesInput.autocomplete = 'off';
            namesInput.className = 'hud-menu-group-subject-names';
            namesInput.placeholder = 'e.g. Max, Laura, Sam';
            namesInput.value = Array.isArray(subjectCfg.names) ? subjectCfg.names.join(', ') : '';
            fixedField.append(
                fixedLabel,
                namesInput,
                make('div', 'hud-menu-hint', 'Separate names with commas. Only these subjects are tracked.'),
            );
            fixed.append(fixedField);
            body.append(fixed);

            const dynamic = make('div', 'hud-menu-group-dynamic');
            const grid = make('div', 'hud-menu-grid-2');
            const maxField = make('div', 'hud-menu-field');
            const maxLabel = document.createElement('label');
            maxLabel.textContent = 'Max subjects';
            const maxInput = document.createElement('input');
            maxInput.type = 'number';
            maxInput.min = '1';
            maxInput.max = String(MAX_SUBJECTS);
            maxInput.step = '1';
            maxInput.inputMode = 'numeric';
            maxInput.placeholder = 'No limit';
            maxInput.className = 'hud-menu-group-max-subjects';
            maxInput.value = Number.isFinite(subjectCfg.maxSubjects) ? String(subjectCfg.maxSubjects) : '';
            maxField.append(maxLabel, maxInput);

            const keepField = make('div', 'hud-menu-field');
            const keepLabel = document.createElement('label');
            keepLabel.textContent = 'Keep for';
            const keepInput = document.createElement('input');
            keepInput.type = 'number';
            keepInput.min = '1';
            keepInput.max = String(MAX_KEEP_REPLIES);
            keepInput.step = '1';
            keepInput.inputMode = 'numeric';
            keepInput.placeholder = 'Always';
            keepInput.className = 'hud-menu-group-keep-replies';
            keepInput.value = Number.isFinite(subjectCfg.keepReplies) ? String(subjectCfg.keepReplies) : '';
            keepField.append(keepLabel, keepInput);

            grid.append(maxField, keepField);
            dynamic.append(
                grid,
                make('div', 'hud-menu-hint', 'Leave both empty to keep every subject the story introduces.'),
            );
            body.append(dynamic);

            initialSource = subjectCfg.source === 'fixed' || subjectCfg.source === 'dynamic'
                ? subjectCfg.source
                : 'single';
        }

        row.append(body);
        if (type === 'bar') setRowSubjectSource(row, initialSource);
        if (type === 'image') updateGroupImageUI(row);
        applyGroupItemCollapsed(row);
    }

    function createGroupItemRow(child = {}) {
        const row = make('div', 'hud-menu-group-item');
        row.dataset.key = typeof child.key === 'string' ? child.key : '';
        row._originalLabel = typeof child.label === 'string' ? child.label : '';
        row._groupNameDraft = row._originalLabel;
        row._fontSizeDraft = normalizeFontSize(child.fontSize, null);
        row._originalSubject = child.subject
            ? { ...child.subject, names: [...(child.subject.names ?? [])] }
            : null;
        row._iconState = {
            emoji: typeof child.emoji === 'string' ? child.emoji : '',
            iconPath: typeof child.iconPath === 'string' ? child.iconPath : '',
            pendingBase64: '',
            pendingDataUrl: '',
        };
        row._imageDraft = {
            path: typeof child.imagePath === 'string' ? child.imagePath : '',
            border: child.imageBorder === 'round' ? 'round' : 'normal',
            pendingBase64: '',
            pendingDataUrl: '',
        };

        const head = make('div', 'hud-menu-group-item-head');
        const select = document.createElement('select');
        select.className = 'hud-menu-group-type-select interactable';
        select.setAttribute('aria-label', 'Data type');
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Choose Data Type';
        select.append(placeholder);
        for (const [value, text] of [['text', 'Text'], ['value', 'Value'], ['list', 'List'], ['bar', 'Progress bar'], ['image', 'Image']]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            select.append(option);
        }
        select.value = ['text', 'value', 'list', 'bar', 'image'].includes(child.type) ? child.type : '';
        select.addEventListener('change', () => {
            const draft = row.querySelector('.hud-menu-group-name')?.value;
            if (draft !== undefined) row._groupNameDraft = draft;
            const fontSelect = row.querySelector('.hud-menu-group-font-size');
            if (fontSelect) row._fontSizeDraft = readFontSizeSelect(fontSelect, { allowDefault: true });
            setSheetError('');
            row._collapsed = false;
            renderGroupItemBody(row, select.value, { label: row._groupNameDraft, fontSize: row._fontSizeDraft });
            updateGroupRemoveButtons();
        });

        const collapse = make('button', 'hud-menu-icon-btn hud-menu-group-collapse interactable hud-menu-hidden');
        collapse.type = 'button';
        collapse.title = 'Collapse item';
        collapse.setAttribute('aria-label', 'Collapse item');
        collapse.setAttribute('aria-expanded', 'true');
        collapse.append(makeIcon('fa-solid fa-chevron-up'));
        collapse.addEventListener('click', () => {
            if (!row.querySelector('.hud-menu-group-body')) return;
            row._collapsed = !row._collapsed;
            applyGroupItemCollapsed(row);
        });

        const remove = make('button', 'hud-menu-icon-btn hud-menu-group-remove interactable');
        remove.type = 'button';
        remove.title = 'Remove item';
        remove.setAttribute('aria-label', 'Remove item');
        remove.append(makeIcon('fa-solid fa-trash'));
        remove.addEventListener('click', () => {
            const list = byId('hud_menu_tr_group_items');
            if (!list || list.querySelectorAll('.hud-menu-group-item').length <= 1) return;
            row.remove();
            updateGroupRemoveButtons();
            setSheetError('');
        });
        const move = makeMoveButtons();
        head.append(select, move.up, move.down, collapse, remove);
        row.append(head, make('div', 'hud-menu-group-summary'));

        if (select.value) renderGroupItemBody(row, select.value, child);
        else applyGroupItemCollapsed(row);
        return row;
    }

    function renderGroupItems(children) {
        const list = byId('hud_menu_tr_group_items');
        if (!list) return;
        list.replaceChildren();
        const items = Array.isArray(children) && children.length > 0 ? children : [{}];
        for (const child of items) {
            list.append(createGroupItemRow(child && typeof child === 'object' ? child : {}));
        }
        updateGroupRemoveButtons();
    }

    function readGroupSubject(row, source, label) {
        const original = row._originalSubject ?? {};
        let keepReplies = original.keepReplies ?? null;
        let maxSubjects = original.maxSubjects ?? null;
        const names = [];

        if (source === 'fixed') {
            const seen = new Set();
            const raw = row.querySelector('.hud-menu-group-subject-names')?.value ?? '';
            for (const part of raw.split(/[,\n]/)) {
                const cleaned = cleanSubjectName(part);
                const nameKey = subjectNameKey(cleaned);
                if (!cleaned || !nameKey || seen.has(nameKey)) continue;
                seen.add(nameKey);
                names.push(cleaned);
                if (names.length >= MAX_SUBJECTS) break;
            }
            if (names.length === 0) {
                return { error: `${label}: Add at least one subject name, or switch to "Single" or "From story".` };
            }
        }

        if (source === 'dynamic') {
            const keepRaw = row.querySelector('.hud-menu-group-keep-replies')?.value.trim() ?? '';
            if (keepRaw === '') {
                keepReplies = null;
            } else {
                const keep = Number(keepRaw);
                if (!Number.isFinite(keep) || keep < 1) {
                    return { error: `${label}: Keep for must be a whole number of 1 or more, or leave it empty to always keep every subject.` };
                }
                keepReplies = Math.min(MAX_KEEP_REPLIES, Math.max(1, Math.round(keep)));
            }

            const maxRaw = row.querySelector('.hud-menu-group-max-subjects')?.value.trim() ?? '';
            if (maxRaw === '') {
                maxSubjects = null;
            } else {
                const maxCount = Number(maxRaw);
                if (!Number.isFinite(maxCount) || maxCount < 1) {
                    return { error: `${label}: Max subjects must be a whole number of 1 or more, or leave it empty for no limit.` };
                }
                maxSubjects = Math.min(MAX_SUBJECTS, Math.max(1, Math.round(maxCount)));
            }
        }

        return {
            subject: {
                source,
                names: source === 'fixed' ? names : [],
                keepReplies,
                maxSubjects,
            },
        };
    }

    function readGroupItems() {
        const list = byId('hud_menu_tr_group_items');
        const rows = [...(list?.querySelectorAll('.hud-menu-group-item') ?? [])];
        if (rows.length === 0) return { error: 'Add at least one item to the group.' };
        if (rows.length > MAX_GROUP_ITEMS) return { error: `A group can have at most ${MAX_GROUP_ITEMS} items.` };

        const children = [];
        for (const row of rows) {
            const type = row.querySelector('.hud-menu-group-type-select')?.value ?? '';
            if (!['text', 'value', 'list', 'bar', 'image'].includes(type)) {
                return { error: 'Choose a Data Type for every item in the group, or remove the empty ones.' };
            }
            const name = row.querySelector('.hud-menu-group-name')?.value.trim() ?? '';
            if (!name && type !== 'image') return { error: 'Each group item needs a name.' };
            const label = (name || 'Image').slice(0, MAX_LABEL_LENGTH);
            const item = { label, type };
            if (row.dataset.key && row._originalLabel === label) item.key = row.dataset.key;
            if (type === 'image') {
                const draft = row._imageDraft ?? {};
                item.imagePath = typeof draft.path === 'string' ? draft.path : '';
                item.imageBorder = draft.border === 'round' ? 'round' : 'normal';
                if (draft.pendingBase64) item.pendingImageBase64 = draft.pendingBase64;
            } else {
                const fontSize = readFontSizeSelect(row.querySelector('.hud-menu-group-font-size'), { allowDefault: true });
                if (fontSize !== null) item.fontSize = fontSize;
                const iconState = row._iconState ?? {};
                const emoji = typeof iconState.emoji === 'string' ? iconState.emoji.trim().slice(0, MAX_EMOJI_LENGTH) : '';
                item.emoji = emoji;
                item.iconPath = emoji ? '' : (typeof iconState.iconPath === 'string' ? iconState.iconPath : '');
                if (!emoji && iconState.pendingBase64) item.pendingIconBase64 = iconState.pendingBase64;
            }

            if (type === 'image') {
                // Image items only hold the picture and its border style.
            } else if (type === 'text') {
                const legacyList = row.querySelector('.hud-menu-group-fields');
                if (row._legacyTextFields && legacyList?.querySelectorAll('.hud-menu-meter-edit').length > 0) {
                    const fieldsResult = readFieldRows(legacyList);
                    if (fieldsResult.error) return { error: `${label}: ${fieldsResult.error}` };
                    item.fields = fieldsResult.fields;
                } else {
                    const base = row._textFieldBase && typeof row._textFieldBase === 'object' ? row._textFieldBase : {};
                    const field = {
                        key: typeof base.key === 'string' && base.key ? base.key : 'value',
                        label: typeof base.label === 'string' && base.label ? base.label : 'Value',
                        emoji: typeof base.emoji === 'string' ? base.emoji : '',
                        iconPath: typeof base.iconPath === 'string' ? base.iconPath : '',
                    };
                    if (row.querySelector('.hud-menu-group-text-delta')?.checked) field.showDelta = true;
                    item.fields = [field];
                }
            } else if (type === 'list') {
                const fieldsResult = readFieldRows(row.querySelector('.hud-menu-group-fields'), {
                    allowDelta: false,
                    defaultLabels: DEFAULT_LIST_FIELDS.map(field => field.label),
                    errorSubject: 'A list',
                });
                if (fieldsResult.error) return { error: `${label}: ${fieldsResult.error}` };
                item.fields = fieldsResult.fields;
            } else if (type === 'value') {
                const rawUnit = row.querySelector('.hud-menu-group-unit')?.value ?? '';
                item.unit = rawUnit.replace(/\s+/g, ' ').trim().slice(0, MAX_UNIT_LENGTH);
                if (row.querySelector('.hud-menu-group-value-delta')?.checked) item.showDelta = true;
            } else {
                const barsResult = readBarRows(row.querySelector('.hud-menu-group-bars'));
                if (barsResult.error) return { error: `${label}: ${barsResult.error}` };
                item.bars = barsResult.bars;
                const subjectResult = readGroupSubject(row, groupSubjectSourceOf(row), label);
                if (subjectResult.error) return subjectResult;
                item.subject = subjectResult.subject;
            }
            children.push(item);
        }
        return { children };
    }

    function openTrackerSheet(tabId, trackerId = null) {
        const settings = getSettings();
        const tab = findTab(settings, tabId);
        if (!tab) return;

        let tracker = null;
        if (trackerId) {
            const found = findTracker(settings, trackerId);
            if (!found) return;
            tracker = found.tracker;
        }

        sheet = {
            mode: tracker ? 'edit' : 'new',
            tabId,
            trackerId: tracker?.id ?? null,
            draftId: tracker?.id ?? uid('tr'),
            keyDirty: Boolean(tracker),
            originalIconPath: tracker?.iconPath ?? '',
            originalFieldIconPaths: fieldIconPathsOf(tracker),
            originalImagePaths: imagePathsOf(tracker),
            originalBackgroundPaths: backgroundPathsOf(tracker),
            originalSubject: tracker?.subject ? { ...tracker.subject, names: [...(tracker.subject.names ?? [])] } : null,
            textFields: tracker?.type === 'text' ? fieldsOf(tracker).map(field => ({ ...field })) : [],
            icon: {
                emoji: tracker?.emoji ?? '',
                iconPath: tracker?.iconPath ?? '',
                pendingBase64: '',
                pendingDataUrl: '',
            },
            iconShape: tracker?.iconShape === 'circle' ? 'circle' : 'default',
            background: makeTrackerBackgroundDraft(tracker?.background),
            image: {
                path: tracker?.type === 'image' && typeof tracker.imagePath === 'string' ? tracker.imagePath : '',
                border: tracker?.type === 'image' && tracker.imageBorder === 'round' ? 'round' : 'normal',
                pendingBase64: '',
                pendingDataUrl: '',
            },
        };

        byId('hud_menu_tracker_sheet_title').textContent = tracker ? 'Edit Tracker' : 'New Tracker';
        byId('hud_menu_tr_name').value = tracker?.label ?? '';
        byId('hud_menu_tr_prompt').value = tracker?.prompt ?? '';
        byId('hud_menu_tr_emoji').value = sheet.icon.emoji;
        byId('hud_menu_tr_key').value = tracker?.key ?? '';
        byId('hud_menu_tr_key').placeholder = 'auto';
        byId('hud_menu_tr_file').value = '';
        byId('hud_menu_tr_hscroll').checked = tracker?.hScroll === true;
        const trackerDepth = Number(tracker?.deltaDepth);
        byId('hud_menu_tr_delta_depth').value = String(Number.isFinite(trackerDepth) ? trackerDepth : DEFAULT_DELTA_DEPTH);
        byId('hud_menu_tr_unit').value = tracker?.type === 'value' && typeof tracker.unit === 'string' ? tracker.unit : '';
        byId('hud_menu_tr_value_show_delta').checked = tracker?.type === 'value' && tracker.showDelta === true;
        renderFontSizeOptions(byId('hud_menu_tr_font_size'), tracker?.fontSize ?? DEFAULT_FONT_SIZE);
        setSelectedSeg('hud_menu_tr_icon_shape', sheet.iconShape);

        const trackerBars = tracker?.type === 'bar' ? barsOf(tracker) : [];
        renderBarRows(trackerBars);
        renderFieldRows(sheet.textFields);
        const legacyText = sheet.textFields.length > 1;
        setHidden(byId('hud_menu_tr_text_legacy'), !legacyText);
        setHidden(byId('hud_menu_tr_text_single'), legacyText);
        byId('hud_menu_tr_text_show_delta').checked = !legacyText && sheet.textFields[0]?.showDelta === true;
        renderListFieldRows(tracker?.type === 'list' ? listFieldsOf(tracker) : []);
        renderGroupItems(tracker?.type === 'group' ? groupChildrenOf(tracker) : []);

        const subjectCfg = tracker?.subject ?? {};
        setSelectedSeg('hud_menu_tr_subject_source', subjectSourceOf(tracker ?? { subject: subjectCfg }));
        byId('hud_menu_tr_subject_names').value = Array.isArray(subjectCfg.names) ? subjectCfg.names.join(', ') : '';
        byId('hud_menu_tr_keep_replies').value = Number.isFinite(subjectCfg.keepReplies) ? String(subjectCfg.keepReplies) : '';
        byId('hud_menu_tr_max_subjects').value = Number.isFinite(subjectCfg.maxSubjects) ? String(subjectCfg.maxSubjects) : '';

        setSelectedSeg(
            'hud_menu_tr_type',
            ['bar', 'group', 'list', 'value', 'image'].includes(tracker?.type) ? tracker.type : 'text',
        );
        setSelectedSeg('hud_menu_tr_image_border', sheet.image.border);
        updateSheetVisibility();
        updateTrackerBackgroundUI();
        updateIconPreview();
        updateTrackerImageUI();
        showError(byId('hud_menu_tr_error'), '');
        setSheetBusy(false);

        const scroll = root.querySelector('.hud-menu-sheet-scroll');
        if (scroll) scroll.scrollTop = 0;

        setHidden(byId('hud_menu_sheet_backdrop'), false);
        setHidden(byId('hud_menu_tracker_sheet'), false);
    }

    function closeTrackerSheet() {
        closeCropModal();
        sheet = null;
        setHidden(byId('hud_menu_sheet_backdrop'), true);
        setHidden(byId('hud_menu_tracker_sheet'), true);
        byId('hud_menu_tr_file').value = '';
        setSheetBusy(false);
    }

    async function saveTracker() {
        if (!sheet) return;
        const currentSheet = sheet;
        const settings = getSettings();
        const tab = findTab(settings, currentSheet.tabId);
        if (!tab) {
            closeTrackerSheet();
            return;
        }

        setSheetError('');

        const name = byId('hud_menu_tr_name').value.trim();
        const prompt = byId('hud_menu_tr_prompt').value.trim();
        const rawType = getSelectedSeg('hud_menu_tr_type');
        const type = ['bar', 'group', 'list', 'value', 'image'].includes(rawType) ? rawType : 'text';
        const emoji = byId('hud_menu_tr_emoji').value.trim();
        const key = byId('hud_menu_tr_key').value.trim() || slugify(name);

        if (!name) {
            setSheetError('Name is required.');
            return;
        }
        if (type !== 'image' && !prompt) {
            setSheetError('Prompt is required.');
            return;
        }
        if (!isValidKey(key)) {
            setSheetError('JSON key must start with a letter or underscore and contain only letters, digits and underscores.');
            return;
        }
        if (isKeyTaken(settings, key, currentSheet.trackerId)) {
            setSheetError(`Another tracker already uses the key "${key}". Choose a different key.`);
            return;
        }

        const deltaDepthRaw = byId('hud_menu_tr_delta_depth').value.trim();
        let deltaDepth = DEFAULT_DELTA_DEPTH;
        if (deltaDepthRaw !== '') {
            const depthValue = Number(deltaDepthRaw);
            if (!Number.isFinite(depthValue) || depthValue < MIN_DELTA_DEPTH || depthValue > MAX_DELTA_DEPTH) {
                setSheetError(`Change scan depth must be a whole number from ${MIN_DELTA_DEPTH} to ${MAX_DELTA_DEPTH}.`);
                return;
            }
            deltaDepth = Math.round(depthValue);
        }

        const isValueType = type === 'value';
        const unit = isValueType
            ? byId('hud_menu_tr_unit').value.replace(/\s+/g, ' ').trim().slice(0, MAX_UNIT_LENGTH)
            : '';
        const valueShowDelta = isValueType && Boolean(byId('hud_menu_tr_value_show_delta').checked);
        const fontSize = readFontSizeSelect(byId('hud_menu_tr_font_size'));

        let fieldsData = [];
        let barsData = [];
        let groupData = [];
        let subjectData = { source: 'single', names: [], keepReplies: null, maxSubjects: null };

        if (type === 'list') {
            const fieldsResult = readListFieldRows();
            if (fieldsResult.error) {
                setSheetError(fieldsResult.error);
                return;
            }
            fieldsData = fieldsResult.fields;
        } else if (type === 'text') {
            const legacyFields = byId('hud_menu_tr_fields');
            const legacyVisible = !byId('hud_menu_tr_text_legacy')?.classList.contains('hud-menu-hidden');
            if (legacyVisible && legacyFields && legacyFields.querySelectorAll('.hud-menu-meter-edit').length > 0) {
                const fieldsResult = readFieldRows(legacyFields);
                if (fieldsResult.error) {
                    setSheetError(fieldsResult.error);
                    return;
                }
                fieldsData = fieldsResult.fields;
            } else {
                const base = currentSheet.textFields?.[0] ?? {};
                const field = {
                    key: typeof base.key === 'string' && base.key ? base.key : 'value',
                    label: typeof base.label === 'string' && base.label ? base.label : 'Value',
                    emoji: typeof base.emoji === 'string' ? base.emoji : '',
                    iconPath: typeof base.iconPath === 'string' ? base.iconPath : '',
                };
                if (byId('hud_menu_tr_text_show_delta')?.checked) field.showDelta = true;
                fieldsData = [field];
            }
        } else if (type === 'bar') {
            const barsResult = readBarRows();
            if (barsResult.error) {
                setSheetError(barsResult.error);
                return;
            }
            barsData = barsResult.bars;

            const source = getSelectedSeg('hud_menu_tr_subject_source');
            const subjectSource = source === 'fixed' || source === 'dynamic' ? source : 'single';
            const names = [];
            if (subjectSource === 'fixed') {
                const seen = new Set();
                for (const part of byId('hud_menu_tr_subject_names').value.split(/[,\n]/)) {
                    const cleaned = cleanSubjectName(part);
                    const nameKey = subjectNameKey(cleaned);
                    if (!cleaned || !nameKey || seen.has(nameKey)) continue;
                    seen.add(nameKey);
                    names.push(cleaned);
                    if (names.length >= MAX_SUBJECTS) break;
                }
                if (names.length === 0) {
                    setSheetError('Add at least one subject name, or switch to "Single" or "From story".');
                    return;
                }
            }

            let keepReplies = currentSheet.originalSubject?.keepReplies ?? null;
            let maxSubjects = currentSheet.originalSubject?.maxSubjects ?? null;
            if (subjectSource === 'dynamic') {
                const keepRaw = byId('hud_menu_tr_keep_replies').value.trim();
                if (keepRaw === '') {
                    keepReplies = null;
                } else {
                    const keep = Number(keepRaw);
                    if (!Number.isFinite(keep) || keep < 1) {
                        setSheetError('Keep for must be a whole number of 1 or more, or leave it empty to always keep every subject.');
                        return;
                    }
                    keepReplies = Math.min(MAX_KEEP_REPLIES, Math.max(1, Math.round(keep)));
                }

                const maxRaw = byId('hud_menu_tr_max_subjects').value.trim();
                if (maxRaw === '') {
                    maxSubjects = null;
                } else {
                    const maxCount = Number(maxRaw);
                    if (!Number.isFinite(maxCount) || maxCount < 1) {
                        setSheetError('Max subjects must be a whole number of 1 or more, or leave it empty for no limit.');
                        return;
                    }
                    maxSubjects = Math.min(MAX_SUBJECTS, Math.max(1, Math.round(maxCount)));
                }
            }

            subjectData = {
                source: subjectSource,
                names: subjectSource === 'fixed' ? names : [],
                keepReplies,
                maxSubjects,
            };
        } else if (type === 'group') {
            const groupResult = readGroupItems();
            if (groupResult.error) {
                setSheetError(groupResult.error);
                return;
            }
            groupData = groupResult.children;
        }

        let iconPath = currentSheet.icon.iconPath;
        if (type !== 'image' && currentSheet.icon.pendingBase64) {
            setSheetBusy(true);
            try {
                iconPath = await uploadIconFile(currentSheet.icon.pendingBase64, currentSheet.draftId);
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Icon upload failed`, error);
                    setSheetError('Could not upload the icon. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }

        const uploadFields = (type === 'text' || type === 'list') && fieldsData.length > 1
            ? fieldsData.filter(field => field.pendingBase64)
            : [];
        if (uploadFields.length > 0) {
            setSheetBusy(true);
            try {
                for (const [index, field] of fieldsData.entries()) {
                    if (!field.pendingBase64) continue;
                    field.iconPath = await uploadIconFile(field.pendingBase64, `${currentSheet.draftId}_f${index}`);
                }
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Field icon upload failed`, error);
                    setSheetError('Could not upload a field icon. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }
        for (const field of fieldsData) delete field.pendingBase64;

        let imagePath = type === 'image' ? currentSheet.image.path : '';
        if (type === 'image' && currentSheet.image.pendingBase64) {
            setSheetBusy(true);
            try {
                imagePath = await uploadIconFile(currentSheet.image.pendingBase64, `${currentSheet.draftId}_image`);
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Image upload failed`, error);
                    setSheetError('Could not upload the image. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }

        const groupUploads = [];
        if (type === 'group') {
            for (const [childIndex, child] of groupData.entries()) {
                if (child.type !== 'text' && child.type !== 'list') continue;
                for (const [fieldIndex, field] of (child.fields ?? []).entries()) {
                    if (field.pendingBase64) {
                        groupUploads.push({
                            field,
                            fileName: `${currentSheet.draftId}_g${childIndex}_f${fieldIndex}`,
                        });
                    }
                }
            }
        }
        if (groupUploads.length > 0) {
            setSheetBusy(true);
            try {
                for (const entry of groupUploads) {
                    entry.field.iconPath = await uploadIconFile(entry.field.pendingBase64, entry.fileName);
                }
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Group field icon upload failed`, error);
                    setSheetError('Could not upload a field icon. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }
        const groupIconUploads = [];
        const groupImageUploads = [];
        if (type === 'group') {
            for (const [childIndex, child] of groupData.entries()) {
                if (child.pendingIconBase64) {
                    groupIconUploads.push({ child, fileName: `${currentSheet.draftId}_g${childIndex}_ic` });
                }
                if (child.type === 'image' && child.pendingImageBase64) {
                    groupImageUploads.push({ child, fileName: `${currentSheet.draftId}_g${childIndex}_img` });
                }
            }
        }
        if (groupIconUploads.length > 0 || groupImageUploads.length > 0) {
            setSheetBusy(true);
            try {
                for (const entry of groupIconUploads) {
                    entry.child.iconPath = await uploadIconFile(entry.child.pendingIconBase64, entry.fileName);
                }
                for (const entry of groupImageUploads) {
                    entry.child.imagePath = await uploadIconFile(entry.child.pendingImageBase64, entry.fileName);
                }
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Group image upload failed`, error);
                    setSheetError('Could not upload an image. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }
        for (const child of groupData) {
            delete child.pendingIconBase64;
            delete child.pendingImageBase64;
            for (const field of child.fields ?? []) delete field.pendingBase64;
        }
        const childrenData = type === 'group' ? normalizeGroupChildren(groupData) : [];

        const bgSlots = ['card', 'header', 'body'];
        const pendingBgSlots = type === 'image' ? [] : bgSlots.filter(slot => currentSheet.background[slot].pendingBase64);
        if (pendingBgSlots.length > 0) {
            setSheetBusy(true);
            try {
                for (const slot of pendingBgSlots) {
                    const bg = currentSheet.background[slot];
                    bg.path = await uploadIconFile(bg.pendingBase64, `${currentSheet.draftId}_bg_${slot}`);
                    bg.pendingBase64 = '';
                    bg.pendingDataUrl = '';
                }
            } catch (error) {
                if (sheet === currentSheet) {
                    setSheetBusy(false);
                    console.error(`[${MODULE_NAME}] Background image upload failed`, error);
                    setSheetError('Could not upload a background image. Please try again.');
                }
                return;
            }
            if (sheet !== currentSheet) return;
            setSheetBusy(false);
        }
        const backgroundData = type === 'image'
            ? {
                mode: 'none',
                card: { path: '', opacity: DEFAULT_BACKGROUND_OPACITY },
                header: { path: '', opacity: DEFAULT_BACKGROUND_OPACITY },
                body: { path: '', opacity: DEFAULT_BACKGROUND_OPACITY },
            }
            : {
                mode: BACKGROUND_MODES.includes(currentSheet.background.mode) ? currentSheet.background.mode : 'none',
                card: {
                    path: currentSheet.background.card.path,
                    opacity: backgroundOpacityValue(currentSheet.background.card.opacity),
                },
                header: {
                    path: currentSheet.background.header.path,
                    opacity: backgroundOpacityValue(currentSheet.background.header.opacity),
                },
                body: {
                    path: currentSheet.background.body.path,
                    opacity: backgroundOpacityValue(currentSheet.background.body.opacity),
                },
            };

        const isImageType = type === 'image';
        const data = {
            key,
            label: name.slice(0, MAX_LABEL_LENGTH),
            prompt: isImageType ? '' : prompt,
            type,
            fields: type === 'text' || type === 'list' ? fieldsData : [],
            bars: type === 'bar' ? barsData : [],
            subject: subjectData,
            children: childrenData,
            emoji: isImageType ? '' : emoji,
            iconPath: isImageType ? '' : iconPath,
            iconShape: isImageType ? 'default' : (currentSheet.iconShape === 'circle' ? 'circle' : 'default'),
            background: backgroundData,
            deltaDepth: isImageType ? DEFAULT_DELTA_DEPTH : deltaDepth,
            fontSize: isImageType ? DEFAULT_FONT_SIZE : fontSize,
            hScroll: isImageType ? false : Boolean(byId('hud_menu_tr_hscroll').checked),
        };
        if (isImageType) {
            data.imagePath = imagePath;
            data.imageBorder = currentSheet.image.border === 'round' ? 'round' : 'normal';
        }
        if (isValueType) {
            data.unit = unit;
            if (valueShowDelta) data.showDelta = true;
        }

        const existing = currentSheet.trackerId ? findTracker(settings, currentSheet.trackerId) : null;
        if (existing) {
            Object.assign(existing.tracker, data);
            if (!isValueType) {
                delete existing.tracker.unit;
                delete existing.tracker.showDelta;
            } else if (!valueShowDelta) {
                delete existing.tracker.showDelta;
            }
            if (!isImageType) {
                delete existing.tracker.imagePath;
                delete existing.tracker.imageBorder;
            }
            if (type === 'group') {
                const groupLayout = normalizeGroupLayout(existing.tracker.groupLayout, childrenData);
                if (Object.keys(groupLayout.items).length > 0) existing.tracker.groupLayout = groupLayout;
                else delete existing.tracker.groupLayout;
            } else {
                delete existing.tracker.groupLayout;
            }
        } else {
            tab.items.push(createTracker({ ...data, id: currentSheet.draftId, enabled: true }));
        }

        const oldIconPath = currentSheet.originalIconPath;
        const finalIconPath = isImageType ? '' : iconPath;
        const newFieldIconPaths = new Set(fieldsData.map(field => field.iconPath).filter(Boolean));
        for (const child of childrenData) {
            if (child.iconPath) newFieldIconPaths.add(child.iconPath);
            for (const field of child.fields ?? []) {
                if (field.iconPath) newFieldIconPaths.add(field.iconPath);
            }
        }
        const staleIconPaths = [];
        if (oldIconPath && oldIconPath !== finalIconPath) staleIconPaths.push(oldIconPath);
        for (const oldPath of currentSheet.originalFieldIconPaths ?? []) {
            if (!newFieldIconPaths.has(oldPath)) staleIconPaths.push(oldPath);
        }
        const newImagePaths = new Set();
        if (isImageType && imagePath) newImagePaths.add(imagePath);
        for (const child of childrenData) {
            if (child.type === 'image' && child.imagePath) newImagePaths.add(child.imagePath);
        }
        for (const oldPath of currentSheet.originalImagePaths ?? []) {
            if (!newImagePaths.has(oldPath)) staleIconPaths.push(oldPath);
        }
        const newBgPaths = new Set(backgroundSlotPaths(backgroundData));
        for (const oldPath of currentSheet.originalBackgroundPaths ?? []) {
            if (!newBgPaths.has(oldPath)) staleIconPaths.push(oldPath);
        }
        saveSettings();
        releaseIconPaths(staleIconPaths);
        closeTrackerSheet();
        commitTrackerChange();
        renderTabEditorTrackers();
        notify('success', 'Tracker saved');
    }

    /* ---------- Confirm dialog ---------- */

    function confirmDialog({ title, text, confirmLabel = 'Delete' }) {
        return new Promise(resolve => {
            if (confirmResolve) {
                const previous = confirmResolve;
                confirmResolve = null;
                previous(false);
            }
            confirmResolve = resolve;
            byId('hud_menu_confirm_title').textContent = title;
            byId('hud_menu_confirm_text').textContent = text;
            byId('hud_menu_confirm_ok').textContent = confirmLabel;
            setHidden(byId('hud_menu_confirm'), false);
        });
    }

    function settleConfirm(result) {
        setHidden(byId('hud_menu_confirm'), true);
        const resolve = confirmResolve;
        confirmResolve = null;
        if (resolve) resolve(result);
    }

    /* ---------- Floating button ---------- */

    function clampFabPosition(left, top) {
        const fab = byId('hud_menu_fab');
        const width = fab.offsetWidth || 54;
        const height = fab.offsetHeight || 54;
        const margin = 8;
        const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 360;
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 640;
        return {
            left: clamp(left, margin, Math.max(margin, viewportWidth - width - margin)),
            top: clamp(top, margin, Math.max(margin, viewportHeight - height - margin)),
        };
    }

    function applyFabPosition() {
        const settings = getSettings();
        const fab = byId('hud_menu_fab');
        fab.classList.toggle('hud-menu-hidden', settings.ui.buttonVisible === false);

        const { x, y } = settings.ui.button;
        if (Number.isFinite(x) && Number.isFinite(y)) {
            const position = clampFabPosition(x, y);
            fab.style.left = `${Math.round(position.left)}px`;
            fab.style.top = `${Math.round(position.top)}px`;
            fab.classList.add('has-position');
        } else {
            fab.style.left = '';
            fab.style.top = '';
            fab.classList.remove('has-position');
        }
    }

    function bindFab() {
        const fab = byId('hud_menu_fab');

        fab.addEventListener('pointerdown', (event) => {
            if (event.button !== undefined && event.button !== 0) return;
            const rect = fab.getBoundingClientRect();
            drag = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                left: rect.left,
                top: rect.top,
                moved: false,
            };
            try {
                fab.setPointerCapture(event.pointerId);
            } catch {
                // Pointer capture is optional.
            }
        });

        fab.addEventListener('pointermove', (event) => {
            if (!drag || event.pointerId !== drag.pointerId) return;
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (!drag.moved && Math.hypot(dx, dy) > 6) {
                drag.moved = true;
                fab.classList.add('is-dragging');
            }
            if (!drag.moved) return;
            event.preventDefault();
            const position = clampFabPosition(drag.left + dx, drag.top + dy);
            fab.style.left = `${Math.round(position.left)}px`;
            fab.style.top = `${Math.round(position.top)}px`;
            fab.classList.add('has-position');
        }, { passive: false });

        const endDrag = (event) => {
            if (!drag) return;
            if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
            const moved = drag.moved;
            drag = null;
            fab.classList.remove('is-dragging');
            try {
                fab.releasePointerCapture(event.pointerId);
            } catch {
                // Pointer capture may already be released.
            }
            if (moved) {
                suppressClick = true;
                const rect = fab.getBoundingClientRect();
                const settings = getSettings();
                settings.ui.button = { x: Math.round(rect.left), y: Math.round(rect.top) };
                saveSettings();
                setTimeout(() => {
                    suppressClick = false;
                }, 120);
            }
        };

        fab.addEventListener('pointerup', endDrag);
        fab.addEventListener('pointercancel', endDrag);

        fab.addEventListener('click', () => {
            if (suppressClick) return;
            openOverlay();
        });
    }

    /* ---------- Event wiring ---------- */

    function bindEvents() {
        const on = (id, eventName, handler) => {
            const element = byId(id);
            if (element) element.addEventListener(eventName, handler);
        };

        on('hud_menu_close', 'click', closeOverlay);
        on('hud_menu_settings_btn', 'click', () => setView('settings'));
        on('hud_menu_back', 'click', () => {
            if (view === 'tabEditor' || view === 'api') setView('settings');
            else setView('main');
        });

        // Layout editing
        on('hud_menu_customize', 'click', enterLayoutEdit);
        on('hud_menu_layout_done', 'click', exitLayoutEdit);
        on('hud_menu_layout_reset', 'click', resetLayout);

        const cardsEl = byId('hud_menu_cards');
        if (cardsEl) {
            const onDown = (event) => onCardsPointerDown(event);
            cardsEl.addEventListener('pointerdown', onDown);
            cleanupFns.push(() => cardsEl.removeEventListener('pointerdown', onDown));
        }
        document.addEventListener('pointermove', onLayoutPointerMove);
        document.addEventListener('pointerup', onLayoutPointerUp);
        document.addEventListener('pointercancel', onLayoutPointerUp);
        cleanupFns.push(() => {
            document.removeEventListener('pointermove', onLayoutPointerMove);
            document.removeEventListener('pointerup', onLayoutPointerUp);
            document.removeEventListener('pointercancel', onLayoutPointerUp);
        });

        on('hud_menu_add_tab', 'click', () => {
            editingTabId = null;
            setView('tabEditor');
        });
        on('hud_menu_tab_save', 'click', saveTab);
        on('hud_menu_tab_delete', 'click', deleteTab);
        on('hud_menu_tab_bg_controls', 'click', (event) => {
            if (!tabBgDraft) return;
            if (event.target.closest?.('.hud-menu-bg-upload')) {
                backgroundSlotElement('hud_menu_tab_bg_controls', 'tab')?.querySelector('.hud-menu-bg-file')?.click();
                return;
            }
            if (event.target.closest?.('.hud-menu-bg-remove')) {
                tabBgDraft.path = '';
                tabBgDraft.pendingBase64 = '';
                tabBgDraft.pendingDataUrl = '';
                showError(byId('hud_menu_tab_error'), '');
                updateTabBackgroundUI();
            }
        });
        on('hud_menu_tab_bg_controls', 'input', (event) => {
            const input = event.target.closest?.('.hud-menu-bg-opacity-input');
            if (!input || !tabBgDraft) return;
            tabBgDraft.opacity = clamp(Number(input.value) / 100, 0, 1);
            updateTabBackgroundUI();
        });
        on('hud_menu_tab_bg_controls', 'change', (event) => {
            const fileInput = event.target.closest?.('.hud-menu-bg-file');
            if (!fileInput) return;
            const file = fileInput.files?.[0];
            fileInput.value = '';
            const draft = tabBgDraft;
            if (!file || !draft) return;
            openBackgroundCropModal(file, {
                title: 'Crop tab background',
                box: tabBackgroundBox(editingTabId),
                isActive: () => tabBgDraft === draft,
                onApply: (prepared) => {
                    if (tabBgDraft !== draft) return;
                    draft.path = '';
                    draft.pendingBase64 = prepared.base64;
                    draft.pendingDataUrl = prepared.dataUrl;
                    showError(byId('hud_menu_tab_error'), '');
                    updateTabBackgroundUI();
                },
                onError: (message) => {
                    if (tabBgDraft === draft) showError(byId('hud_menu_tab_error'), message);
                },
            });
        });
        on('hud_menu_add_tracker', 'click', () => {
            if (editingTabId) openTrackerSheet(editingTabId, null);
        });

        on('hud_menu_show_fab', 'change', (event) => {
            const settings = getSettings();
            settings.ui.buttonVisible = Boolean(event.target.checked);
            saveSettings();
            applyFabPosition();
        });

        // Tracking method and tracker agent
        on('hud_menu_tracking_method', 'click', (event) => {
            const button = event.target.closest?.('.hud-menu-seg-btn');
            if (!button) return;
            const value = button.dataset.value;
            if (!TRACKING_METHODS.includes(value)) return;
            const settings = getSettings();
            if (settings.tracking.method === value) return;
            settings.tracking.method = value;
            saveSettings();
            renderTrackingSettings(settings);
            options.onTrackingChanged?.();
        });
        on('hud_menu_agent_configure', 'click', () => setView('api'));
        on('hud_menu_agent_system_prompt', 'input', (event) => {
            const settings = getSettings();
            const value = String(event.target.value ?? '');
            const isDefault = value.trim() === '' || value.trim() === DEFAULT_TRACKER_SYSTEM_PROMPT.trim();
            settings.tracking.systemPrompt = isDefault ? '' : value;
            saveSettings();
        });
        on('hud_menu_agent_prompt_reset', 'click', () => {
            const settings = getSettings();
            settings.tracking.systemPrompt = '';
            saveSettings();
            const box = byId('hud_menu_agent_system_prompt');
            if (box) box.value = DEFAULT_TRACKER_SYSTEM_PROMPT;
            notify('info', 'System prompt reset to default');
        });
        on('hud_menu_agent_scan_depth', 'change', (event) => {
            const settings = getSettings();
            const input = event.target;
            const raw = String(input.value ?? '').trim();
            const parsed = raw === '' ? NaN : Number(raw);
            const depth = Number.isFinite(parsed)
                ? clamp(Math.round(parsed), MIN_AGENT_SCAN_DEPTH, MAX_AGENT_SCAN_DEPTH)
                : DEFAULT_AGENT_SCAN_DEPTH;
            settings.tracking.scanDepth = depth;
            input.value = String(depth);
            saveSettings();
        });

        // Custom API page and endpoint sheet
        on('hud_menu_endpoint_add', 'click', () => openEndpointSheet(null));
        on('hud_menu_endpoint_close', 'click', closeEndpointSheet);
        on('hud_menu_ep_cancel', 'click', closeEndpointSheet);
        on('hud_menu_endpoint_backdrop', 'click', closeEndpointSheet);
        on('hud_menu_ep_save', 'click', saveEndpointFromSheet);
        on('hud_menu_ep_load_models', 'click', () => { void loadModelsFromSheet(); });
        on('hud_menu_ep_url', 'change', updateEndpointKeyButton);
        on('hud_menu_ep_model_select', 'change', (event) => {
            if (!event.target.value) return;
            const input = byId('hud_menu_ep_model');
            if (input) input.value = event.target.value;
        });

        // Profiles
        on('hud_menu_profile_select', 'change', (event) => switchProfile(event.target.value));
        on('hud_menu_profile_create', 'click', () => createProfile());
        on('hud_menu_profile_rename', 'click', () => openProfileRenameDialog());
        on('hud_menu_profile_copy', 'click', () => copyProfile());
        on('hud_menu_profile_delete', 'click', () => deleteActiveProfile());
        on('hud_menu_profile_export', 'click', () => { void exportActiveProfile(); });
        on('hud_menu_profile_import', 'click', () => openProfileImportPicker());
        on('hud_menu_profile_import_file', 'change', (event) => {
            const input = event.target;
            const file = input?.files?.[0];
            void importProfileFromFile(file).finally(() => {
                if (input) input.value = '';
            });
        });
        on('hud_menu_profile_cancel', 'click', () => closeProfileRenameDialog());
        on('hud_menu_profile_save', 'click', () => saveProfileRename());
        on('hud_menu_profile_name_input', 'keydown', (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            saveProfileRename();
        });
        on('hud_menu_profile_link', 'click', openCharacterPicker);
        on('hud_menu_character_close', 'click', closeCharacterPicker);
        on('hud_menu_character_done', 'click', closeCharacterPicker);
        on('hud_menu_character_backdrop', 'click', closeCharacterPicker);
        on('hud_menu_character_search', 'input', (event) => {
            characterQuery = event.target.value ?? '';
            renderCharacterList();
        });
        on('hud_menu_reset_fab', 'click', () => {
            const settings = getSettings();
            settings.ui.button = { x: null, y: null };
            saveSettings();
            applyFabPosition();
            notify('success', 'Button position reset');
        });

        // Tracker sheet
        on('hud_menu_tracker_close', 'click', closeTrackerSheet);
        on('hud_menu_tr_cancel', 'click', closeTrackerSheet);
        on('hud_menu_tr_save', 'click', saveTracker);
        on('hud_menu_sheet_backdrop', 'click', closeTrackerSheet);

        on('hud_menu_tr_type', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            setSelectedSeg('hud_menu_tr_type', button.dataset.value);
            updateSheetVisibility();
        });
        on('hud_menu_tr_subject_source', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            setSelectedSeg('hud_menu_tr_subject_source', button.dataset.value);
            updateSheetVisibility();
        });
        on('hud_menu_tr_icon_shape', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            const shape = button.dataset.value === 'circle' ? 'circle' : 'default';
            setSelectedSeg('hud_menu_tr_icon_shape', shape);
            sheet.iconShape = shape;
            updateIconPreview();
        });
        on('hud_menu_tr_bg_mode', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            sheet.background.mode = BACKGROUND_MODES.includes(button.dataset.value) ? button.dataset.value : 'none';
            updateTrackerBackgroundUI();
        });
        on('hud_menu_tr_bg_controls', 'click', (event) => {
            if (!sheet) return;
            const slotEl = event.target.closest?.('.hud-menu-bg-slot');
            const slotName = slotEl?.dataset.bgSlot;
            if (!['card', 'header', 'body'].includes(slotName)) return;
            const bg = sheet.background[slotName];
            if (!bg) return;
            if (event.target.closest?.('.hud-menu-bg-upload')) {
                slotEl.querySelector('.hud-menu-bg-file')?.click();
                return;
            }
            if (event.target.closest?.('.hud-menu-bg-remove')) {
                bg.path = '';
                bg.pendingBase64 = '';
                bg.pendingDataUrl = '';
                setSheetError('');
                updateTrackerBackgroundUI();
            }
        });
        on('hud_menu_tr_bg_controls', 'input', (event) => {
            if (!sheet) return;
            const input = event.target.closest?.('.hud-menu-bg-opacity-input');
            if (!input) return;
            const slotName = input.closest('.hud-menu-bg-slot')?.dataset.bgSlot;
            const bg = slotName && ['card', 'header', 'body'].includes(slotName) ? sheet.background[slotName] : null;
            if (!bg) return;
            bg.opacity = clamp(Number(input.value) / 100, 0, 1);
            updateTrackerBackgroundUI();
        });
        on('hud_menu_tr_bg_controls', 'change', (event) => {
            const fileInput = event.target.closest?.('.hud-menu-bg-file');
            if (!fileInput) return;
            const file = fileInput.files?.[0];
            fileInput.value = '';
            const slotName = fileInput.closest('.hud-menu-bg-slot')?.dataset.bgSlot;
            const currentSheet = sheet;
            if (!file || !currentSheet || !['card', 'header', 'body'].includes(slotName)) return;
            const bg = currentSheet.background[slotName];
            if (!bg) return;
            const titles = {
                card: 'Crop whole-card background',
                header: 'Crop title background',
                body: 'Crop content background',
            };
            openBackgroundCropModal(file, {
                title: titles[slotName],
                box: trackerBackgroundBox(slotName),
                isActive: () => sheet === currentSheet,
                onApply: (prepared) => {
                    if (sheet !== currentSheet) return;
                    bg.path = '';
                    bg.pendingBase64 = prepared.base64;
                    bg.pendingDataUrl = prepared.dataUrl;
                    setSheetError('');
                    updateTrackerBackgroundUI();
                },
                onError: (message) => {
                    if (sheet === currentSheet) setSheetError(message);
                },
            });
        });
        on('hud_menu_tr_image_border', 'click', (event) => {
            const button = event.target.closest('.hud-menu-seg-btn');
            if (!button || !sheet) return;
            sheet.image.border = button.dataset.value === 'round' ? 'round' : 'normal';
            updateTrackerImageUI();
        });
        on('hud_menu_tr_image_opts', 'click', (event) => {
            if (!sheet) return;
            if (event.target.closest?.('.hud-menu-bg-upload')) {
                byId('hud_menu_tr_image_opts')?.querySelector('.hud-menu-bg-file')?.click();
                return;
            }
            if (event.target.closest?.('.hud-menu-bg-remove')) {
                sheet.image.path = '';
                sheet.image.pendingBase64 = '';
                sheet.image.pendingDataUrl = '';
                setSheetError('');
                updateTrackerImageUI();
            }
        });
        on('hud_menu_tr_image_opts', 'change', (event) => {
            const fileInput = event.target.closest?.('.hud-menu-bg-file');
            if (!fileInput) return;
            const file = fileInput.files?.[0];
            fileInput.value = '';
            const currentSheet = sheet;
            if (!file || !currentSheet) return;
            openBackgroundCropModal(file, {
                title: 'Crop image block',
                box: trackerBackgroundBox('card'),
                border: currentSheet.image.border,
                radiusPx: 14,
                isActive: () => sheet === currentSheet,
                onApply: (prepared) => {
                    if (sheet !== currentSheet) return;
                    currentSheet.image.path = '';
                    currentSheet.image.pendingBase64 = prepared.base64;
                    currentSheet.image.pendingDataUrl = prepared.dataUrl;
                    setSheetError('');
                    updateTrackerImageUI();
                },
                onError: (message) => {
                    if (sheet === currentSheet) setSheetError(message);
                },
            });
        });
        function wireFieldList(listId) {
            on(listId, 'click', (event) => {
                const moveBtn = event.target.closest?.('.hud-menu-move-up, .hud-menu-move-down');
                if (moveBtn) {
                    moveRow(moveBtn);
                    return;
                }
                const removeIcon = event.target.closest?.('.hud-menu-field-icon-remove');
                if (removeIcon) {
                    const row = removeIcon.closest('.hud-menu-meter-edit');
                    if (!row) return;
                    row._iconState = { emoji: '', iconPath: '', pendingBase64: '', pendingDataUrl: '' };
                    const emojiInput = row.querySelector('.hud-menu-field-emoji');
                    if (emojiInput) emojiInput.value = '';
                    const fileInput = row.querySelector('.hud-menu-field-file');
                    if (fileInput) fileInput.value = '';
                    updateFieldIconPreview(row);
                    return;
                }
                const upload = event.target.closest?.('.hud-menu-field-upload');
                if (upload) {
                    const row = upload.closest('.hud-menu-meter-edit');
                    row?.querySelector('.hud-menu-field-file')?.click();
                    return;
                }
                const button = event.target.closest('.hud-menu-meter-remove');
                if (!button) return;
                const list = byId(listId);
                const row = button.closest('.hud-menu-meter-edit');
                if (!row || !list) return;
                if (list.querySelectorAll('.hud-menu-meter-edit').length <= 1) return;
                row.remove();
                updateFieldRemoveButtons(list);
            });
            on(listId, 'input', (event) => {
                const emojiInput = event.target.closest?.('.hud-menu-field-emoji');
                if (!emojiInput) return;
                const row = emojiInput.closest('.hud-menu-meter-edit');
                if (!row?._iconState) return;
                row._iconState.emoji = emojiInput.value.trim();
                if (row._iconState.emoji) {
                    row._iconState.iconPath = '';
                    row._iconState.pendingBase64 = '';
                    row._iconState.pendingDataUrl = '';
                }
                updateFieldIconPreview(row);
            });
            on(listId, 'change', async (event) => {
                const fileInput = event.target.closest?.('.hud-menu-field-file');
                if (!fileInput) return;
                const row = fileInput.closest('.hud-menu-meter-edit');
                const file = fileInput.files?.[0];
                if (!row || !file) return;
                try {
                    const prepared = await prepareIconFile(file);
                    if (!row.isConnected || !sheet) return;
                    row._iconState.pendingBase64 = prepared.base64;
                    row._iconState.pendingDataUrl = prepared.dataUrl;
                    row._iconState.iconPath = '';
                    row._iconState.emoji = '';
                    const emojiInput = row.querySelector('.hud-menu-field-emoji');
                    if (emojiInput) emojiInput.value = '';
                    setSheetError('');
                    updateFieldIconPreview(row);
                } catch (error) {
                    setSheetError(error instanceof Error ? error.message : 'Could not read the image.');
                } finally {
                    fileInput.value = '';
                }
            });
        }
        wireFieldList('hud_menu_tr_fields');
        wireFieldList('hud_menu_tr_list_fields');

        on('hud_menu_tr_list_add_field', 'click', () => {
            if (!sheet) return;
            const list = byId('hud_menu_tr_list_fields');
            if (!list) return;
            const count = list.querySelectorAll('.hud-menu-meter-edit').length;
            if (count >= MAX_FIELDS) {
                setSheetError(`A list can have at most ${MAX_FIELDS} fields.`);
                return;
            }
            setSheetError('');
            list.append(createFieldRow({}, count, { allowDelta: false }));
            updateFieldRemoveButtons(list);
            const labels = list.querySelectorAll('.hud-menu-meter-label-input');
            labels[labels.length - 1]?.focus();
        });
        on('hud_menu_tr_group_add', 'click', () => {
            if (!sheet) return;
            const list = byId('hud_menu_tr_group_items');
            if (!list) return;
            const count = list.querySelectorAll('.hud-menu-group-item').length;
            if (count >= MAX_GROUP_ITEMS) {
                setSheetError(`A group can have at most ${MAX_GROUP_ITEMS} items.`);
                return;
            }
            setSheetError('');
            const row = createGroupItemRow({});
            list.append(row);
            updateGroupRemoveButtons();
            row.scrollIntoView({ block: 'nearest' });
            row.querySelector('.hud-menu-group-type-select')?.focus();
        });
        on('hud_menu_tr_group_items', 'click', (event) => {
            if (!sheet) return;
            const target = event.target;
            const groupIconUpload = target.closest?.('.hud-menu-group-icon-upload');
            if (groupIconUpload) {
                groupIconUpload.closest('.hud-menu-group-item')?.querySelector('.hud-menu-group-icon-file')?.click();
                return;
            }
            const groupIconRemove = target.closest?.('.hud-menu-group-icon-remove');
            if (groupIconRemove) {
                const row = groupIconRemove.closest('.hud-menu-group-item');
                if (!row) return;
                row._iconState = { emoji: '', iconPath: '', pendingBase64: '', pendingDataUrl: '' };
                const emojiInput = row.querySelector('.hud-menu-group-emoji');
                if (emojiInput) emojiInput.value = '';
                updateGroupIconPreview(row);
                setSheetError('');
                return;
            }
            const groupImageUpload = target.closest?.('.hud-menu-group-image-upload');
            if (groupImageUpload) {
                groupImageUpload.closest('.hud-menu-group-item')?.querySelector('.hud-menu-group-image-file')?.click();
                return;
            }
            const groupImageRemove = target.closest?.('.hud-menu-group-image-remove');
            if (groupImageRemove) {
                const row = groupImageRemove.closest('.hud-menu-group-item');
                if (!row?._imageDraft) return;
                row._imageDraft.path = '';
                row._imageDraft.pendingBase64 = '';
                row._imageDraft.pendingDataUrl = '';
                setSheetError('');
                updateGroupImageUI(row);
                return;
            }
            const imageBorderBtn = target.closest?.('.hud-menu-group-image-border .hud-menu-seg-btn');
            if (imageBorderBtn) {
                const row = imageBorderBtn.closest('.hud-menu-group-item');
                if (!row?._imageDraft) return;
                row._imageDraft.border = imageBorderBtn.dataset.value === 'round' ? 'round' : 'normal';
                updateGroupImageUI(row);
                return;
            }
            const moveBtn = target.closest?.('.hud-menu-move-up, .hud-menu-move-down');
            if (moveBtn) {
                moveRow(moveBtn);
                return;
            }
            const addField = target.closest?.('.hud-menu-group-add-field');
            if (addField) {
                const row = addField.closest('.hud-menu-group-item');
                const list = row?.querySelector('.hud-menu-group-fields');
                if (!list || row.dataset.type !== 'list') return;
                const count = list.querySelectorAll('.hud-menu-meter-edit').length;
                if (count >= MAX_FIELDS) {
                    setSheetError(`A list can have at most ${MAX_FIELDS} fields.`);
                    return;
                }
                setSheetError('');
                list.append(createFieldRow({}, count, { allowDelta: false }));
                updateFieldRemoveButtons(list);
                const labels = list.querySelectorAll('.hud-menu-meter-label-input');
                labels[labels.length - 1]?.focus();
                return;
            }
            const addBar = target.closest?.('.hud-menu-group-add-bar');
            if (addBar) {
                const row = addBar.closest('.hud-menu-group-item');
                const list = row?.querySelector('.hud-menu-group-bars');
                if (!list) return;
                const count = list.querySelectorAll('.hud-menu-meter-edit').length;
                if (count >= MAX_BARS) {
                    setSheetError(`A tracker can have at most ${MAX_BARS} bars.`);
                    return;
                }
                setSheetError('');
                list.append(createBarRow({}, count));
                updateBarRemoveButtons(list);
                const labels = list.querySelectorAll('.hud-menu-meter-label-input');
                labels[labels.length - 1]?.focus();
                return;
            }
            const subjectBtn = target.closest?.('.hud-menu-group-subject .hud-menu-seg-btn');
            if (subjectBtn) {
                const row = subjectBtn.closest('.hud-menu-group-item');
                setRowSubjectSource(row, subjectBtn.dataset.value);
                return;
            }
            const removeIcon = target.closest?.('.hud-menu-field-icon-remove');
            if (removeIcon) {
                const row = removeIcon.closest('.hud-menu-meter-edit');
                if (!row) return;
                row._iconState = { emoji: '', iconPath: '', pendingBase64: '', pendingDataUrl: '' };
                const emojiInput = row.querySelector('.hud-menu-field-emoji');
                if (emojiInput) emojiInput.value = '';
                const fileInput = row.querySelector('.hud-menu-field-file');
                if (fileInput) fileInput.value = '';
                updateFieldIconPreview(row);
                return;
            }
            const upload = target.closest?.('.hud-menu-field-upload');
            if (upload) {
                const row = upload.closest('.hud-menu-meter-edit');
                row?.querySelector('.hud-menu-field-file')?.click();
                return;
            }
            const button = target.closest?.('.hud-menu-meter-remove');
            if (!button) return;
            const list = button.closest('.hud-menu-meter-list');
            const row = button.closest('.hud-menu-meter-edit');
            if (!list || !row) return;
            if (list.classList.contains('hud-menu-group-bars')) {
                if (list.querySelectorAll('.hud-menu-meter-edit').length <= 1) return;
                row.remove();
                updateBarRemoveButtons(list);
            } else if (list.classList.contains('hud-menu-group-fields')) {
                if (list.querySelectorAll('.hud-menu-meter-edit').length <= 1) return;
                row.remove();
                updateFieldRemoveButtons(list);
            }
        });
        on('hud_menu_tr_group_items', 'input', (event) => {
            const groupEmojiInput = event.target.closest?.('.hud-menu-group-emoji');
            if (groupEmojiInput) {
                const row = groupEmojiInput.closest('.hud-menu-group-item');
                if (!row?._iconState) return;
                row._iconState.emoji = groupEmojiInput.value.trim();
                if (row._iconState.emoji) {
                    row._iconState.iconPath = '';
                    row._iconState.pendingBase64 = '';
                    row._iconState.pendingDataUrl = '';
                }
                updateGroupIconPreview(row);
                return;
            }
            const emojiInput = event.target.closest?.('.hud-menu-field-emoji');
            if (!emojiInput) return;
            const row = emojiInput.closest('.hud-menu-meter-edit');
            if (!row?._iconState) return;
            row._iconState.emoji = emojiInput.value.trim();
            if (row._iconState.emoji) {
                row._iconState.iconPath = '';
                row._iconState.pendingBase64 = '';
                row._iconState.pendingDataUrl = '';
            }
            updateFieldIconPreview(row);
        });
        on('hud_menu_tr_group_items', 'change', async (event) => {
            const groupIconFile = event.target.closest?.('.hud-menu-group-icon-file');
            if (groupIconFile) {
                const row = groupIconFile.closest('.hud-menu-group-item');
                const file = groupIconFile.files?.[0];
                groupIconFile.value = '';
                if (!row || !file) return;
                const currentSheet = sheet;
                openCropModal(file, {
                    title: 'Crop item icon',
                    isActive: () => sheet === currentSheet && row.isConnected,
                    onApply: (prepared) => {
                        if (sheet !== currentSheet || !row.isConnected) return;
                        row._iconState = {
                            emoji: '',
                            iconPath: '',
                            pendingBase64: prepared.base64,
                            pendingDataUrl: prepared.dataUrl,
                        };
                        const emojiInput = row.querySelector('.hud-menu-group-emoji');
                        if (emojiInput) emojiInput.value = '';
                        setSheetError('');
                        updateGroupIconPreview(row);
                    },
                    onError: (message) => {
                        if (sheet === currentSheet) setSheetError(message);
                    },
                }).catch((error) => {
                    setSheetError(error instanceof Error ? error.message : 'Could not read the image.');
                });
                return;
            }
            const groupImageFile = event.target.closest?.('.hud-menu-group-image-file');
            if (groupImageFile) {
                const row = groupImageFile.closest('.hud-menu-group-item');
                const file = groupImageFile.files?.[0];
                groupImageFile.value = '';
                const currentSheet = sheet;
                if (!row?._imageDraft || !file || !currentSheet) return;
                openBackgroundCropModal(file, {
                    title: 'Crop group image',
                    box: groupItemImageBox(row),
                    border: row._imageDraft.border,
                    radiusPx: 8,
                    isActive: () => sheet === currentSheet && row.isConnected,
                    onApply: (prepared) => {
                        if (sheet !== currentSheet || !row.isConnected) return;
                        row._imageDraft.path = '';
                        row._imageDraft.pendingBase64 = prepared.base64;
                        row._imageDraft.pendingDataUrl = prepared.dataUrl;
                        setSheetError('');
                        updateGroupImageUI(row);
                    },
                    onError: (message) => {
                        if (sheet === currentSheet) setSheetError(message);
                    },
                });
                return;
            }
            const fileInput = event.target.closest?.('.hud-menu-field-file');
            if (!fileInput) return;
            const row = fileInput.closest('.hud-menu-meter-edit');
            const file = fileInput.files?.[0];
            if (!row || !file) return;
            try {
                const prepared = await prepareIconFile(file);
                if (!row.isConnected || !sheet) return;
                row._iconState.pendingBase64 = prepared.base64;
                row._iconState.pendingDataUrl = prepared.dataUrl;
                row._iconState.iconPath = '';
                row._iconState.emoji = '';
                const emojiInput = row.querySelector('.hud-menu-field-emoji');
                if (emojiInput) emojiInput.value = '';
                setSheetError('');
                updateFieldIconPreview(row);
            } catch (error) {
                setSheetError(error instanceof Error ? error.message : 'Could not read the image.');
            } finally {
                fileInput.value = '';
            }
        });
        on('hud_menu_tr_add_bar', 'click', () => {
            if (!sheet) return;
            const list = byId('hud_menu_tr_bars');
            if (!list) return;
            const count = list.querySelectorAll('.hud-menu-meter-edit').length;
            if (count >= MAX_BARS) {
                setSheetError(`A tracker can have at most ${MAX_BARS} bars.`);
                return;
            }
            setSheetError('');
            list.append(createBarRow({}, count));
            updateBarRemoveButtons();
            const labels = list.querySelectorAll('.hud-menu-meter-label-input');
            labels[labels.length - 1]?.focus();
        });
        on('hud_menu_tr_bars', 'click', (event) => {
            const moveBtn = event.target.closest?.('.hud-menu-move-up, .hud-menu-move-down');
            if (moveBtn) {
                moveRow(moveBtn);
                return;
            }
            const button = event.target.closest('.hud-menu-meter-remove');
            if (!button) return;
            const list = byId('hud_menu_tr_bars');
            const row = button.closest('.hud-menu-meter-edit');
            if (!row || !list) return;
            if (list.querySelectorAll('.hud-menu-meter-edit').length <= 1) return;
            row.remove();
            updateBarRemoveButtons();
        });

        on('hud_menu_tr_name', 'input', (event) => {
            if (!sheet || sheet.keyDirty) return;
            const value = event.target.value.trim();
            byId('hud_menu_tr_key').value = value ? slugify(value) : '';
        });
        on('hud_menu_tr_key', 'input', () => {
            if (sheet) sheet.keyDirty = true;
        });

        on('hud_menu_tr_emoji', 'input', (event) => {
            if (!sheet) return;
            const value = event.target.value.trim();
            sheet.icon.emoji = value;
            if (value) {
                sheet.icon.iconPath = '';
                sheet.icon.pendingBase64 = '';
                sheet.icon.pendingDataUrl = '';
            }
            updateIconPreview();
        });

        on('hud_menu_tr_upload_btn', 'click', () => byId('hud_menu_tr_file').click());
        on('hud_menu_tr_remove_icon', 'click', () => {
            if (!sheet) return;
            sheet.icon.emoji = '';
            sheet.icon.iconPath = '';
            sheet.icon.pendingBase64 = '';
            sheet.icon.pendingDataUrl = '';
            byId('hud_menu_tr_emoji').value = '';
            byId('hud_menu_tr_file').value = '';
            updateIconPreview();
        });

        on('hud_menu_tr_file', 'change', (event) => {
            const input = event.target;
            const file = input.files?.[0];
            input.value = '';
            if (!file || !sheet) return;
            openCropModal(file).catch((error) => {
                setSheetError(error instanceof Error ? error.message : 'Could not read the image.');
            });
        });

        // Icon and background crop dialog
        on('hud_menu_crop_apply', 'click', applyCrop);
        on('hud_menu_crop_cancel', 'click', closeCropModal);
        on('hud_menu_crop_close', 'click', closeCropModal);
        on('hud_menu_crop_zoom', 'input', (event) => {
            if (!crop) return;
            crop.zoom = clamp(Number(event.target.value) || 1, 1, ICON_CROP_MAX_ZOOM);
            clampCropAndRender();
        });
        const cropViewport = byId('hud_menu_crop_viewport');
        if (cropViewport) {
            cropViewport.addEventListener('pointerdown', onCropPointerDown);
            cropViewport.addEventListener('pointermove', onCropPointerMove);
            cropViewport.addEventListener('pointerup', onCropPointerUp);
            cropViewport.addEventListener('pointercancel', onCropPointerUp);
            cropViewport.addEventListener('wheel', onCropWheel, { passive: false });
            cleanupFns.push(() => {
                cropViewport.removeEventListener('pointerdown', onCropPointerDown);
                cropViewport.removeEventListener('pointermove', onCropPointerMove);
                cropViewport.removeEventListener('pointerup', onCropPointerUp);
                cropViewport.removeEventListener('pointercancel', onCropPointerUp);
                cropViewport.removeEventListener('wheel', onCropWheel);
            });
        }

        // Confirm dialog
        on('hud_menu_confirm_cancel', 'click', () => settleConfirm(false));
        on('hud_menu_confirm_ok', 'click', () => settleConfirm(true));

        // Floating button
        bindFab();

        const onKeyDown = (event) => {
            if (event.key !== 'Escape' || !isOpen()) return;
            if (!byId('hud_menu_crop').classList.contains('hud-menu-hidden')) {
                closeCropModal();
                event.preventDefault();
                return;
            }
            if (!byId('hud_menu_confirm').classList.contains('hud-menu-hidden')) {
                settleConfirm(false);
                event.preventDefault();
                return;
            }
            if (!byId('hud_menu_profile_dialog').classList.contains('hud-menu-hidden')) {
                closeProfileRenameDialog();
                event.preventDefault();
                return;
            }
            if (!byId('hud_menu_character_sheet').classList.contains('hud-menu-hidden')) {
                closeCharacterPicker();
                event.preventDefault();
                return;
            }
            if (!byId('hud_menu_endpoint_sheet').classList.contains('hud-menu-hidden')) {
                closeEndpointSheet();
                event.preventDefault();
                return;
            }
            if (sheet) {
                closeTrackerSheet();
                event.preventDefault();
                return;
            }
            if (view === 'tabEditor' || view === 'api') {
                setView('settings');
                event.preventDefault();
                return;
            }
            if (view === 'settings') {
                setView('main');
                event.preventDefault();
                return;
            }
            if (layoutEditing) {
                exitLayoutEdit();
                event.preventDefault();
                return;
            }
            closeOverlay();
            event.preventDefault();
        };
        document.addEventListener('keydown', onKeyDown);
        cleanupFns.push(() => document.removeEventListener('keydown', onKeyDown));

        const onResize = () => {
            applyFabPosition();
            if (crop) {
                const viewport = byId('hud_menu_crop_viewport');
                if (crop.mode === 'background') {
                    const size = fitBackgroundCropViewport(crop.boxWidth, crop.boxHeight);
                    viewport.style.width = `${size.width}px`;
                    viewport.style.height = `${size.height}px`;
                    viewport.style.aspectRatio = 'auto';
                    crop.viewportWidth = size.width;
                    crop.viewportHeight = size.height;
                    crop.viewportSize = Math.min(size.width, size.height);
                    clampCropAndRender();
                } else {
                    const rect = viewport?.getBoundingClientRect();
                    if (rect?.width && rect?.height) {
                        crop.viewportWidth = Math.max(1, Math.round(rect.width));
                        crop.viewportHeight = Math.max(1, Math.round(rect.height));
                        crop.viewportSize = Math.min(crop.viewportWidth, crop.viewportHeight);
                        clampCropAndRender();
                    }
                }
            }
            // Pixel layouts scale horizontally to the new container width.
            if (isOpen() && view === 'main' && !layoutDrag) renderCards();
        };
        window.addEventListener('resize', onResize);
        window.addEventListener('orientationchange', onResize);
        cleanupFns.push(() => {
            window.removeEventListener('resize', onResize);
            window.removeEventListener('orientationchange', onResize);
        });
    }

    function init() {
        if (initialized) return;
        initialized = true;
        snapshot = options.getSnapshot?.() ?? EMPTY_SNAPSHOT;
        snapshotJson = JSON.stringify(snapshot);

        const promptHint = byId('hud_menu_tr_prompt_hint');
        if (promptHint) promptHint.textContent = 'You can use {{char}} and {{user}} in the prompt.';

        bindEvents();
        applyFabPosition();
        renderMain();
    }

    function setSnapshot(next) {
        const normalized = next ?? EMPTY_SNAPSHOT;
        const json = JSON.stringify(normalized);
        if (json === snapshotJson) {
            snapshot = normalized;
            return;
        }
        snapshot = normalized;
        snapshotJson = json;
        if (isOpen() && view === 'main' && !layoutDrag) renderMain();
    }

    function destroy() {
        cancelLayoutDrag();
        layoutEditing = false;
        for (const cleanup of cleanupFns.splice(0)) {
            try {
                cleanup();
            } catch {
                // Ignore cleanup errors.
            }
        }
        settleConfirm(false);
        closeTrackerSheet();
        closeCharacterPicker();
        expandedListEntries.clear();
        crop = null;
    }

    return {
        init,
        setSnapshot,
        openOverlay,
        closeOverlay,
        toggleOverlay,
        refreshProfile,
        isOpen,
        destroy,
    };
}
