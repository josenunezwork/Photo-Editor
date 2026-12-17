# g-nearmisslive: does the near-miss second paid call fire live? (2026-12-09)

Lane g-nearmisslive (Opus, research). Base `9a29657167`. It covers the near-miss second regional call that
g-nearmiss added (ADR 0249, `startNearMissPaid` in `src/automationRuntime/generalImage/layerProgramFlow.ts:3312`).

## Answer

**It never fired live: 0 of 6 new requests, and 0 of 16 counting the 10 g-nearmiss runs.** New live spend was
$0.078130 (2 paid calls), well under the $1.00 cap. Every run used the default route: the agy
`gemini-4-hydrogen-low` planner and critic, the Gemini image provider through the key wrapper, the v4-lama toolkit
image, and a `--max-image-cost-micros 450000` cap per request.

The gate is not too strict. The path is almost never reached: it needs a **paid draft that stands and that also
gets a non-clean review**, and in 16 live requests that never happened once.

## The 16 live requests by stage

| stage | g-nearmiss (10) | this lane (6) |
|---|---|---|
| no paid call (the on-device draft was accepted, or the run stopped at cannot-meet) | 0 | 4 |
| paid draft lost and was rolled back or the incumbent restored | 2 | 2 |
| paid draft stood, review **clean** (no findings, so no residual) | 8 | 0 |
| paid draft stood, review non-clean (**where the near-miss call can run**) | **0** | **0** |

## Per request (this lane)

Photos are census dev tasks from `scripts/engine-eval/censusDevTasks.json`, with photos read by their named path and
the prompts given verbatim. Working size is 1000x1000.

| task | paid draft won? | near-miss fired? | residual box | 2nd-call cost | witness before/after | kept |
|---|---|---|---|---|---|---|
| C07 stacked words + shadow | no: detail-retention veto (88% removed) | no | - | - | - | local (PARTIAL) |
| C09 stacked words over slot | no: paid hard check failed | no | - | - | - | local (minor-only, PARTIAL) |
| C03 clipped diagonal word | no paid call (local review: 2 minor findings) | no | - | - | - | local (PARTIAL) |
| C02 engraving on stone | no paid call (local clean) | no | - | - | - | local (READY) |
| C04 diagonal word on black | no paid call: unmix + touch-up, then cannot-meet | no | - | - | - | local (PARTIAL) |
| C13 corner logo | no paid call (local clean) | no | - | - | - | local (READY) |

Charged: C07 $0.038273, C09 $0.039857, all others $0.

## Which kinds came closest (from the saved g-nearmiss receipts, $0)

- **Watch cable, short goal ("Remove the white charging cable"): short-2.** This is the only near-miss-shaped
  review of a paid draft in 16 runs. It had one major `surface` finding of 0.28% of the frame, plus one minor. That
  box is roughly 84x51 px grown by 8 px, under 1% of the frame and about 3% of the 221,532 px paid zone, so it is well
  inside ADR 0249's 20%-of-zone and 3%-of-frame bounds. **The paid draft was then rolled back**
  (`dropped: roll-back / comparison`), and the local draft it was rolled back to had 4 major findings.
- **Watch cable, short goal: short-3.** Same rollback. The paid draft's review had 2 minor findings against the local
  draft's 3 majors. This run would not have qualified even if the paid draft had stood, because a minor-only review
  has no near-miss finding (by design).
- **Long-goal watch, SALE sticker, backpack fuel can.** Every paid draft that stood was reviewed clean, with an empty
  findings list.
- **Shop overlay text (C07, C09).** The paid draft was refused before review: the detail-retention veto in one, a
  failed hard check in the other.
- **Small logos and engravings on texture (C02, C13).** These were solved on the device, so no paid call was made.

### Why short-2 and short-3 lost

Both went through the reviewer-decided path:

1. The measured showdown said `local (no-measurable-improvement)`, which is a soft outcome, so
   `reviewerDecidesPaidShowdown` (layerProgramFlow.ts:586) sent the paid draft to the critic.
2. After that review, `paidStands` is false (`paidWonComparison = !reviewerDecides`, :4633).
3. The rollback at :5686-5687 (`comparison >= 0`) then compares the paid verdict to the local verdict with
   `compareLayerProgramVerdicts` (reviewContract.ts:1103). Its first keys are the gating count, then the `partial`
   state, then protected-detail, then edit-effect counts.

Measured by findings alone, the paid verdict is lighter on every key. So the paid verdict must carry gating doubts
the receipt does not record. The most likely source is the measured doubts from the paid execution
(`initialMeasuredDoubts`, :4862), compared against a local verdict that has fewer gating measured doubts. This cause
is (lane verifies): the receipts keep the critic text but not the synthesized verdicts.

The rollback has two costs: the person got the 4-major local draft instead of a nearly clean paid one, and the
near-miss hook (:5737, inside `candidateWasPaid || postPaid`) is never reached.

## Smallest changes proposed (follow-ups; no engine code changed here)

1. **Find the paid-vs-local verdict tie-break on the reviewer-decided path ($0 replay).** Replay the captured
   short-2 and short-3 runs, which have `runs/live-task.json` with `capturedReplay` and the saved paid responses,
   with the critic replies frozen. Log both verdicts' doubts (from, primitive, severity, gating) at the rollback. If
   measured gating doubts on the paid draft decide it, make the reviewer-decided comparison rank the critic's reading
   first, which is what the path is for. This reaches the near-miss hook in exactly the near-miss-shaped case seen
   live (short-2).
2. **Only then re-run the live proof**, on the request kind that produced it: the watch photo with the short goal, 3
   to 6 runs, about $0.04 to $0.08 each. Shop overlay-text tasks are a poor probe. They are either solved on the
   device or refused by the veto and hard checks before review.
3. Not proposed: loosening the residual bounds or admitting minor-only findings. No live run was stopped by the
   bounds, and the one minor-only case (short-3) is the "a minor finding alone is not enough" rule working as
   intended.

## Raw material

All raw responses, receipts, programs, candidates, console logs and the harness script are kept outside the repo, in
the lane's local paid-receipts folder (`g-nearmisslive/<task>/`). Nothing image-derived is committed.
