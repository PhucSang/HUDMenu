/** Shared constants for the HUD Menu extension. */

export const MODULE_NAME = 'hud_menu';

/** Template file passed to renderExtensionTemplateAsync(), without the .html extension. */
export const TEMPLATE_ID = 'templates/hud';

/** Default settings. Kept small: settings.json is saved as a whole on every change. */
export const DEFAULT_SETTINGS = Object.freeze({
    fab: Object.freeze({ x: null, y: null }),
});

function resolveExtensionName() {
    const match = new URL(import.meta.url).pathname.match(/^\/scripts\/extensions\/(third-party\/[^/]+|[^/]+)\//);
    return match ? decodeURIComponent(match[1]) : 'third-party/HUDMenu';
}

/** Extension id used by renderExtensionTemplateAsync(), for example third-party/HUDMenu. */
export const EXTENSION_NAME = resolveExtensionName();
