import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CARD_GAP,
    MAX_CARD_HEIGHT,
    MAX_CARD_WIDTH,
    MIN_CARD_HEIGHT,
    MIN_CARD_WIDTH,
    REFERENCE_LAYOUT_WIDTH,
    canPlace,
    defaultSize,
    findFreeSpot,
    layoutBottom,
    legacyGridRectToPx,
    rectsOverlap,
    resolveLayout,
    sanitizeLayoutWidth,
    sanitizeRect,
} from '../src/layout.js';

test('sanitizeRect validates pixel rectangles and clamps them to sane bounds', () => {
    assert.equal(sanitizeRect(null), null);
    assert.equal(sanitizeRect('nope'), null);
    assert.equal(sanitizeRect({ x: 1, y: 2, w: 3 }), null);
    assert.equal(sanitizeRect({ x: 'a', y: 0, w: 100, h: 100 }), null);

    assert.deepEqual(sanitizeRect({ x: -5, y: -2, w: 10, h: 5 }), {
        x: 0,
        y: 0,
        w: MIN_CARD_WIDTH,
        h: MIN_CARD_HEIGHT,
    });
    assert.deepEqual(sanitizeRect({ x: 10.6, y: 3.4, w: 150.5, h: 80.4 }), { x: 11, y: 3, w: 151, h: 80 });
    assert.deepEqual(sanitizeRect({ x: 0, y: 0, w: 99999, h: 99999 }), {
        x: 0,
        y: 0,
        w: MAX_CARD_WIDTH,
        h: MAX_CARD_HEIGHT,
    });
});

test('sanitizeLayoutWidth repairs stored reference widths', () => {
    assert.equal(sanitizeLayoutWidth(null), REFERENCE_LAYOUT_WIDTH);
    assert.equal(sanitizeLayoutWidth('nope'), REFERENCE_LAYOUT_WIDTH);
    assert.equal(sanitizeLayoutWidth(40), REFERENCE_LAYOUT_WIDTH);
    assert.equal(sanitizeLayoutWidth('414'), 414);
    assert.equal(sanitizeLayoutWidth(414.4), 414);
});

test('legacyGridRectToPx converts old 6-column grid rectangles to pixels', () => {
    assert.equal(legacyGridRectToPx(null), null);
    assert.equal(legacyGridRectToPx({ x: 0, y: 0, w: 'bad', h: 1 }), null);

    assert.deepEqual(legacyGridRectToPx({ x: 0, y: 0, w: 3, h: 1 }), { x: 0, y: 0, w: 175, h: 96 });
    assert.deepEqual(legacyGridRectToPx({ x: 3, y: 1, w: 3, h: 2 }), { x: 185, y: 106, w: 175, h: 202 });
    assert.deepEqual(legacyGridRectToPx({ x: 0, y: 0, w: 6, h: 2 }), { x: 0, y: 0, w: 360, h: 202 });

    // Out-of-range grid values are clamped like before.
    const clamped = legacyGridRectToPx({ x: 9, y: -2, w: 9, h: 99 });
    assert.equal(clamped.x, 0);
    assert.equal(clamped.y, 0);
    assert.equal(clamped.w, 360);
    assert.equal(clamped.h, 12 * 96 + 11 * CARD_GAP);
});

test('rectsOverlap and canPlace detect collisions in pixels', () => {
    const a = { x: 0, y: 0, w: 200, h: 100 };
    assert.equal(rectsOverlap(a, { x: 150, y: 50, w: 200, h: 100 }), true);
    assert.equal(rectsOverlap(a, { x: 200, y: 0, w: 200, h: 100 }), false);
    assert.equal(rectsOverlap(a, { x: 0, y: 100, w: 200, h: 100 }), false);

    const placed = [a];
    assert.equal(canPlace(placed, { x: 200, y: 0, w: 200, h: 100 }, 400), true);
    assert.equal(canPlace(placed, { x: 200, y: 0, w: 200, h: 100 }, 360), false);
    assert.equal(canPlace(placed, { x: 150, y: 0, w: 200, h: 100 }, 400), false);
    assert.equal(canPlace(placed, { x: 0, y: 0, w: MIN_CARD_WIDTH - 1, h: 100 }, 400), false);
    assert.equal(canPlace(placed, { x: 0, y: 0, w: 100, h: MIN_CARD_HEIGHT - 1 }, 400), false);
    assert.equal(canPlace(placed, { x: -1, y: 0, w: 100, h: 100 }, 400), false);
    assert.equal(canPlace(placed, { x: 0, y: -1, w: 100, h: 100 }, 400), false);
});

