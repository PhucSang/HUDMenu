import { HUD_FENCE } from './config.js';

function oneLine(text) {
    return String(text ?? '')
        .replace(/\s*\r?\n\s*/g, ' ')
        .replace(/```/g, "'''")
        .trim();
}

function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatBound(value) {
    if (!Number.isFinite(value)) return '?';
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function barsOf(tracker) {
    return (Array.isArray(tracker?.bars) ? tracker.bars : [])
        .filter(bar => bar && typeof bar === 'object' && typeof bar.key === 'string' && bar.key);
}

function sourceOf(tracker) {
    const source = tracker?.subject?.source;
    return source === 'fixed' || source === 'dynamic' ? source : 'single';
}

function fieldsOf(tracker) {
    const list = (Array.isArray(tracker?.fields) ? tracker.fields : [])
        .filter(field => field && typeof field === 'object' && typeof field.key === 'string' && field.key);
    return list.length > 0 ? list : [{ key: 'value', label: 'Value' }];
}

function listFieldsOf(tracker) {
    const list = (Array.isArray(tracker?.fields) ? tracker.fields : [])
        .filter(field => field && typeof field === 'object' && typeof field.key === 'string' && field.key);
    return list.length > 0 ? list : [{ key: 'title', label: 'Title' }, { key: 'detail', label: 'Detail' }];
}

function childrenOf(tracker) {
    return (Array.isArray(tracker?.children) ? tracker.children : [])
        .filter(child => child && typeof child === 'object' && typeof child.key === 'string' && child.key);
}

/** Group children that hold an AI value; Image items are decoration and stay out of the prompt. */
function trackedChildrenOf(tracker) {
    return childrenOf(tracker).filter(child => child.type !== 'image');
}

/**
 * An Image tracker, or a Group whose only items are Image blocks, is never sent to the AI.
 */
function isDecorativeTracker(tracker) {
    if (tracker?.type === 'image') return true;
    if (tracker?.type !== 'group') return false;
    const children = childrenOf(tracker);
    return children.length > 0 && children.every(child => child.type === 'image');
}

function describeKind(tracker) {
    if (tracker.type === 'group') {
        const count = trackedChildrenOf(tracker).length;
        return `group, ${count} item${count === 1 ? '' : 's'}`;
    }
    if (tracker.type === 'list') {
        const count = listFieldsOf(tracker).length;
        return `list, ${count} field${count === 1 ? '' : 's'}`;
    }
    if (tracker.type === 'value') return 'value';
    if (tracker.type === 'bar') return 'progress bar';
    const count = fieldsOf(tracker).length;
    return count > 1 ? `text group, ${count} fields` : 'text';
}

function barSkeleton(tracker) {
    const bars = barsOf(tracker);
    const sample = {};
    for (const bar of bars) sample[bar.key] = 0;

    const source = sourceOf(tracker);
    if (source === 'single') return bars.length === 1 ? 0 : sample;

    const cfg = tracker.subject ?? {};
    const sampleName = source === 'fixed' && Array.isArray(cfg.names) && cfg.names[0]
        ? oneLine(cfg.names[0])
        : 'Name';
    return { [sampleName]: sample };
}

function childSkeleton(child) {
    if (child.type === 'bar') return barSkeleton(child);
    if (child.type === 'value') return 0;
    if (child.type === 'list') {
        const sample = {};
        for (const field of listFieldsOf(child)) sample[field.key] = '';
        return [sample];
    }
    const fields = fieldsOf(child);
    if (fields.length <= 1) return '';
    const sample = {};
    for (const field of fields) sample[field.key] = '';
    return sample;
}

function skeletonValue(tracker) {
    if (tracker.type === 'group') {
        const sample = {};
        for (const child of trackedChildrenOf(tracker)) sample[child.key] = childSkeleton(child);
        return sample;
    }
    if (tracker.type === 'list') {
        const sample = {};
        for (const field of listFieldsOf(tracker)) sample[field.key] = '';
        return [sample];
    }
    if (tracker.type === 'value') return 0;
    if (tracker.type !== 'bar') {
        const fields = fieldsOf(tracker);
        if (fields.length <= 1) return '';
        const sample = {};
        for (const field of fields) sample[field.key] = '';
        return sample;
    }
    return barSkeleton(tracker);
}

function describeBars(tracker) {
    const bars = barsOf(tracker);
    const source = sourceOf(tracker);
    const barList = bars
        .map(bar => `"${bar.key}" (${oneLine(bar.label) || bar.key}, ${formatBound(bar.min)} to ${formatBound(bar.max)})`)
        .join(', ');

    if (source === 'single') {
        if (bars.length === 1) {
            return [`  - Range of "${tracker.key}": ${formatBound(bars[0].min)} to ${formatBound(bars[0].max)}. Output a plain JSON number.`];
        }
        return [`  - Bars of "${tracker.key}": ${barList}. Output an object of plain numbers using these bar keys.`];
    }

    const lines = [`  - Bars of "${tracker.key}": ${barList}.`];
    const cfg = tracker.subject ?? {};
    if (source === 'fixed' && Array.isArray(cfg.names) && cfg.names.length > 0) {
        lines.push(`  - Subjects of "${tracker.key}": ${cfg.names.map(oneLine).join(', ')}. Use exactly these names as keys and include each one in every block.`);
    } else {
        const parts = ['use one key per subject the story currently involves (names as written in the story).'];
        if (cfg.keepReplies === null || cfg.keepReplies === undefined) {
            parts.push('Add new subjects when they appear and keep every subject that has appeared so far, even if it is not in the current scene.');
        } else {
            parts.push(`Add new subjects when they appear. Leave out subjects that have not appeared for the last ${formatBound(cfg.keepReplies)} replies.`);
        }
        if (cfg.maxSubjects !== null && cfg.maxSubjects !== undefined) {
            parts.push(`Report at most ${formatBound(cfg.maxSubjects)} subjects at a time: the most recently relevant ones.`);
        }
        lines.push(`  - Subjects of "${tracker.key}": ${parts.join(' ')}`);
    }
    return lines;
}

function describeTextFields(tracker) {
    const fields = fieldsOf(tracker);
    if (fields.length <= 1) return [];
    const list = fields
        .map(field => `"${field.key}" (${oneLine(field.label) || field.key})`)
        .join(', ');
    return [`  - Fields of "${tracker.key}": ${list}. Output an object of strings using these field keys.`];
}

function describeValue(tracker) {
    return [
        `  - Value of "${tracker.key}": output only a plain JSON number (integer or decimal, e.g. 12 or 12.5). Do not include a unit, currency symbol, commas, quotes or any text; the HUD adds any display unit itself.`,
    ];
}

function describeList(tracker) {
    const fields = listFieldsOf(tracker);
    const list = fields
        .map((field, index) => `"${field.key}" (${oneLine(field.label) || field.key}${index === 0 ? ', shown as the entry title' : ''})`)
        .join(', ');
    return [
        `  - Entries of "${tracker.key}": a JSON array with one object per entry, using these field keys: ${list}. Each field is a string of any length (use \\n for line breaks). Output [] when there are no entries.`,
        '    Repeat every entry that is still relevant, update the entries that changed, add new ones and remove finished ones.',
    ];
}

function describeGroup(tracker) {
    const children = trackedChildrenOf(tracker);
    const lines = [`  - Items of "${tracker.key}": output an object using these item keys:`];
    if (children.length === 0) {
        lines.push('    - (no items configured; output an empty object)');
        return lines;
    }

    for (const child of children) {
        const label = oneLine(child.label) || child.key;
        if (child.type === 'bar') {
            const source = sourceOf(child);
            const bars = barsOf(child);
            if (source === 'single') {
                if (bars.length === 1) {
                    lines.push(`    - "${child.key}" (${label}, progress bar): range ${formatBound(bars[0].min)} to ${formatBound(bars[0].max)}. Output a plain JSON number.`);
                } else {
                    const barList = bars
                        .map(bar => `"${bar.key}" (${oneLine(bar.label) || bar.key}, ${formatBound(bar.min)} to ${formatBound(bar.max)})`)
                        .join(', ');
                    lines.push(`    - "${child.key}" (${label}, progress bar): bars ${barList}. Output an object of plain numbers using these bar keys.`);
                }
                continue;
            }
            lines.push(`    - "${child.key}" (${label}, progress bar with subjects):`);
            lines.push(...describeBars(child).map(line => `    ${line}`));
        } else if (child.type === 'value') {
            lines.push(`    - "${child.key}" (${label}, value): output only a plain JSON number (integer or decimal, e.g. 12 or 12.5). Do not include a unit, currency symbol, commas, quotes or any text; the HUD adds any display unit itself.`);
        } else if (child.type === 'list') {
            const fields = listFieldsOf(child);
            const list = fields
                .map((field, index) => `"${field.key}" (${oneLine(field.label) || field.key}${index === 0 ? ', shown as the entry title' : ''})`)
                .join(', ');
            lines.push(`    - "${child.key}" (${label}, list): a JSON array with one object per entry, using these field keys: ${list}. Each field is a string of any length (use \\n for line breaks). Output [] when there are no entries. Repeat every entry that is still relevant, update the entries that changed, add new ones and remove finished ones.`);
        } else {
            const fields = fieldsOf(child);
            if (fields.length <= 1) {
                lines.push(`    - "${child.key}" (${label}, text): output a string of any length.`);
            } else {
                const list = fields
                    .map(field => `"${field.key}" (${oneLine(field.label) || field.key})`)
                    .join(', ');
                lines.push(`    - "${child.key}" (${label}, text group, ${fields.length} fields): fields ${list}. Output an object of strings using these field keys.`);
            }
        }
    }
    return lines;
}

function currentBarValue(tracker, value) {
    const bars = barsOf(tracker);
    const source = sourceOf(tracker);

    if (source === 'single') {
        const barValues = value?.bars && typeof value.bars === 'object' ? value.bars : {};
        const map = {};
        let hasAny = false;
        for (const bar of bars) {
            const num = barValues[bar.key];
            if (typeof num === 'number' && Number.isFinite(num)) {
                map[bar.key] = num;
                hasAny = true;
            }
        }
        if (!hasAny) return undefined;
        return bars.length === 1 ? map[bars[0].key] : map;
    }

    const subjects = Array.isArray(value?.subjects) ? value.subjects : [];
    const map = {};
    for (const subject of subjects) {
        const barMap = {};
        let hasAny = false;
        for (const bar of bars) {
            const num = subject?.values?.[bar.key];
            if (typeof num === 'number' && Number.isFinite(num)) {
                barMap[bar.key] = num;
                hasAny = true;
            }
        }
        if (hasAny && subject?.name) map[subject.name] = barMap;
    }
    return Object.keys(map).length > 0 ? map : undefined;
}

function currentChildValue(child, value) {
    if (child.type === 'bar') return currentBarValue(child, value);
    if (child.type === 'value') return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    if (child.type === 'list') return currentListValue(child, value);
    const fields = fieldsOf(child);
    if (fields.length > 1) {
        const fieldValues = value?.fields && typeof value.fields === 'object' ? value.fields : {};
        const map = {};
        let hasAny = false;
        for (const field of fields) {
            const text = fieldValues[field.key];
            if (typeof text === 'string') {
                map[field.key] = text;
                hasAny = true;
            }
        }
        return hasAny ? map : undefined;
    }
    return value !== null && value !== undefined ? value : undefined;
}

function currentListValue(tracker, value) {
    const entries = Array.isArray(value?.entries) ? value.entries : [];
    const fields = listFieldsOf(tracker);
    const list = [];
    for (const entry of entries) {
        if (!isPlainObject(entry)) continue;
        const map = {};
        let hasAny = false;
        for (const field of fields) {
            const text = entry[field.key];
            if (typeof text === 'string' && text !== '') {
                map[field.key] = text;
                hasAny = true;
            }
        }
        if (hasAny) list.push(map);
    }
    return list.length > 0 ? list : undefined;
}

function currentValueOf(tracker, value) {
    if (tracker.type === 'list') return currentListValue(tracker, value);
    if (tracker.type === 'value') {
        return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    }
    if (tracker.type === 'group') {
        const childValues = value?.children && typeof value.children === 'object' ? value.children : {};
        const map = {};
        let hasAny = false;
        for (const child of childrenOf(tracker)) {
            if (child.type === 'image') continue;
            const childValue = currentChildValue(child, childValues[child.key]);
            if (childValue !== undefined) {
                map[child.key] = childValue;
                hasAny = true;
            }
        }
        return hasAny ? map : undefined;
    }
    return currentChildValue(tracker, value);
}

/**
 * Extracts the latest recorded values that can be echoed back to the AI.
 * @param {object[]} trackers
 * @param {Record<string, any> | null | undefined} values
 */
export function currentValuesOf(trackers, values) {
    const result = {};
    if (!values || typeof values !== 'object') return result;

    for (const tracker of trackers) {
        if (!tracker || typeof tracker.key !== 'string' || tracker.type === 'image') continue;
        const current = currentValueOf(tracker, values[tracker.key]);
        if (current !== undefined) result[tracker.key] = current;
    }

    return result;
}

/**
 * Trackers that receive AI values: enabled and not purely decorative (Image blocks).
 * @param {any[]} trackers
 */
function enabledTrackedTrackers(trackers) {
    return (Array.isArray(trackers) ? trackers : [])
        .filter(tracker => tracker && tracker.enabled !== false && !isDecorativeTracker(tracker));
}

/**
 * Appends the per-tracker description lines shared by the roleplay prompt and the
 * tracker agent prompt.
 * @param {string[]} lines
 * @param {object[]} enabled
 */
function pushTrackerDescriptions(lines, enabled) {
    for (const tracker of enabled) {
        const label = oneLine(tracker.label) || tracker.key;
        const prompt = oneLine(tracker.prompt) || label;
        lines.push(`- "${tracker.key}" | ${label} (${describeKind(tracker)}): ${prompt}`);
        if (tracker.type === 'group') lines.push(...describeGroup(tracker));
        else if (tracker.type === 'list') lines.push(...describeList(tracker));
        else if (tracker.type === 'value') lines.push(...describeValue(tracker));
        else if (tracker.type === 'bar') lines.push(...describeBars(tracker));
        else lines.push(...describeTextFields(tracker));
    }
}

/**
 * Default system prompt of the separate tracker agent. It carries the same tracking
 * instructions as the roleplay prompt (Default method); the tracker definitions, the
 * output format and the current values are appended automatically by
 * buildTrackerAgentSystemPrompt().
 */
export const DEFAULT_TRACKER_SYSTEM_PROMPT = `[HUD Menu - tracker agent]
You are the tracker agent for an interactive story. Your only job is to update the HUD panel's tracked values from the story so far, especially the latest events, and keep them consistent with the narrative.
You receive the tracker definitions below, the current values recorded so far, and the most recent chat messages. Read the current values first, then read the newest messages, then calculate the new values.

At the end of your reply, output exactly one fenced code block in the format shown under "Output format" below (the fence name must be exactly "hud-menu"). Write nothing else: no story text, no explanations, no preamble.

Rules:
- Include every key listed under "Trackers" in the block, using the same key names.
- "text" keys: a string of any length (use \\n for line breaks). The tracker's instructions define what to write and how long.
- "text" keys with several fields: an object whose keys are the field keys listed below; each value is a string of any length.
- Progress-bar keys with no subjects: a plain JSON number for a one-bar tracker, or an object of plain JSON numbers keyed by the bar keys listed below for a multi-bar tracker.
- Progress-bar keys with subjects: an object whose keys are subject names; each subject value is an object of plain JSON numbers using the bar keys listed for that tracker.
- Group keys: an object using the item keys listed for that group; each item value follows the rule of its own type (string, number, array or object) as described for that item.
- List keys: a JSON array of objects using the field keys listed below; the first field is the entry title and the rest are details. Output [] when there are no entries.
- Value keys: a plain JSON number only (integer or decimal, e.g. 12 or 12.5). Do not include units, currency symbols, commas, quotes or any text.
- Keep the JSON valid: double quotes, no comments, no trailing commas.
- Start from the Current values below. Carry them forward: keep every value that the latest events do not change, and never reset or reroll a value unless the story requires it.
- When a tracker's instructions involve a calculation (e.g. adding or subtracting when another value reaches a threshold), calculate it from the Current values.
- Use only the chat messages and current values provided. Do not invent events that did not happen, and do not continue the story.`;

/**
 * System prompt for the tracker agent: the editable instructions (default: the built-in
 * tracker prompt) followed by the current tracker definitions, the output format and the
 * current values. Returns an empty string when no tracker is enabled.
 * @param {object[]} trackers
 * @param {Record<string, any>} [values]
 * @param {string} [customSystemPrompt]
 * @returns {string}
 */
export function buildTrackerAgentSystemPrompt(trackers, values, customSystemPrompt) {
    const enabled = enabledTrackedTrackers(trackers);
    if (enabled.length === 0) return '';

    const custom = typeof customSystemPrompt === 'string' ? customSystemPrompt.trim() : '';
    const base = custom || DEFAULT_TRACKER_SYSTEM_PROMPT;

    const skeleton = {};
    for (const tracker of enabled) skeleton[tracker.key] = skeletonValue(tracker);
    const current = currentValuesOf(enabled, values);
    const hasCurrent = Object.keys(current).length > 0;

    const lines = [];
    lines.push(base);
    lines.push('');
    lines.push('Output format (include every key; replace the values with the updated values):');
    lines.push('```' + HUD_FENCE);
    lines.push(JSON.stringify(skeleton));
    lines.push('```');
    lines.push('');
    if (hasCurrent) {
        lines.push('Current values (latest recorded state, carried from previous replies):');
        lines.push(JSON.stringify(current));
    } else {
        lines.push('Current values: none recorded yet. Choose sensible starting values from the story.');
    }
    lines.push('');
    lines.push('Trackers:');
    pushTrackerDescriptions(lines, enabled);
    return lines.join('\n');
}

/** Short context note injected into the roleplay AI in Custom API mode. */
export const ROLEPLAY_STATUS_PROMPT = `[HUD Menu - status]
A fenced "hud-menu" JSON block at the end of an assistant reply holds the story's tracked status (for example health, energy, money or inventory). Use those values silently for continuity in the story. Never write, repeat or edit a "hud-menu" block yourself; the tracker is updated separately.`;

/**
 * Text injected into the roleplay AI in Custom API mode: it only explains the status
 * block it can see in its own previous replies, without asking it to write one.
 * Returns an empty string when no tracker is enabled.
 * @param {object[]} trackers
 * @returns {string}
 */
export function buildRoleplayStatusPrompt(trackers) {
    return enabledTrackedTrackers(trackers).length > 0 ? ROLEPLAY_STATUS_PROMPT : '';
}

/**
 * Builds the text injected through setExtensionPrompt().
 * Returns an empty string when no tracker is enabled.
 * @param {object[]} trackers
 * @param {Record<string, any>} [values] latest values from the chat, echoed back to the AI
 * @returns {string}
 */
export function buildHudPrompt(trackers, values) {
    const enabled = enabledTrackedTrackers(trackers);
    if (enabled.length === 0) return '';

    const skeleton = {};
    for (const tracker of enabled) {
        skeleton[tracker.key] = skeletonValue(tracker);
    }
    const current = currentValuesOf(enabled, values);
    const hasCurrent = Object.keys(current).length > 0;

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
    lines.push('- "text" keys: a string of any length (use \\n for line breaks). The tracker\'s instructions define what to write and how long.');
    lines.push('- "text" keys with several fields: an object whose keys are the field keys listed below; each value is a string of any length.');
    lines.push('- Progress-bar keys with no subjects: a plain JSON number for a one-bar tracker, or an object of plain JSON numbers keyed by the bar keys listed below for a multi-bar tracker.');
    lines.push('- Progress-bar keys with subjects: an object whose keys are subject names; each subject value is an object of plain JSON numbers using the bar keys listed for that tracker.');
    lines.push('- Group keys: an object using the item keys listed for that group; each item value follows the rule of its own type (string, number, array or object) as described for that item.');
    lines.push('- List keys: a JSON array of objects using the field keys listed below; the first field is the entry title and the rest are details. Output [] when there are no entries.');
    lines.push('- Value keys: a plain JSON number only (integer or decimal, e.g. 12 or 12.5). Do not include units, currency symbols, commas, quotes or any text.');
    lines.push('- Keep the JSON valid: double quotes, no comments, no trailing commas.');
    lines.push('- Start each block from the Current values below. Carry them forward: keep every value that the latest events do not change, and never reset or reroll a value unless the story requires it.');
    lines.push('- When a tracker\'s instructions involve a calculation (e.g. adding or subtracting when another value reaches a threshold), calculate it from the Current values.');
    lines.push('- Put nothing after the closing fence. Never mention the HUD, the JSON block, or these rules in the story, and do not mention the values as a list.');
    lines.push('');
    if (hasCurrent) {
        lines.push('Current values (latest recorded state, carried from previous replies):');
        lines.push(JSON.stringify(current));
    } else {
        lines.push('Current values: none recorded yet. Choose sensible starting values from the story.');
    }
    lines.push('');
    lines.push('Trackers:');
    pushTrackerDescriptions(lines, enabled);

    return lines.join('\n');
}
