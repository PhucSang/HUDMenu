import { ICON_FILE_PREFIX, MAX_BACKGROUND_SIZE, MAX_ICON_SIZE, MODULE_NAME } from './config.js';

/** Upper bound for the crop zoom slider/pinch relative to the "cover the box" scale. */
export const ICON_CROP_MAX_ZOOM = 3;

function validateIconFile(file) {
    if (!file || !String(file.type).startsWith('image/')) {
        throw new Error('Please choose an image file.');
    }
    if (file.size > 10 * 1024 * 1024) {
        throw new Error('Image is too large (max 10 MB).');
    }
}

/**
 * Validates and loads an image file, keeping its object URL alive until revoke() is called.
 * Used by the crop dialog, which needs the decoded image for as long as the dialog is open.
 * @param {File} file
 * @returns {Promise<{ img: HTMLImageElement, url: string, width: number, height: number, revoke: () => void }>}
 */
export async function openIconImage(file) {
    validateIconFile(file);
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            resolve({
                img,
                url,
                width: img.naturalWidth || img.width || 1,
                height: img.naturalHeight || img.height || 1,
                revoke: () => URL.revokeObjectURL(url),
            });
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Could not read the image.'));
        };
        img.src = url;
    });
}

/**
 * Pure crop math shared by the crop dialog and its tests.
 *
 * The image is scaled to "cover" the crop viewport (a square when only `viewportSize`
 * is given, or any rectangle when `viewportWidth`/`viewportHeight` are given), then
 * zoomed (>= 1) and panned. Offsets are expressed in viewport pixels relative to the
 * centered position and are clamped so no empty gap can appear inside the viewport.
 *
 * @param {object} input
 * @param {number} input.imageWidth
 * @param {number} input.imageHeight
 * @param {number} [input.viewportSize]
 * @param {number} [input.viewportWidth]
 * @param {number} [input.viewportHeight]
 * @param {number} [input.zoom]
 * @param {number} [input.offsetX]
 * @param {number} [input.offsetY]
 */