test('findFreeSpot keeps a gap and fills rows and columns', () => {
    const placed = [{ x: 0, y: 0, w: 360, h: 100 }];
    assert.deepEqual(findFreeSpot(placed, 175, 100, 360), { x: 0, y: 110, w: 175, h: 100 });

    const half = [{ x: 0, y: 0, w: 175, h: 100 }];
    assert.deepEqual(findFreeSpot(half, 175, 100, 360), { x: 185, y: 0, w: 175, h: 100 });

    const full = [
        { x: 0, y: 0, w: 360, h: 100 },
        { x: 0, y: 110, w: 175, h: 100 },
    ];
    assert.deepEqual(findFreeSpot(full, 175, 100, 360), { x: 185, y: 110, w: 175, h: 100 });
});

test('resolveLayout stacks default cards top to bottom when nothing is stored', () => {
    const items = [
        { id: 'a', type: 'text' },
        { id: 'b', type: 'bar', kind: 'bar-single', barCount: 1 },
        { id: 'c', type: 'bar', kind: 'bar-subject', barCount: 4 },
    ];
    const placements = resolveLayout(items, undefined, { width: 360 });
    assert.deepEqual(placements.a, { x: 0, y: 0, w: 360, h: 202 });
    assert.deepEqual(placements.b, { x: 0, y: 212, w: 360, h: 202 });
    assert.deepEqual(placements.c, { x: 0, y: 424, w: 175, h: 308 });
    assert.equal(layoutBottom(placements), 732);
});

test('resolveLayout keeps valid stored rectangles and auto-places the rest', () => {
    const items = [
        { id: 'a', type: 'text' },
        { id: 'b', type: 'text' },
        { id: 'c', type: 'bar', kind: 'bar-single', barCount: 1 },
        { id: 'd', type: 'bar', kind: 'bar-subject', barCount: 4 },
    ];
    const stored = {
        a: { x: 0, y: 0, w: 200, h: 100 },
        b: { x: 200, y: 0, w: 200, h: 100 },
        // overlaps b, so it must be moved but keeps its stored size
        c: { x: 100, y: 0, w: 200, h: 100 },
    };

    const placements = resolveLayout(items, stored, { width: 400, storedWidth: 400 });
    assert.deepEqual(placements.a, { x: 0, y: 0, w: 200, h: 100 });
    assert.deepEqual(placements.b, { x: 200, y: 0, w: 200, h: 100 });
    assert.deepEqual(placements.c, { x: 0, y: 110, w: 200, h: 100 });
    // d has no stored rect -> default size for a 4-bar subject card (half width, 308 tall)
    assert.deepEqual(placements.d, { x: 0, y: 220, w: 195, h: 308 });

    const rects = Object.values(placements);
    for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
            assert.equal(rectsOverlap(rects[i], rects[j]), false);
        }
    }
});

test('resolveLayout scales stored layouts horizontally to the current width', () => {
    const items = [{ id: 'a', type: 'text' }];
    const stored = { a: { x: 180, y: 50, w: 180, h: 120 } };

    const wide = resolveLayout(items, stored, { width: 720, storedWidth: 360 });
    assert.deepEqual(wide.a, { x: 360, y: 50, w: 360, h: 120 });

    const narrow = resolveLayout(items, stored, { width: 300, storedWidth: 360 });
    // 300/360 = 0.8333 -> w=150, x=150, still inside 300
    assert.deepEqual(narrow.a, { x: 150, y: 50, w: 150, h: 120 });
});

test('defaultSize varies by tracker kind and container width', () => {
    assert.deepEqual(defaultSize(undefined), { w: 360, h: 96 });
    assert.deepEqual(defaultSize({ type: 'text' }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'text', fieldCount: 3 }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'text', fieldCount: 4 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-single', barCount: 1 }), { w: 360, h: 202 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-single', barCount: 4 }), { w: 360, h: 308 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 3 }), { w: 175, h: 202 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 4 }), { w: 175, h: 308 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 6 }), { w: 175, h: 414 });
    assert.deepEqual(defaultSize({ type: 'bar-empty', kind: 'bar-empty' }), { w: 360, h: 96 });

    assert.deepEqual(defaultSize({ type: 'text' }, 420), { w: 420, h: 202 });
    assert.deepEqual(defaultSize({ type: 'bar', kind: 'bar-subject', barCount: 3 }, 420), { w: 205, h: 202 });
});
