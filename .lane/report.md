# w-framefast report (Opus)

## Pre-mortem
1. A fast encode table differs from `encodeLinear` near a rounding boundary (pow is not proven monotone at ulp level). -> cannot happen because the fast path falls back to the exact `encodeLinear` within 1e-12 of every bisected threshold; caught by test sweeping all 255 thresholds (adjacent doubles both sides) + 2M random inputs + NaN/negative/>=1.
2. The a===1 reuse changes a byte: `r + (1-1)*bg` is exactly `r` and `min(1, r/1)` encodes the same as `r` (encode clamps >=1 to 255). -> caught by the 200-frame equality test against the exact path.
3. Other callers (Ask removal `replaceSubjectBackground`, keep-shadow route) share encode -> co-located subjectBackgroundFill*.test.ts run untouched; the equality test covers replace too.
4. Fast path not reached -> test counts fast-path hits.

Which happened: none shipped. One test-design finding: a break of the bucket index (ceil instead of floor) is NOT a break: the guard check (`linear - step < 1e-12` is also true for linear below the step) sends any mis-bucketed value to the exact function, so the design self-corrects. The real break used for the proof shifts the step table by 1e-9.

## What changed (commit 2bd7f88a9c, Opus)
- `src/lib/selection/subjectBackgroundFill.ts`: the file's `encodeLinear` is now `encodeLinearFrameFast`: 255 code steps found at module load by bisection on the exact `encodeLinear` (to adjacent doubles, ~14k pow calls once), a 16384-bucket start-code table, walk up, exact fallback within 1e-12 of any step. All 14 encode sites in the file use it (frame, replace/Ask composite, shadow, decontaminate). Frame loop: when `a === 1`, both planes take one encode per channel (`r + 0*bg == r`, `min(1, r/1)` encodes the same). `setFrameFastPathsForTest(false)` routes both back to the plain code (reference path). `color.ts` untouched.
- `scripts/bench/frame/measure.ts`: hand-run; synthetic 2 MP / 12 MP sweep product, keep-shadow frame to 2000x2000, median of 9 after 3 warm-ups, `--plain` for the reference path; JSON under `.tmp/bench/frame/`.
- `scripts/methodLocalDigest/entries/declare/w-framefast.json`: `equivalent`.
- No pass fusion or transparent/opaque skips beyond the a===1 reuse (existing code already skips a===0 and a===1 in replace).

## Measurements (interleaved, same build, plain vs fast)
| run | 2MP frame | 12MP frame |
|---|---|---|
| A | 592 -> 323 ms | 1006 -> 843 ms (-16%) |
| B | 724 -> 386 ms | 1301 -> 978 ms (-25%) |
Decontaminate unchanged (381-492 ms, noise; its encodes are edge-only). Target (>=10% at 12 MP) met. Fast encoder alone: 5M calls 116 -> 40 ms.
300-photo CLI run: frame step saves ~0.16-0.3 s/photo at 12 MP and ~0.27 s at 2 MP -> roughly 50-90 s per 300 photos; memory +~200 KB once (tables).

## Evidence
- frameFast test: 900k+ encode inputs (both sides of all 255 steps at 1e-9..1 ulp, NaN/inf/negatives, 300k random triples, all 256 byte values) -> 0 mismatches; 200 seeded synthetic frames (soft/hard edges, glass + refractive trimap, shadow keep/rebuild/none, edge contact, tone LUTs, preserveFramingDetail, stroke filter, coloured backgrounds) byte-identical in frame rgba/alpha/shadowFootprint/resampledSource/flags, replace rgba/foreground, decontaminate foreground; reaches 228,302 opaque and 118,074 soft output pixels.
- Failing-first (recorded): step table shifted by 1e-9 -> encode test red (2411 mismatches); opaque shortcut widened to `a > 0.999` -> 200-frame test red. Restored -> green.

## Checks (recorded with lane check)
- 16 files incl. own test, 4 co-located, catalogue/frame/qualification/askSetFraming/methodLocalCatalog: 445 passed.

## Flags
stored-data (digest-covered file; declared equivalent).

## Follow-ups
- Remaining 12 MP frame time is the separable resample accumulation (row pass) and decontaminate's interior sweep loop (`sampleStudioSweepAt` per sa>=200 pixel) and squaredDistanceTransform; reordering float sums breaks byte identity, so the next gain needs an identity-change decision or a skip of interior pixels proven not to move.

## Fix round 1

**Finding 1 [medium] (codex-sol): `scripts/bench/frame/measure.ts:83` `--label` could escape `.tmp/bench/frame`.** Agreed.
- Failing test: `scripts/bench/frame/measure.test.ts` runs the script with an absolute label and a `../`-relative label pointing at a temp `target.json` holding `sentinel`. On `2bd7f88a9c45` both cases overwrote the sentinel with benchmark JSON. Recorded red: `lane check w-framefast --expect-fail -- npx vitest run scripts/bench/frame/measure.test.ts` (2 failed, as expected).
- Fix: `main()` now refuses any label that is not a plain name (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`) before any timing runs, and refuses to write unless the resolved output file's directory is exactly `.tmp/bench/frame` (belt and braces).
- Recorded green: `lane check w-framefast -- npx vitest run scripts/bench/frame/measure.test.ts` (2 passed, 2.8 s; the script now exits before benchmarking).
- Note: the test file is new, outside the brief's OWNS list, added because the fix brief asks for a failing test per finding.
