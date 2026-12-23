# Draft ADR mb-er-originals: every settled photo goes out, by one rule

Status: draft (lane mb-er-originals, 2026-12-22), decided by the engine round's manager under the owner's delegation.
Amends ADR 0204, ADR 0214 and ADR 0343.

## Context

A person settles a held result with **Use the Original** or **Leave Out**. ADR 0204 left delivering both to Full
Review's own export. Every other place read only the look states, so a fully settled project still held those photos
back and said they "still need you", while a destination counted the ones left out as "to export". Four places gave
four numbers for one project.

## Decision

`src/lib/library/deliverables/photoStanding.ts` answers one question about a photo: does it go out, and as what?

| Standing | When | Goes out |
| --- | --- | --- |
| result | kept, or finished by hand or with Ask | yes |
| original | Use the Original | yes, as the photo is now, named as an original |
| plain | no look and no decision | yes, as before |
| undecided | a result nobody has kept or put back | no, and counted by name |
| left out | Leave Out | never |

- The band and its one-click Export, the export sheet, Destinations and their checks, the project's strip and the hub's
  cards all read it. An answer counts only while the photo is still the one the person answered about (ADR 0204).
- **Leave Out never goes in an export of the project's photos**: not under "All photos", not in a selection, and no
  destination's Include brings it back. A selection of nothing but photos left out says so. Leave Out wins over an
  earlier Keep, because a Keep changes the photo and so ends any answer given before it.
- A destination has a fifth state, `held`, for a photo it would need that is still undecided. It is listed under
  "Waiting for You", not counted in "to export".
- The checks before an export (too small, another shape, unsaved, unreadable) run on originals as on any other photo.
- Words: "30 results and 6 originals", "4 left out: by your choice". The sheet's "Edited or kept photos" is now
  "Finished photos" and holds originals too. The export audit and a destination's report name originals.

## What a person will notice

A project settled and exported before this shows its originals as still to export, once. The band says why: "6 originals
you chose, not exported yet".

## Not changed

- "All photos" in the sheet still sends undecided photos if the person picks it. It warns, names them and offers to
  leave them out, as before.
- Downloading one photo from its own tile sends that photo, whatever was decided about it.

## Known gaps

- Full Review's group buttons save to their own store and not to the Fix ledger. Photos settled only there still read as
  undecided on the page. The page's own buttons and Review's one-photo menu write both.
- An export typed into Ask picks its photos by flag or selection and does not read this rule yet.
