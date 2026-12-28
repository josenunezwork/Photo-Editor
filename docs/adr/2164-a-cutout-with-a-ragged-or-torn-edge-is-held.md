# ADR 2164 — A cutout with a ragged or torn edge is held

Status — draft, decided 2026-12-28 by the builder of this change under the owner's item “nothing unusable is called ready”.
Amends [ADR 2121](2121-draft-adr-an-outline-is-checked-against-the-photo-before-it.md).

## Decision

An outline that nothing else holds is asked two more things ([outlineFault.ts](../../src/lib/marketplace/outlineFault.ts)):
does a long stretch of it waver where the photo shows no clear edge (`outline-ragged`), and does a part that stands apart
have an outline as jagged as something torn out of a scene (`part-torn`)? Either one holds the photo, and the page calls
both “Ragged edge”. This is on for every Look, also on the command line, and there is no switch for it.

A photo is held for this before it is held for being too small: a smaller result would bring the same outline back.

The person has the last word. Show the Product marks the place, and “Use It Anyway” is their answer for that place. It is
stored as a place without size among the places already kept with a shown outline, so the stored form is unchanged.

What still may not happen: the check never changes an outline or a pixel, and a photo already kept stays kept.

## What follows

Saved Looks were proven without this check, so the change is declared as an `identity-change`: each saved Look is tried on
its samples once more before it runs again.

Pieces left over with a clean edge, and a stump of cord, are not found by this and are still called ready.

The check runs in the worker that runs a Look over a project. Workers are built as one file, so nothing in it can load
later: its limit goes from 410 kB to 412 kB (411.08 kB measured).
