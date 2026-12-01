# Cohort fill comparison

## Pre-mortem

| Failure | Design or test |
| --- | --- |
| Previously good photos change | Measure before and after on the same measured winner. Run both frozen 30-photo default paths. A cohort mask substitution is required before the continuation can run. |
| The replay misses the changed step | The paired catalogue runner calls `runCatalogueRemoval` with the prepared atlas substitution. The saved 02, 04 and 39 replays supplement it. Count measured winners entering continuation separately from writes. |
| A guard disables ordinary work | Ordinary removal has no cohort atlas, so the new checks cannot refuse an ordinary draft. Report continuation entry, confirmed spans, conflicts and changed pixels, plus the 52-case guard census independently. |
| A touching label or rounding edge is overwritten | The working-grid projection blocks every cell touched by a protected native pixel. The preview and native continuation both audit their masks. The crossing-edge test runs on both grids with adjacent red print. |
| Several changes cancel each other | Freeze all four donor and measured-fill fixes before replay. Retain the winner from that exact run before edge continuation and validate both rasters with the same catalogue policy. |
| Predictions become gates | Native residual and publication checks stay fixed. Shop readiness requires whole-image review and six 1:1 crops on the fixed sample. |
| A judge overlooks a visible loss | Use source, before and after images without model judging. Identify disagreements and visible failures at native scale. |
| Noise obscures the change | Compare two products of the same local computation. Report worker timeouts separately. |
| Packing or elapsed time exceeds budget | The continuation runs in TypeScript with no extra worker call. Run the existing packing headroom check for the combined donor and measured programs and record wall time separately. |
| Receipts are lost | Keep the source and plan digests, per-photo route and continuation counters, and paired rasters. Commit the numerical and visual findings. |
| Reserved imagery is exposed | Copy inputs by explicit case ID from the digest-bound development mask plan. The replay and review reject reserved terms before opening supplied or resolved paths. |
| A green test bypasses the new path | Positive tests require confirmed spans and repaired bytes. Adversarial tests require the span scan to execute. Catalogue evidence records `edgeContinuation` per attempted winner. |
| The lane exceeds its time box | Measure the edge continuation only. Prioritise the same 48 fixed review cases, then complete the rest of the cohort. Treat hardware behind the mark and residual lettering as separate follow-ups. |

The paired run uses the recorded 275-photo plan and the local, network-disabled
toolkit worker. The integrated winners include grounded donor exclusions,
periodic phase verification, connected opaque context and directional grain.
The previous ordinary comparison provides historical context. The before and
after arms in this comparison both use the cohort mask and the integrated
worker.

The continuation fits the visible edge on each opaque flank independently.
It requires the fits and the colours on both sides of the edge to agree across
the missing span. It then compares the inferred edge pixels with the draft.
This covers straight shelf seams, door rails, sign borders and similar gaps
in manufactured surfaces. A whole plate, a hidden lock or a broad missing
region needs a different mechanism.

## What happened in the fixed review

The first bilateral fit kept all 28 automatically accepted fixed rows at
their existing machine verdict. Visual review found zero shop-ready
exports among the 24 diagonal and 24 stacked photos on either side.
Structure was the dominant visible defect on 25 of the 48 fixed photos,
and lettering on 21. Restricting the count to the 28 machine accepts
put lettering first at 15, followed by structure at 12 and other fill
artifacts at one. The 25 additional accepted rows reviewed in the first
snapshot also yielded zero shop-ready exports on either side.

In the first fit, eight diagonal photos gained a visible defect in at
least one fixed crop. Most were one-pixel gray spurs on otherwise
continuous cabinet silhouettes. One clipped a bright metal edge beside
a flap. A check for a nearby edge with matching flank colours recovered
most of these defects. The first spot-check overstated that recovery.
The generated crop for 0731 still had a dark strip beside the flap.
The comparison now leaves a span alone whenever the draft already has
a strong transition nearby, including when the two colours differ
from the inferred edge. The batch path uses the integrated winner.
[First native review and case findings](cohortFillInitialReview.json)

## Worker and default-path checks

The periodic donor and donor exclusion merges reached the verified phase
check on a wide repeating test alongside an excluded sticker. The old
test expected a fill. The combined solver found no independently
verified phase and refused while preserving the full input raster.
A separate verified donor control reached edge restoration and confirmed
that it consumed the exclusion plane. The combined donor initially
left 656 characters of headroom and failed the packing guard's 1,500
character margin. Packing the same solver through the existing prelude
format passed the guard. The three saved replays peaked at 20,532 of
32,768 characters.

The saved 02, 04 and 39 inputs all reached cohort atlas substitution.
The fit ran on 02 and 39 and changed 15 and 115 pixels, respectively.
04 had two phase refusals and no passing cohort candidate. All available
cohort preview and native candidates passed the supplied-mask write audit.
The replay of 0046 also reproduced its integrated PNG byte for byte.
Its six requests had six distinct exact identities, so the trial reply
cache produced zero hits and was removed.

Both normal catalogue paths matched all 30 frozen digests. The diagnostic
copies extended only the two test deadlines to 600 seconds. The actual
saved-look and role-program tests took 212.57 and 110.13 seconds,
respectively, on Node 24.20.0. Typecheck and script typecheck passed.

The full engine folders reported 2,513 passes and four failures across
192 files. The sampled critic deadline, disconnect test and the
16 MP generative Keep/Undo case passed in isolation on both the branch
and main revision `39944ca6e`. The cancellation concurrency test
reproduced on both revisions with one active source where it expected
two. The isolated suites each reported four passes and one failure.
