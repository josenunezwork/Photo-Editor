# ADR 0186 — Corner Vendor Logos Across the Catalogue Flow

Status — Accepted. On 2026-12-03, the owner was asked whether `catalogue:prepare` should keep, remove or replace corner vendor logos and answered “Remove them.” This confirms [ADR 0183](0183-prepare-clean-plain-corner-vendor-marks.md) as the owner's decision.

Amended by [ADR 0191](0191-catalogue-method-removes-corner-logos.md) for Method releases and batch scoring.

## Decision

- **Prepare.** Remove a corner vendor logo when the checks establish that it sits on a plain backdrop clear of the product and reinspection finds no residual mark or overlay text. A learned logo can pass an independent template and pixel check after the primary guard refuses it. If Prepare ultimately refuses removal because the logo touches the product or the backdrop is unsuitable, leave the logo intact and keep the row held. See [prepareMarkGuard.ts](../../scripts/catalogue/prepareMarkGuard.ts) and [run.ts](../../scripts/catalogue/run.ts).
- **Fix.** Where `catalogue:fix` can safely handle a remaining logo separately, plan the frame from the product alone. Copy the original logo pixels after the photo is resampled, at native size, in the same corner and at the same pixel inset from the canvas edges. If the proposed frame would clip content kept by the old frame, including a detached caption, retain the old render and flag the row for review. Fix also flags unsafe extraction or placement for review. See [consistency.ts](../../scripts/catalogue/consistency.ts), [consistencyMarks.ts](../../scripts/catalogue/consistencyMarks.ts) and [consistencyIO.ts](../../scripts/catalogue/consistencyIO.ts).
- **Method.** On the release route, use `logos: remove` on the originals Prepare holds. Method excludes a verified corner logo from the product matte where the clearance and residual checks pass. `--catalogue-release` can retry a qualifying logo refusal once with the keep policy. Flag a released fallback with a verified logo at native size, in its original corner and inset, with unchanged ink. Hold the row if it fails those checks. Explicit keep Looks still support the smaller-frame fallback, which can scale a verified logo. See [ADR 0191](0191-catalogue-method-removes-corner-logos.md).

## Batch measurement

Count a clean removal at Prepare or Method as right. Count a verified native fallback as a release and flag it separately from clean removals. For a remaining logo in a downstream output, count resampling, a change in corner or inset, or changed ink as wrong. Apply the same checks to review fallbacks.

[ADR 0187](0187-catalogue-prepare-then-method.md) adopts Prepare followed by Method on Prepare-held
rows as the default release route and records how each release is counted.
