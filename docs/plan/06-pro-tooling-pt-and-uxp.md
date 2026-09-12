# Pro tooling (PT) and UX polish (UXP)

> Originally archived from `PLAN.md` on 2026-09-02.
>
> Historical record, editorially revised on 2026-09-12 from the `PLAN.md` content at
> `ecf9920c7af20e19a1ec2885aa25741a86d1c656`. The entries remain oldest first and retain their
> original milestone headings, dates, evidence, acceptance criteria, status markers, and unresolved
> work. Relative terms such as “now” and “next” describe the period recorded by the entry; they are
> not present-day product claims. The live plan is [`PLAN.md`](../../PLAN.md), which also indexes
> these archives.

Scopes, Liquify, pixel operations, and the other signature features, followed by three UX-polish
sweeps.

---

**Phase — Pro tooling phase (PT) — resume-grade signature features**

Three capabilities beyond the I-phase polish: broadcast scopes, a GPU
performance profiler/benchmark, and a Liquify warp tool. Each is verified in-browser and
backed by unit tests for its pure-function core. Implemented directly by Claude.

## PT1 — Pro Scopes panel (waveform / RGB parade / vectorscope)  ✅
A dockable **Scopes** panel that renders the three instruments colorists and broadcast
engineers rely on, computed live from the composited image:
- **Luma waveform** — Rec. 709 luminance per image column (exposure/contrast across the frame).
- **RGB parade** — three channel waveforms side by side (color casts / white balance).
- **Vectorscope** — chroma plotted as hue=angle, saturation=radius, with center cross,
  saturation rings, and the six primary/secondary target boxes; points tinted by their own color.
The math lives in a pure module `src/lib/scopes.ts` (7 unit tests covering white→top,
black→bottom, mid→center, the parade channel split, and the red→above-center vectorscope
placement). A new `Compositor.captureCompositeSample(document, maxEdge)` does a downscaled sRGB
readback (256-px longest edge, same trick as the histogram) so the per-edit GPU→CPU readback
stays cheap; it is exposed through the resource bridge as `captureCompositeSample`. The panel
only runs the readback while it is open (starts collapsed) and coalesces edit bursts into one
readback per animation frame. Registered across all three panel-id unions, the Window menu, the
badge metadata, and workspace reset. Verified in-browser on the layered sample: waveform, parade,
and vectorscope all render correctly with a clean console; 912 tests green.

## PT2 — GPU performance profiler + benchmark  ✅
Added an in-app measurement for compositor throughput.
- **Compositor instrumentation.** `render()` records its CPU-submit time into a rolling
  ring-buffer accumulator; `getPerfStats()` exposes last/avg/min/max frame ms and the implied FPS.
- **True throughput benchmark.** `Compositor.runBenchmark(document, iterations)` forces a full
  recomposite each pass (cache invalidated) and brackets the loop with `gl.finish()` so the
  wall-clock time reflects real GPU work, returning average ms/frame and FPS. Exposed via the
  resource bridge as `getPerfStats` / `runBenchmark`.
- **Perf HUD.** View ▸ Show Performance HUD (and the command palette) toggles an opt-in overlay
  showing frame time, avg·FPS, document size, layer count, estimated memory, and a Run-benchmark
  button. Lives in the editor store (`showPerfHud` / `togglePerfHud`), default off.
- **Pure stats core** `src/lib/perfStats.ts` (ring buffer + summarize + formatters), 8 unit tests.
Measured in-browser on the 7-layer 1600×1000 sample (adjustment layer, group, masks, blur effects,
5 styles): **~0.8 ms/frame ≈ 1,270 fps** sustained, gl.finish-synchronized. 920 tests green; clean
production build.

## PT3 — Liquify warp tool (GPU forward-warp brush)  ✅
A Photoshop-style Liquify tool with four modes —
**Push** (shove pixels along the drag), **Grow** (bulge outward), **Shrink** (pinch inward),
and **Twirl** (swirl around the brush). A stroke accumulates a coarse displacement field
(grid capped at 512 px on the long edge) that the GPU resamples the layer through.
- **Engine.** `src/tools/paint/liquify.ts` accumulates per-cell backward-sampling offsets with a
  smooth radial falloff and a magnitude clamp (9 unit tests covering each mode's direction, the
  untouched center/out-of-radius cells, and the clamp). A new `warp` GLSL program reads the RG32F
  displacement grid with **texelFetch-based manual bilinear** (no float-linear extension needed) and
  samples `source(uv + offset/gridSize)`. `Compositor.applyDisplacementWarp(layer, backup, grid, data)`
  resamples the pristine pre-stroke backup straight into the live layer texture, so the warp is
  idempotent per pointer move — the caller just re-uploads the field each move, no restore step.
- **Tool.** New `liquify` ToolId + options (mode/size/strength), toolbar entry (Shift+L), tool-options
  bar (mode toggle + size/force sliders + guide), brush-size cursor ring, and begin/continue/finish
  handlers that commit the whole stroke as one undoable resource command (backup→final snapshot, with
  memory accounting so the history cap engages). Cleans up on document/layer change.
