/** Geometry helpers for keeping the floating button on screen. */

export const EDGE_MARGIN = 8;

/**
 * Clamps a number to the [min, max] range. If max is below min, min wins.
 * @param {number} value Value to clamp
 * @param {number} min Lower bound
 * @param {number} max Upper bound
 * @returns {number} Clamped value
 */
export function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * Clamps the top-left corner of a floating button so it stays inside the viewport.
 * @param {{ left: number, top: number, width: number, height: number, viewportWidth: number, viewportHeight: number, margin?: number }} rect Position and sizes
 * @returns {{ left: number, top: number }} Rounded, clamped position
 */
export function clampPosition({ left, top, width, height, viewportWidth, viewportHeight, margin = EDGE_MARGIN }) {
    const maxLeft = Math.max(margin, viewportWidth - width - margin);
    const maxTop = Math.max(margin, viewportHeight - height - margin);

    return {
        left: Math.round(clamp(left, margin, maxLeft)),
        top: Math.round(clamp(top, margin, maxTop)),
    };
}

/**
 * Checks that a stored position has usable finite coordinates.
 * @param {unknown} position Value read from settings
 * @returns {boolean} Whether both coordinates are finite numbers
 */
export function isStoredPosition(position) {
    return Boolean(position)
        && typeof position === 'object'
        && Number.isFinite(position.x)
        && Number.isFinite(position.y);
}
