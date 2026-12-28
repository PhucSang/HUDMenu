/**
 * Grid layout helpers for the HUD main page.
 *
 * Every tab stores an optional `layout` map: trackerId -> { x, y, w, h } in grid cells.
 * x/y are 0-based cell coordinates, w/h are spans. Trackers without a usable entry are
 * auto-placed by `resolveLayout()`, so older settings keep working without a layout.
 */

export const GRID_COLUMNS = 6;
export const MAX_CARD_ROWS = 12;

/** Height of one grid row in pixels. Keep in sync with --hud-grid-row in style.css. */
export const GRID_ROW_HEIGHT = 96;

/**
 * Default span of a card. `barCount` is the number of bars of a bar tracker.
 */
export function defaultSpan(tracker) {
  if (tracker?.kind === 'bar-empty' || tracker?.type === 'bar-empty') return { w: GRID_COLUMNS, h: 1 };
  if (tracker?.type === 'bar') {
    const bars = Math.max(1, Number(tracker.barCount) || 1);
    const height = 2 + Math.ceil(Math.max(0, bars - 3) / 2);
    // Single-value bars span the full row; subject cards start half width.
    const width = tracker.kind === 'bar-subject' || tracker.kind === 'subject' ? 3 : GRID_COLUMNS;
    return { w: width, h: height };
  }
  // Text cards start full width with room for a few lines; text groups grow with their field count.
  if (tracker?.type === 'text') {
    const fields = Math.max(1, Number(tracker.fieldCount) || 1);
    const height = fields <= 1 ? 2 : Math.max(2, Math.ceil((fields + 1) / 2));
    return { w: GRID_COLUMNS, h: height };
  }
  return { w: GRID_COLUMNS, h: 1 };
}

function toInt(value) {
    const num = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(num) ? Math.round(num) : null;
}

function clampInt(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

/**
 * Validates and clamps one stored rectangle. Returns null when it is unusable.
 * @param {any} raw
 * @param {number} [cols]
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function sanitizeRect(raw, cols = GRID_COLUMNS) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const x = toInt(raw.x);
    const y = toInt(raw.y);
    const w = toInt(raw.w);
    const h = toInt(raw.h);
    if (x === null || y === null || w === null || h === null) return null;
    const width = clampInt(w, 1, cols);
    return {
        x: clampInt(x, 0, cols - width),
        y: Math.max(0, y),
        w: width,
        h: clampInt(h, 1, MAX_CARD_ROWS),
    };
}

/**
 * @param {{ x: number, y: number, w: number, h: number }} a
 * @param {{ x: number, y: number, w: number, h: number }} b
 */
export function rectsOverlap(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * @param {Iterable<{ x: number, y: number, w: number, h: number }>} placed
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {number} [cols]
 */
export function canPlace(placed, rect, cols = GRID_COLUMNS) {
    if (rect.x < 0 || rect.y < 0) return false;
    if (rect.w < 1 || rect.h < 1) return false;
    if (rect.x + rect.w > cols) return false;
    for (const other of placed) {
        if (rectsOverlap(rect, other)) return false;
    }
    return true;
}

/**
 * Finds the first free spot scanning rows top to bottom, columns left to right.
 * @param {{ x: number, y: number, w: number, h: number }[]} placed
 * @param {number} w
 * @param {number} h
 * @param {number} [cols]
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function findFreeSpot(placed, w, h, cols = GRID_COLUMNS) {
    const width = clampInt(w, 1, cols);
    const height = clampInt(h, 1, MAX_CARD_ROWS);
    let y = 0;
    for (;;) {
        for (let x = 0; x <= cols - width; x++) {
            const rect = { x, y, w: width, h: height };
            if (!placed.some(other => rectsOverlap(rect, other))) return rect;
        }
        y += 1;
    }
}

/**
 * Resolves final placements for every item of a tab.
 * Stored rectangles keep their spot when they fit; everything else is auto-placed.
 * @param {{ id: string, type?: string, display?: string }[]} items
 * @param {Record<string, any>} [storedLayout]
 * @param {number} [cols]
 * @returns {Record<string, { x: number, y: number, w: number, h: number }>}
 */
export function resolveLayout(items, storedLayout, cols = GRID_COLUMNS) {
    /** @type {Record<string, { x: number, y: number, w: number, h: number }>} */
    const placements = {};
    /** @type {{ x: number, y: number, w: number, h: number }[]} */
    const taken = [];
    const pending = [];

    for (const item of items ?? []) {
        const stored = sanitizeRect(storedLayout?.[item.id], cols);
        if (stored && canPlace(taken, stored, cols)) {
            placements[item.id] = stored;
            taken.push(stored);
        } else {
            pending.push({ item, preferred: stored });
        }
    }

    for (const { item, preferred } of pending) {
        const fallback = defaultSpan(item);
        const spot = findFreeSpot(taken, preferred?.w ?? fallback.w, preferred?.h ?? fallback.h, cols);
        placements[item.id] = spot;
        taken.push(spot);
    }

    return placements;
}

/**
 * Returns the number of rows used by a placement map.
 * @param {Record<string, { y: number, h: number }>} placements
 */
export function layoutRowCount(placements) {
    let rows = 0;
    for (const rect of Object.values(placements ?? {})) {
        rows = Math.max(rows, rect.y + rect.h);
    }
    return rows;
}
