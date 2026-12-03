# ADR 0187 — Prepare Then Method Is the Catalogue Release Route

Status — Accepted. Decided by the planning session under the owner's delegation on 2026-12-03,
following the verified recommendation in `b2-ranked.md` under “Owner decisions and recommendations,”
item 1.

## Decision

Use the composite from [ADR 0186](0186-catalogue-corner-vendor-logo-policy.md) for the default catalogue
batch.

1. Run `catalogue:prepare` first. It releases approved photos after removing corner vendor logos
   where the checks in [ADR 0183](0183-prepare-clean-plain-corner-vendor-marks.md) permit removal.
   The owner confirmed removal in ADR 0186.
2. Run Method with `logos: keep` on the original files for the rows Prepare holds. A remaining
   logo must satisfy ADR 0186's downstream checks and scoring for native size and corner position.
3. Leave photos held by both routes for a person to review. `catalogue:fix` remains available as
   an optional side route.

## Batch measurement

Count and charge a photo once, at the route that releases it. Attribute stage measurements to the
route that ran those stages. A photo held by both routes stays in the hold count, with no release
credit.

Follow the [catalogue batch runbook](../manual/catalogue.md) to pass the exact held sources to Method
and reconcile its receipt with Prepare's manifest.

Recurring ordering and disclaimer margin captions follow [ADR 0190](0190-catalogue-recurring-margin-captions.md).
