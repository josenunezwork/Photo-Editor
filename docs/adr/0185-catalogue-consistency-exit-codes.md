# ADR 0185 — Exit Codes and Summary Counts for Catalogue Consistency and Fix

Status — Accepted. Decided by Carbon under the owner's delegation on 2026-12-03. Refines the exit-status contract of [ADR 0132](0132-local-catalogue-consistency-candidates.md) while keeping [ADR 0155](0155-catalogue-tone-within-product-groups.md) and commit `8db159c58` intact.

## Decision

`catalogue:consistency` and `catalogue:fix` keep the repository's three exit codes (`0`, `2`, `1`), but separate **operation coverage** (`corrected-fully` vs `corrected-partly` in `manifest.json`) from **whether a person must inspect a photo** (`exit 0` vs `exit 2`, `needsReview` in the `stdout` summary JSON, and `completed` vs `review` in `triage.json`):

- **Exit `0` (all done):** Every input photo succeeded without a per-photo error, skipped candidate, unverified content-bound view approval, or candidate requiring human inspection. Clean studio candidates that met target background, framing, and size while keeping white balance and/or subject exposure at identity solely for lack of cast, peer, or folder-product evidence (`toneKept`) exit **`0`**.
- **Exit `2` (done with photos a person should look at):** The batch completed and wrote its JSON summary, report or manifest, contact sheet, and triage artifacts, and at least one row failed/skipped output or requires human review (`errors > 0 || unverifiedViews > 0` in `catalogue:consistency`; `skipped > 0 || needsReview > 0` in `catalogue:fix`). `--on-error report-and-continue` overrides exit `2` to `0`; `--on-error fail` and the default exit `2`.
- **Exit `1` (something broke):** Invalid CLI arguments, missing input, symlink/escaping/held-out path refusal, occupied non-resumed destination, invalid or changed unapproved report, hardware-tone clipping failure, or fatal worker/I/O error (`stderr`, never overridden by `--on-error`).

`correct()` in [consistency.ts](../../scripts/catalogue/consistency.ts) and per-row records in `manifest.json` (`catalogue-consistency-fix-v1`) do **not** change what counts as `corrected-fully` and do **not** drop reasons from `withheld`: any candidate with an unapplied correction stage stays `status: 'corrected-partly'` with its full `withheld` list, including `TONE_KEPT_FOLDER_UNVERIFIED` from `8db159c58`.

## Reason

Before this decision, `catalogue:fix` exited `2` whenever `result.partial > 0`, and fix triage marked every `corrected-partly` row as `'review'`. That put all 97 candidates in review on the owner's saved catalogue batch. The new rule marks 86 as complete with tone kept and 11 for review, including six exposure clamps, five retained room backgrounds, and one border-touching frame. Some reasons occur on the same row. The mixed batch still exits `2`, and all 97 candidates retain their prior PNG bytes and manifest row data.

Counting evidence-only tone abstentions as `corrected-fully` by removing them from `row.withheld` was rejected because it would reverse commit `8db159c58` (`Report withheld exposure for clipped folder targets`), claim in `manifest.json` that all five stages ran when folder exposure was withheld, and conceal unconfirmed multi-view folders. Adding a fourth exit code (such as `3`) was rejected because sibling pipelines (`scripts/method.ts`, `catalogue:prepare`, `graphics:pack`) standardize on `0` (proceed), `2` (inspect exceptions/triage), and `1` (abort), while the single-line JSON summary already printed to `stdout` can report exact `toneKept` and `unverifiedFolders` counts without breaking exit-code callers. This also aligns `catalogue:fix` with `catalogue:prepare` (`scripts/catalogue/run.ts:450`), where tone-evidence abstentions are already recorded as non-blocking (`blocking: false`).

## Exact Behaviour

### Closed evidence-only tone set

Define `WB_KEPT_NO_REFERENCE = 'White balance unchanged: no neutral source or set reference'` in [consistency.ts](../../scripts/catalogue/consistency.ts) alongside `CLIPPED_BACKDROP`, `TONE_KEPT_NO_PEERS`, and `TONE_KEPT_FOLDER_UNVERIFIED`, and define the closed set:

```ts
EVIDENCE_ONLY_TONE_REASONS = new Set([
  CLIPPED_BACKDROP,
  WB_KEPT_NO_REFERENCE,
  TONE_KEPT_NO_PEERS,
  TONE_KEPT_FOLDER_UNVERIFIED,
]);
```

Any other `withheld` string — existing or added later — fails closed into `needsReview`.

### Which rows count

