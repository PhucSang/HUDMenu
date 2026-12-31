import { DEFAULT_SETTINGS, MODULE_NAME } from './config.js';

/**
 * Normalizes the stored button position, keeping only finite coordinates.
 * @param {unknown} fab Position read from settings
 * @returns {{ x: number | null, y: number | null }}
 */
export function normalizeFab(fab) {
    const source = fab && typeof fab === 'object' ? fab : {};
    return {
        x: Number.isFinite(source.x) ? source.x : null,
        y: Number.isFinite(source.y) ? source.y : null,
    };
}

/**
 * Returns this extension's settings, filling in missing defaults while keeping
 * any other saved data untouched.
 * @param {Record<string, any>} extensionSettings SillyTavern extension settings object
 * @returns {{ fab: { x: number | null, y: number | null } }}
 */
export function loadSettings(extensionSettings) {
    let settings = extensionSettings[MODULE_NAME];
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        settings = structuredClone(DEFAULT_SETTINGS);
        extensionSettings[MODULE_NAME] = settings;
    }

    settings.fab = normalizeFab(settings.fab);
    return settings;
}

/**
 * Returns this extension's settings from the current SillyTavern context.
 * @returns {{ fab: { x: number | null, y: number | null } }}
 */
export function getSettings() {
    return loadSettings(SillyTavern.getContext().extensionSettings);
}

/** Saves extension settings through SillyTavern's debounced save. */
export function saveSettings() {
    SillyTavern.getContext().saveSettingsDebounced();
}
