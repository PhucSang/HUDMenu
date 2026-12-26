import test from 'node:test';
import assert from 'node:assert/strict';

import { buildHudPrompt } from '../src/prompt.js';

test('buildHudPrompt returns an empty string when nothing is enabled', () => {
    assert.equal(buildHudPrompt([]), '');
    assert.equal(buildHudPrompt([{ key: 'a', type: 'number', enabled: false }]), '');
    assert.equal(buildHudPrompt(undefined), '');
});

test('buildHudPrompt lists trackers, skeleton and rules', () => {
    const prompt = buildHudPrompt([
        {
            key: 'hunger',
            label: 'Hunger',
            prompt: 'Track {{char}} hunger.\nIt rises over time.',
            type: 'number',
            display: 'bar',
            min: 0,
            max: 100,
            unit: '%',
            enabled: true,
        },
        {
            key: 'thought',
            label: 'Internal Thought',
            prompt: 'Write {{char}} last thought.',
            type: 'prose',
            display: 'value',
            enabled: true,
        },
        {
            key: 'hidden',
            label: 'Hidden',
            prompt: 'Should not appear',
            type: 'text',
            enabled: false,
        },
    ]);

    assert.match(prompt, /\[HUD Menu - hidden tracker\]/);
    assert.match(prompt, /```hud-menu\n\{"hunger":0,"thought":""\}\n```/);
    assert.match(prompt, /"hunger" \| Hunger \(number, range 0 to 100, unit: %\): Track \{\{char\}\} hunger\. It rises over time\./);
    assert.match(prompt, /"thought" \| Internal Thought \(prose text\): Write \{\{char\}\} last thought\./);
    assert.doesNotMatch(prompt, /Should not appear/);
    assert.doesNotMatch(prompt, /"hidden"/);
});

test('buildHudPrompt strips nested fences from user text', () => {
    const prompt = buildHudPrompt([
        { key: 'a', label: 'A', prompt: 'Use ```code``` here', type: 'text', enabled: true },
    ]);
    assert.doesNotMatch(prompt.split('Trackers:')[1], /```/);
});
