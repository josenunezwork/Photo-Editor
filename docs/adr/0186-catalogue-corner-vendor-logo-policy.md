# ADR 0186 — Corner Vendor Logos Across the Catalogue Flow

Status — Accepted. On 2026-12-03, the owner was asked whether `catalogue:prepare` should keep, remove or replace corner vendor logos and answered “Remove them.” This confirms [ADR 0183](0183-prepare-clean-plain-corner-vendor-marks.md) as the owner's decision.

## Decision

- **Prepare.** Remove a corner vendor logo when the checks establish that it sits on a plain backdrop clear of the product and reinspection finds no residual mark or overlay text. A learned logo can pass an independent template and pixel check after the primary guard refuses it. If Prepare ultimately refuses removal because the logo touches the product or the backdrop is unsuitable, leave the logo intact and keep the row held. See [prepareMarkGuard.ts](../../scripts/catalogue/prepareMarkGuard.ts) and [run.ts](../../scripts/catalogue/run.ts).
- **Fix.** Where `catalogue:fix` can safely handle a remaining logo separately, plan the frame from the product alone. Copy the original logo pixels after the photo is resampled, at native size, in the same corner and at the same pixel inset from the canvas edges. If the proposed frame would clip content kept by the old frame, including a detached caption, retain the old render and flag the row for review. Fix also flags unsafe extraction or placement for review. See [consistency.ts](../../scripts/catalogue/consistency.ts), [consistencyMarks.ts](../../scripts/catalogue/consistencyMarks.ts) and [consistencyIO.ts](../../scripts/catalogue/consistencyIO.ts).
- **Method.** On the keep policy, preserve a verified remaining logo as a separate layer at native size when it fits. Method holds where the mark evidence or placement is unsafe. Its existing smaller-frame fallback can scale a verified logo and is subject to the same batch scoring rule. See [methodLocalRunner.ts](../../src/lib/automation/generalImage/methodLocalRunner.ts).

## Batch measurement

Count a clean removal at Prepare as right. For a remaining logo in a downstream output, count resampling or movement as wrong. Compare the retained ink at native size and its position relative to the original corner. A review fallback is subject to the same scoring rule.

[ADR 0187](0187-catalogue-prepare-then-method.md) adopts Prepare followed by Method on Prepare-held
rows as the default release route and records how each release is counted.