export function resolveIconCrop({
    imageWidth,
    imageHeight,
    viewportSize,
    viewportWidth,
    viewportHeight,
    zoom = 1,
    offsetX = 0,
    offsetY = 0,
}) {
    const width = Math.max(1, Number(imageWidth) || 1);
    const height = Math.max(1, Number(imageHeight) || 1);
    const hasRect = Number.isFinite(Number(viewportWidth)) && Number.isFinite(Number(viewportHeight));
    const viewWidth = Math.max(1, hasRect ? Number(viewportWidth) : Number(viewportSize) || 1);
    const viewHeight = Math.max(1, hasRect ? Number(viewportHeight) : Number(viewportSize) || 1);
    const baseScale = Math.max(viewWidth / width, viewHeight / height);
    const safeZoom = Math.min(ICON_CROP_MAX_ZOOM, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
    const scale = baseScale * safeZoom;
    const displayWidth = width * scale;
    const displayHeight = height * scale;
    const maxOffsetX = Math.max(0, (displayWidth - viewWidth) / 2);
    const maxOffsetY = Math.max(0, (displayHeight - viewHeight) / 2);
    const safeOffsetX = Math.min(maxOffsetX, Math.max(-maxOffsetX, Number.isFinite(offsetX) ? offsetX : 0));
    const safeOffsetY = Math.min(maxOffsetY, Math.max(-maxOffsetY, Number.isFinite(offsetY) ? offsetY : 0));
    const sourceWidth = viewWidth / scale;
    const sourceHeight = viewHeight / scale;
    const maxSourceX = Math.max(0, width - sourceWidth);
    const maxSourceY = Math.max(0, height - sourceHeight);
    const sourceX = Math.min(maxSourceX, Math.max(0, (displayWidth / 2 - viewWidth / 2 - safeOffsetX) / scale));
    const sourceY = Math.min(maxSourceY, Math.max(0, (displayHeight / 2 - viewHeight / 2 - safeOffsetY) / scale));

    return {
        zoom: safeZoom,
        scale,
        displayWidth,
        displayHeight,
        offsetX: safeOffsetX,
        offsetY: safeOffsetY,
        sourceX,
        sourceY,
        sourceWidth,
        sourceHeight,
        sourceSize: Math.min(sourceWidth, sourceHeight),
    };
}

/**
 * Draws a rectangular crop of an already loaded image onto a canvas of the requested size
 * and returns the PNG base64 plus a data URL for previewing.
 * @param {CanvasImageSource} img
 * @param {{ sourceX: number, sourceY: number, sourceWidth?: number, sourceHeight?: number, sourceSize?: number }} crop
 * @param {number} width
 * @param {number} height
 * @returns {{ base64: string, dataUrl: string }}
 */
export function renderCroppedImage(img, crop, width, height) {
    const outputWidth = Math.max(1, Math.round(Number(width) || 1));
    const outputHeight = Math.max(1, Math.round(Number(height) || 1));
    const sourceWidth = Math.max(1, Number(crop.sourceWidth ?? crop.sourceSize) || 1);
    const sourceHeight = Math.max(1, Number(crop.sourceHeight ?? crop.sourceSize) || 1);
    const canvas = document.createElement('canvas');
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');
    ctx.clearRect(0, 0, outputWidth, outputHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, crop.sourceX, crop.sourceY, sourceWidth, sourceHeight, 0, 0, outputWidth, outputHeight);

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    if (!base64) throw new Error('Could not convert the image.');
    return { base64, dataUrl };
}

/**
 * Draws a square crop of an already loaded image onto a MAX_ICON_SIZE canvas and returns
 * the PNG base64 plus a data URL for previewing.
 * @param {CanvasImageSource} img
 * @param {{ sourceX: number, sourceY: number, sourceWidth?: number, sourceHeight?: number, sourceSize?: number }} crop
 * @param {number} [size]
 * @returns {{ base64: string, dataUrl: string }}
 */
export function renderCroppedIcon(img, crop, size = MAX_ICON_SIZE) {
    const output = Math.max(1, Math.round(size) || MAX_ICON_SIZE);
    return renderCroppedImage(img, crop, output, output);
}

/**
 * Output pixel size for a background cropped to a box of the given CSS size.
 * Keeps the exact aspect ratio of the box, renders at the screen pixel ratio
 * (clamped to 2x-4x) so the image stays sharp on high-DPI phones, and caps
 * the longest side at `maxSize` (default MAX_BACKGROUND_SIZE).
 * @param {number} boxWidth
 * @param {number} boxHeight
 * @param {number} [maxSize]
 * @param {number} [pixelRatio]
 * @returns {{ width: number, height: number }}
 */
export function backgroundCropOutputSize(boxWidth, boxHeight, maxSize = MAX_BACKGROUND_SIZE, pixelRatio = 1) {
    const width = Math.max(1, Number(boxWidth) || 1);
    const height = Math.max(1, Number(boxHeight) || 1);
    const limit = Math.max(1, Number(maxSize) || MAX_BACKGROUND_SIZE);
    const ratio = Number(pixelRatio);
    const desired = Math.min(4, Math.max(2, Number.isFinite(ratio) && ratio > 0 ? ratio : 1));
    const scale = Math.min(desired, limit / Math.max(width, height));
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
}

/**
 * Reads an image file, resizes it to fit within MAX_ICON_SIZE and returns it as PNG
 * base64 data plus a data URL for previewing.
 * @param {File} file
 * @returns {Promise<{ base64: string, dataUrl: string }>}
 */
export async function prepareIconFile(file) {
    const source = await openIconImage(file);
    try {
        const img = source.img;
        const width = source.width;
        const height = source.height;
        const scale = Math.min(1, MAX_ICON_SIZE / Math.max(width, height));
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is not available.');
        ctx.clearRect(0, 0, targetWidth, targetHeight);
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const dataUrl = canvas.toDataURL('image/png');
        const base64 = dataUrl.split(',')[1] ?? '';
        if (!base64) throw new Error('Could not convert the image.');
        return { base64, dataUrl };
    } finally {
        source.revoke();
    }
}

/**
 * Uploads a base64 PNG as a user file. Returns the client path to load it from.
 * @param {string} base64
 * @param {string} trackerId
 * @returns {Promise<string>}
 */
export async function uploadIconFile(base64, trackerId) {
    const context = SillyTavern.getContext();
    // A random suffix keeps rapid uploads (e.g. importing a profile with many images) from colliding.
    const suffix = Math.random().toString(36).slice(2, 6);
    const name = `${ICON_FILE_PREFIX}${trackerId}_${Date.now().toString(36)}_${suffix}.png`;
    const response = await fetch('/api/files/upload', {
        method: 'POST',
        headers: context.getRequestHeaders(),
        body: JSON.stringify({ name, data: base64 }),
    });
    if (!response.ok) {
        throw new Error(`Icon upload failed (${response.status})`);
    }
    const result = await response.json();
    if (!result || typeof result.path !== 'string') {
        throw new Error('Icon upload returned no path.');
    }
    return result.path;
}

/**
 * Reads an uploaded icon / background file back as raw base64 (no data: prefix).
 * Used when exporting a profile so the JSON file carries its images.
 * @param {string} path
 * @returns {Promise<string>}
 */
export async function readIconFile(path) {
    if (!path) return '';
    let headers = {};
    try {
        headers = SillyTavern.getContext().getRequestHeaders?.() ?? {};
    } catch {
        headers = {};
    }
    const response = await fetch(path, { headers });
    if (!response.ok) {
        throw new Error(`Could not read ${path} (${response.status})`);
    }
    const blob = await response.blob();
    return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            resolve(result.replace(/^data:[^,]*,/, ''));
        };
        reader.onerror = () => reject(new Error(`Could not read ${path}`));
        reader.readAsDataURL(blob);
    });
}

/**
 * Deletes an uploaded icon file. Failures are only logged.
 * @param {string} path
 */
export async function deleteIconFile(path) {
    if (!path) return;
    try {
        const context = SillyTavern.getContext();
        const response = await fetch('/api/files/delete', {
            method: 'POST',
            headers: context.getRequestHeaders(),
            body: JSON.stringify({ path }),
        });
        if (!response.ok) {
            console.warn(`[${MODULE_NAME}] Could not delete icon file ${path} (${response.status})`);
        }
    } catch (error) {
        console.warn(`[${MODULE_NAME}] Could not delete icon file ${path}`, error);
    }
}
