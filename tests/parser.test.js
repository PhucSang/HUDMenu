import test from 'node:test';
import assert from 'node:assert/strict';

import { extractLastHudData, findHudBlocks, parseHudJson, stripHudBlocks } from '../src/parser.js';

test('findHudBlocks finds every complete block', () => {
    const text = 'Hello\n```hud-menu\n{"a": 1}\n```\nWorld\n```hud-menu\n{"a": 2}\n```';
    const blocks = findHudBlocks(text);
    assert.equal(blocks.length, 2);
    assert.deepEqual(parseHudJson(blocks[0].content).data, { a: 1 });
    assert.deepEqual(parseHudJson(blocks[1].content).data, { a: 2 });
});

test('extractLastHudData returns the last block', () => {
    const text = 'Story\n```hud-menu\n{"hunger": 10}\n```\nContinued\n```hud-menu\n{"hunger": 50}\n```';
    assert.deepEqual(extractLastHudData(text), { status: 'ok', data: { hunger: 50 } });
});

test('extractLastHudData reports none and invalid', () => {
    assert.deepEqual(extractLastHudData('No block here'), { status: 'none', data: null });
    assert.deepEqual(extractLastHudData('```hud-menu\n{not json}\n```'), { status: 'invalid', data: null });
    assert.deepEqual(extractLastHudData('```hud-menu\n[1,2]\n```'), { status: 'invalid', data: null });
});

test('parseHudJson tolerates trailing commas and surrounding text', () => {
    assert.deepEqual(parseHudJson('{"a": 1,}').data, { a: 1 });
    assert.deepEqual(parseHudJson('json\n{"a": 2}\n').data, { a: 2 });
    assert.deepEqual(parseHudJson('```json\n{"a": 3}\n```').data, { a: 3 });
    assert.equal(parseHudJson('null').ok, false);
});

test('stripHudBlocks removes complete blocks and trims trailing whitespace', () => {
    const text = 'She smiles.\n\n```hud-menu\n{"hunger": 10}\n```';
    assert.equal(stripHudBlocks(text), 'She smiles.');
});

test('stripHudBlocks removes every block in a continued message', () => {
    const text = 'Part one\n```hud-menu\n{"a": 1}\n```\nPart two\n```hud-menu\n{"a": 2}\n```';
    assert.equal(stripHudBlocks(text), 'Part one\n\nPart two');
});

test('stripHudBlocks hides an unclosed block while streaming', () => {
    assert.equal(stripHudBlocks('She runs.\n```hud-menu\n{"hunger": 4'), 'She runs.');
    assert.equal(stripHudBlocks('She runs.\n```hud-menu'), 'She runs.');
});

test('stripHudBlocks hides a partially streamed opening fence', () => {
    assert.equal(stripHudBlocks('She runs.\n``'), 'She runs.');
    assert.equal(stripHudBlocks('She runs.\n```'), 'She runs.');
    assert.equal(stripHudBlocks('She runs.\n```hud-m'), 'She runs.');
    assert.equal(stripHudBlocks('She runs.\n`'), 'She runs.\n`');
});

test('stripHudBlocks keeps normal text and inline code intact', () => {
    assert.equal(stripHudBlocks('Use `code` here.'), 'Use `code` here.');
    assert.equal(stripHudBlocks('Normal reply.'), 'Normal reply.');
    assert.equal(stripHudBlocks(''), '');
    assert.equal(stripHudBlocks(undefined), undefined);
});

test('stripHudBlocks supports a fence without a newline', () => {
    assert.equal(stripHudBlocks('Text ```hud-menu {"a":1}``` more'), 'Text  more');
});