1. **`catalogue:consistency` (`reportCatalogue`):**
   - `errors`: rows with `row.error !== null` (decode/worker failure or `source-changed-after-analysis` on a content-bound comparable-view approval).
   - `unverifiedViews`: rows with `row.error === null` and `row.comparableViewApproval !== undefined && row.comparableViewApproval.status !== 'verified'` (such as `missing-digest` or `source-mismatch`).
   - `unverifiedFolders`: entries in `sets` where `exposureReason === TONE_KEPT_FOLDER_UNVERIFIED` (informational; does not trigger exit `2`).
   - Source measurement `flags` (size, aspect, margin, cast, exposure differences, and `*-unmeasurable` notes) remain diagnostic inputs to `fix` and do not trigger exit `2`.
   - **Exit code:** `2` when `(errors > 0 || unverifiedViews > 0) && onError !== 'report-and-continue'`, else `0` (`1` on usage/setup/fatal failure).

2. **`catalogue:fix --report` (`fixCatalogue`):**
   - `skipped`: rows with `output === null` (decode/worker failure, stale content-bound source, or empty source alpha; `triage.json` status `'failed'` or `'abstained'`). Counts toward exit `2`.
   - `needsReview`: rows with `output !== null` where `rowNeedsReview` is `true` (`triage.json` status `'review'`). Counts toward exit `2`:
     - When `report.toneAnchors` is present (`--tone-anchors=hardware`): `Boolean(row.anchorAdjustment?.abstainReason || row.anchorAdjustment?.conflictFlags.length || (row.comparableViewApproval && row.comparableViewApproval.status !== 'verified'))` (matching `exceptions.json` plus unverified view approvals).
     - Otherwise (standard layout + tone mode): **any** of:
       1. `!result.grades?.background.applied || !backgroundMatches(result, report.spec)` (retained original background in `bounds-and-tone` or `tone-and-size-only`);
       2. `!result.grades?.framing.applied || !result.grades?.size.applied` (border-touching full-frame fallback or unapplied crop/size);
       3. `result.withheld.some(reason => !EVIDENCE_ONLY_TONE_REASONS.has(reason))` (catches hero cutout/shadow withhold, hero baseline misalignment, and `±0.5 EV` / `±0.25 EV` exposure clamps);
       4. `row.comparableViewApproval !== undefined && row.comparableViewApproval.status !== 'verified'`;
       5. `afterFlags` — computed with `afterTarget = result.grades?.background.applied ? { ...target, whiteBalance: [0, 0] } : target` in both `manifest.json` and `writeBatchTriage` — contains any flag with `metric !== 'white-balance-unmeasurable' && metric !== 'exposure-unmeasurable'`.
   - `toneKept`: rows with `output !== null`, `result.status === 'corrected-partly'`, and `!rowNeedsReview` (`triage.json` status `'completed'`; does **not** trigger exit `2`).
   - `fully` (`result.status === 'corrected-fully'`), `partial` (`result.status === 'corrected-partly'`), `fixed` (`output !== null`), and top-level `withheld` (`=== skipped`) keep their existing definitions so existing JSON consumers stay compatible.

### Summary JSON on `stdout`

- **`catalogue:consistency`:**
  `{ images, sets, flags, errors, unverifiedViews, unverifiedFolders, out, ...(comparableViews ? { comparableViews } : {}) }`
- **`catalogue:fix --report`:**
  `{ images, fixed, fully, toneKept, needsReview, skipped, withheld, partial, backgroundConsistent, unverifiedFolders, out, ...(comparableViews ? { comparableViews } : {}) }`

## Consequences

Clean `#FFFFFF` studio sets (single-SKU, SKU-grouped, or category-folder grouped) exit `0` when every photo normalizes cleanly to target background, framing, and size, while `unverifiedFolders` and `toneKept` on `stdout` and `TONE_KEPT_FOLDER_UNVERIFIED` in `report.json` / `manifest.json` still tell a script or person when folder exposure matching abstained. Batches containing retained room scenes, border-bleeding crops, EV-clamped outliers, hero withholds, hardware-anchor abstentions, mismatched view approvals, or unreadable images exit `2` and isolate only those rows under `review` / `failed` / `abstained` in `triage.html`. Output PNG bytes are unchanged.

See [consistencyCli.ts](../../scripts/catalogue/consistencyCli.ts), [consistencyIO.ts](../../scripts/catalogue/consistencyIO.ts), [consistency.ts](../../scripts/catalogue/consistency.ts), and [the consistency manual](../manual/catalogue-consistency.md).
