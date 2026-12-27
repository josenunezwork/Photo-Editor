# ADR 2044 — Draft ADR: Erase works from a list of every local store, and a deleted project takes its leftovers with it

Date: 2026-12-22

Status: Draft

Decided by: lane mb-erase-all on the orchestrator's brief. The orchestrator decided the single-photo rule below. This
change deletes stored data, so it needs the owner's word and an independent deletion review before it lands.

## Context

"Erase local workspace" deleted a hand-kept list of databases and said it was complete. It missed five databases, five
private folders and one family of keys, among them open photos, undo pixels and imported originals. Deleting a project
for good left its runs, prepared photos, imported originals and Ask words on the device.

## Decision

- `src/lib/platform/localStores.ts` lists every store. Erase works from it, and a test fails when code opens one that is
  not listed. Each store is erased, or kept for a reason the sign-out dialog gives.
- When in doubt the data is kept and named. Erase says it is complete only when a second look finds nothing left, the
  browser could list its databases, and no other GIMPshop window is open.
- Every window holds one shared lock and listens on one channel from start. A window told of an erase stops storing until
  it is reloaded: opening an erased database or writing a key fails there, so its run stops, autosave says the photo is
  not protected, and a brand kit or preset says it was not saved.
  Its photo, its undo steps and saving to a project go on working, and Erase reports them as left.
- A project's removal is journaled in the Library, in the transaction that deletes its row, and leaves the journal only
  when every step worked. The Library check at start finishes it, also in an empty Library. A project that is back with
  the same id and creation time is not touched, nor is one this version cannot read.
- **Decided by the owner, 2026-12-22:** deleting a project for good also deletes its runs, even one still working,
  with their prepared photos and previews. ADR 0200 leaves freeing prepared results of deleted projects to the owner.
  The code, its tests, the dialog row and the manual text are one commit, so leaving it out is one revert.
- Removing one photo does not delete its imported original: it may be the only copy, and the dialog says files stay. Its
  random name is remembered beside the project, so the permanent delete, or Erase, removes it if no saved project uses
  it. The photo's preparation goes at once, because it is worked out from the pixels.

## What is stored, and what Erase does

"Before" says whether Erase removed it before this change.

| Kind | Store | Holds | Before | Now |
| --- | --- | --- | --- | --- |
| IndexedDB | gimpshop-library, gimpshop-library-tiles | saved projects and their pixels | kept | kept |
| IndexedDB | gimpshop-recovery, gimpshop-tile-checkpoints | crash recovery | erased | erased |
| IndexedDB | gimpshop-automation-jobs, gimpshop-batch-result-previews | runs, prepared photos, previews | erased | erased |
| IndexedDB | gimpshop-automation-memory, gimpshop-agent-run-history, gimpshop-agent-project-fanout (retired) | choices, typed requests | erased | erased |
| IndexedDB | gimpshop-spatial-masks, gimpshop-generated-references | masks, reference pictures | erased | erased |
| IndexedDB | gimpshop-project-consistency, gimpshop-brand-kits, gimpshop-project-deliveries | measurements, logos, destinations | erased | erased |
| IndexedDB | gimpshop-project-prep | cutouts, brand marks | missed | erased |
| IndexedDB | gimpshop-library-grid-derivatives | photo previews | missed | erased |
| IndexedDB | gimpshop-undo-spill, gimpshop-resource-pages-* | undo and open photo pixels | missed | erased, except another open window's |
| IndexedDB | gimpshop-creative-studio, gimpshop-creative-studio-integrity | creative sessions, signing key | missed | erased |
| Library rows | recents, provider keys, saved looks and Ask context, Cloud backup choices | side tables | erased | erased |
| Private files | gimpshop-imported-originals | original photos | missed | erased, except those a saved project uses |
| Private files | gimpshop-photo-pages, gimpshop-undo-spill | open photo and undo pixels | missed | erased, except another open window's |
| Private files | batch-export-zips, recorded-export-staging | exports being zipped | missed | erased |
| Cache | gimpshop-shell:*, gimpshop-room-test:* | app files | kept, unsaid | kept, and the dialog says so |
| Cache | gimpshop-local-models-v1 | models | kept, unsaid | erased since 2026-12-27, as the large fill model is: their yes is erased too |
| Keys | gimpshop:*, gimpshop.* | preferences, Ask words, choices | erased | erased |
| Keys | gimpshop-* | markers | missed | erased |

## Consequences

- With two windows open, Erase always reports something left, and the other window's photo loses crash recovery.
- An open window holds a lock, so a browser may not keep the page ready for its Back button.
- Not covered: a desktop folder grant after a project is deleted; prepared results of a single removed photo; history
  bookmarks and color samplers, which are keyed by document; an original that a re-shot photo replaced, which stays until
  Erase; recents that another open window adds after the erase.
