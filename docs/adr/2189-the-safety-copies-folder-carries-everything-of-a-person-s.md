# ADR 2189 — The safety copies folder carries everything of a person's work, and unsaved edits too

Status: accepted, 28 December 2026. Decided by the owner's order for this work (lane wholemove); the details by the lane.

## Why
A person who gave a computer away lost, without a word, their looks, styles, presets, brand kits and every edit not saved yet.

## What may now happen
- Once a person has chosen a folder, the app writes beside the projects one file for each computer, `Own Things/<computer>.json`,
  with looks, styles, recipes, presets, templates, colors, brush tips and brand kits, and beside it the kits' logos and each photo with
  unsaved edits as a project file. People who chose a folder earlier get this file with the next copy; the window lists it.
- Unsaved edits are recovery data, which the app never sends anywhere. This does not change that: they go only into a folder
  the person picked on a disk. The window has always said that a synced folder takes its contents along, and still does.
- Bringing back adds, and never moves anything to Recently Deleted. It changes a thing here only when that is an earlier state
  of the same thing, and the window names it under "Will change here" before the person presses Bring Back. What the person
  deleted here does not come back.
- Each copy carries the states its thing has had, so earlier and later are read from content and never from a clock.
- A project whose copy went on from exactly the state here stays the same project, with its film, pin, versions and exports. Only
  what differs is laid on it, in one write; the photo before becomes a version, and a photo the copy lacks stays. If both changed,
  the copy comes beside it as a project of its own.
- If the app is closed while a project is being brought back, the half that is left is a project like any other. The same copy
  goes on in it and adds the photos it lacks; what the person did in it meanwhile stays.
- Brand kits are added together part by part: name, colors, fonts, logos. Where both computers changed the same part, the one
  here stays and the window says so. A logo that is missing or damaged here is taken from the copy.
- Unsaved edits wait in Recovery Copies with the project photo they began from, so Save goes into that photo. They leave that list
  once the photo they were opened in is saved, has a recovery copy of its own, or is closed.
- Pins and export settings of a project go along. Holds, planned runs, watched folders, the design of calendars and what a new
  project offers at its start stay, each named in the window with its reason.

## What still may not
- No key, consent, permission, folder access, account, run, conversation or export history is written into the folder.
- A recipe from the folder passes the check of an opened file, so a step only this app may write is refused. Recorded steps
  stay behind, because they need a trial on each computer.
- The app never picks a folder. In the Mac app the offer shows before there is a project, and once.

## How a store is decided
Each row of `src/lib/platform/localStores.ts` says `along`, `again` or `stays` with its reason. The type check fails without it,
and the lists on both computers are read from it.
