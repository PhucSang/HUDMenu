/**
 * Tracker agent helpers for the Custom API tracking method.
 *
 * Pure request/response helpers live here so they can be unit tested without SillyTavern.
 * Requests go through SillyTavern's keyed provider requests when the user saved an API key
 * for the endpoint host; otherwise they are sent directly from the browser (local or
 * keyless endpoints).
 */

import { DEFAULT_AGENT_SCAN_DEPTH, HUD_FENCE } from './config.js';
import { extractLastHudData, parseHudJson, stripHudBlocks } from './parser.js';

/** Timeout for one tracker agent chat completion request (ms). */
export const AGENT_TIMEOUT_MS = 120000;

/** Timeout for listing models of an endpoint (ms). */
export const MODELS_TIMEOUT_MS = 30000;

/**
 * Removes trailing slashes and an accidental `/chat/completions` suffix from a base URL.
 * @param {any} raw
 * @returns {string}
 */
export function normalizeEndpointUrl(raw) {
    let url = String(raw ?? '').trim();
    if (!url) return '';
    url = url.replace(/\/+$/, '');
    url = url.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
    return url;
}

/**
 * Checks that the normalized URL is an absolute http(s) address.
 * @param {any} raw
 * @returns {boolean}
 */
export function isValidEndpointUrl(raw) {
    const url = normalizeEndpointUrl(raw);
    if (!url) return false;
    try {
        const parsed = new URL(url);
        return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.host);
    } catch {
        return false;
    }
}

/**
 * Host (with port, if any) of an endpoint URL, or an empty string when invalid.
 * @param {any} raw
 * @returns {string}
 */
export function endpointHost(raw) {
    try {
        return new URL(normalizeEndpointUrl(raw)).host;
    } catch {
        return '';
    }
}

/**
 * Mirrors the assistant-reply check used by state.js: user, system, small system and
 * tool-call messages are not story replies.
 * @param {any} message
 * @returns {boolean}
 */
export function isAssistantStoryMessage(message) {
    if (!message || typeof message !== 'object') return false;
    if (message.is_user) return false;
    if (message.is_system) return false;
    if (message.extra?.isSmallSys === true) return false;
    if (Array.isArray(message.extra?.tool_invocations)) return false;
    return true;
}

/**
 * Collects the last `scanDepth` chat messages (user and assistant, skipping system and
 * tool messages) up to `endIndex`, oldest first, with HUD JSON blocks stripped.
 * @param {any[]} chat
 * @param {number} scanDepth
 * @param {{ endIndex?: number, userName?: string, charName?: string }} [options]
 * @returns {{ isUser: boolean, name: string, text: string }[]}
 */
export function collectRecentChatMessages(chat, scanDepth, options = {}) {
    const list = Array.isArray(chat) ? chat : [];
    const endIndex = Number.isInteger(options.endIndex)
        ? Math.min(options.endIndex, list.length - 1)
        : list.length - 1;
    const rawDepth = Number(scanDepth);
    const depth = Number.isFinite(rawDepth)
        ? Math.max(1, Math.round(rawDepth))
        : DEFAULT_AGENT_SCAN_DEPTH;

    const collected = [];
    for (let i = endIndex; i >= 0 && collected.length < depth; i--) {
        const message = list[i];
        if (!message || typeof message !== 'object') continue;
        const isUser = message.is_user === true;
        if (message.is_system === true) continue;
        if (message.extra?.isSmallSys === true) continue;
        if (!isUser && Array.isArray(message.extra?.tool_invocations)) continue;

        const rawText = typeof message.mes === 'string' ? message.mes : '';
        const text = stripHudBlocks(rawText).trim();
        if (!text) continue;

        const fallback = isUser ? options.userName : options.charName;
        const name = (typeof message.name === 'string' && message.name.trim())
            || (typeof fallback === 'string' && fallback.trim())
            || (isUser ? 'User' : 'Assistant');
        collected.push({ isUser, name, text });
    }
    collected.reverse();
    return collected;
}

/**
 * User message sent to the tracker agent: the recent messages plus the update request.
 * @param {{ isUser: boolean, name: string, text: string }[]} messages
 * @returns {string}
 */
