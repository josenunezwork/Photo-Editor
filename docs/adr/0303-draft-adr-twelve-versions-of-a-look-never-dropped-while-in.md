# ADR 0303 — Draft ADR: twelve versions of a look, never dropped while in use, and what deleting one costs

Status: draft (lane ps-m4-look-change, 2026-12-17). Decided by the lane under the owner's delegation of product and
architecture choices; the integrator numbers it.

## Context

A saved look kept at most three versions (`GENERAL_IMAGE_METHOD_LIMITS.projectVersions`). Saving a fourth dropped
the oldest version that the caller did not name as in use. `saveProvenProjectMethod` always names the versions in
use (unfinished runs, staged drafts, kept photos not undone; every version when the runs cannot be read), but
`saveProjectMethod` itself treated a missing list as "nothing is in use". Deleting a version by hand in Looks asked
only "Delete this version?", without saying what was made with it.

## Decision

1. A look keeps up to twelve saved versions. The row-count bound of `listProjectMethods` follows (20 looks x 12).
   `MAX_PROTECTED_CONTENT_DIGESTS` (64) still covers twelve versions.
2. When a save would have to drop a version and the caller gave no list of versions in use (`undefined`, as opposed
   to an empty list), the save is refused with `quota` and nothing is dropped. With a list, behaviour is unchanged;
   the version a new one was made from is still never dropped.
3. `src/ui/projects/look-versions/lookVersionUse.ts` counts, per version of one look, the kept photos (Keep not
   undone), drafts and unfinished runs, reading runs the way `readReferencedProjectMethodDigests` does. A run whose
   items cannot be read counts as running; a damaged run list reads as unknown.
4. `lookVersionCopy.ts` words the hand-delete confirmation from those counts, and the line shown after a look
   changes ("N kept photos would be redone"). `LookChangeLine.tsx` draws that line; its "Go Back to the Previous
   Look" button is a port the page may fill later. Delete is blocked only while an unfinished run uses the version.

## What deleting a version by hand does (pinned by `projectMethodKeep.deletedVersion.test.ts`)

Undo and Keep read the look from the run's own stored plan, not from the saved version row.

- (a) A photo kept with the version, then the version deleted: Undo restores it (`undone`, the document equals the
  one before Keep). The same holds when the deleted version was the look's only one.
- (b) A draft made with the version, then the version deleted, an older version still saved: Keep keeps it. With a
  newer saved version of other content, Keep refuses it (`stale-look`), exactly as it did before the delete.
- (c) Kept, undone, then the version deleted: Keep Again keeps it.

So the confirmation says "Undo works on them as before" and "The drafts can still be kept"
(`LOOK_VERSION_FACTS = { undoStillWorks: true, draftsStillKeepable: true }`). If those tests ever change, the facts
and the sentences change with them.

## Consequences

- A look with twelve versions that each carry a sample preview reads about twelve rows of roughly 25 KB each in
  `listProjectMethods` (measured in `methodLibrary.versions.test.ts` with a 20 KB preview).
- A caller of `saveProjectMethod` that does not pass a list at the limit now gets `quota` instead of a silent drop.
- No look runs differently; no stored version's content, proof or output changes.
