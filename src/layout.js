/**
 * Freeform pixel layout helpers for the HUD main page.
 *
 * Every tab stores an optional `layout` map: cardId -> { x, y, w, h } in CSS pixels,
 * plus `layoutWidth`: the inner width of the cards container when those pixels were saved.
 * On render, horizontal coordinates are scaled from `layoutWidth` to the current width,
 * so layouts survive phone rotation and different screen sizes. Trackers without a usable
 * entry are auto-placed by `resolveLayout()`.
 *
 * Older settings stored rectangles in a 6-column grid; those are migrated to pixels by
 * `legacyGridRectToPx()` inside the store.
 */

export const REFERENCE_LAYOUT_WIDTH = 360;
export const CARD_GAP = 10;
export const MIN_CARD_WIDTH = 96;
export const MIN_CARD_HEIGHT = 48;
export const MAX_CARD_WIDTH = 4000;
export const MAX_CARD_HEIGHT = 4000;

/** Legacy grid constants, kept for migrating older layouts. */
export const LEGACY_GRID_COLUMNS = 6;
export const LEGACY_GRID_ROWS = 12;
export const LEGACY_GRID_ROW_HEIGHT = 96;

function clampNumber(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function toNumber(value) {
    const num = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(num) ? num : null;
}

function toInt(value) {
    const num = toNumber(value);
    return num === null ? null : Math.round(num);
}

function rowsToPx(rows) {
    return rows * LEGACY_GRID_ROW_HEIGHT + (rows - 1) * CARD_GAP;
}

/**
 * Default size of a card in pixels at the given container width.
 * @param {{ type?: string, kind?: string, barCount?: number, fieldCount?: number } | undefined} tracker
 * @param {number} [width]
 * @returns {{ w: number, h: number }}
 */
export function defaultSize(tracker, width = REFERENCE_LAYOUT_WIDTH) {
    const full = Math.max(MIN_CARD_WIDTH, Math.round(width));
    if (tracker?.kind === 'bar-empty' || tracker?.type === 'bar-empty') {
        return { w: full, h: rowsToPx(1) };
    }
    if (tracker?.type === 'group') {
        const items = Math.max(1, Number(tracker.childCount) || 1);
        const rows = Math.max(2, Math.min(6, Math.ceil(items / 2) + 1));
        return { w: full, h: rowsToPx(rows) };
    }
    if (tracker?.type === 'list') {
        // Summary lists start full width with room for a few collapsed entries.
        const fields = Math.max(1, Number(tracker.fieldCount) || 2);
        const rows = Math.max(3, Math.min(6, Math.ceil(fields / 2) + 2));
        return { w: full, h: rowsToPx(rows) };
    }
    if (tracker?.type === 'value') return { w: full, h: rowsToPx(2) };
    if (tracker?.type === 'image') {
        // Image blocks start full width with a banner-like height; resize them in Customize layout.
        return { w: full, h: rowsToPx(2) };
    }
    if (tracker?.type === 'bar') {
        const bars = Math.max(1, Number(tracker.barCount) || 1);
        const rows = 2 + Math.ceil(Math.max(0, bars - 3) / 2);
        // Single-value bars span the full row; subject cards start half width.
        const isSubject = tracker.kind === 'bar-subject' || tracker.kind === 'subject';
        const half = Math.max(MIN_CARD_WIDTH, Math.floor((full - CARD_GAP) / 2));
        return { w: isSubject ? half : full, h: rowsToPx(rows) };
    }
    // Text cards start full width; text groups grow with their field count.
    if (tracker?.type === 'text') {
        const fields = Math.max(1, Number(tracker.fieldCount) || 1);
        const rows = fields <= 1 ? 2 : Math.max(2, Math.ceil((fields + 1) / 2));
        return { w: full, h: rowsToPx(rows) };
    }
    return { w: full, h: rowsToPx(1) };
}

/**
 * Validates one stored pixel rectangle. Returns null when it is unusable.
 * @param {any} raw
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function sanitizeRect(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const x = toNumber(raw.x);
    const y = toNumber(raw.y);
    const w = toNumber(raw.w);
    const h = toNumber(raw.h);
    if (x === null || y === null || w === null || h === null) return null;
    return {
        x: Math.round(clampNumber(x, 0, MAX_CARD_WIDTH)),
        y: Math.round(clampNumber(y, 0, MAX_CARD_HEIGHT)),
        w: Math.round(clampNumber(w, MIN_CARD_WIDTH, MAX_CARD_WIDTH)),
        h: Math.round(clampNumber(h, MIN_CARD_HEIGHT, MAX_CARD_HEIGHT)),
    };
}

/**
 * Validates the saved reference width of a layout.
 * @param {any} raw
 * @returns {number}
 */
export function sanitizeLayoutWidth(raw) {
    const num = toNumber(raw);
    if (num === null || num < MIN_CARD_WIDTH) return REFERENCE_LAYOUT_WIDTH;
    return Math.round(clampNumber(num, MIN_CARD_WIDTH, MAX_CARD_WIDTH));
}

/**
 * Converts one rectangle saved by the old 6-column grid layout into pixels at
 * REFERENCE_LAYOUT_WIDTH. Returns null when the old rectangle is unusable.
 * @param {any} raw
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function legacyGridRectToPx(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const x = toInt(raw.x);
    const y = toInt(raw.y);
    const w = toInt(raw.w);
    const h = toInt(raw.h);
    if (x === null || y === null || w === null || h === null) return null;
    const width = clampNumber(w, 1, LEGACY_GRID_COLUMNS);
    const left = clampNumber(x, 0, LEGACY_GRID_COLUMNS - width);
    const top = Math.max(0, y);
    const height = clampNumber(h, 1, LEGACY_GRID_ROWS);
    const colWidth = (REFERENCE_LAYOUT_WIDTH - CARD_GAP * (LEGACY_GRID_COLUMNS - 1)) / LEGACY_GRID_COLUMNS;
    return sanitizeRect({
        x: left * (colWidth + CARD_GAP),
        y: top * (LEGACY_GRID_ROW_HEIGHT + CARD_GAP),
        w: width * colWidth + (width - 1) * CARD_GAP,
        h: rowsToPx(height),
    });
}

/**
 * @param {{ x: number, y: number, w: number, h: number }} a
 * @param {{ x: number, y: number, w: number, h: number }} b
 */
export function rectsOverlap(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function rectsOverlapWithGap(a, b, gap) {
    return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap
        && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

/**
 * @param {Iterable<{ x: number, y: number, w: number, h: number }>} placed
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {number} [width]
 */
export function canPlace(placed, rect, width = REFERENCE_LAYOUT_WIDTH) {
    if (!rect) return false;
    if (rect.x < 0 || rect.y < 0) return false;
    if (rect.w < MIN_CARD_WIDTH - 0.01 || rect.h < MIN_CARD_HEIGHT - 0.01) return false;
    if (width > 0 && rect.x + rect.w > width + 0.5) return false;
    for (const other of placed) {
        if (rectsOverlap(rect, other)) return false;
    }
    return true;
}

function uniqueSorted(values) {
    return [...new Set(values.map(value => Math.round(value)))].sort((a, b) => a - b);
}

/**
 * Finds the topmost, then leftmost free spot for a card, keeping CARD_GAP between cards.
 * @param {{ x: number, y: number, w: number, h: number }[]} placed
 * @param {number} w
 * @param {number} h
 * @param {number} [width]
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function findFreeSpot(placed, w, h, width = REFERENCE_LAYOUT_WIDTH) {
    const areaWidth = Math.max(MIN_CARD_WIDTH, Math.round(width));
    const rectW = clampNumber(Math.round(w), MIN_CARD_WIDTH, areaWidth);
    const rectH = clampNumber(Math.round(h), MIN_CARD_HEIGHT, MAX_CARD_HEIGHT);

    const xs = uniqueSorted([
        0,
        ...placed.map(rect => rect.x + rect.w + CARD_GAP),
    ]).filter(x => x + rectW <= areaWidth + 0.5);
    const ys = uniqueSorted([
        0,
        ...placed.map(rect => rect.y + rect.h + CARD_GAP),
    ]);

    for (const y of ys) {
        for (const x of xs) {
            const rect = { x, y, w: rectW, h: rectH };
            if (!placed.some(other => rectsOverlapWithGap(other, rect, CARD_GAP - 0.5))) return rect;
        }
    }

    const bottom = placed.reduce((max, rect) => Math.max(max, rect.y + rect.h), 0);
    return { x: 0, y: Math.max(0, bottom + CARD_GAP), w: rectW, h: rectH };
}

/**
 * Resolves final placements for every item of a tab in pixels at `width`.
 * Stored rectangles keep their spot (scaled horizontally from `storedWidth`) when they fit;
 * everything else is auto-placed.
 * @param {{ id: string, type?: string, kind?: string, barCount?: number, fieldCount?: number }[]} items
 * @param {Record<string, any>} [storedLayout]
 * @param {{ width?: number, storedWidth?: number }} [options]
 * @returns {Record<string, { x: number, y: number, w: number, h: number }>}
 */
export function resolveLayout(items, storedLayout, options = {}) {
    const width = Math.max(MIN_CARD_WIDTH, Math.round(toNumber(options.width) ?? REFERENCE_LAYOUT_WIDTH));
    const storedWidth = Math.max(MIN_CARD_WIDTH, Math.round(toNumber(options.storedWidth) ?? width));
    const scaleX = width / storedWidth;

    /** @type {Record<string, { x: number, y: number, w: number, h: number }>} */
    const placements = {};
    /** @type {{ x: number, y: number, w: number, h: number }[]} */
    const taken = [];
    const pending = [];

    for (const item of items ?? []) {
        const stored = sanitizeRect(storedLayout?.[item.id]);
        if (stored) {
            const w = clampNumber(Math.round(stored.w * scaleX), MIN_CARD_WIDTH, width);
            const scaled = {
                x: Math.round(clampNumber(stored.x * scaleX, 0, Math.max(0, width - w))),
                y: stored.y,
                w,
                h: stored.h,
            };
            if (canPlace(taken, scaled, width)) {
                placements[item.id] = scaled;
                taken.push(scaled);
                continue;
            }
            pending.push({ item, preferred: scaled });
        } else {
            pending.push({ item, preferred: null });
        }
    }

    for (const { item, preferred } of pending) {
        const fallback = defaultSize(item, width);
        const w = clampNumber(preferred?.w ?? fallback.w, MIN_CARD_WIDTH, width);
        const h = clampNumber(preferred?.h ?? fallback.h, MIN_CARD_HEIGHT, MAX_CARD_HEIGHT);
        const spot = findFreeSpot(taken, w, h, width);
        placements[item.id] = spot;
        taken.push(spot);
    }

    return placements;
}

/**
 * Returns the bottom edge in pixels of a placement map.
 * @param {Record<string, { y: number, h: number }>} placements
 */
export function layoutBottom(placements) {
    let bottom = 0;
    for (const rect of Object.values(placements ?? {})) {
        bottom = Math.max(bottom, rect.y + rect.h);
    }
    return bottom;
}