export function buildAgentChatPrompt(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const lines = ['Recent chat messages (oldest first, newest last):', ''];
    if (list.length === 0) {
        lines.push('(No chat messages found.)');
    } else {
        for (const message of list) {
            const label = message.isUser ? 'User' : (message.name || 'Assistant');
            lines.push(`[${label}]`);
            lines.push(message.text);
            lines.push('');
        }
    }
    lines.push('Update the tracked values from the events in the messages above (especially the newest one) and the Current values, then output the JSON block now.');
    return lines.join('\n');
}

/**
 * Extracts the tracker JSON object from the agent reply. Accepts the hud-menu fence first,
 * then any fenced JSON block, then a raw JSON object surrounded by text.
 * @param {string} content
 * @returns {{ status: 'none' | 'ok' | 'invalid', data: Record<string, any> | null }}
 */
export function extractAgentTrackerData(content) {
    if (typeof content !== 'string' || !content.trim()) {
        return { status: 'none', data: null };
    }

    const direct = extractLastHudData(content);
    if (direct.status === 'ok') return direct;

    const fencePattern = /```[ \t]*[A-Za-z0-9_-]*[ \t]*\r?\n?([\s\S]*?)```/g;
    let match;
    let fenced = null;
    while ((match = fencePattern.exec(content)) !== null) {
        const parsed = parseHudJson(match[1] ?? '');
        if (parsed.ok) fenced = parsed;
    }
    if (fenced) return { status: 'ok', data: fenced.data };

    const parsed = parseHudJson(content);
    if (parsed.ok) return { status: 'ok', data: parsed.data };

    return { status: direct.status === 'invalid' ? 'invalid' : 'none', data: null };
}

/**
 * Rebuilds a message text with any old HUD blocks removed and the new JSON block appended.
 * @param {string} messageText
 * @param {Record<string, any>} data
 * @returns {string}
 */
export function withTrackerBlock(messageText, data) {
    const cleaned = stripHudBlocks(typeof messageText === 'string' ? messageText : '').replace(/\s+$/, '');
    const block = '```' + HUD_FENCE + '\n' + JSON.stringify(data ?? {}) + '\n```';
    return cleaned ? `${cleaned}\n\n${block}` : block;
}

/**
 * Reads the assistant text from an OpenAI-compatible chat completion response.
 * @param {any} json
 * @returns {string}
 */
export function extractCompletionContent(json) {
    if (!json || typeof json !== 'object') return '';
    const choice = Array.isArray(json.choices) ? json.choices[0] : null;
    const content = choice?.message?.content ?? choice?.text ?? json.content ?? '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content
            .map(part => {
                if (typeof part === 'string') return part;
                if (typeof part?.text === 'string') return part.text;
                if (typeof part?.content === 'string') return part.content;
                return '';
            })
            .join('');
    }
    if (content && typeof content === 'object' && typeof content.text === 'string') {
        return content.text;
    }
    return '';
}

function getProviderRequests(transport) {
    if (transport && Object.prototype.hasOwnProperty.call(transport, 'providerRequests')) {
        return transport.providerRequests ?? null;
    }
    try {
        return globalThis.SillyTavern?.getContext?.().providerRequests ?? null;
    } catch {
        return null;
    }
}

function getFetch(transport) {
    if (typeof transport?.fetchImpl === 'function') return transport.fetchImpl;
    if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
    return null;
}

function canUseProviderProxy(providerRequests, url) {
    if (!providerRequests || typeof providerRequests.send !== 'function') return false;
    if (typeof providerRequests.hasKey !== 'function') return false;
    try {
        return Boolean(providerRequests.hasKey(url));
    } catch {
        return false;
    }
}

async function sendEndpointRequest({ url, method = 'POST', headers, body, signal, transport }) {
    const providerRequests = getProviderRequests(transport);
    if (canUseProviderProxy(providerRequests, url)) {
        return providerRequests.send({ url, method, headers, body, signal });
    }
    const fetchImpl = getFetch(transport);
    if (!fetchImpl) throw new Error('No network request function is available.');
    return fetchImpl(url, {
        method,
        headers: {
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(headers ?? {}),
        },
        body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
        signal,
    });
}

function describeNetworkError(error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (error instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed/i.test(message)) {
        return 'Could not reach the endpoint (network or CORS error). Check the URL, or save an API key for this host so SillyTavern sends the request.';
    }
    return message || 'The request failed.';
}

