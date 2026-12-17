# w-samtextbatch: SAM 3.1 text-prompt batching on the Method path (spike)

Date 2026-12-10, base `da359175ab`. Verdict: **spike only, 0.14% gain**. Batching is not worth building.

## What was measured

`scripts/bench/samTextBatch/measure.ts` drives a real local `Sam31Runner` (engine settings file, Core ML encoder as
configured, no network) on 20 synthetic product-like frames (bottle, box, bag and shoe shapes on plain, gradient and
checked backdrops) at 2364x1773, the size a 4000x3000 photo reaches SAM in a Method run. Each arm runs warm (the frame
is encoded before timing), arm order alternates per frame and repeat, 3 repeats, so 60 samples per arm. Each arm decodes
every returned mask as the Method does.

| arm | wall ms, median [p10..p90] | child compute | parent share (wall minus child) | child peak RSS |
|---|---|---|---|---|
| serial `person`, `animal` | 170.2 [161.0..183.1] | 143.5 | 27.9 [22.3..34.2] | 1599 MiB |
| batch `person`, `animal` | 162.4 [149.6..172.8] | 144.5 | 17.3 [13.2..20.5] | 1566 MiB |
| serial + `bottle` | 562.8 [472.2..2573.3] | 501.6 | 53.2 [37.8..245.4] | 1539 MiB |
| batch + `bottle` | 532.9 [445.2..2653.9] | 498.1 | 30.0 [18.3..219.3] | 1539 MiB |

- (a) Batching `person`+`animal` saves **11.2 ms [1.8..20.8]** per photo (paired per frame and repeat).
- (b) Adding the first subject noun to the batch saves 22.2 ms [13.0..34.0] of parent time, but when the person check's
  early exit would have skipped that noun the batch costs **+358.7 ms [268.6..2479.8]** over the serial pair.
- (c) Child compute is identical between modes (the child loops over a `text-batch` line exactly as over separate
  lines, sharing the same one-photo encode cache, `sam31Native.py` `requests()`). The whole saving is the parent's
  per-line round trip: about 10 ms per avoided line. Parent mask decode is under 0.5 ms. The child's encode time is 0 in
  the person and animal answers; subject-noun answers report up to 2.2 s of encode (the adaptive tile refine).
- (d) Answers byte-equal between serial and batched in **120/120** pairs (masks, scores, counts, `hasMore`).
- (5) Memory: no rise. Batch peak RSS is at or below serial (1566 vs 1599 MiB).

Method path, counted through a `MethodSamPort` wrapper around `resolveMethodSubject` (the Method's SAM consumer; the
synthetic run passes no object model): 10 of 20 frames reached SAM (routes: 10 plain-background, 5 sam31-box,
3 sam31-text, 2 smooth-backdrop). Per SAM-reaching photo: text requests 7 [3..8], interactive 1 [0..1], SAM wait
5108 ms [3213..5633].

## Projection

- On the ~8 s/photo 12 MP profile: 11.2 / 8000 = **0.14%** per SAM-reaching photo (0.22% of the 5.1 s SAM wait
  measured here). The 15% build bar needs ~1.2 s. Even batching all 7-8 text prompts of a photo (not possible
  without changing early exits) would save about 70 ms, under 1%.
- A 300-photo run with half its photos reaching SAM saves about 150 x 11 ms = **1.7 s**, with no memory change.
- The gain is real (p10 above 0) but far below the bar, so `methodLocalSam.ts`, `localMethod.ts` and `methodWorker.ts`
  are unchanged.

## Where the SAM time actually goes (follow-ups)

- A SAM-reaching photo asks up to 8 text prompts: `person`, `animal`, then the saved noun and the six generic
  `PRODUCT_NOUNS` until one admits. Each generic noun costs ~150-500 ms of child compute, and the adaptive tile refine
  can add ~2 s of encode. Cutting prompts (fewer generic nouns, or skipping the adaptive refine for the Method's
  admission question) is the lever, not batching. It changes answers, so it needs the engine class's identity and
  replay proofs.
- If batching is ever wanted anyway, the costed plan is: optional `segmentTextBatch` on `MethodSamPort`; `askExcluded`
  asks both nouns in one call and caches both promises; the evaluation loop keeps the person-first order and the
  `hasMore` early exit; `localMethod.ts` and the shared port in `methodWorker.ts` forward the call as one queued
  request under the same photo affinity and budget; ports without it fall back to serial. The risk is low (answers are
  byte-equal), and it is about 1 h of work plus parity, fallback and cancellation tests. At 11 ms per photo it does not pay.

Reproduce: `npx vite-node scripts/bench/samTextBatch/measure.ts --frames 20 --repeats 3` (~8 min on an M-series Mac,
numbers to `.tmp/bench/samTextBatch/samples.json`).