- **Verified in-browser** on the raster base layer: the warp shader compiles, a Push drag and an
  accumulated Twirl both warp visibly, and Undo restores the layer exactly. Build + 930 tests green.
  Known scope: warp ignores the active selection and assumes an unrotated raster layer (matches the
  clone tool's coordinate handling).

## PT5 — Adversarial audit of the PT1–PT3 surface  ✅
20-agent workflow (5 dimensions × adversarial verification) over the scopes/perf/liquify code.
Triaged 13 "confirmed" verdicts down to the genuine defects in the new code (several verdicts
over-reached into pre-existing, R-audited rendering code or were outright false positives):
- **Fixed — abandoned-stroke VRAM leak (real).** A clone/liquify stroke interrupted by a
  document/layer switch nulled its session ref without disposing the `copyLayer` backup texture.
  The cleanup effects now `disposeBackup` the orphaned snapshot first, and `beginLiquify` frees any
  stale backup before starting — closing the leak for both Liquify (new) and Clone (pre-existing).
- **Fixed — `applyLiquifyDab` NaN/Infinity guard (real, latent).** `NaN <= 0` is false, so a stray
  non-finite input would have slipped past the range check and corrupted the displacement field.
  Added an `Number.isFinite` gate + a unit test covering every parameter.
- **Fixed — `continueLiquify` dimension guard.** Aborts the stroke if the layer is resized mid-drag
  so a stale grid scale can't warp at the wrong ratio.
- **Fixed — perf HUD benchmark a11y/UX.** The benchmark button gains `aria-busy`, an explicit label,
  and a tooltip noting it measures GPU throughput and briefly blocks the UI.
- **Declined (false positives / out of scope):** "`[finalId, backupId]` disposal breaks redo" (the
  redo-stack discard on a divergent edit is correct, and the proposed fix would leak `finalId`);
  "readTextureSrgb should use the FBO pool" (it creates+destroys — not a leak — and the pool is
  RGBA16F, so the suggested swap had a format bug; matches the existing histogram path); and
  exception-safety try/finally in the pre-existing `drawGroup`/`drawLayerWithStyles` methods.
Verified after fixes: Liquify still warps and commits one undoable `Liquify` command; full
production build loads with a **clean console** (the earlier React errors were dev-only
Fast-Refresh transients); 931 tests green.

## PT6 — Navigator (minimap) panel  ✅
A dockable **Navigator** panel: a live composite thumbnail with a blue viewport rectangle marking
the visible region; click or drag it to recenter the view (the standard way to move around a
zoomed-in document). The coordinate math is a pure module `src/lib/navigator.ts` — `navigatorThumb`
(aspect-fit + center), `navigatorViewRect` (visible region → minimap pixels, clamped), and
`navigatorRecenterPan` (minimap click → new pan keeping zoom) — with 7 unit tests. The panel reuses
`captureCompositeSample` for the thumbnail and only re-samples on document change (caching the
thumbnail so pan/zoom just redraws the rectangle); it starts collapsed like Scopes. Registered across
the panel-id unions, Window menu, badge, and workspace reset.
**Verified in-browser:** the minimap renders the composite + viewport rectangle, and clicking the
minimap's bottom-right recentered the main view onto the document's bottom-right corner (rulers
1200–1600 × 400–1000). Click-to-recenter runs before pointer capture so it works even when capture is
unavailable. 939 tests green; clean production build.

## PT7 — Content-Aware Scale (seam carving / "Liquid Rescale")  ✅
The **seam-carving** algorithm (Avidan & Shamir, SIGGRAPH 2007) — GIMP's *Liquid Rescale*
plugin / Photoshop's *Content-Aware Scale* — implemented from scratch and 100% client-side. Instead
of squashing the frame uniformly, it removes (or inserts) the lowest-energy connected path of pixels
so important content keeps its proportions while flat regions absorb the resize.
- **Pure core** `src/lib/seamCarving.ts`: dual-gradient energy → cumulative-cost **dynamic program**
  → min-seam backtrack → batched seam removal / averaged seam insertion, with a transpose to handle
  the height axis, an optional protect/remove **weight field**, and a bilinear resampler. 22 unit
  tests (energy borders, a hand-built DP seam, seam connectivity, weight protect/remove, batched ==
  iterative carving, grow/shrink to exact dims, transpose round-trip, resample identity).
- **Integration** `contentAwareScale()` in `CanvasView.tsx`: reads the composite back to the CPU,
  carves at a bounded 1280px working resolution (then resamples to the caller's exact requested dims,
  so small images stay pixel-exact), uploads the result as a new Background layer at the new document
  size, and commits one undoable `Content-aware scale` command (mirrors `flattenImage` + the
  dimension-change of `commitCrop`). Wired into Image ▸ Content-Aware Scale… (reuses the size dialog
  with aspect-lock) and the Cmd+K palette.
- **Verified in-browser** on the 1600×1000 sample: scaled width 1600→1200 with the card/text content
  preserved (not squashed), the document resized to 1200×1000, **undo restored 1600×1000**, console
  clean. Build clean; 975 tests green.

## PT8 — Content-Aware Fill (PatchMatch inpainting / "Heal selection")  ✅
**PatchMatch** (Barnes et al., SIGGRAPH 2009) — GIMP's *Resynthesizer* / *Heal
selection* and Photoshop's *Content-Aware Fill* — implemented from scratch, on-device. It synthesizes
a plausible fill for a selection by copying small overlapping patches from the surrounding image,
using a randomized approximate-nearest-neighbour search (propagation + exponential random search) in
an EM loop with a voting reconstruction.
- **Pure core** `src/lib/patchMatch.ts`: a self-contained `mulberry32` PRNG (so output is
  deterministic and testable), an integral-image test for fully-known source patches, the
  NNF init / propagate / random-search / vote pipeline, and a flat-fill fallback when no clean source
  patch exists. 11 unit tests (PRNG determinism/range, no-hole no-op, constant-region exact fill,
  known-pixel preservation, fills-from-surrounding-texture, alpha preserved, determinism, byte
  validity, too-small fallback).
- **Integration** `contentAwareFill()` in `CanvasView.tsx`: reads the active raster layer back to the
  CPU, builds a hole mask from the active selection (coords mapped exactly like the Cut-Pixels path),
  crops to the selection plus a size-proportional source margin, runs PatchMatch at a bounded 384px
  working resolution (OR-downsampling the mask so no original content survives the upscale), writes
  only the hole pixels back (alpha preserved), and commits one undoable `Content-aware fill` command
  via the proven copy-backup → mutate → copy-final resource-command pattern (same as Cut Pixels).
  Wired into Edit ▸ Content-Aware Fill (enabled only with an unlocked raster layer + a selection) and
  the palette (registered as selection-required).
- **Verified in-browser** on the flattened sample with a 480×400 selection: the selected region was
  replaced by texture synthesized from the surrounding gradient, committed as an undoable
  `Content-aware fill` command, **undo restored** the original pixels (redo available), console clean
  throughout. Guard paths ("could not read layer", "needs surrounding pixels") were also exercised on
  live GPU data. Build clean; 975 tests green.
  *Verification note:* the success path was driven by setting a partial selection through the store
  (`setSelectionDirect`) because this harness cannot script pointer-drags or commit dialog number
  inputs; the pixel-mutation + undo path is byte-for-byte the production-proven Cut-Pixels flow, and
  fill quality is covered by the deterministic unit tests.

## PT9 — Adversarial audit of PT7/PT8  ✅
10-agent workflow (5 dimensions × adversarial verification) over the seam-carving + PatchMatch cores
and their CanvasView/MenuBar integration. 4 candidate findings → **3 confirmed real** (each
independently verified against the source), all fixed + regression-tested:
- **Fixed — seam-insertion transparent trailing edge (HIGH).** `insertVerticalSeams` allocated
  `width + count` columns but `findLowestVerticalSeams` can only return `width-1` seams, so an
  exact-double (≥2×) grow left the last column/row zero-initialised (transparent black) — reaching the
  committed layer via `contentAwareScale` when a dimension was doubled. Now the output width tracks the
  actual seam count (`safeCount = min(count, width-1)`), the grow loop breaks on no-progress, and
  `carveWidth` backstops with a bilinear resize to guarantee the exact target. New regression tests
  cover ≥2× width, height (transpose), and both-axis grows (every pixel stays opaque).
- **Fixed — PatchMatch over-aggressive early-bail (MEDIUM).** The patch-distance cutoff compared the
  running *prefix average* against the incumbent (`sum >= cutoff * n` with a partial `n`), which could
  reject a genuinely-better source patch whose early rows were noisy → degraded fill quality (no crash).
  Now it compares the running *raw* sum against the incumbent's raw total (`sum >= cutoff * area`), the
  standard safe early-out.
- **Fixed — Content-Aware Fill disabled-reason text (LOW).** With a group/adjustment/locked layer
  active *and* a selection present, the menu/palette tooltip said "Make a selection first" (misleading).
  A dedicated `paletteDisabledReason` branch now reports the real blocker ("Select a raster layer
  first" / "Unlock the active raster layer first").
- **Declined (correctly):** one low-confidence verdict that did not hold up under verification.
Re-verified after fixes: build clean, **975 tests green** (incl. the new seam-grow regressions),
Content-Aware Scale + Fill still work in-browser.

## PT10 — CLAHE (Contrast Limited Adaptive Histogram Equalization)  ✅
A third textbook algorithm (Zuiderveld, 1994 — the contrast method used in medical/satellite imaging
and dehazing), from scratch and client-side. Unlike a single global tone curve, it equalizes
**per tile**, **clips** each tile histogram to a contrast limit (redistributing the clipped mass so
noise isn't amplified), and **bilinearly blends** the neighbouring tiles' tone curves at every pixel
to avoid seams.
- **Pure core** `src/lib/clahe.ts`: tile histograms → contrast-limited clip+redistribute → CDF
  mapping → bilinear tile interpolation, applied to the **luma** channel with RGB rescaled by the luma
  ratio (so contrast lifts without hue/saturation shift). 10 unit tests (clip preserves total + caps
  peaks, CDF monotonic/identity fallbacks, low-contrast range expansion, gray-preservation, uniform
  no-blowout + alpha kept, determinism, byte range).
- **Integration** `adaptiveEqualize()` in `CanvasView.tsx`: reads the active raster layer back, runs
  CLAHE (8×8 tiles, clip 2.5), writes back as one undoable `Adaptive equalize` command (same
  copy-backup → upload → copy-final pattern as Cut Pixels). Wired into Image ▸ Adaptive Equalize
  (CLAHE) + the palette (with a precise disabled reason).
- **Verified in-browser** on the flattened sample: local contrast visibly lifted, committed as an
  undoable command, undo restores, console clean. Build clean; **985 tests green**.

## PT11 — Smooth Fill (Poisson / gradient-domain harmonic fill)  ✅
A fourth from-scratch algorithm and the gradient-domain technique behind the healing brush /
seamless paste. Instead of copying texture (PatchMatch), it reconstructs the selection by solving
**Laplace's equation** ∇²f = 0 on the hole interior with the surrounding pixels as a fixed (Dirichlet)
boundary — the smoothest surface that exactly matches the boundary colour. Ideal for erasing
scratches, wires, or small objects on a smooth/gradient background where a texture fill would look busy.
- **Pure core** `src/lib/poisson.ts`: per-channel Gauss–Seidel with successive over-relaxation (SOR),
  seeded from the mean boundary, edge-adaptive neighbour averaging. 6 unit tests (no-op without hole,
  constant-boundary fill, **linear-ramp reconstruction** (harmonic = linear), monotone interpolation
  across a seam, known-pixel + alpha preservation, determinism + byte range).
- **Refactor:** extracted a shared, pure `fillSelectionRegion` helper (region crop + source margin +
  hole-mask + working-resolution cap + hole-only writeback) now used by **both** Content-Aware Fill
  and Smooth Fill — DRYs the verified selection-fill plumbing into one tested path.
- **Integration** `smoothFill()` (via the shared `runSelectionFill`) in `CanvasView.tsx`: Edit ▸ Smooth
  Fill (Poisson), enabled only with an unlocked raster layer + selection, undoable, palette-registered
  with a precise disabled reason.
- **Verified in-browser**: on a 480×400 selection the region became a smooth colour membrane
  interpolating its surroundings (distinct from PatchMatch's texture fill); Content-Aware Fill
  re-verified after the refactor; both undoable, console clean. Build clean; **991 tests green**.

## PT12 — Dehaze (Dark Channel Prior)  ✅
A fifth from-scratch CV algorithm — He, Sun & Tang's "Single Image Haze Removal Using Dark Channel
Prior" (CVPR 2009 best paper). The dark channel (per-patch min over RGB) is near-zero in haze-free
regions; haze lifts it, encoding the transmission. Estimating the atmospheric light and inverting the
haze model `I = J·t + A·(1−t)` recovers the clear scene.
- **Pure core** `src/lib/dehaze.ts`: separable min-filter dark channel, **O(N) histogram-threshold**
  atmospheric-light estimate (no full sort), transmission `t = 1 − ω·darkChannel(I/A)` with a
  box-blur smoothing to soften patch blockiness, scene recovery with a transmission floor. 6 unit
  tests (min/box separable filters, atmosphere never-black, haze→contrast increase, alpha + byte
  validity, determinism).
- **Refactor:** the three whole-layer pixel ops (CLAHE, Dehaze, and any future one) now share a
  single `runWholeLayerPixelOp` helper (readback → process → upload → undoable command).
- **Integration** `dehazeImage()` in `CanvasView.tsx`: Image ▸ Dehaze on the active raster layer,
  undoable, palette-registered with a precise disabled reason.
- **Verified in-browser**: applied to the sample (colours recovered/punchier), committed as an
  undoable `Dehaze` command, console clean. Build clean; **997 tests green**.

### PT11 audit (CLAHE + Poisson + fill refactor)  ✅
8-agent adversarial workflow over PT10/PT11: 7 candidates → **3 confirmed (all LOW)**, fixed:
- **Smooth Fill all-hole-after-downsample**: a near-full selection on a very large canvas could
  OR-downsample the working mask to zero boundary, giving a flat (not smooth) fill. `fillSelectionRegion`
  now detects an all-hole working mask and falls back to a full-resolution solve (which the
  hole<region guard guarantees has a boundary).
- **Dead palette-set entries**: removed `Content-Aware Fill`/`Smooth Fill` from
  `selectionRequiredPaletteCommands` (their dedicated `paletteDisabledReason` branch already owns them).
- **CAF iteration count 5→6 on the downscaled path**: accepted intentionally (equal-or-better quality,
  negligible cost) and noted here.
Refuted 4 over-reaching/false-positive verdicts.

## PT13 — Match Color (Reinhard lαβ colour transfer)  ✅
A sixth from-scratch algorithm and a new *capability* class (style/colour transfer rather than
enhancement): Reinhard, Ashikhmin, Gooch & Shirley, "Color Transfer between Images" (2001). It
re-grades the active layer so its colour distribution matches a reference layer, by matching the
per-channel **mean and standard deviation in the decorrelated lαβ space** (RGB→LMS→log→lαβ), where the
axes can be shifted/scaled independently without cross-channel casts.
- **Pure core** `src/lib/matchColor.ts`: the lαβ forward/inverse transforms, per-channel statistics,
  and the scale-and-shift transfer (guarded for a flat source channel). 5 unit tests (self-reference ≈
  identity round-trip, flat-target→reference-mean shift, low→high variance contrast gain, alpha + byte
  validity, determinism).
- **Integration** `matchColorToBelow()` in `CanvasView.tsx`: Image ▸ Match Color to Layer Below finds
  the nearest raster sibling below the active layer, reads both back, transfers, and writes the active
  layer back as one undoable `Match color` command; palette-registered with a precise disabled reason.
- **Verified in-browser** on the layered sample: with "Hero glass card" active over "Screen light
  blooms", the card recoloured to the bloom layer's colour stats, committed undoably, console clean.
  Build clean; **1002 tests green** (the suite passes 1,000).

### PT13 audit (Dehaze + Match Color)  ✅
9-agent adversarial workflow: Dehaze **clean (0 findings)**; Match Color → **2 confirmed**, fixed:
- **(HIGH) Alpha-blind colour statistics**: `labStats` averaged every texel including
  fully-transparent ones (straight-alpha layers keep real RGB under alpha 0), skewing the lαβ
  mean/std for the cutout/masked layers this feature targets. Now **alpha-weighted** (transparent
  texels excluded), with an equal-weight fallback for a fully-transparent layer + a regression test.
- **(LOW) Menu enabled with no raster below**: "Match Color to Layer Below" was gated only by
  `canCutPixels`, so it looked actionable then no-op'd. Now gated by a raster-sibling-below check with
  a precise disabled reason.

## PT14 — Bilateral filter (Surface Blur)  ✅
Edge-preserving smoothing (Tomasi & Manduchi, ICCV 1998) — a Gaussian blur weighted additionally by a
**range** Gaussian on colour distance, so noise/texture dissolves while strong edges stay crisp (the
basis of skin smoothing and denoise). `src/lib/bilateral.ts` (cross-channel joint weight) + 5 unit
tests (uniform no-op, **hard-edge preserved unlike a plain blur**, noise-variance reduction, alpha +
byte validity, determinism). Integrated as Image ▸ Surface Blur via the shared `runWholeLayerPixelOp`,
undoable. Verified in-browser (commits, clean console). Build clean; **1008 tests green**.

## PT15 — Pixel Sort (glitch art)  ✅
Pixel sorting, a glitch-art technique associated with Kim Asendorf: each row/column is scanned for contiguous spans whose
luma falls inside a threshold band, and the pixels in each span are sorted by luma — mid-tones "melt"
into smooth luminance streaks while out-of-band pixels anchor the structure. Whole RGBA pixels move,
so colour + alpha travel with their luma. `src/lib/pixelSort.ts` + 6 unit tests (span sort asc/desc,
out-of-band anchors stay put, vertical mode, whole-pixel move, uniform no-op + determinism). Image ▸
Pixel Sort via the shared `runWholeLayerPixelOp`, undoable. Verified in-browser — the signature
horizontal luminance streaking renders correctly; clean console. Build clean; **1014 tests green**.

## PT16 — Median-cut colour quantization (Quantize Colors)  ✅
The classic adaptive-palette algorithm (Heckbert, SIGGRAPH 1982 — how GIF encoders pick an N-colour
palette). Colours are bucketed into a 15-bit histogram; the RGB cube is recursively split (widest box
→ sort on its longest channel → cut at the count-weighted median) until N boxes remain; each box's
count-weighted average becomes a palette entry and every pixel maps to its box. `src/lib/medianCut.ts`
+ 5 unit tests (≤N palette + distinct-colour reduction, 2-colour split keeps hues, fewer-colours-than-N
case, alpha/transparent handling, byte validity + determinism). Image ▸ Quantize Colors (16) via the
shared `runWholeLayerPixelOp`, undoable. Verified in-browser — the gradient posterizes into
median-cut palette bands; clean console. Build clean; **1019 tests green**.

### PT14/PT15 audit  ✅
6-agent adversarial workflow: Pixel Sort clean; one LOW on bilateral — the comment promised a range
LUT but it computed `Math.exp` per neighbour (~(2r+1)² per pixel). Replaced with the promised
Float64Array LUT over squared colour distance (bit-identical output, far fewer transcendental calls).

## PT17 — Floyd–Steinberg dithering (Dither)  ✅
Error-diffusion dithering (Floyd & Steinberg, 1976) to an adaptive palette — reuses **PT16 median-cut**
for the palette, maps each pixel to the nearest palette colour, and diffuses the quantization error to
neighbours with the classic 7/3/5/1 (÷16) kernel, so a tiny palette reproduces gradients as a fine
stipple instead of bands (true GIF-style indexed dithering). `src/lib/floydSteinberg.ts` + 4 unit tests
(palette-only output, two-colour gradient stipples both colours across a mid-tone row, alpha/byte
validity, determinism). Image ▸ Dither (Floyd–Steinberg) via the shared `runWholeLayerPixelOp`,
undoable (history label distinct from the existing ordered-dither node op). Verified in-browser — the
error-diffusion stipple renders correctly; clean console. Build clean; **1023 tests green**.

### PT16/PT17 audit  ✅
5-agent adversarial workflow: median-cut clean; one real defect on Floyd–Steinberg (flagged HIGH +
MEDIUM, same root cause) — **fully-transparent pixels were quantized and diffused error into opaque
neighbours**, corrupting cut-outs on a transparent background (and clobbering their original RGB,
diverging from median-cut). Fixed: the dither loop now `continue`s on `alpha === 0`, so transparent
pixels keep their RGB and never inject diffusion error. Added a regression test proving opaque output
is independent of a transparent pixel's RGB. **1024 tests green.**

## PT18 — SLIC superpixels (Superpixel Mosaic)  ✅
SLIC superpixels (Achanta et al., IEEE PAMI 2012) — a localised k-means in 5-D
colour+xy space: grid-seeded cluster centres claim pixels in a 2S×2S window by `D = √(dc² + (ds·m/S)²)`
(colour vs spatial compactness), iterate to perceptually uniform regions, recolour each pixel with its
region's average → a clean abstract / stained-glass mosaic. `src/lib/slic.ts` + 5 unit tests (uniform
no-op, gradient → far fewer flat colours, two-colour regions stay on their side, alpha/byte validity,
determinism). Image ▸ Superpixel Mosaic via the shared `runWholeLayerPixelOp`, undoable. Verified
in-browser — the gradient facets into superpixel regions; clean console. Build clean; **1029 tests green**.

## PT19 — Low Poly (Delaunay triangulation)  ✅
A low-poly art treatment built on a from-scratch **Bowyer–Watson Delaunay triangulation**. Points
are scattered over the image (a seeded-jittered grid + border anchors + extra points placed at the
strongest local gradients), Delaunay-triangulated, and each triangle is flat-filled with the colour at
its centroid → faceted geometric art. `src/lib/lowPoly.ts` (`delaunay()` + super-triangle setup +
in-circumcircle predicate + barycentric triangle raster) + 7 unit tests (square→2 triangles, random
cloud → ~2N valid-index triangles, <3 points → none, uniform no-op, full coverage, alpha/byte validity,
determinism). Image ▸ Low Poly via the shared `runWholeLayerPixelOp`, undoable. Verified in-browser —
the gradient + text render as clean faceted triangles; clean console. Build clean; **1036 tests green**.

## PT20 — Ink Sketch (XDoG — eXtended Difference-of-Gaussians)  ✅
A thirteenth from-scratch algorithm and a more flexible stylizer than the existing single-Sobel
Sketch/Edge-Detect: Winnemöller, Kyprianidis & Olsen, "XDoG: An eXtended difference-of-Gaussians
compendium" (Computers & Graphics 2012; building on Winnemöller's 2006 *Real-Time Video Abstraction*).
The difference of two Gaussians of the luminance approximates the Laplacian — firing on edges/fine
detail while **ignoring smooth gradients** — and the "extended" form sharpens the response then runs it
through a soft `tanh` threshold to produce hand-drawn **ink / charcoal line art** rather than a hard
binary edge map.
- **Pure core** `src/lib/xdog.ts`: Rec.709 luminance -> separable Gaussian blur (clamp-to-edge, radius
  ceil(3 sigma)) at sigma and k*sigma -> sharpened DoG `S = (1+p)*G_s - p*G_ks` -> continuous XDoG
  threshold `T = S>=eps ? 1 : 1+tanh(phi*(S-eps))` -> grayscale ink (R=G=B), alpha preserved. 5 unit
  tests (uniform -> flat grayscale, **smooth bright ramp stays white** — the DoG signature, a thin dark
  feature is inked as a line, alpha + byte validity, determinism).
- **Integration** `inkSketch()` in `CanvasView.tsx`: Image ▸ Ink Sketch (XDoG) via the shared
  `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample: with the Base gradient raster layer active, the op
  rendered a clean black-and-white ink drawing (bright paper + soft inked edges, layer thumbnail
  confirmed), committed as an undoable `Ink sketch` command, **undo restored the original colour
  gradient**, console clean throughout. Build clean; **1041 tests green**.

## PT21 — Denoise (Non-Local Means)  ✅
A fourteenth from-scratch algorithm — the denoiser described by Buades, Coll & Morel in “A non-local
algorithm for image denoising" (CVPR 2005). Where the bilateral filter (PT14) weights neighbours by a
*single* pixel's similarity, NLM weights every neighbour by the similarity of the whole **patch** around
it, so averaging many self-similar patches cancels noise while preserving texture and edges (patches
across an edge are dissimilar → ~0 weight).
- **Pure core** `src/lib/nlm.ts`: the naive form is O(N·|search|·|patch|); this uses the standard
  **integral-image** acceleration (Darbon et al. 2008) — for each displacement in the search window it
  builds a summed-area table of the per-pixel squared-difference image so every patch SSD is an O(1) box
  query, dropping complexity to O(N·|search|). Clamp-to-edge borders; the centre pixel takes the max
  neighbour weight (Buades' standard self-domination fix); alpha preserved. 5 unit tests (uniform no-op,
  **>50% noise-variance reduction** on a flat region, **strong edge preserved** while each side denoises,
  alpha + byte validity, determinism — noise generated by a seeded `mulberry32`).
- **Integration** `denoiseImage()` in `CanvasView.tsx` (patchRadius 2, searchRadius 5, h 32): Image ▸
  Denoise (Non-Local Means) via the shared `runWholeLayerPixelOp`, undoable, palette-registered with the
  precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): the op committed as an
  undoable `Non-local means denoise` command (canvas rendered intact, gentle smoothing on the already-clean
  gradient), undo ran clean, console clean throughout. The denoising power is rigorously proven by the unit
  test. Build clean; **1046 tests green**.

## PT22 — Retinex (Multi-Scale Retinex with Color Restoration, MSRCR)  ✅
A fifteenth from-scratch algorithm — the NASA Retinex, Jobson, Rahman & Woodell (IEEE TIP 1997). Land's
Retinex theory models perceived colour as reflectance with the illumination divided out; an SSR estimates
the illumination as a Gaussian surround and subtracts it in the log domain. MSRCR averages several surround
scales (fine + coarse) and re-injects the original chromatic proportions via a colour-restoration factor —
lifting shadow detail and neutralising colour casts (distinct from CLAHE's local-histogram equalize and
Dehaze's dark-channel inversion).
- **Pure core** `src/lib/retinex.ts`: per-channel `MSR = (1/N)Σ_n[log I − log(G_σn ⋆ I)]`, CRF
  `β[log(αI_c) − log ΣI]`, combine, then a per-channel **"simplest colour balance"** (Limare et al., IPOL
  2011) tail-clip stretch. The big surround (σ≈250) is infeasible as a direct Gaussian, so the surround uses
  the standard **3×-box-blur fast-Gaussian approximation** (Kovesi/Wells), O(N) per scale regardless of σ.
  Flat channels fall back to passthrough; histogram stats skip fully-transparent pixels; alpha preserved.
  5 unit tests (flat image unchanged, **shadow detail lifted >1.8× by dividing out an illumination ramp**,
  **neutral grayscale stays neutral** — no per-channel tint, alpha + byte validity, determinism).
- **Integration** `retinexImage()` in `CanvasView.tsx` (scales 15/80/250, α 125, β 46, 1% clip): Image ▸
  Retinex (MSRCR) via the shared `runWholeLayerPixelOp`, undoable, palette-registered with the precise
  raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): the op produced a clearly
  visible MSRCR result — vivid, range-expanded colours with casts neutralised (thumbnail updated),
  committed as an undoable `Retinex` command, **undo restored the original gradient**, console clean
  throughout. Build clean; **1051 tests green**.

## PT23 — Edge-Preserving Smooth (Anisotropic diffusion, Perona–Malik)  ✅
A sixteenth from-scratch algorithm — Perona & Malik's anisotropic diffusion (IEEE PAMI 1990), the
nonlinear-PDE foundation of edge-aware smoothing and scale-space. Isotropic diffusion is just a Gaussian
blur (smooths edges too); Perona–Malik makes the diffusion coefficient a function of the local gradient so
diffusion **stops at edges** — flat regions dissolve noise while high-contrast boundaries are barely
touched.
- **Pure core** `src/lib/anisotropic.ts`: explicit Euler step on the 4-neighbourhood
  `I⁺ = I + λ·Σ_d g(∇_d)·∇_d` with `g(s)=exp(−(s/K)²)`, λ≤¼ for stability, clamp-to-edge (no-flux)
  borders, per-channel, alpha preserved. The conductance is read from a **precomputed LUT over the squared
  gradient** so the inner loop does zero transcendental calls (proactively addressing the per-neighbour-exp
  performance pattern the PT14 audit flagged on the bilateral filter). 5 unit tests (uniform no-op, **>40%
  noise-variance drop** on a flat region, **strong edge preserved** while each side smooths, alpha + byte
  validity, determinism).
- **Integration** `anisotropicSmooth()` in `CanvasView.tsx` (15 iterations, K 20, λ 0.2): Image ▸
  Edge-Preserving Smooth (Anisotropic) via the shared `runWholeLayerPixelOp`, undoable, palette-registered
  with the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): committed as an undoable
  `Anisotropic diffusion` command (canvas intact, gentle edge-aware smoothing), undo ran clean, console
  clean throughout. The edge-preserving property is rigorously proven by the unit tests. Build clean;
  **1056 tests green**.

### PT24 — Adversarial audit of PT20–PT23  ✅
5-agent audit workflow (5 dimensions × adversarial verification) over the four new cores (xdog, nlm,
retinex, anisotropic) and their CanvasView/Context/MenuBar integration: **algorithm correctness & numerical
safety, edge/degenerate inputs, alpha & colour-space, memory/performance feasibility, and integration
completeness**. Result: **0 candidate findings.** Independently re-verified the
high-risk spots by hand: NLM's integral-image sums stay exact in Float64 (max ≈3.1e11 ≪ 2⁵³, no overflow,
box-query indices in range); the anisotropic conductance LUT is bounds-clamped (`(Δ²)|0` ≤ 65025 = maxD2);
Retinex's `simplestColorBalance` guards `max>min`/`hiVal>loVal` and passes flat channels through; all four
preserve alpha and guard their log/exp/divide domains. A second, deliberately aggressive corroboration pass
(forcing each agent to surface its single best concern) was run over PT20–PT25 to stress-test the clean
result.

## PT25 — Stipple (Weighted Voronoi / Lloyd's CVT)  ✅
A seventeenth from-scratch algorithm for non-photorealistic rendering — Secord, “Weighted Voronoi Stippling”
(NPAR 2002), built on Lloyd's algorithm for Centroidal Voronoi Tessellations (1957). Stipple points are
scattered with a density proportional to image darkness, then relaxed: each point repeatedly moves to the
**density-weighted centroid** of its Voronoi cell, so after a few iterations the dots are evenly spaced
within tonal regions — denser where the image is dark — reproducing hand-drawn pen-and-ink stippling.
- **Pure core** `src/lib/stipple.ts`: density field (darkness) → rejection-sampled seeds → Lloyd relaxation
  with a **rebuilt spatial grid** (counting-sort buckets) for approximate-nearest queries (exact nearest is
  unnecessary — Lloyd converges regardless) at a bounded working resolution (like seam-carving/PatchMatch) →
  dot rendering at full output resolution onto white "paper" (anti-aliased, darkest-wins overlap). Seeded
  `mulberry32` so it is deterministic. Alpha preserved (transparent pixels stay invisible). 5 unit tests
  (pure-white → blank, **darker regions get >2× more ink**, dark-on-white bitonal output with paper
  dominating, alpha + byte validity, seeded determinism).
- **Integration** `stippleImage()` in `CanvasView.tsx` (workingEdge 360, density 0.05, 6 iterations,
  dotRadius 1.4): Image ▸ Stipple (Weighted Voronoi) via the shared `runWholeLayerPixelOp`, undoable,
  palette-registered with the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): rendered classic pen-and-ink
  stippling — white paper with **evenly-spaced dark dots** (the non-clumpy spacing confirms the Lloyd
  relaxation), committed as an undoable `Stipple` command, **undo restored the original gradient**, console
  clean throughout. Build clean; **1061 tests green**.

## PT26 — Painterly (Anisotropic Kuwahara)  ✅
An eighteenth from-scratch algorithm — Kyprianidis, Kang & Döllner's anisotropic Kuwahara filter (CGF
2009), generalising Papari et al. (2007) and the classic Kuwahara filter. The basic Kuwahara (the existing
"Oil Paint" op) splits a square window into 4 axis-aligned quadrants and outputs the lowest-variance
quadrant's mean. The anisotropic version estimates the local **structure tensor**, derives the dominant
orientation φ and anisotropy A per pixel, and samples an **ellipse elongated along the edge** (compressed
across it), split into 8 oriented sectors — outputting the lowest-variance sector's mean. Brush-stroke
regions then bend around contours for a far more organic painterly look.
- **Pure core** `src/lib/kuwahara.ts`: luminance structure tensor (Sobel outer products, box-smoothed) →
  per-pixel eigen-orientation + anisotropy → elliptical 8-sector sampling with the sector index found by
  octant comparisons (no per-sample `atan2`) → lowest-variance sector mean. Per-channel colour means,
  clamp-to-edge borders, alpha preserved. 5 unit tests (uniform no-op, **>50% local-variance drop** on a
  noisy field, **strong edge preserved** while each side smooths, alpha + byte validity, determinism).
- **Integration** `oilPaintImage()` in `CanvasView.tsx` (radius 6, tensorRadius 2, anisotropy 2): Image ▸
  Painterly (Anisotropic Kuwahara) via the shared `runWholeLayerPixelOp`, undoable, palette-registered with
  the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): committed as an undoable
  `Anisotropic Kuwahara` command (structure-following smoothing — subtle on the smooth gradient, dramatic on
  textured photos), undo ran clean, console clean throughout. Build clean; **1066 tests green**.

### PT27 — Aggressive corroboration audit of PT20–PT26 (+ alpha-correctness fixes)  ✅
After PT24's conservative audit returned 0 findings, a second, deliberately **aggressive** corroboration
workflow was run (6 probers — one per core + integration — each forced to surface its best concern, then
**two skeptical verifiers per concern** required to agree). It surfaced 18 concerns → **6 confirmed, 10
correctly rejected** (the verifiers refuted the over-reaches: "NaN kappa blanks the layer", LUT overflow,
"dead defensive branch", small-σ box-pass drop, etc.). The confirmed theme was **alpha-blindness** (same
class as the PT13 Match-Color finding), all fixed + regression-tested:
- **(HIGH→medium) Non-Local Means bled transparent neighbours' hidden RGB into visible pixels.**
  `readLayerPixelsSrgb` returns straight (non-premultiplied) RGBA, so alpha=0 pixels carry arbitrary RGB;
  NLM averaged it in, recolouring tiny/thin opaque islands adjacent to transparent regions (numerically
  reproduced: a lone opaque-red pixel on transparent-blue → blue). Fixed: the accumulation now skips
  `alpha===0` neighbours, and an alpha-isolated pixel falls through the existing keep-original branch. Opaque
  layers are **byte-identical** (guard never fires). Regression test added.
- **(LOW/MED, defensive) Retinex**: clamp the CRF α param to a positive min (keeps `log(α·(I+1))` finite);
  the final per-channel stretch now leaves fully-transparent pixels' hidden RGB untouched (the range/
  histogram already excluded them). Regression test added.
- **(LOW) Stipple**: the density field now forces 0 for transparent pixels so dark hidden RGB under alpha=0
  no longer inflates the dot count or attracts relaxation. Regression test added.
- **(defensive) Anisotropic diffusion**: guard `kappa` against NaN/0 (`Math.max(1, NaN)` is NaN).
- **(consistency) Anisotropic Kuwahara** got the same transparent-sample skip + regression test, so all six
  new ops are uniformly alpha-aware.
~~Deferred (documented): the Retinex Gaussian *surround* still includes transparent RGB (minor illumination
skew only near alpha=0 edges; the output stretch is already alpha-correct) — not worth a premultiplied-blur
rewrite for a LOW cosmetic effect on a non-primary use case.~~ **Closed in IMP13 Lane C** (2026-08-04): the
surround is now normalised convolution — blur the premultiplied channel and the alpha plane with the same
kernel, then divide — with an opaque fast path that keeps the common case byte-identical. Full suite
**1070 tests green**; build clean.

## PT28 — CMYK Halftone (offset-print / comic screening)  ✅
A nineteenth from-scratch algorithm reproducing process-colour halftone printing: the image is separated
into Cyan/Magenta/Yellow/blacK inks, each rendered as a grid of dots whose size encodes local ink density,
with the four screens rotated to the classic offset angles (C 15°, M 75°, Y 0°, K 45°) to avoid moiré, then
composited subtractively onto white paper. The full four-colour newspaper/comic look — distinct from the
existing single-channel Halftone node.
- **Pure core** `src/lib/halftoneCmyk.ts`: RGB→CMYK separation → per-channel rotated-screen coverage
  (dot radius ∝ √ink so inked *area* is linear in density, 1px soft edge) → subtractive composite. Alpha
  preserved (transparent pixels keep their original RGB). 5 unit tests (white→white, black→fully inked,
  mid-gray→black-dots-on-white grayscale halftone, alpha + transparent-passthrough + byte validity,
  determinism).
- **Integration** `halftoneImage()` in `CanvasView.tsx` (cellSize 6): Image ▸ CMYK Halftone via the shared
  `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): rendered an authentic
  four-colour halftone **rosette** with dot sizes tracking the gradient tones (dense in the dark blue
  corner, sparse in the bright yellow corner), committed as an undoable `CMYK halftone` command, **undo
  restored the original gradient**, console clean throughout. Build clean; **1075 tests green**.

## PT29 — Canny edge detector  ✅
A twentieth from-scratch algorithm — Canny's optimal edge detector (IEEE PAMI 1986), the CV staple. Unlike a
raw Sobel magnitude (the existing Edge Detect) or a difference of Gaussians (XDoG), Canny yields crisp,
connected, single-pixel-wide contours through its four canonical stages.
- **Pure core** `src/lib/canny.ts`: Gaussian smoothing → Sobel magnitude + quantised orientation →
  **non-maximum suppression** along the gradient direction (thins to 1px) → auto **double-threshold
  hysteresis** (thresholds from the percentile of non-zero post-NMS magnitudes; strong edges seed an
  explicit-stack flood that promotes connected weak edges). White edges on black, alpha preserved, guarded
  for a no-edge (flat) image. 5 unit tests (uniform → no edges, **step edge → a thin connected line confined
  to the boundary band**, strictly binary 0/255 output, alpha + byte validity, determinism).
- **Integration** `cannyEdges()` in `CanvasView.tsx` (σ 1.2, high percentile 0.7, low ratio 0.4): Image ▸
  Canny Edges via the shared `runWholeLayerPixelOp`, undoable, palette-registered with the precise
  raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): rendered crisp white 1px
  contours on black tracing the layer texture, committed as an undoable `Canny edges` command, **undo
  restored the original gradient**, console clean throughout. Build clean; **1080 tests green**.

### PT30 — Adversarial audit of PT26/PT28/PT29 (+ fixes)  ✅
4-prober + 2-skeptic audit workflow over kuwahara/halftoneCmyk/canny + integration → 11 concerns, **3
confirmed / 6 rejected** (the verifiers refuted "per-pixel TypedArray GC pressure", "k===1 divide", border
benign, integration-complete, etc.). All 3 confirmed fixed + regression-tested:
- **(HIGH) Canny could blank the whole layer to white + overflow the hysteresis stack.** When the high
  threshold resolved to 0 (reachable when >= highPercentile of the non-zero post-NMS magnitudes land in
  histogram bin 0 — a few very strong edges over a sea of faint ones), the `m >= high` strong test matched
  *every* pixel (all magnitudes >= 0), labelling the entire layer an edge and pushing `n` indices onto a
  `nonZero+1`-sized stack. Fixed: floor `high` strictly above 0 (`maxMag/bins`) and size the stack to `n`
  (the true upper bound). Regression test (strong edge + faint noise) asserts binary output, NOT blanked.
- **(MEDIUM) Anisotropic Kuwahara amplified noise on hard edges.** A 1-sample sector has variance exactly 0,
  so it always won the lowest-variance selection and emitted a single neighbour's colour instead of a
  regional mean; at the default anisotropy the gradient-axis compression starves those sectors on strong
  contours (~56% of edge orientations produce a 1-sample sector). Fixed: a `MIN_SECTOR` (4) sample guard on
  selection, with a most-populated-sector fallback when every sector is tiny.
- **(LOW) CMYK halftone faint highlights stamped hard center dots.** The unconditional +0.5 antialias
  feather gave a near-zero-ink dot ~half coverage. Fixed: cap the soft-edge coverage by the dot's own
  footprint (`radius*2`) so sub-pixel dots fade out; full-size dots unaffected. Regression test added.
Full suite **1088 tests green**; build clean.

## PT31 — Normal Map generator  ✅
A twenty-first from-scratch op — height-from-luminance normal mapping (the texture-authoring trick in
Photoshop's *Generate Normal Map* and GIMP's normalmap plugin). The image luminance is treated as a height
field, the slope is estimated with Sobel gradients, and the tangent-space normal n = normalize(−s·dx,
−s·dy, 1) is packed into RGB with the usual [-1,1]→[0,1] encoding — the familiar lavender-blue normal
texture for real-time bump/relief lighting.
- **Pure core** `src/lib/normalMap.ts`: Sobel slope on the luminance height field (clamp-to-edge), per-pixel
  normalize + pack, with a `strength` (bump) control and an `invert` (dark-is-high) flag. Alpha preserved.
  6 unit tests (flat → neutral (128,128,255), height ramp → consistent X tilt, **nz always ≥ 0** (B≥128, no
  inward normals), invert flips the tilt, alpha + byte validity, determinism).
- **Integration** `generateNormalMap()` in `CanvasView.tsx` (strength 2): Image ▸ Normal Map via the shared
  `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): produced the characteristic
  lavender-blue normal map (near-neutral on the smooth gradient, tilting on slopes), committed as an
  undoable `Normal map` command, **undo restored the original gradient**, console clean throughout. Build
  clean; **1086 tests green**.

## PT32 — Total Variation denoise (ROF / Chambolle)  ✅
A twenty-second from-scratch algorithm — the landmark variational denoiser, Rudin, Osher & Fatemi (Physica D
1992), solved with Chambolle's dual projection (JMIV 2004). Minimising `λ·TV(u) + ½‖u−f‖²` with an L¹
gradient prior removes noise while permitting sharp discontinuities, so edges survive and flat regions
become piecewise-constant — a clean, faintly cartoon look distinct from the Gaussian/NLM/anisotropic
smoothers.
- **Pure core** `src/lib/totalVariation.ts`: the Chambolle fixed-point on the dual field
  `pⁿ⁺¹ = (pⁿ + τ∇(div pⁿ − f/λ)) / (1 + τ|∇(div pⁿ − f/λ)|)`, then `u = f − λ·div p`. Forward-difference
  gradient with Neumann (no-flux) borders + its exact backward-difference adjoint divergence (the far-edge
  dual components provably stay 0); `τ = 1/8` for guaranteed convergence; per-channel; alpha preserved.
  5 unit tests (uniform no-op, **TV minimised >2× AND noise variance halved**, **strong edge preserved**
  while each side flattens, alpha + byte validity, determinism).
- **Integration** `tvDenoise()` in `CanvasView.tsx` (λ 14, 40 iterations): Image ▸ Total Variation Denoise
  via the shared `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked disabled
  reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): committed as an undoable
  `Total variation denoise` command (canvas intact, gentle piecewise-flat smoothing), undo ran clean,
  console clean throughout. The denoising/TV-minimisation is rigorously proven by the unit tests. Build
  clean; **1093 tests green**.

