# ADR 2053 — Draft ADR mb-er-originals: every settled photo goes out, by one rule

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
| left out | Leave Out | no, not under "All photos" either |

- The band and its one-click Export, the export sheet, Destinations and their checks, the project's strip, the hub's
  cards and the photo counts in Activity all read it. The ways out that do not are listed under Known gaps. An answer
  counts only while the photo is still the one the person answered about (ADR 0204).
- **The answer given last wins**, wherever it was given and whichever run it was given in: both records store when.
  The page's buttons and Review's one-photo menu save an answer in the Fix ledger and as a delivery decision; Review's
  group buttons save only the decision. `src/ui/projects/photoAnswers.ts` reads both. Review's Undo takes the answer out
  of both, so the photo waits for the person again and does not go out. While either place cannot be read, no original
  goes out: a later Leave Out could be in it.
- **A Use the Original that Review undid before this change does not count.** That Undo removed the decision and left
  the ledger record. Since the ledger began (2026-12-05), every ledger answer about a photo that its finished run held
  has had a delivery decision beside it. So a ledger record alone reads as taken back when it was given after the run
  ended and the photo still needs a check, or when the run made its result after it. The photo is held and named as
  waiting, in Full Review's own export too, and its card there no longer says "Using the original". Nothing stored is
  deleted or rewritten.
- **Two kinds of answer are in the ledger only and still count.** One is given on a Ready card, about the result it
  shows. The other is chosen in Full Review's one-photo menu while the run is still going, paused or stopped: no
  delivery decision can be saved before the run has ended, so Undo cannot have taken it back. It goes out from the
  project page and from Full Review, and the page's check strip no longer lists the photo. A Ready card's answer given
  after the run ended stops counting if the full-size pass later holds that photo: it waits again, though nobody took
  the answer back. Where an older run has a Leave Out for the photo, that reads as the reason instead.
- **A result made after the answer asks again.** When a run made a result for the photo after the person answered, and
  nobody has kept it, a Use the Original, hand fix or Ask fix no longer settles the photo: it is undecided, on its tile
  too. That holds for the run the answer was given in as well: Use a Smaller Size, Keep Size, leaving out margin text and
  Choose the Product make a result for a photo the run had held.
- **A newer run that held the photo asks again as well**, until it has an answer of its own. The records cannot tell
  "never answered there" from "answered there and undone", and an Undo must not send the photo on an older answer the
  person is not told about. Full Review of that run lists the photo as open either way.
- Leave Out always stands until the person answers again or keeps the result. In doubt a photo stays out.
- **Four exports never send a photo left out: the export sheet, the one-click Export, Full Review's own exports and
  Destinations.** Not under "All photos", not in a selection, and no destination's Include brings it back. A selection
  of nothing but photos left out says so. Leave Out wins over an earlier Keep, because a Keep changes the photo and so
  ends any answer given before it.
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
- These act on a photo the person or an agent names, whatever was decided about it: **Export** on the photo's own tile,
  an export of the photo open in the editor, and an agent's `export-documents` command.
- **Watch Folder…** writes a photo once, when it first has a new version, such as a kept result. It reads no answers.
- Full Review's **Proof Sheet…** still pictures photos that were left out, and a backup holds the whole project.

## Known gaps

These still send photos whatever was decided about them, a Leave Out too, as before this change:

- **Run Automation…** in the project's options: **Export Ready Photos…** sends every photo that has a result there, and
  **Export Copy** sends one of them.
- **Apply Recorded Steps…** in the project's options starts with the project's photos ticked. Steps that include an
  export download files for each of them.
- An export typed into Ask takes every photo, the picks or the selection.
- **Export all photos** in the editor's Project panel sends every photo of the project.
- **Make Marketplace-Ready Images…** with **Add from project** takes in every photo of the project.

The Leave Out confirmation therefore names the exports that do follow it, and not every project export.

And:

- A photo kept from one look and then left out still says "Kept" on its tile, while exports leave it out and name it.
- A Leave Out undone in Full Review before this change left the same kind of record. The photo stays out, named as left
  out, until the person answers for it again. Before this change such a photo was sent if it had been kept from another
  look.
- An original chosen before its run ended has no delivery decision, so Full Review still lists that photo under "Need
  you", with "Using the original" on its card, as before. The project page and Activity count it as settled.
- When two runs have the photo, undoing the answer given last can leave the other run's answer standing, and the photo
  goes out on it, counted as an original. That is so when the last answer was given in the older run. It is also so when
  it was given on the newer run's Ready card, about a result made before the older run's answer: the records cannot tell
  that card's cleared answer from one never given.
- With three runs, Leave Out in the newest and then Use the Original in the oldest leaves the photo waiting for the
  middle run. It is held, never sent, but only the middle run's Full Review can settle it, or a new answer in the newest.
- An answer belongs to the photo as it was when the person gave it. After Use the Original, then Keep of another run's
  result, then Leave Out of the kept photo, undoing that Keep brings back the earlier photo and its Use the Original, and
  the photo goes out as an original.
- An original chosen before its run ended counts again when a result the run made for the photo later is removed, for
  example to free space. The photo goes out on that answer.
- One history of an earlier version still sends an original: chosen in the one-photo menu before the run ended, answered
  again with a group button after it ended, and only the second answer undone. The first is still on record and was
  never taken back; that version showed it on the card and sent it from Full Review too.
- Ask's count of the run's other photos that still need the person takes any saved answer as settled, one taken back in
  an earlier version too.
