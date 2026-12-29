# The safety copies folder carries everything of a person's work, and unsaved edits too

Status: accepted, 28 December 2026. Decided by the owner's order for this work (lane wholemove); the details by the lane.

## Why
A person who gave a computer away lost, without a word, their looks, styles, presets, brand kits and every edit not saved yet.

## What may now happen
- Once a person has chosen a folder, the app writes beside the projects one file for each computer, `Own Things/<computer>.json`,
  with looks, styles, recipes, presets, templates, colors, brush tips and brand kits, and beside it the kits' logos and each photo with
  unsaved edits as a project file. People who chose a folder earlier get this file with the next copy; the window lists it.
- Unsaved edits are recovery data, which the app never sends anywhere. This does not change that: they go only into a folder
  the person picked on a disk. The window has always said that a synced folder takes its contents along, and still does.
- Bringing back adds what is missing. A thing that is here stays unless both sides carry a time of change and the other is
  newer. What the person deleted here does not come back. Unsaved edits wait in Recovery Copies and change no photo.
- A project whose copy went on from exactly the state here takes its place when the person presses Bring Back. The older one
  goes to Recently Deleted, and only after the newer one is whole here and while none of its photos is open. If both changed, both stay.
- If the app is closed while a project is being brought back, a half project is left. Once the same copy has come back whole, that half
  goes to Recently Deleted by itself. The app notes which project it began from which copy, and forgets the note when it is whole.

## What still may not
- No key, consent, permission, folder access, account, run, conversation or export history is written into the folder.
- A recipe from the folder passes the check of an opened file, so a step only this app may write is refused. Recorded steps
  stay behind, because they need a trial on each computer.
- The app never picks a folder. In the Mac app the offer shows before there is a project, and once.

## How a store is decided
Each row of `src/lib/platform/localStores.ts` says `along`, `again` or `stays` with its reason. The type check fails without it,
and the lists on both computers are read from it.
