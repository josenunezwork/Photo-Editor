# ADR 2153 — Draft ADR: a program may read a numbered map of the photo, and select by a sum over its numbers

Date: 2026-12-27. Status: accepted; decided in the lane `photomap` on the owner's order that programs work on one place of a photo.

**Why.** A model that sees a photo names a place well and points at it badly: its outlines miss by tens of pixels. It adds and
subtracts without a mistake. So the app does the outlining, and the program says which pieces it means.

**What may now happen.**
- `editor.select.photo-map` reads the open photo on this device and answers with a list of up to 60 numbered parts: a point inside,
  the box, the size, the middle color, light, sharpness, what a part lies in and what it touches. With `picture` it also answers with
  the photo and the numbers drawn on it. It changes nothing and is no step in History. Where the object finder is on the device already,
  its things have numbers too; nothing is downloaded for this.
- `editor.select.parts` makes a selection from a sum such as `12 + 13 - 4, grow 3, soft 2`. The words are a closed list
  (`src/lib/photoMap/partExpression.ts`); anything else is refused with what to write instead. It is one step that Undo takes back.
- A stroke of the hand may name a `part` in place of an outline (`src/lib/hand/contract.ts`). Ask's own model is not given it.

**What still may not.** No code, file, address or layer can be named in a sum. The commands choose pixels and change none; whatever
then happens inside the selection goes through the commands that exist, with their confirmations. A person can make every one of these
selections by hand. The map stays on the device: it is not stored, not in the file, not in analytics, and goes to no provider. A
program that runs elsewhere gets it only as it gets any other answer of the editor.

**Numbers.** The same pixels give the same numbers. After an edit they stay with their places until the photo changes its size or
the program asks for new ones with `renew`; a sum over a map that no longer fits is refused.

**Measured.** Twenty-four jobs on one place of a photo (`scripts/agent-exam/placeTasks.ts`), done by a small model, twice each way:
13 and 15 right with the commands as they were, 21 and 20 with the map, and 12 calls for each job in place of 17. With the map the
program is also given the line about it that stands in the guide for programs; without that line many never looked for it.
