# ADR draft — A project keeps its own record on the device: seven empty stores in the runs database

## Status

Proposed by the ps-contracts lane, 2026-12-17. The integrator numbers it. Guarded change: stored data.

## Context

Later work on project screens needs to know, per project, what ran, what the person opened, kept, undid and chose,
which choices are remembered, what each result was measured as, and what each run was allowed to do. Today those
facts are scattered across `localStorage` lists and job rows, or not kept at all. This change adds only the storage
shape, the row types, their decoders and the state machines. It adds no screen, no behaviour and no caller.

## Decision

1. **Seven stores.** The runs database (`gimpshop-automation-jobs`) goes from version 7 to 8 and gains seven stores
   that hold a project's own record: `projectRecord` (append-only events), `rememberedFixes`, `photoFeatures`,
   `photoLatest`, `resultEvidence`, `runBindings` and `recordMeta`. Their rows are read and written only by
   `src/lib/automation/project/record/projectRecordDb.ts`, through one transaction method on the jobs database that
   refuses any other store.
2. **Additive only.** The upgrade creates each store if it is missing and does nothing else. No existing row, store
   or index changes. An older build is refused by the version, as at every earlier bump; reloading fixes a stale tab.
3. **Local only.** The record is never uploaded and never put into text sent to a model. The hosted sync allow-list
   names none of it. Any later reader that uploads it or sends it to a model is a guarded change with its own decision.
4. **Erase.** The existing local erase deletes the whole runs database, so the record goes with it while projects,
   which live in the library database, stay. Deleting a project will delete its record rows; that is added by the
   first lane that writes any, in the same change.
5. **Install id.** A random 16-byte id per browser profile or desktop install, made on first write and kept in
   `recordMeta`. It is derived from nothing and never sent anywhere. It only tells apart events written on two devices.
6. **Who decides.** The event decoder refuses a kept result, a remembered choice turned on or off, and permission for
   a run to start by itself, from any actor but a person. A run nobody started cannot send or spend: its limits type
   has no such value, and a run binding refuses a per-run confirmation in such a run. Permission to start by itself
   is per watched folder: the event names the folder by a digest of its identity (never a path), and a run nobody
   started is refused unless its folder is the one ticked. The check fails closed: an unreadable permission row or a
   read cut short counts as no permission.
7. **One table, not two.** A remembered choice reuses the existing never-adjust table (`DENIED_ADJUSTMENT_REASONS`)
   and the existing table of allowed overrides (`RELAXABLE`, now exported) from `projectInference.ts`.
8. **Honest emptiness.** The measurement catalogue ships with no defect class claimed by any measurement, so every
   result reports every class as not checked. A class is claimed only after a measurement catches it in at least 47
   of 50 planted cases, in a later reviewed change.
9. **Key names.** Durable rows may not use a key that matches the jobs ledger's forbidden pattern (which includes
   "pixel" and "image"), so the record says `outputDigest`, `sourceRasterDigest`, `maskDigest` and `fileDigest`.
10. **Rules for every row.** Every row has `v: 1` and only required keys (a missing value is `null`). Decoders read
    exact keys; a row that does not decode is counted as unreadable, skipped, and never written over. Where a cap
    depends on a row's state, an unreadable row counts toward it. A changed row
    shape is a new `v` and a new decoder, with no database bump; a new store or index needs a bump.

## Not in this change

No behaviour, no screen, no caller of the record outside tests, no delete or eviction, and no copy of the old
`localStorage` lists (fix ledger, context events, export ledger, review holds, forget list), which stay where they are.
Reserved for later: the `sent`, `spent`, `exported` and `export-finished` events, a setting-type remembered choice,
and filled-in `detects` lists in the catalogue.

## Consequences

- After this lands the app does exactly what it did before, plus seven empty stores.
- Going back to an older build after opening the runs database in this one leaves that database unreadable to the
  older build, as after every earlier bump.
