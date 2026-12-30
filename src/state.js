import { extractLastHudData } from './parser.js';
import { cleanSubjectName, subjectNameKey } from './subjects.js';
import { DEFAULT_DELTA_DEPTH, MAX_DELTA_DEPTH, MAX_LIST_ENTRIES, MIN_DELTA_DEPTH } from './config.js';
import { tickEveryOf } from './tick.js';

function toFiniteNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
        const num = Number(value.trim());
        if (Number.isFinite(num)) return num;
    }
    return null;
}

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns the normalized bar definitions of a tracker.
 * @param {object} tracker
 */
function barsOf(tracker) {
    return (Array.isArray(tracker?.bars) ? tracker.bars : []).filter(bar => bar && typeof bar.key === 'string' && bar.key);
}

function barKeysOf(tracker) {
    return barsOf(tracker).map(bar => bar.key);
}

function fieldsOf(tracker) {
    const list = (Array.isArray(tracker?.fields) ? tracker.fields : [])
        .filter(field => field && typeof field.key === 'string' && field.key);
    return list.length > 0 ? list : [{ key: 'value', label: 'Value' }];
}

function isTextFieldGroup(tracker) {
    return fieldsOf(tracker).length > 1;
}

/**
 * An Image tracker, or a Group whose only items are Image blocks, is decoration:
 * it has no value in the AI JSON block and never produces warnings.
 */
function isDecorativeTracker(tracker) {
    if (tracker?.type === 'image') return true;
    if (tracker?.type !== 'group') return false;
    const children = Array.isArray(tracker.children) ? tracker.children : [];
    return children.length > 0 && children.every(child => child && child.type === 'image');
}

/* ---------- List trackers ---------- */

const FALLBACK_LIST_FIELDS = Object.freeze([
    Object.freeze({ key: 'title', label: 'Title' }),
    Object.freeze({ key: 'detail', label: 'Detail' }),
]);
const LIST_TITLE_ALIASES = Object.freeze(['title', 'name', 'label', 'quest', 'heading', 'summary', 'subject']);
const LIST_DETAIL_ALIASES = Object.freeze(['detail', 'details', 'description', 'desc', 'content', 'text', 'body', 'info', 'notes']);

function listFieldsOf(tracker) {
    const list = (Array.isArray(tracker?.fields) ? tracker.fields : [])
        .filter(field => field && typeof field === 'object' && typeof field.key === 'string' && field.key);
    return list.length > 0 ? list : FALLBACK_LIST_FIELDS;
}

function entryText(raw) {
    if (typeof raw === 'string') return raw;
    if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
    if (Array.isArray(raw)) return raw.map(entryText).filter(part => part !== '').join('\n');
    if (isPlainObject(raw)) {
        try {
            return JSON.stringify(raw);
        } catch {
            return '';
        }
    }
    return '';
}

/**
 * Reads one list entry object using the configured fields. Exact field keys win, then common
 * aliases (title/name/description/content...), then any leftover values in object order.
 * @param {{ key: string, label?: string }[]} fields
 * @param {Record<string, any>} raw
 * @param {{ skipFirstField?: boolean }} [options]
 */
function listEntryFromObject(fields, raw, options = {}) {
    const entry = {};
    const used = new Set();
    const keys = Object.keys(raw);

    for (const field of fields) {
        const wanted = field.key.toLowerCase();
        const key = keys.find(candidate => !used.has(candidate) && candidate.toLowerCase() === wanted);
        if (key !== undefined) {
            entry[field.key] = entryText(raw[key]);
            used.add(key);
        }
    }

    for (const [index, field] of fields.entries()) {
        if (Object.hasOwn(entry, field.key)) continue;
        const aliases = index === 0 ? LIST_TITLE_ALIASES : LIST_DETAIL_ALIASES;
        const labelAlias = String(field.label ?? '').trim().toLowerCase();
        const candidates = [...new Set([labelAlias, field.key.toLowerCase(), ...aliases])].filter(Boolean);
        for (const alias of candidates) {
            const key = keys.find(candidate => !used.has(candidate) && candidate.toLowerCase() === alias);
            if (key !== undefined) {
                entry[field.key] = entryText(raw[key]);
                used.add(key);
                break;
            }
        }
    }

    // Values under unknown keys fill the remaining fields in object order.
    const leftovers = keys.filter(candidate => !used.has(candidate));
    const positionalFields = options.skipFirstField ? fields.slice(1) : fields;
    for (const field of positionalFields) {
        if (Object.hasOwn(entry, field.key)) continue;
        while (leftovers.length > 0) {
            const key = leftovers.shift();
            const text = entryText(raw[key]);
            if (text.trim() === '') continue;
            entry[field.key] = text;
            break;
        }
    }

    for (const field of fields) {
        if (!Object.hasOwn(entry, field.key)) entry[field.key] = '';
    }
    return entry;
}

/**
 * Converts a raw JSON value into the entry list of a List tracker.
 * Accepts an array of objects/strings, an object keyed by entry title, a single entry
 * object, or a plain string, so common AI deviations still become usable entries.
 * @param {object} tracker
 * @param {any} raw
 * @returns {{ ok: boolean, entries: Record<string, string>[] }}
 */
