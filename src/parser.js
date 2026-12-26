import { HUD_FENCE } from './config.js';

const FENCE = HUD_FENCE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Matches a complete fenced block:
 *   ```hud-menu
 *   { ... }
 *   ```
 * The opening fence may be followed by spaces and an optional newline.
 */
const BLOCK_PATTERN = `\`\`\`[ \\t]*${FENCE}[ \\t]*(?:\\r?\\n)?([\\s\\S]*?)\`\`\``;

/**
 * Matches the beginning of a hud-menu fence (used to strip an unfinished block while streaming).
 */
const UNCLOSED_PATTERN = `\`\`\`[ \\t]*${FENCE}`;

/**
 * Matches a partially streamed opening fence at the very end of the text,
 * such as "``", "```", "```h" or "```hud-me".
 */
const PARTIAL_FENCE_PATTERN = /(^|\n)[ \t]*(?:`{2,3}(?:h(?:u(?:d(?:-(?:m(?:e(?:n(?:u)?)?)?)?)?)?)?)?|`h(?:u(?:d(?:-(?:m(?:e(?:n(?:u)?)?)?)?)?)?)?)[ \t]*$/i;

function blockRegex() {
    return new RegExp(BLOCK_PATTERN, 'gi');
}

/**
 * Finds every complete hud-menu block in the text.
 * @param {string} text
 * @returns {{ start: number, end: number, content: string }[]}
 */
export function findHudBlocks(text) {
    if (typeof text !== 'string' || !text) return [];
    const regex = blockRegex();
    const blocks = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
        blocks.push({
            start: match.index,
            end: regex.lastIndex,
            content: match[1] ?? '',
        });
    }
    return blocks;
}

/**
 * Parses the JSON content of one block. Only plain objects are accepted.
 * A few common slips (trailing commas, text around the object) are tolerated.
 * @param {string} content
 * @returns {{ ok: boolean, data: Record<string, any> | null, error: string | null }}
 */
export function parseHudJson(content) {
    if (typeof content !== 'string') {
        return { ok: false, data: null, error: 'No content' };
    }

    let text = content.trim();
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1).trim();
    if (!text) {
        return { ok: false, data: null, error: 'Empty block' };
    }

    const candidates = [text, text.replace(/,\s*([}\]])/g, '$1')];
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace > 0 && lastBrace > firstBrace) {
        candidates.push(text.slice(firstBrace, lastBrace + 1));
    }

    let lastError = 'Invalid JSON';
    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return { ok: true, data: parsed, error: null };
            }
            lastError = 'JSON is not an object';
        } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
        }
    }

    return { ok: false, data: null, error: lastError };
}

/**
 * Reads the last hud-menu block of a message.
 * @param {string} text
 * @returns {{ status: 'none' | 'ok' | 'invalid', data: Record<string, any> | null }}
 */
export function extractLastHudData(text) {
    const blocks = findHudBlocks(text);
    if (blocks.length === 0) {
        return { status: 'none', data: null };
    }
    const parsed = parseHudJson(blocks[blocks.length - 1].content);
    if (!parsed.ok) {
        return { status: 'invalid', data: null };
    }
    return { status: 'ok', data: parsed.data };
}

/**
 * Removes every hud-menu block from text before it is shown in the chat.
 * Also removes an unfinished block (streaming) and a partially streamed opening fence.
 * @param {string} text
 * @returns {string}
 */
export function stripHudBlocks(text) {
    if (typeof text !== 'string' || !text) return text;

    let result = text.replace(blockRegex(), '');
    const unclosedIndex = result.search(new RegExp(UNCLOSED_PATTERN, 'i'));
    if (unclosedIndex !== -1) {
        result = result.slice(0, unclosedIndex);
    }
    result = result.replace(PARTIAL_FENCE_PATTERN, '');

    if (result !== text) {
        result = result.replace(/\s+$/, '');
    }

    return result;
}
