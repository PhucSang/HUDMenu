import { EXTENSION_NAME, MODULE_NAME, TEMPLATE_ID } from './src/config.js';
import { getSettings, saveSettings } from './src/settings.js';
import { createHudUI } from './src/ui.js';

let ui = null;
let mounting = false;
let generation = 0;

function getContext() {
    return SillyTavern.getContext();
}

function removeHost() {
    document.getElementById('hud_menu_host')?.remove();
}

async function mountUI(context, myGeneration) {
    const html = await context.renderExtensionTemplateAsync(EXTENSION_NAME, TEMPLATE_ID);
    if (!html) {
        throw new Error('The HUD Menu template could not be rendered.');
    }
    if (myGeneration !== generation) return;

    removeHost();

    const host = document.createElement('div');
    host.id = 'hud_menu_host';
    host.innerHTML = html;

    document.body.append(host);

    try {
        const root = host.querySelector('#hud_menu_root');
        if (!root) {
            throw new Error('The HUD Menu template has no root element.');
        }

        ui = createHudUI(root, {
            getStoredPosition: () => getSettings().fab,
            onPositionChange: (position) => {
                getSettings().fab = position;
                saveSettings();
            },
        });
        ui.init();
    } catch (error) {
        ui?.destroy();
        ui = null;
        host.remove();
        throw error;
    }
}

/** Lifecycle hook: runs while SillyTavern loads the page. */
export function onActivate() {
    if (ui || mounting) return;

    mounting = true;
    const myGeneration = ++generation;

    try {
        getSettings();
        mountUI(getContext(), myGeneration)
            .catch(error => console.error(`[${MODULE_NAME}] Failed to initialize UI`, error))
            .finally(() => {
                mounting = false;
            });
    } catch (error) {
        mounting = false;
        console.error(`[${MODULE_NAME}] Activation failed`, error);
    }
}

/** Lifecycle hook: runs before the extension is disabled. */
export function onDisable() {
    generation++;
    mounting = false;
    ui?.destroy();
    ui = null;
    removeHost();
}

/** Lifecycle hook: runs when the user cleans the extension's data. */
export async function onClean() {
    try {
        const context = getContext();
        if (context.extensionSettings) {
            delete context.extensionSettings[MODULE_NAME];
            context.saveSettingsDebounced();
        }
    } catch (error) {
        console.error(`[${MODULE_NAME}] Clean failed`, error);
    }
    onDisable();
}
