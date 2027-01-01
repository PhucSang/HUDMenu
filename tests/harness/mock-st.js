/* Minimal mock of the SillyTavern globals used by the HUD Menu extension. */
(function () {
    const state = {
        extensionSettings: {},
        prompts: {},
        hooks: [],
        listeners: new Map(),
        slashCommands: [],
        chat: [],
        chatId: 'harness-chat',
        saves: 0,
        toasts: [],
        uploads: new Map(),
        templateRequests: [],
        characters: [],
        characterId: undefined,
        groupId: undefined,
        name1: 'Max',
        name2: 'Mira',
    };

    const eventTypes = {
        CHAT_CHANGED: 'chat_changed',
        CHAT_CREATED: 'chat_created',
        CHAT_DELETED: 'chat_deleted',
        MESSAGE_DELETED: 'message_deleted',
        MESSAGE_SWIPED: 'message_swiped',
        MESSAGE_EDITED: 'message_edited',
        MESSAGE_RECEIVED: 'message_received',
        CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
        GENERATION_STARTED: 'generation_started',
        GENERATION_ENDED: 'generation_ended',
    };

    const eventSource = {
        on(type, handler) {
            if (!state.listeners.has(type)) state.listeners.set(type, []);
            state.listeners.get(type).push(handler);
        },
        async emit(type, ...args) {
            const handlers = state.listeners.get(type) ?? [];
            for (const handler of handlers) await handler(...args);
        },
        listenerCount() {
            let count = 0;
            for (const list of state.listeners.values()) count += list.length;
            return count;
        },
    };

    const context = {
        extensionSettings: state.extensionSettings,
        name1: 'Max',
        name2: 'Mira',
        get chat() {
            return state.chat;
        },
        get characters() {
            return state.characters;
        },
        get characterId() {
            return state.characterId;
        },
        get groupId() {
            return state.groupId;
        },
        getCurrentChatId() {
            return state.chatId ?? null;
        },
        substituteParams(text) {
            return String(text ?? '')
                .replace(/\{\{user\}\}/gi, state.name1 ?? 'Max')
                .replace(/\{\{char\}\}/gi, state.name2 ?? 'Mira');
        },
        async saveChat() {
            state.saves++;
        },
        getThumbnailUrl(type, file) {
            return `/thumbnail?type=${type}&file=${encodeURIComponent(file)}`;
        },
        eventSource,
        eventTypes,
        messageFormatter: {
            stage: { BEFORE_REGEX: 'beforeRegex', AFTER_REGEX: 'afterRegex', AFTER_MARKDOWN: 'afterMarkdown' },
            order: { EARLIEST: 0, EARLY: 10, NORMAL: 50, LATE: 90, LATEST: 100 },
            addHook(fn, opts) {
                state.hooks.push({ fn, opts });
            },
        },
        setExtensionPrompt(key, value, position, depth, scan, role) {
            state.prompts[key] = { value, position, depth, scan, role };
        },
        saveSettingsDebounced() {
            state.saves++;
        },
        getRequestHeaders() {
            return { 'Content-Type': 'application/json' };
        },
        async renderExtensionTemplateAsync(extensionName, templateId) {
            state.templateRequests.push({ extensionName, templateId });
            const res = await fetch(`../../${templateId}.html`);
            if (!res.ok) return undefined;
            return await res.text();
        },
        SlashCommandParser: {
            addCommandObject(command) {
                state.slashCommands.push(command);
            },
        },
        SlashCommand: {
            fromProps(props) {
                return props;
            },
        },
    };

    window.SillyTavern = { getContext: () => context };
    window.__mock = { state, eventTypes, eventSource, context };

    const toast = type => message => state.toasts.push([type, message]);
    window.toastr = {
        success: toast('success'),
        error: toast('error'),
        warning: toast('warning'),
        info: toast('info'),
    };

    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, init = {}) => {
        const target = String(url);
        if (target.startsWith('/api/files/upload')) {
            const body = JSON.parse(init.body);
            const path = `/user/files/${body.name}`;
            state.uploads.set(path, body.data);
            return new Response(JSON.stringify({ path }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }
        if (target.startsWith('/api/files/delete')) {
            const body = JSON.parse(init.body);
            state.uploads.delete(body.path);
            return new Response('', { status: 200 });
        }
        if (target.startsWith('/user/files/')) {
            const path = target.split('?')[0];
            if (!state.uploads.has(path)) return new Response('', { status: 404 });
            const binary = atob(state.uploads.get(path));
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
        }
        return realFetch(url, init);
    };

    window.__helpers = {
        emit(type, ...args) {
            return eventSource.emit(type, ...args);
        },
        resetSettings() {
            for (const key of Object.keys(state.extensionSettings)) delete state.extensionSettings[key];
            state.prompts = {};
            state.chat = [];
            state.saves = 0;
        },
        async wait(ms = 120) {
            await new Promise(resolve => setTimeout(resolve, ms));
        },
    };
})();