export function normalizeListEntries(tracker, raw) {
    const fields = listFieldsOf(tracker);
    const startKey = fields[0].key;
    const emptyEntry = () => {
        const entry = {};
        for (const field of fields) entry[field.key] = '';
        return entry;
    };
    const hasContent = entry => fields.some(field => typeof entry[field.key] === 'string' && entry[field.key].trim() !== '');

    if (Array.isArray(raw)) {
        const entries = [];
        for (const item of raw) {
            let entry = null;
            if (isPlainObject(item)) entry = listEntryFromObject(fields, item);
            else if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
                const text = entryText(item).trim();
                if (text !== '') {
                    entry = emptyEntry();
                    entry[startKey] = text;
                }
            }
            if (entry && hasContent(entry)) entries.push(entry);
            if (entries.length >= MAX_LIST_ENTRIES) break;
        }
        if (raw.length === 0 || entries.length > 0) return { ok: true, entries };
        return { ok: false, entries: [] };
    }

    if (isPlainObject(raw)) {
        const keys = Object.keys(raw);
        if (keys.length === 0) return { ok: true, entries: [] };

        const entryKeys = new Set([
            ...fields.map(field => field.key.toLowerCase()),
            ...fields.map(field => String(field.label ?? '').trim().toLowerCase()),
            ...LIST_TITLE_ALIASES,
            ...LIST_DETAIL_ALIASES,
        ].filter(Boolean));
        const hasScalar = keys.some(key => {
            const value = raw[key];
            return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
        });
        const looksLikeEntry = hasScalar && keys.some(key => entryKeys.has(key.toLowerCase()));
        if (looksLikeEntry) {
            const entry = listEntryFromObject(fields, raw);
            return hasContent(entry) ? { ok: true, entries: [entry] } : { ok: false, entries: [] };
        }

        // Object keyed by entry title: {"Quest A": "details"} or {"Quest A": {detail: "..."}}.
        const entries = [];
        for (const [rawTitle, rawValue] of Object.entries(raw)) {
            const title = rawTitle.trim();
            if (!title) continue;
            const entry = emptyEntry();
            entry[startKey] = title;
            if (typeof rawValue === 'string' || typeof rawValue === 'number' || typeof rawValue === 'boolean') {
                if (fields.length > 1) entry[fields[1].key] = entryText(rawValue);
            } else if (isPlainObject(rawValue)) {
                const parsed = listEntryFromObject(fields, rawValue, { skipFirstField: true });
                for (const field of fields.slice(1)) entry[field.key] = parsed[field.key] ?? '';
            } else if (Array.isArray(rawValue)) {
                if (fields.length > 1) entry[fields[1].key] = entryText(rawValue);
            }
            entries.push(entry);
            if (entries.length >= MAX_LIST_ENTRIES) break;
        }
        return entries.length > 0 ? { ok: true, entries } : { ok: false, entries: [] };
    }

    if (typeof raw === 'string') {
        const text = raw.trim();
        if (!text) return { ok: true, entries: [] };
        const entry = emptyEntry();
        entry[startKey] = text;
        return { ok: true, entries: [entry] };
    }

    return { ok: false, entries: [] };
}

function emptyBarValues(keys) {
    const values = {};
    for (const key of keys) values[key] = null;
    return values;
}

/**
 * Converts a raw JSON value into the tracker's data type.
 * Text trackers accept strings (and turn numbers/booleans into strings).
 * @param {object} tracker
 * @param {any} raw
 * @returns {{ ok: boolean, value: any }}
 */
export function coerceTrackerValue(tracker, raw) {
    if (raw === null || raw === undefined) return { ok: false, value: null };

    if (tracker.type === 'value') {
        const num = toFiniteNumber(raw);
        return num === null ? { ok: false, value: null } : { ok: true, value: num };
    }

    if (tracker.type === 'text') {
        if (typeof raw === 'string') return { ok: true, value: raw };
        if (typeof raw === 'number' || typeof raw === 'boolean') {
            return { ok: true, value: String(raw) };
        }
        return { ok: false, value: null };
    }

    return { ok: false, value: null };
}

/**
 * Checks whether a chat message is an assistant story reply that may carry a HUD block.
 * Skips user messages, system messages, small system notes and tool call messages.
 * @param {any} message
 */
function isAssistantReply(message) {
    if (!message || typeof message !== 'object') return false;
    if (message.is_user) return false;
    if (message.is_system) return false;
    if (message.extra?.isSmallSys === true) return false;
    if (Array.isArray(message.extra?.tool_invocations)) return false;
    return true;
}

/* ---------- Single bar trackers ---------- */

/**
 * Empty state of a single-value bar tracker.
 * @param {object} tracker
 */
export function emptySingleBarState(tracker) {
    return { bars: emptyBarValues(barKeysOf(tracker)) };
}

/* ---------- Subject bar trackers ---------- */

/**
 * Subjects shown before any chat data exists: fixed subjects are listed with empty bars,
 * dynamic subjects start with an empty list.
 * @param {object} tracker
 * @returns {{ subjects: { key: string, name: string, values: Record<string, number | null> }[] }}
 */
export function emptySubjectState(tracker) {
    const subjects = [];
    const cfg = tracker?.subject;
    if (cfg?.source === 'fixed') {
        const keys = barKeysOf(tracker);
        const seen = new Set();
        for (const rawName of Array.isArray(cfg.names) ? cfg.names : []) {
            const name = cleanSubjectName(rawName);
            const key = subjectNameKey(name);
            if (!key || seen.has(key)) continue;
            seen.add(key);
            subjects.push({ key, name, values: emptyBarValues(keys) });
        }
    }
    return { subjects };
}

/**
 * Resolves every subject of a subject-based bar tracker from the chat.
 *
 * - Fixed source: every configured subject is always listed, in configured order.
 *   Its values come from the newest reply that contains it; bars missing there fall
 *   back to older replies.
 * - Dynamic source: subjects are discovered from replies. When `keepReplies` is set, only
 *   subjects seen within the newest `keepReplies` assistant replies are kept; when it is
 *   null every subject that ever appeared is kept. `maxSubjects` caps the list to the most
 *   recently active subjects when set.
 *
 * @param {any[]} chat
 * @param {object} tracker
 */
