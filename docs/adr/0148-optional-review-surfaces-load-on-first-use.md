# ADR 0148 — Optional review and export dialogs load on first use

Status: Accepted — decided by the planning session under the owner's delegation.

## Context

The results-review round (Jobs' Target Results grid and before/after compare, and Projects' Export Selected review)
put its dialogs into the installed Jobs and Project Detail chunks. Install precache measured 1,526.08 kB gzip against
the 1,515 kB fence (11.08 kB over) and the non-Agent on-demand aggregate 785.65 kB against 785 kB. The engine-speed
round also left the pixel-preparation worker statically importing editor UI: three new pure helpers in
`src/lib/automation/generalImage/` matched the `agent-image-task` prefix route, so the worker's shared
`agent-pixel-math` chunk imported that UI chunk.

## Decisions

1. **The install fence stays at 1,515 kB.** Per ADR 0145, optional code never joins boot or precache to fit a raised
   fence.
2. **Optional review and export dialogs are fetched when they open.** Each moves behind a `retryableSurface` boundary
   that loads when the dialog first opens and stays mounted afterwards, so closing and focus return behave as before:
   - Target Results, its results grid and its before/after compare, plus their status, paging and panel copy, move
     to `src/ui/automation/jobs/target-review-lazy/`.
   - The recovery checkpoint review panel and its journal labels move to `src/ui/automation/jobs/job-history-lazy/`.
   - Export Selected's settings dialog, its copy and the per-photo conversion move to the new
     `src/ui/projects/batch-export-review-lazy/` root (`batch-export-review` chunk), together with
     `src/lib/library/batchExportSettings.ts`, which Project Detail now imports when an export starts.
   The close confirmation and "saved in project" status were left where they were. Batch preview capture
   (`batchResultPreviews.ts`) stays installed because the offline batch runner records it.
3. **Non-Agent on-demand moves from 785 kB to 800 kB** (agentic from 790 kB to 805 kB, keeping its 5 kB mode
   allowance) to absorb the bytes that left precache.
4. **The pixel worker stays pure.** `pixelStringCache.ts`, `candidateChangeRects.ts`, `criticCoverageKernel.ts` and
   `collateralFacts.ts` are routed into `agent-pixel-math` beside `pixels.ts` and `pixelPreparation.ts`. The worker
   boundary check is unchanged.

## Measurements

Node 24.20.0, standalone build, gzip:

| Budget | Before | After | Ceiling |
| --- | --- | --- | --- |
| Install precache | 1,526.08 kB | 1,514.56 kB | 1,515 kB (unchanged) |
| Non-Agent on-demand | 785.65 kB | 797.70 kB | 785 → 800 kB |

After the change, entry measures 284.17 kB (320 kB ceiling), boot 641.24 kB (695 kB) and Agent Run on-demand
443.39 kB (450 kB); the failing "before" check did not print those three.

The entry, boot, install and Agent Run ceilings are unchanged. On the first open of each dialog there is a short fetch;
a failed fetch shows the standard retry surface.

## Amendment (same day)

The non-Agent on-demand ceiling moves from 800 kB to 805 kB (agentic 805 to 810 kB), measured 800.92 kB. The growth is
the subject cutout's recovery for dark or mixed backgrounds (about 1 kB in the marketplace first-use group): it
downloads only with the cutout, and every recovered matte stays "needs a check". No other ceiling moves.
