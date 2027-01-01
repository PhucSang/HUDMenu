# HUD Menu

A mobile-first UI extension for [SillyTavern](https://github.com/SillyTavern/SillyTavern) (tested with 1.20.x). It adds a draggable floating button that opens a full-screen HUD: horizontal tabs with cards that show values your AI is asked to track — HP, mood, location, inner thoughts, whatever you define.

- **Read-only main page** — cards only, so accidental taps can't change anything. Editing happens in a separate Settings page, and card arrangement only changes in an explicit *Customize layout* mode.
- **Profiles** — every profile is a save file for a whole HUD Menu: its own tabs, trackers and card layout. Switch between profiles from Settings, create, rename, copy or delete them, and link one or more character cards to a profile so it is selected automatically when you chat with that character.
- **You define the trackers** — each profile holds its own tabs and trackers, each with a name, a prompt, a data type, and an optional icon.
- **Five data types** — **Text** (free-form text of any length), **Value** (a single number — integer or decimal — with an optional display unit), **List** (a collapsible list of entries such as quests, each with a title and details you expand by tapping), **Progress bar** (one or more bars for a single value, or one card per subject with a fixed list of names or subjects discovered from the story), or **Group** (several related trackers — Text, Value, List or Progress bar — bundled into one card with a single shared prompt).
- **Hidden JSON contract** — every AI reply ends with an invisible fenced JSON block that SillyTavern never shows in chat. The HUD parses it and updates the cards.
- **Two tracking methods** — **Default**: the roleplay AI writes that JSON block itself. **Custom API**: your own tracker agent AI (any OpenAI-compatible endpoint) reads the newest messages and the current values after each reply, calculates the update and writes the block into that reply — with an editable system prompt, a configurable scan depth and per-endpoint model selection.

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

### Profiles

Settings → **Profile** has a dropdown to choose the active profile and four buttons next to it:

- **Create** (+) adds a new blank profile (`New Profile 1`, `New Profile 2`, …) with no tabs or trackers and selects it.
- **Rename** (pen) renames the selected profile.
- **Copy** (copy) duplicates the selected profile — every tab, tracker and saved card layout is copied — into a new profile named `<name> Copy (1)`, `<name> Copy (2)`, … (the first free number, so names never collide).
- **Delete** (trash) asks for confirmation and removes the selected profile. If it was the only profile, a blank profile takes its place (named `New Profile 1`, or the next free number), so there is always at least one profile.

Each profile's tabs, trackers and layout are independent: switching the dropdown changes the HUD, the layout and the prompt sent to the AI. Settings from older versions (before profiles) are moved into a profile named **Default** automatically.

**Export / Import profile**: the **Export profile** button below the dropdown downloads the selected profile as a JSON file (`hud-menu-profile-<name>.json`). The file contains the profile's name, tabs, trackers, layouts and character links (avatars/names only), plus a copy of every uploaded icon and background image as base64 inside `files`, so the export still works on another device or browser where those images do not exist. **Import profile** opens a file picker for such a JSON file: embedded images are uploaded again to your SillyTavern user files and re-linked, the profile is added as a new profile and selected. If a profile with the same name already exists, the imported one is named `<name> (Imported)` (then `(Imported 2)`, …). Character links that are already used by another profile are skipped, because a character card can belong to only one profile. Invalid, empty or oversized (over 25 MB) files show an error under the buttons and change nothing. A raw profile JSON (`{ "name", "tabs" }`) without the `hud-menu-profile` wrapper is also accepted.

**Linked characters**: tap **Link characters** under the profile dropdown to open a searchable list of your SillyTavern character cards and tick any that should use this profile — for example, your RPG card with HP/MP trackers or a slice-of-life card with a different layout. Linked cards appear as chips with an avatar and an × button to unlink them. A character card can be linked to one profile at a time: ticking it for another profile moves the link there. When you open a chat with a linked character, that profile is selected automatically (HUD, layout and the prompt sent to the AI switch with it). Unlinked characters and group chats leave the current profile as it is. Links follow the character's avatar file, so renaming the card keeps the link; copying or creating a profile does not copy its links.

### Tabs and trackers

A **tab** has a name, an optional emoji, and an optional background image (set in the tab editor, with its own opacity). A **tracker** has:

| Field | Notes |
| --- | --- |
| Name | Also used to suggest the JSON key (editable under *Advanced*) |
| Prompt | What to track, how values change, and how long/format text should be; `{{char}}` and `{{user}}` macros work |
| Data type | `Text` (one text value), `Value` (a single number with an optional display unit), `List` (a collapsible list of entries with a title and detail fields, e.g. quests), `Progress bar` (one or more bars with label, min, max and color), `Group` (a bundle of Text, Value, List and Progress bar items sharing one card and prompt) or `Image` (a decorative picture block, not sent to the AI) |
| Icon | Emoji, or an uploaded image. Uploading opens a crop box (square with rounded corners for the **Default** avatar style, or a circle for the **Circle** style) and stores the cropped 128×128 PNG in your SillyTavern user files (each field of a List tracker, each Group item and each List item field inside a Group can also have its own icon) |
| Font size | 25%, 50%, 75%, 85%, 100%, 115%, 130%, 150%, 175% or 200% (100% is normal). Scales all text inside this tracker card without changing the layout or prompt. In a Group, each item can set its own Font size as well. Image blocks have no text, so no font size |
| Horizontal scrollbar | Off by default — text wraps and bars fit inside the card. Tick **Horizontal scrollbar** to keep text lines and bars at their full width and scroll the card sideways |
| Background image | Optional, with its own opacity slider: **None**, **Whole card** (one image behind the entire tracker card), or **Title & content** (one image for the tracker title bar and another for the content area, each with its own opacity) |
| Change scan depth | 2–50 (default 2). How many recent AI replies the change indicator compares: 2 compares the newest reply with the one before it, 3 compares with the reply two replies back, and so on. Used by Text, Progress bar and Value trackers; List trackers don't show change indicators |

Enable switches decide which trackers are actually sent to the AI; disabled ones stay configured but are excluded from the prompt and hidden from the HUD.

Every editable list in the tracker editor — the entry fields of a List tracker (including List items inside a Group), the bars of a Progress bar tracker and the items of a Group — has **↑ / ↓** arrow buttons on each row to move that row up or down. The order is saved as the order shown on the HUD and, for group items, the order of the keys in the group schema and card. The first row's ↑ and the last row's ↓ are disabled, and the arrows are hidden while the list has only one row. (Legacy multi-field Text trackers keep their reorder arrows in the Legacy fields section.)

**Font size** scales the text inside a tracker card (title, values, labels, list entries and deltas) without changing the card's layout size or the AI prompt. 100% is the normal size; the selector offers 25%, 50%, 75%, 85%, 100%, 115%, 130%, 150%, 175% and 200%. For a **Group**, the group's own Font size sets the card size and is inherited by every item, while each item's **Font size** selector can override it — leave the item on **Default (same as group)** to follow the group, or pick a percentage for that item alone.

The tracker editor's **Icon** section also has an **Avatar style** switch: **Default** uses the rounded-square icon frame, while **Circle** frames the tracker icon as a round avatar in cards and lists. The crop box follows whichever style is selected when you upload an image.

**Background images** are chosen in the **Background image** section of the tracker editor or tab editor. Each image can be uploaded, removed and faded with an **Opacity** slider (0–100%). Uploading a background opens a crop box shaped to the current target: the tracker card's current layout size for **Whole card**, the title bar size for **Title & content → Title**, the content area size for **Title & content → Content**, and the tab button size for a tab. The cropped PNG keeps the box's aspect ratio (rendered at the screen's pixel ratio, 2×–4×, longest side capped at 2048 px, so it stays sharp on high-DPI phones) and is stored in SillyTavern's user files like icons. If you resize a tracker card after adding a background, the existing image stretches to cover the new box — upload and crop it again to refit it precisely. In **Title & content** mode, the title bar (tracker name and icon) and the content area each get their own image and opacity, so the two parts can have completely different backgrounds; both images fill the whole card width edge to edge — the title image covers the top block from the top edge, the content image covers the rest down to the bottom edge. Images are visual only — they don't affect card layout or the AI prompt, and switching between **Whole card** and **Title & content** keeps the images you already chose.

### Text trackers

A **Text** tracker stores one text value with no length limit — use it for a short value like a mood, a paragraph of inner thoughts, or anything else. The prompt decides what to write and how long it should be. For real numbers, use a **Value** tracker instead so calculations and change indicators are reliable. Tick **Show change (↑/↓)** in the tracker editor to show a green ↑ or red ↓ with the amount changed since an earlier AI reply (the badge appears when the text is numeric and changed).

To track several text values in one card, use a **Group** tracker with several **Text** items — each item has its own name, font size and Show change option. Text trackers saved by older versions with multiple fields still load and display as labelled rows; the tracker editor shows a **Legacy fields** section for them (existing fields can still be edited, reordered or removed), but **+ Add field** is gone from Text trackers so new fields can no longer be added.

### Value trackers (numbers with an optional unit)

A **Value** tracker stores one number — integer, decimal, negative or zero — and is meant for anything you calculate with: money, ammo, reputation, weight, score. The AI is told to return **only a plain JSON number** (no unit, currency symbol, commas or text), so the value is parsed as a real number and the change indicator (`Show change (↑/↓)`) works reliably:

````
```hud-menu
{"money": 125.5, "reputation": -3, "ammo": 0}
```
````

- **Unit (optional)** in the tracker editor: type any short text (up to 24 characters), e.g. `$`, `%`, `km` or `gold`. The HUD appends it after the number when displaying, e.g. `125.5 gold`. The AI never sees or returns this unit — it always outputs only the number, and the unit is purely a display suffix.
- **Show change (↑/↓)** shows a green ↑ or red ↓ with the amount changed since an earlier AI reply, using the same **Change scan depth** as other trackers. Decimals are kept (the badge rounds to at most 6 decimal places for display, and the value card shows the number without the 2-decimal rounding used by bars).
- Parsing is strict about being numeric: JSON numbers and numeric strings like `"12.5"` are accepted; values like `"$12"`, `"12 gold"`, `true`, `null`, arrays or objects are rejected as invalid and the previous value is kept with a warning. A missing value falls back to an earlier reply the same way other trackers do.
- Numbers are shown with thousands separators (e.g. `1,250.75`); use the prompt for rounding rules if you don't want long decimals.

### List trackers (collapsible summary entries)

A **List** tracker shows many entries as a compact list — for example a quest log, a to-do list, inventory notes or a running log. Each entry is a summary row with a title; tap the title to expand the remaining fields (details), tap again to collapse. Entries are collapsed by default, and an entry you opened stays open when the HUD refreshes as long as its title is still there.

Configure it in the tracker editor:

- **Entry fields** defaults to two fields: **Title** (shown in the summary row) and **Detail** (shown when expanded). Add more fields with **+ Add field**, rename them, or give the title and detail fields their own emoji/uploaded icon. The first field is always the summary title; the rest are the expandable details.
- The prompt is shared by the whole list. Ideas to include: when a quest starts, changes or finishes, whether finished entries should be removed, and how long details should be.

The AI returns one JSON array of entry objects using the field keys, and may return as many entries as it wants (up to 50 are shown):

````
```hud-menu
{"quests": [{"title": "Find the key", "detail": "The blacksmith lost it near the market."}, {"title": "Talk to the elder", "detail": "Ask about the ruins."}]}
```
````

If a reply omits the list, the HUD keeps the previous entries and shows a warning; an empty array `[]` is a valid “no entries” result. To reduce breakage when the AI formats the result differently, the HUD also reads an object keyed by entry title (`{"Find the key": "The blacksmith lost it."}`), a single entry object (`{"title": "Find the key", "detail": "..."}`), an array of plain strings (each becomes a title) and common field aliases such as `name`/`description`/`content`; fields are matched by key or filled in order. List fields don't support Change indicators.

### Progress bar trackers

A **Progress bar** tracker draws one or more bars. It can track a single thing (Hunger, Money, or a small group of stats like HP + MP) or many subjects (a *Bond Level* tracker where every character has a **Bond** bar plus **Spark** and **Grudge** bars):

- **Bars**: add one or more bars; each has a label, min, max and color. The first bar is the main bar, extra bars are drawn under it. Tick **Show change (↑/↓)** on any bar or text field to display how much that value changed since an earlier AI reply (see [Change indicators](#change-indicators)).
- **Subjects**:
  - *Single*: no subjects — one value (or one object of bars when there are several bars) for the whole tracker. The AI returns a plain number for a one-bar tracker, or an object keyed by bar keys for a multi-bar tracker.
  - *Fixed names*: type the list (e.g. `Max, Laura, Sam`). Only those subjects are tracked and they are always listed, in that order, even before the AI reports them (bars show `—`).
  - *From story*: no list needed — the AI adds subjects as they appear in the story. Each subject gets its own card. Two optional limits:
    - **Max subjects**: keep only the N most recently seen subjects (leave empty for no limit).
    - **Keep for**: drop a subject after N AI replies without it (leave empty to always keep every subject that has appeared).
    Each reply's subjects show the values from the newest reply that mentioned them.

Trackers are configured by a single **Prompt** field: write the tracking rules there, e.g. *"Spark rises when X happens. When Spark reaches 10, reset Spark to 0 and add 1 to Bond. When Grudge reaches 10, reset Grudge to 0 and subtract 1 from Bond."* The HUD only displays the numbers the AI reports and clamps bar widths to min/max.

Examples:

````
```hud-menu
{"hunger": 45, "stats": {"hp": 70, "mp": 20}, "bond_level": {"Max": {"bond": 5, "spark": 3, "grudge": 0}, "Laura": {"bond": 2, "spark": 10, "grudge": 0}}}
```
````

### Group trackers

A **Group** bundles several related trackers of different types into **one card** with **one shared prompt**. For example, a character card can show a name and status as text, gold as a Value, quests as a List and HP and MP as bars in the same block:

```
Max Henderson
  Name     Max Henderson
  Gold     125.5 gp   ↑ +25.5
  Quests   Find the key ▸ / Open the gate ▸
  HP       80 / 100
  MP       30 / 50
  Status   healthy
```

Configure it in the tracker editor:

- **Name** is the title of the group card.
- **Prompt** describes the whole group — what each item is and how the values change.
- Data type **Group** shows a **Group items** list that starts with one dropdown reading **Choose Data Type**. Press **+ Add item** to add more dropdowns. Each dropdown offers **Text**, **Value**, **List**, **Progress bar** or **Image**, and picking one opens that type's settings for the item. Every item except **Image** also has an **Icon (optional)** row (emoji, or upload/crop a square 128px image shown to the left of the item name on the HUD) and a **Font size** selector — leave it on **Default (same as group)** to follow the group card's Font size, or pick a percentage to size that item on its own:
  - **Text**: item name and **Show change (↑/↓)** — one text value per item, no field list.
  - **Value**: item name, an optional **Unit** (appended after the number on the HUD, e.g. `gp`) and **Show change (↑/↓)**. The AI returns only the plain number; 0, negative and decimal values all work.
  - **List**: item name, plus its own **Entry fields** list (defaults to **Title** and **Detail**; first field is the summary title, the rest expand when tapped, and each field can have its own icon).
  - **Progress bar**: item name, plus its own **Bars** and **Subjects** settings (Single, Fixed names or From story).
  - **Image**: an optional name, an uploaded picture and a **Border style** (**Normal** rounded corners or **Round** circle/oval). It is decoration only — the AI never sees it, no JSON is parsed for it and it never shows a warning. Uploading opens a crop frame shaped like the item's current block on the HUD (the exact size you resized it to in Customize layout, or the default full-width block before that) and drawn with the selected border style (rounded corners, or a circle/oval for Round), so you see how the cropped picture will look before applying it; resize the item and crop again for a perfect fit.
- Items keep their order, can be moved up or down with the **↑ / ↓** arrows in the item header and removed with the trash button, and a group can hold up to 20 items.
- Each item with a chosen data type has a small arrow button in its header to collapse its settings. A collapsed item shows a one-line summary (name, type and counts) instead of the full form; the arrow expands it again without losing anything already entered, so you can keep several items of different types compact while editing the rest.

The group is stored under its own JSON key as an object keyed by the item keys. Text items are strings (legacy multi-field Text items saved by older versions are objects of fields and still work); Value items are plain numbers (the unit is display-only); List items are arrays of entry objects using the list's field keys; Progress bar items are numbers (one bar), objects of bar keys (several bars) or objects keyed by subject names when the item uses subjects. For example:

````
```hud-menu
{"max_henderson": {"name": "Max Henderson", "gold": 125.5, "quests": [{"title": "Find the key", "detail": "Ask the blacksmith"}], "hp": 80, "mp": 30, "status": "healthy"}}
```
````

The AI is told the key, type and range of every item, and the group prompt explains the rules. Missing or invalid items keep their previous value independently and the group card shows a warning, just like other trackers.

### Image blocks

An **Image** tracker is a decorative picture block for a tab — for example a character portrait next to your stats. It has no prompt, no value, no icon, no background, no font size and no change indicator. Upload an image in the tracker editor, pick a **Border style** (**Normal** keeps the usual rounded card corners, **Round** clips it to a circle or oval), and resize the block in **Customize layout** like any card. The picture always fills the whole block edge to edge (`object-fit: cover`). Uploading opens a crop frame that matches the block's current size on the HUD — the exact size you resized it to in Customize layout — and is drawn with the selected border style (rounded corners, or a circle/oval for Round), so the crop dialog shows how the picture will actually look with that border (output rendered at the screen's pixel ratio, 2×–4×, longest side capped at 2048 px). If you resize the block later, upload and crop again to refit it precisely. Image blocks are stored in your profile and export like other images, but they are never included in the AI prompt or in the JSON block.

Older settings are migrated automatically: `text` and `prose` become **Text**; `number` with display *value* becomes **Value** (keeping its unit and Show change flag); `number` with display *bar* and `subject` trackers become **Progress bar**. For Text trackers, include units in the prompt or as part of the text value; use a Value tracker when you want a unit appended automatically.

### Change indicators

Any text field, progress bar or Value tracker (not List entries) can show how much its numeric value changed since an earlier AI reply — a green **↑ +N** when it went up and a red **↓ -N** when it went down. It's purely visual and doesn't change the prompt or what the AI sends.

- Tick **Show change (↑/↓)** in the tracker editor for a Text tracker, a bar, or a Value/Text/bar item inside a Group. Legacy multi-field Text trackers keep a checkbox on each legacy field row. The setting is stored per field/bar/item, so you can mix and match in the same card.
- Set the tracker's **Change scan depth** (2–50, default 2) to choose how far back to compare: depth 2 compares the newest AI reply with the reply before it, depth 3 compares with the reply two replies back, and so on. Each tracker has its own depth.
- The change is calculated locally from the parsed HUD values in your chat: the HUD builds the value it would show for the chat stopped before the newest reply (or replies) and subtracts it from the current value.
- The badge only appears when the value is numeric and actually changed — unchanged values, non-numeric text and replies that are too old or missing are left blank.
- If the newest reply didn't include the tracker and it fell back to an earlier value, the change shows 0 (no badge).

### Customizing the layout

Cards are placed freely on a pixel canvas. Tap **Customize layout** above the cards to rearrange the current tab:

- Drag a card to move it anywhere; it follows your finger continuously instead of snapping to cells.
- Drag the striped corner grip to resize a card freely in both width and height — as large or small as you want.
- Cards can't overlap — dropping onto another card snaps back.
- **Group cards can be arranged inside too:** in Customize layout mode, each item inside a Group card can be dragged to a new position and resized with its own corner grip. This lets you put many group items side by side (for example a two-column layout) or give important items more room. The first drag converts the Group's stacked layout to a freeform one; items can't overlap, invalid drops snap back, and the arrangement is saved per group tracker (it scales horizontally with the card width and screen size, while heights stay as you set them). **Reset** also clears Group item layouts and restores the default stacked order.
- Every card body scrolls vertically when its content is larger than the card. Horizontal scrolling is off by default so text wraps and bars fit the card; tick **Horizontal scrollbar** in a tracker's editor to let that tracker's card scroll sideways at full content width.
- Background images and their opacity are set per tracker (whole card, or title bar and content separately) and per tab in their respective editors. They are cropped to the current box size when uploaded; resizing a card afterwards stretches the existing image until you upload and crop a new one for the new size. **Image** blocks (top-level or inside a Group) crop to their exact current layout frame and show the selected border shape while cropping; round Image borders clip the picture to a circle/oval, and resizing the block stretches the image until you crop it again.
- **Reset** returns the tab to the default layout, **Done** (or `Esc`) leaves layout mode.

The layout is saved per tab in your settings, so each tab can have its own arrangement. New trackers start full-width (subject cards half-width) at sensible heights and can be moved or resized afterwards; disabled or deleted trackers don't affect the saved layout. Layouts from the older 6-column grid are converted automatically, and horizontal positions scale to different screen widths or phone rotation.

### How tracking works

HUD Menu can update its trackers in two ways. Pick the method in **Settings → Tracking**.

**Default** — the roleplay AI writes the JSON itself. Each turn, SillyTavern inserts an invisible instruction asking the AI to append a block like this to the end of every reply:

````
```hud-menu
{"hunger": 45, "mood": "curious", "thought": "I should ask about the relic."}
```
````

- The raw message keeps the block, so the AI sees its own history and stays consistent.
- The injected prompt also repeats the **Current values** read from the latest reply, so even a model that ignores its old JSON block starts from the correct numbers and only changes what the new events require.
- A display hook strips it from the chat before rendering — including while a reply is still streaming — so you never see the JSON.
- The newest reply wins; keys missing from the latest block keep their previous value and show a small warning on the card. Deleting messages, swiping, editing, or switching chats recalculates naturally.

**Custom API** — a separate tracker agent AI does the calculation instead. Right after the roleplay AI finishes a reply, the tracker agent runs:

1. It reads the tracker definitions, the current values recorded so far, and the newest chat messages (how many = **Scan depth**, default 2: the latest reply plus the message before it).
2. It asks your own OpenAI-compatible endpoint (`<URL>/chat/completions`) to calculate the updated values, using the **System prompt** you can edit (the default text is the same tracker instruction the Default method injects, plus the output format and current values, which are appended automatically; the small button restores the default text).
3. The JSON block it returns is appended to the end of that reply — exactly where the roleplay AI would have written it — and the chat is saved.

The roleplay AI instead gets a short note explaining the status block it can see in its own previous replies (use it silently for continuity, never write one itself). Everything else works as in the Default method: values live in the messages, so deleting, swiping, editing or switching chats rolls back naturally, and the HUD recalculates from the chat on every change.

Custom endpoints are managed on the **Configure API** page (Settings → Tracking → Configure API): add several OpenAI-compatible endpoints, load their model list or type a model ID, and pick the active one. Endpoint requests are sent from your device directly; if the browser is blocked (CORS), or the host needs a key, click **API Key** to save the key in SillyTavern's key manager (1.20+) — SillyTavern's server then sends the request for that host, and the key never touches HUD Menu's settings. If the tracker agent fails (bad URL, wrong key, no JSON in the reply), the reply is left untouched and a toast explains what happened; the next reply tries again.

### Notes and limitations

- The hidden block is still plain text in the message: it is visible in the **message edit box**, and inside the chat's `.jsonl` file on disk.
- Uploaded icons (tracker icons, field icons and Group item icons, including icons on Text items inside a Group), Image blocks (top-level and inside a Group) and background images (tracker card/title/content and tab backgrounds) are saved via SillyTavern's file API into your own user files (`/user/files/...`); tracker and Group item icons are cropped to a 128×128 square before upload, background images and Image blocks are cropped to their current target box aspect ratio (rendered at the screen's pixel ratio of 2×–4×, longest side ≤2048 px), and field icons are only downscaled to ≤128 px. They are deleted again when you replace or remove the image, delete the field/tracker/tab/profile that used it, or clean the extension's data (copied profiles share the same image files, so a file is only removed once no profile references it). Nothing is sent anywhere else, and no API keys are used.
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

`tests/harness/mock-api-server.mjs` is a tiny OpenAI-compatible mock endpoint (models list + chat completions returning a fixed JSON block) for trying the **Custom API** tracking method in the harness without a real provider:

```bash
node tests/harness/mock-api-server.mjs 8899
# then add http://127.0.0.1:8899/v1 as a Custom API endpoint in the harness
```
