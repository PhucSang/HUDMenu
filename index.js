import {
    EXTENSION_PATH,
    HUD_PROMPT_POSITION,
    HUD_PROMPT_ROLE,
    MODULE_NAME,
    PROMPT_KEY,
    TEMPLATE_ID,
} from './src/config.js';
import { allIconPaths, allTrackers, findProfileForCharacter, getActiveEndpoint, getSettings, normalizeSettings, saveSettings } from './src/store.js';
import { buildHudPrompt, buildRoleplayStatusPrompt, buildTrackerAgentSystemPrompt } from './src/prompt.js';
import { computeState, createEmptyState } from './src/state.js';
import { stripHudBlocks } from './src/parser.js';
import {
    buildAgentChatPrompt,
    collectRecentChatMessages,
    extractAgentTrackerData,
    isAssistantStoryMessage,
    requestTrackerCompletion,
    withTrackerBlock,
} from './src/agent.js';
import { deleteIconFile } from './src/icons.js';
import { createHudUI } from './src/ui.js';

let started = false;
let ui = null;
let snapshot = createEmptyState([]);
let recomputeTimer = null;

/** MESSAGE_RECEIVED types that are not roleplay generations. */
const AGENT_SKIP_TYPES = new Set(['first_message', 'command', 'impersonate', 'quiet']);

/** Pending tracker agent work (Custom API method). */
let agentQueue = [];
let agentActive = null;
let agentRunning = false;
let agentAbort = null;

function getContext() {
    return SillyTavern.getContext();
}

function getEnabledTrackers() {
    const settings = getSettings();
    return allTrackers(settings).filter(tracker => tracker.enabled !== false);
}

function isCustomApiMode() {
    try {
        return getSettings().tracking.method === 'custom-api';
    } catch {
        return false;
    }
}

function currentChatId() {
    try {
        return getContext().getCurrentChatId?.() ?? null;
    } catch {
        return null;
    }
}

function notifyAgentError(message) {
    try {
        globalThis.toastr?.error?.(`HUD tracker agent: ${message}`);
    } catch {
        // Notifications are optional.
    }
}

function substituteText(text) {
    try {
        const context = getContext();
        if (typeof context.substituteParams === 'function') {
            const substituted = context.substituteParams(text);
            if (typeof substituted === 'string') return substituted;
        }
        return String(text ?? '')
            .replace(/\{\{user\}\}/gi, context.name1 ?? 'User')
            .replace(/\{\{char\}\}/gi, context.name2 ?? 'Character');
    } catch {
        return String(text ?? '');
    }
}

function isAgentTargetValid(target) {
    try {
        const context = getContext();
        const chat = context.chat;
        if (!Array.isArray(chat) || chat !== target.chat) return false;
        if (target.chatId !== currentChatId()) return false;
        if (!chat.includes(target.message)) return false;
        if ((target.message.mes ?? '') !== target.baseText) return false;
        return true;
    } catch {
        return false;
    }
}

function isAgentPendingFor(message) {
    if (!message) return false;
    const text = message.mes ?? '';
    if (agentActive && agentActive.message === message && agentActive.baseText === text) return true;
    return agentQueue.some(target => target.message === message && target.baseText === text);
}

function cancelAgentWork({ recompute = true } = {}) {
    agentQueue = [];
    if (agentAbort) {
        try {
            agentAbort.abort();
        } catch {
            // The controller may already be aborted.
        }
        agentAbort = null;
    }
    agentActive = null;
    if (recompute) scheduleRecompute();
}

function pruneAgentWork() {
    if (agentQueue.length === 0 && !agentActive) return;
    agentQueue = agentQueue.filter(target => isAgentTargetValid(target));
    if (agentActive && !isAgentTargetValid(agentActive)) {
        if (agentAbort) {
            try {
                agentAbort.abort();
            } catch {
                // The controller may already be aborted.
            }
            agentAbort = null;
        }
        agentActive = null;
    }
    scheduleRecompute();
}

function recomputeNow() {
    const context = getContext();
    const trackers = getEnabledTrackers();
    snapshot = computeState(context.chat ?? [], trackers);
    // While the tracker agent is still calculating the newest reply, its missing block is
    // expected; do not flag every card as "not updated" in the meantime.
    if (isCustomApiMode()) {
        const chat = Array.isArray(context.chat) ? context.chat : [];
        for (let i = chat.length - 1; i >= 0; i--) {
            if (!isAssistantStoryMessage(chat[i])) continue;
            if (isAgentPendingFor(chat[i])) snapshot.warnings = {};
            break;
        }
    }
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
        const settings = getSettings();
        if (settings.tracking.method === 'custom-api') {
            // The tracker agent writes the block; the roleplay AI only gets a short note
            // explaining the status block it sees in its previous replies.
            const note = buildRoleplayStatusPrompt(trackers);
            context.setExtensionPrompt(PROMPT_KEY, note, HUD_PROMPT_POSITION, 0, false, HUD_PROMPT_ROLE);
            return;
        }
        // Echo the latest recorded values into the prompt so the AI always starts from
        // them, even when it does not dig the JSON block out of its previous message.
        const state = computeState(context.chat ?? [], trackers);
        const text = buildHudPrompt(trackers, state.values);
        context.setExtensionPrompt(PROMPT_KEY, text, HUD_PROMPT_POSITION, 0, false, HUD_PROMPT_ROLE);
    } catch (error) {
        console.error(`[${MODULE_NAME}] Failed to update the HUD prompt`, error);
    }
}

/**
 * Queues a tracker agent run for a freshly generated assistant reply (Custom API method).
 * @param {number} messageId
 * @param {string} type MESSAGE_RECEIVED generation type
 */
