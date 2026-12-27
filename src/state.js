import { extractLastHudData } from './parser.js';
import { cleanSubjectName, subjectNameKey } from './subjects.js';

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
 * Converts a raw JSON value into the tracker's data type.
 * @param {object} tracker
 * @param {any} raw
 * @returns {{ ok: boolean, value: any }}
 */
export function coerceTrackerValue(tracker, raw) {
    if (raw === null || raw === undefined) return { ok: false, value: null };

    switch (tracker.type) {
        case 'number': {
            const num = toFiniteNumber(raw);
            return num === null ? { ok: false, value: null } : { ok: true, value: num };
        }
        case 'text':
        case 'prose': {
            if (typeof raw === 'string') return { ok: true, value: raw };
            if (typeof raw === 'number' || typeof raw === 'boolean') {
                return { ok: true, value: String(raw) };
            }
            return { ok: false, value: null };
        }
        default:
            return { ok: false, value: null };
    }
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

/* ---------- Subject trackers ---------- */

/** Bar keys of a subject tracker: the main bar first, then the extra bars. */
function barKeysOf(tracker) {
    const cfg = tracker?.subject ?? {};
    const keys = [];
    if (cfg.main && typeof cfg.main.key === 'string' && cfg.main.key) keys.push(cfg.main.key);
    for (const meter of Array.isArray(cfg.meters) ? cfg.meters : []) {
        if (meter && typeof meter.key === 'string' && meter.key && !keys.includes(meter.key)) {
            keys.push(meter.key);
        }
    }
    return keys;
}

function emptyBarValues(keys) {
    const values = {};
    for (const key of keys) values[key] = null;
    return values;
}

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
 * Resolves every subject of a subject tracker from the chat.
 *
 * - Fixed source: every configured subject is always listed, in configured order.
 *   Its values come from the newest reply that contains it; bars missing there fall
 *   back to older replies.
 * - Dynamic source: subjects are discovered from replies. A subject stays visible while
 *   it appeared within the newest `keepReplies` assistant replies, then drops out.
 *
 * @param {any[]} chat
 * @param {object} tracker
 */
export function resolveSubjectValues(chat, tracker) {
    const cfg = tracker?.subject ?? {};
    const bars = barKeysOf(tracker);
    const fixed = cfg.source === 'fixed' && Array.isArray(cfg.names) && cfg.names.length > 0;
    const keepReplies = Math.max(1, Math.round(Number(cfg.keepReplies)) || 3);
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
        if (!fixed && age >= keepReplies) break;

        const text = typeof message.mes === 'string' ? message.mes : '';
        const { status, data } = extractLastHudData(text);
        if (status !== 'ok') continue;
        const raw = data[tracker.key];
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

    const list = [...records.values()];
    if (!fixed) list.sort((a, b) => a.age - b.age);
    return {
        subjects: list.map(record => ({ key: record.key, name: record.name, values: record.values })),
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
        values[tracker.key] = tracker.type === 'subject' ? emptySubjectState(tracker) : null;
    }
    return { values, warnings: {}, lastReplyStatus: 'no_reply' };
}

/**
 * Derives the current HUD values from the chat messages.
 *
 * The newest assistant reply wins. Keys that are missing or invalid in that reply keep
 * the value found in an earlier reply (and get a warning); keys that never appear stay null.
 * Subject trackers are resolved per subject (see resolveSubjectValues).
 *
 * @param {any[]} chat
 * @param {object[]} trackers enabled trackers
 * @returns {{ values: Record<string, any>, warnings: Record<string, 'missing' | 'invalid'>, lastReplyStatus: 'no_reply' | 'none' | 'ok' | 'invalid' }}
 */
export function computeState(chat, trackers) {
    const state = { values: {}, warnings: {}, lastReplyStatus: 'no_reply' };
    const list = Array.isArray(trackers) ? trackers : [];

    const byKey = new Map();
    const subjectByKey = new Map();
    for (const tracker of list) {
        if (!tracker || typeof tracker.key !== 'string') continue;
        if (tracker.type === 'subject') {
            if (!subjectByKey.has(tracker.key)) subjectByKey.set(tracker.key, tracker);
            if (!Object.hasOwn(state.values, tracker.key)) {
                state.values[tracker.key] = emptySubjectState(tracker);
            }
            continue;
        }
        if (!byKey.has(tracker.key)) byKey.set(tracker.key, tracker);
        state.values[tracker.key] = null;
    }

    if (!Array.isArray(chat)) return state;

    let newestReply = null;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (isAssistantReply(chat[i])) {
            newestReply = chat[i];
            break;
        }
    }

    if (newestReply) {
        const newestText = typeof newestReply.mes === 'string' ? newestReply.mes : '';
        const newestParsed = extractLastHudData(newestText);
        state.lastReplyStatus = newestParsed.status;

        for (const [key, tracker] of subjectByKey) {
            state.values[key] = resolveSubjectValues(chat, tracker);
            if (newestParsed.status === 'ok') {
                if (!Object.hasOwn(newestParsed.data, key)) state.warnings[key] = 'missing';
                else if (!isPlainObject(newestParsed.data[key])) state.warnings[key] = 'invalid';
            } else if (newestParsed.status === 'invalid') {
                state.warnings[key] = 'invalid';
            } else {
                state.warnings[key] = 'missing';
            }
        }
    }

    if (byKey.size === 0 || !newestReply) return state;

    const resolved = new Set();
    let lastReplySeen = false;

    for (let i = chat.length - 1; i >= 0 && resolved.size < byKey.size; i--) {
        const message = chat[i];
        if (!isAssistantReply(message)) continue;

        const text = typeof message.mes === 'string' ? message.mes : '';
        const { status, data } = extractLastHudData(text);
        const isLastReply = !lastReplySeen;

        if (isLastReply) {
            lastReplySeen = true;

            if (status === 'ok') {
                for (const [key, tracker] of byKey) {
                    if (resolved.has(key)) continue;
                    if (!Object.hasOwn(data, key)) {
                        state.warnings[key] = 'missing';
                        continue;
                    }
                    const result = coerceTrackerValue(tracker, data[key]);
                    if (result.ok) {
                        state.values[key] = result.value;
                        resolved.add(key);
                    } else {
                        state.warnings[key] = 'invalid';
                    }
                }
            } else if (status === 'invalid') {
                for (const key of byKey.keys()) {
                    if (!resolved.has(key)) state.warnings[key] = 'invalid';
                }
            } else {
                for (const key of byKey.keys()) {
                    if (!resolved.has(key)) state.warnings[key] = 'missing';
                }
            }
            continue;
        }

        if (status !== 'ok') continue;

        for (const [key, tracker] of byKey) {
            if (resolved.has(key)) continue;
            if (!Object.hasOwn(data, key)) continue;
            const result = coerceTrackerValue(tracker, data[key]);
            if (result.ok) {
                state.values[key] = result.value;
                resolved.add(key);
            }
        }
    }

    return state;
}