### PT33 — Adversarial audit of PT31/PT32  ✅
3-prober + 2-skeptic audit workflow over normalMap + totalVariation (the delicate Chambolle dual
projection) + integration → 9 concerns, **0 confirmed / 9 rejected**. The verifiers
correctly refuted: "TV adjoint depends on an unenforced px[lastcol]/py[lastrow]=0 invariant" (the invariant
*is* maintained — those dual components have a zero gradient term every iteration so they decay to/stay 0),
the normal-map green-channel DirectX-vs-OpenGL convention (a consistent choice, not a bug), strength=2
Z-saturation (intended relief), and the shared-helper `.buffer` re-wrap (the cores return fresh zero-offset
full-length `Uint8ClampedArray`s). No fixes required.

## PT34 — Crosshatch pencil sketch  ✅
A twenty-third from-scratch op — pen-and-ink / pencil **crosshatching**, where tone is built from the
DENSITY of overlaid line sets rather than shading: bright areas stay blank, and as a region darkens,
successive hatch sets are added at the classic engraving angles (one → diagonal, two → crosshatch, then
horizontal + vertical) until the darkest tones read as a dense mesh. A distinct NPR from the contour
stylizers (XDoG ink, Canny) and dot stylizers (stipple, halftone) — here the marks are oriented strokes
whose count encodes luminance.
- **Pure core** `src/lib/crosshatch.ts`: per-pixel luma vs descending thresholds selects how many hatch
  sets are active; a pixel inks if it lies within `lineWidth` of a line of any active set (projection
  modulo `spacing`). Bi-tonal ink-on-paper, alpha preserved (transparent pixels pass through). 6 unit tests
  (bright → blank, dark → dense, **darker regions get more ink**, strictly bi-tonal output, alpha +
  transparent-passthrough + byte validity, determinism).