export function resolveSubjectValues(chat, tracker) {
    return resolveSubjectValuesWith(chat, tracker, data => data[tracker.key]);
}

function resolveSubjectValuesWith(chat, tracker, readRaw) {
    const cfg = tracker?.subject ?? {};
    const bars = barKeysOf(tracker);
    const fixed = cfg.source === 'fixed' && Array.isArray(cfg.names) && cfg.names.length > 0;
    const keepReplies = Number.isFinite(cfg.keepReplies) ? Math.max(1, Math.round(cfg.keepReplies)) : null;
    const maxSubjects = Number.isFinite(cfg.maxSubjects) ? Math.max(1, Math.round(cfg.maxSubjects)) : null;
    const messages = Array.isArray(chat) ? chat : [];

    /** @type {Map<string, { key: string, name: string, values: Record<string, number | null>, age: number }>} */
    const records = new Map();

    if (fixed) {
        for (const rawName of cfg.names) {
            const name = cleanSubjectName(rawName);
            const key = subjectNameKey(name);
            if (!key || records.has(key)) continue;
            records.set(key, { key, name, values: emptyBarValues(bars), age: Infinity });
        }
    }

    let replyAge = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (!isAssistantReply(message)) continue;
        replyAge++;
        const age = replyAge;
        if (!fixed && keepReplies !== null && age >= keepReplies) break;

        const text = typeof message.mes === 'string' ? message.mes : '';
        const { status, data } = extractLastHudData(text);
        if (status !== 'ok') continue;
        const raw = readRaw(data);
        if (!isPlainObject(raw)) continue;

        for (const [rawName, rawEntry] of Object.entries(raw)) {
            if (!isPlainObject(rawEntry)) continue;
            const name = cleanSubjectName(rawName);
            const key = subjectNameKey(name);
            if (!key) continue;

            let record = records.get(key);
            if (!record) {
                if (fixed) continue;
                record = { key, name, values: emptyBarValues(bars), age };
                records.set(key, record);
            }

            for (const barKey of bars) {
                if (record.values[barKey] !== null) continue;
                const value = toFiniteNumber(rawEntry[barKey]);
                if (value !== null) record.values[barKey] = value;
            }
        }
    }

    let list = [...records.values()];
    if (!fixed) {
        list.sort((a, b) => a.age - b.age);
        if (maxSubjects !== null) list = list.slice(0, maxSubjects);
    }
    return {
        subjects: list.map(record => ({ key: record.key, name: record.name, values: record.values })),
    };
}

/* ---------- Warnings ---------- */

function textValueIssue(raw, tracker) {
    return coerceTrackerValue(tracker, raw).ok ? null : 'invalid';
}

function textGroupValueIssue(raw, tracker) {
    if (!isPlainObject(raw)) return 'invalid';
    const fields = fieldsOf(tracker);
    let valid = 0;
    let invalid = 0;
    let missing = 0;
    for (const field of fields) {
        if (!Object.hasOwn(raw, field.key)) {
            missing++;
            continue;
        }
        if (coerceTrackerValue(tracker, raw[field.key]).ok) valid++;
        else invalid++;
    }
    if (valid === fields.length) return null;
    if (valid === 0) return missing === fields.length ? 'missing' : 'invalid';
    if (missing > 0) return invalid === 0 ? 'missing' : 'invalid';
    return 'invalid';
}

function singleBarValueIssue(raw, tracker) {
    const bars = barsOf(tracker);
    if (bars.length === 0) return null;
    if (bars.length === 1) return toFiniteNumber(raw) === null ? 'invalid' : null;
    if (!isPlainObject(raw)) return 'invalid';

    let numeric = 0;
    for (const bar of bars) {
        if (toFiniteNumber(raw[bar.key]) !== null) numeric++;
    }
    if (numeric === 0) return 'invalid';
    if (numeric < bars.length) return 'missing';
    return null;
}

function subjectBarValueIssue(raw) {
    return isPlainObject(raw) ? null : 'invalid';
}

function textIssue(parsed, tracker) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    return textValueIssue(parsed.data[tracker.key], tracker);
}

function textGroupIssue(parsed, tracker) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    return textGroupValueIssue(parsed.data[tracker.key], tracker);
}

function listValueIssue(raw, tracker) {
    return normalizeListEntries(tracker, raw).ok ? null : 'invalid';
}

function listIssue(parsed, tracker) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    return listValueIssue(parsed.data[tracker.key], tracker);
}

function valueIssue(parsed, tracker) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    return coerceTrackerValue(tracker, parsed.data[tracker.key]).ok ? null : 'invalid';
}

function singleBarIssue(parsed, tracker) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    return singleBarValueIssue(parsed.data[tracker.key], tracker);
}

function subjectBarIssue(parsed, tracker) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    return subjectBarValueIssue(parsed.data[tracker.key]);
}

/* ---------- Group trackers ---------- */

function childValueIssue(child, raw) {
    if (child.type === 'image') return null;
    if (child.type === 'bar') {
        return (child.subject?.source ?? 'single') === 'single'
            ? singleBarValueIssue(raw, child)
            : subjectBarValueIssue(raw);
    }
    if (child.type === 'value') return coerceTrackerValue(child, raw).ok ? null : 'invalid';
    if (child.type === 'list') return normalizeListEntries(child, raw).ok ? null : 'invalid';
    return isTextFieldGroup(child) ? textGroupValueIssue(raw, child) : textValueIssue(raw, child);
}

