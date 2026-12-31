import test from 'node:test';
import assert from 'node:assert/strict';
import { clamp, clampPosition, isStoredPosition, EDGE_MARGIN } from '../src/position.js';

const viewport = { viewportWidth: 390, viewportHeight: 844, width: 52, height: 52 };

test('clamp keeps a value inside the range', () => {
    assert.equal(clamp(5, 0, 10), 5);
    assert.equal(clamp(-1, 0, 10), 0);
    assert.equal(clamp(11, 0, 10), 10);
});

test('clamp prefers the minimum when the range is inverted', () => {
    assert.equal(clamp(5, 10, 2), 10);
});

test('clampPosition keeps a position inside the viewport', () => {
    const result = clampPosition({ ...viewport, left: 100, top: 200 });
    assert.deepEqual(result, { left: 100, top: 200 });
});

test('clampPosition pulls a position back from each edge', () => {
    assert.deepEqual(clampPosition({ ...viewport, left: -40, top: -10 }), {
        left: EDGE_MARGIN,
        top: EDGE_MARGIN,
    });

    assert.deepEqual(clampPosition({ ...viewport, left: 500, top: 900 }), {
        left: viewport.viewportWidth - viewport.width - EDGE_MARGIN,
        top: viewport.viewportHeight - viewport.height - EDGE_MARGIN,
    });
});

test('clampPosition rounds fractional coordinates', () => {
    const result = clampPosition({ ...viewport, left: 100.4, top: 200.6 });
    assert.deepEqual(result, { left: 100, top: 201 });
});

test('clampPosition falls back to the margin when the viewport is smaller than the button', () => {
    const result = clampPosition({ ...viewport, viewportWidth: 40, viewportHeight: 40, left: 100, top: 100 });
    assert.deepEqual(result, { left: EDGE_MARGIN, top: EDGE_MARGIN });
});

test('isStoredPosition accepts only finite coordinates', () => {
    assert.equal(isStoredPosition({ x: 0, y: 0 }), true);
    assert.equal(isStoredPosition({ x: 12.5, y: 40 }), true);
    assert.equal(isStoredPosition({ x: null, y: null }), false);
    assert.equal(isStoredPosition({ x: Number.NaN, y: 5 }), false);
    assert.equal(isStoredPosition({ x: '5', y: 5 }), false);
    assert.equal(isStoredPosition(null), false);
    assert.equal(isStoredPosition(undefined), false);
});