- **Integration** `crosshatchImage()` in `CanvasView.tsx` (spacing 5, lineWidth 1.2): Image ▸ Crosshatch
  Sketch via the shared `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked
  disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): rendered classic pencil
  crosshatching with **luminance-graded hatch density** (dense overlaid sets in the dark corner, thinning to
  single-direction hatch, to blank paper in the bright corner), committed as an undoable `Crosshatch`
  command, **undo restored the original gradient**, console clean throughout. Build clean; **1099 tests green**.

## PT35 — Median Filter (impulse denoise)  ✅
A twenty-fourth from-scratch op — the classic nonlinear **median filter** (order-statistic / rank filter).
Because it takes the median of each neighbourhood rather than the average, it deletes isolated outliers —
salt-and-pepper / impulse noise, dust, hot pixels — that the averaging denoisers (Gaussian, bilateral, NLM,
TV) smear instead of removing, while still preserving step edges. Fills the remaining gap in the denoise
toolkit (impulse vs Gaussian noise).
- **Pure core** `src/lib/median.ts`: per-pixel per-channel median over a (2r+1)² window (clamp-to-edge),
  via a reused insertion-sort buffer (window is small). Alpha preserved. 5 unit tests (uniform no-op,
  **salt-and-pepper removed → >90% of pixels return to background**, **step edge preserved exactly**, alpha
  + byte validity, determinism).
- **Integration** `medianDenoise()` in `CanvasView.tsx` (radius 1 = 3×3): Image ▸ Median Filter via the
  shared `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked disabled reason.
- **Verified in-browser** on the layered sample (Base gradient raster layer): committed as an undoable
  `Median filter` command, undo ran clean, console clean throughout. Impulse-removal is rigorously proven by
  the unit test. Build clean; **1104 tests green**.

## PT37 — Command-palette synonyms for the new ops  ✅
Curated intent aliases in `src/lib/commandAliases.ts` for all 12 new algorithm ops so the Cmd+K palette
surfaces them by what users type, not just the exact title: "oil paint"→Painterly, "newspaper"/"comic"→CMYK
Halftone, "denoise"→the NLM/TV/Median/anisotropic family, "cartoon"→TV, "engraving"→Crosshatch, "salt
pepper"→Median, "bump"→Normal Map, "charcoal"→Ink Sketch, "pointillism"→Stipple, "perona malik"→
Edge-Preserving, "retinex"→Retinex. The palette command-builder (`MenuBar.tsx:1074`) already merges
`commandAliasKeywords(title)`, so these flow in automatically. 3 new alias test blocks (every new op has
aliases; intent words rank the right op; "denoise" surfaces the whole family). 21 alias tests green.

