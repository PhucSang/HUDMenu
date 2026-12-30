import test from 'node:test';
import assert from 'node:assert/strict';

import { ICON_CROP_MAX_ZOOM, backgroundCropOutputSize, resolveIconCrop } from '../src/icons.js';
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

test('resolveIconCrop covers a rectangular viewport matching a card box', () => {
    const crop = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportWidth: 300, viewportHeight: 100 });
    assert.equal(crop.scale, 0.75);
    assert.equal(crop.displayWidth, 300);
    assert.equal(crop.displayHeight, 150);
    assert.equal(crop.sourceWidth, 400);
    assert.ok(Math.abs(crop.sourceHeight - 133.3333333) < 0.001);
    assert.equal(crop.sourceX, 0);
    assert.ok(Math.abs(crop.sourceY - 33.3333333) < 0.001);
    assert.equal(crop.offsetY, 0);
});

test('resolveIconCrop clamps panning and zoom on rectangular viewports', () => {
    const noPanX = resolveIconCrop({ imageWidth: 400, imageHeight: 200, viewportWidth: 300, viewportHeight: 100, offsetX: 999 });
    assert.equal(noPanX.offsetX, 0);
    assert.equal(noPanX.sourceX, 0);

    const panned = resolveIconCrop({ imageWidth: 800, imageHeight: 200, viewportWidth: 300, viewportHeight: 100, offsetX: 999 });
    assert.equal(panned.scale, 0.5);
    assert.equal(panned.displayWidth, 400);
    assert.equal(panned.displayHeight, 100);
    assert.equal(panned.sourceWidth, 600);
    assert.equal(panned.sourceHeight, 200);
    assert.equal(panned.offsetX, 50);
    assert.equal(panned.sourceX, 0);

    const right = resolveIconCrop({ imageWidth: 800, imageHeight: 200, viewportWidth: 300, viewportHeight: 100, offsetX: -999 });
    assert.equal(right.offsetX, -50);
    assert.equal(right.sourceX, 200);

    const zoomed = resolveIconCrop({ imageWidth: 800, imageHeight: 200, viewportWidth: 300, viewportHeight: 100, zoom: 2 });
    assert.equal(zoomed.scale, 1);
    assert.equal(zoomed.sourceWidth, 300);
    assert.equal(zoomed.sourceHeight, 100);
    assert.equal(zoomed.sourceX, 250);
    assert.equal(zoomed.sourceY, 50);
});

test('backgroundCropOutputSize keeps the box aspect and caps the longest side', () => {
    assert.deepEqual(backgroundCropOutputSize(360, 202), { width: 720, height: 404 });
    assert.deepEqual(backgroundCropOutputSize(346, 44), { width: 692, height: 88 });
    assert.deepEqual(backgroundCropOutputSize(600, 400), { width: 1200, height: 800 });
    assert.deepEqual(backgroundCropOutputSize(2000, 100), { width: 2048, height: 102 });
    assert.deepEqual(backgroundCropOutputSize(5, 10), { width: 10, height: 20 });
});

test('backgroundCropOutputSize scales with the screen pixel ratio to avoid blur', () => {
    assert.deepEqual(backgroundCropOutputSize(366, 200, undefined, 1), { width: 732, height: 400 });
    assert.deepEqual(backgroundCropOutputSize(366, 200, undefined, 1.5), { width: 732, height: 400 });
    assert.deepEqual(backgroundCropOutputSize(366, 200, undefined, 2), { width: 732, height: 400 });
    assert.deepEqual(backgroundCropOutputSize(366, 200, undefined, 3), { width: 1098, height: 600 });
    assert.deepEqual(backgroundCropOutputSize(366, 200, undefined, 4), { width: 1464, height: 800 });
    assert.deepEqual(backgroundCropOutputSize(366, 200, undefined, 8), { width: 1464, height: 800 });
    // The longest side cap still wins for very large boxes.
    assert.deepEqual(backgroundCropOutputSize(1200, 400, undefined, 3), { width: 2048, height: 683 });
});
