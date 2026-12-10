# w13-pointoutline pre-mortem (2026-12-10, Claude Opus 5.5)

Item: Ask Point's dashed quick outline takes about 2 s after the first click. Measure, find the slow part, fix.

Ways this goes wrong, and the guard for each:

1. The quick pick returns a different mask than main (a cached matte from another photo, or a different work
   image). -> The matte is keyed by sampleKey (document, revision, sample size) plus the work image's size and
   document; the work image comes from the same downsample. Test: a prepared pick equals the unshared pick value
   for value.
2. A cancelled click cancels the shared matte, so the next click is slow again, or a cancelled click never returns.
   -> Waiters race their own signal; the matte has its own controller, stopped only by a new photo revision. Test.
3. A failed matte is cached and every later click falls back to colour regions. -> Rejections clear the entry. Test.
4. The prepare competes with the selector's warm-up or the starter thumbnails and makes things slower. -> It is the
   same work the click would start anyway, once per revision; measured end to end before/after, interleaved.
5. Measurement noise (shared Mac, load 40-70). -> Interleaved base/fix rounds on one dev server, three click delays.
6. Headless Chromium has no real GPU, so the object finder (WebGPU) takes ~50 s and is not what users see.
   -> Only the quick outline (CPU worker) is claimed; the finder's time is reported as not verified.
7. Held-out data / photos in git. -> Generated demo photo only, kept under .tmp; receipts are numbers.

## Result (headless Chromium 1440x900, own Vite dev server, generated 1600x1200 demo photo, machine load 25-70)

Click on Point's object N ms after arming Point -> dashed quick outline on the photo (DOM time, ms):

| Delay after arming | main (base)                         | this branch (final)        |
|--------------------|-------------------------------------|----------------------------|
| 0.4 s              | 1482, 7434, 3136, 9003, 1080 (med 3136) | 3656, 823, 1410, 1391 (med 1400) |
| 1 s                | 7942, 5007                          | 402, 511                   |
| 3 s                | 1500, 2326, 1662, 6647, 6668 (med 2326) | 226, 201, 230, 225 (med 225) |
| 15 s               | 9864, 2388, 1468, 1650, 1680 (med 1680) | 213, 216, 225, 212 (med 215) |

Where the time went on main (worker trace, warm model): subject matte inference ~750 ms + matte refinement ~400 ms
+ colour regions ~180 ms + feather ~50 ms, on every click; plus queueing behind the Ask starter previews' full-size
subject cutouts, which ran in the same worker and cannot yield (1.4-3.3 s picks at 3 s with a shared worker).

Fix: the matte is computed once per photo revision and shared (prepare on Point/Brush hover or arm, reuse on every
click); Point picks run in their own worker.

Review follow-up (2026-12-10): the point worker's model now loads only on Point/Brush hover or arm (as on main), not
whenever Ask shows a photo, so photo open never pays for a second model load. The table above was measured with the
earlier show-time warm: the 3 s and 15 s rows still hold (model and matte ready by then); the 0.4 s and 1 s rows
were not re-measured and can be slower when the click follows arming without a hover. The timings come from an
uncommitted ad-hoc Playwright script, 2-5 samples per cell under load 25-70: treat the medians as indicative.

Not verified: real-GPU Chrome (headless has no GPU; the object finder took ~50 s there and is not measured).
Pre-mortem outcome: 4 happened (shared worker contention, found by measuring and fixed by the separate worker).