### PT36 — Capstone adversarial audit (crosshatch + median + holistic integration sweep)  ✅
5-agent audit (2 core probers + 2 holistic-sweep probers + 2-skeptic verification) over crosshatch/median
and the wiring of all 13 new whole-layer ops → 11 concerns, **1 confirmed / 10 rejected**. The integration
sweep found **zero wiring gaps** (every op present across import/callback/actions/deps/interface/menu-item/
disabled-reason-title — independently re-confirmed by a direct menu↔disabled-reason title-parity diff). The
verifiers correctly refuted: "crosshatch break makes 3 angle sets dead code" (the `break` only fires *after*
a pixel is inked, so later sets still ink not-yet-inked pixels — graded density confirmed in-browser), the
hypothetical dimension-change corruption, and crosshatch lineWidth-vs-spacing. The one confirmed (LOW):
- **median.ts was alpha-blind** — the lone sibling missing the transparent-pixel guard (kuwahara/nlm/
  crosshatch/dither all skip `alpha===0`; same class as the `cbdf0ac` Floyd-Steinberg fix). It gathered
  transparent neighbours' hidden straight-RGB into the median (haloing opaque pixels at transparency edges)
  and overwrote transparent pixels' RGB. Fixed: skip transparent output pixels (keep original RGB) AND skip
  transparent samples when filling the window (the opaque centre is always included, so the window is never
  empty); fully-opaque layers stay byte-identical. Regression test added. **1108 tests green.**

## PT38 — Pixel Art (downscale + adaptive palette)  ✅
A twenty-fifth from-scratch op and a crowd-pleaser: the retro low-resolution look. The image is box-averaged
down to a small cell grid, reduced to a small adaptive palette (**reusing PT16 median-cut**), then scaled
back up with nearest-neighbour sampling so each cell becomes a crisp hard-edged "pixel". Distinct from
Pixelize (blocks only, full colour) and Quantize (palette only, full resolution) — pixel art needs BOTH a
coarse grid and a limited palette.
- **Pure core** `src/lib/pixelArt.ts`: alpha-aware box-average downsample (RGB over opaque pixels) →
  `medianCut` palette → nearest-neighbour upscale. Intentionally blockifies alpha for the hard-edged look;
  a fully-opaque layer stays fully opaque. 5 unit tests (uniform no-op, **≤ palette size**, **hard-edged
  constant-colour cells**, opaque-stays-opaque + byte validity, determinism).
- **Integration** `pixelArtImage()` in `CanvasView.tsx` (targetSize 128, 24 colours): Image ▸ Pixel Art via
  the shared `runWholeLayerPixelOp`, undoable, palette-registered (+ "retro/8-bit/sprite" command synonyms).
- **Verified in-browser** on the layered sample (Base gradient raster layer): rendered crisp blocky cells
  with a reduced palette (the gradient stepped into hard-edged colour regions), committed as an undoable
  `Pixel art` command, **undo restored the original gradient**, console clean throughout. Build clean;
  **1113 tests green**.

## PT39 — Equalize (global histogram equalization)  ✅
A twenty-sixth from-scratch op and a standard missing command (GIMP Colors ▸ Auto ▸ Equalize, Photoshop
Image ▸ Adjustments ▸ Equalize). Each channel's cumulative histogram is used as the tone curve, remapping
values so the output histogram is as flat as possible — maximising global contrast. Distinct from CLAHE
(per-tile, contrast-limited) and Auto Levels (linear black/white-point stretch): this is a single nonlinear
per-channel CDF remap.
- **Pure core** `src/lib/equalize.ts`: per-channel histogram (over opaque pixels) → CDF → LUT
  `255·(cdf−cdfMin)/(total−cdfMin)`, identity fallback for a flat channel (div-by-zero guard). Monotonic, so
  tonal ordering is preserved; alpha-aware (transparent pixels excluded from the histogram and left
  untouched). 5 unit tests (uniform no-op, **low-contrast spreads to the full range**, **monotonic per
  channel**, alpha + transparent-passthrough + byte validity, determinism).
- **Integration** `equalizeImage()` in `CanvasView.tsx`: Image ▸ Equalize via the shared
  `runWholeLayerPixelOp`, undoable, palette-registered with the precise raster/locked disabled reason +
  "histogram/contrast" synonyms.
- **Verified in-browser** on the layered sample (Base gradient raster layer): expanded per-channel
  contrast/saturation (deeper blues, brighter yellows), committed as an undoable `Equalize` command, **undo
  restored the original gradient**, console clean throughout. Build clean; **1118 tests green**.

### PT40 — Adversarial audit of PT38/PT39 (+ fix)  ✅
3-prober + 2-skeptic audit over pixelArt/equalize + integration → 5 concerns, **1 confirmed / (1 no-defect
confirmation) / 3 rejected**. The verifiers cleared pixelArt's `cell<=1` early-return and grid mapping
(dimensionally + behaviourally correct), and re-confirmed equalize's CDF/cdfMin/denom edge cases are
div-by-zero-safe. The one confirmed (LOW):
- **equalize no-op'd on 1×N / N×1 layers.** The shared `width<2 || height<2` guard (required for the
  grid/neighbourhood ops) is over-broad for *global* histogram equalization, which needs no 2-D
  neighbourhood — so a 1px line/strip (reachable via crop-to-selection / seam carving) got a no-op Equalize
  that still pushed an undo step. Fixed: relax equalize's guard to the empty case (`n === 0`); the
  `denom<=0` identity branch already covers single-value channels independently of dimensions. Regression
  test (a 1×64 strip now equalizes to the full range) added. **1119 tests green.**

