import {
    EXTENSION_PATH,
    HUD_PROMPT_POSITION,
    HUD_PROMPT_ROLE,
    MODULE_NAME,
    PROMPT_KEY,
    TEMPLATE_ID,
} from './src/config.js';
import { allIconPaths, allTrackers, findProfileForCharacter, getSettings, normalizeSettings, saveSettings } from './src/store.js';
import { buildHudPrompt } from './src/prompt.js';
import { computeState, computeTickDue, createEmptyState } from './src/state.js';
import { stripHudBlocks } from './src/parser.js';
import { deleteIconFile } from './src/icons.js';
import { createHudUI } from './src/ui.js';

let started = false;
let ui = null;
let snapshot = createEmptyState([]);
let recomputeTimer = null;

function getContext() {
    return SillyTavern.getContext();
}

function getEnabledTrackers() {
    const settings = getSettings();
    return allTrackers(settings).filter(tracker => tracker.enabled !== false);
}

function recomputeNow() {
    const context = getContext();
    const trackers = getEnabledTrackers();
    snapshot = computeState(context.chat ?? [], trackers);
    ui?.setSnapshot(snapshot);
    return snapshot;
}

function scheduleRecompute() {
    if (recomputeTimer !== null) return;
    recomputeTimer = setTimeout(() => {
        recomputeTimer = null;
        try {
            recomputeNow();
        } catch (error) {
            console.error(`[${MODULE_NAME}] Failed to recompute HUD state`, error);
        }
    }, 60);
}

function resetSnapshot() {
    snapshot = createEmptyState(getEnabledTrackers());
    ui?.setSnapshot(snapshot);
}

/**
 * Character currently open in a single-character chat, or null for groups and empty chats.
 */
function getCurrentCharacter() {
    try {
        const context = getContext();
        const groupId = context.groupId;
        if (groupId !== undefined && groupId !== null && groupId !== '') return null;
        const characterId = context.characterId;
        if (characterId === undefined || characterId === null || characterId === '') return null;
        const characters = context.characters;
        if (!Array.isArray(characters)) return null;
        return characters[characterId] ?? null;
    } catch {
        return null;
    }
}

/**
 * Selects the profile linked to the character of the current chat, if any.
 * @param {{ notify?: boolean }} [options]
 */
function syncProfileToCharacter({ notify = true } = {}) {
    try {
        const settings = getSettings();
        const profile = findProfileForCharacter(settings, getCurrentCharacter());
        if (!profile || settings.activeProfileId === profile.id) return false;
        settings.activeProfileId = profile.id;
        saveSettings();
        ui?.refreshProfile?.();
        if (notify) {
            try {
                globalThis.toastr?.info?.(`HUD profile: ${profile.name}`);
            } catch {
                // Notifications are optional.
            }
        }
        return true;
    } catch (error) {
        console.error(`[${MODULE_NAME}] Failed to select the profile for this character`, error);
        return false;
    }
}

function refreshPrompt() {
    try {
        const context = getContext();
        const trackers = getEnabledTrackers();
        // Echo the latest recorded values into the prompt so the AI always starts from
        // them, even when it does not dig the JSON block out of its previous message.
        const chat = context.chat ?? [];
        const state = computeState(chat, trackers);
        const tickDue = computeTickDue(chat, trackers);
        const text = buildHudPrompt(trackers, state.values, tickDue);
        context.setExtensionPrompt(PROMPT_KEY, text, HUD_PROMPT_POSITION, 0, false, HUD_PROMPT_ROLE);
    } catch (error) {
        console.error(`[${MODULE_NAME}] Failed to update the HUD prompt`, error);
    }
}

function registerFormatterHook(context) {
    const formatter = context.messageFormatter;
    if (!formatter || typeof formatter.addHook !== 'function') {
        console.warn(`[${MODULE_NAME}] messageFormatter is unavailable; HUD JSON blocks will not be hidden.`);
        return;
    }
    formatter.addHook((mes, ctx) => {
        if (ctx?.isUser || ctx?.isReasoning) return mes;
        return stripHudBlocks(mes);
    }, {
        stage: formatter.stage?.BEFORE_REGEX ?? 'beforeRegex',
        order: formatter.order?.EARLY ?? 10,
    });
}

