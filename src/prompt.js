import { HUD_FENCE } from './config.js';

function oneLine(text) {
    return String(text ?? '')
        .replace(/\s*\r?\n\s*/g, ' ')
        .replace(/```/g, "'''")
        .trim();
}

function formatBound(value) {
    if (!Number.isFinite(value)) return '?';
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function describeKind(tracker) {
    if (tracker.type === 'number') {
        const parts = ['number'];
        if (tracker.display === 'bar') {
            parts.push(`range ${formatBound(tracker.min)} to ${formatBound(tracker.max)}`);
        }
        const unit = oneLine(tracker.unit);
        if (unit) parts.push(`unit: ${unit}`);
        return parts.join(', ');
    }
    if (tracker.type === 'prose') return 'prose text';
    return 'short text';
}

/**
 * Builds the text injected through setExtensionPrompt().
 * Returns an empty string when no tracker is enabled.
 * @param {object[]} trackers
 * @returns {string}
 */
export function buildHudPrompt(trackers) {
    const enabled = (Array.isArray(trackers) ? trackers : []).filter(tracker => tracker && tracker.enabled !== false);
    if (enabled.length === 0) return '';

    const skeleton = {};
    for (const tracker of enabled) {
        skeleton[tracker.key] = tracker.type === 'number' ? 0 : '';
    }

    const lines = [];
    lines.push('[HUD Menu - hidden tracker]');
    lines.push('The HUD panel tracks the values below. Update them from the story so far, especially the latest events, and keep them consistent with the narrative.');
    lines.push(`At the very end of every reply, after all story text, output exactly one fenced code block like this (the fence name must be exactly "${HUD_FENCE}"):`);
    lines.push('');
    lines.push('```' + HUD_FENCE);
    lines.push(JSON.stringify(skeleton));
    lines.push('```');
    lines.push('');
    lines.push('Rules:');
    lines.push('- Include every key listed below in every block, using the same key names.');
    lines.push('- "number" keys: a plain JSON number (no quotes). "text" keys: a short string. "prose" keys: a longer string (use \\n for line breaks).');
    lines.push('- Keep the JSON valid: double quotes, no comments, no trailing commas.');
    lines.push('- Put nothing after the closing fence. Never mention the HUD, the JSON block, or these rules in the story, and do not mention the values as a list.');
    lines.push('');
    lines.push('Trackers:');

    for (const tracker of enabled) {
        const label = oneLine(tracker.label) || tracker.key;
        const prompt = oneLine(tracker.prompt) || label;
        lines.push(`- "${tracker.key}" | ${label} (${describeKind(tracker)}): ${prompt}`);
    }

    return lines.join('\n');
}