function groupIssue(parsed, tracker, isChildDue = () => true) {
    if (parsed.status === 'invalid') return 'invalid';
    if (parsed.status !== 'ok') return 'missing';
    if (!Object.hasOwn(parsed.data, tracker.key)) return 'missing';
    const rawGroup = parsed.data[tracker.key];
    if (!isPlainObject(rawGroup)) return 'invalid';

    const children = Array.isArray(tracker.children) ? tracker.children : [];
    if (children.length === 0) return null;
    let anyInvalid = false;
    let anyMissing = false;
    for (const child of children) {
        if (!child || typeof child.key !== 'string') continue;
        if (child.type === 'image') continue;
        const due = isChildDue(child) !== false;
        if (!Object.hasOwn(rawGroup, child.key)) {
            if (due) anyMissing = true;
            continue;
        }
        const issue = childValueIssue(child, rawGroup[child.key]);
        if (issue === 'invalid') anyInvalid = true;
        else if (issue === 'missing' && due) anyMissing = true;
    }
    if (anyInvalid) return 'invalid';
    if (anyMissing) return 'missing';
    return null;
}

/* ---------- Tick update schedules ---------- */

function trackerBlockValid(tracker, parsed) {
    if (!parsed || parsed.status !== 'ok' || !isPlainObject(parsed.data)) return false;
    if (!Object.hasOwn(parsed.data, tracker.key)) return false;
    const raw = parsed.data[tracker.key];
    if (tracker.type === 'text') {
        return (isTextFieldGroup(tracker) ? textGroupValueIssue(raw, tracker) : textValueIssue(raw, tracker)) === null;
    }
    if (tracker.type === 'list') return listValueIssue(raw, tracker) === null;
    if (tracker.type === 'value') return coerceTrackerValue(tracker, raw).ok;
    if (tracker.type === 'bar') {
        const source = tracker.subject?.source ?? 'single';
        return source === 'single' ? singleBarValueIssue(raw, tracker) === null : subjectBarValueIssue(raw) === null;
    }
    return false;
}

function childBlockValid(tracker, child, parsed) {
    if (!parsed || parsed.status !== 'ok' || !isPlainObject(parsed.data)) return false;
    const rawGroup = parsed.data[tracker.key];
    if (!isPlainObject(rawGroup) || !Object.hasOwn(rawGroup, child.key)) return false;
    return childValueIssue(child, rawGroup[child.key]) === null;
}

function lastValidReplyOrdinal(replyIndexes, parsedAt, isValid, startOrdinal) {
    for (let r = Math.min(startOrdinal, replyIndexes.length - 1); r >= 0; r--) {
        if (isValid(parsedAt(replyIndexes[r]))) return r;
    }
    return -1;
}

/**
 * True when the next AI reply should request this scope again: no valid value yet, or at
 * least `every - 1` replies have passed since the last reply that held a valid value.
 */
function isNextReplyDue(replyIndexes, parsedAt, every, isValid) {
    if (every === null) return true;
    const last = lastValidReplyOrdinal(replyIndexes, parsedAt, isValid, replyIndexes.length - 1);
    if (last < 0) return true;
    return (replyIndexes.length - 1 - last) >= every - 1;
}

/** True when the newest AI reply in the chat was a scheduled update turn for this scope. */
function wasNewestReplyDue(replyIndexes, parsedAt, every, isValid) {
    if (every === null) return true;
    const lastBefore = lastValidReplyOrdinal(replyIndexes, parsedAt, isValid, replyIndexes.length - 2);
    if (lastBefore < 0) return true;
    const between = replyIndexes.length - lastBefore - 2;
    return between >= every - 1;
}

function assistantReplyIndexes(chat) {
    const indexes = [];
    for (let i = 0; i < chat.length; i++) {
        if (isAssistantReply(chat[i])) indexes.push(i);
    }
    return indexes;
}

function createParsedAt(chat) {
    const cache = new Map();
    return (index) => {
        if (cache.has(index)) return cache.get(index);
        const message = chat[index];
        const parsed = extractLastHudData(typeof message?.mes === 'string' ? message.mes : '');
        cache.set(index, parsed);
        return parsed;
    };
}

function trackedGroupChildren(tracker) {
    return (Array.isArray(tracker?.children) ? tracker.children : [])
        .filter(child => child && typeof child.key === 'string' && child.key && child.type !== 'image');
}

function emptyChildState(child) {
    if (child.type === 'image') return null;
    if (child.type === 'bar') {
        const source = child.subject?.source ?? 'single';
        return source === 'single' ? emptySingleBarState(child) : emptySubjectState(child);
    }
    if (child.type === 'value') return null;
    if (child.type === 'list') return { entries: [] };
    if (isTextFieldGroup(child)) {
        return { fields: emptyBarValues(fieldsOf(child).map(field => field.key)) };
    }
    return null;
}

function emptyGroupState(tracker) {
    const children = {};
    for (const child of Array.isArray(tracker?.children) ? tracker.children : []) {
        if (!child || typeof child.key !== 'string') continue;
        children[child.key] = emptyChildState(child);
    }
    return { children };
}

function resolveGroupSubjectValues(chat, tracker, child) {
    return resolveSubjectValuesWith(chat, child, data => {
        if (!isPlainObject(data)) return undefined;
        const groupRaw = data[tracker.key];
        if (!isPlainObject(groupRaw) || !Object.hasOwn(groupRaw, child.key)) return undefined;
        return groupRaw[child.key];
    });
}

