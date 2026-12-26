# HUD Menu

A mobile-first UI extension for [SillyTavern](https://github.com/SillyTavern/SillyTavern) (tested with 1.20.x). It adds a draggable floating button that opens a full-screen HUD: horizontal tabs with cards that show values your AI is asked to track — HP, mood, location, inner thoughts, whatever you define.

- **Read-only main page** — cards only, so accidental taps can't change anything. Editing happens in a separate Settings page.
- **You define the trackers** — tabs and trackers are global (shared by every chat and character), each with a name, a prompt, a data type, and optional unit/icon.
- **Hidden JSON contract** — every AI reply ends with an invisible fenced JSON block that SillyTavern never shows in chat. The HUD parses it and updates the cards.

## Install

In SillyTavern: **Extensions → Install extension**, paste the repository URL:

```
https://github.com/PhucSang/HUDMenu
```

SillyTavern clones it as `third-party/HUDMenu`. Then reload the page. Works with an unmodified SillyTavern 1.20.0+ — including one hosted on Android/Termux, since nothing is built or bundled (plain ES modules, no dependencies).

## Using it

1. Tap the floating button (or type `/hud` in the chat input) to open the HUD.
2. First run shows an empty state — tap **Open Settings**, create a tab, then add trackers to it.
3. Go back to the main page and chat normally. After the AI's next reply the cards fill in.

**Floating button**: drag it anywhere; the position is remembered. Settings → *Floating button* can hide it (use `/hud` to open the menu while it is hidden) and reset its position.

### Tabs and trackers

A **tab** has a name and an optional emoji. A **tracker** has:

| Field | Notes |
| --- | --- |
| Name | Also used to suggest the JSON key (editable under *Advanced*) |
| Prompt | What to track; `{{char}}` and `{{user}}` macros work |
| Data type | `number`, `text` (short string) or `prose` (multi-line) |
| Display | For numbers: plain `value`, or `bar` with min / max / color |
| Unit | Optional, shown next to the value (e.g. `%`) |
| Icon | Emoji, or an uploaded image — resized to ≤128 px and stored as a file in your SillyTavern user files |

Enable switches decide which trackers are actually sent to the AI; disabled ones stay configured but are excluded from the prompt and hidden from the HUD.

### How tracking works

Each turn, SillyTavern inserts an invisible instruction asking the AI to append a block like this to the end of every reply:

````
```hud-menu
{"hunger": 45, "mood": "curious", "thought": "I should ask about the relic."}
```
````

- The raw message keeps the block, so the AI sees its own history and stays consistent.
- A display hook strips it from the chat before rendering — including while a reply is still streaming — so you never see the JSON.
- The newest reply wins; keys missing from the latest block keep their previous value and show a small warning on the card. Deleting messages, swiping, editing, or switching chats recalculates naturally.

### Notes and limitations

- The hidden block is still plain text in the message: it is visible in the **message edit box**, and inside the chat's `.jsonl` file on disk.
- Uploaded icons are saved via SillyTavern's file API into your own user files (`/user/files/...`); they are deleted again when you replace or remove the icon, or clean the extension's data. Nothing is sent anywhere else, and no API keys are used.
- All tracker/tab configuration lives in SillyTavern's own settings store (`extensionSettings.hud_menu`) and is saved with your normal settings.
- Disabling the extension removes the button, the prompt and the UI. The display hook itself can only be dropped by reloading the page (SillyTavern reloads when extensions are toggled).

## Development

```bash
npm test          # unit tests (node --test)
npm run check     # syntax check of every module
```

`tests/harness/` contains a standalone browser harness that mocks SillyTavern's context:

```bash
node tests/harness/serve.mjs 8765
# then open http://127.0.0.1:8765/tests/harness/index.html
```
