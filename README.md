# HUD Menu

A mobile-first UI extension for [SillyTavern](https://github.com/SillyTavern/SillyTavern). A floating button opens a full-screen HUD panel.

Work in progress: this version has the floating button and an empty HUD panel. Tracker cards are not implemented yet.

## Install

In SillyTavern: **Extensions → Install extension**, paste the repository URL:

```
https://github.com/PhucSang/HUDMenu
```

Then reload the page. Works with an unmodified SillyTavern 1.20.0+; plain ES modules, no build step, no dependencies.

## Use

- Tap the floating button to open the HUD.
- Drag the button to move it; its position is remembered.
- Close the HUD with the close button or Escape.

## Data

The extension stores only the floating button position in `extensionSettings.hud_menu`. Nothing is sent anywhere, and there is no cost. **Clean extension data** in the extension manager deletes it.