function createGroupResolver(tracker, child) {
    if (child.type === 'image') return null;
    if (child.type === 'bar') {
        const source = child.subject?.source ?? 'single';
        if (source !== 'single') return null;
        return {
            tracker,
            child,
            childKey: child.key,
            kind: 'bar',
            bars: barsOf(child),
            done: new Set(),
        };
    }
    if (child.type === 'value') {
        return {
            tracker,
            child,
            childKey: child.key,
            kind: 'value',
            done: false,
        };
    }
    if (child.type === 'list') {
        return {
            tracker,
            child,
            childKey: child.key,
            kind: 'list',
            done: false,
        };
    }
    if (isTextFieldGroup(child)) {
        return {
            tracker,
            child,
            childKey: child.key,
            kind: 'text-group',
            fields: fieldsOf(child),
            done: new Set(),
        };
    }
    return {
        tracker,
        child,
        childKey: child.key,
        kind: 'text',
        done: false,
    };
}

/* ---------- Snapshot ---------- */

/**
 * Builds an empty snapshot (no active chat, no trackers, or nothing read yet).
 * @param {object[]} trackers
 */
export function createEmptyState(trackers = []) {
    const values = {};
    for (const tracker of trackers) {
        if (!tracker || typeof tracker.key !== 'string') continue;
        if (isDecorativeTracker(tracker)) continue;
        if (tracker.type === 'group') {
            values[tracker.key] = emptyGroupState(tracker);
        } else if (tracker.type === 'bar') {
            const source = tracker.subject?.source ?? 'single';
            values[tracker.key] = source === 'single' ? emptySingleBarState(tracker) : emptySubjectState(tracker);
        } else if (tracker.type === 'list') {
            values[tracker.key] = { entries: [] };
        } else if (tracker.type === 'value') {
            values[tracker.key] = null;
        } else if (isTextFieldGroup(tracker)) {
            values[tracker.key] = { fields: emptyBarValues(fieldsOf(tracker).map(field => field.key)) };
        } else {
            values[tracker.key] = null;
        }
    }
    return { values, warnings: {}, lastReplyStatus: 'no_reply', deltas: {} };
}

/**
 * Derives the current HUD values from the chat messages.
 *
 * The newest assistant reply wins. Keys that are missing or invalid in that reply keep
 * the value found in an earlier reply (and get a warning); keys that never appear stay empty.
 * Subject bar trackers are resolved per subject (see resolveSubjectValues); single bar
 * trackers resolve bar by bar.
 *
 * @param {any[]} chat
 * @param {object[]} trackers enabled trackers
 * @returns {{ values: Record<string, any>, warnings: Record<string, 'missing' | 'invalid'>, lastReplyStatus: 'no_reply' | 'none' | 'ok' | 'invalid' }}
 */
