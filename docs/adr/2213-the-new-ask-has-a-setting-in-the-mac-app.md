# ADR 2213 — The new Ask has a setting in the Mac app

Status: draft. Lane askswitch, 29 December 2026. The owner's words of that day: "on by default if good".

## What may now happen
- **The page can turn it on and off.** Until now only `--program-box` could (draft-codebox.md). Preferences ▸ Ask ▸ New Ask, in the
  Mac app alone, calls `programBox.choose` on a person's click. `--program-box` still turns it on for one start, for tests.
- The main process keeps the choice in `new-ask.json` in the app's data folder and asks it before it opens the box.
- Whoever never chose gets the default, `NEW_ASK_BY_DEFAULT` in `desktop/src/newAskChoice.ts`. Whoever chose off stays off when the
  default changes. A file that cannot be read counts as off, because it may have said so.
- Before the first use one card says what is new. While it stands there no photo is read
  for it and no model is asked. With the setting on, Ask does ask the engine on this Mac whether it has a Claude; nothing leaves the Mac for that.

## What still may not happen
- No agent, recipe, MCP tool or command line can turn it on or press Send: there is no command id.
- On changes no consent. What is sent, and each price, is still said before the press that sends or pays.
- The web has no box, so it has no setting.

## Off in the middle of something
Off takes the ways in away at once: the menu item, the door under a reply, and the sentence that makes a set. What was begun may end,
because a stopped job would lose work that is perhaps paid. So the box serves the page that was open when it went off, and not the
next one. Preferences asks first when something is not kept: work in the bar and a set stay where they are until they are kept or
closed. Files of a bar that is gone can be reached only with the setting on, and the question says so.

## Turned down
- **The choice in the page's own storage.** The main process could not check it, and "erase everything" would turn an off into the default.
- **A restart for each change.** It would lose the drafts that the setting must not touch.
