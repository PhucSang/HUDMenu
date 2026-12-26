import { extractLastHudData } from './parser.js';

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
            if (typeof raw === 'number') {
                return Number.isFinite(raw) ? { ok: true, value: raw } : { ok: false, value: null };
            }
            if (typeof raw === 'string' && raw.trim() !== '') {
                const num = Number(raw.trim());
                if (Number.isFinite(num)) return { ok: true, value: num };
            }
            return { ok: false, value: null };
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

/**
 * Builds an empty snapshot (no active chat, no trackers, or nothing read yet).
 * @param {object[]} trackers
 */
export function createEmptyState(trackers = []) {
    const values = {};
    for (const tracker of trackers) values[tracker.key] = null;
    return { values, warnings: {}, lastReplyStatus: 'no_reply' };
}

/**
 * Derives the current HUD values from the chat messages.
 *
 * The newest assistant reply wins. Keys that are missing or invalid in that reply keep
 * the value found in an earlier reply (and get a warning); keys that never appear stay null.
 *
 * @param {any[]} chat
 * @param {object[]} trackers enabled trackers
 * @returns {{ values: Record<string, any>, warnings: Record<string, 'missing' | 'invalid'>, lastReplyStatus: 'no_reply' | 'none' | 'ok' | 'invalid' }}
 */
export function computeState(chat, trackers) {
    const state = { values: {}, warnings: {}, lastReplyStatus: 'no_reply' };
    const list = Array.isArray(trackers) ? trackers : [];

    const byKey = new Map();
    for (const tracker of list) {
        if (!tracker || typeof tracker.key !== 'string') continue;
        if (!byKey.has(tracker.key)) byKey.set(tracker.key, tracker);
        state.values[tracker.key] = null;
    }

    if (!Array.isArray(chat) || byKey.size === 0) return state;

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
            state.lastReplyStatus = status;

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
