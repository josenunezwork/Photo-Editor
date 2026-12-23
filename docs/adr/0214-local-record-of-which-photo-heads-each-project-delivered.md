# ADR 0214 — Local record of which photo heads each project delivered

Status — Draft. Decided in lane cx/deliveryledger under the owner's delegation; the integrator numbers it.
Builds on the pmreceipt draft (local export receipts).

## Decision

When a project export settles, the photos it is known to have delivered are recorded on this device
with a short hash of each photo's head identity at the moment the export started. Project Detail
compares the current photos with that record and shows one row: the newest export's honest status
(from its receipt), how many photos changed or are new since, and **Export N Changed…**, which opens
the usual export review with those photos chosen.

The hash covers only non-sensitive head fields: source kind, tile id and fidelity, add time and
revision, replacement epoch, version count and dimensions. The record holds the project id and
`createdAt`, the receipt id, a time, and photo id → hash. It holds no title, file or folder name,
path, handle, pixels or error text.

"Delivered" means: the folder or ZIP writer reported the photo written, or a browser-download run
completed with every photo requested or failed (then all but the failed ones). A stopped download
run records nothing, because it does not say which photos were requested; those photos keep
reading as changed, which errs toward exporting again.

**Amended 2026-12-22** (draft-mb-er-originals): originals the person chose count as changed until an export has sent
them; photos they left out never do.

**Retention:** `localStorage` key `gimpshop.projectDeliveryLedger.v1`, versioned envelope, the 24 most
recently delivered projects and at most 5,000 photos per project. A later delivery merges onto the
earlier one. A record with any field outside the schema, a path-like id or a wrong version is
dropped, never repaired. A project with the same id but a different `createdAt` reads as never
delivered. Never synced, archived or reported (kept rule 2).

## Why

Re-exporting after fixing a few photos meant tracking them by hand across hundreds of tiles or
exporting everything again. The existing receipts are scalar by design, so per-photo heads need
their own bounded store; linking by receipt id keeps one history of attempts.

## Not decided here

A guard before leaving Project Detail during an export. Project Detail has no in-app departure
guard today, and the tab-close guard belongs to the job coordinator.
