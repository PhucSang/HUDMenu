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
 * The image is scaled to "cover" a square viewport, then zoomed (>= 1) and panned.
 * Offsets are expressed in viewport pixels relative to the centered position and are
 * clamped so no empty gap can appear inside the viewport.
 *
 * @param {object} input
 * @param {number} input.imageWidth
 * @param {number} input.imageHeight
 * @param {number} input.viewportSize
 * @param {number} [input.zoom]
 * @param {number} [input.offsetX]
 * @param {number} [input.offsetY]
 */
export function resolveIconCrop({ imageWidth, imageHeight, viewportSize, zoom = 1, offsetX = 0, offsetY = 0 }) {
    const width = Math.max(1, Number(imageWidth) || 1);
    const height = Math.max(1, Number(imageHeight) || 1);
    const viewport = Math.max(1, Number(viewportSize) || 1);
    const minSide = Math.max(1, Math.min(width, height));
    const baseScale = viewport / minSide;
    const safeZoom = Math.min(ICON_CROP_MAX_ZOOM, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
    const scale = baseScale * safeZoom;
    const displayWidth = width * scale;
    const displayHeight = height * scale;
    const maxOffsetX = Math.max(0, (displayWidth - viewport) / 2);
    const maxOffsetY = Math.max(0, (displayHeight - viewport) / 2);
    const safeOffsetX = Math.min(maxOffsetX, Math.max(-maxOffsetX, Number.isFinite(offsetX) ? offsetX : 0));
    const safeOffsetY = Math.min(maxOffsetY, Math.max(-maxOffsetY, Number.isFinite(offsetY) ? offsetY : 0));
    const sourceSize = Math.min(width, height, viewport / scale);
    const maxSourceX = Math.max(0, width - sourceSize);
    const maxSourceY = Math.max(0, height - sourceSize);
    const sourceX = Math.min(maxSourceX, Math.max(0, (displayWidth / 2 - viewport / 2 - safeOffsetX) / scale));
    const sourceY = Math.min(maxSourceY, Math.max(0, (displayHeight / 2 - viewport / 2 - safeOffsetY) / scale));

    return {
        zoom: safeZoom,
        scale,
        displayWidth,
        displayHeight,
        offsetX: safeOffsetX,
        offsetY: safeOffsetY,
        sourceX,
        sourceY,
        sourceSize,
    };
}

/**
 * Draws a square crop of an already loaded image onto a MAX_ICON_SIZE canvas and returns
 * the PNG base64 plus a data URL for previewing.
 * @param {CanvasImageSource} img
 * @param {{ sourceX: number, sourceY: number, sourceSize: number }} crop
 * @param {number} [size]
 * @returns {{ base64: string, dataUrl: string }}
 */
export function renderCroppedIcon(img, crop, size = MAX_ICON_SIZE) {
    const output = Math.max(1, Math.round(size) || MAX_ICON_SIZE);
    const canvas = document.createElement('canvas');
    canvas.width = output;
    canvas.height = output;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');
    ctx.clearRect(0, 0, output, output);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, crop.sourceX, crop.sourceY, crop.sourceSize, crop.sourceSize, 0, 0, output, output);

    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    if (!base64) throw new Error('Could not convert the image.');
    return { base64, dataUrl };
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
 * Reads an image file, downscales it to fit within MAX_BACKGROUND_SIZE and returns it as
 * PNG base64 data plus a data URL for previewing. Backgrounds are not cropped; CSS covers
 * the card/tab area with the image.
 * @param {File} file
 * @returns {Promise<{ base64: string, dataUrl: string }>}
 */
export async function prepareBackgroundFile(file) {
    const source = await openIconImage(file);
    try {
        const width = source.width;
        const height = source.height;
        const scale = Math.min(1, MAX_BACKGROUND_SIZE / Math.max(width, height));
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas is not available.');
        ctx.clearRect(0, 0, targetWidth, targetHeight);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source.img, 0, 0, targetWidth, targetHeight);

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
    const name = `${ICON_FILE_PREFIX}${trackerId}_${Date.now().toString(36)}.png`;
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