function enqueueAgentForMessage(messageId, type) {
    try {
        if (!isCustomApiMode()) return;
        if (AGENT_SKIP_TYPES.has(String(type ?? ''))) return;
        const context = getContext();
        const chat = context.chat;
        if (!Array.isArray(chat)) return;
        const numericId = typeof messageId === 'number'
            ? messageId
            : (typeof messageId === 'string' && messageId.trim() !== '' ? Number(messageId) : NaN);
        const index = Number.isInteger(numericId) ? numericId : chat.length - 1;
        const message = chat[index];
        if (!isAssistantStoryMessage(message)) return;
        const baseText = typeof message.mes === 'string' ? message.mes : '';
        if (stripHudBlocks(baseText).trim() === '') return;

        const duplicate = (agentActive
            && agentActive.chat === chat
            && agentActive.message === message
            && agentActive.baseText === baseText)
            || agentQueue.some(target =>
                target.chat === chat && target.message === message && target.baseText === baseText);
        if (duplicate) return;

        agentQueue.push({
            chat,
            chatId: currentChatId(),
            message,
            baseText,
        });
        scheduleRecompute();
        void runAgentQueue();
    } catch (error) {
        console.error(`[${MODULE_NAME}] Failed to queue the tracker agent`, error);
    }
}

async function runAgentQueue() {
    if (agentRunning) return;
    agentRunning = true;
    try {
        while (agentQueue.length > 0) {
            const target = agentQueue.shift();
            agentActive = target;
            try {
                await processAgentTarget(target);
            } catch (error) {
                console.error(`[${MODULE_NAME}] Tracker agent run failed`, error);
            } finally {
                if (agentActive === target) agentActive = null;
            }
        }
    } finally {
        agentRunning = false;
        scheduleRecompute();
    }
}

async function processAgentTarget(target) {
    const context = getContext();
    if (!isCustomApiMode()) return;
    if (!isAgentTargetValid(target)) return;

    const settings = getSettings();
    const endpoint = getActiveEndpoint(settings);
    if (!endpoint || !endpoint.baseUrl || !endpoint.model) {
        notifyAgentError('no endpoint with a URL and model is configured. Open Settings → Configure API.');
        return;
    }

    const trackers = getEnabledTrackers();
    const index = target.chat.indexOf(target.message);
    if (index === -1) return;

    // The agent computes the state after this reply, so the baseline values are the ones
    // recorded in the replies before it.
    const beforeChat = target.chat.slice(0, index);
    const baseState = computeState(beforeChat, trackers);
    const rawSystem = buildTrackerAgentSystemPrompt(trackers, baseState.values, settings.tracking.systemPrompt);
    if (!rawSystem) return; // no tracker is enabled
    const systemPrompt = substituteText(rawSystem);

    const recent = collectRecentChatMessages(target.chat, settings.tracking.scanDepth, {
        endIndex: index,
        userName: context.name1,
        charName: context.name2,
    });
    const userPrompt = buildAgentChatPrompt(recent);

    const controller = new AbortController();
    agentAbort = controller;
    let content;
    try {
        content = await requestTrackerCompletion(endpoint, [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
        ], {
            signal: controller.signal,
            transport: { providerRequests: context.providerRequests ?? null },
        });
    } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        notifyAgentError(message);
        return;
    } finally {
        if (agentAbort === controller) agentAbort = null;
    }

    if (controller.signal.aborted) return;
    if (!isCustomApiMode()) return;
    if (!isAgentTargetValid(target)) return;

    const extraction = extractAgentTrackerData(content);
    if (extraction.status !== 'ok' || !extraction.data) {
        notifyAgentError('the reply did not contain a valid JSON block; values were not updated.');
        return;
    }
    const knownKeys = new Set(trackers.filter(tracker => tracker?.key).map(tracker => tracker.key));
    if (!Object.keys(extraction.data).some(key => knownKeys.has(key))) {
        notifyAgentError('the reply did not include any tracked key; values were not updated.');
        return;
    }

    const nextText = withTrackerBlock(target.baseText, extraction.data);
    target.message.mes = nextText;
    if (
        Array.isArray(target.message.swipes)
        && typeof target.message.swipe_id === 'number'
        && target.message.swipe_id >= 0
        && target.message.swipe_id < target.message.swipes.length
    ) {
        target.message.swipes[target.message.swipe_id] = nextText;
    }

    try {
        await context.saveChat?.();
    } catch (error) {
        console.warn(`[${MODULE_NAME}] Could not save the chat after the tracker update`, error);
    }
    recomputeNow();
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
        cancelAgentWork();
        syncProfileToCharacter();
        refreshPrompt();
        resetSnapshot();
        scheduleRecompute();
    });

    for (const name of ['CHAT_CREATED', 'CHAT_DELETED']) {
        on(name, () => {
            cancelAgentWork();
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

    // A pending agent result for an older swipe or edited/deleted text is stale.
    on('MESSAGE_SWIPED', () => cancelAgentWork());
    for (const name of ['MESSAGE_DELETED', 'MESSAGE_EDITED']) {
        on(name, () => pruneAgentWork());
    }

    // Custom API method: run the tracker agent right after each roleplay reply.
    on('MESSAGE_RECEIVED', (messageId, type) => {
        enqueueAgentForMessage(messageId, type);
    });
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
        onTrackingChanged: () => {
            if (!isCustomApiMode()) cancelAgentWork();
            refreshPrompt();
            recomputeNow();
        },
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
    cancelAgentWork({ recompute: false });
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