function computeCoreState(chat, trackers) {
    const state = { values: {}, warnings: {}, lastReplyStatus: 'no_reply' };
    const list = Array.isArray(trackers) ? trackers : [];

    const textTrackers = [];
    const textGroupTrackers = [];
    const listTrackers = [];
    const valueTrackers = [];
    const singleBarTrackers = [];
    const subjectBarTrackers = [];
    const groupTrackers = [];
    const groupResolvers = [];
    const seen = new Set();

    for (const tracker of list) {
        if (!tracker || typeof tracker.key !== 'string' || seen.has(tracker.key)) continue;
        if (isDecorativeTracker(tracker)) continue;
        seen.add(tracker.key);

        if (tracker.type === 'group') {
            groupTrackers.push(tracker);
            state.values[tracker.key] = emptyGroupState(tracker);
        } else if (tracker.type === 'bar') {
            const source = tracker.subject?.source ?? 'single';
            if (source === 'single') {
                singleBarTrackers.push(tracker);
                state.values[tracker.key] = emptySingleBarState(tracker);
            } else {
                subjectBarTrackers.push(tracker);
                state.values[tracker.key] = emptySubjectState(tracker);
            }
        } else if (tracker.type === 'list') {
            listTrackers.push(tracker);
            state.values[tracker.key] = { entries: [] };
        } else if (tracker.type === 'value') {
            valueTrackers.push(tracker);
            state.values[tracker.key] = null;
        } else if (isTextFieldGroup(tracker)) {
            textGroupTrackers.push(tracker);
            state.values[tracker.key] = { fields: emptyBarValues(fieldsOf(tracker).map(field => field.key)) };
        } else {
            textTrackers.push(tracker);
            state.values[tracker.key] = null;
        }
    }

    if (!Array.isArray(chat)) return state;

    const replyIndexes = assistantReplyIndexes(chat);
    if (replyIndexes.length === 0) return state;
    const parsedAt = createParsedAt(chat);
    const newestParsed = parsedAt(replyIndexes[replyIndexes.length - 1]);
    state.lastReplyStatus = newestParsed.status;

    const newestDue = (every, isValid) => every === null
        ? true
        : wasNewestReplyDue(replyIndexes, parsedAt, every, isValid);
    const recordIssue = (key, issue, due) => {
        if (!issue) return;
        // A Tick update scope that is not due this reply is expected to be absent: no warning.
        if (issue === 'missing' && !due) return;
        state.warnings[key] = issue;
    };

    for (const tracker of textTrackers) {
        const issue = textIssue(newestParsed, tracker);
        recordIssue(tracker.key, issue, newestDue(tickEveryOf(tracker), parsed => trackerBlockValid(tracker, parsed)));
    }
    for (const tracker of textGroupTrackers) {
        const issue = textGroupIssue(newestParsed, tracker);
        recordIssue(tracker.key, issue, newestDue(tickEveryOf(tracker), parsed => trackerBlockValid(tracker, parsed)));
    }
    for (const tracker of listTrackers) {
        const issue = listIssue(newestParsed, tracker);
        recordIssue(tracker.key, issue, newestDue(tickEveryOf(tracker), parsed => trackerBlockValid(tracker, parsed)));
    }
    for (const tracker of valueTrackers) {
        const issue = valueIssue(newestParsed, tracker);
        recordIssue(tracker.key, issue, newestDue(tickEveryOf(tracker), parsed => trackerBlockValid(tracker, parsed)));
    }
    for (const tracker of singleBarTrackers) {
        const issue = singleBarIssue(newestParsed, tracker);
        recordIssue(tracker.key, issue, newestDue(tickEveryOf(tracker), parsed => trackerBlockValid(tracker, parsed)));
    }
    for (const tracker of subjectBarTrackers) {
        state.values[tracker.key] = resolveSubjectValues(chat, tracker);
        const issue = subjectBarIssue(newestParsed, tracker);
        recordIssue(tracker.key, issue, newestDue(tickEveryOf(tracker), parsed => trackerBlockValid(tracker, parsed)));
    }
    for (const tracker of groupTrackers) {
        const groupEvery = tickEveryOf(tracker);
        const tracked = trackedGroupChildren(tracker);
        const childDue = new Map();
        for (const child of tracked) {
            const every = tickEveryOf(child) ?? groupEvery;
            childDue.set(child.key, newestDue(every, parsed => childBlockValid(tracker, child, parsed)));
        }
        const groupDue = tracked.length === 0 || tracked.some(child => childDue.get(child.key) !== false);
        const issue = groupIssue(newestParsed, tracker, child => childDue.get(child.key) !== false);
        recordIssue(tracker.key, issue, groupDue);
        for (const child of Array.isArray(tracker.children) ? tracker.children : []) {
            if (!child || typeof child.key !== 'string' || !child.key) continue;
            if (child.type === 'bar' && (child.subject?.source ?? 'single') !== 'single') {
                state.values[tracker.key].children[child.key] = resolveGroupSubjectValues(chat, tracker, child);
                continue;
            }
            const resolver = createGroupResolver(tracker, child);
            if (resolver) groupResolvers.push(resolver);
        }
    }

    if (textTrackers.length === 0 && textGroupTrackers.length === 0 && listTrackers.length === 0 && valueTrackers.length === 0 && singleBarTrackers.length === 0 && groupResolvers.length === 0) return state;

    const resolvedText = new Set();
    const resolvedFields = new Map(textGroupTrackers.map(tracker => [tracker.key, new Set()]));
    const resolvedLists = new Set();
    const resolvedValues = new Set();
    const resolvedBars = new Map(singleBarTrackers.map(tracker => [tracker.key, new Set()]));

    for (let r = replyIndexes.length - 1; r >= 0; r--) {
        const { status, data } = parsedAt(replyIndexes[r]);
        if (status !== 'ok') continue;

        for (const tracker of textTrackers) {
            if (resolvedText.has(tracker.key)) continue;
            if (!Object.hasOwn(data, tracker.key)) continue;
            const result = coerceTrackerValue(tracker, data[tracker.key]);
            if (result.ok) {
                state.values[tracker.key] = result.value;
                resolvedText.add(tracker.key);
            }
        }

        for (const tracker of textGroupTrackers) {
            const done = resolvedFields.get(tracker.key);
            if (!done || !Object.hasOwn(data, tracker.key)) continue;
            const raw = data[tracker.key];
            if (!isPlainObject(raw)) continue;
            const values = state.values[tracker.key].fields;
            for (const field of fieldsOf(tracker)) {
                if (done.has(field.key)) continue;
                const result = coerceTrackerValue(tracker, raw[field.key]);
                if (result.ok) {
                    values[field.key] = result.value;
                    done.add(field.key);
                }
            }
        }

        for (const tracker of listTrackers) {
            if (resolvedLists.has(tracker.key)) continue;
            if (!Object.hasOwn(data, tracker.key)) continue;
            const result = normalizeListEntries(tracker, data[tracker.key]);
            if (result.ok) {
                state.values[tracker.key] = { entries: result.entries };
                resolvedLists.add(tracker.key);
            }
        }

        for (const tracker of valueTrackers) {
            if (resolvedValues.has(tracker.key)) continue;
            if (!Object.hasOwn(data, tracker.key)) continue;
            const result = coerceTrackerValue(tracker, data[tracker.key]);
            if (result.ok) {
                state.values[tracker.key] = result.value;
                resolvedValues.add(tracker.key);
            }
        }

        for (const tracker of singleBarTrackers) {
            const done = resolvedBars.get(tracker.key);
            const bars = barsOf(tracker);
            if (!done || !Object.hasOwn(data, tracker.key)) continue;
            const raw = data[tracker.key];
            const values = state.values[tracker.key].bars;

            if (bars.length === 1) {
                if (!done.has(bars[0].key)) {
                    const num = toFiniteNumber(raw);
                    if (num !== null) {
                        values[bars[0].key] = num;
                        done.add(bars[0].key);
                    }
                }
                continue;
            }

            if (!isPlainObject(raw)) continue;
            for (const bar of bars) {
                if (done.has(bar.key)) continue;
                const num = toFiniteNumber(raw[bar.key]);
                if (num !== null) {
                    values[bar.key] = num;
                    done.add(bar.key);
                }
            }
        }

        for (const resolver of groupResolvers) {
            const { tracker, child, childKey, kind } = resolver;
            if (!Object.hasOwn(data, tracker.key)) continue;
            const groupRaw = data[tracker.key];
            if (!isPlainObject(groupRaw) || !Object.hasOwn(groupRaw, childKey)) continue;
            const raw = groupRaw[childKey];
            const container = state.values[tracker.key]?.children;
            if (!container) continue;

            if (kind === 'text') {
                if (resolver.done) continue;
                const result = coerceTrackerValue(child, raw);
                if (result.ok) {
                    container[childKey] = result.value;
                    resolver.done = true;
                }
            } else if (kind === 'value') {
                if (resolver.done) continue;
                const result = coerceTrackerValue(child, raw);
                if (result.ok) {
                    container[childKey] = result.value;
                    resolver.done = true;
                }
            } else if (kind === 'list') {
                if (resolver.done) continue;
                const result = normalizeListEntries(child, raw);
                if (result.ok) {
                    container[childKey] = { entries: result.entries };
                    resolver.done = true;
                }
            } else if (kind === 'text-group') {
                if (!isPlainObject(raw)) continue;
                const values = container[childKey]?.fields;
                if (!values) continue;
                for (const field of resolver.fields) {
                    if (resolver.done.has(field.key)) continue;
                    const result = coerceTrackerValue(child, raw[field.key]);
                    if (result.ok) {
                        values[field.key] = result.value;
                        resolver.done.add(field.key);
                    }
                }
            } else {
                const values = container[childKey]?.bars;
                if (!values) continue;
                if (resolver.bars.length === 1) {
                    const bar = resolver.bars[0];
                    if (resolver.done.has(bar.key)) continue;
                    const num = toFiniteNumber(raw);
                    if (num !== null) {
                        values[bar.key] = num;
                        resolver.done.add(bar.key);
                    }
                    continue;
                }
                if (!isPlainObject(raw)) continue;
                for (const bar of resolver.bars) {
                    if (resolver.done.has(bar.key)) continue;
                    const num = toFiniteNumber(raw[bar.key]);
                    if (num !== null) {
                        values[bar.key] = num;
                        resolver.done.add(bar.key);
                    }
                }
            }
        }

        const allTextDone = textTrackers.every(tracker => resolvedText.has(tracker.key));
        const allFieldsDone = textGroupTrackers.every(tracker => {
            const done = resolvedFields.get(tracker.key);
            return fieldsOf(tracker).every(field => done?.has(field.key));
        });
        const allListsDone = listTrackers.every(tracker => resolvedLists.has(tracker.key));
        const allValuesDone = valueTrackers.every(tracker => resolvedValues.has(tracker.key));
        const allBarsDone = singleBarTrackers.every(tracker => {
            const done = resolvedBars.get(tracker.key);
            return barsOf(tracker).every(bar => done?.has(bar.key));
        });
        const allGroupsDone = groupResolvers.every(resolver => {
            if (resolver.kind === 'text' || resolver.kind === 'value' || resolver.kind === 'list') return resolver.done;
            if (resolver.kind === 'text-group') {
                return resolver.fields.every(field => resolver.done.has(field.key));
            }
            return resolver.bars.every(bar => resolver.done.has(bar.key));
        });
        if (allTextDone && allFieldsDone && allListsDone && allValuesDone && allBarsDone && allGroupsDone) break;
    }

    return state;
}

