# g-reviewerpath: let the critic decide the reviewer-decided paid showdown (2026-12-09)

Lane g-reviewerpath (Opus, engine). Base `101e92cfe8`. Follows g-nearmisslive, whose live case g-nearmiss short-2 (watch,
"Remove the white charging cable") rolled a nearly clean paid draft back to a worse local draft.

## Cause ($0 replay)

The frozen critic replies of g-nearmiss short-2 and short-3 were run through the production `reviewFindingsToDoubts`
with `CALIBRATED_PRIMITIVE_CALIBRATION`, each under its draft's layer kind, then `compareLayerProgramVerdicts`:

| run | local reading (patch-inpaint) | gating | paid reading (patch-generative) | gating | compare(paid, local) |
|---|---|---|---|---|---|
| short-2 | edit-effect major x2, surface major x2 | 0 | surface major, surface minor | 2 | +2 (rolled back) |
| short-2 (repair) | edit-effect critical, seam major, surface major | 0 | same | 2 | +2 |
| short-3 | edit-effect major, surface major x2 | 0 | surface minor x2 | 2 | +2 (rolled back) |

It was not the measured doubts. `surface` clears the D4 calibration bars for patch-generative layers but not for
patch-inpaint layers, and edit-effect and seam never gate. So one critic finding gates on the paid draft and only
advises on the local draft, and the first comparison key (gating count) decided before severity was read.

## Fix

`compareReviewerDecidedPaidVerdicts` (reviewContract.ts) is used only for a paid draft sent to the reviewer after a soft
showdown loss (`reviewerDecidesPaidShowdown`). It ranks: unreviewed first, then measured (non-review) gating doubts,
then protected-detail findings, then the critic's severity weight, with the old order as tie-break. A tie still rolls
back. Every other comparison is unchanged.

Tests: `layerProgramFlow.reviewerPath.test.ts`, `reviewContract.reviewerDecided.test.ts`. They cover: short-2-shaped
verdicts, where the paid draft stands and the near-miss hook is reached; a gating protected-detail finding on the paid
draft, which rolls back; the measured-decided path and a hard loss, both unchanged. Both new tests failed before the fix.

## Live proof (default route)

Five runs. Watch photo, goal "Remove the white charging cable" (same as short-2). Planner and critic: agy
gemini-4-hydrogen-low. Image provider: Gemini through the key wrapper. Toolkit: v4-lama. Per-request cap: 450,000
micros. Lane cap: $1.00.

| run | path | paid stood? | paid review | near-miss fired? | residual box | 2nd-call cost | witness before/after | kept | spend |
|---|---|---|---|---|---|---|---|---|---|
| short-1 | reviewer-decided (no-measurable-improvement) | yes | clean | no (clean) | - | - | - | paid (READY) | $0.038019 |
| short-2 | reviewer-decided (no-measurable-improvement) | yes | clean | no (clean) | - | - | - | paid (READY) | $0.038619 |
| short-3 | reviewer-decided (no-measurable-improvement) | yes | clean | no (clean) | - | - | - | paid (READY) | $0.038199 |
| short-4 | reviewer-decided (no-measurable-improvement) | yes | clean | no (clean) | - | - | - | paid (READY) | $0.038252 |
| short-5 | measured-decided (paid won: local witness defect) | yes | 1 major seam (0.17% frame) | **yes** | 4,848 px (0.8% of zone, 0.31% of frame) | $0.039866 | leftover departure 17.5 -> 61.9: no-measurable-gain | first paid draft (PARTIAL, minor) | $0.077938 |

Total spend: $0.231027 for 6 paid calls.

Reading:

- The paid draft stood in 5 of 5 runs, against 0 of 2 reviewer-path runs in g-nearmiss.
- In the 4 reviewer-decided runs the critic read the paid draft as clean, and a clean reading already won under the old
  order. So these runs pass through the changed code, but they do not demonstrate the fix. The case the fix targets
  (a non-clean paid reading on the reviewer path) did not recur live. It is proven offline only.
- The near-miss call fired live for the first time: 1 of 5 runs, on the measured-decided path. The witness rejected
  the second reply, so the first paid draft was kept, as designed.

## Follow-ups

- The layer-kind calibration asymmetry (surface gates on generative and advises on inpaint) still biases
  `compareLayerProgramVerdicts` elsewhere: for example, a measured-won paid draft against later repairs.
- Near-miss second reply worsened the leftover (departure 17.5 -> 61.9) in its first live firing; one sample.

Raw receipts, responses and candidates: the lane's local paid-receipts folder (`g-reviewerpath/short-*`). Nothing
image-derived is committed.
