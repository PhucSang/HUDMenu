import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_TRACKER_SYSTEM_PROMPT,
    buildHudPrompt,
    buildRoleplayStatusPrompt,
    buildTrackerAgentSystemPrompt,
} from '../src/prompt.js';

function barTracker(overrides = {}) {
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

test('buildTrackerAgentSystemPrompt returns an empty string when nothing is enabled', () => {
    assert.equal(buildTrackerAgentSystemPrompt([], {}), '');
    assert.equal(buildTrackerAgentSystemPrompt([{ key: 'a', type: 'text', enabled: false }], {}), '');
    assert.equal(buildTrackerAgentSystemPrompt([{ key: 'img', type: 'image', enabled: true }], {}), '');
});

test('buildTrackerAgentSystemPrompt uses the default instructions and appends the format', () => {
    const prompt = buildTrackerAgentSystemPrompt([barTracker()], {});
    assert.match(prompt, /\[HUD Menu - tracker agent\]/);
    assert.match(prompt, /Output format \(include every key/);
    assert.match(prompt, /```hud-menu\n\{"hunger":0\}\n```/);
    assert.match(prompt, /Current values: none recorded yet\. Choose sensible starting values from the story\./);
    assert.match(prompt, /- "hunger" \| Hunger \(progress bar\): Track hunger\./);
    assert.match(prompt, /Range of "hunger": 0 to 100\. Output a plain JSON number\./);
});

test('buildTrackerAgentSystemPrompt echoes current values into the prompt', () => {
    const prompt = buildTrackerAgentSystemPrompt([barTracker()], { hunger: { bars: { value: 42 } } });
    assert.match(prompt, /Current values \(latest recorded state, carried from previous replies\):\n\{"hunger":42\}/);
});

test('buildTrackerAgentSystemPrompt replaces the instructions with a custom prompt but keeps the format', () => {
    const custom = 'You are a moody bookkeeper.';
    const prompt = buildTrackerAgentSystemPrompt([barTracker()], {}, custom);
    assert.match(prompt, /You are a moody bookkeeper\./);
    assert.doesNotMatch(prompt, /\[HUD Menu - tracker agent\]/);
    assert.match(prompt, /Output format \(include every key/);
    assert.match(prompt, /```hud-menu\n\{"hunger":0\}\n```/);
    assert.match(prompt, /- "hunger" \| Hunger \(progress bar\): Track hunger\./);
});

test('buildRoleplayStatusPrompt is empty without enabled trackers', () => {
    assert.equal(buildRoleplayStatusPrompt([]), '');
    assert.equal(buildRoleplayStatusPrompt([{ key: 'img', type: 'image', enabled: true }]), '');
});

test('buildRoleplayStatusPrompt explains the block without asking the AI to write it', () => {
    const note = buildRoleplayStatusPrompt([barTracker()]);
    assert.match(note, /\[HUD Menu - status\]/);
    assert.match(note, /holds the story's tracked status/);
    assert.match(note, /Never write, repeat or edit a "hud-menu" block yourself/);
});

test('the default method prompt is unchanged when tracking stays default', () => {
    // The roleplay prompt (Default method) still asks the AI to write the block itself.
    const prompt = buildHudPrompt([barTracker()], {});
    assert.match(prompt, /\[HUD Menu - hidden tracker\]/);
    assert.match(prompt, /```hud-menu\n\{"hunger":0\}\n```/);
});

test('both prompts describe the same trackers consistently', () => {
    const trackers = [
        barTracker(),
        { key: 'mood', label: 'Mood', prompt: 'Track mood.', type: 'text', enabled: true },
    ];
    const roleplay = buildHudPrompt(trackers, {});
    const agent = buildTrackerAgentSystemPrompt(trackers, {});
    for (const prompt of [roleplay, agent]) {
        assert.match(prompt, /- "hunger" \| Hunger \(progress bar\): Track hunger\./);
        assert.match(prompt, /- "mood" \| Mood \(text\): Track mood\./);
    }
});
