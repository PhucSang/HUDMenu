import test from 'node:test';
import assert from 'node:assert/strict';

import { buildHudPrompt, currentValuesOf } from '../src/prompt.js';

function singleBar(overrides = {}) {
    return {
        key: 'hunger',
        label: 'Hunger',
        prompt: 'Track hunger.',
        type: 'bar',
        enabled: true,
        bars: [{ key: 'value', label: 'Value', min: 0, max: 100, color: '#e05252' }],
        subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
        ...overrides,
    };
}

function subjectBar(overrides = {}) {
    return {
        key: 'bond_level',
        label: 'Bond Level',
        prompt: 'Track bonds.',
        type: 'bar',
        enabled: true,
        bars: [
            { key: 'bond', label: 'Bond', min: 0, max: 20, color: '#4caf6e' },
            { key: 'spark', label: 'Spark', min: 0, max: 10, color: '#e88b3a' },
        ],
        subject: { source: 'dynamic', names: [], keepReplies: 3, maxSubjects: null },
        ...overrides,
    };
}

test('buildHudPrompt returns an empty string when nothing is enabled', () => {
    assert.equal(buildHudPrompt([]), '');
    assert.equal(buildHudPrompt([{ key: 'a', type: 'text', enabled: false }]), '');
    assert.equal(buildHudPrompt(undefined), '');
});

test('buildHudPrompt lists text and bar trackers, skeleton and rules', () => {
    const prompt = buildHudPrompt([
        {
            key: 'hunger',
            label: 'Hunger',
            prompt: 'Track {{char}} hunger.\nIt rises over time.',
            type: 'bar',
            enabled: true,
            bars: [{ key: 'value', label: 'Value', min: 0, max: 100, color: '#e05252' }],
            subject: { source: 'single', names: [], keepReplies: null, maxSubjects: null },
        },
        {
            key: 'thought',
            label: 'Internal Thought',
            prompt: 'Write {{char}} last thought.',
            type: 'text',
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
    assert.match(prompt, /"hunger" \| Hunger \(progress bar\): Track \{\{char\}\} hunger\. It rises over time\./);
    assert.match(prompt, /Range of "hunger": 0 to 100\. Output a plain JSON number\./);
    assert.match(prompt, /"thought" \| Internal Thought \(text\): Write \{\{char\}\} last thought\./);
    assert.match(prompt, /"text" keys: a string of any length/);
    assert.match(prompt, /Progress-bar keys with no subjects: a plain JSON number for a one-bar tracker/);
    assert.doesNotMatch(prompt, /Should not appear/);
    assert.doesNotMatch(prompt, /"hidden"/);
});

test('buildHudPrompt strips nested fences from user text', () => {
    const prompt = buildHudPrompt([
        { key: 'a', label: 'A', prompt: 'Use ```code``` here', type: 'text', enabled: true },
    ]);
    assert.doesNotMatch(prompt.split('Trackers:')[1], /```/);
});

test('buildHudPrompt describes multi-bar single trackers and subject trackers', () => {
    const stats = singleBar({
        key: 'stats',
        label: 'Stats',
        bars: [
            { key: 'hp', label: 'HP', min: 0, max: 100, color: '#e05252' },
            { key: 'mp', label: 'MP', min: 0, max: 50, color: '#4f8ff7' },
        ],
    });
    const prompt = buildHudPrompt([stats, subjectBar()]);
    assert.match(prompt, /```hud-menu\n\{"stats":\{"hp":0,"mp":0\},"bond_level":\{"Name":\{"bond":0,"spark":0\}\}\}\n```/);
    assert.match(prompt, /Bars of "stats": "hp" \(HP, 0 to 100\), "mp" \(MP, 0 to 50\)\. Output an object of plain numbers using these bar keys\./);
    assert.match(prompt, /Bars of "bond_level": "bond" \(Bond, 0 to 20\), "spark" \(Spark, 0 to 10\)\./);
    assert.match(prompt, /Progress-bar keys with subjects: an object whose keys are subject names/);
    assert.match(prompt, /Leave out subjects that have not appeared for the last 3 replies\./);
});

test('buildHudPrompt describes dynamic subject limits only when set', () => {
    const unlimited = buildHudPrompt([subjectBar({ subject: { source: 'dynamic', names: [], keepReplies: null, maxSubjects: null } })]);
    assert.match(unlimited, /keep every subject that has appeared so far, even if it is not in the current scene\./);
    assert.doesNotMatch(unlimited, /Report at most/);

    const limited = buildHudPrompt([subjectBar({ subject: { source: 'dynamic', names: [], keepReplies: null, maxSubjects: 5 } })]);
    assert.match(limited, /keep every subject that has appeared so far/);
    assert.match(limited, /Report at most 5 subjects at a time: the most recently relevant ones\./);
});

test('buildHudPrompt echoes current values so the AI carries them forward', () => {
    const trackers = [
        singleBar(),
        { key: 'mood', label: 'Mood', prompt: 'Track mood.', type: 'text', enabled: true },
        subjectBar(),
    ];
    const prompt = buildHudPrompt(trackers, {
        hunger: { bars: { value: 42 } },
        mood: 'calm',
        bond_level: {
            subjects: [
                { key: 'max', name: 'Max', values: { bond: 6, spark: 4 } },
                { key: 'sam', name: 'Sam', values: { bond: null, spark: null } },
            ],
        },
    });
    assert.match(prompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"hunger":42,"mood":"calm","bond_level":\{"Max":\{"bond":6,"spark":4\}\}\}\n/);
    assert.match(prompt, /Start each block from the Current values below\. Carry them forward/);
    assert.match(prompt, /calculate it from the Current values/);
    assert.doesNotMatch(prompt, /"Sam"/);
});

test('buildHudPrompt handles missing current values', () => {
    const prompt = buildHudPrompt([singleBar()], { hunger: { bars: { value: null } } });
    assert.match(prompt, /Current values: none recorded yet\. Choose sensible starting values from the story\./);
});

test('currentValuesOf flattens one-bar values and keeps multi-bar objects', () => {
    const one = singleBar();
    assert.deepEqual(currentValuesOf([one], { hunger: { bars: { value: 0 } } }), { hunger: 0 });
    assert.deepEqual(currentValuesOf([one], { hunger: { bars: { value: null } } }), {});
    assert.deepEqual(currentValuesOf([one], null), {});

    const multi = singleBar({
        key: 'stats',
        bars: [
            { key: 'hp', label: 'HP', min: 0, max: 100, color: '#e05252' },
            { key: 'mp', label: 'MP', min: 0, max: 50, color: '#4f8ff7' },
        ],
    });
    assert.deepEqual(currentValuesOf([multi], { stats: { bars: { hp: 70, mp: null } } }), { stats: { hp: 70 } });

    assert.deepEqual(currentValuesOf([{ key: 't', type: 'text' }], { t: 'hello' }), { t: 'hello' });
    assert.deepEqual(currentValuesOf([{ key: 't', type: 'text' }], { t: null }), {});
});
