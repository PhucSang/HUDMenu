import test from 'node:test';
import assert from 'node:assert/strict';

import { ICON_CROP_MAX_ZOOM, resolveIconCrop } from '../src/icons.js';
import { normalizeSettings } from '../src/store.js';

function tracker(overrides = {}) {
    return {
        id: 'tr_1',
        key: 'mood',
        label: 'Mood',
        prompt: 'Track mood.',
        type: 'text',
        ...overrides,
    };
}

test('normalizeSettings defaults tracker hScroll off and iconShape to default', () => {
    const settings = normalizeSettings({
        tabs: [{ id: 'tab_1', name: 'Status', items: [tracker()] }],
    });
    const item = settings.tabs[0].items[0];
    assert.equal(item.hScroll, false);
    assert.equal(item.iconShape, 'default');
});

test('normalizeSettings keeps opt-in horizontal scroll and circle icon shape', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            items: [tracker({ hScroll: true, iconShape: 'circle' })],
        }],
    });
    const item = settings.tabs[0].items[0];
    assert.equal(item.hScroll, true);
    assert.equal(item.iconShape, 'circle');
});

test('normalizeSettings repairs invalid hScroll and iconShape values', () => {
    const settings = normalizeSettings({
        tabs: [{
            id: 'tab_1',
            name: 'Status',
            items: [tracker({ hScroll: 'yes', iconShape: 'square' })],
        }],
    });
    const item = settings.tabs[0].items[0];
    assert.equal(item.hScroll, false);
    assert.equal(item.iconShape, 'default');
});

test('resolveIconCrop covers a square viewport with a landscape image', () => {
    const crop = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportSize: 200 });
    assert.equal(crop.scale, 1);
    assert.equal(crop.displayWidth, 400);
    assert.equal(crop.displayHeight, 200);
    assert.equal(crop.sourceSize, 200);
    assert.equal(crop.sourceX, 100);
    assert.equal(crop.sourceY, 0);
    assert.equal(crop.offsetX, 0);
    assert.equal(crop.offsetY, 0);
});

test('resolveIconCrop panning is clamped to the image edges', () => {
    const left = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportSize: 200, offsetX: 999 });
    assert.equal(left.offsetX, 100);
    assert.equal(left.sourceX, 0);

    const right = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportSize: 200, offsetX: -999 });
    assert.equal(right.offsetX, -100);
    assert.equal(right.sourceX, 200);

    const vertical = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportSize: 200, offsetY: 50 });
    assert.equal(vertical.offsetY, 0);
    assert.equal(vertical.sourceY, 0);
});

test('resolveIconCrop handles portrait images and zoom', () => {
    const defaultCrop = resolveIconCrop({ imageWidth: 200, imageHeight: 400, viewportSize: 200 });
    assert.equal(defaultCrop.sourceX, 0);
    assert.equal(defaultCrop.sourceY, 100);

    const zoomed = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportSize: 200, zoom: 2 });
    assert.equal(zoomed.scale, 2);
    assert.equal(zoomed.displayWidth, 800);
    assert.equal(zoomed.displayHeight, 400);
    assert.equal(zoomed.sourceSize, 100);
    assert.equal(zoomed.sourceX, 150);
    assert.equal(zoomed.sourceY, 50);
});

test('resolveIconCrop clamps zoom and leaves no gap on square images', () => {
    const tooSmall = resolveIconCrop({ imageWidth: 300, imageHeight: 300, viewportSize: 200, zoom: 0.2 });
    assert.equal(tooSmall.zoom, 1);
    assert.equal(tooSmall.displayWidth, 200);
    assert.equal(tooSmall.displayHeight, 200);
    assert.equal(tooSmall.sourceSize, 300);

    const tooBig = resolveIconCrop({ imageWidth: 300, imageHeight: 300, viewportSize: 200, zoom: 99 });
    assert.equal(tooBig.zoom, ICON_CROP_MAX_ZOOM);
    assert.equal(tooBig.sourceSize, 100);
    assert.equal(tooBig.offsetX, 0);
});
