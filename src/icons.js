import { ICON_FILE_PREFIX, MAX_ICON_SIZE, MODULE_NAME } from './config.js';

function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Could not read the image.'));
        };
        img.src = url;
    });
}

/**
 * Reads an image file, resizes it to fit within MAX_ICON_SIZE and returns it as PNG
 * base64 data plus a data URL for previewing.
 * @param {File} file
 * @returns {Promise<{ base64: string, dataUrl: string }>}
 */
export async function prepareIconFile(file) {
    if (!file || !String(file.type).startsWith('image/')) {
        throw new Error('Please choose an image file.');
    }
    if (file.size > 10 * 1024 * 1024) {
        throw new Error('Image is too large (max 10 MB).');
    }

    const img = await loadImageFromFile(file);
    const width = img.naturalWidth || img.width || 1;
    const height = img.naturalHeight || img.height || 1;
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