/**
 * Computes which trackers and Group items are due to be requested from the AI in the NEXT
 * reply, according to Tick update (`tickEvery`). Trackers and items without Tick update are
 * always due. A Group item follows its own `tickEvery` when set, otherwise the Group
 * tracker's `tickEvery`.
 *
 * @param {any[]} chat
 * @param {object[]} trackers
 * @returns {Record<string, { due: boolean, children?: Record<string, boolean> }>}
 */
export function computeTickDue(chat, trackers) {
    const messages = Array.isArray(chat) ? chat : [];
    const replyIndexes = assistantReplyIndexes(messages);
    const parsedAt = createParsedAt(messages);
    const result = {};
    for (const tracker of Array.isArray(trackers) ? trackers : []) {
        if (!tracker || typeof tracker.key !== 'string' || !tracker.key) continue;
        if (isDecorativeTracker(tracker)) continue;
        if (tracker.type === 'group') {
            const groupEvery = tickEveryOf(tracker);
            const children = trackedGroupChildren(tracker);
            const childDue = {};
            let anyDue = false;
            for (const child of children) {
                const every = tickEveryOf(child) ?? groupEvery;
                const due = every === null
                    ? true
                    : isNextReplyDue(replyIndexes, parsedAt, every, parsed => childBlockValid(tracker, child, parsed));
                childDue[child.key] = due;
                if (due) anyDue = true;
            }
            result[tracker.key] = { due: children.length === 0 ? true : anyDue, children: childDue };
        } else {
            const every = tickEveryOf(tracker);
            const due = every === null
                ? true
                : isNextReplyDue(replyIndexes, parsedAt, every, parsed => trackerBlockValid(tracker, parsed));
            result[tracker.key] = { due };
        }
    }
    return result;
}

/* ---------- Change indicator (scan depth) ---------- */

function numericDelta(current, previous) {
    if (typeof current !== 'number' && typeof current !== 'string') return null;
    if (typeof previous !== 'number' && typeof previous !== 'string') return null;
    const cur = toFiniteNumber(current);
    const prev = toFiniteNumber(previous);
    if (cur === null || prev === null) return null;
    const diff = cur - prev;
    if (!Number.isFinite(diff)) return null;
    return Math.round(diff * 1e6) / 1e6;
}

function textTrackerDelta(tracker, current, previous) {
    const fields = fieldsOf(tracker);
    if (fields.length > 1) {
        const curFields = isPlainObject(current?.fields) ? current.fields : {};
        const prevFields = isPlainObject(previous?.fields) ? previous.fields : {};
        const out = {};
        for (const field of fields) out[field.key] = numericDelta(curFields[field.key], prevFields[field.key]);
        return { fields: out };
    }
    return { value: numericDelta(current, previous) };
}