function registerEvents(context) {
    const events = context.eventTypes;
    if (!events || !context.eventSource) return;

    const on = (name, handler) => {
        const type = events[name];
        if (type) context.eventSource.on(type, handler);
    };

    on('CHAT_CHANGED', () => {
        // SillyTavern's clearChat() empties every extension prompt when a chat is opened
        // or created, so put the HUD prompt back before the next generation.
        syncProfileToCharacter();
        refreshPrompt();
        resetSnapshot();
        scheduleRecompute();
    });

    for (const name of ['CHAT_CREATED', 'CHAT_DELETED']) {
        on(name, () => {
            refreshPrompt();
            resetSnapshot();
            scheduleRecompute();
        });
    }

    // Re-assert the prompt right before each generation in case anything else cleared it.
    on('GENERATION_STARTED', () => refreshPrompt());

    for (const name of [
        'MESSAGE_DELETED',
        'MESSAGE_SWIPED',
        'MESSAGE_EDITED',
        'MESSAGE_RECEIVED',
        'CHARACTER_MESSAGE_RENDERED',
        'GENERATION_ENDED',
    ]) {
        on(name, () => scheduleRecompute());
    }
}

function registerSlashCommand(context) {
    try {
        const { SlashCommandParser, SlashCommand } = context;
        if (!SlashCommandParser || !SlashCommand) return;
        SlashCommandParser.addCommandObject(SlashCommand.fromProps({
            name: 'hud',
            callback: () => {
                ui?.toggleOverlay();
                return '';
            },
            helpString: 'Open or close the HUD Menu.',
        }));
    } catch (error) {
        console.warn(`[${MODULE_NAME}] Could not register the /hud command`, error);
    }
}

async function initUI(context) {
    const existingHost = document.getElementById('hud_menu_host');
    if (existingHost) existingHost.remove();

    const html = await context.renderExtensionTemplateAsync(EXTENSION_PATH, TEMPLATE_ID);
    if (!html) throw new Error('The HUD Menu template could not be rendered.');

    const host = document.createElement('div');
    host.id = 'hud_menu_host';
    host.innerHTML = html;
    document.body.appendChild(host);

    const root = host.querySelector('#hud_menu_root');
    if (!root) {
        host.remove();
        throw new Error('The HUD Menu template did not contain its root element.');
    }

    ui = createHudUI(root, {
        getSnapshot: () => snapshot,
        requestRecompute: () => recomputeNow(),
        onTrackersChanged: () => refreshPrompt(),
        getCharacters: () => {
            try {
                const characters = getContext().characters;
                return Array.isArray(characters) ? characters : [];
            } catch {
                return [];
            }
        },
        getThumbnailUrl: (avatar) => {
            try {
                return getContext().getThumbnailUrl?.('avatar', avatar) ?? '';
            } catch {
                return '';
            }
        },
    });
    ui.init();
    recomputeNow();
    registerSlashCommand(context);
}

/**
 * Lifecycle hook: runs while SillyTavern loads the page.
 */
export function onActivate() {
    if (started) return;
    started = true;

    try {
        const context = getContext();
        getSettings();
        syncProfileToCharacter({ notify: false });
        refreshPrompt();
        registerFormatterHook(context);
        registerEvents(context);
        initUI(context).catch(error => console.error(`[${MODULE_NAME}] Failed to initialize UI`, error));
    } catch (error) {
        started = false;
        console.error(`[${MODULE_NAME}] Activation failed`, error);
    }
}

/**
 * Lifecycle hook: runs before the extension is disabled.
 * The message formatter hook has no removal API in 1.20.x, but disabling reloads the page.
 */
export function onDisable() {
    if (recomputeTimer !== null) {
        clearTimeout(recomputeTimer);
        recomputeTimer = null;
    }
    try {
        const context = getContext();
        context.setExtensionPrompt(PROMPT_KEY, '', HUD_PROMPT_POSITION, 0);
    } catch (error) {
        console.warn(`[${MODULE_NAME}] Could not clear the HUD prompt`, error);
    }
    ui?.destroy();
    ui = null;
    document.getElementById('hud_menu_host')?.remove();
    started = false;
}

/**
 * Lifecycle hook: runs when the user cleans the extension's data.
 */
export async function onClean() {
    try {
        const context = getContext();
        const stored = context.extensionSettings?.[MODULE_NAME];
        const iconPaths = stored ? allIconPaths(normalizeSettings(stored)) : [];
        await Promise.allSettled(iconPaths.map(path => deleteIconFile(path)));
        if (context.extensionSettings) delete context.extensionSettings[MODULE_NAME];
        context.saveSettingsDebounced?.();
        context.setExtensionPrompt(PROMPT_KEY, '', HUD_PROMPT_POSITION, 0);
    } catch (error) {
        console.error(`[${MODULE_NAME}] Clean failed`, error);
    }
    onDisable();
}