async function readJsonResponse(response) {
    const text = typeof response?.text === 'function' ? await response.text().catch(() => '') : '';
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        json = null;
    }
    if (!response?.ok) {
        let message = '';
        if (json && typeof json === 'object') {
            const error = json.error;
            if (typeof error === 'string') message = error;
            else if (error && typeof error.message === 'string') message = error.message;
            else if (typeof json.message === 'string') message = json.message;
        }
        if (!message) message = text.trim().slice(0, 300);
        if (!message) {
            message = `HTTP ${response?.status ?? 0}${response?.statusText ? ` ${response.statusText}` : ''}`;
        }
        throw new Error(`HTTP ${response?.status ?? 0}: ${message}`);
    }
    if (!json || typeof json !== 'object') {
        throw new Error('The endpoint returned a response that was not valid JSON.');
    }
    return json;
}

async function runWithTimeout(externalSignal, timeoutMs, run) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else externalSignal.addEventListener('abort', onAbort, { once: true });
    }
    try {
        return await run(controller.signal);
    } catch (error) {
        if (timedOut) {
            const timeoutError = new Error('The endpoint did not answer in time.');
            timeoutError.code = 'TIMEOUT';
            throw timeoutError;
        }
        throw error;
    } finally {
        clearTimeout(timer);
        externalSignal?.removeEventListener?.('abort', onAbort);
    }
}

/**
 * Sends one tracker agent chat completion request and returns the assistant text.
 * @param {{ baseUrl: string, model: string }} endpoint
 * @param {{ role: string, content: string }[]} messages
 * @param {{ signal?: AbortSignal, timeoutMs?: number, transport?: { providerRequests?: any, fetchImpl?: Function } }} [options]
 * @returns {Promise<string>}
 */
export async function requestTrackerCompletion(endpoint, messages, options = {}) {
    const baseUrl = normalizeEndpointUrl(endpoint?.baseUrl);
    if (!isValidEndpointUrl(baseUrl)) throw new Error('The endpoint URL is not valid.');
    const model = typeof endpoint?.model === 'string' ? endpoint.model.trim() : '';
    if (!model) throw new Error('No model is set for this endpoint.');

    const url = `${baseUrl}/chat/completions`;
    const body = { model, messages: Array.isArray(messages) ? messages : [], stream: false };
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : AGENT_TIMEOUT_MS;

    const json = await runWithTimeout(options.signal, timeoutMs, async (signal) => {
        let response;
        try {
            response = await sendEndpointRequest({
                url,
                method: 'POST',
                headers: { Accept: 'application/json' },
                body,
                signal,
                transport: options.transport,
            });
        } catch (error) {
            if (signal.aborted) throw error;
            throw new Error(describeNetworkError(error));
        }
        return readJsonResponse(response);
    });

    const content = extractCompletionContent(json);
    if (!content || !content.trim()) throw new Error('The endpoint returned an empty reply.');
    return content;
}

/**
 * Lists the model IDs offered by an endpoint (`GET <baseUrl>/models`).
 * @param {{ baseUrl: string } | string} endpointOrUrl
 * @param {{ signal?: AbortSignal, timeoutMs?: number, transport?: { providerRequests?: any, fetchImpl?: Function } }} [options]
 * @returns {Promise<string[]>}
 */
export async function fetchEndpointModels(endpointOrUrl, options = {}) {
    const baseUrl = normalizeEndpointUrl(
        typeof endpointOrUrl === 'string' ? endpointOrUrl : endpointOrUrl?.baseUrl,
    );
    if (!isValidEndpointUrl(baseUrl)) throw new Error('Enter a valid endpoint URL first.');

    const url = `${baseUrl}/models`;
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : MODELS_TIMEOUT_MS;

    const json = await runWithTimeout(options.signal, timeoutMs, async (signal) => {
        let response;
        try {
            response = await sendEndpointRequest({
                url,
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal,
                transport: options.transport,
            });
        } catch (error) {
            if (signal.aborted) throw error;
            throw new Error(describeNetworkError(error));
        }
        return readJsonResponse(response);
    });

    const rawList = Array.isArray(json)
        ? json
        : Array.isArray(json?.data)
            ? json.data
            : Array.isArray(json?.models)
                ? json.models
                : [];

    const seen = new Set();
    const ids = [];
    for (const item of rawList) {
        let id = '';
        if (typeof item === 'string') id = item;
        else if (typeof item?.id === 'string') id = item.id;
        else if (typeof item?.name === 'string') id = item.name;
        else if (typeof item?.model === 'string') id = item.model;
        const clean = id.trim();
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        ids.push(clean);
    }
    ids.sort((a, b) => a.localeCompare(b));
    return ids;
}