function singleBarTrackerDelta(tracker, current, previous) {
    const curBars = isPlainObject(current?.bars) ? current.bars : {};
    const prevBars = isPlainObject(previous?.bars) ? previous.bars : {};
    const out = {};
    for (const bar of barsOf(tracker)) out[bar.key] = numericDelta(curBars[bar.key], prevBars[bar.key]);
    return { bars: out };
}

function subjectBarTrackerDelta(tracker, current, previous) {
    const previousByKey = new Map();
    for (const subject of Array.isArray(previous?.subjects) ? previous.subjects : []) {
        if (subject && typeof subject.key === 'string') previousByKey.set(subject.key, subject);
    }
    const out = {};
    const bars = barsOf(tracker);
    for (const subject of Array.isArray(current?.subjects) ? current.subjects : []) {
        if (!subject || typeof subject.key !== 'string') continue;
        const prev = previousByKey.get(subject.key);
        const entry = {};
        for (const bar of bars) entry[bar.key] = numericDelta(subject.values?.[bar.key], prev?.values?.[bar.key]);
        out[subject.key] = entry;
    }
    return { subjects: out };
}

function groupTrackerDelta(tracker, current, previous) {
    const curChildren = isPlainObject(current?.children) ? current.children : {};
    const prevChildren = isPlainObject(previous?.children) ? previous.children : {};
    const out = {};
    for (const child of Array.isArray(tracker?.children) ? tracker.children : []) {
        if (!child || typeof child.key !== 'string' || !child.key) continue;
        if (child.type === 'image') continue;
        const cur = curChildren[child.key];
        const prev = prevChildren[child.key];
        if (child.type === 'bar') {
            const source = child.subject?.source ?? 'single';
            out[child.key] = source === 'single'
                ? singleBarTrackerDelta(child, cur, prev)
                : subjectBarTrackerDelta(child, cur, prev);
        } else if (child.type === 'value') {
            out[child.key] = { value: numericDelta(cur, prev) };
        } else if (child.type === 'list') {
            // List entries are text and have no numeric change indicator.
            continue;
        } else {
            out[child.key] = textTrackerDelta(child, cur, prev);
        }
    }
    return { children: out };
}

function buildTrackerDelta(tracker, current, previous) {
    if (tracker.type === 'group') return groupTrackerDelta(tracker, current, previous);
    if (tracker.type === 'value') return { value: numericDelta(current, previous) };
    if (tracker.type === 'bar') {
        const source = tracker.subject?.source ?? 'single';
        return source === 'single'
            ? singleBarTrackerDelta(tracker, current, previous)
            : subjectBarTrackerDelta(tracker, current, previous);
    }
    return textTrackerDelta(tracker, current, previous);
}

function hasDeltaEnabled(tracker) {
    if (tracker?.type === 'list') return false;
    if (tracker?.type === 'value') return tracker.showDelta === true;
    const anyFlag = list => Array.isArray(list) && list.some(item => item && item.showDelta === true);
    if (anyFlag(tracker?.fields) || anyFlag(tracker?.bars)) return true;
    if (Array.isArray(tracker?.children)) {
        return tracker.children.some(child =>
            anyFlag(child?.fields)
            || anyFlag(child?.bars)
            || (child?.type === 'value' && child.showDelta === true));
    }
    return false;
}

function deltaDepthOf(tracker) {
    const num = Number(tracker?.deltaDepth);
    if (!Number.isFinite(num)) return DEFAULT_DELTA_DEPTH;
    return Math.min(MAX_DELTA_DEPTH, Math.max(MIN_DELTA_DEPTH, Math.round(num)));
}

/**
 * Returns the chat prefix ending before the newest `removeCount` assistant replies.
 * Returns null when the chat does not contain that many assistant replies.
 */
function chatBeforeNewestReplies(chat, removeCount) {
    if (!Array.isArray(chat) || removeCount <= 0) return chat;
    let remaining = removeCount;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!isAssistantReply(chat[i])) continue;
        remaining--;
        if (remaining === 0) return chat.slice(0, i);
    }
    return null;
}

/**
 * Derives the current HUD values from the chat, plus optional change indicators.
 *
 * Deltas are only computed for trackers that have at least one field or bar with
 * `showDelta: true`. The scan depth (2-50, default 2) is the number of latest AI replies
 * compared: depth 2 compares the newest reply with the reply before it, depth 3 compares
 * with the reply two replies back, and so on.
 *
 * @param {any[]} chat
 * @param {object[]} trackers enabled trackers
 * @returns {{ values: Record<string, any>, warnings: Record<string, 'missing' | 'invalid'>, lastReplyStatus: 'no_reply' | 'none' | 'ok' | 'invalid', deltas: Record<string, any> }}
 */
export function computeState(chat, trackers) {
    const state = computeCoreState(chat, trackers);
    state.deltas = {};
    const list = Array.isArray(trackers) ? trackers : [];
    const deltaTrackers = list.filter(tracker =>
        tracker && typeof tracker.key === 'string' && hasDeltaEnabled(tracker));
    if (!Array.isArray(chat) || deltaTrackers.length === 0) return state;

    const baselineCache = new Map();
    for (const tracker of deltaTrackers) {
        const depth = deltaDepthOf(tracker);
        const beforeChat = chatBeforeNewestReplies(chat, depth - 1);
        if (!beforeChat) continue;
        let baseline = baselineCache.get(depth);
        if (!baseline) {
            baseline = computeCoreState(beforeChat, deltaTrackers);
            baselineCache.set(depth, baseline);
        }
        const current = state.values[tracker.key];
        if (current === undefined) continue;
        state.deltas[tracker.key] = buildTrackerDelta(tracker, current, baseline.values[tracker.key]);
    }
    return state;
}
