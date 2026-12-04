# ADR 0191 — Method Removes Corner Vendor Logos on the Catalogue Release Route

Status — Accepted. On 2026-12-03 the owner answered “Yes, remove too” for Method. The guard
and fallback were decided by the planning session under the owner's delegation. This amends
[ADR 0186](0186-catalogue-corner-vendor-logo-policy.md) and
[ADR 0187](0187-catalogue-prepare-then-method.md).

## Decision

Run Method with a `logos: remove` Look and `--catalogue-release` on the exact originals held by
Prepare. Method omits verified plain-backdrop corner logos from the product matte.
`clearMarkFromAlpha` checks product contact before clearing the matte, and Method checks the
rendered corner for residual ink, including at native Keep. The capability exclusion guard
(`applyCapabilityExclusionMask`) applies only to pixel-writing removals, such as Prepare's
guarded removal. It validates the mask before writing a cleaned pixel copy. See
[methodLocalSubject.ts](../../src/lib/automation/generalImage/methodLocalSubject.ts) and
[methodLocalRunner.ts](../../src/lib/automation/generalImage/methodLocalRunner.ts).

For a single structured logo refusal (`mark-overlap`, `mark-not-on-plain-background`,
`logo-uncertain` or `logo-residual`), the release runner retries once from the original with
the keep policy. If the retry passes and retains a verified logo, release it only at native
size, in the original corner and pixel inset, with unchanged ink. Flag that release as
“logo kept: removal unsafe.” Hold the row as `logo-kept-not-native` if the verified logo fails
those checks. A passing retry with no verified mark follows the ordinary keep
result. See [methodWorker.ts](../../scripts/catalogue/methodWorker.ts).

Count a clean removal at either release stage as right and report verified native fallbacks
separately. Count each photo once at the stage that releases it. Follow the
[catalogue batch runbook](../manual/catalogue.md) for the commands and receipt fields.
