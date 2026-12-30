import { MAX_TICK_EVERY, MIN_TICK_EVERY } from './config.js';

/**
 * Reads the Tick update period (in AI replies) of a tracker or Group item.
 * Returns null when Tick update is off, the value is invalid, or the scope is an
 * Image (Image blocks are never sent to the AI).
 * @param {any} scope
 * @returns {number | null}
 */
export function tickEveryOf(scope) {
    if (!scope || scope.type === 'image') return null;
    const raw = scope.tickEvery;
    if (raw === null || raw === undefined || raw === '') return null;
    const num = Number(raw);
    if (!Number.isFinite(num)) return null;
    const every = Math.round(num);
    if (every < MIN_TICK_EVERY || every > MAX_TICK_EVERY) return null;
    return every;
}

/**
 * True when the tracker, or any tracked (non-Image) Group item, has Tick update on.
 * @param {any} tracker
 */
export function hasTickUpdate(tracker) {
    if (!tracker || tracker.type === 'image') return false;
    if (tickEveryOf(tracker) !== null) return true;
    if (tracker.type !== 'group') return false;
    const children = Array.isArray(tracker.children) ? tracker.children : [];
    return children.some(child => child && child.type !== 'image' && tickEveryOf(child) !== null);
}
