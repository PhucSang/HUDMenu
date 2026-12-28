# HUD Menu

A mobile-first UI extension for [SillyTavern](https://github.com/SillyTavern/SillyTavern) (tested with 1.20.x). It adds a draggable floating button that opens a full-screen HUD: horizontal tabs with cards that show values your AI is asked to track — HP, mood, location, inner thoughts, whatever you define.

- **Read-only main page** — cards only, so accidental taps can't change anything. Editing happens in a separate Settings page, and card arrangement only changes in an explicit *Customize layout* mode.
- **You define the trackers** — tabs and trackers are global (shared by every chat and character), each with a name, a prompt, a data type, and optional unit/icon.
- **Progress bars per subject** — a *Subjects* tracker draws the same bars (e.g. Bond, Spark, Grudge) for every character, with a fixed list of names or subjects the AI discovers from the story.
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
| Data type | `number`, `text` (short string), `prose` (multi-line) or `subject` (progress bars per subject) |
| Display | For numbers: plain `value`, or `bar` with min / max / color |
| Unit | Optional, shown next to the value (e.g. `%`) |
| Icon | Emoji, or an uploaded image — resized to ≤128 px and stored as a file in your SillyTavern user files |

Enable switches decide which trackers are actually sent to the AI; disabled ones stay configured but are excluded from the prompt and hidden from the HUD.

### Subject trackers (progress per subject)

A **Subjects** tracker follows the same bars for many subjects — characters, factions, places — e.g. a *Bond Level* tracker where every character has a **Bond** bar plus **Spark** and **Grudge** bars:

- **Main bar**: label, min, max, color.
- **Extra bars**: any number of additional bars (label, min, max, color) drawn under the main bar.
- **Subjects**:
  - *Fixed names*: type the list (e.g. `Max, Laura, Sam`). Only those subjects are tracked and they are always listed, in that order, even before the AI reports them (bars show `—`).
  - *From story*: no list needed — the AI adds subjects as they appear in the story. A subject stays visible until it has been missing from **Keep for** (default 3) AI replies in a row, then it drops out; if it shows up again it comes back. Each reply's subjects show the values from the newest reply that mentioned them.

Every subject gets its own card, so you can put Max and Laura side by side or resize them in *Customize layout*; their positions are remembered per subject. Trackers are still configured by a single **Prompt** field: write the tracking rules there, e.g. *"Spark rises when X happens. When Spark reaches 10, reset Spark to 0 and add 1 to Bond. When Grudge reaches 10, reset Grudge to 0 and subtract 1 from Bond."* The HUD only displays the numbers the AI reports and clamps bar widths to min/max.

The AI appends subject data as a nested object:

````
```hud-menu
{"bond_level": {"Max": {"bond": 5, "spark": 3, "grudge": 0}, "Laura": {"bond": 2, "spark": 10, "grudge": 0}}}
```
````

### Customizing the layout

The main page is a 6-column grid. Tap **Customize layout** above the cards to rearrange the current tab:

- Drag a card to move it to another cell (e.g. put Money and Energy side by side).
- Drag the striped corner grip to resize a card in grid cells.
- Cards snap to the grid and can't overlap — dropping onto an occupied cell snaps back.
- **Reset** returns the tab to the default one-card-per-row layout, **Done** (or `Esc`) leaves layout mode.

The layout is saved per tab in your settings, so each tab can have its own arrangement. New trackers start full-width and can be moved or resized afterwards; disabled or deleted trackers don't affect the grid.

### How tracking works

Each turn, SillyTavern inserts an invisible instruction asking the AI to append a block like this to the end of every reply:

````
```hud-menu
{"hunger": 45, "mood": "curious", "thought": "I should ask about the relic."}
```
````

- The raw message keeps the block, so the AI sees its own history and stays consistent.
- The injected prompt also repeats the **Current values** read from the latest reply, so even a model that ignores its old JSON block starts from the correct numbers and only changes what the new events require.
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
