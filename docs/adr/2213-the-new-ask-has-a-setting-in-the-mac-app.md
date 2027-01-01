# ADR 2213 — The new Ask has a setting in the Mac app

Status: draft. Lane askswitch, 29 December 2026. The owner's words of that day: "on by default if good".
On by default since 31 December 2026: see the amendment at the end.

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

## Amendment, 31 December 2026: on for whoever never chose
Decided by the owner that day, on these numbers: of 45 wishes that nobody had tuned for, the new Ask did 20 right and today's Ask 5,
and it wrongly called 11 results done where today's Ask did so with 13. It still makes mistakes, so nothing is kept without a look.
These numbers describe the new Ask itself. They do not say what a person gets over all wishes: what this
Mac does whole never reaches the new Ask. Of 116 other wishes typed into the built app, the earlier Ask finished 55 on the Mac, and with
the new Ask on 54 of them still are. The one left had lost half of its words without a sign, and now opens the card.
The 45 wishes were done with Claude. How well another account or a model on the Mac writes programs was not measured in them.

**What may now happen**
- `NEW_ASK_BY_DEFAULT` is true. A data folder without `new-ask.json`, new or of an older version, has the new Ask on in the Mac app.
- So the app asks when Ask opens, without a press, which AI commands are on this Mac and whether somebody is signed in. That is asked of the
  commands themselves, the sign-in with the network denied. Nothing of a photo or of the person's words is in it.
- With an account there, a typed wish that this Mac does not do by itself leads to the card, and after it to the new Ask.
  What the earlier Ask does on this Mac without sending anything it still does, first and as before: every part of the sentence is
  asked about alone, and only when one would be left over, or only a question what was meant would come back, does all of it go to the
  new Ask (`wholeWishHere.ts`). Where a part could have been done here, the line, the card and the bar say so. This takes the place of
  the rule in ADR 2198 that only one simple change stays.
- With a key one wish has one sum, the one named before its first press. Each later press that can spend (Go On, Fix This, an answer, a
  thing left out) draws on it and says beforehand how much is left. When too little is left, a further sum begins only by a press under
  its own price.
- The same holds for the photos of a project: what the set on this Mac does whole is not offered to Claude, whichever door hears it first.
- The way back to the earlier Ask stands in the bar and on the card of a set, before sending and after a result; an unkept result goes
  only after a question, and that of a set stays on the grid.
- A command that says that nobody is signed in is no account. Before, being installed was enough, and with the new default such a
  person's wish would have gone to a command that can only fail (`programWriters` in `writeProgram.ts`).
- Where nobody chose a way in Power and both Claude and Codex are there, Claude writes, as Power says. Before, it was Codex, which
  was only first in a list.
- Without any account, and with only a model on this Mac, Ask beside the photo takes every sentence as before. Where it did nothing, one sentence says that a Claude plan or a
  Claude API key would let it try more; Layer ▸ Ask About Files… is there and says the same.

**What still may not happen**
- All of "What still may not happen" above holds. The default is no consent: the card comes first, and while it stands no photo is
  read for it and no model is asked; then who gets what, and each price, is said before the press that sends or pays.
- Whoever chose off stays off, and whoever chose on stays on. A file that cannot be read counts as off.
- The web version has none of it.

Older records that call the new Ask off by default describe their own day; this one counts.

**The way back**: Turn Off on the card, the setting in Preferences, and Use Earlier Ask for one wish.
