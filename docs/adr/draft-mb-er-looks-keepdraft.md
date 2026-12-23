# Draft ADR mb-er-looks-keepdraft: a held photo keeps the picture that was made

Status: draft (lane mb-er-looks-keepdraft, 2026-12-23), decided by the engine round's manager under the owner's
delegation. Adds to ADR 0197.

## Context

A person asked to check a held photo saw only the original and a reason. The Look had often finished a picture and
thrown it away, in three places: two holds found on the finished picture returned before it became a draft
(`methodLocalRunner.ts`), a project's run dropped every held photo's draft, and a failed full-size check deleted the
stored result. In a project of 46 drawn photos, 12 were held, 5 of them had a finished picture, and none was stored.

## Decision

**A hold found on the finished picture still builds the draft, then holds.** That is `logo-residual`, `mark-overlap`,
`product-body-altered`, `adjacent-text-or-marks` and `detached-ink-islands`. The reason and the list of checks (not
measured) are what they were. The receipt also names the picture (`derived`, `outputPixelDigest` and the digests beside
them), as a receipt held by a check always has. Review reads that to show Before and After, so these holds now show it.

**The picture is stored as a held draft, a type of its own** (`ProjectMethodHeldDraft`):

- It is a picture and nothing else: at most 640 px, a review draft's size, with no source, cutout, native pixels or
  plan. A Keep or an export has nothing in it to use.
- The photo's row does not mention it. The row stays `skipped` with `needsCheck` and no `methodResult`, so Ready, the
  counts, Keep N, export and a run's stored bytes are as before.
- It is shown only while the photo is still held for the same failure receipt. `readHeldMethodDraft` answers null for
  anything else, so a photo that became Ready, or is held for a new reason, never shows an old picture.
- After a full-size check fails, the review picture that was already stored is the one kept. The fault may be too
  small to see in it. Keeping the full-size picture is a later step.

**It is written after the hold and cannot get in its way.** If there is no room, or the write fails, the photo is held
without a picture.

## Room

Held drafts live in the `methodCandidates` store under `held:<job>:<photo>`, all projects together within 256 MiB, and
with the results within the 4 GiB there already was. The oldest go first. A result always comes first: at the shared
limit, or when the device refuses a write, held pictures are dropped before a result is refused or a run pauses.

A picture of this size took 142 KB on average and 569 KB at most over 186 results from real photos. A run of 300 with
50 held therefore stores about 7 MB, and 82 MB if no picture compressed at all.

Their sizes are in a row of their own, not in the results' total. Deleting a project lowers that total only by the
results it finds in the photo rows, so held bytes counted there would never come back. The row is checked against the
stored keys whenever it is written, which also covers a project deleted by an older build.

## An older build

There is no new store, version or field. An older build does not read `held:` rows. It shows the photo as held, keeps
the Ready ones, and removes the rows with their project. It does not count them, so while it runs the store can pass
4 GiB by up to those 256 MiB.

## On the command line

`method run` writes a held picture under `needs-check/` for these holds too, as it does for a failed check. Two readers
took "no picture" to mean "never measured":

- With `--mattes`, a photo held before any check was measured is tried again. That is now read from the checks.
- A held photo in a release shows Method's draft before Prepare's, as before, so a photo with one of these holds now
  shows Method's.

## Not removed

Review still redraws a held photo's picture by running the Look again (`ProjectMethodNeedCheckGroups.tsx`), and shows
only the original after a failed full-size check. That screen belongs to the projects lanes; `readHeldMethodDraft`
replaces the redraw there.
