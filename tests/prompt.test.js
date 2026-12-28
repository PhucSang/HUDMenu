import test from 'node:test';
import assert from 'node:assert/strict';

import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';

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

test('buildHudPrompt echoes current values so the AI carries them forward', () => {
    const trackers = [
        { key: 'hunger', label: 'Hunger', prompt: 'Track hunger.', type: 'number', display: 'bar', min: 0, max: 100, enabled: true },
        {
            key: 'bond_level', label: 'Bond Level', prompt: 'Track bonds.', type: 'subject', enabled: true,
            subject: {
                source: 'dynamic', names: [], keepReplies: 3,
                main: { key: 'bond', label: 'Bond', min: 0, max: 20, color: '#4caf6e' },
                meters: [{ key: 'spark', label: 'Spark', min: 0, max: 10, color: '#e88b3a' }],
            },
        },
    ];
    const prompt = buildHudPrompt(trackers, {
        hunger: 42,
        bond_level: {
            subjects: [
                { key: 'max', name: 'Max', values: { bond: 6, spark: 4 } },
                { key: 'sam', name: 'Sam', values: { bond: null, spark: null } },
            ],
        },
    });
    assert.match(prompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"hunger":42,"bond_level":\{"Max":\{"bond":6,"spark":4\}\}\}\n/);
    assert.match(prompt, /Start each block from the Current values below\. Carry them forward/);
    assert.match(prompt, /calculate it from the Current values/);
    assert.doesNotMatch(prompt, /"Sam"/);
});

test('buildHudPrompt handles missing current values and plain text values', () => {
    const numberPrompt = buildHudPrompt([{ key: 'a', label: 'A', prompt: 'x', type: 'number', enabled: true }], { a: null });
    assert.match(numberPrompt, /Current values: none recorded yet\. Choose sensible starting values from the story\./);

    const textPrompt = buildHudPrompt([{ key: 't', label: 'T', prompt: 'x', type: 'text', enabled: true }], { t: 'hello' });
    assert.match(textPrompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"t":"hello"\}/);

    assert.deepEqual(currentValuesOf([{ key: 'a', type: 'number' }], { a: 0 }), { a: 0 });
    assert.deepEqual(currentValuesOf([{ key: 'a', type: 'number' }], { a: null }), {});
    assert.deepEqual(currentValuesOf([{ key: 'a', type: 'number' }], null), {});
});
