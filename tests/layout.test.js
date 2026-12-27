import test from 'node:test';
import assert from 'node:assert/strict';

import {
    GRID_COLUMNS,
    MAX_CARD_ROWS,
    canPlace,
    defaultSpan,
    findFreeSpot,
    layoutRowCount,
    rectsOverlap,
    resolveLayout,
    sanitizeRect,
} from '../src/layout.js';

test('sanitizeRect rejects junk and clamps to the grid', () => {
    assert.equal(sanitizeRect(null), null);
    assert.equal(sanitizeRect('nope'), null);
    assert.equal(sanitizeRect({ x: 1, y: 2, w: 3 }), null);
    assert.equal(sanitizeRect({ x: 'a', y: 0, w: 1, h: 1 }), null);

    assert.deepEqual(sanitizeRect({ x: 5, y: -3, w: 4, h: 99 }), { x: 2, y: 0, w: 4, h: MAX_CARD_ROWS });
    assert.deepEqual(sanitizeRect({ x: 0, y: 1.4, w: 0, h: 0 }), { x: 0, y: 1, w: 1, h: 1 });
    assert.deepEqual(sanitizeRect({ x: 9, y: 0, w: 99, h: 2 }), { x: 0, y: 0, w: GRID_COLUMNS, h: 2 });
});

test('rectsOverlap and canPlace detect collisions', () => {
    const a = { x: 0, y: 0, w: 3, h: 1 };
    assert.equal(rectsOverlap(a, { x: 2, y: 0, w: 3, h: 1 }), true);
    assert.equal(rectsOverlap(a, { x: 3, y: 0, w: 3, h: 1 }), false);
    assert.equal(rectsOverlap(a, { x: 0, y: 1, w: 3, h: 1 }), false);

    const placed = [a];
    assert.equal(canPlace(placed, { x: 3, y: 0, w: 3, h: 1 }), true);
    assert.equal(canPlace(placed, { x: 2, y: 0, w: 3, h: 1 }), false);
    assert.equal(canPlace(placed, { x: 4, y: 0, w: 3, h: 1 }), false);
    assert.equal(canPlace(placed, { x: -1, y: 0, w: 1, h: 1 }), false);
    assert.equal(canPlace(placed, { x: 0, y: -1, w: 1, h: 1 }), false);
});

test('findFreeSpot scans rows and fills gaps', () => {
    const placed = [
        { x: 0, y: 0, w: 6, h: 1 },
        { x: 0, y: 1, w: 3, h: 1 },
    ];
    assert.deepEqual(findFreeSpot(placed, 3, 1), { x: 3, y: 1, w: 3, h: 1 });
    assert.deepEqual(findFreeSpot(placed, 6, 1), { x: 0, y: 2, w: 6, h: 1 });
    assert.deepEqual(findFreeSpot(placed, 4, 2), { x: 0, y: 2, w: 4, h: 2 });
});

test('resolveLayout keeps valid stored rectangles and auto-places the rest', () => {
    const items = [
        { id: 'a', type: 'number', display: 'value' },
        { id: 'b', type: 'number', display: 'value' },
        { id: 'c', type: 'number', display: 'bar' },
        { id: 'd', type: 'prose' },
    ];
    const stored = {
        a: { x: 0, y: 0, w: 3, h: 1 },
        b: { x: 3, y: 0, w: 3, h: 1 },
        // overlaps b, so it must be moved
        c: { x: 2, y: 0, w: 3, h: 1 },
    };

    const placements = resolveLayout(items, stored);
    assert.deepEqual(placements.a, { x: 0, y: 0, w: 3, h: 1 });
    assert.deepEqual(placements.b, { x: 3, y: 0, w: 3, h: 1 });
    // c keeps its stored size (3x1) but gets the first free spot on row 1
    assert.deepEqual(placements.c, { x: 0, y: 1, w: 3, h: 1 });
    // d has no stored rect -> default span for prose (full width, 3 rows)
    assert.deepEqual(placements.d, { x: 0, y: 2, w: GRID_COLUMNS, h: 3 });

    const rects = Object.values(placements);
    for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
            assert.equal(rectsOverlap(rects[i], rects[j]), false);
        }
    }
});

test('resolveLayout without stored layout keeps one full-width card per row', () => {
    const items = [
        { id: 'a', type: 'number', display: 'value' },
        { id: 'b', type: 'number', display: 'bar' },
        { id: 'c', type: 'text' },
    ];
    const placements = resolveLayout(items, undefined);
    assert.deepEqual(placements.a, { x: 0, y: 0, w: 6, h: 1 });
    assert.deepEqual(placements.b, { x: 0, y: 1, w: 6, h: 2 });
    assert.deepEqual(placements.c, { x: 0, y: 3, w: 6, h: 1 });
    assert.equal(layoutRowCount(placements), 4);
});

test('defaultSpan varies by tracker kind', () => {
    assert.deepEqual(defaultSpan({ type: 'number', display: 'value' }), { w: 6, h: 1 });
    assert.deepEqual(defaultSpan({ type: 'number', display: 'bar' }), { w: 6, h: 2 });
    assert.deepEqual(defaultSpan({ type: 'text' }), { w: 6, h: 1 });
    assert.deepEqual(defaultSpan({ type: 'prose' }), { w: 6, h: 3 });
    assert.deepEqual(defaultSpan(undefined), { w: 6, h: 1 });
});