## PT41 — Text type-style presets  ✅
This round added six built-in Type Styles for editable text layers in the Properties panel: Hero, Poster, Editorial,
Caption, Annotation, and Mono Label. Each preset updates typography only (font family, size, line height,
alignment, weight/style, and color) while preserving the user's copy and placement, so sample/portfolio text
can be restyled quickly without destructive edits. Store action is undoable as one command. Verified by focused
store/preset tests, full suite (**1124 tests green**), production build, and in-browser smoke on the layered
sample (Poster changed Display/96px/#f8fafc, console clean).

## PT42 — Custom Type Styles  ✅
Type Styles were aligned with the rest of the preset system: save the active text layer's current typography as a
local custom preset, apply it to other text layers, and delete it from the Type Styles chip row. Persistence is
validated defensively so malformed localStorage data is skipped. Verified by parser/store lifecycle tests,
full suite (**1129 tests green**), production build, and in-browser smoke: saved "Portfolio Type" from the
sample text layer, custom chip appeared with delete affordance, dialog closed, console clean.

## PT43 — Text-tool Type Style insertion presets  ✅
The Text tool options bar exposes the same built-in/custom Type Styles before placement. Choosing a preset
updates the insertion defaults (font family, size, line height, weight/style, alignment) and foreground color,
so the next click creates a text layer already styled instead of requiring after-the-fact Properties edits.
Verified by focused preset/store tests, full suite (**1131 tests green**), production build, and in-browser smoke:
selected Poster in the Text tool, confirmed the selector label switched to Poster and the options became
Display/96px/0.95/center + foreground #f8fafc, clicked the canvas, and the new Text 8 layer inherited those
settings with console clean.

## PT44 — Text tracking / letter spacing  ✅
Editable text layers gained tracking as first-class text metadata. The renderer measures tracked line width for
left/center/right alignment, the Text tool options bar and Layer ▸ Add Text Layer dialog expose Track before
placement, Properties edits Track after creation, Type Styles preserve it, and .gimpshop import/export round-trips
it with a safe zero default for older projects. Verified by focused text/store/preset/project tests, full suite
(**1132 tests green**), production build, and in-browser smoke: set Text tool tracking to 4.5, clicked the canvas,
confirmed the new text layer and Properties panel both showed Track 4.5, console clean.

## PT45 — Rasterize editable text layers  ✅
Editable type gained a commit-to-pixels path. Layer ▸ Rasterize Text Layer and the Layers panel
context menu's Rasterize text item remove the selected text layer's editable metadata while preserving its existing
raster pixels, layer styles, masks, opacity, blend mode, label, and stack position; undo/redo restores or removes the
type metadata as one history command. The command is enabled only for unlocked text layers, is also available through
the command palette, and explains unavailable states. Verified by focused store tests, full suite (**1134 tests
green**), production build, and in-browser smoke: the layered sample headline changed from Text layer to Raster layer,
History showed Rasterize text layer, Cmd+Z restored the text editor and Track -0.5, the empty-state command palette
said Select an editable text layer first, the Layers context menu path rasterized the headline, console clean.

## PT46 — Text to Selection  ✅
Editable type can become a live selection without rasterizing the layer. A text-selection helper converts the
rendered text layer's alpha channel into a float selection mask, preserving antialiased glyph edges as partial
coverage. Layer ▸ Text to Selection, the command palette, and the Layers panel context menu all create an undoable
selection from the selected text layer while leaving the type editable. Verified by focused alpha/store tests, full
suite (**1138 tests green**), production build, and in-browser smoke: running Text to Selection on the layered sample
headline produced a 436 x 111 px selection, Cmd+Z cleared it, the Layers context-menu path recreated it, console clean.

## PT47 — Text selection boolean commands  ✅
Text-derived selections participate in the same boolean workflow as marquee/lasso/wand tools. Layer menu and
command-palette commands expose Add Text to Selection, Subtract Text from Selection, and Intersect Text with Selection;
subtract/intersect explain that an active selection is required, while all variants reuse the same rendered-alpha text
mask and remain undoable as named history commands. Verified by focused store combine-mode tests, full suite (**1139
tests green**), production build, and in-browser smoke: with the sample headline selected, Text to Selection created a
selection, Subtract Text from Selection was enabled and cleared that same mask, and console stayed clean.

## PT48 — Center editable text from rendered bounds  ✅
Editable text layers can be centered from their actual rendered glyph bounds without rasterizing. The shared
text-selection helper reports alpha bounds, then Center Text in Canvas / Center Text Horizontally / Center Text
Vertically offset the text anchor so the visible type lands on the document center while keeping the layer editable.
The command is undoable, re-renders the text texture, respects locked text layers, and is available from the Layer menu
and Layers panel context menu. Verified by helper/store tests, full suite (**1143 tests green**), production build, and
in-browser smoke on the sample headline: Center Text in Canvas moved Properties X/Y from 226/220 to 581/441, Cmd+Z
restored 226/220, the context-menu item was visible, console clean.

## PT49 — Fit editable text to canvas/selection width  ✅
Editable text layers have width-fitting commands that scale the rendered glyph bounds without rasterizing. The
shared text-selection helper measures the current alpha bounds, computes a clamped font-size scale, and repositions the
text anchor so Layer ▸ Fit Text to Canvas Width fills the document width while Layer ▸ Fit Text to Selection Width fits
inside the active selection's width. The commands are undoable, locked-layer safe, exposed through the command palette,
and the canvas-width path is also available from the Layers panel context menu. Verified by helper/store tests, full
suite (**1148 tests green**), production build, and in-browser smoke on the layered sample: command palette showed Fit
Text to Canvas Width, Fit Text to Selection Width explained Make a selection first without a selection, History recorded
Fit text to canvas width, Undo moved history back to 0/1 with Redo available, console clean.

## PT50 — Fit editable text into canvas/selection bounds  ✅
Editable text can be box-fit as well as width-fit. Layer ▸ Fit Text to Canvas and Layer ▸ Fit Text to Selection
scale by the tighter of target width or height, then recenter the rendered glyph bounds in that target rectangle while
preserving editable type metadata. The canvas box-fit path is also available from the Layers panel context menu, and
the command palette now exposes both box-fit and width-fit variants with disabled-state guidance for selection-only
commands. Verified by helper/store tests, full suite (**1152 tests green**), production build, and in-browser
command-palette smoke on the layered sample: 197 commands, Fit Text to Canvas executed, console clean.

## PT51 — Copy editable text CSS  ✅
Editable type includes a design-handoff path that keeps metadata useful outside the editor. The Properties text
header includes a Copy CSS action that formats the selected text layer as an absolute-positioned CSS rule using a
selector slugged from the layer name, with color, font family, size, line-height, tracking, weight/style, alignment,
and pre-wrapped line breaks, then writes it through the shared text clipboard helper with toast feedback. Verified by
focused formatter/clipboard tests, production build, and in-browser smoke on the layered sample: the Copy text layer CSS
control appears on the editable headline and the console stays clean.

## PT52 — Properties text quick actions  ✅
The most frequently used editable-type commands are available at the point of editing, rather than only in menus.
Selecting a text layer shows compact icon actions in the Properties text section for Center in Canvas, Fit to Canvas,
Fit to Canvas Width, Text to Selection, and Rasterize Text Layer. Locked text disables destructive/repositioning actions
with honest tooltips, while Text to Selection remains available because it does not mutate the layer. Verified by
production build; the commands reuse the already-tested store paths from PT45-PT50.

## PT53 — Copy editable text HTML  ✅
The text design-handoff path exports markup as well as CSS. The Properties text header includes Copy HTML beside
Copy CSS, generating a safe escaped div with the same layer-name-derived class used by the CSS snippet, so the two
clipboard actions paste together cleanly into web prototypes. Verified by focused text handoff tests, production build,
and docs updated to describe the matching HTML/CSS workflow.

## PT54 — Copy combined text handoff snippet  ✅
Text-layer handoff includes a one-click bundle for prototypes. The Properties text header includes Copy HTML and CSS,
which emits a paste-ready snippet containing a style block plus escaped markup that share the same layer-name-derived
class. Users can still copy HTML or CSS separately, but the combined action removes the stitching step for quick web
handoff. Verified by focused text handoff tests and production build.

## PT55 — Copy editable text SVG  ✅
Editable text includes a vector handoff path. The Properties text header includes Copy SVG, generating an escaped SVG
document with the layer-sized viewport, typography attributes, text anchor, tracking, and multiline tspans that share
the layer-name-derived class. This complements the HTML/CSS handoff for design tools and vector-friendly prototypes.
Verified by focused SVG formatter tests and production build.

## PT56 — Palette and menu text handoff commands  ✅
Text handoff is available outside the Properties panel. The Layer menu and command palette include Copy Text
CSS, Copy Text HTML, Copy Text HTML and CSS, and Copy Text SVG, all sharing the same tested clipboard payload helper
and toast messaging as the Properties header. Hidden command aliases surface the actions for web, markup, snippet,
vector, and handoff searches. Verified by focused text formatter/alias/clipboard tests, production build, and docs.

## PT57 — Layers-panel text handoff context menu  ✅
Text-layer handoff is available directly from the layer stack. Right-clicking a text layer in the Layers panel
shows Copy text CSS, Copy text HTML, Copy text HTML and CSS, and Copy text SVG beside the existing center, fit,
selection, and rasterize actions. These context entries share the same clipboard payload helper and toast feedback as
Properties, Layer menu, and command palette actions, and remain enabled for locked text because copying is
non-mutating. Verified by focused text/clipboard tests, production build, and docs.

## UXP1 — UX polish & creative-filter pass (Claude, direct implementation)  ✅
Direct-implementation session (not a Codex handoff) focused on "look & work better" + cool features. All changes
verified in-browser, `tsc -b`/`vite build` clean, and the test suite green throughout (1507 → **1531** tests).

- **Motion system** — first entrance/exit animation in the app: `tailwind.config.js` keyframes
  (fade/dialog/palette/pop/slide-up-fade) wired into every Radix surface (Dialog, CommandPalette, Dropdown,
  Select, Tooltip) via `data-[state]` variants with trigger-anchored `transform-origin`, plus a
  `prefers-reduced-motion` guard in `index.css`. NOTE: tailwind.config keyframe additions require a full dev-server
  restart (HMR won't emit them).
- **WCAG-AA contrast** — `--text-muted` #6f6f7a→#90909b and `--accent-hover` #5a98ff→#7aa8ff lift ~113 real-text
  usages from 2.7–3.9:1 to 4.3–5.7:1. Widened `--bg-active` (#3a3a44→#43434e) so the active tool/row is scannable.
- **Micro-interactions** — IconButton press-scale (`active:scale-95`); empty-state hero tiles get hover-lift +
  accent border + icon scale + card entrance animation; panel resize handle gained a persistent grip that brightens
  to accent on hover.
- **Scrubby controls** — new tested `src/lib/scrub.ts` + shared `ScrubValue` primitive: every parameter readout and
  the Layers opacity value now support horizontal drag-to-scrub (Shift ×10 / Alt ×0.1), double-click-to-reset to
  default, and arrow-key nudge, with full ARIA. Uplifts all ~344 parameter controls.
- **Native EyeDropper** — feature-gated pipette in the Color panel (`src/lib/eyeDropper.ts`, tested) samples any
  on-screen pixel into foreground/background.
- **Engine robustness** — `applyNode()` switch made exhaustive (`never` guard) so a half-wired op is a compile error,
  not a silent identity no-op; seed randomization is now param-driven (`opUsesSeed`) with an explicit injected-seed set
  for film-grain/clouds/glitch; strengthened `registry.test.ts`.
- **New GPU ops** — **Tritone** (shadow/midtone/highlight ink map) and **Sepia**, both Color-category adjustment nodes
  (5-spot recipe: AdjustmentNode union, OP_DEFINITIONS, shader, apply method, switch case) + `opSearch` metadata.
- **New look presets** — Vintage Sepia, Cyanotype, Risograph (one-click stacks using the new ops).
- **A11y** — the 9 AutomationPanel textareas now use the shared `focus-ring` instead of bare `outline-none`.

## PT58 — Properties handoff preview  ✅
Editable text now previews its export snippet directly in the Properties panel. The Text section shows a Handoff block
with the generated class name, a CSS/HTML/HTML+CSS/SVG format selector, a live code preview, and a matching Copy
button. The preview and all copy buttons share the same textLayerClipboardPayload helper, so the visible snippet
stays identical to menu, command-palette, context-menu, and header copy actions. Verified by focused text/clipboard
tests, production build, and docs.

## UXP2 — UX audit sweep: panels, canvas, a11y, discoverability (Claude, direct implementation)  ✅
Second direct-implementation "look & work better" pass, driven by a 7-dimension parallel source audit. All changes
verified in-browser, `tsc -b`/`vite build` clean, suite green throughout (1531 → **1543** tests).

- **Panel clipping bug (all panels)** — Radix ScrollArea's viewport wrapper is `display:table; min-width:100%`,
  so panel content sized to its min-content width (~371px) and its right ~84px was clipped inside the 288px dock
  (row action icons, values). Forced `[data-radix-scroll-area-viewport] > div { display:block }` in `index.css`.
  Verified: inner width now equals the dock width; all Layers/Properties row actions visible.
- **Focus ring — contrast + clip-proof** — `.focus-ring:focus-visible` switched to an inset 2px `--accent-hover`
  ring plus a soft outer glow. Inset can't be clipped by `overflow:hidden` ancestors (segmented ToggleGroup / picker
  pills) and clears the 3:1 non-text contrast minimum on hover/active surfaces.
- **Per-node "Reset to defaults"** — `resetEffectParams(layerId, nodeId)` store action writes every param back to its
  op-definition default (and opacity to 1) as one undoable command, skipped as a no-op when already default. A
  RotateCcw button sits in the Properties NodeEditor header. Verified: Vibrance 0.4/0.1 → 0/0, one history entry, undo
  restores. +2 store tests.
- **Global "?" / F1 → Keyboard Shortcuts** — the shortcuts cheat-sheet now opens from anywhere via `?`/F1
  (`keymap.ts`), with a matching Help-menu shortcut hint and new "Keyboard shortcuts" + "Constrain move to axis" rows.
- **Shift-constrains Move drag** to the dominant axis (Photoshop/GIMP muscle memory).
- **Busy overlay for long CPU ops** — `deferHeavyWork` sets a busy label, yields (double-rAF) so the spinner paints,
  then runs the blocking op; a 250ms timeout fallback guarantees the op still completes in a backgrounded tab where
  rAF is paused. Wraps `runWholeLayerPixelOp`, `runSelectionFill`, and `contentAwareScale`. Verified: overlay renders
  "Equalize…", op applies.
- **Histogram channel toggle + log scale** — the Properties histogram gained an RGB/R/G/B channel toggle (solo colour
  per channel) and a Lin/Log scale switch; the curve/levels editors' shared histogram is unchanged.
- **Navigator continuous zoom slider** — a log-scaled slider (`src/lib/zoomSlider.ts`, 5 tests) driving `zoomTo`,
  spanning the full 2%–6400% clamp with 100% near mid-travel.
- **Command-palette favorites** — star any command to pin it (`src/lib/favoriteCommands.ts`, 5 tests, localStorage);
  a "★ Favorites" chip row shows when the query is empty. Verified: pin persists, section + filled star render.
- **Extract palette from image** — the Color panel's Saved section gained a palette button that median-cut quantizes
  the composite into 8 swatches (`extractImagePalette` canvas action, reuses the tested `medianCut`, wrapped in the
  busy overlay). Verified on the sample gradient: 8 diverse colors saved + persisted.
- **Number-key layer opacity** — bare `1`–`9` set the active layer to 10–90% and `0` to 100% (`keymap.ts`), the
  Photoshop/GIMP shortcut. Verified: 100% → `5` → 50% → `0` → 100%.
- **Skip-to-content link** (first focusable, slides in on focus → `#canvas-workspace`) and **assertive error toasts**
  (errors now render in a `role="alert"`/`aria-live="assertive"` region) and a **capped History timeline height**.

## UXP3 — "Look & work better" initiative (Claude, direct implementation)  ✅
Third direct-implementation polish initiative, driven by a parallel multi-agent source audit (6 subsystem
maps + synthesis). Implemented directly by Claude (not a Codex handoff) per an autonomous long-running request;
each iteration verified in-browser with `npm run typecheck`, full suite green, and `npm run build` clean.

- **Iter 1 — design-system cohesion micro-polish**  ✅ (suite 1543 green)
  - `SearchInput` focus now lights up the **visible frame** (new `.focus-ring-within` box-shadow class in `index.css`,
    immune to border-color cascade) and the control aligns to `h-7` to match sibling inputs.
  - `ToggleGroup` gained a real disabled state (`data-[disabled]` opacity/cursor/no-hover), matching the other primitives.
  - Destructive `ConfirmDialog` button uses a `.focus-ring-danger` (white inset ring + danger halo) instead of the
    clashing blue accent ring.
  - Command palette: fixed the lone `duration-100` motion outlier → `duration-150`; added a **keyboard `⌥S` pin**
    for the active row (completing the pointer-only favorites flow) with a footer hint.
  - Empty-state card footer surfaces `⌘K command palette · ? keyboard shortcuts` onboarding chips.
- **Iter 2 — appearance system (theme + accent)**  ✅ (suite **1557** green, +14 `appearance.test.ts`)
  - New `src/lib/appearance.ts`: `ThemeMode` (dark/light) + accent (8 curated presets + custom), localStorage-persisted
    (`gimpshop:appearance`), applied to `:root` **before first paint** in `main.tsx` (no theme flash).
  - Tuned **light theme** as a `:root[data-theme='light']` token override in `tokens.css`; `.checkerboard` now uses a
    themeable `--checker-tint`. Accent hover/muted tints derived per-theme (`accentVarsFor`) and set inline on `:root`.
  - **WebGL viewport backdrop is theme-aware**: `Compositor.setBackdrop()` replaces the hardcoded `0.094` clear color;
    `CanvasView` drives it from `appearance.theme` (`canvasBackdropRgb`, kept in sync with `--bg-canvas`).
  - Store: `appearance` state + `setAppearanceTheme` / `toggleAppearanceTheme` / `setAppearanceAccent`.
    New **Appearance** section in the Preferences dialog (Dark/Light segmented toggle, accent swatches + custom picker)
    and a **View ▸ Switch to Light/Dark Theme** command. Verified end-to-end in-browser in both themes with a document open.
- **Iter 3 — zen / distraction-free mode**  ✅ (suite 1557 green)
  - Store `zenMode` + `toggleZenMode`/`setZenMode` (not persisted; also cleared by Reset Workspace). `F` toggles it,
    `Esc` exits (both in `useGlobalKeymap`; added to `SHORTCUTS` + the View cheat-sheet section).
  - `AppShell` collapses the grid to a full-bleed canvas (topbar/options/status rows and toolbar/dock columns hidden)
    with a transient "press F or Esc to exit" hint (auto-hides after 2.6s) and a low-profile corner exit button so a
    pointer path out always exists. New **View ▸ Zen Mode** command. Verified: toggle hides all chrome, exit restores it.
- **Iter 4 — crash / accidental-close session recovery**  ✅ (suite **1565** green, +8 `sessionRecovery.test.ts`)
  - New `src/lib/sessionRecovery.ts`: IndexedDB store (`gimpshop-recovery`) for the serialized `.gimpshop` archive, with
    guarded no-ops where IDB is unavailable, plus pure `recoverySummary` / `recoveryAgeLabel` helpers (unit-tested).
  - `CanvasView` debounce-autosaves the dirty document (2.5s idle, re-armed per revision) via the existing
    `createGimpshopArchive` + compositor readback; the manual `saveProject` clears the recovery copy.
  - On first load with no open document, a **"Restore previous session?"** dialog offers Restore (reuses the proven
    `openProject` path on a `File` built from the stored bytes) or Discard. Verified in-browser: an edit writes a valid
    3.3MB PK-zip `.gimpshop` archive (correct name/size/layer-count) to IndexedDB. (Live restore-dialog screenshot is
    blocked only by the harness refusing to reload a dirty page — `beforeunload` — which real crashes bypass.)
  - Known tradeoff: autosave serializes the full archive, so very large documents pay a readback+encode cost on each
    idle autosave; debounced to fire only when the user pauses.
- **Iter 5 — finishing touches**  ✅
  - `applyAppearance` now also syncs `:root` `color-scheme` (so native controls/scrollbars match) and the mobile/PWA
    `<meta name="theme-color">`. Filtered layer list shows a "Clear filters to reorder layers" title hint on rows
    whose drag is disabled by an active filter.
- **Adversarial review** — a 3-dimension parallel source audit + adversarial verify over all UXP3 additions (~600 new
  lines) surfaced exactly one confirmed bug: the command-palette keyboard pin used `event.key === 's'`, which never
  matches on macOS (Option+S composes 'ß'); fixed to `event.code === 'KeyS'`. No other confirmed defects.
- **Docs**: `docs/USER_GUIDE.md` gained Appearance, Zen mode, and Automatic session recovery sections plus the `F`
  shortcut. Verified throughout: `tsc --noEmit` clean, `vite build` clean, suite green (1531 baseline → **1565**).
- **Deferred backlog** (from the audit, for future loops) — status as of 2026-07-16: solo a single adjustment node
  (done — `src/lib/effectSoloPreview.ts`); multi-stop gradient editor (done — `GradientStop` in
  `src/tools/paint/gradient.ts` + ToolOptionsBar stop editor); clipping masks (done — `src/model/LayerClipping.ts`);
  named history snapshots (done — `src/lib/historyBookmarks.ts`); system/auto theme (done — `resolveThemeMode` in
  `src/lib/appearance.ts`); persistent color samplers (done — `gimpshop:pinnedColorSamplers` in
  `src/lib/colorSamplers.ts`; pinned samplers are deliberately static snapshots per its doc comment); Properties
  reorder drop-indicator (done — improvement round below). Related won't-fix: Retinex transparent-RGB surround
  (PT27 documented the premultiplied-blur rewrite as not worth it).

## PT59 — Persistent ruler guides + universal LLM editor-command harness  ✅

- Added persistent horizontal/vertical ruler guides to the document and native project format, with undoable add,
  move, delete, and clear commands; malformed legacy/project data is normalized safely.
- Added crisp zoom/pan-aware overlays, ruler drag creation, Move-tool guide dragging, drag-out deletion, keyboard
  nudge/delete, exact-position View-menu creation, `Cmd+;` visibility toggle, and six-screen-pixel layer edge/center
  snapping with Alt bypass.
- Guide geometry now follows image scale, content-aware scale, crop, anchored canvas resize, flip, and 90-degree
  rotation. Workspace summaries, reset drift, editor handoff copy, and automation status expose guide state.
- Added a live universal editor-command registry over the existing menu/command-palette surface. LLMs can list,
  filter, preview, and guarded-run semantic commands across menus, tools, tool options, and presets through the window
  API, DOM events, visible Agent Command inbox, or three generated OpenAI function tools. Destructive/external work
  requires confirmation; dialog commands require an explicit human-present flag.
- Photo actions and generic editor commands now await deferred work, return structured outcomes, reject explicit
  no-ops, and include before/after editor status. Create-and-run validates generated recipes before replacing the
  document, closing two high-impact automation races without adding a backend.
- Adversarial hardening moved menu/palette identities from positional indexes to stable semantic ids, preserved the
  live registry through Zen mode, confirmation-gated clipboard and destructive workspace commands, made generic
  command receipts participate in OpenAI mutation proof, and snaps rotated layers by their displayed bounds.
- Verification: strict typecheck, **135 files / 1,655 tests**, production build, generated manifest/agent kit,
  manifest contract validation, a browser audit of **355 unique live commands**, guide-dialog feedback, Zen continuity,
  safety guards, zero browser console errors/warnings, and diff whitespace checks all pass.

## PT60 — Essentials / Pro workspace disclosure  ✅

- Added a persisted Essentials/Pro preference over one shared document, rendering, history, command, shortcut, file,
  and automation system. Switching changes presentation only: it does not edit pixels, dirty a document, clear history,
  or create a separate project format.
- Fresh, confidently empty browser storage starts in Essentials. Existing GIMPshop browser state migrates to Pro to
  preserve the full surface established users already had; invalid or inaccessible storage also falls back to Pro.
- Essentials keeps twelve everyday tools directly visible and moves Lasso, Wand, Pencil, Clone, and Liquify into a
  shortcut-aware More-tools menu. It keeps Layers, Properties, History, and Color in the dock, simplifies the status
  bar around contextual next-step guidance, and progressively reveals first-screen presets and sample tours.
- Pro retains the complete direct toolbar, Automation, Scopes, Navigator, full diagnostics, and top-bar handoff control.
  The labeled top-bar switch, View-menu commands, and Preferences cards make the choice explicit and reversible.
- The universal editor-command registry and AutomationBridge remain mounted in both workspaces. The same command ids
  and safeguards apply everywhere; requesting a Pro-only panel from Essentials switches the visible workspace and
  reveals that panel without changing authority.
- Focused experience/store/command tests, the full **136-file / 1,678-test** suite, strict typecheck, production build,
  regenerated automation artifacts, manifest validation, and browser smoke cover persistence, conservative migration,
  visible disclosure, hidden specialist-tool state, identical command registration, and document/history invariance.

## PT61 — Essentials Focus Dock  ✅

- Replaced Essentials' 4,827 px vertical core-panel stack with a four-destination Focus Dock: Layers, Adjust,
  History, and Color remain visible in one compact tablist while the selected panel receives the full remaining
  height and its own scroll area. Radix tab semantics provide arrow-key navigation, selected state, and focus rings.
- Force-mounted inactive panel bodies preserve local searches and drafts across tab changes without contributing to
  layout height. Hidden Adjust content gates GPU histogram readback until selected. Live layer/effect/history/color
  badges remain visible in the tab chrome and selected-panel header, and the tabpanel focus stop keeps a visible ring.
- Persisted `activeEssentialPanel` independently from Pro's accordion collapse map, including safe malformed-state
  fallback and migration of an unambiguous legacy single-panel focus. Focus/toggle/reset/bulk commands in Essentials
  cannot rewrite Pro layout state, and switching experiences does not touch pixels, history, or document dirtiness.
- Window commands retain their stable semantic ids and full command registration. Essentials opens/focuses the
  requested tab and explains why accordion-wide collapse/expand does not apply; Pro retains its prior behavior.
- Narrow-workspace QA also removed a 73 px horizontal overflow at an actual 820 px viewport: the brand block now
  compacts to its icon below desktop width, keeping the canvas and complete Focus Dock inside the viewport.
- Workspace reset summaries, copied workspace summaries, and editor handoff packs now report the selected Focus Dock
  panel in Essentials while preserving the existing Pro expanded/collapsed/focused output.
- Verification: focused panel/store/workspace/handoff coverage, the full **136-file / 1,687-test** suite, strict
  typecheck, production build, generated automation artifacts, manifest validation, responsive browser checks,
  and console/diff hygiene.

## PT62 — Essentials contextual command center + outcome search  ✅

- Turned the Essentials top-bar launcher from **Search commands** into **What do you want to do?** and gave its
  `Cmd/Ctrl+K` dialog outcome-first title, description, placeholder, starter searches, and footer guidance. Pro keeps
  the existing dense command-palette copy and editor-taxonomy starters.
- Added a pure contextual resolver over the canonical live command array. It uses document/selection, active-layer
  type and lock, and dirty state to return at most three enabled commands by stable semantic id without executing or
  cloning them. Raster, selection, locked-layer, text, adjustment, group/no-layer, and unsaved-work branches have
  explicit rationales and enabled document-level fallbacks.
- Essentials now opens a scrollable **Suggested next** grid when a document supplies contextual actions. Each card
  explains why the command fits, shows its group or shortcut, remains keyboard reachable, and runs through the same
  close/defer/recent-history path as a searched result. The hidden listbox no longer leaves stale ARIA controls or
  active-descendant state on the search input. With no document, a matching **Start here** grid offers Open, New, and
  Try Sample instead of exposing the raw 60-command browser.
- Reframed Essentials starter chips around Enhance, Remove object, Crop, Add text, Export, and Handoff, with counted
  results and natural aliases for `brighten photo`, `remove selected object`, `crop photo`, `add headline`, and
  `export for web`. These are views over the existing registry, so no command count, automation identity, or Pro
  workflow changes. Remove-object searches also expose Lasso as the required first step when no selection exists.
- Repaired the searchable listbox boundary: accessible labels now live on the actual options, options contain no
  nested interactive controls, unavailable results remain inspectable with Arrow navigation, and the active result's
  favorite control lives outside the listbox in the footer. A separate sibling control column preserves direct
  pointer/touch pinning without reintroducing interactive descendants inside options.
- Verification: focused resolver, palette, and alias coverage passes (**3 files / 134 tests**) across context policy,
  stable-id/canonical-object guarantees, mode-specific launcher/search copy, result counts, and natural-outcome
  ranking. Full regression passes (**137 files / 1,707 tests**) together with typecheck, production build, stats,
  generated manifest/agent-kit checks, manifest validation, responsive browser checks at 1200×760, 820×700, and
  360×640, keyboard/disabled-result behavior, a clean console, and documentation/diff hygiene.

## PT63 — Essentials contextual canvas action bar  ✅

- Exposed the existing three canonical contextual suggestions directly over the Essentials canvas, with one strong
  primary action, two responsive secondary actions, a counted **More** route into the complete command center, and a
  session-local compact disclosure pill. No duplicate command ids or alternate execution paths were introduced.
- Added a pure action-bar contract for deterministic visibility, three-item capping, primary/secondary emphasis,
  shortcut/count copy, disclosure state, rationale tooltips, and accessible names. The bar yields to Pro, Zen mode,
  the open command center, no-document/empty states, and the Crop and Transform direct-manipulation tools.
- Preserved browser user activation by recording the shared recent-command id and running the canonical command
  synchronously. The same history, dirty-state, clipboard, dialog, automation, and undo behavior therefore applies
  whether an action comes from the bar, menu, shortcut, command center, or agent command.
- Kept the canvas stable with a pointer-transparent AppShell portal that accounts for toolbar and Focus Dock width.
  At 820 px all three actions fit without overflow; at 360 px the primary action, More, and collapse control remain
  reachable above the wrapped zoom HUD without covering it. Essentials now places its selection HUD at upper-left
  while Pro retains the lower-left HUD position.
- Verification: focused contextual-action/resolver/recent-command coverage plus the full **138-file / 1,722-test**
  suite, strict typecheck, production build, feature stats, generated automation-artifact checks, manifest validation,
  manual in-app browser checks at desktop, 820×700, and 360×640, live text/raster/locked/selection/dirty-state
  transitions, command-center/Pro/Crop/Zen gating, selection/zoom-HUD geometry, collapse/context-change/command-center
  focus continuity, canonical history execution, clean console, and documentation/diff hygiene.

## PT64 — Workspace-mode toggle discoverability  ✅

- Kept the existing persisted **Essentials / Pro** experience model instead of introducing a duplicate Normal/Pro
  preference. Both choices remain presentation modes over the same document, renderer, history, shortcuts, command
  catalog, automation bridge, and project format; searches for normal, simple, beginner, and easy still resolve to
  **Use Essentials Workspace**.
- Made the current mode label visible in the top bar from 1120 px upward, including the standard 1200 px desktop
  workspace where the previous `xl` breakpoint left only an easy-to-miss icon. Narrow and mobile layouts retain the
  compact icon, tooltip, and explicit accessible name without spending scarce header width.
- Verified the existing persisted setting and mode-neutral document contract with focused tests, plus responsive
  browser checks at 1200×760, 820×700, and 360×640 for label disclosure, compact fallback, switching, and control
  reachability without body-level horizontal scrolling.

## PT65 — Render-only blend-mode preview  ✅

- Added immediate on-canvas exploration for raster and group blend modes: mouse hover, Arrow navigation, and typeahead
  focus a candidate without changing the controlled trigger value or applied checkmark. Enter, Space, or click applies
  exactly one **Change blend mode** command; Escape or dismissal restores the canonical result.
- Kept preview metadata local to `CanvasView` and derived a shallow compositor-only document with a unique safe
  negative revision for every candidate. The canonical Zustand document therefore stays out of preview, history,
  dirty/recovery state, serialization, export, snapshots, scopes, handoff copy, and automation status.
- Made the shared Radix Select preview contract opt-in, with trigger instructions, a visible preview/applied footer,
  polite live-region updates, canonical checkmarks, pointer/keyboard modality handling, touch-safe behavior, and
  viewport-bounded scrolling that keeps all 53 raster/text modes and the group-only Pass-through option reachable.
- Closed two adjacent honesty and interaction gaps surfaced by live QA: adjustment layers now expose fixed Normal
  instead of modes their compositor path ignored, and focused combobox/listbox options block editor-wide shortcuts so
  Arrow navigation cannot also nudge the active layer.
- Removed the app shell's narrow-screen min-content overflow. At 360 px the main grid, Focus Dock, blend trigger, mode
  toggle, and command launcher remain inside the viewport; the full application-menu row becomes a touch-scrollable
  strip while fixed header actions stay reachable.
- Verification: focused preview/Select/store/project/keymap/history/status coverage, the full **139-file / 1,746-test**
  suite, strict typecheck, production build, feature stats, responsive browser checks at 1200×760, 820×700, and
  360×640, exact canonical/preview canvas screenshot hashes, pointer and keyboard preview, Escape/outside restore,
  single-command apply, undo/redo, same-mode no-op, group Pass-through, fixed adjustment controls, clean console, and
  documentation/diff hygiene.

## PT66 — Render-only Before/After effects comparison  ✅

- Added a document-anchored, GPU-backed split that presents **Before effects** on the left and canonical **After** on
  the right. The compositor runs an internal effects-bypassed traversal that skips adjustment layers, live node stacks,
  and layer styles while preserving pixels, text, masks, selection behavior, transforms, hierarchy, visibility,
  opacity, and blend modes. A drawing-buffer-sized RGBA8 capture and overlay shader make divider motion a present-only
  operation instead of a second full recomposite.
- Added a canvas HUD control, **View > Show Before/After Effects**, stable automation command id, `Y` toggle, and `\`
  hold-to-peek shortcut in both Essentials and Pro. The accessible horizontal slider supports pointer drag, 1% Arrow
  steps, 10% Shift+Arrow steps, Home/End, double-click reset, Escape exit, focus restoration after momentary peek, and
  a clamped edge handle that keeps an offscreen document-space split keyboard reachable after zooming or panning.
- Kept the feature strictly session/view-only: it never changes document revision, dirty state, history, recovery, or
  project serialization. Save, export, copy, compositor snapshots, Scopes, Navigator, handoff, and OpenAI image context
  remain full/After-only. Automation status reports comparison state, while view/read/external editor commands cannot be
  misreported as verified image mutations and the DOM-canvas fallback refuses an unlabeled split snapshot.
- Made availability mirror current compositor behavior, including visible ancestry, renderable raster styles, adjustment
  layers, pass-through-group isolation, zero-strength structural modifiers, and empty groups. Workspace reset, summary,
  status-bar, and editor-handoff surfaces report or clear the view consistently without losing a confirmation dialog to
  a transient peek release.
- Adversarial hardening blocks shortcut repeat flicker, reserves the first Escape for comparison without also cancelling
  an active crop/transform/lasso/guide operation, restores divider focus after peek, scopes the focus ring to the handle,
  advertises honest effects-specific terminology, and preserves exact After pixels when comparison closes.
- Verification: focused comparison/store/keymap/status/workspace/OpenAI coverage and the full **140-file / 1,782-test**
  suite pass with strict typecheck, production build, feature stats, regenerated automation-artifact checks, and manifest
  validation. In-app browser QA at desktop, 820×700, and 360×720 covered Essentials/Pro continuity, HUD/View/shortcut
  entry, pointer hit testing, keyboard increments/reset/exit, momentary-peek focus restoration, offscreen-divider return,
  history/save invariance, exact split-vs-After and After-restore screenshot hashes, truthful labels, and no new console
  warnings or errors.

## PT67 — Fresh Canvas Launchpad  ✅

- Replaced the misleading first suggestions on a just-created blank canvas. Auto Contrast has no histogram samples
  on a transparent layer, and a look preset can append invisible state before any pixels exist; Essentials now leads
  with **Add Text Layer**, **Place as Layer**, and **Brush** in both the canvas action bar and command center.
- Added a session-only blank-canvas start context that is never serialized into a project or inserted into history.
  Tool selection, workspace changes, zoom/pan, panel navigation, saving, guides, selections, transparent-layer
  organization, transforms, and non-destructive effects preserve the launchpad. The first authored content—submitted
  text, completed image placement, a filled layer, or an effective layer paint/fill—advances to the ordinary guidance
  policy. Undo restores the launchpad at that content boundary and redo consumes it again. Opened images, projects,
  samples, and recovered sessions start in their real document context instead.
- Kept every launch choice on its existing canonical command path, so dialogs, file pickers, shortcuts, recent-command
  tracking, dirty state, undo, automation registration, and responsive action-bar behavior remain shared instead of
  creating a second onboarding workflow.
- Verification: focused contextual resolver/action-bar/store coverage, the full **140-file / 1,790-test** suite, strict
  typecheck, production build, feature stats, automation-manifest validation, and live in-app browser QA cover exact
  action ordering, identical canvas/command-center guidance, zero history before an edit, tool-only persistence,
  effective-stroke transition, reversible authored-content undo/redo, and ordinary Auto Contrast/Vivid/Save guidance
  after content exists.

## PT68 — Live Look Audition  ✅

- Added render-only preview for all 24 built-in looks and valid saved looks. Mouse/pen hover uses a short debounce,
  keyboard focus previews immediately, touch remains click-to-apply, Escape/leave/blur restores, and the active chip,
  canvas HUD, persistent helper copy, tooltip, and polite live region make the transient state explicit.
- Materialized preset nodes through one deterministic shared path for preview and apply, including collision-resistant
  stable node ids, deep-cloned parameters, supported-op filtering, clamped Fade opacity, preserved bypass state, and
  stable procedural seeds. The rendered preview therefore becomes the exact editable result with one apply command and
  one-step undo instead of changing grain or noise at commit time.
- Kept audition out of Zustand document state and derived only the document, layer array, active layer, and appended
  effect stack for the compositor. One shared negative render-revision sequence prevents stale cache reuse when moving
  between blend and look previews. Project/save/recovery state, history, exports, snapshots, Scopes, Navigator, handoff,
  and automation stay canonical; Before/After keeps the audition on After while Before still bypasses all effects.
- Verification: deterministic derivation/apply/undo, malformed saved-look recovery, and shortcut-boundary coverage plus
  the full **141-file / 1,800-test** suite, strict typecheck, production build, feature stats, regenerated agent-kit and
  manifest checks, manifest validation, all-24 live preview cycling, exact A→preview→Escape canvas hashes, exact seeded preview→apply pixels,
  one-command apply/undo, comparison coexistence, zero-history audition, and responsive 1280×720, 820×700, and 360×640
  in-app browser checks with no body-level overflow.

## PT69 — Live Effect Solo Audition  ✅

- Added a visible, latched **Solo** control for the selected adjustment node. Solo temporarily forces that target on
  and bypasses its active-layer sibling nodes while preserving every canonical eye state, layer style, mask,
  transform, opacity, blend mode, other layer, and selection. Disabled targets remain auditionable; an already-sole
  enabled target exposes a focusable, reason-bearing no-op state instead of pretending another preview is possible.
- Kept Solo strictly view-only. Zustand stores only the current document/layer/node owner, while Canvas derives a
  minimal render document and shares the existing monotonically decreasing transient-revision sequence with Look and
  blend auditions. Parameter and Effect Opacity edits rebase the derived stack live, so tuning in isolation remains
  sticky without putting preview state into history, dirty/recovery state, project serialization, exports, snapshots,
  Scopes, Navigator, handoff, or automation.
- Made Solo, Look, and blend auditions mutually exclusive; Before/After keeps Solo on its After side while held Before
  hides the Solo HUD. The first Escape restores the full stack, the second can leave comparison, and ordinary numeric
  inputs also honor Escape while open dialogs, menus, listboxes, and expanded comboboxes retain their local dismissal.
  Layer/effect selection changes, target disappearance, document replacement, and workspace reset clear ownership.
- Added explicit row accent/metadata, effect-specific eye labels, a persistent helper, responsive canvas HUD, polite
  start/restore announcements, truthful duplicate/unsupported-project recovery, and compact 240 px dock behavior. A
  stale cross-layer effect selection uncovered in live QA now resets at the active-layer boundary before Properties
  selects the new layer's first node.
- Verification: focused derivation/store/keymap coverage and the full **142-file / 1,810-test** suite, strict typecheck,
  production build, feature stats, regenerated artifact parity, and automation-manifest validation. In-app browser QA
  covered exact A→Solo→Escape canvas hashes, disabled-target audition and canonical eye honesty, zero-history preview,
  live parameter rebasing, Escape from a numeric input, Solo/Look/blend exclusion, two-stage comparison Escape, active-
  layer cleanup, focusable no-op copy, 1280×720, 820×700, 360×640, and the 240 px dock minimum with no body overflow.

## PT70 — Source-faithful pro workspace, layered interchange, and resilient multi-document editing  ✅

- Separated every raster layer's canonical `sourceSize` texture grid from displayed size/offset/scale/rotation.
  Painting, clone, gradient, liquify, selection, picker, clipboard, masks, and CPU operations now use explicit
  document↔source mappings; Free Transform and canvas Crop preserve hidden source pixels, while Image Size remains
  the explicit resampling boundary. Transformed styles follow displayed geometry, and same-parent clipping runs plus
  backdrop/group/clipping-base adjustment scopes compose without leaking into unrelated content.
- Completed desktop/touch direct manipulation: Move auto-selects Off/Layer/Group, topmost and context-menu hit testing
  expose content under the pointer, groups drag/nudge as a unit, text edits inline, cancelled pointers roll back, and
  two-finger gestures pan/zoom without entering document history.
- Made Pro genuinely adaptive with a persisted resizable split dock, progressively disclosed Inspector, and a
  narrow-screen Inspector drawer, while Essentials keeps its focused dock. Dark, Light, and System appearance modes
  update both semantic tokens and the WebGL backdrop. Export for Web now previews and measures exact document,
  feathered-selection, or active-layer/group bounds and queues up to eight aspect-linked PNG/JPEG/WebP outputs with
  exact dimensions, alpha/matte, quality, backdrops, filenames, and reusable presets.
- Added truthful layered interchange. OpenRaster 0.0.6 import/export preserves the compatible layer/group subset and
  emits structured warnings; a separate appearance-first flattened OpenRaster path preserves the exact merged canvas
  in one raster layer while explicitly sacrificing source editability. The lazy `ag-psd` adapter handles the documented
  common PSD subset—raster layers, groups, clipping, bitmap masks, common blends, guides/resolution, and limited text
  import—while rejecting PSB/unsupported modes and reporting every known fidelity boundary.
- Made color and origin metadata explicit: bounded PNG iCCP/sRGB, JPEG APP2 ICC, and WebP ICCP inspection precedes
  browser-managed normalization into sRGB bytes for the linear-sRGB/float16 pipeline; `.gimpshop` retains the source
  ICC payload and summary. Raster provenance records original name/type/size/modified time/fingerprint and open/place
  mode, while clearly stating that original bytes, linked paths, and live refresh are not retained.
- Added true in-memory document tabs. Up to eight tabs retain independent GPU resources, full live history, viewport,
  active layer, and dirty state; imported ids are remapped, close/save races are guarded, and 512 MiB per-tab / 1 GiB
  aggregate retained-memory bounds prevent runaway sessions. Each dirty tab also gets a separate best-effort IndexedDB
  atomic IndexedDB crash checkpoint with content-fingerprinted 256px source/mask/selection tiles; unchanged tiles are
  not rewritten, stale manifests are pruned, and 256 MiB per-record / 512 MiB aggregate / eight-record bounds prevent
  runaway persistence. Restart recovery is honestly 8-bit and has no undo history, while legacy `.gimpshop` recovery
  archives remain readable. Live tab switching never uses either lossy restart path.
- Added an exact WebGL context-loss path: a matching state signature gates a 384 MiB-preflighted raw checkpoint of
  RGBA16F/RGBA8 layer, mask, selection, and GPU-history resources, restored transactionally at the same precision.
  Missing/stale/incompatible checkpoints halt honestly and direct the user to per-tab crash recovery. ZIP compressed,
  entry-count, per-entry, and total-expanded bounds; safe OpenRaster paths; bounded iCCP inflation; PSD decode limits;
  and document/layer/mask/selection GPU texture preflight reject hostile or impossible allocations before installation.
  The content-fingerprinted 256 px `tileStore` is now the production autosave transport, with atomic document commits,
  exact-document revalidation before GPU readback, integrity-checked tile reconstruction, and per-tab cleanup.
- Finished precision workflow polish with editable multi-stop gradients (color/opacity/position, presets, reverse,
  dither, and blend space), explicit permission-gated local-font discovery plus numeric weight/width axes, retained-
  timeline history bookmarks, and pinned picker samples that remain revision-labeled static references.
- Historical PT70 verification captured the full **160-file / 2,067-test Vitest suite** with **91.6% statement /
  86.79% branch coverage**, strict typecheck, production build, feature stats, automation-contract validation, and
  **five Chromium Playwright canaries** passing. Those historical browser canaries covered desktop and narrow
  responsive modes, layered project pixels, multi-document state/history/close confirmation, exact WebGL checkpoint
  restoration, and lazy PSD import/export; CI at that milestone ran those gates and retained browser diagnostics on
  failure.

## PT71 — Hosted identity, atomic 10-seat admission, and subscription bypass  ✅

- Added an optional Supabase control plane without moving image processing or document storage off-device. Passwordless
  Auth, PKCE, Turnstile, fail-closed public configuration, and an accessible hosted gate protect the official commercial
  deployment while the default/local build remains the original offline PWA.
- Added nine RLS-protected PostgreSQL control-plane tables and atomic lease RPCs. One user holds at most one renewable
  lease; the global advisory lock admits at most 10 live free users, paid exact-Price Stripe entitlements bypass the pool,
  abandoned seats expire after 90 seconds, and database-backed per-account rate limits bound claim/heartbeat/release abuse.
- Added authenticated admission, Checkout, Customer Portal, and account-deletion Edge Functions plus a raw-body signed
  Stripe webhook with live/test protection, idempotent event ledger, stale-event rejection, identity-conflict safety,
  and an atomic subscription projection. Browser redirects never grant entitlement.
- Replaced the ungated GitHub Pages publisher with a fail-closed Cloudflare Pages production workflow, checked in security
  headers and webhook JWT configuration, and added static/deploy readiness checks. Hosted builds remove legacy offline
  workers/caches so admission cannot silently outlive its lease.
- Documented the exact database model, end-to-end deployment, eleven-user acceptance test, SMTP/CAPTCHA/domain/Stripe setup,
  monitoring, backups, rollback, incident response, and a dated cost model. The small-production estimate is approximately
  $25.83–$26.67/month plus Stripe fees, or $45.83–$46.67 with paid transactional email.
- Current verification includes strict TypeScript, **2,113 tests across 170 Vitest files**, **15 Playwright checks**
  across desktop, narrow, and hosted profiles, production/offline and fail-closed hosted builds, **21 Edge Function
  tests**, SQL parser/semantic smoke, **98 pgTAP assertions**, the real 20-client capacity race,
  documentation/readiness validation, and browser checks of the offline editor plus hosted sign-in/configuration states.
