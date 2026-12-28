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

function describeKind(tracker) {
    if (tracker.type === 'bar') return 'progress bar';
    const count = fieldsOf(tracker).length;
    return count > 1 ? `text group, ${count} fields` : 'text';
}

function skeletonValue(tracker) {
    if (tracker.type !== 'bar') {
        const fields = fieldsOf(tracker);
        if (fields.length <= 1) return '';
        const sample = {};
        for (const field of fields) sample[field.key] = '';
        return sample;
    }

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

/**
 * Extracts the latest recorded values that can be echoed back to the AI.
 * @param {object[]} trackers
 * @param {Record<string, any> | null | undefined} values
 */
export function currentValuesOf(trackers, values) {
    const result = {};
    if (!values || typeof values !== 'object') return result;

    for (const tracker of trackers) {
        const value = values[tracker.key];
        if (tracker.type === 'bar') {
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
                if (hasAny) result[tracker.key] = bars.length === 1 ? map[bars[0].key] : map;
            } else {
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
                if (Object.keys(map).length > 0) result[tracker.key] = map;
            }
        } else {
            const fields = fieldsOf(tracker);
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
                if (hasAny) result[tracker.key] = map;
            } else if (value !== null && value !== undefined) {
                result[tracker.key] = value;
            }
        }
    }

    return result;
}

/**
 * Builds the text injected through setExtensionPrompt().
 * Returns an empty string when no tracker is enabled.
 * @param {object[]} trackers
 * @param {Record<string, any>} [values] latest values from the chat, echoed back to the AI
 * @returns {string}
 */
export function buildHudPrompt(trackers, values) {
    const enabled = (Array.isArray(trackers) ? trackers : []).filter(tracker => tracker && tracker.enabled !== false);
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

    for (const tracker of enabled) {
        const label = oneLine(tracker.label) || tracker.key;
        const prompt = oneLine(tracker.prompt) || label;
        lines.push(`- "${tracker.key}" | ${label} (${describeKind(tracker)}): ${prompt}`);
        if (tracker.type === 'bar') lines.push(...describeBars(tracker));
        else lines.push(...describeTextFields(tracker));
    }

    return lines.join('\n');
}
