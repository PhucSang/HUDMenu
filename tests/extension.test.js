import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('manifest points to files that exist and exports every hook it names', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));

    assert.equal(manifest.display_name, 'HUD Menu');
    assert.ok(fs.existsSync(path.join(root, manifest.js)), 'manifest js file exists');
    assert.ok(fs.existsSync(path.join(root, manifest.css)), 'manifest css file exists');

    const module = await import(pathToFileURL(path.join(root, manifest.js)).href);
    for (const hook of Object.values(manifest.hooks ?? {})) {
        assert.equal(typeof module[hook], 'function', `hook ${hook} is exported`);
    }
});

test('HUD template has the root, button, overlay and close elements', () => {
    const template = fs.readFileSync(path.join(root, 'templates/hud.html'), 'utf8');

    for (const id of ['hud_menu_root', 'hud_menu_fab', 'hud_menu_overlay', 'hud_menu_close']) {
        assert.match(template, new RegExp(`id="${id}"`), `template contains #${id}`);
    }
});
