# ADR 0204 — A person's fix is a recorded resolution that every later screen reads

- Status: Draft, decided under the owner's delegation
- Date: 2026-12-05

## Context

After a catalogue run, a person often fixes one photo themselves. The fix saves a new head, so the
saved look ledgers no longer match it: the photo reads as untouched, waits for the look again (the
default run scope would put the look over the fix), and drops out of the kept-look export without
being named.

## Decision

- A per-project **Fix ledger** lives on the device under a new localStorage key
  (`gimpshop.projectMethodFixes.v1:<project id>:<created at>`). Each record names the run result
  (job id, ordinal, photo id), the kind (`by-hand`, `ask`, `original`, `left-out`), the head the
  run recorded, the head the photo had when the fix finished, and a time. It stores no pixels,
  names, paths or file handles, and it never leaves the device. The envelope is strict
  (`{ v: 1, fixes }`, exact keys), bounded (1,000 records, 1 MB of text; the oldest records go
  first), and fails closed: a malformed or oversized envelope reads as no fixes and is never
  overwritten.
- A fix is valid only while the photo keeps the head it had when the fix finished. A later save,
  restore or replacement makes the photo unresolved again.
- A fix is not a Keep. It writes no History and never counts as kept. A new look state `fixed`
  ranks above `ready` and `needs-check` and below `kept`
  (`projectMethodFixedPhotos.ts#resolveFixedLookStates`).
- Fixed photos leave the waiting photos, so neither the strip's "Apply to N photos" nor the run
  dialog's new or waiting scope covers them again.
- The kept-look export offers photos fixed by hand or with Ask, on by default, after the kept
  photos. If the person turns them off, the left-out line names them. Use the original and Leave it
  out are delivered by the Review group decisions, so the export does not add them.
  **Amended 2026-12-22** (draft-mb-er-originals): the project page's export sheet and one-click Export, Full Review's own
  exports and Destinations send Use the original and never send Leave it out. That draft lists the ways out, some of
  them in the project's options, that do not read either yet.
- A project with no fixes reads, scopes and exports exactly as before: every reader returns its
  input unchanged when there are no valid fixes.
- The overlay sits beside `projectMethodCoverage.ts` rather than inside it, so the saved-Look
  implementation digest does not change.

## Consequences

- One localStorage read per project screen and per project card, the same size class as the Hold
  store.
- Grid pills, filters and the audit CSV still show the old states until they read
  `resolvedStates`; the Fix menu that records fixes is separate work.
