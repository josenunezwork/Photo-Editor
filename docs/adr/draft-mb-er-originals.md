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

- The band and its one-click Export, the export sheet, Destinations and their checks, the project's strip, the hub's
  cards and the photo counts in Activity all read it. An answer counts only while the photo is still the one the person
  answered about (ADR 0204).
- **The answer given last wins**, wherever it was given and whichever run it was given in: both records store when.
  The page's buttons and Review's one-photo menu save an answer in the Fix ledger and as a delivery decision; Review's
  group buttons save only the decision. `src/ui/projects/photoAnswers.ts` reads both. Review's Undo takes the answer out
  of both, so the photo waits for the person again and does not go out. While either place cannot be read, no original
  goes out: a later Leave Out could be in it.
- **A Use the Original that Review undid before this change does not count.** That Undo removed the decision and left
  the ledger record. Since the ledger began (2026-12-05) the page and Review have saved every answer about a photo that
  its finished run held in both places, so a ledger record alone, on a photo its run still marks as needing a check,
  reads as taken back. The photo is held and named as waiting, in Full Review's own export too. Nothing stored is deleted or rewritten.
  A Ready card's answer is in the ledger only, and still counts.
- **A result made after the answer asks again.** When another run made a result for the photo after the person answered,
  and nobody has kept it, a Use the Original, hand fix or Ask fix no longer settles the photo: it is undecided, on its
  tile too.
- **A newer run that held the photo asks again as well**, until it has an answer of its own. The records cannot tell
  "never answered there" from "answered there and undone", and an Undo must not send the photo on an older answer the
  person is not told about. Full Review of that run lists the photo as open either way.
- Leave Out always stands until the person answers again or keeps the result. In doubt a photo stays out.
- **Leave Out never goes in an export made from the project page or Full Review**: not under "All photos", not in a
  selection, and no destination's Include brings it back. A selection of nothing but photos left out says so. Leave Out
  wins over an earlier Keep, because a Keep changes the photo and so ends any answer given before it.
- A destination has a fifth state, `held`, for a photo it would need that is still undecided. It is listed under
  "Waiting for You", not counted in "to export".
- The checks before an export (too small, another shape, unsaved, unreadable) run on originals as on any other photo.
- Words: "30 results and 6 originals", "4 left out: by your choice". The sheet's "Edited or kept photos" is now
  "Finished photos" and holds originals too. The export audit and a destination's report name originals.

## What a person will notice

A project settled and exported before this shows its originals as still to export, once. The band says why: "6 originals
you chose, not exported yet".

An original undone in Full Review before this waits for an answer again, as Full Review already listed it.

## Not changed

- "All photos" in the sheet still sends undecided photos if the person picks it. It warns, names them and offers to
  leave them out, as before.
- Downloading one photo from its own tile sends that photo, whatever was decided about it.

## Known gaps

These still send a photo whatever was decided about it, a Leave Out too:

- An export typed into Ask picks its photos by flag or selection.
- **Export all photos** in the editor's Project panel sends every photo of the project.
- **Make Marketplace-Ready Images…** with **Add from project** takes in every photo of the project.

And:

- A photo kept from one look and then left out still says "Kept" on its tile, while exports leave it out and name it.
- Use the Original chosen in Review's one-photo menu while the run is still going, paused or stopped, or while another
  tab is changing the photo, is saved in the ledger only. It reads like one taken back: the photo waits until the person
  answers again once the run has ended. It was held back before this change too.
- A Leave Out undone in Full Review before this change left the same kind of record. The photo stays out, named as left
  out, until the person answers for it again.
- Undoing the answer given last in an older run leaves the newer run's own answer standing.
