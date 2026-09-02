# Build Plan & Milestones

Planning, implementation, and review by **Claude** (working agreement of 2026-08-11, recorded in
`CLAUDE.md`; it supersedes the earlier "Claude plans, Codex implements" split).
Each milestone is still written as a self-contained spec in `.codex/` first, then verified before the next.

Status legend: ⬜ todo · 🔵 in progress · ✅ done · ⚠️ needs rework

## M0 — Scaffold & design system  ✅
(done — clean build, polished shell verified visually. GIMP_ALGORITHMS.md reference written.
Known follow-up folded into M1: primitives need React.forwardRef for Radix asChild triggers.)
Vite+React+TS+Tailwind+Radix+Zustand+lucide project. App shell: top menu bar, tool-options bar,
left toolbar, central canvas area (placeholder), right panel dock (Layers/Properties/History tabs),
status bar. Dark pro theme via `src/theme/tokens.css`. Themed Radix primitives in `ui/primitives`.
**Accept:** `npm run build` clean; `npm run dev` boots; shell looks polished & matches tokens;
panels/menus render with hover/active states; no real editing yet.

## M1 — WebGL2 engine core & document model  ✅
(done — engine/compositor/color-mgmt/viewport all verified in-browser: sample image renders with
correct linear→sRGB color + alpha blending; pan/zoom work; console clean. Known fix folded into M2:
initial fit-to-window runs before the canvas is measured → opens at 2% until "Fit" is clicked.)
GL context + helpers (program/texture/FBO pool/fullscreen quad), RGBA16F intermediates with
feature-detect fallback, sRGB↔linear helpers. `Document`/`Layer`/`Mask`/`Selection` model.
Compositor (single layer first), final tonemap+blit with zoom/pan viewport. Load a sample image
and an opened file into a layer; pan (space-drag / middle-drag) + zoom (wheel, fit, 100%).
**Accept:** open an image, see it correctly color-managed; smooth pan/zoom; FPS solid; resize-safe.

## M2 — Layers, masks & blend modes  ✅
(done — 54 blend modes Default+Legacy incl. LCh; verified in-browser: Multiply darkens / Screen
lightens correctly in linear space; multi-layer compositing; layers panel with live thumbnails,
duplicate/opacity/lock/blend-select; command/history undo-redo (all layer ops undoable); masks wired;
fit-on-load fixed. Deferred: pass-through groups→isolated fallback (since done — `src/engine/groupCompositing.ts`),
merge-down (since done — `src/lib/layerMerge.ts`), structural modes (still open; see improvement-round backlog —
Erase is the only user-facing one worth adding).)
LayersPanel: add/delete/duplicate/reorder (drag), opacity, visibility, lock, rename, groups.
Layer masks (add/edit/apply/disable). Compositor blends full layer stack. Implement **all GIMP
blend modes** (Default linear-light + Legacy families) per `GIMP_ALGORITHMS.md`, selectable per layer.
**Accept:** multi-layer compositing correct; every blend mode visually matches GIMP reference;
opacity/mask/visibility correct; reorder via drag; undo/redo for layer ops.

## M3 — Adjustments & filters (GEGL-style node graph)  ✅
(done — 17 ops: Brightness-Contrast, Levels, Curves, Exposure, Threshold, Invert, Linear Invert,
Desaturate, Posterize, Hue-Sat, Color Balance, Gaussian Blur, Unsharp, Sharpen, RGB/HSV Noise,
Pixelize. Verified in-browser: non-destructive 3-node stack, Invert correct, Gaussian Blur, interactive
Curves widget (TRC linear/perceptual + per-channel + histogram backdrop), live histogram, history logs
each add. Deferred: adjustment-layer group scoping (since done — `adjustmentScope === 'group'` in Compositor
pass-through eligibility), large-σ blur (since done — pyramid path in `gaussianPyramid.ts` removes the σ40 cap; see IMP1),
exact GEGL noise RNG (won't-fix: the hash12/Box–Muller shader noise is visually indistinguishable; matching
GeglRandom bit-for-bit has zero user value).)
Non-destructive effect stack per layer + adjustment layers. Ops (match `GIMP_ALGORITHMS.md`):
Curves, Levels, Brightness/Contrast, Hue-Saturation, Color Balance, Exposure, Threshold,
Invert, Desaturate; Gaussian Blur, Unsharp Mask, Sharpen, (Gaussian) Noise, Pixelize.
Properties panel edits params live (curves widget, level sliders w/ histogram, etc.).
**Accept:** each op matches GIMP math; live preview; reorder/toggle nodes; non-destructive; undo/redo.

## M4 — Paint & selection tools  ✅
(done — selection mask model + replace/add/sub/intersect; rect/ellipse marquee, freehand lasso, fuzzy
select/select-by-color (scanline flood, verified faithful), all/none/invert/feather/grow/shrink/border,
marching ants; brush/pencil/eraser (GIMP dab engine w/ spacing+hardness falloff, verified), bucket,
gradient, color picker, mask-edit target; move+arrow nudge, crop, scale transform; undo via GPU snapshots.
Build clean, rendering verified. Gaps→M6: selection doesn't clip adjustments yet; transform=scale-only
(no rotation, model lacks field); no lasso-polygon; paint blend modes exposed but normal applied.)
Tools: Brush, Pencil, Eraser, Bucket Fill, Gradient; Rect/Ellipse Marquee, Free/Polygon Lasso,
Magic Wand (fuzzy select), Crop, Move, Free Transform (scale/rotate/skew w/ handles), Color Picker,
Zoom/Hand. Brush engine = GPU-stamped dabs along path, size/hardness/opacity/flow/spacing, pressure-ready.
Selection mask w/ feather+antialias; marching-ants overlay; add/subtract/intersect modes.
Tool-options bar reflects active tool.
**Accept:** paint/erase respect selection+mask; wand flood matches GIMP threshold semantics;
transform is interactive & committed via history; crop works; all undoable.

## M5 — Import/export & history  ✅
(done — fflate .gimpshop ZIP (manifest+PNG layer/mask/selection assets, layer manifest extends Layer so
adjustments persist); WebGL-readback PNG/JPEG/WebP export + quality dialog + JPEG matte; expanded open
(picker/drop/paste/place + project + max-texture downscale warn); New-doc presets/DPI/fill; full history
w/ named undo-redo + jump-to-state + clear; dirty tracking + unsaved guards; status dpi/memory. Build clean;
encode.ts + gimpshop.ts source-verified correct/symmetric. Live file round-trip source-verified, not click-tested.)
Open PNG/JPEG/WebP (picker + drag-drop + paste). Export PNG/JPEG/WebP (quality dialog). Native
project format (.gimpshop = JSON manifest + layer blobs, zipped). Global undo/redo command stack
with coalescing for strokes; History panel (jump to state). Recent + new-doc dialog (size/preset).
**Accept:** round-trip open→edit→export; project save/load preserves layers/masks/adjustments;
undo/redo robust across every op; history panel navigates.

## M6a — Correctness fixes & functional completeness  ✅
(done — gradient dither→symmetric; gradient color-space confirmed correct (linear-byte paint contract,
documented — audit "double-gamma" was a false positive); brush flow build-up fixed; feather kernel
6.5σ; **selections now clip adjustment/filter nodes** (mix(original,adjusted,coverage); no-selection path
preserved — source-verified); **layer rotation** added (model+compositor+transform handles+undo); pixelize
ratioX/Y; polygon lasso. Build clean, console clean. Drag-based features source-verified (harness can't
click-test drags). )

## M6b — Polish & QA  ✅
(done — branding cleaned (milestone subtitle removed); full keymap (tools+edit+select+layer+view+brush+
color+file); all menus wired/disabled-as-appropriate; status bar shows tool+shortcut/cursor/selection/dpi/mem;
toasts; cursors; perf caching + code-split; About dialog. Codex CDP QA: open→place layers→keymap→mask→
Curves+Gaussian→paint/gradient→PNG export→JPEG export→.gimpshop save+reopen→About, all with ZERO console
errors. Verified: clean branding, clean console, correct render. Limitations: tiling P2; group-merge disabled;
marquee-drag selection not pixel-diff-proven via CDP (M6a clip path intact, source-verified).)

## M7 — Robustness fixes (final bug-hunt)  ✅
(done — 14 confirmed bugs fixed: GPU texture/mask/LUT leaks on layer/mask/effect delete now disposed
undo-safely (backup→dispose→restore); FBO pool capped at 10/bucket; WebGL context-loss handled; transform
scale + crop now commit on pointer release; export buffer-size + ImageData dimension validation; blob-URL
revocation race; .gimpshop missing-asset graceful handling; stale activeEditTarget guard; FBO/texture dim
validation. Build clean, console clean (CDP + manual), deleteActiveLayer undo-safe disposal source-verified.)

---
## ✅ PROJECT COMPLETE — all milestones + robustness pass done & verified.
- 10 checkpoint commits (M0→M7).
- 4 adversarial audits: blend §1, adjustments §2-4, selection/paint §5-6 (GIMP fidelity), + holistic
  robustness bug-hunt (19 agents → 14 real bugs found & fixed).
- Faithful (matches GIMP_ALGORITHMS.md) AND durable (no GPU leaks, graceful edge-case handling).
Full keymap (Photoshop-ish), wired menus, performance pass (large images, tiling if needed),
onboarding/sample, about dialog, micro-interactions, status-bar readouts (zoom %, dimensions,
cursor pos, doc size), error toasts, final cross-feature QA.
**Accept:** feels cohesive & fast; no console errors; shortcuts work; demo-ready.

## Current automation milestone — Procedure M and evidence ladder  ✅

Literal `agent-procedure-v3` imports retain their closed audit/compiler boundary
and now have a dedicated local Procedure M execution lane. Its default policy is
review after every mutation and an at-most-four-mutation cap. A qualifying
checked-local import can instead show a separately approved schedule. The
acknowledgement permits an exact preview, not execution; the reviewed preview
mints the one-use activation that running consumes. That path can run a milestone
of at most four mutations and admits at most 16 in the procedure. Every mutation is
checkpointed. Milestone boundaries, trailing reads, postconditions, and any
document/History/publication uncertainty require exact local recovery or final
human review. This lane is in-tab only: it sends no provider request and creates
no Jobs/Library record, file access, project-scale, or spatial-treatment
authority.

The default `npm run automation:agent-eval-ladder` CLI is deterministic and
provider-free R1–R5 evidence only. The separate provider-free mounted wrapper,
`npx vite-node scripts/run-agent-ladder-mounted-evidence.ts`, validates a
transient unique-temp source/spec-bound artifact for its exact local browser
scenario and emits only `{ "status", "digest" }`, never its path. Live-provider
canaries are separate commands and remain excluded from the ladder; deployment
is unavailable unless separately evidenced. The deterministic ladder has no
browser credit. These are reporting boundaries, not quality benchmarks or a way
to upgrade evidence into provider, hosted, or deployment proof.

## Working agreement
- Codex implements one milestone (or sub-chunk) per handoff at an effort matching its hardest part.
- After each handoff: Claude inspects diffs, runs `npm run build`, smoke-tests, and either accepts
  or sends a correction handoff. Update statuses here as we go.

---
# Improvement phase (Claude-implemented directly, no Codex)

## I1 — New filters & adjustments  ✅
Added 8 non-destructive ops to the GEGL-style node graph (+ new "Stylize" category): Vibrance,
Color Temperature, Black & White (6-channel hue-weighted mono), Channel Mixer (3×3 + monochrome),
Solarize, Box Blur (separable), Motion Blur (directional, premultiplied), Vignette. Engine-only +
registry; fully additive. Verified in-browser: all 8 shaders compile (clean console), B&W→grayscale,
Vignette→edge falloff, Motion Blur→clean directional smear; Properties renders all new params.

## I2 — Distort & stylize filters  ✅
Added 8 more ops + new "Distort" category. Stylize: Emboss, Edge Detect (Sobel), Glow (bright-pass→
gaussian→screen, multi-pass), Halftone (rotated dot screen). Distort (bilinear-sampled, transparent
out-of-range): Twirl, Ripple (H/V/both), Pinch/Bulge, Polar Coordinates (rect↔polar). Verified
in-browser: 8/8 shaders compile clean; Twirl→swirl, Edge Detect→Sobel edges correct. 16 new ops total (I1+I2).

## I3 — Color param kind + creative color ops  ✅
Added a reusable `color` ParamKind (color-swatch + hex picker rendered in Properties) and 3 ops using it:
Gradient Map (luma→2-color gradient), Photo Filter (luminance-normalized tint + density + preserve-luminosity),
Color Fill (solid tint at opacity, preserves layer alpha). Verified in-browser: Gradient Map→sepia duotone
correct, color pickers render with swatch+hex, console clean. 19 new ops total (I1+I2+I3).

## I4 — One-click presets  ✅
10 curated looks built from the op graph (Vivid, Dramatic, Warm Sunset, Cool Cinematic, Vintage, Matte Fade,
B&W Film, Sepia, Dreamy Glow, Cross Process). `applyPreset` store action appends a configured node stack as ONE
undoable command; Presets chip bar in the Properties panel. Verified in-browser: Vintage→warm/faded/vignette/
grain stack of 4 nodes, all editable + non-destructive, console clean.

## I5 — Adversarial audit of improvement-phase code  ✅
3-agent + verify audit of all 19 new ops + presets + color param. Clean bill of health: balanced FBO
acquire/release (no leaks, incl. multi-pass glow/box/motion), correct alpha/premultiply, bounds-checked
distorts, complete registry, valid presets. 1 confirmed fix: Color Temperature now runs in perceptual space
(was linear; hand-tuned gains suit perceptual + consistency with other color ops) — verified warm shift correct.

## I6 — Registry-driven Filter / Image menus  ✅
Top Filter and Image▸Adjustments menus are now generated from `opDefinitionsByCategory()` (grouped by
category with separators) instead of a hardcoded subset — all 40+ ops (incl. every I1-I3 addition) are now
discoverable from the menu bar and auto-update as ops are added. Verified: Filter menu lists all 17 filter ops.

## I7 — Clarity & Split Toning  ✅
2 pro adjustments: Clarity (midtone local contrast — gaussian high-pass × midtone-weight, multi-pass with
proper FBO release) and Split Toning (luma-preserving shadow/highlight color tints + balance, uses the color
param). Verified in-browser: both compile + render clean. 21 new ops total across the improvement phase.

## I8 — Cinematic presets (Teal & Orange, Bleach Bypass, Clarity Pop)  ✅
3 presets showcasing Split Toning + Clarity. 13 presets total. Verified: Teal & Orange applies its
split-toning/vibrance/clarity/vignette stack correctly; new chips appear in the Presets bar.

## Improvement-phase final audit  ✅
Second adversarial audit (I7 ops + I6 menu + I8 presets): 0 findings. Clarity/Split-Toning FBO-balanced +
math/color-space correct; menu refactor defensive; all 13 presets validated (types registered, params in range,
valid hex/tuples). Improvement phase: 21 new ops + color param + 13 presets + registry-driven menus, all
verified across two clean audits. 9 improvement commits (I1→I8 + audits).

## I9 — Auto-enhance suite  ✅
Histogram-driven one-click corrections (Image menu): Auto Levels (per-channel clip-stretch), Auto Color
(per-channel stretch + midtone gamma neutralization), Auto Contrast (luminance→value stretch), Auto White
Balance (gray-world gains via Channel Mixer). Each analyzes the active layer histogram (bridge.captureHistogram)
and appends a configured, still-editable Levels/Channel-Mixer node (one undoable command). Verified: Auto Levels
stretch + Auto WB gains computed correctly (in-range, non-NaN), render + console clean.

## I10 — Add-menu search  ✅
Search box at the top of the Properties +Add popover filters the 40+ ops by label (live, case-insensitive,
hides empty categories, "No matches" hint). Verified: typing "blur" narrows to Gaussian/Box/Motion Blur.

## I11 — Custom presets (save your own look)  ✅
"+ Save look" captures the active layer's effect stack as a reusable preset (localStorage-persisted); custom
chips appear in the Presets bar with a × to delete; applyPreset resolves built-in + custom and validates node
types (hasOp). Verified: save Teal&Orange stack → "Custom 1" with all 4 nodes → persists → re-apply recreates
the exact stack; console clean.

## I12 — Image transforms: Flip Horizontal / Vertical  ✅
Image menu flip via GPU texture+mask flip (render-flipped → copy back), model offset/rotation update, undo
via involution (re-flip; no resource backups). Verified: mirror correct, undo restores original, console clean.
(Rotate 90° intentionally deferred — dim-swap + mask-replacement + GL-orientation correctness can't be fully
verified on a single procedural sample; not worth shipping a possibly-mirrored rotate.)

## I13 — Chromatic Aberration, Film Grain, Kaleidoscope  ✅
3 creative ops: Chromatic Aberration (radial/linear per-channel RGB split, bilinear), Film Grain (luma-weighted
mono/color grain w/ size + seed), Kaleidoscope (N-segment radial mirror). Verified: all render, console clean,
Kaleidoscope visually correct (8-fold symmetry). Improvement phase op total: ~28 ops + 4 auto-enhance + flip.

## Improvement-phase audit #3  ✅
Audited I9 auto-enhance + I11 custom presets + I12 flip + I13 ops. 1 confirmed (medium): flipLayerResources
could leak the temp FBO if copyTexture throws → wrapped in try/finally. Refuted (correctly): "undo gets wrong
document" (involution undo is right), channelStretch NaN (norm clamped 0.05–0.95), meanNorm div-by-zero (bins
always 256). Custom presets + 3 new ops: no defects (robust storage, FBO-balanced, alpha preserved). Fix verified.

## I14 — Layer effects / styles (Drop Shadow, Outer Glow, Stroke, Color Overlay)  ✅
Non-destructive per-layer styles, rendered in the compositor (drop-shadow/outer-glow offset+blur behind →
layer → stroke/color-overlay on top), guarded to doc-sized unrotated raster layers so styleless/offset layers
use the existing path (zero regression). LayerStyle model + store actions (add/toggle/setParam/delete, undoable)
+ .gimpshop persistence + a full Styles editor in the Properties panel (per-style cards: color/opacity/distance/
angle/size/width/placement controls, enable/delete). Verified in-browser on a stamped test circle: all 4 styles
render + compose correctly, live param edits, undo logged, background layer unaffected, console clean.

## I15 — Layer-style presets  ✅
One-click style combos (Soft/Hard Shadow, Outline, Neon Glow, Sticker, Glow Pop) — data + applyLayerStylePreset
store action (undoable) + chip row in the Layer Effects section. Verified: "Sticker" applies white outline +
drop shadow correctly; console clean.

## I16 — Text layers  ✅
Editable text layers: TextContent model + canvas2d→texture renderer (src/lib/text.ts) + addTextLayer /
setTextContent store actions (clear-before-rerender, undoable) + Properties text editor (content textarea,
font, size, align, color, bold/italic) + Layer▸Add Text Layer menu + .gimpshop persistence (parseTextContent).
Text layers are raster-backed so they compose, take blend modes, AND layer effects. Verified in-browser:
add → edit content/size/color cleanly (no ghosting after fix) → drop-shadow on text → undo logged → console clean.
Known limits: edit via Properties (no on-canvas inline editing); re-render per change; text rasterized.

## Improvement-phase integration sweep  ✅
End-to-end regression test of the whole expanded editor together: base layer graded (Teal&Orange preset +
Auto Contrast = 5 nodes) → text layer "GIMPshop" with Neon Glow style preset → Flip Horizontal (mirrors all
layers incl. text) → undo×2 (styles correctly removed) → redo×2. Verified in-browser: all features compose
cohesively, undo/redo correct across feature types, console clean, no regression. 32 commits total.

## I17 — Gradient Overlay layer style  ✅
5th layer style: 2-color linear gradient (color1→color2 + angle + opacity) clipped to layer alpha, composited
src-over in linear. Compositor styleGradientOver shader/program/method + above-styles branch + UI param spec
(2 color pickers + angle + opacity). Verified: blue→magenta gradient fills the test circle; console clean.
Layer styles now: drop-shadow, outer-glow, stroke, color-overlay, gradient-overlay.

## I18 — Inner Shadow + Inner Glow (layer styles complete)  ✅
Final 2 layer styles via alpha-inset ring-sampled coverage shaders (inner-shadow = alpha receded toward light;
inner-glow = alpha near any edge), composited on-top via the verified buildStrokeOrOverlay/compositeStyleOver
pipeline (inherited FBO balance). Verified on test circle: cyan inner glow ring + inner shadow depth; console clean.
**Layer styles now at full Photoshop parity (7): Drop Shadow, Inner Shadow, Outer Glow, Inner Glow, Stroke,
Color Overlay, Gradient Overlay.**

## I19 — Image Rotate 90° CW/CCW  ✅ (rotate no longer deferred)
Rotate texture+mask into swapped-dim textures (render-rotate → recreate at swapped dims → copy back; masks
re-created after, since createLayerTexture disposes them), swap doc+layer dims, transform layer offsets; undo
via inverse rotation (no resource backup). The app already supports dynamic doc dims (Canvas Size), so the swap
propagates cleanly. Verified with an asymmetric marker: CW top-left→top-right (no mirror, direction fixed after
first test showed it inverted), undo restores landscape + orientation, dims swap, console clean. Image transforms
(Flip H/V + Rotate 90° CW/CCW) now complete.

## I19 audit + I20 — Rotate clean; more layer-style presets  ✅
Rotate audit: 0 findings (FBO/resource correct, mask captured before dispose, shader math + offset transforms
geometrically correct even for offset layers, undo inverse correct). Added 3 style presets showcasing the full
7-style set: Embossed (inner-glow+inner-shadow), Chrome (gradient-overlay+inner-shadow+stroke), Frosted Glass
(inner-glow+stroke+drop-shadow). Verified Chrome on test circle; console clean.

## I21 — Oil Paint, Tilt-Shift, Scanlines, High Pass  ✅
4 creative ops: Oil Paint (Kuwahara 4-quadrant min-variance, baked-radius single pass), Tilt-Shift (gaussian
blur + focus-band mix, multi-pass), Scanlines/CRT (line darken + horizontal RGB shift), High Pass (base − blur
+ 0.5 in perceptual, multi-pass — frequency separation/sharpening). Multi-pass ops reuse the audited blur→
composite→release pattern. Verified: all render + console clean; Scanlines visibly correct (CRT lines + RGB split).

## I22 — Comic, Sketch, Dither  ✅
3 artistic Stylize ops (single-pass, perceptual): Comic (posterize colors to N levels × Sobel-edge dark
outlines → cartoon/poster look), Sketch (Sobel magnitude → white-paper + pencil outlines), Dither (ordered
4×4 Bayer-matrix quantization to N levels → retro 1-bit cross-hatch). Verified on the generated sample:
Comic = flat color bands + ink edges, Sketch = white page w/ outline strokes, Dither = visible Bayer grid;
console clean (no shader-compile errors).

## I23 — Lens Flare + Light Leak  ✅
2 procedural "light FX" Stylize ops (single-pass, additive/screen in linear light):
- Lens Flare: positionable (posX/posY) bright core + halo ring + 6 tinted ghosts along the flare→center
  axis + anamorphic horizontal streak; aspect-corrected; warm color param; intensity/size controls.
- Light Leak: angled directional warm gradient (angle/coverage) screen-blended over the image; color param.
Verified on the generated sample: flare shows core+halo+streak+ghosts, leak washes the angled corner; console
clean. Audit caught + fixed one color-space slip (streak constant now srgb_to_linear before additive blend).

## I24 — Per-effect opacity / Fade  ✅
Node-level `opacity` (0..1, default 1) on every adjustment node — a force-multiplier that lets any of the
~40 filters be dialed back (Photoshop "Fade" / smart-filter opacity). Pipeline mixes each node's output with
its input in linear light via a new `effect-fade` shader + `mixTextures`, composing correctly with selection
clipping (opacity = strength, selection = spatial mask). Wiring: model field + effectsHash (cache-correct) +
createAdjustmentNode default + store setEffectOpacity/previewEffectOpacity (reuses param begin/commit draft for
undo) + NodeEditor "Effect Opacity" slider + .gimpshop parse (defaults to 1 for old files). FBO accounting
leak-free (opacity===1 path byte-identical to before). Verified on invert: 1.0=full, 0.5=half-muted, 0.0=pristine
original; build + console clean.

## I25 — New look presets (showcase new ops + Fade)  ✅
7 one-click looks built from the I22/I23 ops and per-node opacity: Pencil Sketch, Comic Book, Oil Painting,
Lomo (light-leak@0.8 + vignette), Tilt-Shift Mini, Cinematic Flare (split-tone + lens-flare@0.85 + vignette),
Retro Dither. Added optional `opacity` to OpPresetNode, honored (clamped) in applyPreset. Verified Cinematic
Flare composite renders correctly (teal/orange grade + softened flare + vignette); build + console clean.

## I26 — Bevel & Emboss layer style (+ serialization fix)  ✅
The iconic missing layer style — completes Photoshop-parity styles (now 8). Faux-3D inner bevel: estimates a
surface normal from the layer alpha gradient over a `size` window, lights it with a directional light (angle),
packs highlight (toward light) / shadow (away) weighted by `depth`, then composites highlight via screen +
shadow via multiply over the layer fill (clipped to alpha), at `opacity`. Params: highlightColor, shadowColor,
angle, size, depth, opacity. New "Beveled Button" style preset (bevel + drop-shadow).
**Bug fix:** `parseLayerStyles` allowlist in gimpshop.ts only had 4 of 7 types — it silently DROPPED
inner-shadow / inner-glow / gradient-overlay when loading a .gimpshop project (data loss introduced in I17/I18).
Now lists all 8 types. Verified bevel on a "BEVEL" text layer: light at 135° = highlight top-left/shadow
bottom-right; flipped to -45° = highlight bottom-right/shadow top-left; size/depth live-edit; console clean.

## I27 — Clouds (fBm render)  ✅
First generative/render op: fractal Brownian motion value-noise clouds. Params: scale (base frequency),
detail (1–8 octaves, dynamic-loop guarded), amount (0..1 blend with the layer below — composes with Fade),
low/high colors (gradient-mapped in linear), per-instance random seed (like the noise ops) for variation.
Aspect-corrected. Lets users synthesize fog/smoke/marble/plasma textures + atmospheric overlays. Verified:
amount=1 = pure cloud texture; amount=0.5/scale=5 = soft fog blended over the image; console clean.

## I28 — Glitch (databending)  ✅
Digital-glitch op: rows grouped into bands (blockSize); a per-band noise gate selects which bands tear, each
displaced horizontally by amount, with RGB channel separation (rgbShift) for chromatic tearing. Per-instance
seed. Distinct from the radial chromatic-aberration. Verified visible band displacement + cyan/magenta fringe;
console clean. Note: caught a GLSL ES reserved-word bug in verification (`active` is reserved) → renamed to
`gate`; this is exactly why each op is exercised in-browser, not just type-checked.

## I29 — Export at scale + Copy to Clipboard  ✅
Export & sharing upgrades. (1) Export As gains a **Scale** factor (25/50/100/200/300%) with a live target-size
readout (px). encode.ts resamples via a 2nd canvas drawImage (high-quality smoothing); the unscaled path is
preserved byte-for-byte (so .gimpshop asset save, which calls encodePixelsToBlob without scale, is unchanged).
(2) New **File ▸ Copy to Clipboard** — flattens the composite to PNG and writes it to the system clipboard via
`navigator.clipboard.write([ClipboardItem])`, guarded for unsupported browsers + wrapped in a toast.
Verified: scale dims exact (100×60 → 50×30 / 100×60 / 200×120; webp+jpeg at scale valid); native path
unchanged; clipboard write reaches the browser API (headless eval blocks it with NotAllowedError/focus as
expected — succeeds on a real user gesture). Build + console clean.

## I30 — Export background / matte option  ✅
Export As gains a **Background** select: Transparent · White · Black. For PNG/WebP, Transparent keeps the alpha
channel; White/Black flattens transparent pixels onto that matte. JPEG (no alpha) offers White/Black (defaults
White). Implemented via a new `flattenAlpha` option in encode.ts (JPEG always flattens; alpha-capable formats
flatten only when requested) + matte derived in exportComposite. Verified by unit test: PNG no-flatten keeps a
transparent pixel [0,0,0,0]; white→[255,255,255,255]; black→[0,0,0,255]; jpeg+black ~opaque black. Build + console clean.

## Hardening phase (resume-grade pass)

### R1 — Multi-agent adversarial audit  ✅
14-agent workflow across 7 dimensions (engine/FBO, serialization, state/undo, edge cases, types/dead-code,
a11y/UX, docs) with adversarial verification of high/critical findings. Surfaced an unbounded GPU-texture
leak (HIGH), createNewDocument missing a max-texture-size guard (HIGH), an uncaught eyedropper readback
(HIGH), parseEffects aborting on one bad node (MED), a hardcoded Color-panel HSV readout (MED), dead code,
and stale docs.

### R2 — Audit fixes  ✅
- **GPU leak**: `Command.dispose()` invoked only when a command leaves history permanently (depth/memory
  trim, redo-clear, clearHistory, coalesce); resource commands free their backup/final snapshot textures and
  populate `memoryBytes` so the history memory cap engages. Live-layer-creating ops (add/flatten/merge) left
  out by design (drop-source-dependent). `Compositor.disposeBackupResource` + `bridge.disposeBackup`.
- createNewDocument rejects NaN/oversized dims; eyedropper wrapped in try/catch; parseEffects skips malformed
  nodes; layer+effect opacity clamped on load; ColorPanel HSV derived via new `rgbToHsv`; toolbar color inputs
  + toast/error regions get accessible names / aria-live; removed 5 dead exports.

### R3 — Vitest suite (290 tests)  ✅
Test harness (Vitest + v8 coverage, node env, `@` alias) + 290 unit tests across the pure-function core.
Registry-integrity + history-disposal + serialization-validator tests guard the bug classes found in R1.
The fuzzy tests caught + we fixed a `fuzzySelect(diagonal:true)` infinite loop (queue overflow).

### R4 — Docs & README  ✅
README gains accurate feature counts (50 ops / 20 presets / 8 styles / 54 blend modes), a Testing & Quality
section, and correct run/test scripts; USER_GUIDE + ARCHITECTURE op/preset lists corrected; AGENTS panel list
+ Node version (`engines: node>=20`) fixed; added MIT LICENSE.

## I31 — Edit-menu clipboard workflow  ✅
Made the visible Edit clipboard commands real instead of disabled placeholders: Edit ▸ Copy Composite now uses
the existing PNG clipboard export path and Cmd+C dispatches it; Edit ▸ Paste / Place Image reads image blobs
from the async Clipboard API and routes them through the existing open/place importer (open when no document,
place as a new layer when a document exists). The existing browser paste-event path remains intact for Cmd+V.
Verified: `npm run build` clean; `npm run test` green (297 tests).

## I32 — Cut Pixels command  ✅
Edit ▸ Cut Pixels now works for the active unlocked raster layer instead of staying disabled. It copies the
active layer's selected pixels (or the whole layer when there is no selection) to the system clipboard as a PNG,
then clears the exact same selection coverage through the existing GPU paint/erase path so undo/redo uses the
resource-backed command history. Clipboard permission failure leaves pixels untouched. Cmd+X dispatches the same
command and the shortcuts dialog documents it.

## I33 — Clone Stamp tool  ✅
The toolbar's Clone tool is no longer decorative: Alt-click sets a document-space sample source, then dragging
paints sampled pixels from the active unlocked raster layer using the shared brush engine controls (size,
hardness, opacity, flow, spacing), active selection clipping, and the existing GPU image-apply path. Each stroke
is a single undoable resource command (`Clone stamp`). The options bar now shows clone brush controls plus the
Alt-click source hint.

## I34 — Canvas text insertion  ✅
The Text tool now places text where the user clicks instead of only existing as a toolbar shortcut to a
Properties-driven workflow. `addTextLayer` accepts an optional document-space point, clamps it inside the
canvas, creates uniquely named text layers, renders through the existing text-to-raster path, and selects the new
layer for immediate Properties editing. The options bar now tells users to click the canvas to add text.

## I35 — Zoom tool click behavior  ✅
The toolbar's Zoom tool now behaves like a real canvas tool: clicking zooms in around the clicked point,
Alt-clicking zooms out around the clicked point, and both paths reuse the existing viewport-centered
`zoomAtPoint` math plus the transient zoom readout. The options bar now documents the click / Alt-click gesture.

## I36 — Brush/Pencil paint blend modes  ✅
The paint options bar's Normal / Multiply / Screen selector now affects Brush and Pencil strokes instead of
being decorative. The GPU paint-coverage shader blends the selected foreground color against the destination
using Normal, Multiply, or Screen before compositing with brush coverage/opacity. Eraser, mask painting, bucket
fill, cut, and selection-derived coverage paths keep their existing behavior.

## I37 — Tool options honesty polish  ✅
The options bar now hides paint blend mode for Eraser, where it cannot apply, and shows an explicit "Erases
alpha" hint instead. Picker now documents its real gesture split: click samples foreground, Alt-click samples
background. This keeps the visible tool chrome aligned with actual canvas behavior.

## I38 — Honest Open Recent dialog  ✅
File ▸ Open Recent is no longer disabled clutter. It opens a recent-activity dialog showing stored image/project/
export metadata with timestamps, explains the browser security limitation that local files must be re-picked,
offers a direct Open picker button, and adds Clear Recent backed by localStorage cleanup. The app no longer
pretends it can reopen local files without a user gesture and file permission.

## I39 — Preferences dialog  ✅
Edit ▸ Preferences is no longer disabled. It opens a compact workspace dialog backed by existing app state:
show/hide rulers, show/hide panels, foreground/background color pickers, and reset colors. This removes another
dead menu item while keeping preferences scoped to real controls the editor already supports.

## I40 — Save Project As naming workflow  ✅
File ▸ Save Project As is no longer a duplicate of Save Project. It opens a filename dialog, normalizes and
sanitizes the requested name to a `.gimpshop` archive, then uses the existing project writer/download path.
Cmd+S still performs quick Save Project using the current saved name or document-derived default.

## I41 — New Layer dialog  ✅
Layer ▸ New Layer and Shift+Cmd+N now open a real dialog instead of silently creating a default layer. The
dialog offers a unique layer name plus transparent, white, foreground, or background fill options, and the store
creates the layer through the existing undoable resource bridge with linear-light fill colors.

## I42 — Active-layer status feedback  ✅
The status bar now shows the active layer name, type, and opacity beside tool/cursor/selection feedback, with
bounded truncation so long layer names do not shove the rest of the chrome out of view.

## I43 — Constrained Image Size scaling  ✅
Image ▸ Image Size now supports a Constrain proportions checkbox and live scale percentage readout. Width and
height stay linked by the current image ratio while the lock is enabled, while Image ▸ Canvas Size keeps its
independent width/height behavior.

## I44 — Anchored Canvas Size resizing  ✅
Image ▸ Canvas Size now has a nine-point anchor control. Resizing with a non-top-left anchor shifts raster
layer offsets by the appropriate canvas delta while keeping groups and adjustment layers document-aligned.
Focused store tests cover the legacy default and center-anchor offset behavior.

## I45 — Precise selection adjustment dialogs  ✅
Select ▸ Feather, Grow, Shrink, and Border now open radius dialogs instead of applying hardcoded pixel amounts.
Each dialog shows the current selection bounds, accepts a user-controlled radius, and dispatches through the
existing undoable selection commands.

## I46 — High-zoom pixel grid overlay  ✅
View ▸ Show Pixel Grid toggles a zoom-aware canvas overlay for pixel-level editing. The grid appears only at
high zoom, is bounded to the visible document area, and draws underneath selections and active tool overlays.

## I47 — Named custom look presets  ✅
Properties ▸ Presets ▸ Save look now opens a naming dialog instead of silently creating a generic Custom N
preset. The store sanitizes blank names, suffixes duplicates, persists the named preset, and focused tests cover
custom names plus duplicate-name suffixing.

## I48 — Named New Group workflow  ✅
Layer ▸ New Group now opens a naming dialog and creates the group through the existing undoable layer command
path. The store still supports quick unnamed group creation, while focused tests cover requested group names.

## I49 — Confirmed Clear History  ✅
Edit ▸ Clear History and the History panel Clear button now open a shared confirmation dialog before permanently
disposing undo/redo history. The current canvas remains unchanged, but the destructive history cleanup is no
longer a single accidental click.

## I50 — Confirmed custom look deletion  ✅
Custom look preset delete buttons now open a confirmation dialog before removing the preset from localStorage.
The saved-look lifecycle now has focused tests for naming, duplicate suffixes, and deletion by id.

## I51 — Layer menu active-layer controls  ✅
Layer ▸ Rename Layer, Show/Hide Layer, and Lock/Unlock Layer now expose active-layer controls that previously
required the Layers panel. Rename uses a dialog, all commands flow through the existing undoable store actions,
and focused store tests cover rename, visibility, and lock state changes.

## I52 — Add Text Layer dialog  ✅
Layer ▸ Add Text Layer now opens a dialog for initial layer name and text content instead of inserting the
default placeholder immediately. Canvas click-to-place text still works via the point-based API, and focused
tests cover both custom content/name and point-placement compatibility.

## I53 — Export As filename control  ✅
File ▸ Export As now includes a filename field, keeps the visible extension in sync with the chosen PNG/JPEG/WebP
format, and passes the requested name into the export pipeline. The exporter normalizes/sanitizes the final
download filename while Quick Export PNG keeps its fast document-name default.

## I54 — Duplicate Layer naming workflow  ✅
Layer ▸ Duplicate Layer now opens a naming dialog for deliberate menu-driven duplication, while Cmd+J and the
Layers panel still keep the fast duplicate behavior. The store accepts an optional duplicate root name and
focused tests cover named duplicates.

## I55 — Searchable Layers panel  ✅
The Layers panel now has a compact search field for dense documents. Filtering is case-insensitive, preserves
group ancestry, reveals matches inside collapsed groups without changing the saved collapsed state, highlights
direct matches, and disables drag-reorder while filtered so hierarchy edits stay predictable.

## I56 — Layer visibility isolation  ✅
The Layers panel and Layer menu now support Show Only This Layer plus Show All Layers, with Option-click on a
row eye icon as the fast solo shortcut. Visibility isolation is undoable, keeps parent groups visible for nested
targets, and avoids rewriting hidden descendants inside an isolated group.

## I57 — Layer color labels  ✅
Layers and groups can now be tagged with persistent color labels from the Layer menu or Layers panel context
menu. The Layers panel renders a compact color rail plus label text for fast stack scanning, the change is
undoable, and .gimpshop project loading validates unknown labels back to None for compatibility.

## I58 — Layer color filtering  ✅
The Layers panel now has a compact swatch filter for color labels, including All and unlabeled layers. Color
filters combine with text search, preserve parent-group context, reveal matches inside collapsed groups without
mutating collapse state, highlight direct matches, and disable drag-reorder while filtered.

## I59 — Layer stack jump ordering  ✅
Layer ordering now includes Move Layer to Top and Move Layer to Bottom in the Layer menu plus footer icon
buttons in the Layers panel. The commands are undoable, keep nested layers inside their parent group, preserve
the active layer, and focused tests cover top, bottom, and grouped-sibling behavior.

## I60 — Searchable History panel  ✅
The History panel now includes compact text search for dense edit timelines. Filtering is case-insensitive,
preserves original jump indices, includes the opened-document baseline, shows match counts, and keeps history
jumps wired to the exact underlying command state.

## I61 — Synced keyboard shortcut reference  ✅
Help ▸ Keyboard Shortcuts now renders from the same shortcut catalog used by the keymap, covering Clone Stamp,
Text, Free Transform, file/edit/layer/view commands, brush controls, and color shortcuts. Cmd+R now actually
toggles rulers to match the View menu, and focused tests guard that the dialog documents every declared command
and tool shortcut.

## I62 — Feathered lasso and marquee selections  ✅
Marquee and Lasso now expose a feather radius directly in the tool options bar, turning an existing hidden
selection parameter into an obvious professional control. Marquee, freehand lasso, polygon lasso, and wand
selection commits now share the same feather-application helper, so soft-edged selections behave consistently
whether they are dragged, double-clicked closed, or confirmed with Enter.

## I63 — Editable numeric color controls  ✅
The Color panel's RGB and HSV foreground fields are now real controls instead of read-only readouts. Editing R/G/B
updates the foreground swatch through clamped sRGB bytes, editing H/S/V updates it through a shared HSV-to-RGB
utility, and focused color tests cover primary hues, hue wrapping, clamping, and representative round-trips.

## I64 — Visible foreground/background swatch actions  ✅
Foreground/background swap and default-color reset now live in shared editor-store actions used by the X/D
keyboard shortcuts, Preferences, the Toolbar swatches, and the Color panel. The Toolbar and Color panel expose
compact icon buttons with shortcut-aware tooltips, so standard desktop color muscle memory is visible instead
of hidden behind the keyboard, and focused store tests cover swap/reset behavior.

## I65 — Active foreground/background numeric editing  ✅
The Color panel now has an explicit FG/BG target selector, and the RGB/HSV number fields edit the selected
foreground or background swatch. The active swatch is highlighted in both the stacked swatches and selector row,
so background color editing is no longer hidden behind the native color picker while foreground editing gets all
the precision controls.

## I66 — Reset Workspace command  ✅
Window ▸ Reset Workspace and Preferences now restore the default visible workspace chrome in one action: panels
shown, panel sections expanded, rulers on, and the pixel grid off. The command lives in the editor store so menu
and dialog controls share the same behavior, with focused store coverage for the full reset state.

## I67 — Active swatch HEX color entry  ✅
The Color panel now includes a HEX field for the selected FG/BG swatch. The field drafts typed input without
fighting partial values, commits valid 3- or 6-digit hex on Enter or blur, shows an invalid state for malformed
values, and shares a tested hex normalizer that canonicalizes colors to the app's #rrggbb format.

## I68 — Crop aspect ratio presets  ✅
The Crop tool now exposes Free, Square, 4:3, 3:2, and 16:9 ratio presets in the tool options bar. Crop drag
previews honor the selected ratio while retaining Shift-for-square and Alt-from-center modifiers, backed by a
shared tested rectangle constraint helper so future rectangular tools can reuse the same geometry.

## I69 — Marquee aspect ratio presets  ✅
Rectangular and elliptical marquee selections now share the same Free, Square, 4:3, 3:2, and 16:9 ratio presets
as Crop. The marquee tool keeps its own saved ratio preference, Shift still forces a square, and both selection
shapes use the shared tested rectangle constraint helper for predictable fixed-ratio selection bounds.

## I70 — Live rectangle measurement overlay  ✅
Marquee, Crop, and Free Transform previews now show a compact live pixel-size readout beside the active rectangle.
The overlay clamps inside the canvas viewport, uses the existing crisp pro chrome styling, and gives precision
feedback without changing the underlying document or history behavior.

## I71 — Move tool precision position controls  ✅
The Move tool options bar now exposes undoable X/Y position fields for the active unlocked raster layer instead
of falling back to generic Ready text. The shared editor store owns the rounded layer-offset command, locked
layers stay protected, and focused store tests cover precise positioning plus undo behavior.

## I72 — Free Transform numeric position and angle controls  ✅
Free Transform now exposes the active layer's X/Y position plus a numeric degree-based angle control in the tool
options bar. Rotation edits use an undoable editor-store command, locked layers remain protected, and focused
store tests cover rotate, undo, and locked-layer no-op behavior.

## I73 — Live pan-and-zoom-aware rulers  ✅
The canvas rulers now render real document ticks instead of hardcoded placeholder labels. A shared tested ruler
helper chooses readable 1/2/5-style intervals from the current zoom, clamps ticks to the visible document span,
and CanvasView maps those ticks to horizontal and vertical ruler chrome as the user pans and zooms.

## I74 — Active layer geometry status readout  ✅
The status bar now mirrors the active layer's rounded X/Y position, pixel size, and rotation angle beside the
layer name/type/opacity summary. This keeps the new Move and Free Transform precision controls visible in the
global editor chrome without opening an additional panel.

## I75 — Color panel swatches and recent colors  ✅
The Color panel now includes a compact professional swatch grid plus a recent-colors row for the active FG/BG
target. Foreground/background color updates are normalized through the editor store, recent colors dedupe with
most-recent-first ordering, invalid color writes no-op safely, and focused store tests cover history limits.

## I76 — Zoom and Hand precision viewport controls  ✅
Zoom and Hand tool options now expose an editable zoom percentage plus Fit and 100% viewport commands instead
of passive helper text or generic Ready state. The controls reuse the existing viewport store actions and stay
disabled when no document is open, keeping navigation controls available right where users expect them.

## I77 — Explicit Color Picker target controls  ✅
The Color Picker tool options now expose FG/BG target toggles instead of relying on passive helper text. Canvas
sampling uses the selected target by default while Alt temporarily flips to the alternate swatch, preserving the
fast desktop gesture and making the default behavior visible.

## I78 — Text tool content and size controls  ✅
The Text tool options bar now exposes initial text content and font size controls instead of passive helper text.
Click-to-place text uses those options plus the current foreground color, while the store still preserves the
existing menu/dialog and point-based text-layer APIs with focused tests for custom content, color, font size, and
clamping.

## I79 — Editable text position and line spacing  ✅
Text layers now expose precise X/Y position, font size, and line-height controls in the Properties panel instead
of hiding text geometry inside the model. Text edits are normalized in the editor store, clamping position and
typographic values to safe ranges while preserving invalid color/font updates, with focused tests covering the
new editable text path.

## I80 — Text-first Properties panel polish  ✅
Selecting a text layer now reads as a text-layer editing workflow instead of a generic raster/effects surface.
The Properties header labels text layers correctly, the text editor appears before histogram/adjustment details,
and the redundant adjustment empty state is hidden when text controls are already available.

## I81 — Text layer dialog style controls  ✅
Layer ▸ Add Text Layer now captures initial font size and color in the dialog instead of only name/content.
The dialog seeds size from the Text tool options and color from the current foreground swatch, then passes those
values through the existing undoable text-layer creation path so menu-created text matches canvas-created text.

## I82 — Text tool quick typography controls  ✅
The Text tool options bar now exposes bold, italic, and left/center/right alignment controls alongside content
and size. Canvas click-to-place text passes those choices into the existing text-layer model, with focused store
coverage proving initial alignment and style are preserved at creation time.

## I83 — Font-aware text creation  ✅
Text creation now carries font family through the same model path as content, size, color, and style. The Text
tool options bar and Layer ▸ Add Text Layer dialog share the same font list used by Properties, menu-created text
seeds from the active Text tool font, and focused store coverage proves custom font families survive creation.

## I84 — Styled Add Text Layer dialog parity  ✅
Layer ▸ Add Text Layer now also exposes bold, italic, and left/center/right alignment controls. The dialog seeds
those values from the current Text tool options and passes them through the existing text-layer creation path, so
menu-created text has the same up-front typography control as canvas click-to-place text.

## I85 — Line-height-aware text creation  ✅
Text creation now exposes line-height control before placement, not only after selecting an existing text layer.
The Text tool options bar and Layer ▸ Add Text Layer dialog both seed and pass line height into the text model,
with focused store coverage proving creation-time line height is preserved and clamped to the same safe range as
Properties edits.

## I86 — First-screen paste quick action  ✅
The empty canvas start panel now exposes Paste as a first-class quick action alongside New, Open, and Try Sample.
It reuses the existing clipboard image import path and turns the previous hidden "paste an image" hint into a
visible professional workflow, while the drag/drop hint now focuses on dropping images or .gimpshop projects.

## I87 — Honest first-screen project restore copy  ✅
The empty canvas start panel now explicitly says Open handles both regular images and .gimpshop projects. This
aligns the first-screen wording with the actual picker support and makes project restore discoverable without
requiring users to inspect the File menu first.

## I88 — First-screen recent activity  ✅
The empty canvas start panel now surfaces the three most recent image/project/export entries when recent activity
exists. It keeps browser limitations honest by asking users to pick the file again, while making prior work
visible immediately instead of burying it under File ▸ Open Recent.

## I89 — First-screen canvas presets  ✅
The empty canvas start panel now exposes HD, Print, and Square document presets directly below the primary New,
Open, Paste, and Sample actions. The presets reuse the same shared definitions as the New Document dialog, so
startup creation feels intentional and the preset vocabulary stays consistent.

## I90 — Explicit default canvas size copy  ✅
The empty canvas start panel's primary New action now states that it creates a 1600 x 1000 transparent document.
This removes the last mystery default from the startup panel and keeps the default action as transparent as the
new preset buttons.

## I91 — Wand and bucket edge quality controls  ✅
Magic Wand and Bucket Fill now expose Smooth/Hard edge toggles in the tool options bar instead of hiding their
existing antialias behavior in state. The controls wire directly into the fuzzy selection/fill engine, giving
users explicit control over soft region edges versus crisp hard fills.

## I92 — Alpha-aware fuzzy tool criteria  ✅
Magic Wand and Bucket Fill now expose Alpha as a first-class selection/fill criterion alongside Composite, RGB,
and HSV channels. This makes transparent-edge cleanup and opacity-based region work discoverable in the visible
tool chrome, backed by focused fuzzy-selection coverage for alpha-only matching.

## I93 — Contiguous fuzzy connectivity controls  ✅
Magic Wand and Bucket Fill now expose 4-way versus 8-way connectivity when contiguous mode is active, wiring the
existing diagonal-connectivity fuzzy-select engine option into visible tool chrome. The default remains the
previous 4-way behavior, while users can deliberately include corner-touching regions for faster cleanup work.

## I94 — Explicit fill opacity controls  ✅
Bucket Fill and Gradient now expose their own opacity control instead of silently borrowing Brush opacity. Fresh
sessions keep the previous full-strength fill behavior, while fill-tool opacity can now be adjusted without
surprising the next brush stroke.

## I95 — Honest Pencil hardness chrome  ✅
The Pencil tool no longer shows a Hardness slider that the paint engine ignores. Its options now show the fixed
hard-edge behavior directly, while Brush, Eraser, and Clone retain the real hardness control.

## I96 — Clone stamp canvas feedback  ✅
Clone Stamp now shows the active brush-size cursor ring like the other brush tools, and Alt-clicking a source
leaves a crisp blue source marker on the canvas overlay. This makes the clone workflow visible before dragging,
instead of hiding the sampled point behind a toast.

## I97 — Clone source resets on document change  ✅
Clone Stamp now clears its sampled source point when a different document is opened, created, or restored. The
new visible source marker can no longer linger from a previous canvas, keeping clone feedback tied to the active
document instead of stale ref state.

## I98 — Honest layer-mask commands  ✅
Layer-mask creation now refuses duplicate masks and requires a real active selection before creating a mask from
selection. The Layer menu, Layers panel footer, and layer context menus disable those commands up front, so mask
actions no longer appear available when they would silently overwrite or fall back to a plain white mask.

## I99 — Visible mask edit target  ✅
The status bar now reports whether the active layer target is Pixels, Mask, or Mask disabled, matching the
layer-mask thumbnail selection used by paint and fill tools. Mask thumbnails also gain explicit accessible labels
and hover titles, so the active paint target is no longer conveyed only by a small border highlight.

## I100 — Layer thumbnail pixel-target selection  ✅
Layer rows now treat the layer thumbnail and mask thumbnail as paired edit-target controls: clicking the layer
thumbnail explicitly returns painting and fills to layer pixels, while clicking the mask thumbnail targets the
mask. The active thumbnail gets the same accent ring in either mode, and deleting an active mask automatically
falls back to the layer pixel target so paint commands cannot hold a stale mask target.

## I101 — Fast mask enable toggle  ✅
Layer-mask thumbnails now follow the desktop-editor Shift-click gesture: normal click selects the mask for
editing, while Shift-click toggles whether the mask is enabled. The thumbnail hover copy exposes the gesture, and
the store now refuses mask-enable toggles when a layer has no mask so future callers cannot create invisible
mask state through a no-op-looking command.

## I102 — Newly added masks become the edit target  ✅
Adding a layer mask now immediately selects that mask as the active paint/fill target, matching the workflow users
expect when they add a mask and start brushing. Undo restores the previous pixel target, redo selects the mask
again, and undoing mask creation now also removes the transient GPU mask resource instead of leaving it hidden
behind document state.

## I103 — Color Picker sample source control  ✅
The Color Picker now exposes a Merged/Layer source toggle beside the foreground/background target control. Merged
keeps the previous composite sampling behavior, while Layer samples the active raster layer directly, giving
retouching and color-matching workflows the standard desktop-editor choice between visible result and source
pixels.

## I104 — Color Picker sample size control  ✅
The Color Picker now offers Point, 3x3, and 5x5 sample sizes. Point preserves the previous exact-pixel behavior,
while the averaged modes smooth noisy pixels from either the merged composite or active-layer source, making the
eyedropper more useful for real retouching and color-matching work.

## I105 — Honest default text-layer copy  ✅
Blank or fallback text layers now use New text instead of the stale Double-click to edit phrase. This keeps the
canvas content aligned with the real editing workflow, where text is edited through the Text tool options, Add
Text Layer dialog, and Properties panel rather than an unimplemented canvas double-click editor.

## I106 — Color Picker sample footprint overlay  ✅
The canvas now shows the Color Picker's actual sampling footprint under the cursor. Point, 3x3, and 5x5 modes
draw a crisp blue sample box, and active-layer sampling clips that box to the active raster layer's bounds so the
visual feedback matches the pixels being averaged.

## I107 — Color Picker sampled-color readout  ✅
Color Picker clicks now record the sampled hex color together with the target, source, sample size, and document
coordinate used for the pick. The status bar shows a compact swatch-backed Last pick readout while the picker is
active, and before the first pick it shows the current FG/BG, Merged/Layer, and Point/3x3/5x5 sampling setup.

## I108 — Color Picker on-canvas sample HUD  ✅
The Color Picker now anchors the last sampled color directly on the canvas with a crisp picked-pixel marker and a
compact swatch/hex HUD. The HUD reuses the existing sampled-color readout metadata, clamps inside the viewport,
and avoids extra hover readbacks so the confirmation is visible without adding sampling cost.

## I109 — Clone Stamp aligned source mode  ✅
Clone Stamp now exposes Fixed versus Aligned source behavior in the tool options bar. Fixed preserves the prior
repeat-from-source behavior for each new stroke, while Aligned records the first source-to-brush offset and reuses
it across later strokes until the source or active layer changes, matching a standard pro retouching workflow.

## I110 — Clone Stamp source HUD  ✅
Clone Stamp now labels the sampled source directly on the canvas with a compact HUD showing Fixed or Aligned mode
and the source coordinate. The HUD is clamped to the visible viewport and builds on the existing source marker, so
retouching state stays legible while painting without adding document mutations or extra sampling work.

## I111 — Clone Stamp layer/merged source control  ✅
Clone Stamp now exposes Layer versus Merged sample source controls. Layer preserves the prior active-layer source
behavior, while Merged samples the rendered document composite in document coordinates; switching source modes
clears aligned-stroke tracking so offsets cannot leak between incompatible source spaces.

## I112 — Confirmable crop preview controls  ✅
Crop no longer commits destructively on pointer release. Dragging now leaves a live crop preview with on-canvas
Apply and Cancel controls, while Enter and Escape keep their keyboard behavior. This makes crop edits deliberate
and reversible before the undoable crop command is created.

## I113 — Crop preview outside-area dimming  ✅
Crop previews now dim the document area outside the pending crop while keeping the selected crop, handles,
rule-of-thirds grid, measurement, and Apply/Cancel controls clear. The overlay clips to the real document bounds
so the viewport chrome stays clean while the soon-to-be-discarded pixels are visually obvious.

## I114 — Document-clamped crop preview chrome  ✅
Crop preview chrome now uses the same document-clamped rectangle as the crop command. Handles, rule-of-thirds
guides, measurements, and the Apply/Cancel action bar stay aligned with the pixels that will actually be kept,
and a drag entirely outside the document no longer presents a no-op Apply control.

## I115 — Adjustable crop preview handles  ✅
Live crop previews are now stable after pointer release and can be adjusted before Apply. Drag inside the crop
box to move it within the document, drag any of the eight handles to resize it, use the active crop ratio preset
or Shift-for-square while resizing, and get directional cursor feedback on every handle.

## I116 — Pixel-precise crop preview nudging  ✅
Live crop previews now respond to arrow keys before Apply. Arrow keys nudge the pending crop by 1 px, Shift+Arrow
nudges by 10 px, movement stays clamped inside the document, and the preview remains non-destructive until Enter
or the Apply control commits the crop command.

## I117 — On-canvas crop geometry controls  ✅
The live crop action bar now includes precise X, Y, W, and H numeric fields. Editing geometry reshapes the
pending crop preview inside document bounds without committing pixels, while the existing Apply/Cancel controls
and Enter/Escape shortcuts keep the destructive crop command deliberate.

## I118 — Paint tool status readout  ✅
Brush, Pencil, Eraser, and Clone now surface live brush settings in the status bar: size, hardness, opacity,
flow, spacing, plus Clone's Fixed/Aligned and Layer/Merged source state. Bracket-key size/hardness shortcuts and
slider edits now have immediate numeric feedback in the persistent editor chrome.

## I119 — Brush cursor hardness ring  ✅
Brush, Eraser, and Clone cursors now show a dashed inner hardness ring when the brush has a soft edge, while
Pencil keeps a single hard footprint. The canvas cursor now reflects both brush size and hardness directly,
including bracket-key and Shift+bracket adjustments.

## I120 — Clone Stamp linked source preview  ✅
Clone Stamp now previews the source footprint that corresponds to the current brush destination. The overlay draws
a dashed link from the clone brush cursor to the sampled source footprint, follows Fixed versus Aligned offsets,
respects Layer versus Merged source bounds, and reuses the same size/hardness rings as the destination cursor.

## I121 — Polished layer row metadata  ✅
Layer rows now show human blend mode names and compact state chips instead of internal blend IDs. Raster,
adjustment, and group rows summarize opacity, non-default group compositing, masks, enabled or paused effects,
and color labels in the same calm metadata line used throughout the panel.

## I122 — Layer target tooltips  ✅
Layer rows now use the app's styled tooltip system for visibility, pixel-target, and mask-target controls. The
tooltips reflect the current row state, expose Option-click solo visibility and Shift-click mask toggling, and
replace browser title popups with consistent pro-editor chrome.

## I123 — Legible history timeline phases  ✅
The History panel now labels every timeline row as an undo target, the current state, or a redo target. Rows expose
matching tooltip actions, mark the active state with aria-current, and dim future redo entries so history jumping
feels like a deliberate pro-editor timeline instead of a plain command list.

## I124 — History depth and memory stats  ✅
The History panel now surfaces compact Undo, Redo, and retained snapshot memory stats, including the configured
history memory limit in a tooltip. History accounting now includes redo-stack snapshots too, so the visible memory
number matches the GPU resources still retained for redo instead of underreporting after stepping backward.

## I125 — Effect stack row metadata  ✅
Properties effect rows now expose category, node opacity, and disabled state directly in the stack list, so the
non-destructive pipeline is scannable before selecting a node. The same tested opacity formatter feeds both the
row metadata and the detailed node editor, and Save Look now uses the app tooltip system instead of a browser title.

## I126 — Layer Effects card summaries  ✅
Layer Effects cards now show compact, tested summaries for opacity plus the most important style-specific values:
shadow distance/blur, glow size, stroke width/placement, overlay color, gradient angle, and disabled state. Style
labels now come from one shared helper, and enable/delete controls have state-aware tooltips and aria labels.

## I127 — Color harmony swatches  ✅
The Color panel now generates complementary, analogous, and triadic harmony swatches from the active foreground or
background color. Harmony swatches behave like regular swatches, include tooltip labels with exact hex values, and
share tested HSV rotation logic so color exploration is visible instead of hidden in manual channel edits.

## I128 — Foreground/background contrast readout  ✅
The Color panel now shows a live foreground/background contrast ratio with Low, AA, or AAA status and a compact
two-chip color preview. The ratio uses tested relative-luminance math, updates when either color changes, and keeps
the color relationship visible next to the existing swap/reset controls.

## I129 — Active color tint and shade ramp  ✅
The Color panel now generates a tested Tints & Shades row from the active foreground or background color. Three
lighter tints and three darker shades behave like normal swatches, include exact hex tooltips, and make tonal
exploration visible without manual RGB/HSV channel editing.

## I130 — Interactive HSV color field  ✅
The Color panel's spectrum area is now a real color control instead of decorative chrome. A saturation/value
field and hue strip update the selected foreground or background color by pointer drag or keyboard nudging,
with tested coordinate helpers for hue wrapping, clamped pointer offsets, and HSV plane mapping.

## I131 — Saved color palette  ✅
The Color panel now has a durable saved-colors palette in addition to transient recent colors. Users can pin the
active foreground or background color, reuse saved chips like normal swatches, and remove stale chips; the store
normalizes, dedupes, caps, persists, and ignores malformed palette writes through tested helpers.

## I132 — Copy active HEX color  ✅
The Color panel now has a Copy HEX action beside the editable HEX field. It copies the selected foreground or
background color as canonical uppercase #RRGGBB, reports success or browser clipboard errors through the app's
toast system, and uses a tested clipboard helper so normalization and unsupported-browser behavior stay reliable.

## I133 — Saved palette hue sorting  ✅
The saved-colors palette now includes a Sort by Hue control so curated colors can be organized deliberately after
capture. The tested sort keeps chromatic colors in hue-wheel order, places neutral colors afterward from light to
dark, normalizes/dedupes malformed input through the existing saved-color pipeline, and persists the sorted order.

## I134 — Copy saved palette  ✅
The saved-colors palette now has a Copy Palette action that exports the current saved colors as uppercase HEX
lines for design handoff, notes, CSS, or chat. The shared clipboard helper normalizes and dedupes palette text,
rejects empty palettes before touching the clipboard, and reports browser clipboard support errors through toasts.

## I135 — Paste saved palette from clipboard  ✅
The saved-colors palette now has a Paste Palette action that reads text clipboard HEX colors, imports them in
source order, moves existing matches forward, and keeps the existing saved-palette cap. Palette parsing accepts
copied lines, comma-separated values, CSS-style snippets, and shorthand HEX while avoiding false positives inside
ordinary words such as "background"; empty or unsupported clipboard reads report through the existing toast path.

## I136 — Confirmed clear saved palette  ✅
The saved-colors palette now has a guarded Clear Palette action for cleaning up imported or stale palette chips in
one step. The button is disabled for empty palettes, opens a confirmation dialog with the exact saved-color count,
clears through a tested store action, and reports the cleanup through the same toast system as copy/paste actions.

## I137 — Filter Add search count and clear  ✅
The Properties panel Add popover now makes filter discovery more deliberate: search uses a tested category helper,
shows the visible/total operation count, and exposes an inline clear button when filtered. Empty-result behavior is
unchanged, but users can now see search scope and reset quickly while browsing the 50+ operation library.

## I138 — Keyboard-fast Add filter search  ✅
The Properties panel Add popover now focuses the search field when opened and supports keyboard-fast insertion:
Enter applies the first visible filter to the active raster/adjustment layer, while Shift+Enter creates it as an
adjustment layer. A tested first-match helper keeps the shortcut path aligned with the visible filtered results.

## I139 — Arrow-key Add filter picker  ✅
The Properties panel Add popover now behaves more like a command picker: the first visible operation is highlighted
when search opens, ArrowUp/ArrowDown move through the visible filter list with wraparound, mouse hover syncs the
active row, and Enter/Shift+Enter apply the highlighted operation. Tested list and adjacency helpers keep keyboard
selection aligned with the filtered category order.

## I140 — Layers panel rename polish  ✅
Layer renaming is now an explicit, discoverable Layers panel action instead of a hidden double-click trick. Each
row exposes a compact Rename button and context-menu item, F2 starts renaming from the name control, edit fields
select their text on focus, Escape cancels safely, and blank/unchanged names no longer create undo-history noise.

## I141 — Smart duplicate layer naming  ✅
Duplicating layers now keeps the Layers panel readable by assigning sibling-aware copy names. Repeated duplicates
advance from "Layer copy" to "Layer copy 2" and beyond, while duplicating an existing copy continues the same
series instead of producing awkward names like "Layer copy copy". Store coverage verifies requested names still win
and default duplicate names stay predictable.

## I142 — Confirmed layer deletion  ✅
The Layers panel now routes destructive delete actions through a confirmation dialog that names the target layer and
warns when deleting a group will also remove nested layers. Bottom-toolbar deletes and row context-menu deletes share
the same path, with tested summary copy so single-layer and group deletes stay clear and undo-friendly.

## I143 — Confirmed Layer menu deletion  ✅
The top Layer menu now uses the same named delete confirmation as the Layers panel instead of deleting the active
layer immediately. Menu-driven deletes preserve the active target before confirming, warn about nested group
children through the shared summary helper, and keep destructive layer removal consistent across visible entry points.

## I144 — Smart Duplicate Layer dialog names  ✅
The Duplicate Layer dialog now proposes the same sibling-aware copy name that the duplicate command uses internally.
A shared, tested name-drafting helper prevents the dialog from suggesting awkward names like "Layer copy copy",
keeps copy numbering scoped to sibling stacks, and preserves requested custom duplicate names.

## I145 — Confirmed layer mask deletion  ✅
Layer mask deletion now uses the same deliberate confirmation pattern as layer deletion. The Layers panel context
menu and top Layer menu both name the masked layer before deleting its mask, with tested summary copy that rejects
missing or unmasked targets and reminds users the mask can be restored through History.

## I146 — Confirmed layer mask application  ✅
Applying a layer mask now asks for confirmation before baking the mask into raster pixels. The Layers panel context
menu and top Layer menu share tested confirmation copy that names the target layer, rejects invalid or non-raster
targets, and explains that the editable mask will be removed but can still be recovered through History.

## I147 — Confirmed image flattening  ✅
Flatten Image now asks for confirmation before collapsing the document into a single Background layer. The dialog
summarizes the visible layer count, masks, live effects, layer styles, hidden layers, and active selection state so
users understand exactly what will be rasterized or discarded while keeping the action undoable through History.

## I148 — Confirmed Merge Down  ✅
Merge Down now opens a named confirmation from both the Layer menu and Cmd+E before replacing the active/lower
source pair with a single raster layer. The dialog describes the destination layer name, visible-source compositing,
hidden source behavior, and any masks, live effects, or layer styles that will be baked into pixels.

## I149 — Confirmed Crop to Selection  ✅
Crop to Selection now asks for confirmation from the Image menu before changing document dimensions. The dialog
summarizes the original canvas size, target selection origin and size, raster layers and masks that will be cropped,
and the offset/selection cleanup that happens while keeping the command undoable through History.

## I150 — Confirmed Clear Recent  ✅
Open Recent now asks for confirmation before clearing the recent-file list. The dialog summarizes the number and
types of recent entries and reassures users that clearing the list does not delete files from disk or alter the
current document, making app-state cleanup feel deliberate instead of abrupt.

## I151 — Confirmed Reset Workspace  ✅
Reset Workspace now disables itself when the layout is already at defaults and asks for confirmation before changing
panel/ruler/grid state. The shared dialog explains exactly which workspace settings will be restored while reassuring
users that the current document, layers, and history remain untouched.

## I152 — Duplicate adjustment nodes  ✅
The Properties panel effect stack now supports duplicating an adjustment node directly from each row. Duplicates are
deep-cloned, inserted immediately after the source node, selected for editing, and tracked as undoable history, making
non-destructive look-building faster without forcing users to recreate tuned parameters by hand.

## I153 — Effect stack bypass  ✅
The Properties panel now has a stack-level bypass/enable control for the active layer's adjustment nodes. It reflects
all-active, all-bypassed, and mixed stacks, flips the whole stack in one undoable history command, and skips no-op
history entries when the requested stack state is already current.

## I154 — Duplicate layer effects  ✅
Layer Effects cards now expose a duplicate action for tuned shadows, glows, strokes, overlays, and bevels. Duplicates
are deep-cloned, inserted immediately after the source style, preserve enabled state and params, and are undoable as a
single named history command so users can build style variants without recreating settings by hand.

## I155 — Layer effects stack bypass  ✅
The Layer Effects section now has a stack-level bypass/enable control that mirrors the adjustment stack workflow. It
reflects all-enabled, all-bypassed, and mixed style stacks, flips every layer style in one undoable history command,
and avoids no-op history entries when the requested state is already current.

## I156 — Reorder layer effects  ✅
Layer Effects cards now support drag reordering through a dedicated grip handle, matching the adjustment-node stack
workflow without making sliders or color inputs draggable. Reorders are tracked as one undoable history command and
self-drops are ignored so the history stack stays clean.

## I157 — Custom layer effects presets  ✅
The Layer Effects section now lets users save the active layer's tuned style stack as a reusable custom preset. Custom
style chips persist in localStorage, preserve ordering plus enabled/disabled state, apply as fresh undoable layer
effects, and can be deleted with the same confirmation pattern used by adjustment looks.

## I158 — Full-fidelity saved looks  ✅
Custom adjustment looks now preserve per-node Fade opacity and enabled/bypassed state when saved and reapplied. Saved
looks still instantiate fresh nodes and remain undoable, but a deliberately muted or partially faded stack now comes
back exactly as tuned instead of silently resetting to fully enabled, full-strength nodes.

## I159 — Smarter History icons  ✅
The History panel now uses a shared, tested command-icon classifier instead of local label guessing. Timeline rows
honor explicit command icons, distinguish masks, selections, transforms, file commands, paint/fill actions, layers,
adjustments, and layer effects, and keep tricky labels like Paint stroke, Crop to Selection, and Change layer opacity
under the icon family users expect.

## I160 — Paste HEX active color  ✅
The Color panel's active FG/BG HEX control now has a visible Paste action beside Copy. Pasted clipboard text flows
through the shared palette parser, accepts CSS snippets or shorthand HEX, applies the first normalized color to the
currently selected foreground/background swatch, and reports success or clipboard errors through the existing toast
path so color transfer feels like a real desktop-editor workflow.

## I161 — Layered sample project  ✅
Try Sample now opens a real layered demo instead of one flat generated raster. The sample contains a base plate,
a grouped design stack, separate screen/soft-light raster layers, a styled hero card, color labels, live layer
effects, and a top cinematic adjustment layer, with focused model tests proving the sample advertises the editor's
actual non-destructive layer workflow.

## I162 — Editable sample text layer  ✅
The layered sample now includes a real editable text layer selected on open, instead of baking all headline copy
into the hero card pixels. The text layer keeps its Text panel metadata, uploads rendered text pixels as its own
raster resource, carries visible layer styles, and is covered by sample-model tests so Try Sample immediately
lands users on a workflow they can edit.

## I163 — Masked sample bloom layer  ✅
Try Sample now demonstrates an enabled layer mask on the Screen light blooms layer instead of leaving masks out of
the demo project. The bloom layer uploads a generated feathered spotlight mask, keeps the mask linked and enabled
on open, and has focused sample tests covering both mask metadata and the procedural mask data shape.

## I164 — Polished creation dialog controls  ✅
The New Document dialog now presents preset tiles with their exact pixel dimensions and highlights the currently
matching size, so HD/Print/Square are self-explanatory instead of cryptic labels. Text styling and canvas-anchor
icon controls now use the app's styled tooltip system instead of native browser title popups, keeping dialog chrome
consistent with the rest of the editor.

## I165 — Visible layer mask creation menu  ✅
The Layers panel bottom toolbar now opens a mask creation menu instead of only offering a white mask shortcut.
Users can create white masks, black masks, or masks from the current selection from the always-visible layer
controls, with tested enablement logic so selection masks only activate when a selection exists and masked layers
do not offer duplicate mask creation.

## I166 — Pixel Grid preference  ✅
Preferences now includes the Pixel Grid workspace display toggle alongside rulers and panels, with helper text that
explains the grid appears at high zoom. Workspace checkboxes also get a real focus-border state, making the dialog a
more complete and keyboard-friendly place to tune editor chrome instead of leaving Pixel Grid hidden only in View.

## I167 — Searchable keyboard shortcuts  ✅
The Keyboard Shortcuts dialog now has a search field, visible/total shortcut count, clear action, and empty state so
users can find actions or key chords like Brush, Duplicate layer, or Cmd+J without scanning every section. Shortcut
filtering is covered by keymap tests and resets when the dialog closes, keeping the power-user help surface tidy.

## I168 — Searchable Open Recent  ✅
Open Recent now has a search field, visible/total count, clear action, and no-match state so a longer recent list
can be narrowed by file name or kind while keeping the browser re-pick explanation honest. Recent filtering is
covered by focused tests and resets when the dialog closes, matching the polish of the searchable shortcuts dialog.

## I169 — Adjustment stack quick starts  ✅
The Properties panel no longer leaves an empty live-adjustment stack as a dead text row. Empty stacks now show a
polished empty state with one-click Brightness-Contrast, Levels, and Curves quick starts, falling back to creating an
adjustment layer when the active target cannot host effects directly. The quick-start metadata is covered by tests.

## I170 — Layer effects quick starts  ✅
The Properties panel now treats an empty Layer Effects stack as an invitation to style, not a dead placeholder.
Empty stacks show a polished state with one-click Drop Shadow, Stroke, and Outer Glow actions while preserving the
full Add menu, preset chips, and save-preset workflow. The quick-start metadata is covered by focused tests.

## I171 — Actionable Layers empty state  ✅
The Layers panel no longer leaves empty layer lists or filter misses as plain labels. Empty documents now offer
one-click Add Layer and Add Group actions from the list area itself, while search or color-label misses explain the
filter state and provide a Clear filters recovery action. The empty-state decision copy is covered by focused tests.

## I172 — Actionable History empty state  ✅
The History panel now uses the same polished empty-state treatment as the other pro panels. With no document it
explains why no timeline is available, and when a history search hides every row it shows a focused no-match state
with a Clear search recovery action. The state decision copy is covered by focused history tests.

## I173 — Saved palette starter state  ✅
The Color panel's empty Saved palette is now a real starter workflow instead of a lone low-context button. It explains
saved palettes, previews the active color, offers a labeled Save action for that exact HEX value, and keeps Paste
palette available from the empty state itself. The empty-state copy and color normalization are covered by tests.

## I174 — Actionable Open Recent empty state  ✅
The Open Recent dialog now treats empty and no-match states as recoverable workflow states. A new empty recent list
offers an Open file action directly in the dashed state, while filtered misses explain the search state and provide a
Clear search action. The empty-state decision copy is covered by focused recent-file tests.

## I175 — Actionable Properties empty state  ✅
The Properties panel no longer stops at a passive “select a layer” message when nothing can be edited. With no
document, it offers Open image and Try sample actions through the canvas action bridge; with a document but no active
target, it offers Add layer and Add Curves actions from the panel itself. The empty-state action metadata is covered
by focused tests.

## I176 — Clear picker target guidance  ✅
The Color Picker options now explain the actual click behavior inline: normal clicks write to the selected FG/BG
target, while Alt-click temporarily samples the opposite target. The guide also reflects merged-vs-layer sampling and
point/area sample size, with focused tests covering both foreground and background primary targets.

## I177 — Tool-specific paint status labels ✅
The status bar no longer labels every paint-like tool as "Brush". Shared paint settings now display under Brush,
Pencil, Eraser, or Clone according to the active tool, keeping eraser and clone feedback semantically honest while
preserving the existing compact size/hardness/opacity/flow/spacing readout. The label mapping is covered by focused
tool-status tests.

## I178 — Selection and fill option guide chips ✅
Magic Wand and Bucket Fill now explain their dense option state directly in the options bar. Dynamic guide chips
summarize threshold, all-similar versus contiguous behavior, 4-way/8-way connectivity, layer versus merged sampling,
edge smoothing, and wand feathering, so selection and fill tools read like deliberate pro controls instead of
abbreviations. The summary text is covered by focused tool-status tests.

## I179 — Gradient recipe guide chip ✅
The Gradient tool now gets the same scan-friendly treatment as selection and fill tools. A dynamic options-bar chip
summarizes the active shape, FG/BG versus transparent ramp, sRGB versus linear-light interpolation, direction, dither
state, and fill opacity, so the gradient recipe is readable without mentally stitching together every compact
control. The summary text is covered by focused tool-status tests.

## I180 — Selection intent guide chips ✅
Marquee and Lasso now expose the same scan-friendly summary treatment as the other dense tool options. Their guide
chips summarize selection combine intent, shape or lasso mode, marquee ratio, and feather edge, while Magic Wand's
existing guide now includes New/Add/Subtract/Intersect intent as part of its summary. The selection guide text is
covered by focused tool-status tests.

## I181 — Text typography guide chip ✅
The Text tool now summarizes its typography recipe directly in the options bar. The guide chip shows the active
font, rounded size, regular/bold/italic style, alignment, and line-height value alongside the existing content,
font, size, line, style, and alignment controls, so click-to-place text reads like a deliberate design workflow.
The text summary is covered by focused tool-status tests.

## I182 — Move and transform target guide chip ✅
Move and Free Transform now explain their numeric geometry target state in the options bar. Editable raster layers
show the active layer name, rounded x/y position, pixel dimensions, and transform angle where relevant, while empty,
locked, group, and adjustment targets explain why numeric controls are unavailable instead of leaving disabled fields
to speak for themselves. The target summary is covered by focused tool-status tests.

## I183 — Crop workflow guide chip ✅
The Crop tool now explains its workflow before a crop box exists. The options bar pairs the existing ratio selector
with a guide chip that summarizes draw-to-start, the active ratio, handle/field refinement, Enter to apply, and Esc
to cancel, making the crop workflow discoverable before the in-canvas geometry HUD appears. The crop guide text is
covered by focused tool-status tests.

## I184 — Viewport zoom step buttons ✅
Zoom and Hand tool options now expose icon buttons for zooming out, zooming in, and fitting the document alongside
the exact zoom percentage and 100% controls. The step buttons reuse the editor's 1.2 zoom factor and 2%-6400% bounds,
with focused helper tests covering stepping, clamping, and non-finite zoom recovery.

## I185 — Context-rich toolbar color well ✅
The side toolbar color well now behaves more like a pro editor control: foreground and background swatches expose
normalized HEX values in their accessible labels and tooltips, while swap and reset controls show the active FG/BG
context alongside their shortcuts. The label formatting is covered by focused toolbar color tests.

## I186 — Canvas viewport control cluster ✅
The always-visible canvas HUD now acts like a real viewport control cluster with zoom out, live zoom percent, zoom in,
fit, and actual-size controls. The HUD, Zoom/Hand options, and View menu all reuse the same tested zoom-step helper,
keeping the editor's 1.2 zoom factor and 2%-6400% bounds consistent across visible entry points.

## I187 — Canvas inspection toggles in the HUD ✅
The canvas HUD now brings ruler and pixel-grid toggles into the same always-visible viewport cluster instead of
leaving them buried in View or Preferences. The toggles show active pressed state, keep shortcut-aware tooltips for
rulers, explain the pixel-grid zoom threshold, and wrap safely on narrow canvases. HUD toggle labels are covered by
focused tests.

## I188 — Contextual status-bar tool hints ✅
The status bar now includes a compact Hint readout that changes with the active tool and document state. It tells
users the next useful gesture for paint, clone, move, transform, selection, crop, fill, gradient, text, picker, zoom,
and hand workflows, including blocked-layer guidance and selection-clear hints when relevant. The hint copy is
covered by focused tests.

## I189 — Pixel Grid keyboard path ✅
Pixel Grid now has a pro-editor keyboard shortcut, Cmd+', that is advertised in the View menu, Keyboard Shortcuts
dialog, and canvas HUD tooltip. The global keymap toggles the grid only when a document is open, and keyboard zoom
commands now reuse the same tested zoom-step helper as the HUD, options bar, and View menu.

## I190 — Selection quick actions on canvas ✅
Active selections now get a compact canvas HUD that shows the selection bounds and feathering beside quick Deselect
and Invert buttons. The actions use the editor's undo-safe selection commands, advertise their keyboard shortcuts in
tooltips, and keep common selection cleanup available without leaving the canvas. The HUD text is covered by focused
tests.

## I191 — Visible panel restore rail ✅
Hiding the right panel dock no longer leaves the workspace without an obvious way back. When panels are hidden, the
canvas gains a slim right-edge restore button with a tooltip for Layers, Properties, History, and Color, preserving
the expanded canvas workspace while making the action reversible without a menu dive. The restore copy is covered by
focused tests.

## I192 — Clone tool recipe guide chip ✅
The Clone tool options now explain the full retouching recipe in the same scan-friendly format as selections, fill,
gradient, text, crop, and geometry tools. Its guide chip summarizes Alt-click source setup, fixed versus aligned
sampling, layer versus merged sampling, size, hardness, opacity, and flow, replacing the loose one-off source hint
with tested copy that matches the active controls.

## I193 — Paint-family recipe guide chips ✅
Brush, Pencil, and Eraser now get the same scan-friendly recipe treatment as Clone and the other dense tools. Brush
and Pencil chips summarize pixel painting, active blend mode, size, edge behavior, opacity, flow, and spacing, while
Eraser explicitly says it removes alpha instead of implying a blend mode applies. Clone's chip now sits with the rest
of the paint dynamics and includes spacing too. The paint-family guide copy is covered by focused tool-status tests.

## I194 — Actionable Recent colors empty state ✅
The Color panel's Recent strip no longer collapses to a bare placeholder before color history exists. Empty Recent now
explains how the session history fills, previews the active color, and offers a Save action that promotes the current
color into the saved palette, matching the more polished Saved palette starter treatment. The recent empty-state copy
is covered by focused tests.

## I195 — Document structure status readout ✅
The status bar now summarizes the document structure alongside size, DPI, and memory. It reports layer count,
visibility, hidden layers, masks, live effect nodes, and layer styles in one compact readout, giving users a quick
pro-editor sense of document complexity without opening panels. The summary formatting is covered by focused
document-stats tests.

## I196 — Explicit document save-state readout ✅
The status bar no longer relies on a tiny filename asterisk as the only save-state signal. It now shows a clear
State readout for unsaved new documents, dirty saved projects, clean saved projects, clean opened images, and the no
document state, making project risk visible in the same place as document size, structure, and memory. The copy is
covered by focused document-stats tests.

## I197 — Export outcome summary ✅
The Export As dialog now shows a compact outcome summary instead of leaving users to infer consequences from separate
fields. It reports the final pixel dimensions, native versus scaled output, PNG/JPEG/WebP encoding, quality for lossy
formats, and whether alpha is preserved or flattened to the chosen matte. The summary formatting is covered by focused
export tests.

## I198 — Export filename download preview ✅
The Export As dialog now previews the exact sanitized download name below the file-name field. It reflects extension
changes when switching PNG/JPEG/WebP, sanitizes unsupported filename characters, and explains the Untitled fallback
for blank names, so the export path no longer hides a last-second rename behind the browser download. The preview
logic is covered by focused export tests.

## I199 — Save Project filename download preview ✅
The Save Project As dialog now mirrors the export flow by previewing the exact sanitized .gimpshop download name.
It strips repeated project extensions, sanitizes unsupported filename characters, and explains the Untitled fallback
for blank names, making project-archive saves as transparent as image exports. The preview logic is covered by focused
project tests.

## I200 — New Document setup summary ✅
The New Document dialog now previews the canvas it will create before users commit. It summarizes final pixel
dimensions, DPI, and fill/background choice in the same compact outcome style as export and save dialogs, making the
first canvas creation feel deliberate instead of field-only. The setup summary formatting is covered by focused
document-preset tests.

## I201 — New Layer setup summary ✅
The New Layer dialog now previews the raster layer it will create before users commit. It summarizes the final layer
name or automatic-name fallback, raster type, document-sized dimensions, and transparent/white/foreground/background
fill behavior, keeping layer creation as explicit as the New Document, Export, and Save dialogs. The setup summary
formatting is covered by focused layer-meta tests.

## I202 — Text Layer setup summary ✅
The Add Text Layer dialog now resolves its name, copy, font, size/style, alignment, line height, and color controls
into a compact preview before users commit. Long or multi-line text is collapsed into a safe snippet, blank names and
empty copy get explicit fallback labels, and custom font/color inputs are normalized in the summary. The setup summary
formatting is covered by focused text-options tests.

## I203 — Layer stack edit summaries ✅
The New Group, Duplicate Layer, and Rename Layer dialogs now show compact outcome previews before users commit stack
changes. Group creation summarizes the empty container and document bounds, duplication previews the source layer's
current metadata, and rename distinguishes a real rename from blank or unchanged names. The Rename button is disabled
for no-op names so the dialog no longer offers an action that the store ignores. The summary formatting is covered by
focused layer-meta tests.

## I204 — Geometry change previews ✅
The Canvas Size and Image Size dialogs now preview whole-document geometry changes before users apply them. Canvas
resizing shows source-to-target dimensions, signed width/height deltas, and the selected anchor, while image scaling
shows source-to-target dimensions, per-axis scale percentages, and whether proportions are locked. The summary cards
use the same compact outcome style as the layer and export dialogs, and the formatting is covered by focused
dimension tests.

## I205 — Selection adjustment previews ✅
The Feather, Grow, Shrink, and Border selection dialogs now preview the adjustment before users apply it. The result
guide shows current bounds, rounded radius, clipped grow/feather/border outer bounds, shrink envelopes, and explicit
may-empty/unchanged states where exact mask shape can differ from rectangular bounds. The summary formatting is
covered by focused selection-adjustment tests.

## I206 — Preferences state summary ✅
The Preferences dialog now opens with a compact current-state summary for workspace visibility and color settings. It
shows ruler, pixel-grid, and panel visibility, normalized foreground/background colors, and whether the workspace has
anything to reset, giving users an immediate read on what the toggles mean before they change settings. The summary
formatting is covered by focused preferences tests.

## I207 — Shortcut search recovery state ✅
The Keyboard Shortcuts dialog now treats a failed search as an actionable state instead of a bare placeholder. Empty
results show the searched term, explain that no shortcut actions or key chords matched, and offer a Clear search
button directly in the result area. The empty-state copy is covered by focused keymap tests.

## I208 — History search recovery copy ✅
The History panel now carries the active search term into its empty state when filtering hides every timeline row.
Instead of a generic no-match message, it says which history query failed and keeps the inline Clear search recovery
action, making history filtering feel as deliberate as shortcut search. The empty-state copy is covered by focused
history tests.

## I209 — Layer filter recovery copy ✅
The Layers panel now carries active search and color-label filters into its empty state when no layers match. The
empty state names the failed query, the selected color label or unlabeled filter, and keeps the Clear filters recovery
action, making layer-stack filtering as explicit as shortcut and history search. The copy is covered by focused
layer-meta tests.

## I210 — Operation search recovery state ✅
The Properties panel's Add filter/adjustment popover now treats a failed operation search as an actionable recovery
state instead of a bare "No matches" line. Empty results name the searched filter/adjustment text, explain that no
operations matched, and offer a Clear search button directly in the result area. The empty-state copy is covered by
focused op-search tests.

## I211 — Recent file search recovery copy ✅
The Open Recent dialog now carries the active search term into its empty state when no remembered files match. Empty
results name the failed recent-file query and keep the Clear search recovery action, making recent-file filtering as
explicit as shortcut, history, layer, and operation search. The copy is covered by focused recent-file tests.

## I212 — Color picker recipe guidance ✅
The Color Picker options now explain the active sampling recipe in plain language instead of shorthand. The guide
spells out which swatch a click updates, which swatch Alt updates, whether sampling reads the merged composite or
active layer, and whether the picker is using a point sample or averaged area. The picker guide now uses the same
compact tooltip-backed pill as the other tool recipes, and the copy is covered by focused tool-status tests.

## I213 — Paint fixed-behavior chips ✅
The Pencil and Eraser options now explain their fixed behaviors instead of showing bare static labels. Pencil's
Hard edge chip clarifies that hardness is locked at 100%, and Eraser's Erases alpha chip clarifies that it removes
layer alpha instead of applying a paint blend mode. Both chips now use the same tooltip-backed treatment as the rest
of the option-bar guidance, with the behavior copy covered by focused tool-status tests.

## I214 — Compact option field labels ✅
The dense numeric fields in the tool options bar now keep their compact visible labels while exposing full accessible
names and hover guidance. Abbreviations like Thr, Fea, and Spc are now backed by tool-specific meanings such as Magic
wand threshold, Selection feather radius, Magic wand feather radius, Bucket fill threshold, and Brush spacing, so the
professional compact layout no longer depends on users guessing the label. The metadata is covered by focused
tool-status tests.

## I215 — Option slider guidance ✅
The tool options bar sliders now keep their compact visible labels while exposing full accessible names and hover
guidance. Size, Hard, Opac, and Flow are now backed by tool-specific meanings such as Brush size, Brush hardness,
Brush opacity, Brush flow, and Fill opacity, so repeated compact labels no longer hide whether a slider affects paint
strokes, fills, or gradients. The slider metadata is covered by focused tool-status tests.

## I216 — Toolbar shortcut accessibility ✅
The main toolbar now exposes the same shortcut affordance to assistive technology that sighted users see in tooltips.
Tool buttons keep their visual shortcut hints, while their accessible labels now include the displayed shortcut and
their aria-keyshortcuts values normalize app-style chords such as Cmd+T into ARIA-friendly Meta+T. The shortcut
normalization and toolbar labels are covered by focused keymap tests.

## I217 — Color shortcut accessibility ✅
The foreground/background color action buttons now expose their shortcut affordances consistently across the main
toolbar and Color panel. Swap and reset still show X and D in their tooltips, and their accessible labels now include
the same shortcut text while aria-keyshortcuts exposes the normalized key chords. The shared color-action labels are
covered by focused toolbar-color tests.

## I218 — Color panel action context ✅
The Color panel's swap and reset color buttons now use the same context-rich tooltip copy as the main toolbar. Swap
shows the current foreground/background HEX values alongside the X shortcut, and reset spells out the default black
and white targets alongside the D shortcut, keeping both color-control surfaces equally explicit. The shared tooltip
copy is covered by focused toolbar-color tests.

## I219 — Color target button context ✅
The Color panel's FG and BG target buttons now keep their compact labels while exposing the current HEX value and
target-selection meaning in accessible labels and tooltips. Active targets are described as the current edit target,
and inactive targets explain that clicking will select them for color edits. The shared target-button copy is covered
by focused toolbar-color tests.

## I220 — Color edit swatch context ✅
The Color panel's large foreground and background edit swatches now use the same HEX-aware labels and edit tooltips as
the main toolbar swatches. The color wells still keep their compact overlapping Photoshop-style layout, but hovering or
focusing them now reveals the normalized foreground/background color being edited instead of generic color labels. The
shared swatch copy is covered by focused toolbar-color tests.

## I221 — Color swatch label normalization ✅
The Color panel's palette, recent, saved, harmony, and tint/shade swatches now share normalized HEX labels and
tooltips instead of mixing raw lowercase color strings with uppercased display copy. Saved color deletion, recent
color reuse, harmony picks, and tone picks now all expose the same polished color naming style. The shared swatch
label helpers are covered by focused toolbar-color tests.

## I222 — Color channel input guidance ✅
The Color panel's compact RGB and HSV fields now keep their R/G/B/H/S/V labels while exposing full
foreground/background channel names and value ranges in accessible labels and tooltips. Red, green, blue, hue,
saturation, and value controls now describe what they edit instead of relying on single-letter labels alone. The
channel metadata is covered by focused toolbar-color tests.

## I223 — Color spectrum interaction guidance ✅
The Color panel's saturation/value field and hue strip now expose the same hover guidance as the rest of the compact
color controls. Their accessible labels still report the current saturation, value, and hue, while their tooltips now
spell out that users can drag or use arrow keys, with Shift for larger steps. The spectrum control copy is covered by
focused color-picker-control tests.

## I224 — Color HEX field guidance ✅
The Color panel's HEX row now names the active foreground/background target instead of relying on a bare compact
label. The field tooltip explains accepted #RGB and #RRGGBB formats plus Enter/Escape behavior, copy and paste buttons
name the active target and normalized HEX value, and invalid drafts now show a small format message linked to the
input. The shared HEX metadata is covered by focused toolbar-color tests.

## I225 — Saved palette action context ✅
The Color panel's Saved palette icon strip now describes the current palette state instead of using generic button
labels. Copy, clear, and sort actions include the saved-color count when available, disabled states explain why there
is nothing to copy, clear, or sort, and the save action names the active HEX value or explains when it is already
saved. The action metadata is covered by focused saved-color tests.

## I226 — Recent color target context ✅
The Color panel's Recent swatches now explain which foreground/background target a picked color will update instead
of using generic recent-color labels. Recent swatches include recency position, normalized HEX, target-aware aria
labels, and hover tooltips, while the empty-state save action now names the active target and HEX value it will send
to Saved colors. The recent-color metadata is covered by focused recent-color tests.

## I227 — Global command palette ✅
A Cmd/Ctrl+K command palette now provides fuzzy search across every menu command, adjustment, filter, and tool from a
single dialog, mirroring the launchers in pro editors and modern IDEs. Commands are derived directly from the existing
data-driven `MenuBar` menus plus the tool registry, so the palette stays in sync automatically and inherits each
action's enabled/disabled state and shortcut hint; disabled commands are shown dimmed and are not runnable. The pure
matching/ranking core (`src/lib/commandPalette.ts`) prioritizes title-prefix over word-boundary over substring over
subsequence matches, highlights matched ranges, and is covered by 17 focused tests. The dialog reuses the Radix
dialog/ARIA combobox+listbox pattern with full keyboard navigation (↑/↓/Home/End/Enter/Esc), an active-row indicator,
group tags, and a query-aware empty state. Commands run on a deferred macrotask after the palette closes so launching a
command that opens another dialog cannot collide with Radix focus/scroll-lock teardown (and, unlike `requestAnimationFrame`,
the macrotask still fires in background/occluded tabs instead of silently dropping the command).

## I228 — Command palette search synonyms ✅
The command palette now matches curated synonyms so queries find actions by intent, not just exact wording: "resize"
surfaces Image Size, "grayscale"/"bw" surface Desaturate and Black & White, "soften" surfaces Gaussian Blur,
"eyedropper" surfaces the Color Picker tool, "hotkeys" surfaces Keyboard Shortcuts, and so on across every tool,
adjustment, and filter. Aliases live in a single pure table (`src/lib/commandAliases.ts`) keyed by normalized command
title and flow into the existing `PaletteCommand.keywords` field, so synonym hits still rank below real title matches and
nothing new renders in the row. The alias lookup, keyword merging/de-duplication, and synonym-driven ranking are covered
by 13 focused tests.

## I229 — Palette swatch target context ✅
The Color panel's palette, saved, harmony, and tint/shade swatches now explain which foreground/background target a
selection will update instead of relying on generic color labels. Palette swatches now have hover guidance, saved
swatches keep their delete affordance while making the select action target-aware, and generated harmony/tone swatches
name both their recipe and active target. The shared target-aware swatch metadata is covered by focused toolbar-color
tests.

## I230 — Contrast readout guidance ✅
The Color panel's foreground/background contrast pill now explains the actual color pair behind the ratio instead of
showing a generic AA threshold tooltip. Its accessible label and tooltip include normalized foreground/background HEX
values, the current ratio, the rating, and what Low/AA/AAA means for normal text, while the compact visual row remains
unchanged. The contrast readout metadata is covered by focused color-contrast tests.

## I231 — Command palette footer state ✅
The command palette footer now reflects the current result set instead of showing static shortcut text. It reports how
many commands or filtered results are visible, notes disabled results when present, exposes the existing Home/End jump
navigation, and only promises Enter can run something when an enabled command is selected. The footer metadata is pure
command-palette logic and is covered by focused command-palette tests.

## I232 — Visible command palette launcher ✅
The top app chrome now advertises the global command palette with a compact search-style launcher instead of hiding it
behind a menu item and shortcut knowledge. The launcher shows the Cmd+K shortcut, exposes command-count context in its
accessible label and tooltip, and opens the same data-driven palette from the header while keeping the document status
anchored on the right. The launcher metadata is covered by focused command-palette tests.

## I233 — Command palette close affordance ✅
The command palette now has an explicit close button in its header instead of relying only on Esc or outside clicks.
The close control uses Radix dialog close behavior, carries shortcut-aware accessible labels and tooltip copy, and
keeps the existing Esc hint visible beside the search field. The close metadata is covered by focused
command-palette tests.

## I234 — Command palette clear query affordance ✅
The command palette header now keeps a stable clear-search control beside the input so users can reset a non-empty
query without waiting for the no-results state. The control preserves header layout, returns focus to the search
field, and uses query-aware accessible labels and tooltips. The clear-query metadata is covered by focused
command-palette tests.

## I235 — Command palette alias match cues ✅
The command palette now explains synonym-only results instead of leaving them as mysterious fuzzy matches. Commands
found through hidden aliases show a compact `Alias: ...` chip beside their group, while direct title and menu-group
matches stay visually clean. Keyboard and assistive-tech navigation also gets the same context through row labels,
and the match-source ranking plus accessible-label copy are covered by focused command-palette tests.

## I236 — Empty canvas starter action context ✅
The first-run empty canvas now gives its starter cards and preset buttons the same polished context as the rest of
the editor. New, Open, Paste, Sample, and preset actions use tested metadata for labels, tooltips, and accessible
names, while the drag overlay now distinguishes opening a file from placing an image into an existing document. The
empty-canvas metadata is covered by focused tests and keeps the visual layout stable.

## I237 — Compact command palette launcher ✅
The top app chrome now keeps command search visible on tighter widths instead of hiding the launcher until the full
search field fits. A compact search-icon launcher appears below the `lg` breakpoint, shares the same command-count
tooltip and accessible label as the full launcher, and uses tested launcher metadata so both entry points stay in
sync.

## I238 — Top chrome document status context ✅
The top-right document readout now exposes real document context instead of only showing a terse name and zoom. It
keeps the compact visible label, but its tooltip and screen-reader text now include save state, dimensions, DPI, and
zoom, with a useful startup cue when no document is open. The status metadata is covered by focused document-stat
tests and avoids noisy live announcements during zoom changes.

## I239 — Picker option segment context ✅
The Color Picker tool options now explain their compact segmented controls instead of relying on terse FG/BG,
Merged/Layer, and Point/3x3/5x5 labels alone. Picker target, sample source, and sample-size segments now carry
tested accessible labels plus hover titles describing Alt-target behavior, composite-vs-layer sampling, and averaged
sample footprints. The shared toggle primitive accepts optional item metadata without changing existing groups.

## I240 — Selection option segment context ✅
The Marquee, Lasso, and Magic Wand selection options now explain their compact segmented controls without expanding
the options bar. New/Add/Sub/Int combine modes, Rect/Ellipse marquee shape, and Free/Poly lasso mode now use tested
toggle metadata for accessible labels and hover titles, making selection composition easier to understand while
keeping the dense pro-editor layout intact.

## I241 — Magic Wand option segment context ✅
The Magic Wand's remaining compact option segments now explain their behavior without widening the dense options bar.
Contig/All scope, 4-way/8-way connectivity, Merged/Layer sampling, and Smooth/Hard edge modes now use tested toggle
metadata for accessible labels and hover titles, so the wand reads like a precise selection tool instead of a row of
expert-only abbreviations.

## I242 — Bucket Fill option segment context ✅
Bucket Fill's compact option segments now carry fill-specific context instead of terse pro-editor shorthand alone.
Contig/Similar fill scope, 4-way/8-way connectivity, Merged/Layer sampling, and Smooth/Hard edge modes now use tested
toggle metadata for accessible labels and hover titles, making the fill recipe understandable without expanding the
dense options bar.

## I243 — Gradient option segment context ✅
Gradient's compact recipe segments now explain the rendering choices behind their short labels. sRGB/Linear blend
space, Normal/Reverse direction, and Dither/Clean ramp quality now use tested toggle metadata for accessible labels
and hover titles, so gradient setup communicates color interpolation, direction, and banding tradeoffs while keeping
the dense pro-editor options bar intact.

## I244 — Clone Stamp option segment context ✅
Clone Stamp's compact source controls now explain the sampling behavior behind their short labels. Fixed/Aligned
source alignment and Layer/Merged sampling now use tested toggle metadata for accessible labels and hover titles, so
Alt-click clone setup communicates whether the source restarts from the original point or keeps its offset, and whether
pixels come from the active layer or the visible composite.

## I245 — Text tool style toggle context ✅
The Text tool's quick typography controls now expose their state and intent instead of acting like generic icon
buttons. Bold and Italic report pressed state plus action-aware hover and accessible labels, while Left/Center/Right
alignment segments use tested metadata that explains where text will sit inside the text box, keeping the compact text
options bar precise without adding visual clutter.

## I246 — Text layer dialog style toggle context ✅
Layer ▸ Add Text Layer now uses the same tested typography control metadata as the Text tool options bar. Bold and
Italic buttons report pressed state plus action-aware hover and accessible labels, and the Left/Center/Right alignment
segments explain where text will sit inside the text box, keeping menu-created text layers consistent with
canvas-created text setup.

## I247 — Properties text editor toggle context ✅
The Properties panel text-layer editor now matches the polished typography controls used when creating text. Bold and
Italic editing buttons use icon controls with pressed state plus action-aware hover and accessible labels, and
Left/Center/Right alignment now uses the same contextual segmented control metadata instead of a generic select,
making existing text-layer edits feel like part of the same pro typography workflow.

## I248 — Layers row action context ✅
The Layers panel row controls now expose tested action metadata instead of assembling terse labels inline. Visibility
buttons name the target layer and advertise Option-click isolation, thumbnails describe whether they select raster
pixels, adjustment layers, or groups, and mask thumbnails name the target layer plus Shift-click mask enable/disable
behavior, making dense layer-stack editing clearer without changing the compact panel layout.

## I249 — Layers footer action context ✅
The Layers panel footer icon strip now explains its actions from the current document and active-layer state instead
of using generic labels. Add layer/group controls explain when a document is required, mask creation names the target
layer or why a mask cannot be added, and duplicate/delete/reorder buttons name the active layer or explain that a
layer must be selected, keeping the dense layer-management footer useful even when controls are disabled.

## I250 — Layers header control disabled context ✅
The Layers panel header now treats blend mode, opacity, and lock controls as active-layer controls instead of letting
them look editable while callbacks no-op. The shared Select, Slider, and NumberInput primitives support real disabled
styling, and the layer header controls use tested metadata that names the active layer or explains that a layer must
be selected before blend, opacity, or lock edits can apply.

## I251 — Editable canvas HUD zoom percentage ✅
The always-visible canvas HUD zoom readout is now a compact editable percentage field instead of passive text. Users
can type exact zoom values directly in the viewport chrome, commit with Enter or blur, cancel drafts with Escape, and
the shared zoom helper clamps typed values to the same 2%–6400% range used by wheel, button, and menu zoom behavior.

## I252 — History panel action target context ✅
The History panel's Undo, Redo, and Clear buttons now describe their exact target instead of using generic button copy
alone. Undo and Redo name the next command they will traverse, disabled states explain whether a document or history
state is missing, and Clear summarizes the retained undo/redo counts before opening the destructive-history
confirmation.

## I253 — Saved palette capacity visibility ✅
The Color panel now makes saved-palette capacity explicit instead of quietly relying on the 24-color cap. Saved colors
show a compact count badge beside the section title, full palettes explain that saving a new color removes the oldest
entry, and paste/save action metadata now acknowledges that the palette keeps the newest 24 colors.

## I254 — Generated palette save actions ✅
The Color panel's Harmony and Tints & Shades generators can now save their whole generated palette into Saved colors
with one click. Each generated-palette header exposes a tested save action, uses the existing saved-color import path
for dedupe/order/persistence, and keeps the 24-color cap behavior visible through the saved-palette metadata.

## I255 — Generated palette copy actions ✅
The Color panel's generated palettes can now be copied directly as HEX color lists without first moving them into
Saved colors. Harmony and Tints & Shades each expose tested copy-all metadata, use the existing palette clipboard
writer, and show success/error toasts through the canvas action bridge.

## I256 — Recent color palette management ✅
The Color panel's Recent colors strip is now a managed palette lane instead of a passive history. Recent colors can
be copied as HEX values, saved into Saved colors in one click, or cleared without changing the active foreground or
background color, with tested action metadata and store coverage for the clear behavior.

## I257 — Layer Effects searchable add picker ✅
The Properties panel's Layer Effects add menu now behaves like a professional picker instead of a raw label list.
Layer effects can be searched by label, category, description, or intent keywords; the popover shows visible-result
counts, a clear-search affordance, keyboard navigation, and a query-aware empty state. Each effect row now explains
the finish it creates before adding it to the active raster layer, and the catalog/search metadata is covered by
focused layer-style tests.

## I258 — Live filter picker intent search ✅
The Properties panel's live adjustment/filter picker now explains the creative purpose of each non-destructive op
instead of forcing users to recognize names alone. Operation search now matches label, category, parameter label,
description, and intent keywords such as "soften", "grayscale", "white balance", and "rgb shift"; picker rows show
compact descriptions and the adjustment-layer button names the exact layer it will create. The matching and metadata
contract is covered by focused op-search tests.

## I259 — Layers stack semantic search ✅
The Layers panel search now finds the structure users remember, not only layer names. Layer filtering matches type,
blend mode, visibility, lock state, color labels, real masks, live effects, layer styles, and text-layer content, with
token-prefix matching so partial searches stay useful without confusing opposite states like "locked" and "unlocked".
The document tree filter keeps ancestor/descendant context intact and is covered by focused model tests for mask,
blend, label, effect, style, fx, and typography searches.

## I260 — Status bar professional telemetry ✅
The always-visible status bar now uses tested metadata for its compact layer, edit-target, geometry, picker, tool, and
selection readouts instead of assembling terse inline fragments. Layer status now uses readable layer kinds plus the
same stack metadata as the Layers panel, mask targets distinguish enabled masks from disabled masks, selections show
clear feather units, picker readouts include accessible target/source/sample context, and passive values expose hover
tooltips without pretending to be interactive controls.

## I261 — Open Recent pick-again actions ✅
The Open Recent dialog now turns remembered filenames into an honest recovery workflow instead of a passive list.
Each recent image, project, or export row exposes a compact Pick action that opens the file picker while naming the
remembered item, with tooltip/accessibility copy that avoids pretending the browser can reopen local paths without
the user reselecting the file. Recent-file kind labels and pick-again metadata are covered by focused tests.

## I262 — Live panel dock status badges ✅
The dock headers now carry compact live badges so Layers, Properties, History, and Color remain informative even when
sections are collapsed. Layers shows document stack size, Properties shows the active layer effect count, History shows
undo/redo depth, and Color shows saved-palette size with hover/accessibility copy that expands the counts. The shared
badge metadata is covered by focused panel-dock tests.

## I263 — Open Recent overview telemetry ✅
The Open Recent dialog now summarizes the remembered recovery list before users scan individual rows. It shows the
total recent count, image/project/export mix, and newest remembered filename with tooltip/accessibility copy, while
keeping the honest browser re-pick guidance and per-row Pick actions intact. The overview metadata is covered by
focused recent-file tests.

## I264 — Truthful default color reset copy ✅
The toolbar and Color panel reset-color controls now describe the actual app default swatches instead of stale
black/white copy. The store exports the default foreground/background constants, reset tooltips normalize those values,
and focused toolbar-color tests cover both the real defaults and invalid-color fallback behavior.

## I265 — Contextual toolbar tooltips ✅
Toolbar icon hovers now show the canonical tool name, shortcut, and current-state guidance from the same tested hint
engine used by the status bar. Tooltips can now explain locked-layer blockers, mask-vs-pixel paint targets, clone
source setup, selection shortcuts, and empty-document startup guidance without widening the toolbar or adding new
chrome.

## I266 — Status hint hover recovery ✅
The status bar's active-tool Hint readout now behaves like the rest of the compact telemetry instead of becoming
dead truncated text. It is packaged as tested status metadata with an accessible label and styled hover tooltip, so
long selection, transform, clone, and empty-document guidance remains recoverable even when the bottom chrome is
crowded.

## I267 — Document status tooltip parity ✅
The status bar's document state, structure, and memory readouts now use the same styled metadata/tooltip pattern as
layer, target, tool, selection, and hint telemetry. Truncated stack summaries are recoverable on hover, save-state
copy explains whether a project file exists, and memory labels expose their approximate scope including pixels,
masks, selections, and undo history.

## I268 — Command palette recent-command memory ✅
The global command palette now behaves more like a professional command launcher by remembering recently run
commands. Recently used actions float within the existing enabled/disabled ordering, show a compact Recent badge,
and carry accessible "recently used" context while using best-effort local storage that never blocks command
execution. Focused tests cover MRU normalization, storage failure handling, recent ranking, and aria copy.

## I269 — Styled primitive tooltip parity ✅
Shared segmented controls, dock panel headers, the Layers opacity field, and the Open Recent overview now use the
app's Radix-styled tooltip surface instead of native browser title popups. Options-bar recipes, compact mode toggles,
collapsed panel count badges, and dense dialog summaries now feel like one cohesive pro UI surface while keeping their
existing accessible labels and layout.

## I270 — Styled dropdown trigger tooltips ✅
Dropdown triggers can now opt into the same styled tooltip surface as buttons and segmented controls. The Layers
panel's add-mask dropdown uses it instead of a native browser title, keeping the footer action strip visually
consistent while preserving the existing Radix dropdown trigger behavior and accessibility copy.

## I271 — Contextual options-bar tool header ✅
The options bar header now mirrors the active tool's canonical name, shortcut, and contextual guidance instead of
showing a static duplicated tool label. The visible shortcut chip makes tool switching easier to learn, and hovering
the header shows the same state-aware hint used by the toolbar and status bar, including locked-layer blockers and
mask-vs-pixel targets.

## I272 — Command palette selected-action footer ✅
The command palette footer now names the currently selected command instead of showing a generic "Enter to run" hint.
As users arrow through results, the bottom chrome says exactly what Enter will launch, and disabled selections are
called out as unavailable. The footer metadata is covered by focused command-palette tests.

## I273 — Context-aware dialog close affordance ✅
The shared Dialog primitive now names the modal being closed instead of using a generic "Close dialog" label.
Every app dialog inherits a styled close tooltip such as "Close Export As (Esc)" plus an accessible
"Close Export As dialog" label, with focused metadata tests covering trimming, shortcut copy, and fallback titles.

## I274 — Viewport and color-pipeline status tooltips ✅
The status bar's zoom and RGB/Linear badges now use the same tested metadata and styled tooltip surface as the rest
of the bottom chrome. Hovering the zoom value recovers the exact viewport scale, while the compact color-pipeline
badge explains the linear-light compositing path and sRGB display conversion without adding more visible text.

## I275 — Command palette disabled reasons ✅
Disabled command-palette rows now explain why they cannot run instead of only looking dimmed. Menu-derived commands
carry conservative unavailable-state reasons for missing documents, missing selections, inactive layers, locked raster
edits, mask prerequisites, history emptiness, and default workspace state; those reasons render as compact row badges
and are included in footer/aria metadata so blocked actions remain understandable while browsing or searching.

## I276 — Command palette creation-phrase aliases ✅
The command palette now understands common creation phrases for File ▸ New instead of requiring users to know the
short menu label. Queries like "new document" and "new canvas" surface the New command directly, matching the
first-screen workflow language and covering the real multi-word search path with focused alias-ranking tests.

## I277 — Command palette layer-workflow aliases ✅
The command palette now understands layer workflow intent, not just literal menu labels. Natural queries such as
"create raster layer", "create group", "create text", "histogram adjustment", "mask selection", "solo layer",
and "combine layer below" route to the right Layer commands, with focused alias-ranking tests covering creation,
adjustment, mask, visibility, and merge-down search paths.

## I278 — Disabled-only command palette focus ✅
Command palette searches that return only unavailable commands now keep the first result active instead of leaving the
footer generic. Arrow navigation cycles through disabled-only matches so each row's unavailable reason remains
readable, while mixed result sets still skip disabled rows and keep Enter focused on runnable commands.

## I279 — Responsive shared dialog shell ✅
The shared Dialog primitive now fits narrow and short viewports instead of using a fixed 420px surface. Every app
modal inherits a responsive max width, viewport-bounded height, scrollable content body, fixed header, and truncating
title lane so dense dialogs remain usable without their close control drifting off-screen.

## I280 — Disabled-only command palette pointer inspection ✅
Disabled-only command palette result lists now work for pointer users as well as keyboard users. Hovering disabled
rows can move the active highlight only when every match is unavailable, so the footer follows each row's unavailable
reason, while mixed result sets still keep pointer focus and Enter behavior on runnable commands.

## I281 — Sticky shared dialog action rows ✅
Shared dialog action rows now stay reachable inside the responsive modal body instead of scrolling away on short
viewports. The dialog layout helper owns sticky full-width footer classes, common menu dialogs, confirmation dialogs,
save-preset dialogs, discard confirmation, Preferences, and Open Recent use those classes, and focused layout tests
cover the footer contract.

## I282 — Honest disabled canvas HUD affordances ✅
The bottom canvas HUD no longer advertises zoom, fit, actual-size, ruler, or pixel-grid shortcuts while no document is
open. Those controls now use tested metadata that names the disabled requirement, and their icon buttons sit inside
tooltip trigger wrappers so pointer users can still recover why the controls are unavailable.

## I283 — Disabled menu item reasons ✅
Disabled menu rows now explain why they are unavailable instead of only dimming out. The menu bar reuses the same
state-aware unavailable reasons as the command palette, dropdown rows render compact reason badges with fuller aria
labels, and focused primitive tests cover enabled, unknown-disabled, and reason-backed disabled item metadata.

## I284 — Layer mask disabled reason parity ✅
The Layers panel's mask creation dropdown and layer context menu now explain disabled mask actions instead of showing
silent inactive rows. Mask options name missing selections, existing masks, missing masks, and raster-only apply
requirements, reusing the shared disabled-row badge metadata with focused mask-option tests covering the state copy.

## I285 — Disabled Layers footer tooltip triggers ✅
The Layers footer now keeps disabled action tooltips reachable instead of letting native disabled buttons swallow the
hover target. A reusable tooltip-aware icon button preserves normal enabled button behavior while wrapping disabled
buttons, and dropdown triggers can opt into the same disabled-tooltip wrapper for unavailable actions such as adding a
mask before a document exists.

## I286 — Shared color palette disabled tooltip reachability ✅
The shared tooltip-aware icon button now renders disabled icon actions as focusable aria-disabled controls instead of
nesting disabled buttons inside tooltip triggers. The Color panel's Recent, Saved, Harmony, and Tints & Shades action
buttons use that shared primitive, so empty palettes, one-color sort blockers, duplicate active-color saves, and
generated-palette empty states keep their precise explanatory tooltip copy reachable.

## I287 — Shared canvas HUD icon affordances ✅
The bottom canvas HUD now uses the same tooltip-aware icon button primitive as Layers and Color for zoom out, zoom in,
fit, actual size, rulers, and pixel grid controls. Disabled no-document controls still expose their explanatory
tooltips, but the HUD no longer carries bespoke disabled-button wrapper markup for each action.

## I288 — History toolbar disabled tooltip reachability ✅
The History panel's Undo, Redo, and Clear History toolbar buttons now keep their unavailable-state tooltips reachable
when no document or no history stack is present. The buttons still use native disabled semantics for command safety,
but disabled pointer events are passed through to the styled tooltip trigger so the existing state-aware copy is
recoverable on hover.

## I289 — Layers header lock tooltip reachability ✅
The Layers panel header lock control now uses the shared tooltip-aware icon primitive, so its no-layer disabled state
is still discoverable from the first-screen panel chrome. The control keeps the same lock/unlock action when a layer
is active, while the empty-document state renders as an aria-disabled tooltip trigger instead of an unreachable
disabled icon button.

## I290 — Keyboard-reachable disabled dropdown triggers ✅
Disabled dropdown triggers can now become focusable aria-disabled tooltip targets through the shared Dropdown
primitive. The Layers add-mask footer trigger passes its unavailable-state label into that wrapper, so no-document,
no-active-layer, and already-masked states stay discoverable without relying only on pointer hover.

## I291 — Zoom options actual-size disabled affordance ✅
The Zoom and Hand tool options bar now gives the 100% actual-size button the same keyboard-reachable disabled tooltip
treatment as the viewport icon buttons. Its no-document state uses the tested viewport zoom metadata and renders as a
focusable aria-disabled control instead of a native disabled button hidden inside a tooltip wrapper.

## I292 — History toolbar keyboard-reachable disabled reasons ✅
The History panel toolbar now renders unavailable Undo, Redo, and Clear actions as focusable aria-disabled tooltip
targets instead of native disabled buttons. Enabled actions remain real buttons, while no-document, empty-undo, empty-redo,
and empty-history reasons are reachable from both hover and keyboard focus.

## I293 — Shared viewport zoom options metadata ✅
Viewport zoom action labels and zoom input copy now live in the generic viewport zoom helper instead of being scoped
only to the canvas HUD. The Zoom and Hand tool options bar uses that tested metadata for zoom out, zoom in, fit, the
zoom percentage input, and actual size, so top-bar no-document controls expose the same honest disabled copy as the
canvas HUD.

## I294 — Keyboard-reachable disabled select triggers ✅
The shared Select primitive can now render disabled selects as focusable aria-disabled tooltip targets while preserving
normal Radix select behavior when enabled. The Layers blend-mode dropdown uses that path, so the no-layer state explains
itself from both hover and keyboard focus without pretending the menu can open.

## I295 — Keyboard-reachable disabled numeric controls ✅
The shared NumberInput primitive now renders disabled numeric fields with tooltip copy as focusable aria-disabled
readouts while preserving native inputs when enabled. Layers opacity plus Zoom, Move, and Free Transform numeric
controls use that path, and the bottom canvas HUD zoom field now exposes its no-document reason from keyboard focus too.

## I296 — Geometry options disabled field reasons ✅
Move and Transform numeric geometry fields now explain their unavailable state instead of showing silent disabled X, Y,
or angle inputs on the first screen. Shared geometry-control metadata names no-layer, non-raster, locked-layer, and
editable states, and the Tool Options Bar wraps X, Y, and rotation fields in styled tooltips with state-aware aria
labels.

## I297 — Keyboard-reachable disabled slider readouts ✅
The shared Slider primitive can now render disabled sliders with tooltip copy as focusable aria-disabled readouts while
preserving Radix slider behavior when enabled. The Layers opacity slider uses that path, so the no-layer state is
discoverable from keyboard focus as well as hover without pretending opacity can be dragged.

## I298 — Panel search disabled-state clarity ✅
Layers and History search now use a shared compact SearchInput primitive with a focusable disabled readout path. The
no-document layer search and no-document/no-edits history search states carry tested reason copy, so dimmed search
fields explain themselves from keyboard focus instead of becoming silent panel chrome.

## I299 — Panel header toggle context ✅
Panel dock headers now announce the action they perform, not just the panel name. Expanded panels expose Collapse
copy, collapsed panels expose Expand copy, and the tooltip/accessibility text carries the live badge context such as
layer counts, effect counts, history depth, or palette size. The primitive metadata is covered by focused tests so
future panel badges keep the same action-first behavior.

## I300 — Panel dock accordion semantics ✅
The collapsible panel headers now expose proper accordion semantics with aria-expanded and aria-controls, and panel
bodies receive stable React-generated ids even while collapsed. Hidden panels keep an empty controlled region mounted
without rendering the expensive panel content, so Layers, Properties, History, Color, Scopes, and Navigator announce
their collapsed/expanded relationship cleanly to assistive tech while preserving the previous lazy panel behavior.

## I301 — Panel dock badge state tones ✅
Panel dock badges now distinguish active counts from empty or unavailable states. Layer, Properties, History, and Color
badges pick up the accent tone only when they have meaningful live counts, no-document/empty states mute themselves,
and utility panels such as Scopes and Navigator stay neutral while available. Badge-tone metadata and primitive class
mapping are covered by focused tests.

## I302 — Window panel collapse/expand all ✅
The Window menu now includes Collapse All Panels and Expand All Panels actions for quick dock cleanup or full-panel
recovery. The actions route through a shared editor-store setter, disable themselves when every panel is already in
the requested state, and provide command-palette disabled reasons so the new commands explain their current state.
Focused store coverage verifies all six dock panels collapse and expand together.

## I303 — Option-click panel focus gesture ✅
Panel headers now support an Option-click focus gesture: normal click still expands or collapses the chosen panel,
while Option-click expands that panel and collapses the other five dock sections. Header tooltips advertise the
gesture alongside the live badge context, and focused store coverage verifies the shared focus-panel state.

## I304 — Resizable panel dock ✅
The right panel dock is now user-resizable instead of fixed at 288 px. A slim keyboard-accessible separator between
canvas and panels supports drag resizing, ArrowLeft/ArrowRight nudges, Shift+Arrow larger nudges, Home/End bounds,
and double-click reset. Width is clamped to a tested 240-420 px range, reset-workspace restores the default width and
accurately reports that change, and focused tests cover clamp, store, and reset-summary behavior.

## I305 — Persistent panel dock width ✅
Panel dock width now persists as a workspace preference. The store loads a defensively parsed saved width on startup,
resizes write the clamped value back to localStorage, and Reset Workspace persists the default 288 px width. Storage
helpers tolerate malformed values and unavailable/quota-limited storage, with focused tests covering load, clamp, and
persist behavior.

## I306 — Persistent panel dock layout ✅
Panel visibility and collapsed/expanded state now persist with the same defensive workspace-preference discipline as
panel width. The store loads saved panel layout on startup, writes changes from individual toggles, collapse/expand-all,
Option-click focus, and the panel-dock show/hide control, and Reset Workspace persists the default visible layout.
Malformed or partial saved layout data falls back safely, with focused tests covering parser and persistence behavior.

## I307 — First-run sample tour strip ✅
The empty canvas now makes the strongest demo path visible before a file is open. A compact Sample tour strip under
Try Sample calls out editable type, the live grouped/masked/effects stack, and export handoff coverage, with shared
metadata for labels, tooltips, and aria copy so the first screen stays consistent with the sample document's actual
showcase value. Verified by focused empty-canvas tests, production build, and live-browser smoke: the tour renders as
three accessible list items, the sample action remains present, the panel fits inside the default 1280 x 720 viewport,
and the console stays clean.

## I308 — Guided sample tour actions ✅
The Sample tour strip now behaves like a guided entry point instead of static copy. Each tour card is a keyboard
reachable button that opens the layered sample, restores the panel dock if it was hidden, and focuses the panel that
matches the promise: Properties for editable type and handoff, Layers for the live stack. The action labels and target
panels live in the same tested metadata as the visible tour copy. Verified by focused empty-canvas tests, production
build, and live-browser click-through: all three tour buttons open the sample, the empty state disappears, the target
panel is expanded while the sibling panel is collapsed, and the console stays clean.

## I309 — Window panel focus commands ✅
Panel focus is now explicit for keyboard and menu users instead of relying on the Option-click header gesture alone.
The Window menu exposes Focus Layers/Properties/History/Color/Scopes/Navigator Panel commands, each restores the dock
if panels were hidden, expands the target panel, and collapses the rest. Already-focused panels disable with direct
reason copy, and command-palette aliases surface the commands for dock, stack, handoff, overview, histogram, and
palette workflow intent. Verified by focused alias tests, production build, and live-browser smoke through both Window
menu and command palette: focus commands appear, disabled reason copy is announced, executing Layers/Properties focus
updates the dock state, and the console stays clean.

## I310 — Responsive sample-tour cards ✅
The empty-state tour buttons now read like real editor controls: each carries a compact lucide icon for type, layer
stack, or code handoff plus a target-panel cue, and the first-run panel adapts to narrow viewports instead of assuming
a 500 px desktop card. The action grid, sample tour, and presets collapse to one column below the small breakpoint,
the panel scrolls internally when the viewport is tight, and its max width is constrained against the visible viewport
beside the fixed toolbar. Verified by production build and live-browser responsive smoke: the desktop panel stays
centered at 500 px without internal scroll, the 390 x 844 viewport keeps the panel fully onscreen with deliberate
internal scrolling and three icon-bearing tour buttons, and the console stays clean.

## I311 — Guided sample commands ✅
The guided sample paths are now available from File and the command palette, not only the empty-state tour strip. File
adds Try Sample: Editable Type, Try Sample: Live Stack, and Try Sample: Handoff, all sourced from the same tour
metadata as the first-run cards. The sample loader now reports whether it actually opened so a canceled discard prompt
does not trigger panel focus, and palette aliases surface the variants for editable type, live stack/mask, and CSS
handoff intent. Verified by focused metadata/alias tests, production build, and live-browser smoke: File shows all
three variants, searching `handoff css sample` runs Try Sample: Handoff, the layered sample opens with Properties
focused and Layers collapsed, and the console stays clean.

## I312 — Guided workflow documentation ✅
The README and user guide now describe the guided sample and panel-focus workflows that were added in I307-I311. The
User Guide's Starting A Document section explains the Sample tour cards, File > Try Sample variants, and useful
command-palette phrases, while a new Workspace And Panels section documents dock resizing, persistent panel layout,
collapse/expand-all, Window > Focus Panel commands, and the Option-click header focus gesture. README highlights now
call out the guided sample tour as a showcase path.

## I313 — Pass-through group compositing ✅
Pass-through groups now let child layers blend directly against the outer backdrop instead of rendering into an
isolated transparent group and then compositing the group as Normal. The compositor detects plain pass-through groups,
seeds the child render with the current accumulator, and copies the child result back into the normal render target;
groups with aggregate opacity, masks, enabled effects/styles, or transforms stay on the isolated path until those
modifiers can be applied faithfully. Verified by focused eligibility tests, production build, full suite
(**1184 tests green**), and a live-browser WebGL harness: a 1 x 1 isolated Normal group with a mid-gray Multiply child
stayed 128/128/128, while the same child in a pass-through group darkened the gray backdrop to 61/61/61 with a clean
console.

## I314 — Pass-through group defaults and blend picker filtering ✅
New group layers now default to Pass-through, matching desktop editor expectations now that the compositor path is
implemented. The Layers panel blend-mode picker filters its options by active layer type, so Pass-through appears for
groups but is hidden from raster/adjustment/empty states where it behaves like Normal. Layer-row metadata now treats
Pass-through as the compact group default and calls out Normal or other non-default group compositing modes instead.
Verified by focused model/blend-option/layer-meta/compositor tests, production build, full suite (**1187 tests
green**), and live-browser smoke: adding a layer group creates `Group 2 · Group layer · Group · Pass-through`, the
group blend dropdown exposes Pass-through, and the console stays clean.

## I315 — Pass-through docs and public test-count refresh ✅
The user-facing docs now describe the practical pass-through group behavior: new groups default to Pass-through, child
blend modes can interact with the visible backdrop, and groups with aggregate opacity, masks, enabled effects/styles,
or transforms still use the isolated fallback path. README's public test badge, feature table, and Testing & quality
section now match the latest full suite count (**1187 tests green**), while the stats footnote now distinguishes
runtime feature counts from the Vitest total. Verified by `npm run stats` and stale-count searches across README and
the user guide.

## I316 — Pass-through isolation row chip ✅
Pass-through groups now explain their compositor fallback directly in the layer stack. A pass-through group stays
compact as `Group` while it can blend children against the outer backdrop, but the row/status metadata adds
`Isolated` when opacity, an enabled mask, enabled effects/styles, or a transform forces the safe isolated group path.
The chip reuses the same `passThroughGroupEligibility` helper as the WebGL compositor so UI copy and render behavior
share one definition. README's live test count is refreshed to **1188**. Verified by focused layer-meta/compositor
tests, production build, full suite (**1188 tests green**), and live-browser smoke: creating a group, setting opacity
to 50%, and reading the status row shows `Group 2 · Group layer · Group · 50% · Isolated` with a clean console.

## I317 — New Group pass-through setup cue ✅
The Layer > New Group dialog now previews the new pass-through default before creation. Its setup summary includes
`Pass-through default` beside the empty-stack and document-size cues, so users see the group compositing behavior at
the same decision point where they name the group. Verified by focused layer-meta tests, production build, and
live-browser smoke through Layer > New Group: the dialog summary reads
`Group 2 · Group layer · Empty stack container · Pass-through default · 1600 x 1000 px` with a clean console.

## I318 — Project blend-mode import guardrails ✅
Native .gimpshop project loading now validates blend-mode ids instead of trusting arbitrary manifest strings. Unknown
or missing modes fall back to Normal, while Pass-through is preserved only for group layers and normalized back to
Normal for raster or adjustment layers where the UI cannot expose that group-only mode. This keeps hand-edited or old
project files from creating impossible layer states after the pass-through rollout. Verified by focused project-format
tests, production build, and the full suite (**1191 tests green**). README's live test count now matches the suite.

## I319 — Add Group footer pass-through cue ✅
The Layers panel footer now labels its quick group action as `Add pass-through layer group`, with matching tooltip copy
that says it creates a new pass-through group to organize layers. This lines up the one-click footer path with the
Layer > New Group dialog and the new default group compositor semantics. Verified by focused layer-meta tests,
production build, and live-browser smoke: the Layers footer exposes exactly one `Add pass-through layer group` button
with a clean console.

## I320 — Group compositing mode commands ✅
Layer menu and command-palette users can now switch selected groups between Pass-through and Normal without opening
the blend-mode dropdown. The new Set Group Pass-through and Set Group Normal commands disable with direct reasons
when no group is selected or the group already uses that mode, and curated aliases surface them for searches such as
`passthrough group` and `isolated group mode`. Verified by alias tests, production build, full suite (**1192 tests
green**), and live-browser palette smoke: Set Group Normal changed `Group 2` to `Group · Normal`, Set Group
Pass-through restored compact `Group`, and the console stayed clean. README's live test count now matches 1192.

## I321 — Group compositing command guide note ✅
The user guide's Layers section now documents the new group compositing mode commands beside the pass-through behavior
explanation. It names Layer > Set Group Pass-through, Layer > Set Group Normal, and the command-palette search phrases
`passthrough group` and `isolated group mode`, so the keyboard path is discoverable without reading the PLAN.

## I322 — Quiet deterministic Vitest localStorage ✅
Vitest now installs a tiny in-memory `localStorage` before test modules load and resets it before each test. This
keeps storage-backed preferences and custom presets deterministic in the Node environment while removing Node's
experimental localStorage warnings from full-suite output. Verified by focused storage-heavy tests, the full suite
(**1192 tests green**, with no localStorage warning noise), and production build.

## I323 — Pass-through isolation reason tooltips ✅
Pass-through group rows now explain why they become isolated instead of only showing the compact Isolated chip. The
compositor exposes every aggregate modifier that forces isolation (opacity, enabled mask, enabled effects, enabled
styles, or transform), layer metadata turns those into concise tooltips, and the Layers panel attaches that explanation
to the row metadata. Verified by focused compositor/layer-meta tests, production build, and full suite (**1198 tests
green**).

## I324 — Group compositing context-menu switches ✅
Group compositing is now reachable from the layer row itself. The Layers panel context menu includes Set group
Pass-through and Set group Normal, with disabled reasons for non-groups and already-current modes, and both commands
route through the same blend-mode store action as the Layer menu and command palette. Verified by focused layer-meta
tests, production build, and full suite (**1200 tests green**).

## I325 — Status-bar group compositing detail ✅
The active-layer status tooltip now reuses the same group compositing explanation as the Layers row, so isolated
pass-through groups are explained from the bottom status strip as well as the layer stack. Group metadata appends the
pass-through detail to tooltip and aria text while raster/adjustment status output stays unchanged. Verified by focused
status-bar tests, production build, and full suite (**1201 tests green**).

## I326 — Reachable locked-text quick-action tooltips ✅
Properties-panel text quick actions now keep their locked-state guidance reachable. Disabled text actions render as
focusable aria-disabled tooltip triggers instead of native disabled buttons, so locked text layers can still explain
why Center, Fit, and Rasterize actions are unavailable. Verified by production build, live-browser locked-text smoke
showing the Unlock tooltip with no new console logs, and full suite (**1201 tests green**).

## I327 — Properties disabled-preset tooltip reachability ✅
More Properties-panel unavailable controls now keep their explanation reachable. Empty effect-stack and layer-style
toggle buttons use the shared disabled-aware tooltip icon button, while Save look and Save FX render as focusable
aria-disabled tooltip triggers when there is nothing to save. Verified by production build, live-browser Save look
tooltip smoke with no new console logs, and full suite (**1201 tests green**).

## I328 — Scroll-safe layer context menus ✅
Layer context menus now cap themselves to the viewport and scroll internally, preventing long text/mask/group command
sets from placing lower actions below the in-app browser window. This complements the earlier group-command placement
fix and keeps right-click workflows usable on shorter viewports. Verified by production build, live-browser context
menu inspection showing max-height 696px and overflow-y auto with no new console logs, and full suite (**1201 tests
green**).

## I329 — Ungroup context disabled reason ✅
The Layers panel context menu now explains why Ungroup is unavailable on non-group layers instead of presenting a
silent disabled row. The row uses the same compact disabled-reason badge pattern as the newer group compositing
commands. Verified by production build, live-browser text-layer context-menu smoke showing Ungroup unavailable with
Select a group layer first, no new console logs, and full suite (**1201 tests green**).

## I330 — Layer-row style stack summaries ✅
Layer row and active-layer status metadata now surface layer styles alongside masks, effects, blend modes, and color
labels. Enabled style stacks show compact counts such as 1 style or 2 styles, while present-but-disabled style stacks
show styles off; pass-through groups with enabled styles still show their isolated fallback plus the style count.
Verified by focused layer-meta tests, production build, and full suite (**1202 tests green**).

## I331 — Type Styles count includes custom presets ✅
The Type Styles header count now reflects the full available preset set instead of only the six built-in styles.
A small helper counts built-in plus custom presets, keeping the Properties panel badge accurate after users save
their own reusable typography styles. Verified by focused text-style preset tests, production build, full suite
(**1203 tests green**), and live-browser smoke: saving a temporary custom Type Style moved the badge from 6 to 7,
deleting it restored 6, and the console stayed clean.

## I332 — Layer search matches styles-off chips ✅
Layer search terms now line up with the new style-stack row chips. Disabled layer styles add styles off to the
search index, so searching the phrase shown in the Layers panel finds the corresponding layer. Verified by focused
document-filter tests, production build, live-browser search smoke on the editable-type sample, and full suite
(**1203 tests green**).

## I333 — Layer search matches numeric fx/style chips ✅
Layer search now understands the compact numeric chips shown in layer rows. Enabled effect and style stack counts add
search terms such as 1 fx and 2 styles, so users can filter by the exact stack summaries they see in the Layers panel.
Verified by focused document-filter tests, production build, live-browser search for 2 styles on the editable-type
sample, and full suite (**1203 tests green**).

## I334 — Layer search matches group compositing chips ✅
Layer search now indexes group compositing behavior terms. Pass-through groups match pass through/pass-through terms,
plain pass-through groups match backdrop, and isolated groups match isolated, including pass-through groups isolated by
opacity, masks, effects/styles, or transforms. Verified by focused document-filter tests, production build,
live-browser search for isolated on an opacity-isolated pass-through group, and full suite (**1204 tests green**).

## I335 — Layer search tooltip reflects metadata search ✅
The Layers panel search tooltip now accurately describes the widened search index. Instead of saying search only works
by layer name, it now calls out names, masks, effects, styles, labels, and state so the UI copy matches the metadata
chips and behavior terms added in recent passes. Verified by focused layer-meta tests, production build, and full
suite (**1204 tests green**).

## I336 — Layers-panel Merge Down context action ✅
The Layers panel context menu now exposes Merge Down directly on layer rows, opening the same guarded rasterization
confirmation used by the Layer menu and Cmd+E shortcut. The item is disabled with row-specific explanations for groups,
missing same-level lower layers, and lower group blockers, while mergeable raster/adjustment/text pairs still flow
through the canvas compositor action so the visible two-layer composite is baked consistently. Verified by focused
merge-helper tests, production build, live-browser context-menu smoke on the editable sample, and the full Vitest suite
(**1205 tests green**).

## I337 — Merge Down menu disabled reasons ✅
Layer menu and command-palette Merge Down entries now reuse the same layerMergeDownActionMeta reasoning as the Layers
panel context menu. Disabled states call out the real blocker, such as selecting a group, having no same-level lower
layer, or sitting above a group, instead of using a generic non-group-layer message. Verified by production build,
live-browser Layer menu and command-palette smoke on a selected group, and the full Vitest suite (**1205 tests green**).

## I338 — Stamp Visible composite layer ✅
Layer > Stamp Visible now captures the current visible composite into a new full-document raster layer while leaving
the original stack intact. The command inserts the stamped layer above the active layer's top-level stack block, uses a
collision-free Stamped visible name, records a normal undoable history command, and is searchable from Cmd+K with
merge-visible/composite/snapshot aliases. Verified by focused stamp-visible and alias tests, production build,
live-browser Layer menu smoke on the layered sample, and the full Vitest suite (**1211 tests green**).

## I339 — Scroll-safe app dropdown menus ✅
Shared Radix dropdown menus now use the same viewport-aware max height and vertical scrolling as layer-row context
menus. Long application menus such as Layer stay reachable on desktop-height windows, which kept Stamp Visible
clickable from its actual menu location instead of only through search. Verified by production build, live-browser
computed-style/menu smoke showing 696 px max-height with overflow auto, successful Layer > Stamp Visible execution,
and the full Vitest suite (**1211 tests green**).

## I340 — Layers-panel Stamp Visible context action ✅
Layer rows now expose Stamp Visible in their context menu beside Merge Down. Right-clicking a target row can stamp the
current visible composite above that row's top-level stack block, while the original layers remain editable and the
operation stays undoable through the shared canvas action. Verified by production build, live-browser context-menu
smoke on the layered sample, and the full Vitest suite (**1211 tests green**).

## I341 — Collapse and expand all layer groups ✅
Layer > Collapse All Groups and Layer > Expand All Groups now fold or reveal every group in the document through a
single undoable store command. The commands are disabled with precise reasons when there is no document, no group, or
the stack is already fully collapsed/expanded, and Cmd+K can find them through fold/unfold/open/close aliases. Verified
by focused group-collapse helper/store tests, production build, live-browser command-palette smoke on the layered
sample, and the full Vitest suite (**1216 tests green**).

## I342 — Layers-panel collapse/expand all group context actions ✅
Layer-row context menus now include Collapse All Groups and Expand All Groups beside the existing group actions. Pointer
workflow users can fold or reveal the full layer tree without leaving the stack panel, and the entries reuse the same
disabled reasons as Layer menu and Cmd+K. Verified by production build, live-browser context-menu smoke on the layered
sample, and the full Vitest suite (**1216 tests green**).

## I343 — Group row child-count metadata ✅
Group rows now include a direct child-count chip in their layer metadata, so collapsed stacks still advertise how many
layers they contain. The count is supplied by the Layers panel from the document tree while the shared metadata helper
keeps existing non-panel summaries unchanged unless a count is provided. Verified by focused layer metadata tests,
production build, live-browser group-row smoke on the layered sample, and the full Vitest suite (**1217 tests green**).

## I344 — Layer search matches group child-count chips ✅
Layer search now indexes the same direct child-count chips shown on group rows, so queries like 4 children or 1 child
surface the matching stack while preserving the normal ancestor/descendant context. Verified by focused document-filter
tests, production build, live-browser group-search smoke on the layered sample, and the full Vitest suite
(**1218 tests green**).

## I345 — One-click layer filter reset ✅
The layer filter strip now includes a compact clear-filters icon beside the color-label swatches. It clears both the
text query and label filter in one action, while disabled tooltip copy explains the no-document and no-active-filter
states. Verified by focused layer-meta tests, production build, live-browser combined-filter smoke on the layered
sample, and the full Vitest suite (**1221 tests green**).

## I346 — Count-aware layer label filters ✅
Layer color-label filter swatches now expose count-aware tooltip and aria-label copy, including active-state wording
for the selected label. The swatches also report pressed state for assistive tech while keeping the compact color-chip
layout intact. Verified by focused layer-meta tests, production build, live-browser label-count smoke on the layered
sample, and the full Vitest suite (**1224 tests green**).

## I347 — Group tooltips include child counts ✅
Group row metadata tooltips now include the supplied direct-child count before the compositing explanation, keeping the
hover/focus details aligned with the visible row chip. Non-panel tooltip callers keep their previous copy unless they
pass a count. Verified by focused layer-meta tests, production build, live-browser tooltip smoke on the layered sample,
and the full Vitest suite (**1225 tests green**).

## I348 — Layer search count tooltip explains context rows ✅
The compact layer search count now has tooltip metadata that distinguishes direct matches from ancestor/descendant rows
shown for context, while preserving the concise 1/7-style badge. SearchInput exposes an optional count tooltip for other
callers. Verified by focused layer-meta tests, production build, live-browser count-tooltip smoke on the layered sample,
and the full Vitest suite (**1228 tests green**).

## I349 — Status bar reports groups and collapsed groups ✅
The document structure status readout now includes group counts and collapsed-group counts alongside layer visibility,
masks, effects, and styles. This makes complex grouped stacks legible from the footer without opening every group.
Verified by focused document-stats tests, production build, live-browser footer smoke on the layered sample, and the
full Vitest suite (**1229 tests green**).

## I350 — Active group status includes child counts ✅
The active-layer section of the status bar now receives the selected group's direct-child count from the document tree,
so group rows and footer metadata stay consistent. Group status tooltips also inherit the child-count context. Verified
by focused status-bar tests, production build, live-browser active-group smoke on the layered sample, and the full
Vitest suite (**1230 tests green**).

## I351 — Portra Soft one-click look preset ✅
The built-in look presets now include Portra Soft, a gentle editable portrait/product look made from Exposure, Color
Temperature, Vibrance, negative Clarity, Film Grain, and Vignette nodes. Registry tests assert the preset exists and
that every node stays wired to real operation parameters; stats now report 21 one-click looks. Verified by focused
registry tests, stats, production build, live-browser preset-application smoke on the layered sample, and the full
Vitest suite (**1231 tests green**).

## I352 — Look preset buttons explain editable node counts ✅
Look preset buttons now use shared metadata for aria labels and tooltips, naming the editable adjustment-node count and
explaining disabled states when the active layer cannot host live effects. Built-in and custom preset buttons share the
same copy path. Verified by focused registry/preset metadata tests, production build, live-browser tooltip smoke on
Portra Soft, and the full Vitest suite (**1233 tests green**).

## I353 — Effect stack toggle names node counts ✅
The Properties panel effect-stack bypass control now uses shared metadata that names how many effect nodes will be
bypassed or re-enabled, including mixed enabled/disabled stacks and empty-stack disabled copy. Verified by focused
effect-meta tests, production build, live-browser stack-toggle smoke on the layered sample, and the full Vitest suite
(**1237 tests green**).

## I354 — Layer effects preset buttons explain style counts ✅
Layer effects preset buttons now expose tooltip and aria-label copy naming how many editable layer effects they append,
with built-in and custom FX presets sharing the same metadata helper. Verified by focused layer-style metadata tests,
production build, live-browser Frosted Glass tooltip smoke on the layered sample, and the full Vitest suite
(**1239 tests green**).

## I355 — Save-preset buttons name stack sizes ✅
The Properties panel save-look and save-FX controls now use count-aware metadata: populated stacks name how many nodes or
layer effects will be saved, while empty stacks explain what must be added before saving. Verified by focused
effect/layer-style metadata tests, production build, live-browser save-button smoke on the layered sample, and the full
Vitest suite (**1243 tests green**).

## I356 — Layer effects stack toggle names style counts ✅
The Layer Effects bypass control now mirrors the live-adjustment stack toggle with count-aware labels for bypassing or
re-enabling style effects, including mixed enabled/disabled stacks and empty-stack disabled copy. Verified by focused
layer-style metadata tests, production build, live-browser styled-layer toggle smoke on the layered sample, and the full
Vitest suite (**1247 tests green**).

## I357 — Gold Foil layer effects preset ✅
Layer Effects now include a Gold Foil preset for editable metallic title/card treatments, built from Gradient Overlay,
Bevel & Emboss, Inner Shadow, and Drop Shadow. Stats now report 11 layer-style presets. Verified by focused
layer-style metadata tests, stats, production build, live-browser preset-application smoke on the layered sample, and
the full Vitest suite (**1248 tests green**).

## I358 — Searchable look and FX preset chips ✅
The Properties panel preset chip rows are now searchable. Look presets filter by preset name, editable node count,
nested adjustment type, and operation category, so Portra, grain, Stylize, and 3 nodes all narrow the list. Layer Effects
presets get the same treatment for preset names, style counts, and nested style types such as bevel, shadow, and
outer-glow. Both rows show visible/total counts, clear buttons, and empty-search recovery while keeping save-preset
actions reachable. Verified by focused effect/layer-style metadata tests, production build, stats, and the full Vitest
suite (**1256 tests green**).

## I359 — Searchable Type Style chips ✅
Editable text Type Styles now get the same preset-discovery treatment as look and FX presets. The Properties text
section filters built-in and custom Type Styles by style name plus typography traits including font family labels,
alignment, weight/style, color, size, line height, and tracking; the row shows visible/total counts, a clear action, and
an empty-search recovery state while leaving Save Type reachable. Focused Type Style tests cover label, Display font,
italic, center alignment, tracking, custom color, custom alignment, defensive blank-search copies, and empty-state copy.
Verified by focused text-style preset tests, production build, full Vitest suite (**1259 tests green**), and live-browser
smoke on the layered sample: Display filters to Poster at 1/6, an empty query shows 0/6 recovery, clear restores 6/6,
and the console stays clean.

## I360 — Type Style chips describe their typography ✅
Type Style chips now share tested button metadata that names the exact typography a preset will apply before the user
clicks it: font family, size, weight/style, alignment, line height, tracking, and color. Built-in and custom Type Style
chips use the same metadata path through the Properties panel's tooltip-capable chip control, so searched rows remain
accessible and self-describing. Verified by focused text-style preset metadata tests, production build, full Vitest suite
(**1260 tests green**), and live-browser smoke on the layered sample: Display filters to Poster at 1/6, the Poster
chip exposes the full typography aria label, the matching tooltip appears on hover, and the console stays clean.

## I361 — Command palette preset commands ✅
Look presets, Layer Effects presets, and Type Style presets are now first-class command-palette actions. Built-in and
custom presets are injected alongside menu/tool commands with state-aware disabled reasons, stable ids, and hidden
keywords from their nested adjustment nodes, layer-style nodes, and Type Style typography summaries. This means searches
such as grain, Portra Soft Look, bevel, Gold Foil FX, Display, or Poster Type Style can apply the right preset directly
from Cmd/Ctrl+K. Verified by focused preset-palette metadata tests, production build, stats, and the full Vitest suite
(**1264 tests green**), plus live-browser command-palette smoke on the layered sample: Gold Foil FX appears under Layer
Effects Presets, Poster Type Style appears under Type Style Presets with the correct text-layer disabled reason on a
raster layer, Portra Soft Look applies from the palette, the active base layer reaches 8 fx, and the console stays clean.

## I362 — Token-aware command palette keyword matching ✅
Hidden command-palette keywords now match multi-word queries by real keyword tokens instead of allowing a whole long
keyword string to satisfy a query as a scattered subsequence. Phrase aliases such as white balance still work, curated
workflow aliases such as isolated group mode and css handoff stay covered with explicit terms, and precise preset queries
such as Portra Soft Look no longer surface unrelated Type Style presets just because their typography summaries contain
scattered matching letters. Verified by focused command-palette, command-alias, and preset-palette tests, production
build, stats, and the full Vitest suite (**1266 tests green**), plus live-browser command-palette regression smoke on
the layered sample: the exact "portra soft look" query showed only "Apply Portra Soft Look", no Type Style preset false
positives, applied from the palette to the selected Base gradient plate, moved the active layer from 2 fx to 8 fx, closed
the palette, and left the console clean.

## I363 — Command palette query insight strip ✅
Active command-palette searches now get a compact insight strip above the results. It names the current best runnable
match, explains whether the hit came from the title, a hidden alias, or a command group, summarizes runnable versus
unavailable results, and shows the leading result groups so preset-heavy searches feel easier to trust at a glance.
Verified by focused command-palette tests, production build, stats, and the full Vitest suite (**1271 tests green**),
plus live-browser smoke on the layered sample: the exact "portra soft look" query showed Best Apply Portra Soft Look,
Alias: portra soft look, 1 runnable result, Look Presets 1, no Type Style false positives, then Enter applied the preset
to the selected Base gradient plate, moved it to 8 fx, closed the palette, and left the console clean.

## I364 — Command palette result group filters ✅
The command-palette insight strip now turns leading result groups into accessible filter chips. Active searches show
All plus the top groups with counts, clicking a group scopes the current result list without rewriting the query, and
typing a new query resets the filter back to All. The chip labels are command-palette-specific and the buttons carry a
stable data attribute so they do not collide with other toolbar controls that also start with "Show". Verified by
focused command-palette tests, production build, stats, and the full Vitest suite (**1275 tests green**), plus
live-browser smoke on the layered sample: searching "preset" showed All 39, Look Presets 21, Image 1, and Layer Effects
Presets 11; clicking Look Presets scoped all 21 visible options to that group, All restored 39 options, a new "portra
soft look" query reset All while keeping the token-aware Portra result clean, and the console stayed clean.

## I365 — Command palette group buckets prioritize useful result density ✅
Command-palette group chips now sort by result count, with original result order only used as a tie breaker. This keeps
rich buckets such as Look Presets, Layer Effects Presets, and Type Style Presets ahead of incidental one-result groups
when a broad query such as "preset" matches many command families. Verified by focused command-palette tests,
production build, stats, and the full Vitest suite (**1276 tests green**), plus live-browser smoke on the layered
sample: searching "preset" showed All 39, Look Presets 21, Layer Effects Presets 11, and Type Style Presets 6 in that
order, with no Image chip crowding the top buckets and a clean console.

## I366 — Color Picker click-target swatch intent ✅
The Color Picker options bar now makes the actual click behavior visible instead of hiding it in long tooltip copy.
A compact intent pill shows Click and Alt-click targets with live foreground/background swatches, while the existing
target, source, and sample-size controls remain beside it. The pure picker-intent metadata uppercases swatch colors,
flips correctly when the primary picker target is Background, and names the merged/layer source plus sample footprint.
Verified by focused tool-status tests, production build, stats, and the full Vitest suite (**1278 tests green**), plus
live-browser smoke: selecting the Color Picker tool showed one intent pill with Click FG and Alt-click BG, default
swatches #F2F2F4/#17171A, the existing FG/BG/Merged/Layer/Point/3x3/5x5 controls, and the long picker guide text; a
second browser check switched the picker target to Background and verified the pill flipped to Click BG / Alt-click FG
with swatches swapped, all with a clean console.

## I367 — Color Picker next-pick status swatch preview ✅
The status bar now mirrors the Color Picker's next-pick target before any sample has been taken. When no last-picked
color exists, the compact picker readout shows the selected foreground/background swatch color with accessible copy
that names the target, source, and sample footprint; once a color is picked, the existing Last pick readout still wins.
Verified by focused status-bar metadata tests, production build, stats, and the full Vitest suite (**1279 tests green**),
plus live-browser smoke: selecting the Color Picker with Background active showed the status bar's next-pick swatch as
#17171A, then switching back to Foreground changed it to #F2F2F4, all while preserving the target/source/sample text and
keeping the console clean.

## I368 — Color Picker last-pick options chip ✅
The Color Picker options bar now keeps the latest sampled color visible beside the click-intent pill. After a successful
sample, a compact Last pick chip shows the sampled swatch and hex plus target/source/sample-size/position details, with
full accessible copy for the exact swatch, source, footprint, and document coordinate. Verified by focused tool-status
metadata tests, production build, stats, and the full Vitest suite (**1281 tests green**), plus live-browser smoke on
the layered sample: before sampling there was no Last pick chip, after clicking the canvas the chip showed the sampled
#C6E41A foreground/merged/point readout at x 840, y 520, the status bar matched the same sample, and a filtered
finished-code console check reported zero new warnings or errors.

## I369 — Copy last picked color ✅
The Color Picker's Last pick chip now includes a compact copy button that writes the sampled HEX value to the clipboard
and reports success through the existing toast system. The shared text clipboard helper now falls back to the
textarea/execCommand path when navigator.clipboard.writeText is denied, improving copy reliability for the new chip and
existing text/HEX/palette copy flows. Verified by focused tool-status and clipboard tests, production build, stats, and
the full Vitest suite (**1282 tests green**), plus live-browser smoke on the layered sample: after sampling #88BC15,
the options bar exposed Copy last picked color #88BC15 to clipboard, clicking it produced Copied #88BC15, the browser
clipboard contained #88BC15, and a filtered finished-code console check showed zero new warnings or errors.

## I370 — Save last picked color ✅
The Color Picker's Last pick chip now also includes a compact save action for sending the sampled HEX value directly to
the saved palette. The save button uses the same metadata as the chip, moves existing saved colors back to the top, and
reports either Saved or Moved through the shared toast system. Verified by focused tool-status tests, production build,
stats, and the full Vitest suite (**1282 tests green**), plus live-browser smoke on the layered sample: after sampling
#88BC15, the options bar exposed Copy and Save actions, clicking Save produced Saved #88BC15 to palette, and a filtered
finished-code console check showed zero new warnings or errors.

## I371 — Color Picker layer-sampling availability warning ✅
The Color Picker options bar now explains the inactive Layer source state instead of letting users discover it only
after a failed canvas click. When Layer sampling is selected without an active raster layer, a compact warning pill says
Layer sample unavailable and points users toward selecting a raster layer or switching back to Merged. Verified by
focused tool-status tests, production build, stats, and the full Vitest suite (**1285 tests green**), plus live-browser
smoke on the empty editor: Color Picker opened with no warning in Merged mode, switching the source to Layer produced
one warning pill, the Layer radio was selected, and a filtered finished-code console check showed zero new warnings or
errors.

## I372 — Color Picker locked-layer sample warning ✅
Layer-source picker guidance now follows the sampler's real availability rule: the active layer must be raster-backed
and unlocked. Locked active raster layers now show a distinct Layer sample locked warning with guidance to unlock the
layer, pick another raster layer, or return to Merged. Verified by focused tool-status tests, production build, stats,
and the full Vitest suite (**1286 tests green**), plus live-browser smoke on the layered sample: locking the active
editable text layer, switching the Color Picker source to Layer, and reading the options bar produced one Layer sample
locked pill, no missing-layer warning, and zero new filtered console warnings or errors.

## I373 — Color Picker Layer-source recovery action ✅
Layer-source picker warnings now include a compact Use Merged action, turning the warning from passive explanation into
a one-click recovery path. The action reuses tested warning metadata and switches the Color Picker source back to the
visible merged composite without requiring users to re-find the source segmented control. Verified by focused
tool-status tests, production build, stats, and the full Vitest suite (**1286 tests green**), plus live-browser smoke on
the empty editor: switching Color Picker source to Layer showed one warning with Use Merged, clicking it selected
Merged, cleared the warning/action, and produced zero new filtered console warnings or errors.

## I374 — Color Picker option palette commands ✅
The command palette now exposes the Color Picker's target, source, and sample-footprint setup as direct Tool Options
commands. Searches such as sample background, picker merged, active layer sample, and 5x5 average can switch the
picker into the requested mode and bring the Color Picker tool forward without hunting through the options bar. Verified
by focused command-alias tests, production build, stats, and the full Vitest suite (**1287 tests green**), plus
live-browser smoke on the empty editor: palette commands selected the Color Picker, switched to 5x5 average sampling,
changed the target to Background with the intent pill updated, switched source to Layer, showed the layer-sampling
warning/recovery action, and produced zero new filtered console warnings or errors.

## I375 — Color Picker send last pick to opposite swatch ✅
The Color Picker's Last pick chip now includes a direct transfer action for the opposite swatch. After sampling into
Foreground, the new action sends that exact HEX to Background; after sampling into Background, it sends the sample to
Foreground. The action uses tested metadata for its accessible label and tooltip, reuses the existing color-store
setters, and reports the result through the shared toast system. Verified by focused tool-status tests, production
build, stats, and the full Vitest suite (**1288 tests green**), plus live-browser smoke on the layered sample: sampled
#88BC15, confirmed the transfer button read "Send last picked color #88BC15 to the background swatch", clicked it,
confirmed both foreground and background inputs read #88BC15, saw the transfer toast, and produced zero new filtered
console warnings or errors.

## I376 — Color Picker Last pick menu and palette actions ✅
The Color Picker's latest sample is now reachable from the Edit menu and command palette, not only the options-bar
chip. Copy Last Picked Color, Save Last Picked Color, and Send Last Pick to Opposite Swatch stay disabled with a direct
"Sample a color with the Color Picker first" reason until a sample exists, then reuse the same normalized Last pick
metadata as the chip for HEX copy, palette save, and opposite-swatch transfer. Curated aliases surface the commands
from sampled-color intent phrases such as copy sampled hex, save picked color, and send sample to background swatch.
Verified by focused command-alias tests, production build, stats, and the full Vitest suite (**1289 tests green**),
plus live-browser command-palette smoke on the layered sample: sampled #88BC15, searched "send sample to background
swatch", ran Send Last Pick to Opposite Swatch from a 265-command palette, confirmed both color inputs read #88BC15,
saw the transfer toast, and produced zero new filtered console warnings or errors.

## I377 — Color panel readable foreground action ✅
The Color panel's foreground/background contrast readout is now actionable. A compact readable-foreground button
chooses black or white, whichever produces stronger WCAG contrast against the current background, and applies it to the
foreground swatch without changing the background. The suggestion metadata is tested in the color-contrast helper so
the UI can expose a stable aria label and tooltip with the chosen HEX, ratio, and rating. Verified by focused
color-contrast tests, production build, stats, and the full Vitest suite (**1290 tests green**), plus live-browser
smoke in the Color panel: set FG and BG to #808080, saw Low contrast at 1.0:1, clicked
"Set foreground to readable #000000 for background #808080", confirmed foreground #000000, background #808080, and
the contrast readout improved to 5.3:1 AA with zero new filtered console warnings or errors.

## I378 — Set Readable Foreground command ✅
The readable-foreground contrast fix is now available from the Edit menu and command palette, so keyboard users can
apply the same black/white foreground suggestion without opening the Color panel. The command uses the tested contrast
suggestion helper against the current background swatch, updates foreground, and reports the chosen HEX plus contrast
ratio through the toast system. Curated aliases surface it from accessibility phrases such as wcag contrast fix and
readable text color. Verified by focused command-alias tests, production build, stats, and the full Vitest suite
(**1291 tests green**), plus live-browser command-palette smoke on the empty editor: the 266-command palette found Set
Readable Foreground from "wcag contrast fix", ran it, changed foreground to #FFFFFF against background #17171A, showed
the 18:1 contrast toast, and produced zero new filtered console warnings or errors.

## I379 — Color panel copy contrast summary ✅
The Color panel's contrast readout now includes a compact copy action for design handoff. It copies a normalized
summary such as `FG #F2F2F4 on BG #17171A - contrast 16:1 (AAA)`, with tested metadata for the accessible label and
tooltip so the action names the exact foreground/background pair before users click it. Verified by focused
color-contrast and clipboard helper tests, production build, stats, and the full Vitest suite (**1292 tests green**).
Live-browser smoke confirmed the button rendered for `#F2F2F4` on `#17171A`, the readout reported `16:1, AAA`, the
click reached the app with zero new filtered console warnings or errors, and the in-app browser surfaced its expected
background-focus Clipboard API limitation as a toast during automated verification.

## I380 — Friendly clipboard focus errors ✅
Clipboard actions now normalize the common browser `Document is not focused` failure into actionable UI copy instead
of surfacing a raw DOMException. A shared `clipboardErrorMessage` helper preserves specific validation errors but turns
focus-denied clipboard writes into "Click inside the editor and try again." Color panel copy/paste actions, the
Color Picker Last pick chip, and the related Edit-menu copy commands now use the helper. Verified by focused clipboard
tests, production build, stats, and the full Vitest suite (**1293 tests green**), plus live-browser smoke of the
contrast-copy denial path: the toast read "Could not copy contrast summary. Click inside the editor and try again."
with zero new filtered console warnings or errors.

## I381 — Clipboard copy error consistency ✅
The friendly clipboard-focus formatter now covers the remaining text-handoff copy surfaces as well. Properties-panel
text export buttons and Layers-panel text handoff actions now use `clipboardErrorMessage`, matching the Color panel,
Color Picker Last pick chip, and Edit-menu copy commands. Specific validation errors still pass through unchanged,
while browser focus-denied clipboard writes get the actionable "Click inside the editor and try again" copy. Verified
by focused clipboard tests, production build, grep verification that text-copy UI handlers use the helper, stats, and
the full Vitest suite (**1293 tests green**).

## I382 — Copy Contrast Summary command ✅
The Color panel's contrast handoff copy is now reachable from the Edit menu and command palette. Copy Contrast Summary
uses the same normalized `colorContrastCopyText` payload as the panel button, routes through the shared clipboard
helper, and reports friendly clipboard-focus errors through `clipboardErrorMessage`. Curated aliases surface it from
phrases such as copy wcag contrast and ratio handoff. Verified by focused command-alias tests, production build, stats,
and the full Vitest suite (**1294 tests green**), plus live-browser command-palette smoke on the empty editor:
Cmd+K opened the 267-command palette, "copy wcag contrast" ran Copy Contrast Summary, the friendly clipboard-focus
toast appeared, and zero new filtered console warnings or errors were produced.

## I383 — Set Readable Background command ✅
Contrast fixing now works from either side of the foreground/background pair. `readableBackgroundSuggestionMeta`
chooses black or white for the background behind the current foreground, matching the readable-foreground helper's
normalized ratio/rating metadata. Edit > Set Readable Background and command-palette aliases such as readable
background color and wcag background fix apply the chosen background swatch and report the resulting contrast ratio.
Verified by focused color-contrast and command-alias tests, production build, stats, and the full Vitest suite
(**1296 tests green**), plus live-browser command-palette smoke on the empty editor: the new command ranked first for
readable background color, set both background swatch inputs to `#000000` behind the default light foreground, and
produced zero new filtered console warnings or errors.

## I384 — Copy Color CSS Tokens ✅
The Color panel's contrast row now has a code copy action for prototype handoff. `colorContrastCssTokensText` exports
the current foreground/background pair as `--gimpshop-fg` and `--gimpshop-bg`, includes a sample
`.gimpshop-color-pair` rule, and preserves the contrast ratio/rating as a CSS comment. The same action is available
from Edit > Copy Color CSS Tokens and command-palette aliases such as css color tokens and theme handoff. Verified by
focused color-contrast and command-alias tests, production build, live-browser smoke, stats, and the full Vitest suite
(**1298 tests green**). Browser smoke confirmed the Color panel rendered exactly one CSS-token button, the 269-command
launcher found Copy Color CSS Tokens from css color tokens, the copy action reached the expected toast path, and zero
new filtered console warnings or errors were produced.

## I385 — Save Contrast Pair ✅
The Color panel's contrast row can now stash the current foreground/background pair directly into Saved colors. The
new plus action shares tested `colorContrastSavePairMeta` copy with Edit > Save Contrast Pair, while command-palette
aliases such as save wcag pair and save palette contrast route keyboard users to the same bulk `addSavedColors`
workflow. Verified by focused color-contrast and command-alias tests, production build, live-browser smoke, stats, and
the full Vitest suite (**1300 tests green**). Browser smoke confirmed one save-pair button rendered, the 270-command
launcher found Save Contrast Pair from save wcag pair, the success toast appeared, both `#F2F2F4` and `#17171A`
appeared in Saved colors, and zero new filtered console warnings or errors were produced.

## I386 — Saved palette CSS token export ✅
Saved colors now have a CSS-token handoff path in addition to the existing HEX-list copy. `savedPaletteCssTokensText`
normalizes, dedupes, caps, and exports the palette as numbered variables such as `--gimpshop-palette-01`, while
`savedPaletteCssTokensMeta` gives the Saved header's code action exact count-aware labels and disabled copy for empty
palettes. Verified by focused saved-colors tests, production build, live-browser render smoke, stats, and the full
Vitest suite (**1302 tests green**). Browser render smoke confirmed the Saved header exposed exactly one "Copy 3 saved
colors as CSS tokens" action beside the regular HEX copy, the saved contrast pair remained visible as `#F2F2F4` and
`#17171A`, and zero new filtered console warnings or errors were produced.

## I387 — Saved palette CSS token command ✅
The Saved palette CSS export is now keyboard-discoverable. Edit > Copy Saved Palette CSS Tokens runs the same
`savedPaletteCssTokensText` formatter as the Color panel code action, carries an explicit disabled reason when no
saved colors exist, and is searchable through command-palette aliases such as saved palette css and swatches theme
tokens. Verified by focused command-alias tests, production build, live-browser command-palette smoke, stats, and the
full Vitest suite (**1303 tests green**). Browser smoke confirmed the launcher reported 271 commands, the saved-palette
CSS action existed beside three saved colors, saved palette css found the command, the copy action reached the expected
toast path, and zero new filtered console warnings or errors were produced.

## I388 — Saved palette command parity ✅
The existing Saved palette HEX copy and hue sort actions are now keyboard-discoverable too. Edit > Copy Saved Palette
uses the same HEX clipboard helper as the Color panel, Edit > Sort Saved Palette by Hue calls the existing store sort,
and both commands carry explicit disabled reasons for empty or single-color palettes. Aliases such as copy saved hex
and sort saved hue route directly to the right actions. Verified by focused command-alias tests, production build,
live-browser command-palette smoke, stats, and the full Vitest suite (**1304 tests green**). Browser smoke confirmed
the launcher reported 273 commands, sort saved hue found and ran Sort Saved Palette by Hue, the saved palette reordered
with `#88BC15` first, copy saved hex found Copy Saved Palette and reached the expected toast path, and zero new
filtered console warnings or errors were produced.

## I389 — Copy Document Status command ✅
Document state can now be copied as a compact handoff block. `documentStatusCopyText` exports the active document name,
save state, pixel dimensions, DPI, zoom, layer/group/mask/effect/style structure, and estimated memory including undo
history. Edit > Copy Document Status is disabled with explicit no-document guidance and is searchable through aliases
such as doc stats handoff and copy document memory. Verified by focused document-stats and command-alias tests,
production build, live-browser command-palette smoke on the layered sample, stats, and the full Vitest suite
(**1307 tests green**). Browser smoke confirmed the sample opened, the launcher reported 274 commands, doc stats
handoff found Copy Document Status, the copy action reached the expected toast path, and zero new filtered console
warnings or errors were produced.

## I390 — Copy Active Layer Status command ✅
The selected layer now has its own copyable handoff block. `activeLayerStatusCopyText` reports the layer name, type
(including editable text layers), visible/locked state, size, position, rotation, opacity, blend mode, and the same
mask/effect/style/color-label detail string used by the Layers panel. Edit > Copy Active Layer Status is disabled with
explicit no-layer guidance and is searchable through aliases such as active layer status and copy layer state. Verified
by focused layer-meta and command-alias tests, production build, live-browser command-palette smoke on the layered
sample, stats, and the full Vitest suite (**1310 tests green**). Browser smoke confirmed Try Sample opened, the
launcher reported 275 commands, active layer status found Copy Active Layer Status ahead of Document Status, the copy
action reached the expected toast path, and zero new filtered console warnings or errors were produced.

## I391 — Copy Selection Status command ✅
Selections now have a copyable status block for mask/crop/debug handoff. `selectionStatusCopyText` reports whether a
selection is active, the selection canvas size, bounds origin and dimensions, feather radius, and weighted coverage so
antialiased or feathered selections stay meaningful outside the editor. Edit > Copy Selection Status is disabled with
explicit no-selection guidance and is searchable through aliases such as selection bounds handoff and copy selection
coverage. Verified by focused selection-HUD and command-alias tests, production build, live-browser smoke on the
layered sample after Text to Selection, stats, and the full Vitest suite (**1313 tests green**). Browser smoke confirmed
the launcher reported 276 commands, Text to Selection created an active selection, Copy Selection Status was found from
selection bounds handoff, the copy action reached the expected toast path, and zero new filtered console warnings or
errors were produced.

## I392 — Layer-status alias collision fix ✅
The document-status alias no longer steals layer-status searches after Copy Document Status becomes recent. Copy
Document Status now advertises document structure instead of the broader hidden keyword layers, and the command-alias
tests include a recency-aware regression proving layer status handoff still ranks Copy Active Layer Status first even
when Copy Document Status has MRU bonus. Verified by focused command-alias tests, production build, live-browser
command-palette smoke, stats, and the full Vitest suite (**1313 tests green**). Browser smoke confirmed layer status
handoff surfaces Copy Active Layer Status without Copy Document Status intruding, and zero new filtered console warnings
or errors were produced.

## I393 — Navigator quick zoom controls ✅
The Navigator panel is now an active navigation control instead of only a minimap. When expanded, it shows Zoom out,
Zoom in, Fit, and 100% controls under the composite thumbnail, plus a tested document/view summary with the current
zoom, document dimensions, visible pixel span, and visible coordinate range. The summary math lives in
`src/lib/navigator.ts` beside the existing minimap geometry so partial-pixel and edge-clamped views stay deterministic.
Verified by focused Navigator tests, production build, live-browser smoke on the layered sample, and the full Vitest
suite (**1318 tests green**). Browser smoke confirmed the expanded Navigator rendered a 240 x 150 minimap, exposed the
four zoom controls, showed `Document 1600 x 1000 px` / `Visible View 1600 x 1000 px`, then Zoom in updated the readout
to `60%` with `View 1447 x 927 px`, and the console stayed clean.

## I394 — Navigator fit selection and layer targets ✅
Navigator now has direct Fit Selection and Fit Layer target controls under the minimap, so users can jump the viewport
to the thing they are editing instead of panning manually after creating a precise selection. The shared Navigator fit
helper clamps targets to document bounds, centers them with a dock-friendly margin, and rejects invalid or fully
off-document rectangles; focused tests cover normal fit, clipped targets, invalid targets, and max-zoom clamping.
The panel keeps disabled states honest: Fit Selection explains that a selection is required, while Fit Layer requires
an active non-group layer with usable bounds. Verified by focused Navigator tests, production build, live-browser smoke
on the layered sample, and the full Vitest suite (**1322 tests green**). Browser smoke confirmed Selection was disabled
before a selection existed, Text to Selection enabled it, Fit Selection zoomed to `200%` with `View 468 x 307 px`,
Fit Layer returned to the full active-layer span at `55%`, and the console stayed clean.

## I395 — View and palette fit-target commands ✅
View > Fit Selection and View > Fit Active Layer now expose the Navigator target-fit workflow outside
the dock, and the command palette inherits both commands with state-specific disabled reasons. Natural
queries such as `zoom to selection` and `fit layer bounds` rank the right command first, so users can
jump from keyboard search directly to the current selection or active layer without hunting through the
Navigator panel. The menu callbacks reuse the shared Navigator fit helper, keeping clamping, margins,
and viewport centering identical across the dock, menu, and palette.
Verified by focused command-alias tests, production build, live-browser smoke on the layered sample,
and the full Vitest suite (**1323 tests green**). Browser smoke confirmed the palette shows Fit
Selection as unavailable with `Make a selection before fitting the view to it`, Text to Selection then
enables it, `zoom to selection` zooms to `200%` with `View 468 x 307 px`, `fit layer bounds` returns
the active-layer span at `55%`, and the console stayed clean.

## I396 — Layer bounds to selection ✅
Layer > Layer Bounds to Selection now turns the active non-group layer's document footprint into an
undoable rectangular selection, using the existing selection rasterizer and history path instead of a
parallel mask implementation. The command clips partially off-canvas layers to the document, ignores
group or fully off-document targets without history churn, and is also available from the Layers panel
context menu. The command palette indexes it with natural phrases such as `select layer bounds` and
`layer footprint ants`, so the new workflow pairs directly with Navigator's Fit Selection command.
Verified by focused editor-store tests, focused command-alias tests, production build, live-browser
smoke on the layered sample, and the full Vitest suite (**1327 tests green**). Browser smoke confirmed
the palette count increased to 279 commands, `select layer bounds` ran Layer Bounds to Selection,
the selection readout became `1600 x 1000 px at x 0, y 0`, the Navigator Fit Selection control enabled,
the Layer menu exposes the command, and the console stayed clean.

## I397 — Layer context fit in view ✅
The Layers panel context menu now includes Fit layer in view for non-group layers, giving users a direct
right-click route from the layer stack to the same viewport targeting used by Navigator and View > Fit
Active Layer. The action reuses the shared Navigator fit helper, so document clipping, margins, and
centering remain consistent across the dock, View menu, command palette, and layer-row context menu.
Verified by production build, live-browser context-menu smoke on the layered sample, and the full
Vitest suite (**1327 tests green**). Browser smoke expanded the Layers panel, opened the active layer's
context menu, confirmed Fit layer in view was present, ran it, and verified the Navigator/viewport
readout changed to `55%` with `View 1600 x 1000 px`; the console stayed clean.

## I398 — Layer-bounds selection combine commands ✅
The Layer menu now exposes Add Layer Bounds to Selection, Subtract Layer Bounds from Selection, and
Intersect Layer Bounds with Selection alongside the base Layer Bounds to Selection command. These use
the same tested store action and selection-combine labels as the hidden implementation, with subtract
and intersect disabled until a real selection exists. Command-palette aliases cover natural workflow
phrases such as `add layer footprint`, `subtract layer footprint`, and `intersect layer footprint`.
Verified by focused command-alias tests, production build, live-browser palette smoke on the layered
sample, and the full Vitest suite (**1327 tests green**). Browser smoke confirmed the palette grew to
282 commands, Subtract Layer Bounds from Selection is unavailable before a selection with the expected
reason, Add Layer Bounds to Selection creates a `1600 x 1000 px at x 0, y 0` selection, Subtract Layer
Bounds from Selection clears it back to No selection, and the console stayed clean.

## I399 — Layer alignment commands ✅
The Layer menu now includes six canvas alignment commands and six selection-target alignment commands for
unlocked raster/text layers: left, horizontal center, right, top, vertical center, and bottom. The store
path is undoable, rounds offsets consistently with manual layer movement, skips locked/group/missing
targets without history churn, and uses the active selection bounds when the selection-target commands
run. The Layers panel context menu also exposes quick Center layer horizontally in canvas/selection
shortcuts for common layer-stack positioning work.
Verified by focused editor-store tests, focused command-alias tests, production build, live-browser
palette/context-menu smoke on the layered sample, and the full Vitest suite (**1331 tests green**).
Browser smoke confirmed the command palette grew to 294 commands, Align Layer Left snapped a moved
sample layer from `x 120` back to `x 0`, Text to Selection produced `436 x 111 px at x 227, y 224`,
Align Layer to Selection Right moved the layer to `x -937`, the context-menu Center layer horizontally
in canvas action returned it to `x 0`, and the console stayed clean.

## I400 — One-step layer centering ✅
Layer > Center Layer in Canvas and Layer > Center Layer in Selection now center an unlocked raster/text
layer on both axes in one undoable command, instead of requiring separate horizontal and vertical
alignment steps. The store command reuses the layer-alignment bounds helpers, skips locked/group/missing
or selectionless targets without history churn, and the Layers panel context menu now exposes the same
full centering actions for canvas and selection targets. Palette aliases route phrases such as
`center layer canvas` and `center layer selection` to the new commands while axis-specific searches
still surface the granular alignment commands.
Verified by focused editor-store tests, focused command-alias tests, production build, live-browser
palette/context-menu smoke on the layered sample, and the full Vitest suite (**1333 tests green**).
Browser smoke confirmed the palette grew to 296 commands, Center Layer in Canvas moved a sample layer
from `x 120, y 60` back to `x 0, y 0`, Text to Selection produced `436 x 111 px at x 227, y 224`,
Center layer in selection from the Layers context menu moved the full-canvas layer to `x -355, y -220`,
and the console stayed clean.

## I401 — Properties layer-position controls ✅
The Properties panel now gives active layers a compact Layer Position section with X/Y offset fields,
1 px / 10 px nudge controls, one-click center-in-canvas and center-in-selection controls, plus canvas
and selection edge/center align icon buttons. The controls reuse the same undoable store commands as the
Layer menu and Layers context menu, while a tested Properties metadata helper keeps unavailable states
honest for no layer, group or adjustment layers, locked layers, and selection-target commands before a selection exists. `setLayerOffset`
now ignores non-finite input before recording history, which keeps transient number-input edits from
poisoning layer geometry. The Position header can also copy absolute-position CSS for the selected layer,
including sanitized selectors, size/offset, opacity, rotation, hidden state, and supported CSS blend modes.
Verified by focused editor-store, Properties metadata, and layer-CSS formatter tests, production build, the
full Vitest suite (**1341 tests green**), and a live dev-server served-module smoke confirming the Layer
Position section, nudge controls, CSS copy action, and canvas/selection alignment controls are present on
`127.0.0.1:5173`.

## I402 — Layer-position CSS command surfaces ✅
Copy Layer Position CSS is now discoverable beyond the Properties panel. The Layer menu, command palette,
and Layers panel context menu all route to the same tested `layerCssClipboardPayload`, so copied geometry
CSS stays identical whether users work from the selected layer panel, menu bar, palette search, or layer-row
context menu. Command aliases rank layer geometry searches such as `layer css handoff`, `position css`, and
`absolute layer style export` to the new command without stealing generic text-CSS handoff searches from
editable text export.
Verified by focused command-alias and layer-CSS formatter tests, production build, the full Vitest suite
(**1342 tests green**), and live dev-server served-module smoke confirming the Layer menu command,
context-menu label, palette alias source, and Properties copy control are present on `127.0.0.1:5173`.

## I403 — Properties layer handoff preview ✅
The Layer Position section now shows the exact handoff payload that its copy button emits, including the
generated class name and formatted geometry snippet. The preview reuses the shared layer handoff payload
instead of rebuilding strings in React, so the visible snippet, Properties copy button, Layer menu,
command palette, and layer-row context menu stay aligned.
Verified by production build, the full Vitest suite (**1342 tests green**), and live dev-server
served-module smoke confirming the `Layer position handoff preview` node and shared payload are present on
`127.0.0.1:5173`.

## I404 — Layer-position HTML handoff formats ✅
Layer-position handoff now matches the text-handoff pattern with CSS, HTML, and HTML+CSS formats. The pure
formatter exports sanitized class names, escaped aria labels, standalone CSS, standalone HTML placeholders,
and paste-ready `<style>` + markup snippets. Properties gets a Layer handoff format selector, while the
Layer menu, command palette, and layer-row context menu expose Copy Layer Position CSS, HTML, and HTML and
CSS commands. Palette aliases route HTML-specific geometry searches to the new commands without stealing
generic text handoff searches.
Verified by focused layer-handoff and command-alias tests, production build, the full Vitest suite
(**1344 tests green**), `npm run stats`, and live dev-server served-module smoke confirming the Properties
format selector/preview plus Layer menu, context-menu, and alias strings are present on `127.0.0.1:5173`.

## I405 — Reset layer transform command ✅
Unlocked raster/text layers now have a one-step Reset Layer Transform command that clears offset and rotation
back to x 0, y 0, and 0 degrees without touching pixels, visibility, effects, or handoff metadata. The command
is undoable in the store, exposed from the Properties Layer Position controls, the Layer menu, the Layers panel
context menu, and command-palette aliases such as `reset layer position` and `clear layer rotation`, with the
same disabled-state rules as existing geometry edits.
Verified by focused editor-store and command-alias tests, production build, the full Vitest suite
(**1346 tests green**), `npm run stats`, and live dev-server served-module smoke confirming the Properties,
Layer menu, context-menu, and alias strings are present on `127.0.0.1:5173`.

## I406 — Properties rotation input ✅
Layer rotation is now directly editable in the Properties panel's Layer Position block, next to X and Y. The
control presents degrees with one decimal of precision, converts back to the radians stored in the layer model,
uses the existing undoable `setLayerRotation` command, and shares the same disabled-state guidance as other
geometry edits for groups, adjustments, and locked layers.
Verified by focused Properties metadata, editor-store, and command-alias tests, production build, the full
Vitest suite (**1348 tests green**), `npm run stats`, and live dev-server served-module smoke confirming the
served Properties module includes the degrees rotation field and conversion helpers on `127.0.0.1:5173`.

## I407 — Properties quick 90-degree rotation controls ✅
The Properties Layer Position block now includes compact rotate-left and rotate-right controls around the
reset action. They apply -90 and +90 degree deltas through the existing undoable `setLayerRotation` path,
share the same locked/group/adjustment disabled guidance as the numeric rotation field, and leave the
existing center and align rows stable.
Verified by focused Properties metadata, editor-store, and command-alias tests, production build, the full
Vitest suite (**1348 tests green**), `npm run stats`, `git diff --check`, and live dev-server
served-module smoke confirming the quick rotation labels and icons are present on `127.0.0.1:5173`.

## I408 — First-class 90-degree layer rotation commands ✅
Quarter-turn layer rotation is now a real command path instead of only a Properties-panel shortcut. The store
has an undoable `rotateLayerByDegrees` action with explicit Rotate layer 90° CW/CCW history labels, the
Properties quick buttons call that action, and the Layer menu, Layers panel context menu, and command palette
all expose matching clockwise and counterclockwise commands with the same locked/group disabled guidance as
other geometry edits.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1350 tests green**), `npm run stats`, `git diff --check`, and live dev-server
served-module smoke confirming the store action, menu/context labels, Properties quick buttons, and aliases
are present on `127.0.0.1:5173`.

## I409 — Flip selected layer horizontally or vertically ✅
Layer-only pixel flipping is now exposed without requiring a full-document flip. The store has an undoable
`flipLayer` action that calls the compositor resource bridge for the selected raster/text layer's pixels and
mask, with the same operation used for undo and redo. The commands are available from the Properties Layer
Position block, Layer menu, Layers panel context menu, and command palette aliases for mirror/reflect searches,
while locked layers, groups, missing targets, and missing WebGL resources no-op without history churn.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1352 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module
smoke confirming the store action, Properties buttons, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I410 — Fit pixel layer to canvas or selection ✅
Pixel layers can now be proportionally resized into the canvas or active selection without dragging transform
handles. The undoable `fitLayerToBounds` store action uses the same compositor resample path as Free Transform,
backs up layer and mask resources, centers the fitted result in the target bounds, and leaves editable text layers
on their dedicated text-fit workflow. Properties, the Layer menu, Layers panel context menu, and command-palette
aliases now expose Fit Layer to Canvas and Fit Layer to Selection with honest disabled reasons for text, groups,
locked layers, selectionless targets, and missing WebGL resources.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1356 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module
smoke confirming the store action, Properties controls, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I411 — Fill pixel layer to canvas or selection ✅
Pixel layers can now cover the canvas or active selection without manual transform handles. The undoable
`fillLayerToBounds` action uses the compositor resource bridge to resample the layer and mask from a centered
source crop, sets the layer geometry to the target bounds, and preserves undo/redo through resource backups.
Properties, the Layer menu, Layers panel context menu, and command-palette aliases expose Fill Layer to Canvas
and Fill Layer to Selection beside the fit commands, with the same disabled guidance for text, groups, locked
layers, selectionless targets, and missing WebGL resources.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1358 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module
smoke confirming the store action, Properties controls, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I412 — Crop pixel layer to canvas or selection ✅
Pixel layers can now be trimmed to the canvas or active selection without scaling. The undoable
`cropLayerToBounds` action intersects the layer footprint with the target bounds, resamples the layer and mask from
that source rectangle at the same size, and preserves undo/redo through compositor resource backups. Properties, the
Layer menu, Layers panel context menu, and command-palette aliases expose Crop Layer to Canvas and Crop Layer to
Selection beside the fit/fill commands, while disabled tooltips now use action-specific fit/fill/crop wording.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full Vitest
suite (**1360 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module smoke
confirming the store action, Properties controls, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I413 — History transform icons for layer geometry ✅
History panel metadata now treats layer-geometry commands as transform actions instead of generic layer edits. Align,
center, nudge, fit, fill, crop, rotate, flip, reset, canvas-size, and image-size labels all share the transform icon
family, while bucket fills, color fill adjustments, masks, selections, and ordinary layer-property edits keep their
existing semantic icons.
Verified by focused history tests, production build, the full Vitest suite (**1360 tests green**), `npm run stats`,
`git diff --check`, and live dev-server served-module smoke confirming the transform classification terms are
present on `127.0.0.1:5173`.

## I414 — Layer anchor placement grid ✅
Layer positioning now has true 3x3 anchor placement instead of requiring separate horizontal and vertical align
commands. The store exposes one undoable `snapLayerToAnchor` action for canvas or active-selection bounds, with
top/center/bottom and left/center/right combinations covered by focused tests. Properties adds compact Canvas Anchor
and Selection Anchor 3x3 button grids, the Layer menu and layer-row context menu expose matching Snap Layer commands,
and command-palette aliases surface pin/anchor searches such as `pin layer canvas top left corner`.
Verified by focused editor-store and command-alias tests, production build, the full Vitest suite (**1362 tests
green**), `npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the store action,
Properties anchor grids, Layer menu/context labels, and aliases are present on `127.0.0.1:5173`.

## I415 — Context-menu selection combine variants ✅
Layer-row context menus now expose the same selection-combine workflows as the Layer menu. Text layers can add,
subtract, or intersect rendered type alpha with the active selection directly from the row, and any non-group layer can
add, subtract, or intersect its bounds with the current selection without leaving the Layers panel. Disabled reasons
match the existing selection requirements, so subtract/intersect explain when a selection is needed while add/replace
remain available for valid targets.
Verified by production build, the full Vitest suite (**1362 tests green**), `npm run stats`, `git diff --check`,
and live dev-server served-module smoke confirming the context labels and dispatcher actions are present on
`127.0.0.1:5173`.

## I416 — Semantic History search ✅
History search now understands command families, not just literal labels. Searching `transform` or `geometry`
surfaces snap/fit/fill/crop/align style commands, `adjustment` finds effect and color operations such as Gradient
Map, and `file` includes the opened-document baseline plus save/open/export-style actions. The History search
tooltip and placeholder now advertise label-or-kind search so the behavior is discoverable.
Verified by focused history tests, production build, the full Vitest suite (**1363 tests green**), `npm run stats`,
`git diff --check`, and live dev-server served-module smoke confirming the semantic search terms and History panel
placeholder are present on `127.0.0.1:5173`.

## I417 — History kind quick filters ✅
The History panel now exposes semantic search as one-click filters. A compact icon row under Search lets users filter
the timeline by Transform, Layer, Selection, Mask, Brush, Fill, Adjust, or File; pressing an active filter clears it.
The buttons reuse the same icon family as timeline rows and route through the semantic search query, so long edit
timelines can be narrowed without remembering query terms.
Verified by production build, the full Vitest suite (**1363 tests green**), `npm run stats`, `git diff --check`, and
live dev-server served-module smoke confirming the kind filter row and labels are present on `127.0.0.1:5173`.

## I418 — Counted strict History kind filters ✅
History kind filters now behave as real command-family filters instead of just writing text into search. The shared
history model can filter by strict semantic icon family, report per-kind counts, and combine a kind filter with the
existing label-or-kind text search. The History panel shows count badges on Transform, Layer, Selection, Mask, Brush,
Fill, Adjust, and File filters, and clearing an empty filtered state resets both text and kind filters.
Verified by focused history tests, production build, the full Vitest suite (**1364 tests green**), `npm run stats`,
`git diff --check`, and live dev-server served-module smoke confirming the strict filter helpers, count badges, and
History panel filter actions are present on `127.0.0.1:5173`.

## I419 — Direct History filter clearing ✅
The History panel now shows a compact Clear control whenever a text search or kind filter is active. It resets both
the search field and the strict kind filter, so users can recover the full timeline without waiting for the empty-state
recovery action or clearing one control at a time.
Verified by production build, the full Vitest suite (**1364 tests green**), `npm run stats`, `git diff --check`, and
live dev-server served-module smoke confirming the Clear filters control is present on `127.0.0.1:5173`.

## I420 — Copyable History summary ✅
The History panel now has a Copy action that exports the active timeline as a handoff note. The copied text includes
undo/redo counts, total commands, retained history memory and limit, max depth, current state, next undo/redo targets,
and every timeline row with its semantic command family and undo/current/redo phase. The copy button stays disabled
with an explicit no-document reason before a document exists, while an untouched open document still exports the
Opened document baseline.
Verified by focused history-summary/history tests, production build, the full Vitest suite (**1369 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the formatter and History
panel copy wiring are present on `127.0.0.1:5173`.

## I421 — History summary command routing ✅
Copy History Summary is now available from Edit and the command palette, not just the History panel toolbar. The menu
item shares the same clipboard payload and success/error handling as the panel action, disables with explicit
no-document guidance, and curated aliases route searches such as `history handoff`, `undo timeline`, and `copy redo
states` to the command.
Verified by focused command-alias/history-summary tests, production build, the full Vitest suite (**1370 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the Edit menu command and
command-palette alias metadata are present on `127.0.0.1:5173`.

## I422 — Filter-aware History summary copy ✅
The History panel Copy action now follows the timeline currently on screen. With search text or a strict kind filter
active, the copied summary includes a filtered-scope line and exports only the visible matching timeline rows, while
still reporting the full undo/redo counts, current state, retained memory, and next undo/redo targets. Empty filtered
summaries now say that no timeline rows match instead of producing a blank Timeline section; Edit > Copy History
Summary remains the full-timeline route. Filtered copy success toasts report the scoped row count copied.
Verified by focused history-summary/command-alias tests, production build, the full Vitest suite (**1373 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the filtered scope formatter
and History panel copy options are present on `127.0.0.1:5173`.

## I423 — Document-named History handoffs ✅
History summary copies now identify the source document when they come from the live editor. The shared formatter can
include a `Document: ...` line, and both the History panel Copy action and Edit > Copy History Summary pass the active
document name into the payload. Existing pure formatter callers can still omit the name for model-only tests or future
headless uses.
Verified by focused history-summary/command-alias tests, production build, the full Vitest suite (**1374 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the formatter, History panel,
and Edit menu route pass document names on `127.0.0.1:5173`.

## I424 — Copyable Layers stack summary ✅
The Layers panel now has a Copy action beside search for exporting the current stack view. The shared layer-stack
formatter records document name, canvas size, total/visible/hidden/locked/group/text/adjustment counts, active layer,
and each visible row with its type, state, hierarchy indentation, and the same compact row metadata shown in the panel.
When layer search or a color-label filter is active, the copied text marks the filtered scope and exports only those
visible filtered rows instead of the full panel view.
Verified by focused layer-stack/history-summary/command-alias tests, production build, the full Vitest suite
(**1378 tests green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the
formatter and Layers panel copy route are present on 127.0.0.1:5173.

## I425 — Layer stack summary command routing ✅
Copy Layer Stack Summary is now available from the Layer menu and command palette, not only the Layers panel search
row. The command reuses the shared stack-summary payload, disables with explicit no-document guidance, and curated
aliases route hierarchy and stack handoff searches such as layer stack handoff, copy layer hierarchy, and visible
hidden locked layers to the command.
Verified by focused layer-stack/command-alias tests, production build, the full Vitest suite (**1379 tests green**),
npm run stats, git diff --check, and live dev-server served-module smoke confirming the Layer menu command and
command-palette alias metadata are present on 127.0.0.1:5173.

## I426 — Collapsed group state in layer stack summaries ✅
Layer stack handoff copies now explain panel hierarchy state as well as layer metadata. The shared formatter reports
collapsed-group count and marks group rows as Expanded or Collapsed, so a copied visible stack makes it clear when
hidden child rows are absent because a group is folded rather than missing from the document.
Verified by focused layer-stack/command-alias tests, production build, the full Vitest suite (**1379 tests green**),
npm run stats, git diff --check, and live dev-server served-module smoke confirming collapsed-group counts and row
state are present on 127.0.0.1:5173.

## I427 — Copyable Navigator view summary ✅
Navigator now exports the current view state as a handoff note. A shared pure helper formats document name, document
size, canvas viewport, zoom, visible document size/range/origin, and pan; the Navigator panel exposes it as a Copy
icon beside zoom controls, while View > Copy Navigator View Summary and command-palette aliases such as navigator
handoff, copy viewport zoom, and visible range pan route to the same payload.
Verified by focused Navigator/command-alias tests, production build, the full Vitest suite (**1383 tests green**),
npm run stats, git diff --check, and live dev-server served-module smoke confirming the helper, Navigator panel,
View menu command, and alias metadata are present on 127.0.0.1:5173.

## I428 — Copyable Workspace summary ✅
Workspace layout can now be exported as a handoff note. A shared pure helper formats panel dock visibility, panel
width, expanded and collapsed panels, rulers, pixel grid, and performance HUD state; Window > Copy Workspace Summary
and command-palette aliases such as workspace handoff, copy panel layout, and dock collapsed summary route to that
clipboard payload.
Verified by focused workspace-summary/command-alias tests, production build, the full Vitest suite (**1387 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the helper, Window menu
command, and alias metadata are present on 127.0.0.1:5173.

## I429 — Editor handoff pack ✅
Edit > Copy Editor Handoff Pack now composes the existing workspace, document status, Navigator, layer stack, active
layer, selection, and history summaries into one clipboard report. The command works without an open document by
still reporting workspace state and explicit empty document/layer/selection sections, and command-palette aliases such
as editor handoff pack, review workspace document, and copy full status summary route to it.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1390 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the helper, Edit menu
command, and alias metadata are present on 127.0.0.1:5173.

## I430 — Top-bar handoff launcher ✅
The editor handoff pack is now visible without opening a menu: a compact clipboard-list button sits beside the
command launcher in the top bar, uses tested accessible labels for document and empty-workspace states, and calls the
same clipboard payload as Edit > Copy Editor Handoff Pack.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1391 tests
green**), npm run stats, git diff --check, live dev-server served-module smoke confirming the launcher metadata and
top-bar ClipboardList button, and in-app browser visual smoke confirming the button is visible and uniquely labelled
on 127.0.0.1:5173. Browser clipboard writes were blocked by the automation tab's document-focus policy and surfaced
the existing focus-error toast.

## I431 — Handoff pack clipboard fallback ✅
Copy Editor Handoff Pack now keeps the generated report recoverable when browser clipboard access is blocked. The copy
failure path opens an Editor Handoff Pack dialog with a read-only, focus-selecting text area and tested line/character
metadata, while preserving the existing error toast.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1392 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the fallback metadata,
fallback state, dialog, and read-only handoff text area are present on 127.0.0.1:5173. In-app browser fallback-dialog
DOM verification was attempted twice but the browser-control kernel timed out before returning the dialog state.

## I432 — Handoff fallback Copy Again ✅
The Editor Handoff Pack fallback dialog now has a Copy Again action that retries the same generated payload from the
focused modal. The top-bar/menu command and retry button share one clipboard handler, so successful retries close the
fallback and failed retries keep the report available.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1392 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the shared retry
handler, fallback state close path, and Copy Again control are present on 127.0.0.1:5173.

## I433 — Handoff fallback text save ✅
The Editor Handoff Pack fallback dialog now includes Save Text, which writes the generated report to a deterministic
`.txt` file name derived from the document name or `gimpshop-editor-handoff.txt` when no document is open. Filename
normalization is unit-tested, and the export stays fully client-side via a temporary Blob URL.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1393 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the filename helper,
Blob save helper, Save Text button, and FileDown icon are present on 127.0.0.1:5173.

## I434 — Handoff pack section index ✅
Editor Handoff Pack payloads now include a compact `Sections:` line before the detailed report body. The section index
lists Workspace, Document status, Navigator view, Layer stack, Active layer, Selection, and History in the same order
the pack renders them, making long fallback previews and copied reports easier to scan.
Verified by focused editor-handoff tests, production build, the full Vitest suite (**1393 tests green**), npm run
stats, git diff --check, and live dev-server served-module smoke confirming the `Sections:` line and section-order
mapping are present on 127.0.0.1:5173.

## I435 — Handoff pack keyboard shortcut ✅
Copy Editor Handoff Pack now has a real shortcut, `Shift+Cmd+H`, shown in the Edit menu and Keyboard Shortcuts dialog.
The global keymap routes the chord to the same top-bar/menu copy handler, and shortcut search can find the action by
handoff intent.
Verified by focused keymap tests, production build, the full Vitest suite (**1393 tests green**), npm run stats, git
diff --check, and live dev-server served-module smoke confirming the shortcut constant, help row, global key handler,
and Edit menu shortcut are present on 127.0.0.1:5173.

## I436 — Command palette starter searches ✅
The command palette now opens with compact starter-search chips for Handoff, Text, Layers, View, Color, and Effects.
Each chip seeds the search box with a tested curated query and then reuses the existing ranking, best-match strip,
group filters, and keyboard navigation. This makes Cmd+K useful before users know exact command names.
Verified by focused command-palette tests, production build, the full Vitest suite (**1396 tests green**), npm run
stats, git diff --check, live dev-server served-module smoke, and in-app browser smoke confirming Cmd+K shows six
starter chips and the Handoff chip seeds the query with Copy Editor Handoff Pack in the results on 127.0.0.1:5173.

## I437 — Command palette recent quick actions ✅
The command palette now surfaces recent commands as quick-action chips when it opens with an empty query. Recent chips
reuse the existing persisted command history, preserve disabled states and reasons, and sit above the starter-search
chips so repeated workflows can run without typing.
Verified by focused command-palette tests (**62 tests green**), production build, the full Vitest suite
(**1399 tests green**), npm run stats, git diff --check, and served-module smoke confirming the recent helper and
recent-chip DOM selectors are present in the live dev-server modules. In-app browser smoke was attempted twice, but
the browser automation layer timed out on basic page/tab operations before returning usable UI evidence, so no browser
pass is counted for this slice.

## I438 — Command palette clear-recent control ✅
The command palette recent-actions row now includes a compact Clear control that removes the local persisted command
history, hides the recent row immediately, and returns focus to the search box so users can reset the quick-action
surface without leaving the palette.
Verified by focused recent-command storage tests (**9 tests green**), focused command-palette tests
(**62 tests green**), production build, the full Vitest suite (**1401 tests green**), npm run stats, git diff
--check, and served-module smoke confirming the live dev server exposes `clearRecentCommands`,
`removeItem(RECENT_COMMANDS_STORAGE_KEY)`, and `data-command-palette-clear-recent`. No browser pass is counted
because the in-app browser automation layer was still timing out on basic tab/page operations.

## I439 — Command palette counted starter searches ✅
Starter-search chips now show live result counts computed through the same command ranking logic as real palette
queries. Empty starter searches are hidden, and the count is included in each chip's accessible label so users can
prioritize useful entry points before typing.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1403 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `commandPaletteSuggestedQueryItems`, `resultCount`, `resultLabel`, and the starter-chip count badge
rendering.

## I440 — Command palette recent action hints ✅
Recent command quick-action chips now show a compact shortcut caption when the command has one, or the command group
when it does not. The hint keeps repeated actions scannable without opening the full result list.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1403 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the recent-chip caption fallback and rendered `item.caption` badge.

## I441 — Status bar selection footprint ✅
The status bar selection readout now includes the selected bounds' canvas footprint percentage beside size and feather
radius. The calculation uses only the selection bounds and document dimensions, avoiding full-mask scans during cursor
updates while still making selection scale obvious at a glance.
Verified by focused status-bar tests (**17 tests green**), production build, the full Vitest suite
(**1404 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the bounds-area calculation and the selection footprint label. I442 later moved the shared footprint formatter
into the selection HUD helper so the status bar and canvas HUD use the same calculation.

## I442 — Canvas selection HUD footprint ✅
The floating canvas selection HUD now mirrors the selection bounds footprint percentage from the status bar. The
footprint formatter lives in the selection HUD helper and is reused by the status bar so both surfaces stay consistent
while avoiding full-mask scans.
Verified by focused selection-HUD tests (**7 tests green**), focused status-bar tests (**17 tests green**),
production build, the full Vitest suite (**1406 tests green**), npm run stats, git diff --check, and served-module
smoke confirming `selectionBoundsFootprintPercent`, the status-bar import, and the canvas HUD call with document
dimensions are live on the dev server.

## I443 — Canvas selection status copy ✅
The floating canvas selection HUD now includes a Copy selection status action beside Deselect and Invert. It reuses the
existing selection-status handoff payload and shared clipboard error handling so selection bounds, feather, and weighted
coverage can be copied without opening the Select menu.
Verified by focused selection-HUD tests (**7 tests green**), production build, the full Vitest suite
(**1406 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `copySelectionStatusFromHud`, `selectionStatusCopyText`, clipboard error handling, and the Copy icon button
in the selection HUD.

## I444 — Canvas selection fit action ✅
The floating canvas selection HUD now includes a Fit selection in view action that uses the existing Navigator fit-rect
viewport helper. Selection navigation is available directly from the canvas HUD instead of requiring the Navigator
panel.
Verified by focused selection-HUD tests (**7 tests green**), focused Navigator tests (**19 tests green**), production
build, the full Vitest suite (**1406 tests green**), npm run stats, git diff --check, and served-module smoke
confirming the live dev server exposes the `navigatorFitRectViewport` import, `fitSelectionFromHud`, and the HUD
Scan button.

## I445 — Generated palette CSS token export ✅
The Color panel's Harmony and Tints & Shades generated palettes now include a CSS-token copy action alongside raw HEX
copy and Save. The action reuses the saved-palette token formatter so generated palette handoffs match saved palette
exports.
Verified by focused saved-color tests (**18 tests green**), production build, the full Vitest suite
(**1407 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `generatedPaletteCssTokensMeta`, `copyGeneratedPaletteCssTokens`, and the Harmony/Tints Code buttons.

## I446 — Recent colors CSS token export ✅
The Color panel's Recent colors row now includes a CSS-token copy action beside raw HEX copy, Save, and Clear. This
keeps recent, generated, and saved palette handoffs consistent.
Verified by focused recent-color tests (**7 tests green**), production build, the full Vitest suite
(**1407 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the recent-colors `css` action metadata, `copyRecentPaletteCssTokens`, and the Recent row Code button.

## I447 — Active color CSS token copy ✅
The Color panel active HEX row now includes a Code action that copies the current foreground or background color as a
single CSS custom property. It uses target-aware metadata and normalized HEX output for quick design-token handoff.
Verified by focused toolbar-color tests (**17 tests green**), production build, the full Vitest suite
(**1408 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `colorCssTokenCopyLabel`, `colorCssTokenText`, `copyActiveCssToken`, and the active-row Code button.

## I448 — Active color CSS paste affordance ✅
The Color panel active HEX paste button now says it accepts HEX/CSS color snippets, matching the existing clipboard
parser that can read colors from CSS custom-property text.
Verified by focused toolbar-color tests (**17 tests green**), focused clipboard-text tests (**15 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the HEX/CSS paste label and active Color panel paste/copy wiring.

## I449 — Saved palette CSS paste affordance ✅
The Saved palette empty state, paste action label, tooltip, and paste-error fallback now say HEX/CSS palette, matching
the existing clipboard parser that can import colors from CSS custom-property snippets.
Verified by focused saved-color tests (**18 tests green**), focused clipboard-text tests (**15 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the HEX/CSS saved-palette label, tooltip, and paste fallback.

## I450 — Saved palette paste command ✅
Edit > Paste Saved Palette now imports copied HEX lists or CSS color-token snippets into Saved colors, using the same
clipboard parser as the Color panel. The command palette can surface it through searches such as paste saved palette
and paste palette css, completing the menu/search path beside the existing saved-palette copy, CSS-token, and sort
commands.
Verified by focused command-alias tests (**45 tests green**), focused clipboard-text tests (**15 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes `Paste Saved Palette`, `pasteSavedPalette`, `readPaletteFromClipboard`,
and the new palette paste aliases.

## I451 — Foreground/background CSS token commands ✅
Edit > Copy Foreground CSS Token and Edit > Copy Background CSS Token now export the individual color CSS custom
properties from the same formatter used by the Color panel active-row code button. Command-palette aliases surface
the commands through searches such as copy fg css token and background variable.
Verified by focused command-alias tests (**45 tests green**), focused toolbar-color tests (**17 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the foreground/background token menu items, formatter wiring, and aliases.

## I452 — Recent color menu commands ✅
Edit now mirrors the Recent row actions with Copy Recent Colors, Copy Recent Colors CSS Tokens, Save Recent Colors
to Palette, and Clear Recent Colors. The command palette can surface each workflow through searches such as copy
recent hex, recent css tokens, save recent palette, and clear recent swatches.
Verified by focused command-alias tests (**46 tests green**), focused recent-color tests (**7 tests green**),
focused editor-store tests (**114 tests green**), production build, the full Vitest suite (**1409 tests green**),
npm run stats, git diff --check, and served-module smoke confirming the live dev server exposes the Recent color
menu commands, callbacks, and aliases.

## I453 — Recent color count badge ✅
The Color panel Recent header now shows a compact session-count badge with a tooltip, making it clear how many
recent colors are available for copy, CSS-token export, saving, or clearing.
Verified by focused recent-color tests (**8 tests green**), production build, the full Vitest suite
(**1410 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `recentColorsCountMeta` and the Recent header `countMeta` badge wiring.

## I454 — Recent color capacity badge ✅
Recent color capacity now lives in the recent-color helper module and is shared by the editor store. The Color panel
Recent badge shows count/max, with tooltip copy for empty, remaining-slot, and full states so the 12-color session
history limit is visible.
Verified by focused recent-color tests (**8 tests green**), focused editor-store tests (**114 tests green**),
production build, the full Vitest suite (**1410 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes shared `MAX_RECENT_COLORS` usage in recent-color helpers and editor state.

## I455 — Navigator visible coverage readout ✅
Navigator summaries now include the percentage of the document currently visible in the viewport. The panel shows a
Coverage row beside document and visible-span readouts, and Copy Navigator View Summary includes the same coverage
line for handoff notes.
Verified by focused Navigator tests (**20 tests green**), production build, the full Vitest suite
(**1411 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Navigator coverage labels, copy-payload coverage, and the panel Coverage row.

## I456 — Status-bar zoom coverage tooltip ✅
The status-bar zoom readout now reuses Navigator visible-coverage math in its aria label and tooltip, giving users
viewport coverage context even when the Navigator panel is collapsed.
Verified by focused status-bar tests (**18 tests green**), focused Navigator tests (**20 tests green**), production
build, the full Vitest suite (**1412 tests green**), npm run stats, git diff --check, and served-module smoke
confirming the live dev server exposes the zoom coverage metadata and StatusBar `navigatorViewSummary` wiring.

## I457 — Navigator coverage command search ✅
Command-palette aliases for Copy Navigator View Summary now include coverage/percent/area terms, so searches such as
viewport coverage surface the copied Navigator handoff summary that includes the new visible-coverage line.
Verified by focused command-alias tests (**46 tests green**), production build, the full Vitest suite
(**1412 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the Navigator coverage alias terms.

## I458 — Editable text plain-content handoff ✅
Editable text handoff now includes a plain Text format that copies the literal layer content without HTML/CSS/SVG
wrapping. Properties exposes the format in the handoff preview and header button, while Layer menu, command palette,
and Layers-panel context menu expose Copy Text Content alongside the existing CSS/HTML/SVG exports.
Verified by focused text-handoff tests (**9 tests green**), focused command-alias tests (**46 tests green**),
production build, the full Vitest suite (**1413 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the text formatter, Properties button/format, Layer menu command,
Layers context-menu action, and command aliases.

## I459 — Text handoff preview detail label ✅
The Properties text handoff preview now labels plain Text exports as literal content and keeps the generated class
selector label for CSS/HTML/SVG formats, so the preview header matches the selected export format.
Verified by focused text-handoff tests (**10 tests green**), production build, the full Vitest suite
(**1414 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `textLayerHandoffDetail` and Properties handoff-detail wiring.

## I460 — README handoff and Navigator copy sync ✅
The README portfolio summary now reflects the current Text/HTML/CSS/SVG handoff preview, Copy Text Content flow,
Navigator visible coverage, and current 1414-test suite count.
Verified by README/plan grep, production build, the full Vitest suite (**1414 tests green**), npm run stats, and
git diff --check.

## I461 — Layers stack composition readout ✅
The Layers panel now shows a compact stack readout below search with visible, hidden, group, and text-layer counts.
Its tooltip summarizes the same stack composition used by Copy Layer Stack Summary, including locked, collapsed-group,
and adjustment-layer counts, so dense documents are scannable before copying a handoff block.
Verified by focused layer-stack tests (**6 tests green**), production build, the full Vitest suite
(**1416 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `layerStackStatusMeta` and Layers panel status-strip wiring.

## I462 — History memory usage meter ✅
The History panel Memory stat now shows retained snapshot usage as both bytes and a percent-of-limit meter, with
tooltip text that names the configured cap. This makes undo-budget pressure visible during large raster or GPU
snapshot-heavy editing sessions without opening the copied history summary.
Verified by focused history-summary tests (**12 tests green**), production build, the full Vitest suite
(**1419 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `historyMemoryUsageMeta` and History panel memory-meter wiring.

## I463 — History summary memory percent ✅
Copy History Summary now includes the same percent-of-limit readout as the History panel memory meter, so pasted
timeline handoffs preserve both retained bytes and undo-budget pressure.
Verified by focused history-summary tests (**12 tests green**), production build, the full Vitest suite
(**1419 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the retained-memory percent line in `historySummaryPayload`.

## I464 — Scopes sample resolution readout ✅
The Scopes panel now shows a compact sample/output readout after drawing a waveform, RGB parade, or vectorscope.
The readout names the composite sample size and rendered scope resolution, with tooltip copy tied to the active scope
mode, so analysis panels are easier to explain in reviews and bug reports.
Verified by focused Scopes tests (**9 tests green**), production build, the full Vitest suite (**1421 tests green**),
npm run stats, git diff --check, and served-module smoke confirming the live dev server exposes `scopeSampleMeta`
and Scopes panel sample/readout wiring.

## I465 — Performance benchmark detail line ✅
The Performance HUD benchmark result now includes a second detail line with measured frame count and total benchmark
duration, making sustained-throughput results easier to compare in reviews without guessing from avg ms/frame alone.
Verified by focused perf-stat tests (**8 tests green**), production build, the full Vitest suite
(**1422 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `formatBenchmarkDetail` and Performance HUD detail rendering.

## I466 — Workspace summary focused-panel field ✅
Copy Workspace Summary now reports the focused dock panel when exactly one panel is expanded and the dock is visible.
This makes Window > Focus Panel workflows explicit in handoff notes instead of forcing reviewers to infer focus state
from expanded/collapsed panel lists.
Verified by focused workspace-summary tests (**4 tests green**), production build, the full Vitest suite
(**1423 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the `Focused panel` workspace summary field.

## I467 — Scopes sample summary copy ✅
The Scopes panel sample/output readout now includes a copy action that exports the active scope mode, composite sample
size, and rendered scope resolution through the shared clipboard/toast path.
Verified by focused Scopes tests (**9 tests green**), production build, the full Vitest suite (**1423 tests green**),
npm run stats, git diff --check, and served-module smoke confirming the live dev server exposes scope summary text
and Scopes panel copy wiring.

## I468 — Performance benchmark summary copy ✅
The Performance HUD now exposes a copy action after a benchmark runs. The copied block includes the benchmark header,
document/layer/fps line, measured frame count, and total benchmark duration through the shared clipboard/toast path.
Verified by focused perf-stat tests (**9 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `formatBenchmarkSummaryText` and Performance HUD benchmark-copy wiring.

## I469 — Focused-panel workspace alias ✅
Command-palette aliases for Copy Workspace Summary now include focused/single-panel terms, so searches like focused
panel handoff surface the copied workspace summary that reports the new focused-panel field.
Verified by focused command-alias tests (**46 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes focused/single-panel alias terms for Copy Workspace Summary.

## I470 — Scopes dock badge count ✅
The Scopes dock header badge now uses a count-style `3` label with tooltip copy for waveform, RGB parade, and
vectorscope availability, instead of the less explicit `RGB` label. No-document copy now explains the document
requirement directly.
Verified by focused panel-dock tests (**15 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the count-style Scopes badge metadata.

## I471 — Navigator dock coverage badge ✅
The Navigator dock header badge now shows the current visible-coverage percentage when a document is open, using the
same Navigator summary math as the panel, status-bar zoom tooltip, and copied Navigator summary. It falls back to Map
when coverage cannot be computed.
Verified by focused panel-dock and Navigator tests (**32 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Navigator coverage badge metadata and PanelDock `navigatorViewSummary` wiring.

## I472 — History dock memory tooltip ✅
The History dock header badge now keeps its compact undo/redo count label but adds retained-history memory percentage
to its accessible label and tooltip, using the same memory meta as the History panel meter and copied summary.
Verified by focused panel-dock and history-summary tests (**24 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes History badge memory metadata and PanelDock `historyMemoryUsageMeta` wiring.

## I473 — Properties dock style-count badge ✅
The Properties dock header badge now combines live AdjustmentNode effects and layer styles for the active layer,
keeping a compact total `fx` label while the tooltip names both counts when styles are present.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Properties badge style-count metadata and PanelDock style-count wiring.

## I474 — Color dock saved/recent badge ✅
The Color dock header badge now shows saved/recent palette counts in its compact label, matching the tooltip and
accessible label that already name both saved and recent colors.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the Color badge saved/recent count label.

## I475 — Complete panel-restore tooltip ✅
The hidden-panel restore button now names every docked panel it brings back, including Scopes and Navigator, instead
of the older four-panel tooltip copy.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the corrected six-panel restore tooltip.

## I476 — Layers dock visible/hidden tooltip ✅
The Layers dock header badge now keeps the total layer count visible while its accessible label and tooltip report
the visible/hidden split, so users can spot hidden layer state without expanding the panel.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Layers badge visible/hidden metadata and PanelDock layer-count wiring.

## I477 — Scopes and Navigator focus aliases ✅
Command-palette aliases now route panel-search phrases like vectorscope panel and minimap panel to the Scopes and
Navigator focus commands, matching the newer dock panels and their visual vocabulary.
Verified by focused command-alias tests (**46 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the vectorscope and minimap alias terms.

## I478 — README test-count badge refresh ✅
The public README test badge and Testing & quality section now report the current 1424-test Vitest suite, matching
the feature-count table and latest full-suite verification.
Verified by production build, the full Vitest suite (**1424 tests green**), npm run stats, git diff --check, and
README content smoke confirming the 1424 badge and Testing & quality count with no stale 1313 count left.

## I479 — Command palette Panels starter chip ✅
The command palette starter chips now include Panels, giving users a one-click search seed for dock focus and workspace
commands alongside Handoff, Text, Layers, View, Color, and Effects.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the Panels starter-chip metadata.

## I480 — Bounded dock badge labels ✅
Panel header badges now use a fixed compact max width with truncation, so wider live labels such as saved/recent
counts or coverage percentages cannot crowd panel titles while full detail remains in tooltip and aria copy.
Verified by focused panel primitive tests (**4 tests green**), production build, the full Vitest suite
(**1425 tests green**), npm run stats, git diff --check, README count smoke for the 1425 badge/table/testing
section, and served-module smoke confirming the live dev server exposes the bounded badge class.

## I481 — Workspace reset six-panel summary ✅
Workspace reset copy now compares all six dock panels against the persisted defaults, including collapsing default-
collapsed Scopes and Navigator when they are open instead of only expanding the original four panels.
Verified by focused workspace-reset tests (**5 tests green**), production build, the full Vitest suite
(**1426 tests green**), npm run stats, git diff --check, README count smoke for 1426, and served-module smoke
confirming the live dev server exposes the six-panel reset summary logic.

## I482 — Reset Workspace dock-default aliases ✅
Command-palette aliases now surface Reset Workspace for dock-default cleanup phrases such as restore panel defaults
and collapse scopes navigator, matching the six-panel reset summary behavior.
Verified by focused command-alias tests (**47 tests green**), production build, the full Vitest suite
(**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and served-module smoke
confirming the live dev server exposes Reset Workspace dock-default alias terms.

## I483 — Workspace summary reset-drift field ✅
Copy Workspace Summary now reports reset drift from the persisted defaults, using the same six-panel reset summary
logic so handoff notes show whether reset would show the dock, restore width, expand panels, collapse Scopes/Navigator,
show rulers, or hide the pixel grid.
Verified by focused workspace summary/reset/editor-handoff tests (**14 tests green**), production build, the full Vitest suite
(**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and served-module smoke
confirming the live dev server exposes the reset-drift summary field.

## I484 — Reset Workspace hides Performance HUD ✅
Reset Workspace now treats the opt-in Performance HUD as workspace chrome: the reset summary says when it will be
hidden, the store reset turns it off, and workspace handoff reset-drift lines include that HUD cleanup.
Verified by focused workspace reset/summary/editor-handoff/store tests (**128 tests green**), production build, the
full Vitest suite (**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and
served-module smoke confirming the live dev server exposes Performance HUD reset summary and store wiring.

## I485 — Performance HUD reset alias ✅
Command-palette aliases now surface Reset Workspace for Performance HUD cleanup phrases such as reset performance hud,
matching the reset action that hides the opt-in overlay.
Verified by focused command-alias tests (**47 tests green**), production build, the full Vitest suite
(**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and served-module smoke
confirming the live dev server exposes Performance HUD reset alias terms.

## I486 — Performance HUD benchmark aliases ✅
Command-palette aliases now surface Show/Hide Performance HUD for benchmark-oriented phrases such as run benchmark
and fps overlay, making the built-in throughput test easier to discover.
Verified by focused command-alias tests (**48 tests green**), production build, the full Vitest suite
(**1428 tests green**), npm run stats, git diff --check, README count smoke for 1428, and served-module smoke
confirming the live dev server exposes Performance HUD benchmark alias terms.

## I487 — Benchmark starter search chip ✅
The command palette starter chips now include Benchmark, giving users a one-click seed for the Performance HUD and
built-in throughput test alongside Handoff, Text, Layers, Panels, View, Color, and Effects.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1428 tests green**), npm run stats, git diff --check, README count smoke for 1428, and served-module smoke
confirming the live dev server exposes the Benchmark starter-chip metadata.

## I488 — Reset-drift workspace summary alias ✅
Command-palette aliases now surface Copy Workspace Summary for reset-drift handoff phrases, matching the new copied
workspace summary field that explains how far the current layout differs from reset defaults.
Verified by focused command-alias tests (**48 tests green**), production build, the full Vitest suite
(**1428 tests green**), npm run stats, git diff --check, README count smoke for 1428, and served-module smoke
confirming the live dev server exposes reset-drift workspace summary alias terms.

## I489 — README Benchmark command-palette path ✅
The README Performance section and feature list now mention that the built-in throughput benchmark is reachable from
the command palette Benchmark starter chip, not only through View > Show Performance HUD.
Verified by production build, the full Vitest suite (**1428 tests green**), npm run stats, git diff --check, README
count smoke for 1428, and README content smoke confirming the Benchmark command-palette wording.

---
# Resume-grade hardening (R6)

## R6 — Ship it: PWA, deploy, presentation, and a fresh audit  ✅
Turned the editor from a local-only dev app into a presentable, shippable product, and re-audited the
post-I116 surface.
- **Installable PWA + offline.** `public/manifest.webmanifest` (standalone, theme/background colors,
  categories) + app icons (SVG, 192/512 PNG, 512 maskable, rasterized from the source mark). `public/sw.js`
  is a stale-while-revalidate service worker registered from `main.tsx` in production only (resolved against
  `BASE_URL`). Verified end-to-end on the production preview: manifest + all four icons resolve, the SW
  activates and controls the page, and a reload caches the full app shell (HTML + every JS/CSS chunk) for
  offline use.
- **Deploy (historical R6 state).** `base: './'` originally let one build run from a Pages subpath, a root domain, or
  local preview; the R6 workflow published `dist/` to GitHub Pages. PT71 later replaced that public path with the
  fail-closed hosted Cloudflare workflow described below.
- **Build chunking.** Rollup `manualChunks` peels Radix + the icon set into long-lived cache chunks; the main
  app chunk drops 940 kB → 605 kB and the bundle-size warning is gone (no circular-chunk warning either).
- **Feature-stat generator.** `scripts/stats.ts` (`npm run stats`) computes ops/blend-modes/presets/styles
  counts from the runtime registries so docs can't drift; it immediately caught a stale "50 ops" (actually 52
  — Tone has Invert + Linear Invert). README/USER_GUIDE/ARCHITECTURE corrected.
- **Coverage gate.** `vitest` coverage thresholds (78% stmts / 85% branch / 80% fn, below current 82/90/87);
  CI now runs `test:coverage` + `stats` + build.
- **README rebuilt** for reviewers: live-demo + PWA story, accurate generated counts, "why this is hard",
  Mermaid architecture/pipeline diagrams, badges.
- **Adversarial a11y/correctness audit** (8-agent workflow, 6 dimensions, adversarial verification) of the
  whole I31–I298 surface + core engine: **2 confirmed findings, 0 false positives** — both in the command
  palette (Home/End swallowed the text caret; `aria-expanded`/`aria-controls` were static). Both fixed and
  runtime-verified. Clean bill of health on engine/FBO lifecycle, serialization round-trip, store/history,
  and tool math.

---
# Pro tooling phase (PT) — resume-grade signature features

Three genuinely new capabilities beyond the I-phase polish: broadcast scopes, a GPU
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
Turned the "real-time" claim into a measurable, in-app fact.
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
The signature interactive feature: a Photoshop-style Liquify tool with four modes —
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
The famous **seam-carving** algorithm (Avidan & Shamir, SIGGRAPH 2007) — GIMP's *Liquid Rescale*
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
The headline: **PatchMatch** (Barnes et al., SIGGRAPH 2009) — GIMP's *Resynthesizer* / *Heal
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
The trendy glitch-art technique (Kim Asendorf): each row/column is scanned for contiguous spans whose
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
A famous segmentation algorithm (Achanta et al., IEEE PAMI 2012) — a localised k-means in 5-D
colour+xy space: grid-seeded cluster centres claim pixels in a 2S×2S window by `D = √(dc² + (ds·m/S)²)`
(colour vs spatial compactness), iterate to perceptually uniform regions, recolour each pixel with its
region's average → a clean abstract / stained-glass mosaic. `src/lib/slic.ts` + 5 unit tests (uniform
no-op, gradient → far fewer flat colours, two-colour regions stay on their side, alpha/byte validity,
determinism). Image ▸ Superpixel Mosaic via the shared `runWholeLayerPixelOp`, undoable. Verified
in-browser — the gradient facets into superpixel regions; clean console. Build clean; **1029 tests green**.

## PT19 — Low Poly (Delaunay triangulation)  ✅
The trendy low-poly art look, built on a from-scratch **Bowyer–Watson Delaunay triangulation**. Points
are scattered over the image (a seeded-jittered grid + border anchors + extra points placed at the
strongest local gradients), Delaunay-triangulated, and each triangle is flat-filled with the colour at
its centroid → faceted geometric art. `src/lib/lowPoly.ts` (`delaunay()` + super-triangle setup +
in-circumcircle predicate + barycentric triangle raster) + 7 unit tests (square→2 triangles, random
cloud → ~2N valid-index triangles, <3 points → none, uniform no-op, full coverage, alpha/byte validity,
determinism). Image ▸ Low Poly via the shared `runWholeLayerPixelOp`, undoable. Verified in-browser —
the gradient + text render as clean faceted triangles; clean console. Build clean; **1036 tests green**.

## PT20 — Ink Sketch (XDoG — eXtended Difference-of-Gaussians)  ✅
A thirteenth from-scratch algorithm and a genuinely better stylizer than the existing single-Sobel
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
A fourteenth from-scratch algorithm — the famous denoiser, Buades, Coll & Morel, "A non-local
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
completeness**. Result: **0 candidate findings → clean bill of health.** Independently re-verified the
high-risk spots by hand: NLM's integral-image sums stay exact in Float64 (max ≈3.1e11 ≪ 2⁵³, no overflow,
box-query indices in range); the anisotropic conductance LUT is bounds-clamped (`(Δ²)|0` ≤ 65025 = maxD2);
Retinex's `simplestColorBalance` guards `max>min`/`hiVal>loVal` and passes flat channels through; all four
preserve alpha and guard their log/exp/divide domains. A second, deliberately aggressive corroboration pass
(forcing each agent to surface its single best concern) was run over PT20–PT25 to stress-test the clean
result.

## PT25 — Stipple (Weighted Voronoi / Lloyd's CVT)  ✅
A seventeenth from-scratch algorithm and a striking NPR showpiece — Secord, "Weighted Voronoi Stippling"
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
projection) + integration → 9 concerns, **0 confirmed / 9 rejected** — clean bill of health. The verifiers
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
  that still pushed an undo step. Fixed: relax equalize's guard to the genuinely-empty case (`n === 0`); the
  `denom<=0` identity branch already covers single-value channels independently of dimensions. Regression
  test (a 1×64 strip now equalizes to the full range) added. **1119 tests green.**

## PT41 — Text type-style presets  ✅
Editable text layers now have six built-in Type Styles in the Properties panel: Hero, Poster, Editorial,
Caption, Annotation, and Mono Label. Each preset updates typography only (font family, size, line height,
alignment, weight/style, and color) while preserving the user's copy and placement, so sample/portfolio text
can be restyled quickly without destructive edits. Store action is undoable as one command. Verified by focused
store/preset tests, full suite (**1124 tests green**), production build, and in-browser smoke on the layered
sample (Poster changed Display/96px/#f8fafc, console clean).

## PT42 — Custom Type Styles  ✅
Type Styles now match the rest of the preset system: save the active text layer's current typography as a
local custom preset, apply it to other text layers, and delete it from the Type Styles chip row. Persistence is
validated defensively so malformed localStorage data is skipped. Verified by parser/store lifecycle tests,
full suite (**1129 tests green**), production build, and in-browser smoke: saved "Portfolio Type" from the
sample text layer, custom chip appeared with delete affordance, dialog closed, console clean.

## PT43 — Text-tool Type Style insertion presets  ✅
The Text tool options bar now exposes the same built-in/custom Type Styles before placement. Choosing a preset
updates the insertion defaults (font family, size, line height, weight/style, alignment) and foreground color,
so the next click creates a text layer already styled instead of requiring after-the-fact Properties edits.
Verified by focused preset/store tests, full suite (**1131 tests green**), production build, and in-browser smoke:
selected Poster in the Text tool, confirmed the selector label switched to Poster and the options became
Display/96px/0.95/center + foreground #f8fafc, clicked the canvas, and the new Text 8 layer inherited those
settings with console clean.

## PT44 — Text tracking / letter spacing  ✅
Editable text layers now carry tracking as first-class text metadata. The renderer measures tracked line width for
left/center/right alignment, the Text tool options bar and Layer ▸ Add Text Layer dialog expose Track before
placement, Properties edits Track after creation, Type Styles preserve it, and .gimpshop import/export round-trips
it with a safe zero default for older projects. Verified by focused text/store/preset/project tests, full suite
(**1132 tests green**), production build, and in-browser smoke: set Text tool tracking to 4.5, clicked the canvas,
confirmed the new text layer and Properties panel both showed Track 4.5, console clean.

## PT45 — Rasterize editable text layers  ✅
Editable type now has a familiar commit-to-pixels escape hatch. Layer ▸ Rasterize Text Layer and the Layers panel
context menu's Rasterize text item remove the selected text layer's editable metadata while preserving its existing
raster pixels, layer styles, masks, opacity, blend mode, label, and stack position; undo/redo restores or removes the
type metadata as one history command. The command is enabled only for unlocked text layers, is also available through
the command palette, and explains unavailable states. Verified by focused store tests, full suite (**1134 tests
green**), production build, and in-browser smoke: the layered sample headline changed from Text layer to Raster layer,
History showed Rasterize text layer, Cmd+Z restored the text editor and Track -0.5, the empty-state command palette
said Select an editable text layer first, the Layers context menu path rasterized the headline, console clean.

## PT46 — Text to Selection  ✅
Editable type can now become a live selection without rasterizing the layer. A new text-selection helper converts the
rendered text layer's alpha channel into a float selection mask, preserving antialiased glyph edges as partial
coverage. Layer ▸ Text to Selection, the command palette, and the Layers panel context menu all create an undoable
selection from the selected text layer while leaving the type editable. Verified by focused alpha/store tests, full
suite (**1138 tests green**), production build, and in-browser smoke: running Text to Selection on the layered sample
headline produced a 436 x 111 px selection, Cmd+Z cleared it, the Layers context-menu path recreated it, console clean.

## PT47 — Text selection boolean commands  ✅
Text-derived selections now participate in the same boolean workflow as marquee/lasso/wand tools. Layer menu and
command-palette commands expose Add Text to Selection, Subtract Text from Selection, and Intersect Text with Selection;
subtract/intersect explain that an active selection is required, while all variants reuse the same rendered-alpha text
mask and remain undoable as named history commands. Verified by focused store combine-mode tests, full suite (**1139
tests green**), production build, and in-browser smoke: with the sample headline selected, Text to Selection created a
selection, Subtract Text from Selection was enabled and cleared that same mask, and console stayed clean.

## PT48 — Center editable text from rendered bounds  ✅
Editable text layers can now be centered from their actual rendered glyph bounds without rasterizing. The shared
text-selection helper reports alpha bounds, then Center Text in Canvas / Center Text Horizontally / Center Text
Vertically offset the text anchor so the visible type lands on the document center while keeping the layer editable.
The command is undoable, re-renders the text texture, respects locked text layers, and is available from the Layer menu
and Layers panel context menu. Verified by helper/store tests, full suite (**1143 tests green**), production build, and
in-browser smoke on the sample headline: Center Text in Canvas moved Properties X/Y from 226/220 to 581/441, Cmd+Z
restored 226/220, the context-menu item was visible, console clean.

## PT49 — Fit editable text to canvas/selection width  ✅
Editable text layers now have width-fitting commands that scale the rendered glyph bounds without rasterizing. The
shared text-selection helper measures the current alpha bounds, computes a clamped font-size scale, and repositions the
text anchor so Layer ▸ Fit Text to Canvas Width fills the document width while Layer ▸ Fit Text to Selection Width fits
inside the active selection's width. The commands are undoable, locked-layer safe, exposed through the command palette,
and the canvas-width path is also available from the Layers panel context menu. Verified by helper/store tests, full
suite (**1148 tests green**), production build, and in-browser smoke on the layered sample: command palette showed Fit
Text to Canvas Width, Fit Text to Selection Width explained Make a selection first without a selection, History recorded
Fit text to canvas width, Undo moved history back to 0/1 with Redo available, console clean.

## PT50 — Fit editable text into canvas/selection bounds  ✅
Editable text can now be box-fit, not only width-fit. Layer ▸ Fit Text to Canvas and Layer ▸ Fit Text to Selection
scale by the tighter of target width or height, then recenter the rendered glyph bounds in that target rectangle while
preserving editable type metadata. The canvas box-fit path is also available from the Layers panel context menu, and
the command palette now exposes both box-fit and width-fit variants with disabled-state guidance for selection-only
commands. Verified by helper/store tests, full suite (**1152 tests green**), production build, and in-browser
command-palette smoke on the layered sample: 197 commands, Fit Text to Canvas executed, console clean.

## PT51 — Copy editable text CSS  ✅
Editable type now has a design-handoff escape hatch that keeps metadata useful outside the editor. The Properties text
header includes a Copy CSS action that formats the selected text layer as an absolute-positioned CSS rule using a
selector slugged from the layer name, with color, font family, size, line-height, tracking, weight/style, alignment,
and pre-wrapped line breaks, then writes it through the shared text clipboard helper with toast feedback. Verified by
focused formatter/clipboard tests, production build, and in-browser smoke on the layered sample: the Copy text layer CSS
control appears on the editable headline and the console stays clean.

## PT52 — Properties text quick actions  ✅
The most useful editable-type commands are now visible at the point of editing instead of living only in menus.
Selecting a text layer shows compact icon actions in the Properties text section for Center in Canvas, Fit to Canvas,
Fit to Canvas Width, Text to Selection, and Rasterize Text Layer. Locked text disables destructive/repositioning actions
with honest tooltips, while Text to Selection remains available because it does not mutate the layer. Verified by
production build; the commands reuse the already-tested store paths from PT45-PT50.

## PT53 — Copy editable text HTML  ✅
The text design-handoff path now exports markup as well as CSS. The Properties text header includes Copy HTML beside
Copy CSS, generating a safe escaped div with the same layer-name-derived class used by the CSS snippet, so the two
clipboard actions paste together cleanly into web prototypes. Verified by focused text handoff tests, production build,
and docs updated to describe the matching HTML/CSS workflow.

## PT54 — Copy combined text handoff snippet  ✅
Text-layer handoff now has a one-click bundle for prototypes. The Properties text header includes Copy HTML and CSS,
which emits a paste-ready snippet containing a style block plus escaped markup that share the same layer-name-derived
class. Users can still copy HTML or CSS separately, but the combined action removes the stitching step for quick web
handoff. Verified by focused text handoff tests and production build.

## PT55 — Copy editable text SVG  ✅
Editable text now has a vector handoff path. The Properties text header includes Copy SVG, generating an escaped SVG
document with the layer-sized viewport, typography attributes, text anchor, tracking, and multiline tspans that share
the layer-name-derived class. This complements the HTML/CSS handoff for design tools and vector-friendly prototypes.
Verified by focused SVG formatter tests and production build.

## PT56 — Palette and menu text handoff commands  ✅
Text handoff is now discoverable outside the Properties panel. The Layer menu and command palette include Copy Text
CSS, Copy Text HTML, Copy Text HTML and CSS, and Copy Text SVG, all sharing the same tested clipboard payload helper
and toast messaging as the Properties header. Hidden command aliases surface the actions for web, markup, snippet,
vector, and handoff searches. Verified by focused text formatter/alias/clipboard tests, production build, and docs.

## PT57 — Layers-panel text handoff context menu  ✅
Text-layer handoff is now reachable directly from the layer stack. Right-clicking a text layer in the Layers panel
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

## IMP1 — Autonomous breadth-improvement round  ✅

- **Audit sweep (2026-07-16):** a 10-dimension parallel audit (deferred backlog, lib correctness, engine fidelity,
  state/history, a11y, perf, test gaps, docs drift, hosted code, UX polish, dead code) was launched; the
  deferred-backlog dimension completed and confirmed only three genuinely-open items: Properties reorder
  drop-indicator, large-σ Gaussian blur (FIR capped at σ40), and structural blend modes (Erase). Remaining
  dimensions re-run in the next window.
- **Properties drag-reorder drop indicator** ✅ — effect rows and layer-style rows now show the LayersPanel-style
  2px accent insertion line (above/below by pointer half) while dragging, and drops honor that placement:
  `reorderEffect`/`reorderLayerStyle` accept an optional `EffectDropPosition` and skip history when the placed
  drop would not change the order. Placement covered by new editorStore unit tests (both directions + no-op).
- **PLAN.md deferred markers refreshed** ✅ — M2/M3 "Deferred:" parentheticals and the UXP3 deferred backlog now
  annotate the nine since-implemented items with where they landed, and record two explicit won't-fixes
  (exact GEGL noise RNG, Retinex transparent-RGB surround).
- **Erase structural blend mode** ✅ — added GIMP's family-independent Erase mode (`result.a = base_a *
  (1 - layer_a*opacity)`, color passes through from the backdrop). One `BLEND_F.ERASE` shader branch in
  `blend.ts` (intercepts before any blend-space/legacy mixing), a single registry entry in the Normal group
  (no legacy twin), UI dropdown + `.gimpshop` serialization pick it up from the table automatically, opacity/
  mask/clip scale the erase strength via the shared `opacity` uniform, and OpenRaster round-trips it as the
  exact Porter-Duff `svg:dst-out` operator (PSD has no equivalent → existing exported-as-Normal warning).
- **Large-σ pyramid Gaussian blur** ✅ — removed the σ40 FIR cap: `applyGaussianBlur` now plans an image
  pyramid (`src/engine/ops/gaussianPyramid.ts`) that downsamples per-axis by powers of two until the residual
  σ ≤ 40, runs the existing separable FIR at that reduced res, then bilinear-upsamples back — all on the GPU in
  the ping-pong FBO framework, staying premultiplied across every level (premult on first downsample,
  un-premult on final upsample) so alpha edges keep no dark fringe. σ ≤ 40 takes the unchanged direct path
  (bit-stable); gaussian-blur Size X/Y UI max raised 40 → 300. Pure level/dimension math is unit-tested
  (`gaussianPyramid.test.ts`, incl. anisotropic + extent caps); GLSL downsample/upsample passes verified
  in-browser (σ150 isotropic, σ250/0 anisotropic — no blockiness, no alpha fringes, clean console).
- The audit-dimension re-run became the IMP2 discovery sweep below; both known-open items landed here, so
  this round is complete.

## IMP2 — Massively parallel breadth round (2026-07-16)  ✅

Orchestration: a 12-dimension parallel discovery workflow (engine fidelity, filters/tools parity, perf, UX,
a11y, code health, test gaps, docs drift, robustness, interchange, state/history — 60 raw candidates) fed a
synthesis judge that deduped, vetted against source, and partitioned 18 winners into 12 file-disjoint buckets;
18 implementation agents then ran in parallel worktree lanes (serial within a lane), one commit per item.
All 12 branches merged into main with zero conflicts; typecheck + full suite gated every merge.

- **Selective Color adjustment** ✅ — Photoshop-style per-hue-range CMYK balance (`selective-color`, Color):
  four length-9 delta arrays (Reds…Blacks) + Relative/Absolute method; HSL range-membership partition of unity
  in the fragment shader (saturation-weighted hue sextants + desaturation-weighted tonal split); alpha
  untouched. `SELECTIVE_COLOR_RANGES` labels make ArraySliderControl render named ranges. Verified in-browser
  (Reds→Cyan shifts only reds; transparency preserved).
- **Lens Distortion filter** ✅ — GIMP `gegl:lens-distortion` subset (`lens-distortion`, Distort): aspect-corrected
  radial polynomial r′ = r(1 + main·r² + edge·r⁴), zoom as guarded pre-sample scale, transparent abyss matching
  twirl/pinch. Verified in-browser (barrel bulge at main=0.8, clean console).
- **Layer-thumbnail preview throttle** ✅ — effect-param/opacity drags now stamp transient negative render
  revisions (`withTransientRevision`) while a draft is active; the CanvasView thumbnail effect keys off
  `document.id + revision` and skips transient revisions, eliminating per-frame sync GPU readbacks during the
  app's most common interaction. Commit restores a positive monotonic revision (4 new store tests).
- **Dirty-rect brush pipeline** ✅ — stroke coverage encode/upload/composite now scoped to `stroke.bounds`:
  bounded `coverageToTextureBytesRegion`, persistent per-stroke coverage texture updated via `texSubImage2D`,
  scissored restore/composite. Full-canvas path kept as degenerate-bounds fallback (8 new brush tests).
- **Healing Brush tool** ✅ — new `heal` ToolId (J): clone's source-capture/aligned/sample-merged plumbing +
  per-dab hole-mask Poisson blend via `solveLaplaceFill`, so texture comes from the source while tone blends
  into the destination seam. Toolbar Bandage icon, options, keymap/hints/status, Essentials More-tools
  (7 new heal tests).
- **Paste/drop error surfacing** ✅ — canvas paste failures now toast instead of dying as unhandled rejections;
  unsupported file drops explain the supported types.
- **Draft-input undo batching** ✅ — Properties text-content textarea and offset/rotation/effect-opacity number
  inputs commit on blur/Enter via shared `draftInput.ts` helpers (one undo entry per edit, Escape reverts;
  10 new tests).
- **Effect/style stack keyboard reorder** ✅ — Move Up/Down icon buttons on every effect and layer-style row
  (boundary-disabled, LayersPanel pattern) driving existing reorder actions (6 new tests). Visible in-browser.
- **AVIF export** ✅ — `avif` ExportFormat with cached `isAvifExportSupported()` blob-type probe (canvases
  silently fall back to PNG for unsupported MIMEs); Export for Web lists AVIF only when encodable. Probe
  fallback confirmed in-browser (correctly hides AVIF where unsupported); 9 new encode/summary tests.
- **Shared saveTextFile** ✅ — MenuBar/AutomationPanel sync-revoke download helpers replaced by a shared
  `encode.ts` helper over `downloadBlob` (deferred revoke — Safari truncation fix; 2 new tests).
- **Light-theme muted-text AA fix** ✅ — `--text-muted` light value #83868e → #63666e; measured 5.50:1 against
  `--bg-panel-raised` in-browser (was ~2.6–3.6:1, below AA).
- **Document tab strip keyboard contract** ✅ — roving tabIndex + ArrowLeft/Right/Home/End automatic activation,
  Delete/Backspace close (5 new tests). Verified live (arrow activation + tabIndex swap).
- **Navigator minimap keyboard pan** ✅ — focusable minimap with arrow nudge / Shift large-step / Home recenter,
  aria-label from `navigatorViewSummary`, visible focus ring (8 new tests).
- **Cyclic parentId hang guard** ✅ — `normalizeLayerParentage` (seen-Set ancestor walk mirroring
  `buildExportHierarchy`) runs beside `normalizeLayerClipping` for all importers; `getLayerDepth`/
  `flattenLayerTreeTopDown` bounded defense-in-depth. A hostile `.gimpshop` self-parent/mutual-cycle no longer
  freezes the tab (10 new tests).
- **Lazy hosted Supabase SDK** ✅ — dynamic-import seam (`HostedAccessGateImpl`) + `hosted-vendor` manualChunk;
  offline builds no longer ship the SDK in entry chunks (verified: `GoTrueClient` only in hosted-vendor; main
  chunk retains only env-var name strings). `hosted:check` passes (19 artifacts).
- **USER_GUIDE drift fixes** ✅ — new Document Tabs section (8-tab cap, independent state, dirty-dot confirm,
  middle-click close, 8-bit recovery caveat) + four missing shortcut rows (Clone S, Liquify Shift+L, Cmd+R
  rulers, Cmd+' pixel grid), table cross-checked against keymap HELP_SECTIONS.
- **Op-preset malformed-data tests** ✅ — 25 cases: localStorage junk tolerance, round-trip equality, seed
  preservation vs deterministic injection, opacity clamping, button-meta branches.
- **IndexedDB open stall protection** ✅ — `onblocked` + 5–10s timeout race on `openTileDb`/`openDb` so a
  version-upgrade blocked by an old tab can no longer wedge the recovery mutation queue; late success closes
  the stray db (3 new fake-idb tests).

Verification: every lane green in isolation; after each of 12 serial merges `tsc --noEmit` + full Vitest re-run
green; final **176 files / 2,226 tests** (2,113 baseline → +113), production build clean, hosted readiness
passes, and in-browser QA covered both new shaders, Erase, pyramid Gaussian (incl. anisotropic), effect-reorder
buttons, tab-strip keyboard nav, AVIF capability gating, and the light-theme contrast token — zero console
errors throughout.

## IMP3 — Second parallel breadth round (2026-07-17)  ✅

Implemented the pre-vetted IMP2-synthesis backlog with the same orchestration (10 worktree lanes, 18 opus
implementers serial-within-lane, one commit per item, zero merge conflicts across all 10 serial merges).

- **Luma Darken / Luma Lighten blend modes** ✅ — whole-pixel luma comparison (shared `lumY` weights) selecting
  the darker/lighter full RGB triple per GIMP §1.4; Default-family only (no legacy twin), Darken/Lighten
  dropdown groups; GIMP-only → existing exported-as-Normal interchange warning. In-browser verified.
- **Merge / Split / Anti-erase structural modes** ✅ — the remaining structural family on the Erase pattern
  (family-independent early branches, fIndex 35–37): Merge = clamped-union src-over
  (`out.a = min(base.a, 1−layerA) + layerA`, color lerped by contribution), Split = alpha difference
  (`out.a = max(base.a − layer.a·opacity, 0)`, backdrop color), Anti-erase = alpha restore
  (`out.a = base.a + (1−base.a)·layer.a·opacity`, backdrop color). All three verified in-browser with offset
  duplicate layers (subtractive strip, union composite, backdrop-colored alpha restore). 59-mode registry.
- **Radial Blur (spin/zoom)** ✅ — 24-tap accumulation around an adjustable center, aspect-corrected spin arc,
  premultiplied-per-tap alpha like motion-blur. In-browser verified (rotational streaks).
- **Waves + Spread ops** ✅ — concentric radial sine displacement (GIMP Distorts>Waves) and seeded per-pixel
  random displacement (GIMP Noise>Spread, `hash12` white noise + SEED_INJECTED_OPS). Both in-browser verified
  (ripple rings; unmistakable white-noise scatter at amount 40).
- **Tool Options scrub parity** ✅ — ScrubValue readouts (drag-to-scrub, double-click reset, Shift/Alt steps)
  across SliderField + CompactNumber call sites, with per-field store defaults in toolStatus metadata.
- **Fixed Size marquee** ✅ — marquee style toggle + exact W/H fields; single click drops a clamped exact-size
  selection through the existing feather/mode logic (`fixedSizeRect` unit-tested).
- **Brush stroke smoothing** ✅ — GIMP-style catch-up/lag filter on the pointer sample stream (0–100 slider),
  pointer-up flush, identity at 0; feeds brush/pencil/eraser/clone/heal before coverage accumulation
  (12 unit tests).
- **Symmetry painting** ✅ — off/vertical/horizontal/both mirroring of smoothed samples about canvas center
  with a dashed axis overlay; mirrored dabs share one stroke command and grow the dirty rect (11 unit tests).
- **Layers panel file drop** ✅ — OS file drags onto the layer list place-as-layer (or open with no doc) via
  the existing CanvasActions open path, with accent drop highlight and unsupported-type toast.
- **Layer-style controls on-system + reset** ✅ — themed Slider/ScrubValue rows replace bare range inputs;
  new `resetLayerStyleParams` store action + RotateCcw header button (one undoable command, no-op-aware).
- **Effect-opacity undo label fix** ✅ — draft records opacity-vs-param kind; slider drags now commit
  'Change effect opacity' like the number field.
- **FontBrowser listbox keyboard contract** ✅ — roving tabindex + Arrow/Home/End across grouped options
  (`fontBrowserListKeyboardAction`, 4 tests).
- **TIFF export** ✅ — pure-TS little-endian baseline writer (10-tag IFD, RGBA8 + extrasamples, per-row
  PackBits) wired through ExportFormat/dialog/summary; 7 tests incl. full encode→decode round-trip.
- **encode.ts pure-fn tests** ✅ — 7 deferred cases (mask/pixel clamping incl. NaN, round-trip, detached-copy).
- **Toolbar roving tabindex** ✅ — radiogroup semantics, single tab stop, Arrow/Home/End automatic activation
  (`toolbarNav`, 8 tests), Essentials More-tools trigger as final focus-only stop.
- **isRecord consolidation** ✅ — 15 duplicate guards → shared `src/lib/guards.ts`; strengthens the weak
  hosted/api.ts copy (arrays no longer accepted as records). hosted:check green.
- **ARCHITECTURE/README drift** ✅ — look/solo preview-family paragraphs, groupCompositing bullet,
  automation-agent-kit/ + scripts/ structure fixes; docs:check green.
- **Oversized-command eviction guard** ✅ — trimUndoStack never evicts the newest entry for memory; store
  surfaces a one-time toast when a single edit exceeds the cap (3 history tests).

Verification: typecheck + full suite after each of 10 serial merges; final **181 files / 2,312 tests**
(2,226 → +86), production build + hosted readiness green, and in-browser QA of every new GLSL surface
(radial blur, waves, spread, Merge/Split/Anti-erase, Luma pair) with zero new console errors.

Remaining pre-vetted backlog for a future round: wand tolerance preview; tile-based paint undo snapshots;
layers-panel multi-select (L); perspective/skew transform (L, AGENTS.md scope change); PDF/BMP export;
export copyright metadata; copy-clipboard scale; radial-N symmetry; Color-erase structural mode.
(Clamp-helper consolidation landed in IMP4 below.)

## IMP4 — Architecture-quality round (2026-07-17)  ✅

Behavior-preserving refactor round via the fleet pipeline: 13-agent discovery (74 candidates) → synthesis
into an 18-item bucketed slate → two implementation waves (bucket 0 alone first, then 9 parallel lanes,
18 opus agents total). Zero merge conflicts across all 10 serial merges; typecheck + full vitest gated each,
production build + hosted readiness + all 15 Playwright canaries green after, plus in-browser smoke of every
runtime-sensitive surface. God-file shrinkage: executor.ts 3359→1397, MenuBar.tsx 5800→3998,
PropertiesPanel.tsx 4155→3520, CanvasView.tsx 9297→8729, editorStore.ts 4676→4367 (**−5,276 lines
relocated into focused modules**). Suite grew 2,312 → **2,340 tests / 183 files**.

- **Shared helpers (bucket 0, ran alone first)** ✅ — `src/lib/mathUtils.ts` (clampNumber/clampFinite/clamp01,
  replacing 12 byte-identical copies; NaN-divergent layerCss/gradient copies deliberately untouched) and
  `src/lib/errors.ts` (`errorMessage(error, fallback)`, replacing all 47 inline ternaries + folding four
  private near-duplicates; exact semantics, no .trim()).
- **CanvasView lane** ✅ — pure geometry (15 fns + CropGeometryInput → `geometry/rectTransform.tsx`),
  coverage/fill pixel math (fillSelectionRegion core → `pixelOps/coverage.ts`), and the 21 whole-layer
  filter wrappers table-driven via `pixelOps/wholeLayerFilterRegistry.ts` (named useCallbacks kept so the
  CanvasActions fan-out is untouched). CLAHE smoke-verified via the table end-to-end.
- **MenuBar lane** ✅ — new `src/ui/dialogs/` with nine entity-setup dialogs + the 893-line ExportDialog
  extracted verbatim; DialogButtons relocated into the dialogLayout primitive. New Document dialog
  smoke-verified from its new home.
- **editorStore lane** ✅ — `model/EditorValueTypes.ts` (ToolId/PanelId/Viewport/… value types; 14 lib/
  files now import from model/, fixing the lib→state layering violation; store re-exports keep every other
  consumer compiling) and `lib/layerAlign.ts` (~420 lines of pure align/anchor/fit/fill/crop helpers).
- **PropertiesPanel lane** ✅ — `properties/ToneWidgets.tsx` (Levels/Curves/Histogram widget cluster) and
  `properties/ParamControl.tsx` (registry-spec-driven param renderer).
- **Executor lane** ✅ — ~1,800 lines of GLSL relocated to `engine/shaders/ops/{tone,color,blur,stylize,
  distort,noise,pixel,composite}.ts` per the AGENTS.md target layout (one op per family exercised in-browser
  post-merge: levels, hue-saturation, box-blur, oil-paint, twirl, film-grain, pixelize, glow — all clean),
  plus `curveMath.ts` extraction with a new 21-test suite for the previously untested spline/param math.
- **Compositor lane** ✅ — FBO/Framebuffer leak-on-exception fixes (try/finally parity with the file's own
  pattern in drawGroup, rotateLayerResources, and three readback sites) and `engine/histogram.ts` extraction
  with its first unit tests (7).
- **Type safety** ✅ — OP_DEFINITIONS now compile-time exhaustive over AdjustmentOpType
  (`Record`-derived, order-preserving); dead hasOp pre-cast removed.
- **Test infra** ✅ — `src/test/factories.ts` fixture builders; 7 highest-duplication suites migrated.
- **Dead exports** ✅ — four re-verified zero-reference exports deleted.

Deferred by the synthesis judge with reasons (next architecture round): executor uniform-table dispatch
(runtime-only verification risk), remaining CanvasView seams (clone/heal sampling, export/clipboard region,
ruler/guide overlays, keymap hook split), MenuBar recent-files/preferences/help dialogs + menu-item factories,
editorStore layer-tree/effect-stack extraction + workspace-UI slice pilot, PropertiesPanel section moves,
shared browser-storage accessor family, active-layer selector consolidation, HSL GLSL dedupe.

## IMP5 — Deployment round (2026-07-17)  ✅

Deployment plan + implementation via the fleet pipeline: 11-dimension sonnet discovery (48 candidates) →
synthesis into a 20-item / 8-bucket slate (8 rejected with reasons) → two implementation waves (7 parallel
worktree lanes, then the docs lane against post-merge main; 20 opus agents). Zero merge conflicts across all
8 serial merges; typecheck + full vitest gated each; build + bundle budget + hosted:check + docs:check +
15/15 Playwright canaries green after; built-artifact verified in-browser (SW precache/version, CSP meta with
zero violations, lazy chunk, About version stamp). Suite grew 2,340 → **2,412 tests / 189 files**.

- **PWA/service-worker overhaul (b1)** ✅ — build-derived `CACHE_VERSION` (`gimpshop-<git-sha>` stamped into
  dist/sw.js by the vite plugin; the hand-typed `gimpshop-v2` literal was the stale-shell root cause),
  install-time precache of the full emitted asset list (`dist/precache-manifest.json` + `scripts/sw-build.ts`),
  fixed dead `./index.html` nav-fallback key (real navigations cache under `./`), and an
  "Update available — Reload" banner (`src/lib/swUpdate.ts` + tiny store + AppShell banner; no silent reload).
- **Build identity + CSP (b1)** ✅ — `__APP_VERSION__`/`__BUILD_SHA__` defines (About dialog + startup log),
  `build.sourcemap: 'hidden'`; single-sourced CSP (`src/lib/security/cspPolicy.ts`) byte-locked to
  `public/_headers` by test, meta-CSP injected into both build modes (build-only, dev excluded for
  fast-refresh), COOP + non-hashed-asset Cache-Control added to `_headers`.
- **Local error observability (b1)** ✅ — `src/lib/errorLog.ts` ring buffer (never pixels), window
  error/unhandledrejection handlers, `AppErrorBoundary` with copy-diagnostics fallback, NotificationCenter
  "Export diagnostics".
- **Database (b2)** ✅ — two new migrations: advisory-lock scope narrowing (paid claims/heartbeats and pure
  renewals no longer serialize through the free-capacity lock; advisory-before-row ordering preserved;
  fail-closed 40001 retry on the pre-read race; cleanup holds the lock only for access_leases) and schema
  hardening (revoke service_role DELETE on audit_log, heartbeat range CHECK via NOT VALID+VALIDATE, drop
  unused subscriptions_event_order_idx). pgTAP suite extended (plan 102); executes in CI's hosted-database
  job (no local Docker).
- **Edge functions (b3)** ✅ — config-error CORS echo (APP_URL misconfig now debuggable from the client),
  all five entry points' logic extracted to tested `logic.ts` modules (+39 tests; deno test scope widened
  from _shared to all dirs — 61 tests), smoke test now asserts unauthenticated POSTs get 401.
- **CI/CD (b4)** ✅ — `deploy-static.yml` (manual publish path for the free standalone build, fail-closed
  kill-switch guard) + `netlify.toml`; `scripts/check-bundle-budget.ts` CI gate (entry ≤420 KB gzip, total
  ≤720 KB; current 375.15/660.17); deploy.yml gains sourcemap strip, post-publish live smoke
  (`scripts/smoke-hosted-deployment.ts`), and `release-YYYYMMDD-<sha>` tag push (job-level contents:write);
  ci.yml gains concurrency cancellation, least-privilege permissions, Playwright browser cache.
- **Bundle (b5)** ✅ — AutomationPanel lazy-loaded (entry chunk 1,463→1,401 kB raw, 383.5→373.0 kB gzip;
  chunk loads on first open, Suspense fallback preserves layout).
- **Database-choice ADR (b6)** ✅ — `docs/adr/0001-hosted-control-plane-database.md`: Supabase Postgres vs
  Firebase/Turso/PlanetScale/self-hosted, grounded in advisory locks, RLS, SECURITY DEFINER + pinned
  search_path, column grants, and the pgTAP/CI harness.
- **Secrets hygiene (b7)** ✅ — `.env`/`.env.*` gitignored (examples excepted), secret scanner learns `sbp_`.
- **Docs (b8)** ✅ — `docs/DEPLOYMENT.md` two-track entry point (static-only vs hosted; honest _headers
  portability caveats), seven HOSTED_DEPLOYMENT.md gaps filled (environment bootstrap, required checks
  build-and-test/hosted-database, local hosted dev loop, log access, dump/restore drill, rollback tags,
  style-src follow-up), `CHANGELOG.md` seeded + release/canonical-host policy in AGENTS.md.

Operator follow-ups (live accounts; documented in the runbooks): watch the first real CD run (smoke/tag/strip
steps), create the `production` environment + branch protection after first push, create the
STATIC_PAGES_PROJECT Cloudflare project (or connect Netlify), schedule cleanup via Supabase Cron, observe the
advisory-lock change under real load, and the deferred manual pass to drop `style-src 'unsafe-inline'`.
Rejected by the judge with reasons: opt-in remote error reporting (control-plane scope change — owner
decision), runtime config.json (fail-closed build-time config is intentional), op-registry chunk splitting
(load-bearing, runtime risk).

## IMP6 — Home & Projects round (2026-07-17)  ✅

**Goal (owner):** "very good at single-task editing — Pro should be for big projects; Essentials gets a
dashboard to load files, enter folders, manage projects." Delivered as one coherent local-first layer:
**Home** (Essentials + Pro empty state) and **Projects** (Pro-only durable document collections).
Orchestration: 11-dimension sonnet discovery (12 surveys, 2 dud placeholders absorbed) → fable design
judge (17-item slate, 11 recorded rejections) → three opus implementation waves in bucket worktrees
(6 foundation / 9 feature / 2 verification+docs items), serial gated merges, zero conflicts across 7 lanes.

**Shipped:**
- **Library data layer (wave 1):** third IndexedDB database `gimpshop-library` v1 (`projects` +
  `recentAssets` stores; sessionRecovery-style open-timeout, serialized mutations, byte budgets, 24-asset
  cap) — `src/lib/library/{types,libraryDb}.ts`. Durable document snapshots via parameterized
  `IndexedDbTileStore` (`gimpshop-library-tiles`; default database name unchanged for sessionRecovery) —
  `projectDocuments.ts` (save/load/delete + PNG materialization). Dedicated `useLibraryStore` zustand slice
  (editorStore untouched all round). Feature-detected `src/lib/fsAccess.ts` (typeof-guards; pickers,
  directory enumeration with depth/count caps, permission re-grant, drop-handle capture) + ambient typings.
  `recent.ts`: stable ids + cap 8→12 with in-place v1 migration. Multi-file open into tabs (`multiple`
  input, `openFileList`/`openFolderPicker`/`openDocumentInTab` on CanvasActions).
- **Home (wave 2):** empty-state card extracted into `src/ui/home/HomeDashboard.tsx` inside the
  always-mounted `#canvas-workspace` (the e2e-safe contract; every accessible name preserved verbatim);
  recents card grid (≤12, composite thumbnails, one-click handle reopen on Chromium, Pick-again fallback
  elsewhere), Import-folder card, multi-file drag-drop with handle capture; themed promise-based
  `CloseDocumentDialog` replacing the last native `window.confirm`.
- **Projects (wave 2):** Pro-only `project` dock panel (`PanelDockPanelId` union + PRO_ONLY set; Window-menu
  toggle/focus commands auto-generated), project CRUD + per-document rows (add-current-as-snapshot,
  open-into-tab under the 8-tab cap, remove-with-cascade, rename/delete), `batchExport.ts` export-all
  (pure, name-de-collision, per-doc error summary). File menu: `editor.file.open-folder`,
  `editor.file.close-document` (no Cmd/Ctrl+W by design). `RecentFilesDialog` extracted from MenuBar
  (clears the IMP5-deferred debt) with thumbnail rows + handle Reopen.
- **Automation (wave 2):** Batch source selector gains "Project documents" (handle refs lossless via
  getFile, snapshots flattened PNG — limitation stated in UI); `gimpshop.run_project_batch` agent tool;
  bridge methods `listRecentFiles`/`listProjects`/`createProject`/`openProjectDocument` (sanitized — no
  handles exposed).
- **Verification + docs (wave 3, branched post-merge):** `tests/e2e/home-library.spec.ts` (Home yield/return
  canary; Pro project persistence across reload) + `expectHomeDashboard` helper; USER_GUIDE "Home And
  Projects" section with explicit browser matrix, ARCHITECTURE library-data-layer + File IO subsections,
  AGENTS.md guardrail naming the two library databases and FS handles local-only, README + CHANGELOG.

**State after IMP6:** 196 test files / 2,518 unit tests green; typecheck/build clean; bundle budget
382.23 / 671.99 kB gzip (vs 420/720); hosted:check + docs:check green; Playwright 17/17 (15 existing
runnable + 2 new). Orchestrator browser pass on the dev build verified Home sections/ids, project
create→add→reopen→reload persistence in `gimpshop-library`, batch source, bridge methods, close dialog.

**Fixes found by verification:** same-millisecond `updatedAt` flake in the library sort test (pinned
Date.now, e3b8be9); close-dialog empty-title flash during Radix exit (title retained via ref, 507a63e);
wave-2's dialog change had broken the editor-canary dirty-close spec (still asserted `window.confirm`) —
repaired by the wave-3 e2e agent (b143db2). Verify learnings: the browser pane reports
`visibilityState: hidden`, so Radix exit animations never fire there and closed dialogs linger in the DOM —
an environment artifact, not an app bug; Radix swallows the first synthetic click while a dialog animates
in — drive dialog buttons via focus+Enter in Playwright; `runEditorCommand` takes `{id, allowUi, confirmed}`
(an object, not a string id).

**Judge-rejected (recorded reasons, not started):** raising the 8-tab residency cap (real memory budget);
full-screen dashboard route (breaks 13 openFreshEditor specs); paywall/entitlement gating of Pro features
(owner-level product call); e2e-mode runtime flag; zustand persist adoption; zip batch-export dependency;
storage meter UI; project-scoped preset libraries; save-in-place via showSaveFilePicker (fsAccess.ts lands
the foundation); Cmd/Ctrl+W shortcut; wholesale recents migration to IndexedDB.

---
## IMP7 — Projects Round 2: browser, metadata, cloud backup (2026-07-17)  ✅

Sixth autonomous fleet round (discovery → judge/designer → 3 waves / 8 lanes → gated merges), zero
merge conflicts. 16 items: a full Projects browser, richer project records (notes/color/honest local
analytics), and owner-authorized opt-in **Cloud backup** of projects to the hosted Supabase deployment.

- **Foundations (wave 1):** `gimpshop-library` IDB v2 (backward-compatible: optional
  `notes`/`colorTag`/`lastOpenedAt`/`openCount`/`sync` meta on projects, `revisionAtAdd`/`storageBytes`/
  open-tracking on refs, `placeholder` source kind; `MAX_LIBRARY_PROJECT_NOTES_CHARS` 10,000; corrupt
  values still drop-on-load). `useLibraryStore` v2: five persisted mutators (notes/color/open-tracking/
  sync-meta/remote-upsert), ephemeral browser view + sync state, and the `registerProjectSyncBackend`
  seam (null in standalone). Honest-local analytics modules `projectStats.ts` (rollups, edits-since-added)
  + `storageUsage.ts` (feature-detected `navigator.storage.estimate`); `saveProjectDocumentSnapshotDetailed`
  + `snapshotBytesForRefs`. Cloud artifact codec: `.gimpshop` ZIP extended with optional flattened
  `composite.png`, snapshot⇄archive CPU-only (`syncArchive.ts`). Supabase migration
  `20260718000100_project_sync.sql` (owner-scoped `public.projects` with LWW `updated_at_ms` + server
  `rev` touch-trigger, private `project-files` bucket with 50 MiB `file_size_limit`, per-user-folder RLS,
  100-project insert cap) + 339-line pgTAP suite + delete-account storage cascade. `projectSync.ts`
  client API over a narrow structural `SyncClient` interface (no SDK in unit tests);
  `userId`/`getSyncClient` exposed on HostedAccessContext. AGENTS.md guardrail amended (control plane is
  identity/admission/billing-only EXCEPT explicit per-project opt-in Cloud backup) + ADR 0002.
- **Projects browser (wave 2):** lazy overlay `#projects-browser` inside always-mounted
  `#canvas-workspace` (own 7 kB gzip chunk; e2e-safe, canvas never unmounts), card grid with cover
  thumbnails/color dots/counts/relative-updated + filter + create dialog; Project detail: inline title
  edit, 8-swatch color row, autosaved capped Notes textarea, metadata rows, analytics strip
  (`data-project-analytics`, "On this device": docs/layers/MP/size-here + storage meter), documents grid
  with source badges (File/Snapshot/On another device), Open (8-tab-cap aware, bumps open-tracking),
  Export, Remove-with-cascade, Add-current-document (captures `revisionAtAdd`/`storageBytes`). Cloud
  controls (`SyncControls.tsx` + pure `syncModel.ts`): per-project backup toggle, states Local only /
  Backing up (count progress) / Backed up · relative / Error + Retry / Cloud copy replaced; remote-only
  grayed "In cloud" cards with Download / Delete-from-cloud; delete dialog "Also delete cloud backup"
  checkbox. Entry points: Window ▸ "Projects…" (`editor.window.projects-browser`, palette-fanned) + Home
  "Browse your projects" tile. Sync engine (`syncEngine.ts`, lazy hosted chunk): all backend methods with
  LWW reconcile at project granularity (remote-newer adopts metadata, refs reconciled by id,
  remote-only→placeholder; local-newer overwrites + "Cloud copy replaced" notice), debounced ~3 s pushes,
  pull on mount/open/refresh, handle-source docs never uploaded; `ProjectSyncController` registered from
  HostedAccessGateImpl only (standalone renders zero cloud UI). ProjectPanel v2 (color dot,
  notes-presence icon, open-in-browser button); bridge methods `updateProjectMetadata` +
  `getProjectAnalytics` (sanitized, joins `listProjects`/`createProject`/`openProjectDocument`).
- **Verification + docs (wave 3, branched post-merge):** `projects-browser.home-library.spec.ts`
  (3 desktop tests: empty-state open/Esc, notes persistence across reload, metadata + baseline
  analytics; named to ride the existing testMatch regex) and `hosted-projects-sync.spec.ts` (3
  chromium-hosted tests over route-mocked Supabase REST/Storage with the REAL supabase-js + sync engine:
  privacy-contract upsert-body assertion — no analytics counters, no handles, no pixels in the row;
  error→Retry→recover; remote-only card affordances). vitest coverage include widened to `src/state/**`
  + `src/lib/hosted/**` (floors still pass untouched). Docs: USER_GUIDE Projects-browser + Cloud-backup
  sections ("never uploaded" promises re-scoped precisely), ARCHITECTURE, DATABASE_ARCHITECTURE (v2
  schema + projects table + bucket), DEPLOYMENT/HOSTED_DEPLOYMENT (migration + bucket rollout), README,
  CHANGELOG.

**State after IMP7:** 205 test files / 2,674 unit tests green; typecheck/build clean; bundle budget
384.15 / 689.11 kB gzip (vs 420/720 — the whole round cost ~2 kB entry; browser + sync ride lazy
chunks); hosted:check + docs:check green; Playwright 23/23 (17 existing + 6 new). Orchestrator browser
pass verified: Home tile + Window-menu + palette command, overlay grid/filter/create over live canvas,
notes + color surviving full reload, honest analytics strip incl. storage meter, add-current-document →
snapshot tile → reopen-into-tab, cover thumbnail, zero cloud-UI leakage in the standalone build, five
sanitized bridge methods.

**Verify learnings:** worktree lanes must not preview via MCP `preview_start` (serves MAIN checkout, lazy
chunks 404 → overlay silently never mounts — run `npx vite --port <p>` from the worktree instead); the
sync-archive 50 MiB cap test exceeds the 5 s vitest default only under v8 coverage in the full suite
(testTimeout raised to 30 s); remote-list mocks must be scripted BEFORE `page.goto` (controller pulls on
mount); a bare `projects-browser.spec.ts` filename matches NO Playwright project and silently never runs.

**Judge-rejected (recorded reasons, not started):** active-project auto-add capture mode (surprising,
rides hot open paths); bulk import-into-project via transient tabs + drag-drop onto project cards (decoder
coupled to live GL compositor); in-browser sign-in surface (hosted builds already gate the editor);
free-form tags (colorTag covers it without tag-input/filter-chip weight); edge-function signed-upload
transport & chunked/resumable uploads (direct supabase-js + 50 MiB cap suffice); per-user aggregate
storage-quota trigger (flaky at insert time); uploading handle-source bytes verbatim (duplicates the
user's filesystem); IDB indexes for v2 (getAll+JS filter is the house pattern at this scale);
runtime_config quota keys; syncing analytics counters/recents (telemetry-shaped — analytics stay local);
re-affirmed: 8-tab cap, zustand persist.

---
## IMP8 — PM-first shell: the Project Hub (2026-07-17)  ✅

Seventh autonomous fleet round, run on the owner's direction that project management was getting
embedded in the editor when it should be the FRONT DOOR. The shell inverted: the app now opens into a
full-screen **Project Hub** (Figma-file-browser / Lightroom Library→Develop model) and the editor is a
space you enter per-document and leave again with tabs preserved. 13 items / 7 lanes / 3 waves; one
predicted merge conflict (MenuBar, resolved as pre-planned by the flagging agent) — the first in seven
rounds.

- **Shell inversion (wave 1, serial lane):** `hubOpen` on editorStore (initial true; `setHubOpen(false)`
  guarded no-op with no document) + `hubSection`/`hubProjectId` on libraryStore + `openProjectHub`
  facade (`src/lib/projectHub.ts`); `src/ui/hub/` — ProjectHub full-bleed layer (`#project-hub`,
  left rail Projects/Recents/Start with `data-hub-nav`, panes `data-hub-section`, h-12 header with
  New/Open/Import quick actions, sub-`sm` segmented-row collapse), StartSection + RecentsSection
  (HomeDashboard content ported, accessible names verbatim), ContinueStrip (`data-hub-tab-card` per
  live tab), pure `hubModel.ts` (adaptive landing: projects if any exist, else start). ProjectsBrowser
  became ProjectsSection (overlay chrome stripped, all `data-project-*` byte-identical, ProjectDetail
  split to its own lazy chunk). CanvasView renders the hub as a full-bleed SIBLING of the always-mounted
  GL canvas; every document-opening path funnels through `runAsNewDocumentTab` → `setHubOpen(false)`;
  close-last-tab returns to the hub; AppShell hides Toolbar/ToolOptions/TabStrip/StatusBar/PanelDock in
  hub mode (zenMode-pattern, `data-hub-open` on `.app-chrome`). HomeDashboard.tsx and the
  `#projects-browser` overlay deleted.
- **Entry points + alignment (wave 2, 4 parallel lanes):** MenuBar wordmark → "Open the Project Hub"
  button (aria-disabled while open); Window ▸ "Project Hub" (`editor.window.project-hub`, old
  `editor.window.projects-browser` retired with NO alias); shortcut **Cmd+Shift+P** (brief suggested
  Cmd+Shift+H — collides with copyEditorHandoffPack; implementer detected and re-chose);
  DocumentTabStrip leading Home button "Back to the Project Hub"; ProjectPanel deep-links via
  `openProjectHub({section:'projects', projectId})`; wave-1 deprecated shims deleted; canonical
  `projectColor.ts` consolidates the 8-swatch map (Panel/Card/Detail); hub polish (roving-tabindex rail
  nav with Arrow/Home/End wrap, first-focus on active rail item, narrow-width hardening,
  `data-recents-empty` state).
- **E2E contract migration + docs (wave 3):** helpers `expectHomeDashboard` → `expectProjectHub`;
  `openFreshEditor` asserts hub landing; all six affected specs migrated preserving intent (home-library
  Pro-panel test now enters the editor before toggling the dock — PanelDock is hidden in hub mode;
  responsive-canary gained an editor|hub mode parameter + segmented-rail collapse assertion; hosted
  specs land on the hub post-auth). Docs: USER_GUIDE "The Project Hub", ARCHITECTURE hub composition +
  state split, README, CHANGELOG.

**Fixes found by wave-3 verification (both real product bugs, fixed by orchestrator on main):**
(1) `b876710` — the bottom-right canvas view-controls bar (Compare effects/rulers/zoom) lacked the
`onPointerDown` stopPropagation its sibling overlays have; with the Move tool active the canvas section
captured the pointer and real mouse clicks never fired (editor-canary test 1 caught it; synthetic
`.click()` masks it). (2) `e9a84cd` — same class: with a live document, real pointerdowns inside the
hub bubbled to the canvas section's capture path and swallowed Continue-strip card clicks; the hub root
now seals itself with stopPropagation. Verified with a throwaway real-click Playwright probe (passed,
then deleted).

**State after IMP8:** 207 test files / 2,693 unit tests green; typecheck/build clean; bundle
389.67 / 691.05 kB gzip (vs 420/720); hosted:check + docs:check green; Playwright 23/23 on the NEW hub
contract. Orchestrator browser pass verified: boot lands on hub (adaptive section), all four leave
paths (wordmark, command, tab-strip Home, close-last-tab), Continue strip, Esc semantics, chrome
hiding, GL canvas never unmounts, IMP7 projects/notes/analytics/cloud surfaces intact inside the hub.

**Verify learnings:** synthetic `element.click()` CANNOT detect pointer-capture swallowing — any
overlay button rendered inside the canvas section needs a real-click (Playwright/CDP) check;
`read_page` returning "0x0 viewport" means the browser pane's accessibility snapshot is degraded — fall
back to Playwright probes for real-input verification.

**Judge-rejected (recorded reasons, not started):** URL router (third rejection); command-id alias for
the retired overlay command; skipping the hub on recovered boots; keeping DocumentTabStrip visible in
hub mode; persisting hubSection; eager ProjectDetail; icon-only collapsible rail; renaming spec files
(testMatch silently drops them); bridge openProjectHub method (command registry suffices); folding the
Pro dock panel into the hub; unified Card component this round (cross-lane coupling); hub-level cloud
status banner.

---
## IMP9 — PM as the moat: ingest, culling, versions, search, portability (2026-07-18)  ✅

Eighth fleet round, on the owner's direction that project management should be THE selling point over
Photoshop (needs Bridge/Lightroom) and GIMP (has nothing). Six pillars, one workflow: drop a shoot on
a project → cull it keyboard-first → edit the picks. 18 items / 11 lanes / 3 waves. The discovery pass
**overturned IMP7's bulk-import rejection** with evidence: `openImageFile()` is pure decode and the
PSD/.ora/.gimpshop parsers are GL-free, so ingest never needs a tab or the compositor.

- **Foundations (wave 1):** `rating` (1–5) + `flag` ('pick'|'reject') + LOCAL-ONLY `versions[]` on
  LibraryDocumentRef (all optional, drop-on-load guards, NO DB_VERSION bump per the v2 precedent;
  `MAX_DOCUMENT_VERSIONS` 5 with oldest-savedAt LRU eviction); store mutators (setDocumentRating/Flag,
  pushDocumentVersion archives the outgoing head + repoints, restoreDocumentVersion swaps
  non-destructively, duplicateProject ref-shares sources with sync meta stripped); **shared-tile
  refcount fix** — cascadeSnapshotDeletions now skips tiles a surviving ref (incl. versions and
  duplicates) still references; `bulkIngest.ts` (CPU-only file→ref: handle refs get thumbnail-only
  ingest that scales to hundreds of files, snapshot fallback carries REAL per-layer pixels for
  PSD/.ora/.gimpshop, sequential with per-file try/catch); `hubSearch.ts` (fuzzy, ranked
  name>title>notes with snippets); `projectArchive.ts` (.gimpshoproj zip: manifest + full-fidelity
  .gimpshop archives + original bytes for handle docs; versions deliberately excluded); pure
  sort/filter helpers.
- **Surfaces (wave 2):** ProjectDetail documents grid gains star/flag badges + interactive controls,
  cull filter row (All/Picks/Rejects/★1–5), Added/Rating/Title sort, batch bar (Export picks / Remove
  rejects); **CullMode** overlay (own lazy chunk, keyboard-first: arrows/Space advance, 1–5 rate,
  0 clear, P/X/U flags, Esc; sealed against canvas pointer capture); Versions popover per snapshot tile
  (Open copy → new tab, Restore behind confirm, "stored on this device only"); Add files…/Add folder…
  + whole-pane drop ingest; Export project…; hub header search (combobox, grouped results, <mark>
  highlighting, Enter jumps + tile flash); Projects grid sort Select + color-tag filter chips +
  Duplicate project (card kebab menu); drag-drop onto project cards (per-card affordance + progress);
  .gimpshoproj routed through the editor open path into a Library import (never a tab, jumps hub to
  the imported project); Pro ProjectPanel "Save version" for project-linked documents; rating/flag
  ADDED to the cloud-backup allowlist (editorial metadata like notes — culling decisions survive
  device moves; AGENTS.md amended in the same commit) while versions stay local-only.
- **Verification + docs (wave 3):** `projects-culling.home-library.spec.ts` — 6 journeys (culling with
  real clicks + reload persistence; cull overlay REAL-click close over a live document — the mandated
  pointer-capture check; versions save/open-copy/restore; search with notes snippet; real-PNG drop
  ingest asserting no tab opens; portable export→reimport with preserved rating). Docs: USER_GUIDE
  Project Hub subsections (ingest, culling keyboard table, versions, search, portable archives),
  ARCHITECTURE module boundaries + version storage model, CHANGELOG, README count true-up
  (2113→2798 badge) + an honest "Why GIMPshop for project work" positioning section.

**Fixes found by verification (orchestrator, on main):** (1) `39fcd15` — both ingest drop zones called
preventDefault but not stopPropagation, so drops bubbled to the canvas section's onDrop and ALSO
opened every file as a tab while closing the hub (found in the orchestrator browser pass; the e2e lane
independently found and fixed the same bug in its worktree — the two fixes merged as the round's only
conflict, resolved ours). (2) `6c9947f` — ProjectHub set hubSearchHitRefId but no consumer rendered
it; the target tile now flashes an accent ring + scrolls into view (gap found by the e2e lane).

**State after IMP9:** 212 test files / 2,798 unit tests green; typecheck/build clean; bundle
395.35 / 710.48 kB gzip (vs 420/720 — total headroom now ~9.5 kB; next round adding runtime code
should expect to confront the total budget, an owner decision); hosted:check + docs:check green;
Playwright **29/29** (23 prior + 6 new). Orchestrator browser pass verified: rating/flag + filters +
batch bar, notes-aware search + Enter jump + flash, post-fix drop ingest (hub stays open, zero tabs),
keyboard cull overlay, Duplicate project via card menu, versions button on snapshot tiles.

**Verify learnings:** hidden Browser-pane tabs clamp setTimeout to ~1s — sample-loop timing labels lie
(the search-flash "cleared early" was a measurement artifact); hub search results activate on
onMouseDown/Enter, not synthetic .click(); synthetic DataTransfer + DragEvent drops DO exercise React
onDrop handlers end-to-end (incl. the real ingest pipeline) in Chromium.

**Post-round polish (owner UX direction, 2026-07-18):** in hub mode the menu bar now renders only
File + Help (plus wordmark/search/account/palette) and hides the document-status chip — the seven
document-scoped menus re-asserted editor framing on the landing surface. Render-only filter:
paletteCommands still registers every command, so palette/shortcuts/bridge work unchanged in hub mode
(all 29 Playwright green).

**Judge-rejected (recorded reasons, not started):** palette omnisearch (duplicative with hub search);
cloud share-links via signed URLs (no single-artifact object; new server surface); syncing versions
(history-class data stays local); per-version thumbnails (blows the 4 MiB metadata cap); snapshot-by-
default bulk ingest (512 MiB tile budget ≈ 5 full-res photos); pre-import contact sheet (superseded by
ingest+cull); move/copy doc between projects (cheap but below the line — good future S item); grid
multi-select (cull filters already give set-based batch); pinned/archive/list-view (out of owner
scope); search MRU; grid virtualization dep; RAW ingest (needs WASM toolchain — future owner
decision); re-affirmed: 8-tab cap, 720 kB budget raise (owner call).

---
## IMP10 — Whole-app UX polish: coherence pass (2026-07-18)  ✅

Ninth fleet round, on the owner's ask to "look through the entire project and put a lot of thought
into the UI and UX". New round shape: the ORCHESTRATOR did a personal visual tour first (screenshots
of every major surface on a fresh profile) and injected its findings as ground truth into the
designer-judge alongside 9 code-level surveys (tokens, a11y, states, copy, responsive, overlay
layering, hub IA, keyboard, first-run). 16 items / 12 lanes / 3 waves; zero lane conflicts (slate
linted for cross-lane file overlaps before baking — the IMP9 learning, now automated).

- **Cull lightbox rebuild (headline, wave 1):** CullMode left ProjectDetail's scroll pane (where
  detail content bled around a floating preview) and became a propless full-bleed sibling of
  ProjectHub under #canvas-workspace (opaque bg-app, z-40; `cullRequest`/openCull/closeCull on
  libraryStore): h-12 control bar (Close, title, counter, rating/flag readout, key legend), flex-1
  letterboxed preview, never-clipped filmstrip with listbox/roving-tabindex semantics + focus ring.
  Input integrity: focus restore to the trigger, Escape yields to stacked Radix dialogs, digits 6–9
  sealed, editable-target guard.
- **Hub IA (wave 1):** projects-grid toolbar is grid-scoped (never above detail, never on the empty
  state, gated on hydration to kill the boot flash); the redundant "Filter projects…" input REMOVED
  (header search is the single surface); color-filter dots render only tags in use; New project is
  shrink-0 (never truncates again). ProjectDetail reordered documents-FIRST: header with compact
  color chips → documents grid → one-row metadata+analytics strip → collapsible Notes (open iff
  non-empty). Source badges only for notable sources (File / On another device); star rows reveal on
  hover/focus. Hub header: quick actions hide on Start (they duplicate its tiles); search hides until
  the library has content.
- **Wave 2 (8 parallel lanes):** Start balance (sm:grid-cols-3, orphan tile fixed) + honest "Open the
  sample document" label + empty-library "Create a project" footer CTA; corner-widget ownership rules
  (bell stacks above the zoom bar, suggestion-strip offset fix, tooltips carry full labels for
  truncating buttons, engineError gains Reload); hub-scoped File menu (New/Open/Recent/Folder only)
  + explicit opensDialog field + Unicode-ellipsis sweep (23 labels); editor keymap gated in hub mode
  (only Cmd+K/Cmd+N/Cmd+Shift+P/?/F1 pass) + Project Hub & Cull sections in the shortcuts dialog;
  a11y gaps (aria-current rail unification, active-layer aria-current, color-tag text equivalents,
  last two focus rings); error-state parity (mutator .catch toasts, sync badge title carries real
  lastError, ingest toasts name up to two skip reasons); copy ruleset (casing/curly quotes/canonical
  labels/Delete-vs-Remove); token drift (dialog chrome, gate card, rounded-md sweep).
- **Wave 3:** e2e contract true-up (notes disclosure, ellipsis labels, mobile-rail selector, NEW
  full-bleed regression guard asserting cull covers #canvas-workspace on all edges) + docs (AGENTS.md
  copy-conventions section + tokens.css sync + shadow/radius rules; ARCHITECTURE overlay z-scale
  table + cull mount; USER_GUIDE true-up; CHANGELOG).

**Fix found by verification (orchestrator, on main, 23a9aa2):** the wave-1 editable guard used
keymap's isEditableTarget, whose shortcut-boundary selector counts [role=dialog]/[role=listbox] as
editable — matching cull's own self-focused root and filmstrip, so EVERY cull key died. Caught by the
e2e lane's real-keyboard run (synthetic dispatch masked it — event.target was document, not the
focused overlay). New strict `isTextEntryTarget` (form fields + contenteditable only) guards the cull
key model; keymap.ts export documented.

**State after IMP10:** 213 test files / 2,839 unit tests green; typecheck/build clean; bundle
396.60 / 712.52 kB gzip (vs 420/720 — the whole polish round cost ~1.2/2 kB; total headroom now
~7.5 kB, next runtime-code round needs the owner's budget call); hosted:check + docs:check green;
Playwright **29/29**. Orchestrator before/after visual passes confirmed every tour finding landed
(cull lightbox opaque full-bleed with legend + filmstrip badges; toolbar scoped + pruned; detail
documents-first with collapsible notes; Start deduped/balanced; keymap gated).

**Verify learnings:** a self-focused overlay that IS a dialog/listbox must NOT reuse
isEditableTarget for its own key guard (role-based boundary selectors match the overlay itself) —
use isTextEntryTarget; real-keyboard e2e caught this where synthetic window-dispatch could not
(third instance of the synthetic-input blind spot: pointer capture, drop bubble-through, now
focused-element key targeting).

**Automation provider boundary (post-IMP10):** Browser automation is now deterministic and provider-free: it never
accepts provider credentials or sends pixels, projects, or image context to a provider. Live OpenAI planning runs only
through the external Node CLI after explicit `--live --allow-remote-content` consent, and returns validated Agent
Command JSON for local review. Standalone CSP permits only same-origin connections; hosted CSP adds only the hosted
control-plane endpoints. Build privacy inspection and generated-artifact parity are CI gates.

**Judge-rejected (recorded reasons, not started):** dirty-close save-to-project option (save-flow
redesign); roving arrows for all hub grids (L, new interaction model); panel-primitive consolidation
(out of scope); mechanical shadow sweep (legit per-context variance); ingest skip-details dialog
(budget); default-open sample-tour disclosure (cross-lane state); PM-ifying sample-tour copy (tour is
an editing demo; S4 CTA covers the funnel); merging grid filter INTO header search (different
behaviors); Radix-Dialog cull conversion (deliberate non-Radix architecture).

## IMP11 — Legible Agent Runs: harness & UI parity with coding agents (2026-08-03)  ✅

**Goal:** close the legibility/steerability gap between the Agent Run harness and best-in-class coding
agents (streaming, visible narration, preview-before-apply, self-verification, real trust graduation,
run history) without relaxing any consent/witness/receipt safety machinery. Design assessment → 7
features → 3 waves (6 parallel wave-1 lanes in `.claude/worktrees/imp11-{a–f}`, solo wave-2
integration lane `g`, wave-3 e2e/docs lanes `h`/`i`). Zero merge conflicts across 9 lanes / 16 agents.

**Shipped (all behind `__LOCAL_AGENT_RUNS__`; ADRs 0009/0010 landed first per session-hygiene rule):**
- ✅ **ADR 0009 wire additions** — sanitized 280-char display-only `intent` ("Agent says"), opaque
  ≤1 KiB `expectation`, consented 500-char operator-feedback turns; narration rejected inside
  executable args; receipt-redaction proven at every level (`agentRunProtocol/ProviderTurn/
  ExecutionPolicy/Conversation`, companion tests).
- ✅ **Bounded NDJSON streaming** — closed 64-event grammar (status/intent-delta/proposal/terminal),
  malformed streams fail closed into sent-or-may-have-been-sent; blocking JSON remains fallback.
- ✅ **Visual diff** — alpha-aware changed-pixel mask + heatmap rasters (`agentCheckpointDiffImage`,
  `canvasPort.checkpointDiffImage`) and `AgentDiffViewer` (side-by-side/wipe/onion/heatmap, keyboard
  wipe, humanized parameter-delta captions) replacing the static two-up in result reviews.
- ✅ **Outcome assertions** — closed expectation grammar over the existing inspection/diff metric
  vocabulary + zero-authority evaluator (`agentOutcomeAssertion`); advisory Matched/Did-not-match/
  Not-verifiable badges; failed expectation on a milestone-deferred mutation auto-undoes through the
  checked path and surfaces for attention.
- ✅ **Preview-before-apply + strength variants** — `proposalPreviewCoordinator` renders uncommitted
  disposable-branch previews for the closed non-destructive families; 50/100/150% variants via the
  contact-sheet surface; selection only swaps the reviewed proposal (goal proofs unchanged —
  a scaled value that no longer proves against the goal text is rejected fail-closed at Approve).
- ✅ **ADR 0010 session operation allowlists** — session/document-scoped grants for exactly two
  non-destructive classes make the trust dial's Review-At-Milestones reachable; per-mutation
  checkpoints/witnesses unchanged; batched Keep/Undo milestone review; destructive/selection/
  spatial/export always review-every-change; grants never persisted, never in receipts.
- ✅ **Run history + telemetry** — `gimpshop-agent-run-history` IndexedDB (LRU 50, redacted receipt +
  local-only goal text, delete/clear), `AgentRunHistoryPanel` with Use-as-New-Goal (drafts only);
  live budget meter (turns/edits/observations/elapsed) + provider-latency in journal view; no cost claims.
- ✅ **Steering without teardown** — Reject-with-feedback rides an ordinary consented turn; teardown
  action renamed **Start Over**; segment-consent disclosure names the typed-feedback clause.
- ✅ **Wave 3** — +9 real-browser agent-run specs (43 passing, mocked companion, real clicks/keys);
  AUTOMATION/ARCHITECTURE/CAPABILITY_MATRIX/CHANGELOG updated; manifests regenerated.

**Real-browser defects caught by the e2e lane and fixed on main (invisible to jsdom):** (1) preview's
transient reverted branch tripped the document-identity watcher and cleared the live run — fixed with
a workspace-owned transient-branch suppression ref + fail-closed post-settle identity recheck;
(2) diff-viewer arrow keys leaked to the canvas nudge handler — fixed by adding the
`data-automation-workspace-host` keyboard boundary to the Agent Run root section. Both former
`test.fixme` contract specs now run.

**Bundle budget (pre-existing, ⚠️ owner call — resolved by IMP13 below):** `check-bundle-budget.ts` fails on main —
but the overage predates this session: at `6b087f7` (pre-session baseline) entry was already
457.87/420 kB and total 937.02/720 kB gzip. The inherited commit `0524193` added ~1.4 kB and the
entire IMP11 round added ~1.0 kB (entry 460.14, total 939.42) — `__LOCAL_AGENT_RUNS__` flag-gating
held; IMP11 is not the driver. The ~220 kB total overage comes from earlier feature commits
(`4a7e6ec` era). Owner decision required: raise the budget constants with justification, or schedule
a chunk-splitting round (the op-registry chunk split deferred in IMP5 is the standing candidate).

**Quality pass (2026-08-04, ✅):** five-reviewer /simplify sweep (reuse/simplification/efficiency/
altitude/tests) over the round diff → ~45 findings applied across 3 fix lanes, all behavior-preserving
and fingerprint-pinned (digest domains proven byte-identical before/after the hoist). Highlights: the
response-correlation digest now lives once in the protocol; run-boundary/preview ladders extracted;
the transient-branch suppression ref replaced by the store's `automationDocumentIsolationActive`
predicate (now also covers the candidate path); nudge guard honors `defaultPrevented`; receipt builds
memoized off the stream/tick render path; unused mask raster opt-in; decode-free LRU eviction; shared
`agentProposalHumanization`; ~160 lines of test boilerplate consolidated + boundary tests added.
Deferred with a task chip: consolidating the triplicated IndexedDB envelope (cross-subsystem).
Post-pass state: 479 test files / 5,813 tests, 76+45 Playwright, build green.

**Known deliberate limits (owner calls for a later round):** diff-metric-only expectations read
Not-verifiable on the immediate result card (result review does not consume the one-use
checkpoint-diff wire capability); non-100% strength variants of goal-bound values are rejected at
Approve by the literal goal proof (would need copy nudging a goal edit); streaming is transport-only
legibility (live-evaluation turns stay blocking).

## IMP12 — Agent-harness friction reduction (2026-08-04)  ✅

**Goal:** reduce the friction of working *on* the agent harness — duplicated command registries,
accidental bridge lifecycle, title-inferred command semantics, sleep-and-scrape agent snippets, and a
6,758-line workspace component. Five plans across three worktree lanes (`harness-abc` serial A→B→C,
`harness-d`, `harness-e` + follow-on `harness-e2`). One predicted merge conflict (`AutomationBridge.tsx`,
lane D vs lanes A+B), resolved by re-applying lane D's five semantic edits onto the new structure rather
than taking either side of the interleaved text.

**Shipped:**
- ✅ **A — single-source command manifest.** `src/lib/automation/recipe/commandManifest.ts` is now the
  sole source for the transport surface. Derived from it: `AUTOMATION_BROWSER_API_METHODS`,
  `AUTOMATION_EVENT_COMMANDS`, the runtime dispatch (a table replacing a 25-branch `if/else`), and
  `parseAutomationCommand`'s payload switch. The bridge health check is now **identity-based**, not
  count-based. The TS interface and capability prose stay hand-written but are compile-locked. A
  *seventh* duplicate was found in `AutomationPanel.tsx` and locked the same way. The four orphaned
  project commands (`listProjects`, `createProject`, `updateProjectMetadata`, `getProjectAnalytics`)
  gained full three-transport coverage; `listRecentFiles`/`openProjectDocument` are now **explicitly**
  declared window-API-only (they need transient user activation for file handles).
- ✅ **B — stable bridge facade.** `window.gimpshopAutomation` is installed **once** with a stable
  identity; logic lives in a swappable instance behind it. Effect 1 rebuilds the instance on dependency
  change; effect 2 installs the global, manifest element, ready attribute, and listener once. The
  listener reads the current instance per event. Both undeclared captures (`actions`, and
  `submitProjectBatch`, which the accidental `useAutomationRuntime` memo coupling never covered) are now
  declared. Readiness is a closed enum exposed as a **getter** (a method would register as undeclared
  window-API drift). `EditorCommandRegistry` became a token-keyed stack whose `registerCommands` returns
  `release()`, killing the identity-guard foot-gun; `listEditorCommands` additively reports
  `catalogState` + `surfaceScope`. **Hub scoping unchanged** (375 commands in both modes, verified live).
  New `AutomationBridge.test.tsx` (16 tests) closes the "no test ever mounted the bridge" gap.
- ✅ **C — declared command metadata.** `editorCommandCatalogPin.ts` pins **376 commands** (id, group,
  title, sideEffect, gates), derived by rendering the real MenuBar — not transcribed. All 61
  destructive/external commands now declare their class at the definition site; `requiresConfirmation`
  is an exhaustive closed-enum switch; a guard test fails if any gated command reaches its gate by
  inference alone. All eight `stableCommandTitle` special cases retired with ids proven byte-identical.
- ✅ **D — return-value agent kit.** All four emitted 50 ms sleeps removed with **nothing** in their
  place: snippets read results from the resolved value via an additive `browserRun` payload instead of
  scraping panel DOM. Kit generation now **rejects** a bare `setTimeout` sleep or bridge access without
  awaiting readiness. Readiness is three MutationObserver helpers (15 s bounded, resolve-if-ready).
  Every e2e sleep became a condition wait; the 1100 ms mirror now imports
  `AGENT_RUN_DISPATCH_MIN_INTERVAL_MS` and waits only the interval remainder.
- ✅ **E — workspace decomposition (2 passes).** `AgentRunWorkspace.tsx` **6,758 → 5,325 lines** (−21%)
  across 14 new `runWorkspace/` modules. All 15 focus-only refs and all 7 `requestAnimationFrame` focus
  closures replaced by a unit-tested focus registry (closed target union; `focus.bind/now/peek/
  afterFrame`). Every extraction verified verbatim by script. `AgentSaysLiveStream`'s ref-published
  delta subscription and `ElapsedMeter`'s own interval preserved.

**Real defects found and fixed:**
- **`Sort Saved Palette by Hue` was ungated.** It calls `persistSavedColors()` — permanently reorders
  the user's palette in localStorage with no undo entry — but inferred as `reversible-edit` because its
  title says "Sort", so an agent could rewrite the saved palette without `confirmed: true`. Every
  sibling of that store is gated. **Now `external`; this is the round's one added confirmation
  requirement.** Nine further misclassifications fixed with no gate change (layer visibility toggles and
  Fit-layer/text commands claiming `view` while bumping document revision; `Close Document` `external` →
  `destructive`).
- **`openai-mock-ai-edit-smoke.js` always reported `ok: false` on successful runs.** It asserted a tool
  name (`gimpshop_apply_photo_action`) the mock responder never emits — responses go through the generic
  `gimpshop_invoke_tool` dispatcher. Predates IMP12; only visible once snippet output could be trusted.

**Post-IMP12 state:** 485 vitest files / **5,893 tests**, agent Playwright **69 passed** (baseline
parity), default Playwright **85/87** (up from 76/87 — see the canvas-gateway fix below), build green,
`automation:check` + `automation:artifacts:check` + `docs:check` green. Bundle unchanged
(entry 460.49 kB / total 939.62 kB gzip) — the pre-existing owner-acknowledged overage is untouched.

**Default-suite investigation (prompted by IMP12, causes all predating it):** the 11 long-standing
failures had three unrelated causes, and the suspected `7f99406` IndexedDB-envelope refactor was
**exonerated** — failure sets at its parent `e622687` and at `7f99406` are byte-identical.
- ✅ **Real product regression, from `8e03623` (2026-07-31 canvas extraction)** — 4 failures.
  `useAgentCanvasGateway` registered **one** Proxy authority for CanvasView's lifetime. Its property
  reads are live, so automation and `getStatus()` stayed correct, but **React context propagates by
  identity**, so `useCanvasActions()` consumers were never notified of tab-state changes and
  `DocumentTabStrip` froze mid-transition — tabs stuck `disabled`, pending titles, `0 KB` retained.
  Before the extraction, a fresh object was published on every derived change. Fixed by publishing a
  fresh authority via `useMemo` keyed on the derived tab/render state; command churn still does not
  republish, so the "one registered authority across rerenders" contract holds.
- ✅ **Stale test fixture, from `4a7e6ec`** — 5 `automation-jobs` failures. The spec pinned
  `indexedDB.open("gimpshop-automation-jobs", 3)` one day before `AUTOMATION_JOBS_DB_VERSION` went
  3→4, so the fixture lost a boot race with `VersionError`. Fixtures now attach to whatever version
  the app created. (The "V3" in `seedV3Jobs` means the job envelope, not the schema.)
- ✅ **`canvasArtifact` presentation race, introduced by IMP12's own Plan D** — caught by this suite.
  Plan D replaced `settleRender`'s 350 ms sleep with DOM condition waits (rAF, fonts, finite CSS
  animations), which prove the DOM is settled but **not that the WebGL canvas has presented**. The
  sleep had covered that incidentally. `canvasArtifact` now re-captures until the composited crop is
  byte-identical across consecutive frames — the signal that actually covers presentation. Restoring
  a sleep would have reintroduced exactly the friction Plan D removed.

**⚠️ Open owner calls (all three resolved same-day in IMP12.1 below):**
- **`editor.window.reset-workspace` infers `view`** but calls `persistPanelDockWidth` /
  `persistPanelLayout` / `resetPanelDockAuxiliaryPrefs`, irreversibly discarding workspace
  customization across reloads. Its only agent gate is `requiresInput: true`, so `allowUi: true`
  reaches it without `confirmed`. Left as-is deliberately: every other Window/View panel command
  persists layout the same way, so promoting only this one is inconsistent — the whole class needs a
  decision.
- **Two `ai-treatment` specs have never been green** (`:5016`, `:5342`). They assert copy that has
  never existed in `src` at any commit (`"approved selected target"` vs the rendered `"Approved AI
  treatment job queued."`; `/Outcome: 1 processed/` vs `"Succeeded: 1 processed"`). Fixing them is a
  product-copy decision, so the assertions were left untouched. This is the whole of the remaining
  default-suite redness: **85/87**.
- **`src/ui/automation` tests are order-dependent flakes.** A rotating subset
  (`ProcedureSkillLibraryPanel`, `ReviewedProcedureWorkspaceV3.outcome`, `ReviewedProcedureWorkspace`,
  `spatialTreatmentV3`) times out under load and passes in isolation; `ProcedureSkillLibraryPanel`
  fails even under `--no-file-parallelism` at some orderings, so a single green serial run is **not**
  proof of health. Reproduces at baseline — pre-existing pollution, not an IMP12 regression.

**Deliberately not done:** the `run` turn loop (~1,200 lines) and `executeProposal` (~600 lines) remain
in `AgentRunWorkspace.tsx` — splitting them needs a coordinator in `src/app` and a real state contract;
both passes independently reached that conclusion. `readiness` is not declared in the command manifest
or `docs/AUTOMATION.md` (would force an artifacts regeneration mid-round). Three declared-but-unused
bindings (`AgentTrustDial`, `documentTabs`, `activeTabId`) left in place — dropping the store
subscriptions would change re-render behavior; invisible to `tsc` because `noUnusedLocals` is off.

**Process learnings:** (1) a lane that restructures a file and a lane that edits it produce *interleaved*
textual conflicts git aligns wrongly — resolve by re-applying the smaller lane's semantic edits onto the
new structure, never by untangling hunks; (2) Playwright's `webServer` is `npm run dev`, so **editing the
tree while the suite runs lets HMR reload mid-suite** and manufactures phantom failures — one lane
correctly discarded a contaminated baseline; (3) agents reporting "known flake" must reproduce it at
baseline before the claim is trustworthy — one lane's flake report proved unreproducible on its own
commit, another's proved genuine order-dependent pollution; (4) **worktrees must not share
`node_modules` by symlink while agents run dev servers concurrently** — they share
`node_modules/.vite/deps`, and one server re-optimizing hands in-flight pages a second React instance,
killing the app at boot with `Cannot read properties of null (reading 'useRef')` and failing an entire
run at ~10 s per test. Clone instead: `cp -Rc` on APFS takes ~2 s; (5) replacing a sleep is only safe
once you know **which** signal the sleep stood in for — the `canvasArtifact` regression above passed
every DOM-level condition wait while the canvas itself was still a frame behind.

## IMP12.1 — Closeout of the IMP12 owner calls (2026-08-04)  ✅

**`editor.window.reset-workspace` → declared `sideEffect: 'destructive'`.** The class rule that
resolves the inconsistency: **incremental** layout persistence (panel toggles, dock width — each
trivially re-toggleable) stays `view`; **wholesale discard of persisted preferences** declares
`destructive` at the definition site. Reset Workspace is the only command in the wholesale class
(`reset-layer-transform` is undo-tracked and correctly `reversible-edit`). Automation gating now
matches the confirm dialog the UI already showed; this is the round's only pin change
(`requiresConfirmation: false → true`).

**The two never-green `ai-treatment` specs were spec-invented copy, not a product decision.** The
polls expected an `Outcome:` prefix where `automationJobsViewModel.ts` has always rendered
`` `${statusLabel}:` `` (the unit suite even pins `Succeeded:`), and `"approved selected target"`
where the workspace announces `"Approved AI treatment job queued."`. Both specs aligned to the real
copy — asserting `Succeeded:` is *stronger* than the original intent (verdict + metrics). Spec
`:5016` had both defects stacked, which is why it stayed red after the first fix. Default suite:
**87/87** for the first time in the file's history.

**The "order-dependent pollution" was neither order-dependent nor pollution.** Ten seeded shuffle
runs of `src/ui/automation` showed exactly-one-file failures rotating across seeds — the signature of
**worker-contention timing**, not shared state (the forks pool isolates files; nothing leaks). Three
distinct mechanisms, all in tests, none in products:
1. **Disabled-click swallow** (`LocalRegionSuggestionPanel`, `ReviewedProcedureWorkspaceV3.outcome`):
   controls render `disabled={busy || …}` while an async flow's tail work settles; `findBy*` proves
   presence, not actionability, and userEvent silently no-ops on disabled elements. On a starved
   worker the click lands inside the busy window → "spy called 0 times" at any timeout. In V3 the
   primary action's *label* flips to "Accept Final Result" one commit before `canRun` goes true.
   Fix: `clickWhenEnabled` helpers — wait `disabled === false` before every busy-gated click (the
   file's own `makePreparedRequest` already did this for one button; the discipline is now uniform).
2. **aria-hidden spurious pass** (`ProcedureSkillLibraryPanel`): while the Radix confirm dialog is
   open it aria-hides the panel, so `queryByRole("Load for Review") → null` passed *before* the
   async delete landed, and the next synchronous assert raced it. Fix: wait on the terminal message
   (ByText ignores `aria-hidden`), then assert the list state.
3. **1 s `waitFor` ceiling**: testing-library's default `asyncUtilTimeout` expires under contention
   even for healthy waits. Raised to 5 s in `src/test/setup.ts` — free when green (`waitFor` resolves
   on condition), headroom when starved; vitest's 30 s testTimeout still bounds real hangs.

Verified: 10/10 seeded shuffle runs green (previously 6/6 red with rotating victims). Learning for
the flake catalog: **"passes alone, fails in the suite" does not imply shared state** — on an
isolated pool the remaining suspects are deadlines and actionability windows, and a DOM dump showing
a still-open dialog or a disabled control names the mechanism directly.

## IMP13 — Bundle-budget round (2026-08-04)  ✅ (A ✅ · B ✅ · C ✅ · D ✅)

**Trigger:** the last remaining red gate on `main`. `check-bundle-budget.ts` fails at entry
463.67/420.00 kB gzip and total 942.99/720.00 kB — the standing owner call recorded in the IMP12
section above.

**Finding that scoped the round:** a sourcemap breakdown of the entry chunk says the IMP5
op-registry split — the candidate PLAN.md has carried since IMP5 — is *not* the driver. Grouping
`dist/assets/index-*.js.map` sources by directory (raw bytes): `src/lib/automation` **1189.2 kB**,
`src/ui/canvas` 586.5 kB, `src/ui/panels` 377.8 kB, `src/engine/ops` 70.9 kB. The two largest
occupants are code that never runs on the screen the app actually boots to.

**Lanes** (specs committed under `.codex/`, one worktree each):
- ✅ **A — `imp13-a-automation-unpin.md`.** 68 files of `src/lib/automation` sat in entry because
  `AppShell` statically mounts `AutomationBridge` + `AutomationJobCoordinatorProvider`. The UI half
  already splits (`ProjectAutomationWorkspace` is its own 122 kB chunk); the library under it does
  not follow. **Result: entry 463.67 → 361.82 kB gzip, from 43.66 kB over budget to 58 kB under it;
  `src/lib/automation` in entry 1189.2 → 328.9 kB raw.** Both mounts moved into a lazy
  `AutomationRoot`, so the coordinator's context object, publication channel, and hook moved to an
  entry-safe `automationJobCoordinatorStore` (context for consumers inside the provider, channel for
  those outside). Total rose 942.99 → 949.11 kB on splitting overhead — Lane B's target.

  Two spec claims proved wrong in implementation and are corrected in the spec file: (1) e2e does
  **not** read `window.gimpshopAutomation` without polling — every path is gated by an `expect.poll`,
  and the eager-shim design the spec called for was impossible anyway because the API has a
  synchronous surface; (2) the missing-coordinator hazard was not the lazily-published global but
  `AutomationWorkspaceHost`, the one consumer that mounts at boot rather than on user action. It
  raced `AutomationRoot`, threw, and took the tree down through `AppErrorBoundary` — which is *why*
  the global never appeared. **Caught by `scripts/ai-treatment-run.test.ts`, not by either Playwright
  project**: a CLI runner was the only caller exercising a cold boot without a UI wait. Worth
  remembering that the e2e suites are not the whole caller surface.
- ✅ **B — `imp13-b-editor-behind-hub.md`.** Since IMP8 `hubOpen` initialises `true` and gates the
  entire editor out of the first paint, yet it is all statically imported. **Result: entry
  361.96 → 269.05 kB gzip (−92.9); total 949.26 → 953.51 kB on splitting overhead (31 chunks).**

  **The spec's suggested boundary was infeasible and the deviation is recorded in the spec file:**
  `ProjectHub` renders *inside* `CanvasView` (a full-bleed sibling of the always-mounted canvas,
  wired to ~14 `useDocumentIO`/tab callbacks and a hidden file input that needs user activation), so
  "one `EditorSurface` holding chrome + canvas" would have moved the hub's own host behind the
  boundary it was meant to render without. The boundary drawn instead: an `EditorChrome` barrel
  (`Toolbar`, `ToolOptionsBar`, `StatusBar`, `DocumentTabStrip`, `PanelDock` + the whole panel
  graph — every component `AppShell` already gates on `!hubOpen`) as one lazy chunk with an idle
  prefetch; `ExportDialog` mounts on first open; MenuBar's `recipes.ts` pull (105 kB, the pack-copy/
  LLM-prompt callbacks' only data) became dynamic imports inside the callbacks. `CanvasView` and the
  engine stay in entry deliberately — they host the hub and own the GL lifecycle (constraint #2).
  Verified on the built output: chrome chunk fetched at t=161 ms via idle callback (entry t=14,
  `AutomationRoot` t=29); doc → hub → doc and zen round-trips keep the same canvas element and the
  same un-lost WebGL2 context; export chunk loads only on first open; console clean.

  Two e2e findings, both instructive: (1) `hosted-access.spec.ts` failed **on clean main too** —
  it boots outside `openFreshEditor`'s bridge gate and `getStatus` throws through `expect.poll`
  (which does not retry throws), a latent Lane A race. Fixed by gating in `openLayeredSample`.
  (2) The first version of that gate polled *after* the click and cost **1.4 m → 3.3 m per agent
  file run** (~6 s × 17 serial specs: evaluate round-trips queueing behind document-open work plus
  poll backoff) — and that load shift alone flaked the drift-sensitive `reviewed-procedure-v3:1115`.
  Isolated by a three-way stash A/B (main / chrome-lazy only / chrome-lazy + gate). Gate moved
  before the click, where the hub is idle: file run back to 1.4 m. Rule worth keeping: **in a
  serial suite, a "cheap" poll inserted into a saturated window is not cheap — gate on quiet
  ground, before the action that loads the main thread.**
- ✅ **C — `imp13-c-retinex-surround.md`.** Closed the PT-phase deferral at line ~3954 (Gaussian
  surround blurred transparent RGB) via normalised convolution with an opaque fast path.
  Independent of A/B/D. Opaque 4000×3000 stays 2868 ms vs 2877 ms baseline (noise) and byte-identical
  under a pinned test; the alpha path costs 1.28× (3499 vs 2738 ms) for one extra blur per scale,
  after hoisting the channel-independent weight blur out of the per-channel loop.
- ✅ **D — `imp13-d-budget-reconciliation.md`.** Serial closeout. Final measurement (script units,
  kB = 1000): **entry 269.05 kB gzip · boot-critical 455.46 kB (entry + 4 modulepreloads:
  vendor 67.10, editor-core 76.78, radix 32.33, icons 10.22) · total 953.51 kB across 31 chunks.**
  Constants reconciled in `scripts/check-bundle-budget.ts`, each with an inline justification:
  - **entry 420 → 340 kB** (~26% above measured). Lowered so the A+B win cannot silently erode —
    the 420 fence was sized for the pre-split monolith.
  - **boot 520 kB — new gate.** "Total JavaScript" stopped describing boot cost the moment the app
    got real chunk boundaries; the figure a user actually waits for is the entry `<script>` plus
    every `modulepreload`. Implemented as a real gate, not a comment (spec item 2c).
  - **total 720 → 1050 kB — the honest raise.** A and B proved splitting moves bytes but cannot
    shrink their sum (943 → 954 across both lanes). 953 kB is what the shipped feature set weighs;
    the boot cost the 720 figure was really guarding is now guarded directly and more tightly.
    TOTAL remains only to catch runaway dependency growth.
  - **Shape guard** (spec item 6, implemented): the entry sourcemap must not contain sources under
    `provider/`, `procedure/`, `project/`, `recipe/recipes.`, or `src/ui/panels/`. Byte budgets
    can't see a single careless import re-pinning a split graph under the cap. First dry run
    caught its own author: a blanket `src/lib/automation/` ban contradicted Lane A's shipped shape
    (18 `agent/core/spatial` files legitimately serve canvas ops from entry) — the guard bans the
    evicted graphs, not the directory.
  **The round's verdict, stated plainly: solved for boot, relocated for total — deliberately.**
  The user-facing problem (a 463 kB entry chunk for a screen that renders none of it) is solved,
  −42% and fenced. The total overage was never a user-facing cost; it is now priced honestly
  instead of standing as a permanently red gate nobody acted on. Gate green on `main` for the
  first time since before IMP11. Verified: budget script green, 12/12 script tests (5,899 total),
  typecheck/build, automation + docs checks; Playwright 87/87 + 69/69 ran green on this tree at
  Lane B's commit and Lane D touches no served code.

**Ordering:** A ∥ C, then B (rebased on A — both touch `AppShell.tsx`, A owns its import/provider
region and `vite.config.ts`, B owns its render body), then D.

## IMP14 — Feature-backlog round (planned 2026-08-04, landed 2026-08-04)  ✅ (A ✅ · B ✅ · C ✅ · D ✅ · E ✅ no-ship)

**Trigger:** owner asked to plan the whole standing feature backlog, and authorized amending the
no-WASM guardrail "if it improves the project".

**Re-verification before planning (the backlog is from IMP2/IMP3, six rounds old).** Every item
was re-checked against `main` rather than trusted:
- ❌ **Tile-based paint undo snapshots — already shipped, removed from the backlog.**
  `useCanvasInteraction.ts:1069-1107` captures before/after tiles over the stroke's dirty rects
  via `bridge.captureDrawableTiles` and restores through `restoreDrawableTilesChecked`. The
  backlog entry outlived its implementation.
- ⚠️ **Copy-clipboard scale is smaller than recorded.** `encode.ts` already carries a `scale`
  option (used by the Export dialog's size targets); the two `CanvasView` clipboard paths simply
  never pass it. Demoted from a feature to a wiring chunk inside Lane D.
- ✅ Confirmed genuinely absent: wand tolerance preview (wand computes only on click), layers
  multi-select (store has `activeLayerId` only), BMP + PDF (`ExportFormat` is
  png/jpeg/webp/avif/tiff), export copyright metadata (no exif/iptc/xmp anywhere in `src/lib`),
  radial-N symmetry (`symmetry.ts` says so in its own doc comment), Color erase (absent from the
  64-entry `blendModes.ts`, though `GIMP_ALGORITHMS.md:325` already lists its composite spaces).

**WASM decision (owner-authorized, deliberately narrow).** A general lift of the guardrail does
not improve the project: the GPU owns compositing and filters, and the CPU ops are typed-array hot
paths with no profile showing pain — porting them would buy little and tax every handoff with a
second toolchain. One item is genuinely blocked by it: **RAW ingest**, which has no viable pure-JS
path and directly serves the PM-first positioning. So the amendment is scoped to *decoding formats
the browser cannot decode natively*, lazy-loaded, from a **prebuilt artifact** (no Rust/C toolchain
in the repo's build). ADR 0011 lands before any of it. Rejected in the same breath, so the
amendment is not read as an opening: porting existing CPU ops to WASM.

**Lanes** (specs committed under `.codex/`, one worktree each):
- ✅ **A — `imp14-a-export-formats.md`** (2026-08-04, commits `8fcab92`/`476021b`/`4ba9c41`).
  BMP 24-bit matte-flattened; dependency-free PDF 1.7 with `/SMask` alpha + single-pass
  `/DCTDecode` matte path (qpdf + Ghostscript clean); metadata as PNG `iTXt` / JPEG XMP APP1 /
  TIFF 315+33432+XMP-700 / PDF `/Info`, fail-closed limits, human-export-only (automation's
  `ExportRequest` unchanged). Three dated DEVIATIONs in the spec (preset/summary/filename seams,
  no pre-encoded JPEG source exists, `EncodeOptions` naming). Codex ran the full gate set (5,940
  vitest + 87 e2e green); orchestrator re-verified typecheck/build/export-suite/docs/automation.
  BMP → PDF → copyright metadata, serial (all three touch
  `encode.ts` + `ExportDialog.tsx`). All pure TS byte assembly on the `tiff.ts`/PackBits pattern —
  **PDF needs no dependency and no WASM**. Metadata is scoped to author/copyright/description with
  no location or camera data (privacy posture), and formats that cannot carry it must say so
  rather than silently dropping typed input.
- ✅ **B — `imp14-b-tools.md`** (2026-08-04, commits `eee9127`/`05d5b68`). Wand preview:
  trailing-rAF + in-flight skip, presentation-only seam in `CanvasView` (marching-ants renderer is
  private there — recorded DEVIATION), honors sample-merged/contiguous/feather, measured worst
  case 589.7 ms cold at 4000×3000 (8-way checkerboard); toggle is session-state like every other
  tool option. Radial symmetry: 2–16 segments, rotations-only or mirrored mandala, one History
  command per stroke, 21 new math tests + real-pointer raster/undo verification. Codex gates:
  5,960 vitest, 89/89 e2e, 69/69 agent-run; orchestrator re-verified
  typecheck/build/tools-suite/docs. Wand tolerance preview → radial-N symmetry (both touch
  `ToolOptionsBar.tsx`). The preview's risk is perf (flood fill on hover: trailing rAF, in-flight
  skip, measured worst case at 4000×3000) and model purity (presentation only — never touches
  `document.selection` or history).
- ✅ **C — `imp14-c-color-erase.md`** (2026-08-04, commits `365d18e`/`12b70ad`). Formula section
  landed first (linear straight-alpha, ε=1e-6 clamp, all degenerate cases, sourced from GIMP's
  colorerase blend + subtractive compositor); one Default-only `BLEND_F.COLOR_ERASE` entry, early
  family-independent shader branch; interchange verified lossy-with-warning (ORA
  `blend-mode-fallback`, PSD exported-Normal) with regression tests; counts synced to 61 modes
  (40+21) everywhere `check-docs` asserts. Permanent WebGL canary
  (`color-erase.editor-canary.spec.ts`) proves color/transparency/mask/opacity in-browser —
  re-run green by the orchestrator alongside typecheck/build/82 blend+interchange tests/docs.
  Fully isolated. Writes the missing `GIMP_ALGORITHMS.md`
  formula section **first**, then one family-independent registry entry + shader branch modelled
  on `erase` (no legacy twin). Dropdown, `.gimpshop`, and interchange mapping derive from the
  registry; the "exported as Normal" warning path must cover it.
- ✅ **D — `imp14-d-layer-multiselect.md`** (2026-08-04; D2 commit `a61a1ff`, D1 commit
  `ec03d03`). D2 landed first and preserves the native clipboard commands
  while adding consistent 75%/50%/25% subcommands for both flattened composite and Cut Pixels
  PNGs. Each action validates the exact rounded scaled target and names a non-native scale in its
  success toast. The dated spec DEVIATION records the remaining producer constraint honestly:
  both compositor paths and the shared encoder still require a source-sized CPU readback, so a
  source above the RGBA8 cap cannot yet succeed merely because its target would fit.

  D1 keeps `activeLayerId` and adds a canonical selected-ID set beside it; every nonempty document
  has an active selected member. One aggregate document/resource command owns each batch action,
  and direct tests prove exact apply/Undo/Redo document, active-layer, and selection round trips.
  Delete, duplicate, visibility, lock, Group Selected Layers, native drag reorder, opacity, and
  compatible blend changes are set-aware. Rename, Merge Down, Ungroup, Move
  Up/Down/Top/Bottom, clipping/scope/masks/effects/styles/text/transforms/color labels, collapse,
  handoff, and Show Only This Layer remain explicitly single-target; Merge Down and Ungroup map a
  replaced active layer without dropping unrelated selected members. Property normalization
  writes every explicitly selected valid layer once. Structural normalization drops descendants
  already owned by a selected ancestor, preserves explicit clipping-run membership, and duplicates
  each root after its own subtree/full clipping-run anchor.

  The stable singular editor-command IDs retain active-only recipe behavior; additive plural IDs
  are pinned for the batch surface. The command manifest's existing generic
  `list/preview/run-editor-command` contract remains the single transport authority—no new
  selection or mutation verb was added—and both manifest and catalog-pin checks are green. The
  mounted canary uses real Shift-click, Meta-click, Ctrl+Space, Shift+Arrow, Radix-thumb keyboard
  opacity, and native multi-layer drag input; it also checks plural batch copy, mixed opacity,
  context preservation, and collapsed/filtered roving focus. The root integration necessarily
  touched the existing keymap boundary, Slider thumb semantics, completed-resource selection
  publication, Merge Down mapping, and session-isolation tests in addition to the lane-owned files.
  Touch/coarse-pointer selection, a non-drag batch-reorder UI, and a complete APG cell-navigation
  model were not part of the committed D1 scope; the existing Move buttons intentionally remain
  active-layer-only as the published command table states. Final tree: typecheck/build,
  automation + generated artifacts, docs, and catalog pin green; 490 Vitest files / 6,007 tests
  and 91/91 Playwright tests green, including the 14.8 s real-input D1 canary.
- ✅ **E — `imp14-e-raw-ingest.md`** (2026-08-04, commits `1a91c5d`/`91a482e`) — closed as the
  spec's explicitly permitted **licence-gated no-ship**. E0 (ADR 0011 + narrow AGENTS.md
  amendment: decoder-only WASM, lazy, prebuilt, no toolchain) landed first and alone. The
  candidate `@colorhythm/libraw-wasm@1.1.1` (MIT wrapper over LibRaw 0.22.1 under its CDDL-1.0
  option) **passed technical qualification** in an isolated spike — 325 kB gzip WASM, real
  Chromium Worker without COOP/COEP, DNG + CR2 preview-then-full RGB16 decode — but **failed
  distribution clearance**: its build appends substantive functions to LibRaw source without the
  CDDL §3.3 contributor notice, and the npm tarball omits that modified source form. Resumption
  gates (corrected upstream release or notice-corrected external rebuild with immutable
  source/binary provenance) are recorded in ADR 0011 — **owner call when a compliant artifact
  exists**. The independently safe E2 guard shipped anyway: `check-bundle-budget.ts` now measures
  every emitted `.wasm` raw+gzip against an exact path+SHA-256 allowlist (unknown/changed WASM
  fails regardless of size; `raw-wasm/` budget zero), the SW precache excludes any future
  `raw-wasm/` artifact (on-demand per ADR), and README/USER_GUIDE/CHANGELOG say plainly that RAW
  remains unsupported. Codex: 6,018 vitest green, both deploy workflows re-gate WASM;
  orchestrator re-verified typecheck/build/bundle+WASM gate/docs/341 scripts tests.

**Ordering:** A ∥ B ∥ C in parallel worktrees (no file overlap). D alone (it owns `editorStore`,
`LayersPanel`, `MenuBar`, and CanvasView's clipboard region). E last and independently gated —
E0 must survive review before E1/E2 are worth starting, and a well-argued "not worth shipping"
after E0 is an acceptable outcome.

**Still owner-gated, deliberately not planned here:** perspective/skew transform (the layer model
is offset/scale/rotation per AGENTS.md — extending it is a scope change on the same footing as the
WASM one, and was not authorized). *(Authorization granted 2026-08-05 — see IMP16 Lane D.)*

## IMP15 — Agent Run workbench round (landed 2026-08-04; section backfilled 2026-08-05)  ✅

**Goal:** deepen the Agent Run harness from "legible" (IMP11) to "workbench-grade": rollback,
replay, comparison, budgeting, a provider-free turn source, procedure capture, goal preflight,
keyboard operation, per-step explanations, and local analytics. Ten parallel lanes A–J in
`.claude`-managed worktrees, shared contract in `.codex/imp15-common.md` (specs committed first,
`660cce4`), merged serially into `imp15-agent-harness` and fast-forwarded onto `main` (`dad63e4`;
post-merge layout fix `b91f46c`). All behind `__LOCAL_AGENT_RUNS__`; every lane pairs a pure,
fail-closed projection module with a thin UI shell.

- ✅ **A — Run rollback** (`1bacf3b`): `agentRunRollback` proves a terminal run's committed
  mutations revert exactly via one native Undo per proven mutation, refusing on any
  identity/epoch/generation/revision/journal/history drift; two-step confirm control.
- ✅ **B — Run replay** (`67f2cb5`): `agentRunReplay` projects a stored receipt into a frozen
  film (one frame per journal entry, unknown codes refuse); scrubber dialog with keyboard nav,
  auto-advance off by default and withheld under reduced-motion.
- ✅ **C — Run compare** (`077e781`): `agentRunComparison` builds a direction-encoded A/B axis
  table over two history entries with deterministic LCS journal alignment and a `not-comparable`
  refusal path; sticky-axis compare dialog.
- ✅ **D — Budget HUD** (`f8429bf`): `agentRunBurndown` projects bounded burndown axes
  (integer basis-point math, closed pressure enum, pessimistic clamping); progressbar-role HUD
  replaces the text meter row.
- ✅ **E — Local planner** (`ef3d536`): deterministic observe→act→verify→complete turn source
  emitting real `AgentTurnResponseV1` envelopes with zero network calls, over a closed
  5-adjustment + 3-layer-property lexicon; run-source selector (50 new tests).
- ✅ **F — Procedure recorder** (`a5a1613`): accepted Interactive runs export as literal
  `agent-procedure-v3` documents (symbolic role-N targets only, closed 8-code refusal
  vocabulary); Download/Copy terminal card.
- ✅ **G — Goal composer** (`403bc13`): zero-network goal preflight classifier against the
  capability catalog; debounced admissibility badge, starter chips, recent-goals recall.
- ✅ **H — Keyboard a11y** (`b63af6f`): frozen Agent Run keymap + resolver (fails closed for
  text-entry/modal/IME/auto-repeat targets), Alt+K cheat sheet, always-mounted polite
  narration live region.
- ✅ **I — Step explanation** (`fe35846`): derived "Why this step?" card.
- ✅ **J — Insights dashboard** (`ed16e32`): DOM-free aggregation of the local history ledger
  (status distribution, per-tool outcomes, stop reasons, effort/latency stats, sparklines;
  refused entries counted, never repaired); collapsed-by-default panel in its own lazy chunk,
  hand-written SVG, no charting dependency.

**Working-agreement deviation, recorded deliberately:** the owner asked for parallel
implementation, so this round was implemented by a **Claude fleet** rather than by the serial Codex
handoffs `CLAUDE.md` prescribes. The specs are committed in the usual `.codex/` place, so any lane
remains Codex-handoffable.

**Verified absent before building** (this codebase is far more complete than it looks): whole-run
rollback, run replay, run comparison, budget burndown, a provider-free planner, a run→procedure
recorder, goal preflight, a surface keymap, a derived step explanation, and history aggregation.
The ADR 0009 expectation *grammar* was checked and found **already shipped**
(`agentOutcomeAssertion.ts`) — no lane was spent on it.

**Integration issues found and fixed after the merge** (both real, neither fixed by weakening a
test):
1. **First-screen regression** — the `b91f46c` layout fix above. Lanes E and G both inserted chrome
   between the goal box and "Prepare Exact Preview", pushing the primary action below the fold in
   the 390 × 720 drawer; the `agent-run.browser.spec.ts` first-screen canary caught it. The product
   rule is that nothing sits between the goal and the current next action, so both moved below it as
   collapsed disclosures, and `GoalComposerHelpers` was split out of `GoalComposer` to allow that.
2. **Cross-lane contradiction** (`6629e36`), found only by driving the merged tree in a browser.
   With no Gemini credential the run source correctly auto-selected the local planner, but typing
   "Brighten the photo" showed *"Not Specific Enough Yet"* while the planner's lexicon returned
   `matched`. The preflight (lane G) ranks capability **titles**; the planner (lane E) matches
   outcome **words**. The badge was talking people out of goals the default run source executes.
   `agentGoalPreflight.ts` now consults the lexicon before reporting `no-capability-match`, under a
   new `local-planner-match` reason mapped to `likely-supported`. The bridge is narrow — only a
   definite `matched` counts, so ambiguous and unsafe-shape goals refuse exactly as before — and two
   tests pin the cross-lane invariant.

**Verification.** 519 Vitest files / **6,616 tests** green (6,018 at IMP14 → **+598**); Playwright
**91/91** and agent-run **69/69** green; typecheck, build, `docs:check`, `automation:check`,
`automation:artifacts:check`, and `privacy:inspect:dist` green. Bundle gate green and
**byte-identical to baseline** — entry 272.19 / boot 462.32 / total 967.63 kB gzip — because Agent
Run is `serve`-only (`__LOCAL_AGENT_RUNS__` is `command === 'serve'`), so ~21.9k added lines ship
**zero bytes** to production.

**Live in-browser evidence (local planner, no credential).** With `automation:agent-companion` and
no Gemini key: the source auto-resolved to `Local planner (no provider, offline) · chosen
automatically`; the primary action read **"Ask Local Planner For A Proposal"**; consent copy was
local-specific; a proposal was produced with a **patched `window.fetch` recording zero calls**; and
the budget HUD, step-explanation disclosure, and the distinct local-planner block all rendered.
**Not established this way:** a complete multi-turn local run with a committed mutation — the
browser pane tore run state down under scripted input (the repo's recorded synthetic-input blind
spot). That path is covered by the 69/69 agent-run canaries and lane E's mounted end-to-end offline
test, not by a live operator demonstration.

**Merge ordering used:** J, B, C (history panel) → D (net deletion at the meter row) → E → G → I →
A → F → H. Conflicts were confined to the shared import block, one additive copy record, and one
hook-block adjacency; a targeted auto-resolver handled the import hunks and the rest were resolved
by hand with typecheck green at each step.

**Closeout note:** the `imp15-common.md` rule that lanes leave `PLAN.md`/`CHANGELOG.md`/`README.md`
to the orchestrator was honored, but the orchestrator pass did not run before IMP16 planning — the
lane list, the CHANGELOG entry, and the README test-count refresh were backfilled then. The
orchestrator's own notes (the deviation, verification, evidence, and integration-issue blocks above)
arrived afterwards on a stale branch and were folded into this section when that branch was rebased
onto IMP18; its duplicate IMP15 section and CHANGELOG bullet were dropped in favor of these. The
README count regenerates from the next full-suite run (IMP16 Lane A gate).

## IMP16 — Editor feature round: brushes, selection, transform, vector, photo merges (2026-08-05)  ✅ ALL SIX LANES

**Round closeout note:** mid-round owner directives reshaped execution — Codex was retired after
Lane B (Opus agents implemented C/F/D), Lanes C∥F∥D ran in parallel (F/D in worktrees, merged
serially with two trivial append conflicts and one dependency-array union), and test/server runs
were halted mid-Lane-C ("dont test anymore", "dont start servers either"; owner runs suites and
browser checks end-of-day). Final tree: typecheck + build green, pin/artifacts regenerated
(catalog 397 commands), bundle green at last measurement. **Owner's end-of-day checklist:**
(1) `npx vitest run` — expect the known-environmental set only (keymap ×4 / toolHints ×2 Cmd-vs-
Ctrl, presets `Storage`, Compositor.agentTextResource CRLF, sw-build, the prototype-pollution
serializer worker crash, agent-eval VITEST-set tests); (2) `npm run test:e2e` with fresh servers —
91-passing pre-round baseline plus ~7 new canaries (tonal brushes, brush tips, magnetic lasso,
Color Range, lens correction, exposure fusion, 2 perspective) — canaries from C/F/D were written
but have NEVER executed; selector drift is possible and fixable; (3) in-browser checks: Lens
Correction extremes + transparent layer + under selection (gpu-op-recipe Step 5), perspective
quad + mask + drop-shadow + clipping run + selection clip, null-quad visual byte-identity;
(4) `npm run docs:og-image` to refresh the stale social-card render; (5) `npm run test:e2e:agent-run`
needs the documented Windows workaround.

**Trigger:** owner asked for a plan covering all six recommended feature families and authorized
implementation — including the perspective/skew layer-model scope change IMP14 had left owner-gated
(authorization 2026-08-05; ADR 0012 lands first inside Lane D as chunk D0).

**Re-verification before planning** (six parallel research agents over the live tree; full reports
informed the specs): the originally-scoped "stroke stabilizer" **already shipped**
(`src/tools/paint/strokeSmoothing.ts` + `brushSmoothing`, wired into brush/pencil/eraser/clone/heal)
— Lane B re-scoped to custom image brush tips only. Also found and folded in: three declared tool
shortcuts that never fire (Clone `S`, Heal `J`, Liquify `Shift+L` — `TOOL_SHORTCUTS` and the Help
dialog document them but `toolForKey()` has no branches; Lane A fixes this), and creative
`lens-distortion`/`vignette`/`chromatic-aberration` ops that force the corrective op in Lane F to
take a distinct name and disambiguated synonyms.

**Lanes** (specs committed under `.codex/`, serial Codex handoffs in the main checkout, verify
between lanes; order A → B → C → F → D → E):
- ✅ **A — `imp16-a-tonal-brushes.md`** (2026-08-05, commits `48ea988` formulas-first /
  `7bb93de` implementation / `4376c00` gate fix). Shipped as specced: Dodge/Burn + Sponge as GPU
  coverage modes 3/4 (formulas applied in non-linear R'G'B' with linear↔sRGB conversion in-shader,
  native-precision, tile-diff undo preserved), Blur/Sharpen from pristine stroke-start pixels
  (`convolve.ts`), Smudge with a per-stroke pickup accumulator (`smudge.ts`), four ToolIds on
  O/Shift+O/U/Shift+U with the full silent-spot wiring, and the dead-shortcut fix (Clone S,
  Heal J, Liquify Shift+L now dispatch; keymap test extended to cover all 22 tools). One recorded
  DEVIATION: the pin-regeneration updater assumed LF and corrupted the CRLF pin on Windows —
  fixed to be line-ending-independent and fail-closed. Orchestrator found and fixed two more
  Windows-only gate bugs in `check-automation-artifacts.ts` (backslash sweep, unspawnable npm).
  Verified: typecheck/build green; targeted vitest green (only the known macOS-assuming Cmd/Ctrl
  platform failures on this Windows machine); automation:check, artifacts:check, docs:check
  green; bundle gate green (entry 276.30 / boot 466.87 / total 974.07 kB gzip); default
  Playwright **91 passed + 1 hosted-lease flake that passes in isolation**, including the new
  real-input tonal-brush canary (PSD fixture, real shortcuts, per-tool pixel assertions, exact
  Undo). Agent-run Playwright not run on this machine (known Windows webServer limitation).
  The Codex MCP session outlived a client-side 1800s abort and committed autonomously —
  timeout raised to 2 h for later lanes.
- ✅ **B — `imp16-b-brush-engine.md`** (2026-08-05, commits `365ffe9` core / `893c0a1` library+UI;
  the round's last Codex lane — owner directed mid-round that remaining lanes be implemented by
  Claude directly). Shipped: `brushTip.ts` pure stamping core (bilinear sampled grayscale tips,
  aspect-preserving footprint, UV rotation + follow-direction, pencil excluded), `stampDab` branch
  with a byte-identical analytic-path pin, persisted tip library (`brushTipLibrary.ts` +
  `brushTipSlice.ts` — two recorded DEVIATIONs: preset-slice separation matches reality, and Brush/
  Eraser carry independent tip/angle/follow fields), Tool Options picker with deterministic
  procedural starter tips, real-input canary (picker click → stroke → pixels → exact Undo).
  Verified: typecheck/build green; targeted vitest 113/113; automation/artifacts/docs gates green;
  bundle entry +0.50 kB (276.80/340). Playwright verification uncovered an infrastructure trap,
  not a code defect: killed e2e runs orphan their webServer processes, later runs silently reuse
  the stale servers (`reuseExistingServer`), and after checkouts churn under them a stable set of
  8 specs fails identically on every commit — defeating A/B attribution (both sides hit the same
  server). With fresh servers all 8 pass (16/16 in the affected files; 85/93 had already passed in
  the stale-server run, so the union covers the suite). On Windows the hosted webServer cannot be
  spawned by Playwright at all (POSIX env prefix) — resident manually-started servers on
  4179/4187 are load-bearing infrastructure on this machine.
- ✅ **C — `imp16-c-smart-selection.md`** (2026-08-05, Opus-implemented — first post-Codex lane;
  commits `c2358ff` §5.9 formulas / `208ce2b` livewire core / `021e8f0` Magnetic Lasso on Shift+W /
  `751ba80` Color Range dialog / `eed60bd`+`70f6e42`+`797cf86`+`5529a2f` docs, canaries,
  deviations). Landmark recorded DEVIATION: both specced rasterization options were wrong —
  measured `rasterizePolygon` at **21.4 s** for a decimated 116-vertex boundary at 4000×3000, so
  it was rewritten as an even-odd scanline fill, bit-identical (13 equivalence tests), **133 ms**
  (161×) — every existing lasso/polygon commit inherits the speedup. Windowed Dijkstra with a
  straight-segment fallback for very long anchor hops; Color Range generalizes `selectByColor` to
  an explicit reference color with a live provisional outline. Lane-time targeted tests were green
  during implementation; the final verification sweep was **waived by owner directive** ("dont
  test anymore") — the agent was stopped as it began full suites, after all work was committed.
- ✅ **F — `imp16-f-photo-merge-lens.md`** (2026-08-05, Opus-implemented in worktree `imp16-f`,
  merged `25ee34c`; commits `e785d1f` §7/§8 formulas / `69caf96` Lens Correction op /
  `e1c4f73` fusion+stacking / `c1a0b32` doc correction). The round's most-verified lane (its
  verification predated the owner's stop-testing directive): 70 new tests green, broad sweeps
  green with all failures baseline-reproduced, bundle gate green with the fusion modules proven
  OUT of entry (own 0.4–1.9 kB chunks, now shape-guard-enforced), op count 59→60 pinned in six
  locations including `check-docs.ts` (a pin the spec missed). Seven DEVIATIONs incl. a real
  memory fence (`MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES` 1.5 GiB — the N≤8 cap alone passes the
  RGBA8 check while 3×12 MP inputs already peak 870 MB RSS) and alpha-after-smoothing ordering in
  §8.2. Measured: fusion 3×4000×3000 ≈ 2.7–3.2 s; focus stack ≈ 8.6–9.9 s. **Browser-unverified**
  (owner directive — no servers): lens-correction GLSL has never linked; CPU-mirror tests + GLSL
  source pins substitute until the owner's gpu-op-recipe Step 5 pass. `public/og-image.jpg`
  render still says 59 (regen needs Chromium). Owner call recorded: an 8-input 12 MP stack is a
  ~25 s uninterruptible freeze — cancel/progress or a harder cap is a future-round decision.
- ✅ **D — `imp16-d-perspective-transform.md`** (2026-08-05, Opus-implemented in worktree
  `imp16-d`, merged `c30c7ac`; 7 commits, `9e5e076` ADR 0012 + AGENTS.md amendment first).
  Shipped: `Layer.quad`, closed-form DLT homography (`homography.ts`, 22 solver tests incl.
  degeneracy/winding/horizon cases), inverse-homography branches in **both** transform shaders —
  the spec's "masks/styles/clipping follow for free" held, but the adjustment-effect
  `selectionClipFragmentShader` is a second independent shader that needed its own branch
  (DEVIATION; its pre-existing affine misalignment for scaled layers is noted, untouched) —
  quad-aware transform tool (corner=perspective, edge=skew, rotate-about-centroid, quad-move),
  offset-writing commands translate the quad (`layerMovedToOffset`), additive `.gimpshop` field,
  ORA/PSD lossy warnings, agent rule `set-position translates / everything else refuses with the
  existing handle-invalid code` enforced at plan AND apply time. 770 targeted tests green and
  bundle green at its main commits (pre-directive); last three commits typecheck-only; null-quad
  byte-identity pinned via exact uniform-sequence + exact-equality math tests. **Homography GLSL
  browser-unverified** (owner directive) — the owner's visual pass covers quad + mask + style +
  clipping + selection.
- ✅ **E — `imp16-e-vector-paths.md`** (2026-08-05, resumed by owner request and fast-tracked as
  TWO PARALLEL Opus agents against a pinned interface contract — core half in worktree `imp16-e1`
  (model/rasterizer/store/serialization, 22 min), UI half in `imp16-e2` (both tools + panels/
  menus/docs/canaries) with compile-sufficient stubs; merged `92a9995` under the ownership rule
  "core files: core wins wholesale; UI files: UI wins", with a hand-combined `editorStore.ts`
  (core's five validated actions + UI's tool-option defaults; optional-layerId adapted; duplicate
  stub helpers excised). Shipped: `Layer.vector` sidecar, `VectorContent` model with
  all-or-nothing validation, Path2D rasterizer + adaptive bezier flattening, Shape tool
  (`Shift+P`: rect/ellipse/line/polygon 3-12, Shift-constrain, fill-only default) and Pen tool
  (`P`: corner/smooth anchors, close-at-first-anchor, Enter/Escape/Backspace), Properties
  VectorSection, Rasterize Vector Layer + Vector Path to Selection commands, additive `.gimpshop`
  field, ORA/PSD `vector-rasterized-on-export` warnings, +4 pin rows (catalog 401). Recorded
  E2-floor deviation: committed-path anchor EDITING (move/Alt-drag) and append-subpath did not
  ship — pen creates, overlays render read-only. All lane tests + 2 canaries written but
  NEVER EXECUTED and both GLSL-free halves never browser-run (owner no-test/no-server
  directives); typecheck-only verification at every step. The owner's end-of-day checklist
  above now also covers the two vector canaries and the vector unit suites.

**Ordering rationale:** A→B→C share the paint/keymap/toolbar surface (each rebases on the last);
F is independent but serialized to honor the one-checkout rule; D rewrites the transform
interaction layer; E depends on D's quad math and is the largest lane, so it goes last.

---
---
### Algorithm portfolio (PT7–PT39 summary)
**Twenty-six** famous image algorithms/techniques implemented from scratch this phase, each pure / deterministic /
unit-tested / in-browser-verified / adversarially audited: **seam carving** (content-aware scale),
**PatchMatch** (content-aware fill), **CLAHE** (adaptive equalize), **Poisson/Laplace** (smooth fill),
**Dark Channel Prior** (dehaze), **Reinhard lαβ** (match color), **bilateral** (surface blur),
**pixel sort** (glitch), **median-cut** (quantize colors), **Floyd–Steinberg** (dither), **SLIC superpixels**
(mosaic), **Bowyer–Watson Delaunay** (low poly), **XDoG** (ink sketch), **Non-Local Means** (denoise),
**MSRCR Retinex**, **Perona–Malik anisotropic diffusion** (edge-preserving smooth),
**weighted Voronoi / Lloyd CVT** (stipple), **anisotropic Kuwahara** (painterly),
**rotated-screen CMYK halftone** (offset print), **Canny** (edge detection), **Sobel height-to-normal** (normal map),
**Rudin–Osher–Fatemi total variation** (TV denoise), **tonal crosshatching** (pencil sketch), and the
**median rank filter** (impulse denoise), **downscale + median-cut pixel art**, and **global histogram
equalization**. Shared, tested integration helpers:
`fillSelectionRegion`/`runSelectionFill` (selection fills) and `runWholeLayerPixelOp` (whole-layer
pixel ops). All on branch `pt7-pt8-content-aware`.

## IMP17 — Sweep-remediation round: loop trust, byte discipline, hot-path waste, output fidelity (planned + opened 2026-08-05)

**Trigger:** 12-dimension adversarially-verified improvement sweep (2026-08-05; 25 read-only
agents — 12 finders, 12 adversarial verifiers, 1 synthesis. Workflow accounting: 52 raw
findings → 2 refuted and dropped in verification, 50 survived, roughly half narrowed to
PARTIAL; synthesis then declined ten more with reasons in the brief's §D). Owner folded the
sweep's DO-NOW tier into this round, directed **parallel execution by as many agents as
possible**, and **waived suite verification for the round** (owner runs tests/builds after
close; `npm run typecheck` is the only in-round gate). Source artifact:
`.codex/imp17-sweep-brief.md`; per-lane work orders `.codex/imp17-{a..i}-*.md` +
`imp17-common.md` (shared contract).

**Superseded planning notes:** the round was first planned mid-IMP16 with "land before Lane
C/F/E" carry-forwards (keymap guard, bundle-gate prefixes, check-docs literal, vectorSlice spec
amendment). IMP16 closed before any could apply — all are OBE: the keymap guard is Lane A
item 1; gate/count work is Lane A items 3/5; the Color Range entry-delta check moved into Lane
A's re-verification; editorStore leaf-slice hygiene (including any Lane-E inline growth)
remains IMP18 backlog.

**Standing rule:** brief anchors were verified against the pre-IMP16-Lane-C tree (`b320c21`);
IMP16 C/F/D/E have since rewritten several cited files. Every lane's first task is
re-verification of its anchors against the current tree (spec-then-falsify), with drift
recorded in the spec's DEVIATIONS section.

**Owner-call defaults taken at open (each overridable later):** erase-local-data does NOT
destroy `gimpshop-library`/`-tiles` (Lane G reconciles the contradictory copy to match); the
history depth/memory preference rider is skipped; optional EXIF lane runs (Lane I); Lane H
ships coverage *visibility* but defers numeric floors to the owner's first measured run
(verification waived ⇒ no coverage numbers exist to pin).

**Execution model (as run):** with suite verification waived, Lane A lost its serial-preflight
rationale — **all nine lanes fan out concurrently**, one Opus agent per git worktree under
`C:\Users\jnunez\.gimpshop-worktrees\imp17-*` (outside OneDrive; `node_modules` junction-shared
read-only — no dev servers or vitest run in worktrees, consistent with the waiver; AGENTS.md's
no-symlink-share rule is scoped to concurrent dev servers). B∥C run in parallel under a
function-level ownership contract in their shared files (the IMP16-E two-agent precedent),
recorded in both specs. No lane touches PLAN.md/CHANGELOG.md — each reports its entry text;
the orchestrator applies both at merge. Merge train on main, one conflict surface at a time:
**A → B → C → D → F → E → I → H → G**, typecheck after the risky merges and at the end; then
the integration-only **G-sweep** (~47-site non-icon `text-accent` normalization, 10 surviving
`rounded-md` → `rounded`, new `check-ui-contract.ts` landing after the sweep it checks); then
closeout, commit, push.

**Lanes** (work orders in `.codex/`; sweep mapping in each):
- ✅ **A — green-loop & gates** (S/M): keymap Node ≥21 `navigator` guard + platform-pinned
  tests; CI `node-version` 20→24 + AGENTS.md Node-line truth; vitest-serializer ×
  poisoned-prototype interaction fix attempted harness-side only; LiteRT precache removal
  (54.1 MB raw / 27.9 MB gzip per client per deploy) + precache-membership gate + ADR 0011
  note; Playwright `webServer.env` + three additive `:win` companion siblings; check-docs
  derived op/blend counts + globbed allowlist; README badge/coverage truth + `stats -- --check`
  in ci.yml; AGENTS.md "Lint" line; `.gitignore` `.codex/*.tmp.*`.
- ✅ **B — interaction hot-path** (M/L): markLayerStale stale≠free (~96 MB FBO alloc+free per
  pointermove frame at 4000×3000); eyedropper tile readback via `captureCompositeRectSample`
  (kills the ≥11,585 px hard-fail); MenuBar/ToolOptionsBar `.zoom`-only selectors; MenuBar
  menus/paletteCommands memoization (full dep audit); merging rAF `previewDocument` scheduler
  with synchronous flush before `commitEffectParamChange`; ResizeObserver rect cache;
  LayersPanel lazy context menu + childrenByParent maps; HistoryPanel/effectsHash riders;
  redoCommand retired-command disposal.
- ✅ **C — byte-bounded undo & GPU caches** (L, flagship): tile-diff undo in verified order —
  clone/heal drop-in, then `applyImageRegion` seam before blur/sharpen/smudge (8-bit
  quantization hazard), then bucket/selection fills; gradient + liquify skipped, documented;
  `OpExecutor.layerCache` byte/LRU cap + `cacheUnits` into `estimateDocumentSessionBytes`;
  checkpoint riders (indexed `tileFingerprint`, `sourceRevisionFor` change filter,
  revision-gated `captureResourceSnapshot`).
- ✅ **D — CPU filter bounds** (M): `workingEdge` on `WholeLayerFilterSpec` + shared-runner
  downsample/resample (CARVE_CAP pattern) for NLM/oilPaint/surfaceBlur/tvDenoise/anisotropic/
  superpixel; NLM Float32 accumulators (disclosed); byte-identical Kuwahara hoist. Workers
  explicitly out (synchronous transaction contract; brief §D4).
- ✅ **E — print/metadata exit** (M): `resolution` through `EncodeOptions` — PDF page geometry
  from dpi (Print preset currently exports 35×46 in), TIFF 282/283/296 + `TYPE_RATIONAL`, BMP
  real pelsPerMeter, PNG pHYs; import density read; TIFF ICC 34675 + PDF ICCBased sRGB tags;
  import-side ICC stays out (documented boundary).
- ✅ **F — saved selections** (M): Save/Load named selections + composition (add/subtract/
  intersect, inverted application) via `combineSelections`; Alpha to Selection; bounds-cropped
  RLE-or-8-bit storage + count cap (binding — a Float32 full-doc mask is 33.7 MB at the Print
  preset); new state slice on the presetSlices pattern, not inline editorStore; catalog pin +
  sideEffect at definition site + regenerated artifacts; additive `.gimpshop` field.
- ✅ **G — protection & feedback** (M): theme-aware `--danger` + 4.5:1/3:1 appearance clamps +
  contrast test grid + token-mirror sync (base `:root` scope only); localPrivacy three missing
  DBs + dead `clearRecentAssets()` wired into erase and Clear Recent Files + strengthened
  pinned test + copy reconciliation (erase keeps saved projects — default above); autosave
  failure surfacing (once-per-transition + persistent indicator + quota narrowing, catch stays
  non-blocking); root LazyBoundary + `vite:preloadError` → errorLog + AppShell comment fix;
  reduced-motion frozen marching ants via promoted `usePrefersReducedMotion`.
- ✅ **H — test truth** (M): `src/engine|tools|app` into `coverage.include` (floors deferred —
  TODO(owner) markers, no invented numbers, nothing lowered); CPU blend references promoted to
  `blendReference.ts` + GPU↔CPU parity canary for multiply/screen/darken/lighten with
  documented epsilon design.
- ✅ **I — EXIF capture metadata** (M): bounded untrusted-input parser (JPEG APP1/TIFF IFD;
  capture time, make/model, orientation only) in the lazy ingest chunk; local-only
  display/sort; library capture-time sort/filter; additive DB field.

**Deferred to IMP18+ (from the same sweep):** human-path GPU byte admission → incremental
compositing ADR → color-managed output ADR (16-bit TIFF first deliverable); boot-set tuning;
structure/hygiene lane (editorStore leaf-slices incl. any Lane-E inline growth,
AiTreatment/FullProject model extraction ~2,200 lines, 4 dead exports, `useAgentCanvasCommands`
factory); quick mask; numeric coverage floors (owner's first measured run). Declined outright
with reasons in the brief §D: PLAN.md era-split, further CanvasView splitting, worker-ized
filters, autosave max-wait cap, index.html skeleton, TOTAL-budget re-litigation, pixelSort
rewrite as specified, Kuwahara GC framing, AgentRunWorkspace regression lane, standalone
16-bit export.

**IMP17 closeout (2026-08-05, same day).** All nine lanes landed via nine parallel Opus worktree
agents (junction-shared read-only `node_modules`, no dev servers) and an orchestrated merge train
on main: D `39be7e0` → H `3da7789` → A `7fbd6ec` → I `bbe1030` (+ orchestrator shape-guard
follow-up for the EXIF parser prefix) → E `4655fc8` → C `751601d` → G `7447e6b` → B `9faedb9` →
F `d280759`. The B∥C shared-file ownership contract held: one textual conflict in the whole round
(an import block in `useCanvasInteraction.ts`), plus one planned structural graft (F's Select-menu
block re-applied inside B's memoized `menus` literal — F's handlers read `getState()` at click
time, so B's 192-name memo dep array needed no additions; `MenuBar.memoDeps.test.ts` verifies
mechanically). Integration G-sweep: `rounded-md` normalized to `rounded` (10 sites → 0) and the
new `scripts/check-ui-contract.ts` gate (4 exact-match rules) added as `ui:contract:check` + a
ci.yml step, validated clean against the merged tree; the planned ~47-site `text-accent` sweep
was **OBE** — Lane G's `appearance.ts` clamps floor accent contrast at the token level.

**Verification posture (owner directive):** suite verification was waived for the round.
Green at close: `npm run typecheck` (run at every merge and after the sweep), `npm run
docs:check` (28 files, 16 derived counts), `npm run automation:check`, `ui:contract:check`.
**Unrun:** all new/extended unit tests (~15 files across the nine lanes) ship written-but-unrun;
no vitest/Playwright/build was executed. **Owner first-run checklist:** (1) full
`npx vitest run --no-file-parallelism` on Node 24 — watch the keymap platform tests,
`MenuBar.memoDeps`, the 407-row catalog pin, and whether the serializer×poisoned-prototype crash
class reproduces in CI (Lane A could not reproduce it statically; every sampled poison site
already uninstalls in `finally`); (2) coverage run → set Lane H's TODO(owner) floors and refresh
the README badge; (3) `npm run build` → bundle gates, including the new precache-membership gate
(LiteRT must be absent from the install set) and Lane E's ~2 kB eager addition; (4) Playwright —
the agent suite now starts natively on Windows via `webServer.env`.

**Recorded drops/deviations of note** (full detail in each spec's DEVIATIONS): A-8a Color Range
gate prefix unlandable (the dialog is a static MenuBar import in the entry chunk by IMP16-C
design — pairs with the IMP18 lazy-MenuBar-dialogs item); C dropped the `sourceRevisionFor`
retention rider with proof the signal is unsound (delete/recreate, snapshot-restore, and dispose
paths break monotonicity — needs a monotone counter + `sessionRecovery` work, IMP18); B dropped
the `effectsHash` half of its rider (only keyable off Lane C's cache entry — now mergeable,
IMP18) and left the single-layer eyedropper path for a layer-scoped Compositor sample method; D
declined a "reduced working resolution" disclosure toast (no existing bounded path discloses —
owner call); G left `--danger`-fill vs `--danger-text` splitting to IMP18 with a joint-optimum
proof (3.88:1) that one dark value cannot serve both. **Pre-existing defect discovered** (Lane C
re-verification, not introduced this round): undo of a brush stroke on a layer mask throws on the
shipped tile-diff paint path (RGBA8 mask vs RGBA16F `copyMask` backup); recorded in
`.codex/imp17-c-undo-bytes.md` §D9, surfaced as a follow-up task. Worktrees `imp17-{a..i}` remain
under `C:\Users\jnunez\.gimpshop-worktrees` with their branches for archaeology; safe to delete.

## IMP18 — Agent-harness parity round: plan mode, policy, structured params, MCP, trust gates (opened 2026-08-05)

**Trigger:** owner asked what to add to the agentic harness after IMP16/17 and approved the
vetted candidate list for parallel multi-agent execution ("implementation only — I'll run
tests/servers later"). Candidates came from two workflow passes: a 3-lens proposal sweep with
adversarial vetting (24 proposals → 16 keeps; 1 killed as already-shipped — Optional Local
Outcome Memory — 5 duplicates folded, 2 low-value), then an 8-verifier re-check of every kept
gap against the post-IMP16/17 tree (HEAD `6853b11`). Headline evidence: **10 of the 11 catalog
ids added by IMP16-D/E/F + IMP17-F are agent-unreachable by omission** (the eleventh,
`lens-correction`, is reachable only incidentally via the registry-derived effect filter);
the Agent Run wire protocol still has no plan kind; rollback is all-or-nothing and unpersisted;
`run-editor-command` cannot carry parameters; no persisted permission policy; zero MCP surface;
zero provider-response cassettes; ~61 scattered `gemini-3.6-flash` literals against a
one-consumer route registry. Work orders: `.codex/imp18-{a..g}-*.md` + `imp18-common.md`
(shared contract, owns the cross-lane rules: parity-decisions module contract, predicted
conflicts, subsystem boundaries).

**Standing rule:** spec anchors were re-verified at authoring time (7 spec-writer agents, each
falsifying its own brief — Lane D's "reload-surviving rewind" premise was falsified and
redesigned around persisted identity fences with explicitly weaker rehydrated proofs; Lane A
discovered the Automation-bridge `run-editor-command` reachability trap and pinned reachability
to the 16-tool Agent Run surface). Every implementing lane's first task is nonetheless
re-verification against its branch point (spec-then-falsify), drift recorded in the spec's
DEVIATIONS section.

**Execution model:** six parallel tracks, one Opus agent per git worktree under
`C:\Users\jnunez\.gimpshop-worktrees\imp18-*` (outside OneDrive; `node_modules`
junction-shared read-only; no dev servers, no vitest — suite verification waived by owner
directive, `npm run typecheck` is the only in-worktree gate). T1=A, T2=B, T3=F→C serial on one
branch (shared execution-policy seam + `AgentRunWorkspace.tsx`; C branches from F's tip),
T4=D, T5=E, T6=G. No lane touches PLAN.md/CHANGELOG.md or Lane A's parity-decisions module —
lanes report entry text and parity deltas; the orchestrator applies both at merge. Merge train
into `imp18-integration`: **A → B → E → D → T3(F+C) → G**, orchestrator runs
typecheck + docs:check + automation:check + ui:contract:check after each merge, then
CHANGELOG/PLAN closeout. Owner verification (full vitest, Playwright, builds, cassette
recording with a live key) happens after close.

**Lanes** (work orders in `.codex/`):
- ✅ **A — agent-parity gate** (S; landed 2026-08-05, merge `7646e9e`, Opus implementor):
  407 decisions shipped — **138 agent-run / 185 reviewed-local / 84 manual-only, zero
  unclassified** — over 138 hand-audited reachability rows validated by a bidirectional
  registry-closure rule the implementer added beyond the spec's three (recorded deviation);
  that reverse direction caught two of its own initial misclassifications (`hue-saturation`
  and `selective-color` default params via `numberArray(...)`, so `AGENT_EFFECT_OPS_V1` holds
  49 ops not 51 — both now `reviewed-local`). `lens-correction` resolved to an explicit
  `agent-run` decision with a named regression test. Optional `docs/generated/agent-parity.md`
  dropped (a generated doc unprovable under the waiver would land in `check-docs`' link walk);
  counts live in the gate's stdout. Both test files ship UNRUN. Lane E's four `editor.select.*`
  flip rows sit at `agentCommandParityDecisions.ts:630-639`. Original work order follows:
  `agentCommandParityDecisions.ts` (every one of the 407
  pinned command ids → tier + rationale; mechanical sideEffect-derived defaults, hand-audited
  reversible-edit remainder), `scripts/check-agent-parity.ts` (three rules: no undecided id, no
  agent-run without a typed reachability row, no reachable id tiered below agent-run — the
  lens-correction incidental mapping becomes an explicit decision), `agent:parity:check` in
  package.json + ci.yml beside `ui:contract:check`, required "Agent parity" section in
  `docs/agents/spec-authoring.md`. Reachability = the 16-tool Agent Run surface, explicitly
  NOT the Automation-panel bridge (else all 407 ids are vacuously "reachable").
- ✅ **B — cassette corpus + evidence ladder + literal consolidation** (M; landed 2026-08-05, merge `a3b2df7`): `--record`/
  `--replay` at the **fetcher seam** (so replay exercises the full transport normalizer) for
  the five Gemini canaries; committed redacted cassettes with a loud skip-when-empty state
  (recording needs the owner's live key — the lane ships mechanism only, no faked cassettes);
  wire the mounted-evidence correlator (its parser already accepts `mountedArtifact` /
  `mountedCorrelation`; `main()` never passes them) into package.json + CI; consolidate all
  non-test `gemini-3.6-flash` literals (9 sites) onto `providerDefaults.ts` + a bare-string
  ban test scoped to non-test files.
- ✅ **C — Agent Run Plan Mode** (L, flagship; T3 after F; landed 2026-08-06, merge `f73a4b9`): ADR 0013 first; sixth closed
  proposal kind `plan-proposal` (2–4 fully closed-enum steps: tool + operation class +
  predicted-effect + target kind — no free text); one new API-safe function
  `gimpshop_propose_plan` declared only on the operator-armed plan turn so every other turn's
  declaration math stays byte-identical; approve-once is review-*timing* relief strictly inside
  ADR 0010's envelope (only inspection/allowlistable-intersection classes + Lane F policy pass
  are deferrable; everything else refuses at plan review before any mutation turn); drift =
  coded teardown to review-every-change, never auto-abort/auto-undo; plan mints no budget.
- ✅ **D — checkpoint rewind** (M; landed 2026-08-06, merge `8d5802a`): every proven mutation is a checkpoint (≤5 per run);
  `planAgentRunRewindV1(input, index)` generalizes the whole-run planner (rollback =
  rewind-to-0, one code path); persisted checkpoint ledger as an optional field on
  `AgentRunHistoryEntryV1` (page-session nonce fenced first; document identity as generation
  NUMBER; undo-command identity minted via WeakMap, empty-after-reload → coded refusal;
  rehydrated contexts carry `origin: 'rehydrated'` and are strictly weaker than witnessed).
  Module doc's "deliberately out of scope" list updated to match the new truth.
- ✅ **E — structured parameters + selection agent ops** (M; landed 2026-08-06, merge `98540c5`): closed scalar-only `parameters`
  descriptor on editor commands (undeclared commands byte-identical to today); validated
  `params` completes the command without UI, input-gate only — never the confirmation gate;
  `editor.select.color-range` first participant (declared commandId proven slug-identical so
  the pin row doesn't move); typed `manage_selection` saved-selection ops with ORDINAL SLOT
  addressing (1…8, never names/ids — saved-selection names never travel to a provider);
  `delete` deliberately omitted; parity deltas reported for the orchestrator to apply to Lane
  A's module. Flagged risk: agent-side `color-range` needs a new injected composite-pixel port
  — the spec's escape hatch allows shipping the local params path without the provider op.
- ✅ **F — tighten-only agent policy** (M; T3 before C; landed 2026-08-06, merge `77834f3`): ADR 0014 first; per-class
  allow/ask/block over the 21-class vocabulary, strictly monotone-tightening ("allow" = no
  opinion, never a grant); `localStorage` under `gimpshop:agentOperationPolicy` (auto-covered
  by the existing `localPrivacy` erase path); malformed policy → `policy-unreadable-forces-review`
  (nothing blocked, deferral suppressed, stored value untouched); ask-beats-grant by
  composition order at the one call site; zero edits to `agentOperationAllowlist.ts`; receipt
  gets NOTHING (policy digest declined — 3^21 preimages are brute-forceable, and a stable
  digest is a tracking surface).
- ✅ **G — MCP companion endpoint** (L, merges last; landed 2026-08-06, merge `35552ca`): ADR 0015 first (threat model: loopback
  socket + loopback Host + reject-any-Origin; browser remains sole executor); hand-rolled
  JSON-RPC 2.0 subset (initialize/tools-list/tools-call/ping, MCP 2025-03-26) at
  `/__gimpshop/mcp` behind `GIMPSHOP_MCP=1` + `GIMPSHOP_LOCAL_AI=1`, serve-only; tool list
  generated mechanically from the command manifest (33 rows incl. 2 transport rows) with a
  staleness check in the `automation:artifacts:check` family; tools/call only bound-checks,
  parses, and enqueues into a bounded companion queue that the browser polls into the EXISTING
  visible Agent Command inbox — every external command needs the same human gesture as a
  pasted one; consent-class calls return structured pending-review results.

**Owner-level calls left open at round open** (each spec flags rather than decides; resolve at
merge or after): C — whether the two static content-free provider-request additions (function
declaration + fixed instruction sentences) pass the "no new outbound content" rule (ADR 0013
must argue it; refuse-and-report if it can't); C — plan `{digest, drift}` receipt block vs
nothing; E — whether widening the provider-visible selection-operation enum counts as new
outbound content (spec argues vocabulary-widening ≠ content and requires the ADR-quality note
in the module doc); E — saved-selection count in the status observation; G — poll-only-while-
panel-mounted arrival semantics (external commands expire unseen if the panel never opens);
A — any ids left "unclassified pending owner call" must be individually listed in the lane
report.

**Verification posture:** waived by owner directive at open ("no tests or servers —
implementation only"). Lanes write their unit tests; they ship unrun and labeled. The owner's
post-round checklist: full vitest, both Playwright suites, bundle gates, cassette recording
(`--record` with a live key) to seed Lane B's corpus, and the still-outstanding IMP17
first-run checklist above — run it once for both rounds.

## IMP19 — Engine/color + harness-dogfood round: incremental compositing, managed 16-bit output, byte admission, quick mask, hygiene, boot set, cassette tier (opened 2026-08-06)

**Trigger:** owner combined the two post-remediation candidates (the IMP17 sweep's "Deferred to
IMP18+" engine/color list + IMP18-surface dogfood) into one round after closing IMP18 and
remediating. Spec-then-falsify authoring: one workflow, 7 spec agents + 1 cross-lane contract
agent (2026-08-06); falsification overturned premises in five of seven lanes — headline: TIFF
export already ships (8-bit + generated sRGB ICC, IMP17-E) and profile pass-through is unsound
(import normalizes pixels to sRGB before the GPU sees them), so Lane B became a lazy 16-bit
variant + ADR 0017 arguing sRGB tagging as the *correct* policy; Lane E dropped 3 of 5 items as
rewrites-not-moves (useAgentCanvasCommands factory, IndexedDB envelope, uniform-table dispatch)
and grew the audited dead-export list 4 → 28; Lane G's sixth ladder rung would break the pinned
closed-set assertions → opt-in `cassetteEvidence` report block (mountedEvidence precedent)
instead. Work orders: `.codex/imp19-{a..g}-*.md` + `imp19-common.md` (ownership map, graft
rules, ADR registry 0016=A / 0017=B, 18 consolidated owner calls — every one carries a spec
default; none block launch).

**Lanes:** ✅ **A** incremental compositing (L, flagship; ADR 0016; region-carrying invalidation
beside `invalidate()` + scissored replay into the cached FBO, zero new persistent GPU memory,
256-px undo tile grid shared) · ✅ **B** color-managed 16-bit TIFF (M; ADR 0017; lazy `tiff16.ts`
behind an `ENTRY_FORBIDDEN_SOURCE_PREFIXES` fence) · ✅ **C** human-path byte admission (M;
extends the documentTabs byte policy to the 8 unguarded creation/geometry entry points; T1 after
A) · ✅ **D** quick mask (M; Shift+Q; selection-is-the-mask identity round trip; brush/pencil/
eraser routed, others refuse-before-side-effect; parity delta `editor.select.toggle-quick-mask`
→ reviewed-local) · ✅ **E1** hygiene moves (M; ~2,300-line AiTreatment/FullProject prelude
extraction + 28 audited-dead deletions; **E2** editorStore leaf-slice extraction runs as an
orchestrator-executed serial tail) · ✅ **F** boot-set tuning (M; lazy MenuBar dialog barrel,
dynamic codec imports, reachability-aware chunk membership; boot headroom ~20 kB is the binding
constraint — F owns the 15 kB boot / 10 kB total reserve contract that B/D must fit at CP1) ·
✅ **G** cassette evidence tier (M; opt-in report block, loud-skip while `tests/cassettes/` is
empty; zero cassettes committed).

**Execution:** six parallel worktrees `~/.gimpshop-worktrees/imp19-*` (macOS; symlink-shared
read-only `node_modules`; scoped vitest on own tests allowed, `npm run typecheck` mandatory, no
dev servers, no `npm install`; Lane F may build for measurement), T1 = A→C serial (C branches
from A's tip). Merge train **G → F → B → D → CP1 → A → C → CP2 → E1 → E2 → CP3**; five-gate set
at every stop (typecheck, docs:check, automation:check, ui:contract:check, agent:parity:check);
parity deltas + catalog-pin regeneration applied atomically with the owning lane's merge (no
red windows — supersedes the IMP18 precedent); full vitest + build + bundle gate at the three
checkpoints. Concurrent dogfood on main: **H** MCP companion driven by the orchestrator as a
real external agent (loopback JSON-RPC probes incl. reject-any-Origin and fail-closed tool
names, then inbox-gesture semantics); **I** plan-mode/policy → parity-promotion candidates.
**Verification NOT waived this round** — the round closes green. Owner-gated: one cassette
`--record` run with a live key.

**IMP19 closeout (2026-08-07, same session as the fleet).** All seven lanes + the E2 tail landed
through the planned train on `imp19-integration`: G `176511c` → F `1267ef8` → B `404fa69`
(+ orchestrator boot-fence graft `0b0b03a`) → D `e18797c` (parity row applied atomically in the
merge commit, 407 → 408 decisions) → CP1 → A `ec890d9` (the round's ONLY textual conflict — the
Compositor import block both lanes predicted — resolved keep-both) → C (clean; editorStore reset
literals merged line-additively as designed) → CP2 → E1 (clean, zero deletion collisions) → E2
`c431b87..b5e447c` (five clusters, editorStore 6,121 → 5,811 lines; cluster 6 vectorSlice DECLINED
by the spec's own condition — seven injected ports > ~6 — recorded as next round's candidate).
**Checkpoints:** CP1 full suite 7,765✓/2 GPU-skips + build + bundle; CP2 7,897✓ after one fix;
CP3 final. Both checkpoint failures were exactly the class checkpoints exist for, neither
reachable by any lane's scoped runs: (1) pre-existing case-brittle `vectorToolWiring` assertion,
baseline-reproduced at `c5e7ff4`, fixed on main `340ad9f`; (2) the agent-run rollback isolation
guard's raw-text scan tripped by a PROSE mention of its filename in Lane C's wiring-test header —
reworded `d53588f`, allowlist kept tight. **Bundle:** boot 499.64 → 493.61 kB gzip (−6.03 net
with quick mask, 16-bit TIFF, byte admission, and incremental compositing aboard); entry 295.15;
total 1030.19; F6 headroom contract satisfied at CP1 with 15.4 kB to spare (owner call F-2 never
triggered). **Workstream H (MCP dogfood):** all ADR 0015 boundaries verified from outside
(handshake, fail-closed unknown tool, 403 any-Origin, 405 GET, nonce-gated inbox unreadable
externally) and all three browser behaviors proven by the new `mcp-inbox.agent-run.browser.spec.ts`
(main `13ffd73`, 4 tests green twice): panel-mounted arrival labeled External·MCP, mandatory
operator gesture with state-level execution proof, panel-gated polling + expiry. Finding for an
owner call: MCP enqueue validates the envelope but not the editor-command id — never-runnable ids
park as pending-human-review (companion holds the manifest; enqueue-time validation is cheap).
**Workstream I:** blocked on the live-key cassette recording, carried forward. **Infra note:**
the fleet survived two session-limit windows and two transient API drops (resume-from-transcript
via SendMessage, worktree git state as the re-orientation anchor); intermittent PreToolUse hook
timeouts pushed most lanes to sanctioned python3-through-Bash edits — environmental, worth a host
look. **Owner checklist (the only remaining items):** (1) in-browser pass on the GPU halves no
harness can execute — 16-bit deep readback + a real TIFF16 download, incremental-compositing
paint parity (A-2 screenshot canary remains your call), byte-admission toasts on a big photo;
(2) the live-key `--record` run to seed the cassette corpus (activates Lane G's tier + unblocks
workstream I); (3) owner calls still open: B-1 stage-2 tagging, B-2 preset bitDepth, C-2
open-time admission, C-3 disclosure toast, D-1/D-2/D-3 quick-mask variants, E-1 mcpInbox trio
re-audit, G-2 canary extension, H's enqueue-id validation. Worktrees `imp19-{a..g,integration}`
kept for archaeology; two owner-local dirty files on main (`package.json` test:fast,
`scripts/ai-treatment-run.test.ts` pngjs) were deliberately left untouched.

**IMP18 closeout (2026-08-06).** All seven lanes landed on `imp18-integration` in the planned
train order **A → B → E → D → F → C → G**. A was implemented and merged first (`7646e9e`); B
serially by the orchestrator (`a3b2df7`); C/D/E/F/G by a five-agent Claude fleet in parallel git
worktrees, each with a read-only recon agent ahead of it and an adversarial reviewer behind it.

**The waiver was partly reversed, deliberately.** Lanes still shipped their tests unrun — the
directive bound them and they were right to follow it — but the orchestrator ran every suite
afterwards rather than deferring to the owner, because two lanes' tests turned out to be red and
neither lane could have known. Final state on the integration branch: **7,674 tests / 587 of 588
files green**, all six gates (`typecheck`, `docs:check`, `automation:check`,
`automation:artifacts:check`, `ui:contract:check`, `agent:parity:check`) green after every merge.
The single red file, `src/lib/vectorToolWiring.test.ts`, is **pre-existing and unrelated**: it
asserts `toContain('drag')` against a hint reading "Drag to draw…", was reproduced failing at the
round base `a3b2df7` in a clean worktree, and is untouched by every IMP18 branch. It most likely
dates to IMP16, whose suite verification was also waived — this was the first full-suite run since.
One `ERR_INVALID_ARG_TYPE` appeared in a single full run and did not reproduce across three
subsequent ones; recorded here as observed-once and unattributed rather than dismissed as a flake.

**Adversarial review earned its cost.** Fifteen agents produced two blocker findings that the
implementers' own manual checks had reported as working. D's live rewind path wrote `null` over the
checkpoint ledger instead of truncating it — deleting checkpoints that were still provably undoable,
with `truncateAgentRunRewindLedgerV1` unreachable from the primary path. G's MCP result effect was
armed by `mcpLoadedId` and fired on any later result, POSTing an unrelated feature's output — with
provider response ids, model name, and the operator's document name — back to an external client and
marking it `completed`. Both were fixed and independently re-verified against their original failure
scenarios. Standing lesson, consistent with the repo's synthetic-input blind-spot catalog: a lane's
own manual check is not evidence, and "this function is unreachable from the live path" is never
proven by a unit test of that function.

**Two deviations worth carrying forward.** (1) Lane E could not land green alone: adding an eighth
member to `AGENT_SELECTION_OPERATIONS_V1` trips Lane A's R4 registry-closure rule, and the fix lives
in a module no lane but A may edit. E reported the deltas; the orchestrator applied them at merge
(`da952fc`), moving tier and reachability row together because R3 fires in reverse if only one does.
Any future lane that widens an op registry inherits this: the parity module is an orchestrator
surface. (2) Lane C's arming gesture reaches the turn builder as a loopback request header
(`x-gimpshop-agent-plan-armed`), not a request field. `AgentTurnRequestV1` gained nothing, the header
terminates at the local companion and appears nowhere in `geminiNodeTransport.ts`, and an un-armed
POST is byte-identical — but it is a widening of the companion POST and is recorded as an
owner-visible call in ADR 0013 and the lane spec.

**Deferred, explicitly.** Lane E dropped the agent-side `color-range` operation through its own
escape hatch — `AutomationCanvasActions` has no composite-pixel read, and inventing that port was out
of scope; the local params path shipped without it. Saved-selection slots remain positional, so a
delete renumbers later entries and an ordinal remembered across sessions can be stale; the dialog now
states this next to the number. Lane C's Plan Mode is inert on a local-planner run (the toggle is not
disabled there), and no workspace-level test fences the `planArmed` wire itself — if a future edit
drops it, Plan Mode goes silently dead again with every suite still green. Lane F's capability
gallery still shows an unqualified "Blocked by Your Policy" badge for the ten classes no agent tool
can propose; only the editor carries the qualifier.

**Still outstanding for the owner:** both Playwright suites, the production build and bundle gates,
and cassette recording (`npm run automation:agent-gemini-canary -- --record` with a live key) to seed
Lane B's corpus — until then the new `automation:cassette-replay` CI step skips loudly by design.

## IMP20 — Agentic reach + friction round: layer masks, agent-proposed export, color-range selection, run continuation, workspace split, carried debt (opened 2026-08-08, landed 2026-08-09)  ✅

**Trigger:** owner direction — "add more agentic capability while improving UX and reducing
friction." Scoping measured the gap rather than guessing at it. `agent:parity:check` at the
round base (`f35f0b3`) reported **408 decisions · 139 agent-run · 185 reviewed-local · 84
manual-only**; tallied by command group the holes are structural, not scattered: `layer` 45 /
47 / 24, `file` **0** / 0 / 21, `edit` **0** / 12 / 33, `tool`+`tool-options` **0** / 32 / 0.
Three of those are real ceilings. (1) **Masks are entirely agent-unreachable** — no mask
registry exists under `src/lib/automation/agent/`, so the harness can compute a selection (8
agent-run ops) and add an adjustment but cannot connect them, which is why every spatial
request deflects to human Local Region Treatment. (2) **The agent cannot deliver** — all 21
`editor.file.*` commands are manual-only, while `agentExportAuthority.ts` already implements
grants, review tokens, pre-reservation, and receipts, and the catalog already carries
`reviewed-bounded-export` at `human-gesture-required`. The machinery was built and never given
a tool. (3) **`color-range` was dropped by IMP18-E** for want of a composite-pixel read — but
the op never needed a pixel *read*, only a pixel *computation*, which can run browser-local.
Friction, separately: `AgentRunWorkspace.tsx` is **6,590 lines** (larger than `editorStore.ts`
was before IMP19-E2 split it), a `budget-exhausted` run has no continuation path and forces a
retype from an empty box, and five IMP18/IMP19 owner calls are still open.

**Lanes:** ✅ **A** layer-mask authoring (L, flagship; ADR 0018; new `gimpshop.manage_layer_mask`
with four ops — the three creation commands plus an explicit-boolean `set-mask-enabled`;
splits a new `layer-mask-authoring` capability class out of `masks-and-merge` rather than
promoting it, because the pin already classifies creation as `reversible-edit` and
application/deletion as `destructive`, contradicting the blanket class rationale; `apply` and
`delete` stay manual-only) · ✅ **B** agent-proposed export (M; `gimpshop.request_export`
proposes a bounded `LocalExportDeclaration` into the *existing, unmodified* human approval
path; `sideEffect: 'none'`, count capped at 1, tier moves to **reviewed-local not agent-run**
because with a mandatory human grant the tool surface cannot cause the effect) · ✅ **C**
browser-local `color-range` selection (M; 9th `AGENT_SELECTION_OPERATIONS_V1` member; the agent
picks *which* human-established colour source — foreground / background / last-picked — never
*what* colour, mirroring `load-saved-selection`'s "ordinal, never a name or an id" precedent;
computation via the existing `selectByColor`, no sample crosses any boundary) · ✅ **D** run
continuation (M; a terminal `budget-exhausted` / `needs-user-input` run offers one gesture to a
**new** run with a full fresh budget and fresh consent, seeded with the prior goal plus a
code-only bounded summary carrying no handles, coordinates, revisions, or provider prose; no
budget constant moves) · ✅ **E** `AgentRunWorkspace.tsx` split (M; **serial tail**, not
parallel — B/D/F each insert a mount point and splitting underneath them would convert five
clean merges into five reconstructions, exactly the reason IMP19 moved E2 behind its train;
adopts E2's ≤6-injected-port declination rule verbatim) · ✅ **F** carried debt (S; MCP
enqueue-time editor-command-id validation, the unqualified "Blocked by Your Policy" badge,
Plan Mode's inert local-planner toggle plus a workspace-level fence for the `planArmed` wire,
and the IMP19 C-3 disclosure toast).

**Execution:** five parallel worktrees `~/.gimpshop-worktrees/imp20-{a,b,c,d,f}` (symlinked
read-only `node_modules`; no `npm install`, no dev servers, no builds; scoped vitest on own
tests only), implemented by **Codex `gpt-5.6-terra` at medium effort**. Specs are committed as
`.codex/imp20-{a..f}-*.md` + `imp20-common.md`, whose §2 defines a file-ownership map and a
**line-additive-only** rule for the shared registries so the merge strategy can be keep-both.
Lane E follows the merge train. Per owner direction the round runs **gates-only per lane** —
typecheck, docs:check, automation:check, automation:artifacts:check, ui:contract:check,
agent:parity:check — with the full suite, build, and bundle gate deferred to a single
end-of-round checkpoint. That is a deliberate acceptance of IMP18's late-red risk, recorded
here as a choice rather than an oversight.

**Deliberately out of scope:** stable saved-selection slots. IMP18 recorded that "a delete
renumbers later entries and an ordinal remembered across sessions can be stale"; that is a
persistence and data-model change, not a copy fix, and it is carried rather than smuggled into
a closeout lane.

**IMP20 closeout (2026-08-09).** All six lanes landed on `imp20-integration`. A–D and F were
implemented as **five concurrent `codex exec` runs** (gpt-5.6-terra, medium) in parallel
worktrees; E followed as the serial tail. Merge train **F → D → C → B → A → E**, keep-both by
design. **Final state: 611/611 test files, 7,949 passing / 2 skipped, 0 failures; six gates
green; build green; bundle entry 295.41 / boot 493.87 / total 1030.65 kB gzip** — the whole
round cost **under half a kilobyte** against budgets of 340 / 520 / 1050.

**Parity moved exactly as scoped:** 408 · 139 → **143 agent-run** · 185 → 186 reviewed-local ·
84 → **79 manual-only**, over 8 registries (was 7). Four of five lanes hit their spec-predicted
counts to the digit. Lane A reported **142/81 against a predicted 143/80 and explained why** —
`editor.layer.toggle-layer-mask` was already agent-run through the layer-stack tool, so a
second reachability row would be a duplicate claim on one command rather than new reach; it
excused the member instead (2 → 3 excused). That is the table working as designed.

**The merge was cheap because the spec made it cheap.** The common brief's §2 named every
shared registry and mandated line-additive, one-entry-per-line edits, so five lanes produced
**one** conflict needing judgment: lane A carried an *unmodified* copy of the capability-catalog
line lane B had rewritten, where blind keep-both would have duplicated the entry and restored
the stale description. One mechanical trap is worth recording: a keep-both splice across a hunk
boundary silently dropped a closing brace in `agentExecutionPolicy.ts` — typecheck caught it
instantly, so typecheck **between** merges, not only at the end.

**The gates-only call landed exactly where it was flagged.** Every lane was green on its own
scoped tests; the end-of-round suite showed **17 failures across 8 files**. Sixteen were pinned
closed-set or derived-count assertions the widening legitimately changed (`AGENT_TOOL_NAMES`
16 → 18, capability classes 21 → 22, `AGENT_SELECTION_OPERATIONS_V1` 8 → 9, plus UI copy
deriving those counts); they were updated as exact literals, never relaxed to `toContain` or a
self-comparison. **The seventeenth was a real defect**, and only the checkpoint could have found
it: lane C added Color Range's `combine`/`criterion`/`feather` to
`AGENT_PROVIDER_PHOTO_ACTION_SCHEMA` instead of `AGENT_MANAGE_SELECTION_SCHEMA`, so
`apply_photo_action` advertised three parameters its own parser rejects **and Color Range's
combine mode, criterion, and feather were unreachable through the provider surface** — the
feature shipped half-wired with every lane gate green. Production code was fixed; the test was
left untouched because it was right. Standing lesson, consistent with IMP18's: a lane's own
scoped suite cannot see a cross-lane surface, and a pinned closed-set assertion is the only
thing that notices a parameter landing on the wrong tool.

**Lane detail.** **A** shipped `gimpshop.manage_layer_mask` + ADR 0018 + the new
`layer-mask-authoring` class split out of `masks-and-merge` (creation is `reversible-edit` per
the pin; `apply`/`delete` stay manual-only), with fail-closed tests asserting history *identity*
is unchanged — proof through the real store that no command was pushed. **B** went beyond spec
with **two** human gestures (approve encoding, then request browser download) and a spy test
proving the tool never reaches mint/consume. **C** added the 9th selection op with no pixel port.
**D** moved no authority at all — the parity gate confirms it. **E** extracted 5 clusters,
6,639 → 6,531 lines, and **declined** a sixth at 13 injected ports under the ≤6 rule inherited
from IMP19-E2; under-delivery with a recorded port count is the correct outcome. **F** closed
all four carried items, deriving "no tool can propose this class" from
`AGENT_TOOL_NAMES × AGENT_STEP_TOOL_CLASS_V1` rather than a hardcoded ten, so it already
accounts for A's new class.

**Not verified, explicitly:** nothing in this round has been exercised in a browser. The GPU
halves — C's composite readback for Color Range and A's mask allocation through the resource
bridge — are unreachable from any Node harness, and lane C said so in its own report. Playwright
was not run. Both remain owner checklist items, alongside the IMP19 carry-overs (live-key
cassette recording, workstream I) and the deliberately deferred stable saved-selection slots.

## IMP21 — Agentic depth round: layer authoring, core photo ops, preset breadth, mutation economics, tool-surface integrity, keyless coverage (opened + landed 2026-08-10)  ✅

**Trigger:** owner direction to keep improving the agent, scoped by measurement rather than
guesswork. Three findings set the round. (1) **IMP20 gave the agent masks but nothing to mask** —
the parity table said so in its own rationale: *"Stack authoring with no typed verb;
manage_layer_stack creates groups only."* (2) The agent had **49 effect ops including a long tail
of stylize filters but could not do levels, curves, color-balance, or hue-saturation** — the four
most fundamental tonal/colour tools — excluded not by a safety judgment but by a scalar-only
`defaultValue` filter in `agentEffect.ts`. (3) The editor ships **24 look presets and the agent
carried 3**, for a portable-plan reason rather than a safety one.

**A pre-round fix, and the reason lane E existed.** Scoping found a live defect in IMP20's
flagship lane: `gimpshop.manage_layer_mask` was wired through the parser, execution policy,
provider catalog, capability catalog, and parity table but was **missing from
`proposalSideEffectV1`**, so mask proposals classified as `'none'` — consuming no mutation budget
and never triggering the post-mutation visual-evidence requirement. All six gates and 7,949 tests
were green over it; it was found by reading. Fixed on main (`495c966`) with a closed-surface guard
pinning every tool's side effect, verified to fail without the fix. That made **two** IMP20
defects of the identical shape — a lane wiring N of N+1 spots in a hand-maintained parallel list —
and the round's common brief turned both into binding RULE 1 (mandatory scoped runs of
`agentRunProtocol.test.ts` + `agentProviderTurn.test.ts` for any tool change) and RULE 2 (an
explicit surface walk in every final message).

**Lanes:** ✅ **A** layer authoring (`add-layer`, `add-adjustment-layer`; op ids validated against
`AGENT_EFFECT_OPS_V1`, not `AdjustmentOpType` at large, so an op the agent may not apply as an
effect cannot become applicable by wrapping it in a layer) · ✅ **B** core photo ops (bounded
fixed-length numeric-array parameter encoding; **49 → 53 ops**, admitting levels, color-balance and
hue-saturation, and **declining curves** by the spec's own condition — an unbounded spline is not a
shape the provider may author) · ✅ **C** look-preset breadth (3 → **all 24**, pinned by a
*derivation* `AI_TREATMENT_PORTABLE_LOOK_IDS === OP_PRESETS.map(p => p.id)` so a new preset is
carried automatically or a test tells someone to decide) · ✅ **D** mutation economics (ADR 0020 +
a regression pinning the measured costs; parity provably unchanged) · ✅ **E** tool-surface
integrity (`agentToolSurface.ts`: one `Readonly<Record<AgentToolNameV1, …>>` carrying side effect,
args parser, provider schema, step copy, capability class and policy branch) · ✅ **F** keyless
agent coverage (local-planner canary with zero provider dispatches).

**Execution:** six concurrent `codex exec` runs (gpt-5.6-terra, medium) in parallel worktrees
`~/.gimpshop-worktrees/imp21-{a..f}`. Merge train **D → F → A → B → C → E**, with **E last by
design** — it restructures the shared registries every other lane writes against, so merging it
first would have left five lanes editing a structure that no longer existed. Owner chose
gates-only per lane again, with the suite at the end.

**Final state: 615/615 test files, 7,963 passing / 2 skipped, 0 failures; six gates green; build
green; bundle entry 295.41 / boot 493.87 / total 1032.12 kB gzip** against budgets 340 / 520 /
1050. **Parity 408 · 139 → 170 agent-run · 159 reviewed-local · 79 manual-only** — across IMP20 and
IMP21 the agent went from 139 to 170 reachable commands.

**Two merges needed judgment, both cross-lane and both invisible to any single lane.** (1) Lanes A
and B *together* made `editor.layer.new-levels-adjustment-layer` reachable though neither did
alone; A had excused the op with "both remain outside the scalar-safe effect vocabulary," true at
its branch point and false once B admitted `levels`. Resolved by promoting the command, adding the
reachability row, removing the now-false excusal, and rewriting the curves rationale to record B's
declination. (2) The capability catalog hit IMP20's exact stale-copy pattern again — B and C each
carried the other's line unmodified, so blind keep-both would have reverted one.

**The end-of-round suite found 3 failures, and one was not a stale literal.** Lane C's widening
made `clarity-pop` a legitimately carried look, so a fixture previously refused *by id* is now
refused by the *snapshot vs. audited policy* check — the guard held by a stronger mechanism. But
that fixture had been carrying **the only end-to-end proof that an unsupported look id is
refused**, and the widening silently removed it. The checkpoint restored it with a
`not-a-portable-look` case rejected before preflight, rather than merely updating the message.
This is the second round running in which the only real finding came from reading a failure
instead of bulk-updating it.

**Lane E's guarantee was verified, not accepted.** Deleting a tool's entry from
`AGENT_TOOL_SURFACE_V1` now fails the build with `TS2741`. IMP20's Lane A defect class is
structurally impossible going forward; the Lane C class (a parameter landing on the wrong tool's
schema) remains test-detected rather than compile-prevented.

**Tooling:** `~/.claude/bin/codex-handoff.sh` gained **`-o DIR`**, writing a predictable
`<name>.last-message.md` plus a `<name>.receipt` carrying `exit`, `branch`, `commits_since_base`,
`dirty_files` and **`produced_work=yes|NO`**. This exists because an IMP20 lane exited 0 with a
thoughtful final message and zero commits; "finished" and "did work" are different questions and
the receipt answers both without scraping stdout.

**Not verified, explicitly:** nothing in this round has been exercised in a browser, and
Playwright was not run. Curves remains outside the agent vocabulary by deliberate declination.
The IMP19 carry-overs stand: live-key cassette recording and workstream I — though lane F's
keyless canary is the first real step toward unblocking the latter without a credential.

## IMP22 — Agentic breadth + browser truth: anchors, document geometry, geometry selection, continuation carry, schema binding, the first browser run in three rounds (opened + landed 2026-08-10)  ✅

**Trigger:** owner direction to keep improving the agent. Scoping measured the remaining
reviewed-local mass and found it clustered: 16 anchor snaps ("the transform vocabulary has no
anchor operation"), 8 geometry selections ("not one of the eight selection operations" — a stale
count), 6 document-geometry commands, plus three structural debts carried on the record: the
IMP20 Lane-C defect class still only test-detected, ADR 0020's continuation "loses run-local
context," and two consecutive rounds closing with *"nothing has been exercised in a browser."*
Scoping also found the agent-run browser specs matched **no project in the primary Playwright
config** — `--list` returned "No tests found" (they live under the separate
`playwright.agent.config.ts`, which simply had not been run in rounds).

**Lanes (six concurrent `codex exec` runs, gpt-5.6-terra medium, worktrees
`~/.gimpshop-worktrees/imp22-{a..f}`, merge train D → F → B → C → A → E, E last by design):**
✅ **A** anchor vocabulary (`transform_layer` gains a closed 8-anchor × canvas/selection
operation; 16 promotions; no-selection refusal matched to the editor) · ✅ **B** document
geometry (`resize_canvas` gains flip-horizontal/vertical + rotate-90-cw/ccw; 4 promotions;
**image-size resample declined** — lossy, method choice is aesthetic; two-flips/four-rotations
identity tests) · ✅ **C** selection from geometry (`manage_selection` gains
`selection-from-geometry` with layer-bounds/text-outline sources × the existing combine enum;
8 promotions; followed the editor's real commands rather than the spec's `layer-alpha` guess —
Alpha-to-Selection is a separate canvas-readback command and stays reviewed-local) · ✅ **D**
continuation carry (seed v2: ordered closed-code mutation digest + final revision, threaded into
the next segment's first turn as information-not-authority; parity provably unchanged) · ✅ **E**
schema binding (provider schemas now defined **at** `AGENT_TOOL_SURFACE_V1` entries;
`agentProviderTurn` exports are derived readers; byte-identical wire proven by a committed
serialized snapshot; moved-parameter experiment run and reverted honestly — the Lane-C class is
now single-ownership + whole-wire-snapshot detected, not type-level prevented) · ✅ **F** browser
truth (restored a runnable keyless agent-run project, repaired the drifted specs, extended over
the IMP20/21 surface, and **ran it**).

**Every lane hit its predicted parity exactly. Final: 408 decisions · 198 agent-run ·
131 reviewed-local · 79 manual-only** (170 → 198; across IMP20–22 the agent went 139 → 198).
All six receipts: `produced_work=yes`, clean trees — the `-o` receipt mechanism from IMP21
caught the zsh `${lane^^}` launcher failure immediately on the first attempt.

**The browser run was the round's real story — four genuine findings, none visible to any Node
test:**

1. **Color Range never worked through the companion wire — since IMP20.** `parseAgentManageSelectionV1`
   capped the args record at 5 keys while its own canonical output carries 6 (defaults for
   feather/criterion/combine). The wire carries the canonical form; admission re-parses the
   wire; every color-range turn — mocked or live — died as `invalid-response` before a proposal
   card rendered. Fixed (cap → 6) with a **wire-idempotency guard**: every representative
   proposal's canonical form must re-parse to itself; verified to fail at cap 5. Third
   consecutive round in which a shipped defect sat under green gates.
2. **Lane C's replace-combine goal proof was dead code**: `/\\b(?:select|make)\b/` matches a
   literal backslash-b, so the most common phrasing was always refused (fail-closed, so safety
   held). Fixed + the missing `classifyAgentExecutionCall` geometry tests added.
3. **Adjustment-layer authoring stops the run**: `manage_layer_stack add-adjustment-layer`
   executes, the layer renders in the Layers panel, then the run stops itself with
   `document-changed-during-action`. First browser exercise of IMP21-A's path tripping the
   run's document-identity guard after its own committed mutation. Recorded as `test.fail()`
   with a repro comment; follow-up task spawned.
4. **Mobile first screen regressed (IMP21-era)**: on 390×720 the composer's accreted blocks
   (Plan Mode explainer, continuation card, budget HUD) push the primary action below the
   drawer fold — exactly what the first-screen spec protects. Reproduces at the IMP22 branch
   point. `test.fail()` + a design-decision task spawned (IMP18-C placed the toggle with the
   goal deliberately; the mobile layout is an owner call).

**And one deep product truth, learned by making the flagship spec pass honestly:** the
canonical select → mask → adjust composition **cannot ride one goal**. The execution policy
refuses any effect/adjustment while a selection is active (it would silently re-scope the node),
the mask executor deliberately keeps the selection, the clear proof literally requires the word
"selection," and any goal containing "selection"/"mask" alongside an effect is a spatial request
routed to human region review. The composition is therefore **three narrow reviewed goals** —
select+mask, clear, effect — which is the designed UX, and the flagship spec now proves exactly
that end to end in a real browser: admission, policy, execution, GPU compositing, journal, and
receipts, 7 provider round-trips, green in 11s. The e2e suite also surfaced that the v3
reviewed-procedure family's zero-companion invariant predated IMP19-H's local inbox poll — one
exemption comment brought all 17 back green.

**Merge notes:** the stale-copy pattern appeared again (CAPABILITY_MATRIX row carried by two
lanes; A's transform stepCopy vs E's table), resolved by splicing true edits; generated
artifacts were regenerated, never hand-merged; E's `LEGACY_*` constant shims (16 dead copies
that had silently absorbed A/B/C's live schema edits in the auto-merge) were deleted and the
lane edits ported into the table-owned schemas — the wire snapshot then pinned exactly the
three intended additions. One stale closed-set literal (selection vocabulary 9 → 10) updated
per its own "frozen and additive" contract.

**Final state:** full suite **615/615 files, 7,974 passing / 2 skipped, 0 failures**; six gates
green; build green; bundle
**entry 295.41 / boot 493.87 / total 1032.71 kB gzip** against 340 / 520 / 1050 with WASM and
install-precache clean; keyless agent-run browser suite **75 passed** (incl. the two
`test.fail()`-recorded defects) under `playwright.agent.config.ts`; `chromium-desktop`
**92 passed, 0 failed**. The end-of-round suite surfaced 4 UI-test failures, all one cause —
lane B retitled the `canvas-size` policy class to "Document Geometry" and four accessible-name
literals lagged; updated, no production change.

**Not verified, explicitly:** live-provider behaviour (no key, unchanged), the two recorded
defects above, real pointer gestures in the synthetic-input blind-spot catalog, deployment.
IMP19 carry-overs stand: live-key cassette recording, workstream I.

## IMP23 — One rich goal: plan-scoped authority, plan budgets, standing consent, and the first click-free plan run (opened + landed 2026-08-10)  ✅

Six parallel Codex lanes off `a21a0ee`, merged A → C → B → E → D → F, driven by three new ADRs
written before any lane launched: **ADR 0021** (plan step vocabulary v2 with a closed `operation`
slot; deferrable classes widened by `selection-algebra`, `layer-mask-authoring`, `text-creation`;
plan-scoped proof — a matched approved step waives goal-text parameter proof inside parser
clamps), **ADR 0022** (plan-derived budgets: 8-step plans, mutations = mutating steps ≤ 8,
observations = mutations + 1 ≤ 9, turns ≤ 16, journal 48; flat no-plan defaults 8/4/5 unchanged),
**ADR 0023** (plan-scoped standing preview consent: default-unchecked checkbox on the plan card,
persistent chip, one-click revoke, dies with the plan).

- ✅ **A — plan step vocabulary v2**: `operation?` on the wire (required iff the tool's closed
  vocabulary is non-empty), `AGENT_PLAN_STEP_OPERATIONS_V1` importing parser-owned vocabularies by
  identity, `unknown-operation` refusal, operation-aware drift, operation-bearing plan cards.
- ✅ **C — plan budgets**: derivation at approval, `AGENT_RUN_DEFAULT_BUDGET_V1` split from the
  raised wire ceilings, burndown HUD shows the live plan budget, plan segment restarts at turn 0.
- ✅ **B — widening + plan-scoped proof**: five-class deferrable literal, `approvedPlanStep`
  option in `classifyAgentExecutionCall`, pending-step projection liveness-gated, negation
  refusals intact under a matched step.
- ✅ **E — local planner composite recipes**: "warm vintage look" (R1) and "select the
  background, mask it, and add a vignette" (R2) as closed lexicon recipes that propose v2 plans
  and follow them keylessly.
- ✅ **D — standing preview consent**: extractable state machine, checkbox + chip, five death
  paths, receipts byte-identical.
- ✅ **F — browser truth**: six merged-contract probes; all shipped green after integration.

**Integration findings (the round's real value — all invisible to green Node suites):**

1. **Plan Mode was structurally unreachable since ADR 0013 shipped.** Admission required the
   trust dial at Review At Milestones; the dial needs a live ADR 0010 grant or Procedure M
   schedule evidence; `milestoneEvidence` is wired to no caller; grants need a live run id; run
   ids mint at dispatch; grants expire when a new run mints; a plan must arrive on turn 1. No
   operator on a fresh document could traverse the chain, and no e2e had ever approved a plan
   card. **ADR 0021 §Decision 4** (integration amendment): the approved plan card is itself the
   re-timing consent — admission and step evaluation no longer read the dial;
   `plan-dial-unavailable` retired. The ADR 0014 policy term stays the leading guard.
2. **R2 could never complete**: the exact effect command refuses `selection-active`; the recipe
   now clears its mask-captured selection before the effect (4 steps).
3. **Reviewed procedures silently widened 4 → 8** by riding `MAX_AGENT_MUTATIONS` as the raised
   wire ceiling; rebound to `AGENT_RUN_DEFAULT_BUDGET_V1` per ADR 0022's own boundary.
4. **Click-free completion needed three seams closed**: the standing grant now survives through
   the completed plan's terminal verification; a plan-consented deferral pause auto-continues
   (one-shot, revocation clears it); a clean `finish` after a completed plan skips the
   acknowledgement click — the milestone Keep/Undo review still follows and still blocks the
   next run. A matched plan step also satisfies the goal-derived spatial guard for its own
   whole-document effect.
5. **ADR 0022 ceiling fallout**: 15 stale downstream tests (histograms 1..16, rewind/rollback
   ledgers at 8/9, out-of-range fixtures) re-derived from constants.

**The headline behaviour, browser-proven keylessly:** type "Select the background, mask it, and
add a vignette." → plan card with four operation-named steps → one approval (checkbox ticked) →
four mutations + terminal verification execute click-free in ~13 s → run finishes at the
milestone review with four Keep/Undo cards, all undoable. With the checkbox unticked, every
preview still asks per-generation, exactly as before.

**Verified at the tip (`4341c61` on `imp23-integration`):** vitest 616 files · 7,993 passed ·
2 skipped; six gates green; parity unchanged 408 · 198 · 131 · 79 (delta zero as predicted by
all six lanes); build green; bundle entry 295.41 / boot 493.86 / total 1032.75 kB gzip
(budgets 340/520/1050), WASM + install-precache clean; keyless agent-run browser suite
**81 passed**; `chromium-desktop` **102 passed**.

**Recorded gaps:** browser-level drift teardown (`test.fail()` probe — the scripted-companion
harness fails the post-approval preflight; task chip spawned), the two IMP22 defects
(adjustment-layer stop, mobile composer), live-provider behaviour (no key), IMP19 carry-overs.

## IMP24 — Keyless Agent Run ships: the feature becomes reachable (opened + landed 2026-08-10)  ✅

Six parallel Codex lanes off `57f8663`, merged A → B → C → E → D → F, driven by **ADR 0024**
written after a measurement, not a hunch: `vite.config.ts` defined the agent gate as
`command === 'serve' && …`, so **every production build tree-shook Agent Run away**. Four
improvement rounds (IMP20–23: 198 commands, plan mode, click-free runs) sat behind a switch only a
developer with two environment variables could flip — the same "wired, tested, unreachable" defect
class IMP23 found *inside* Plan Mode, one level up.

- ✅ **A — flag split**: `__AGENT_RUNS__` (build-time, default on) gates the UI;
  `__LOCAL_AI_COMPANION__` (serve-only) gates every provider transport, which is now behind a
  compile-time dynamic import. A permanent bundle-gate scan proves the companion route, provider
  endpoint, and model identity are absent from build output.
- ✅ **B — on-demand segment**: agent chunks emit under a stable `agent-lazy/` root, excluded from
  the install precache exactly as `raw-wasm/` and `litert-wasm/` already were; the budget split
  into precached vs on-demand with a named guard.
- ✅ **C — shrink**: secondary workspace surfaces (capability browser, policy editor, conversation
  thread, output workspace, milestone review, checkpoint list, shortcuts) deferred behind honest
  Suspense fallbacks.
- ✅ **E — lexicon breadth**: new keyless composite recipes, each with a test that runs **every
  step through the real executors** against a real document (IMP23's lesson, applied).
- ✅ **D — keyless-first UX**: the shipped presentation describes an on-device engine instead of
  an offline Gemini; starters and capability counts derive from the planner's own constants; the
  refusal teaches an alternative instead of listing forbidden verbs.
- ✅ **F — shipped-artifact truth**: a new Playwright project (`playwright.shipped-agent-run.config.ts`,
  port 4294) that runs against `npm run build` + preview, not the dev server.

**Integration findings — the shipped-artifact suite justified the whole round:**

1. **The round's core promise was broken.** `LocalAgentRunShortcut` — a ~1 kB top-bar button with
   no agent imports, rendered whenever the Project Hub is closed — had been assigned to the
   `agent-run` manual chunk, so opening **any document** pulled the entire ~202 kB segment. Every
   visitor would have downloaded the whole feature body on first use of the editor. Notably the
   guarding spec had been *green*: it asserted `lazyRequests.length > 0` after opening, which
   cannot distinguish "on open" from "long before open". Making the assertion match its title is
   what exposed the defect.
2. **Offline was a blank page.** `public/sw.js` matched the cache with `Vary` honoured; precache
   entries are stored from worker-issued requests (no `Origin`) while page module-script requests
   carry one, so on any host answering assets with `Vary: Origin` every entry was rejected.
   One line: `{ ignoreVary: true }`. Pre-existing, but it defeats the offline half of this round.
3. **An existing invariant caught lane A** spelling the model literal in two files
   (`gemini-model-literal.test.ts`); the workspace now imports it from the registry and the new
   gate builds its needle from parts, the same device the invariant test uses on itself.
4. **Lane C's shrink made the precached number worse** (1071 → 1086.6) because its newly deferred
   surfaces escaped B's `agent-lazy/` rule. Widened the rule to the `Agent*` family after verifying
   every one of those components is reachable only from the workspace.
5. **The keyless path named a provider** in its status copy ("approve the next Gemini turn").

**The measured install cost, recorded honestly (ADR 0024 §Measured outcome).** ADR 0024 as written
promised non-users **zero** additional bytes. That was wrong and the ADR now says so: shipping
Agent Run costs every visitor **+30.23 kB gzip** (1032.76 → 1062.99) — ~7 kB of protocol/policy
code a precached non-agent consumer also imports, and ~23 kB of chunk-fragmentation from carving a
190 kB feature out of Rollup's automatic chunking pool. Two alternatives were measured and
rejected: content-based `agent-lazy` routing (**1246 kB precached**, far worse — without the
`manualChunks` force Rollup merges agent modules into chunks shared with precached consumers) and
further splitting (~0.34 kB overhead per new chunk). 5.8 kB was recovered by deferring
`procedureSkillInstantiation`. `PRECACHED_JS_GZIP_BUDGET_BYTES` repriced 1050 → **1080 kB** with
the derivation at the constant and the pin updated deliberately.

**Verified at the tip:** vitest **618 files · 8015 passed · 2 skipped**; six gates green; parity
unchanged **408 · 198 · 131 · 79** (delta zero as all six lanes predicted); build green; budgets
entry **296.71**/340, boot **499.11**/520, install-precached **1062.99**/1080, on-demand
**201.77**/300, WASM + install-precache clean; **shipped-artifact suite 6/6 with no expected-fail
markers**; dev-server `chromium-agent-run` **81 passed**; `chromium-desktop` **102 passed**.

**What this means:** Agent Run is reachable by every user of a production build — keylessly, with
no backend, no credential, and no network request. The provider path's exposure is unchanged:
still dev-server-only, still absent from build output.

**Carry-overs:** the live-key cassette recording (`npm run automation:agent-gemini-canary --
--record`) still blocks IMP19 workstream I after five rounds; browser-level plan-drift teardown
(harness gap, task chip); the two IMP22 defects; live-provider behaviour remains unproven.

## IMP25 — Agent cost budgets are not authority budgets (landed 2026-08-11) ✅

**Acceptance/result:** ADR 0025 separates the frozen Agent Run cost projection
(`20` turns / `12` visual observations) from the frozen authority projection
(`4` mutations) before their unchanged three-key wire grant is composed. Wire
ceilings admit `32` turns and `24` observations while `MAX_AGENT_MUTATIONS = 8`,
confirmation, UI gates, allowlists, receipt version, and receipt exact-key
grammar remain unchanged. Dispatch is 30 ms (2,000 RPM, retaining headroom
below the 4,000 RPM provider capacity); Fast/Detailed planning routes are
3/2,048 and 6/8,192 respectively. Phase A moves Plan Mode teaching from the
system instruction to the first user payload and proves byte-identical
Gemini-compatible system instructions across successive turns. Phase B
explicit caching is intentionally not shipped: current official Gemini
documentation describes the GenerateContent cache field and TTL lifecycle but
does not publish the minimum cacheable-input token value for both active
models, so its required contract check cannot be completed.

## IMP26 — Visual history scrubber (2026-08-11) ✅

History now has a bounded, panel-local visual cache: each row has a compact 112 px composite thumbnail when an
exact retained state is available, otherwise a neutral placeholder. Hover and keyboard focus use the same cached
render-only preview over the canvas; leaving restores the live composite without a document mutation, revision bump,
history action, or dirty-state change. Composite readback is lazy and never runs in the synchronous history-push path.
The LRU holds at most 1 MiB of retained image-string bytes, cancels on panel close/document change, and contributes to
the existing History Memory meter while respecting the remaining history byte headroom. Tests cover no capture on
push, LRU accounting, renderer-unavailable placeholders, cancellation, revision/history non-mutation, and focus/hover
parity. Bundle measurement and final verification are recorded with the IMP26 handoff.

## IMP27 — Canvas-anchored annotations (2026-08-11) ✅

Native `.gimpshop` documents now carry optional, version-1-compatible document-space annotations: concise review
notes with an image-pixel anchor, text, and timestamp. A human-only View/command-palette placement flow opens a
constant-screen-size, keyboard-operable DOM pin over the WebGL canvas; notes can be edited, dragged, nudged, deleted,
or hidden without treating the overlay as image content. Add, move, edit, and delete are reversible history commands;
uninterrupted text edits or drag frames for one note coalesce to one undo step. Empty annotation lists stay omitted
from project manifests so legacy project bytes retain their prior shape, and old version-1 archives load with `[]`.

Acceptance coverage proves metadata persistence, legacy loading, undo/redo/coalescing, accessibility/viewport
anchoring, no-dirty visibility toggling, and the annotation-free pixel boundary for export, flatten, library flattened
snapshots, bounded composite snapshots, history thumbnails, and agent observation previews. PSD and OpenRaster remain
intentionally unchanged.

## IMP28 — Pixel Provenance Inspector (2026-08-11) ✅

**Acceptance/result:** View > Inspect Pixel Provenance… arms a human-only, one-shot crosshair. The next primary
canvas click dynamically loads a read-only inspector and evaluates bounded GPU checkpoints through the normal
compositor and `CompositorReadback`; pointer movement never evaluates, and the document revision, history, and dirty
state remain unchanged. The inspector presents source, enabled/disabled adjustment nodes in order, layer styles in
their real below/above placement, mask, opacity, and actual backdrop blend for every visible layer, retaining the
renderer's group and clipping traversal rather than duplicating shader math on the CPU.

Rows remain in pipeline order but are ranked by CIE76 ΔE. Consecutive sub-ΔE-1 adjustment/style rows collapse into an
expandable summary, while source, mask, opacity, blend, and the largest evaluated contributor stay visible. The
headline names that largest contributor. A 64-checkpoint cap bounds work and explicitly reports unranked omissions.
Pointwise stacks use a one-pixel canonical readback; any spatial, style, mask, opacity, or blend checkpoint declares
that it came from the full-resolution renderer. If WebGL is unavailable, the dialog reports that state without retrying.

Focused coverage proves perceptual collapsing, cap/read-only semantics, strict GPU caller-state restoration for 8- and
16-bit one-pixel readback, no pointer-move invocation, and keyboard/screen-reader navigation with numeric color values.
The final typecheck, build, bundle, and suite evidence is recorded with the IMP28 handoff.

## IMP29 — Outcome-driven repair loop (specified 2026-08-11; delivered inside IMP30 Round 0) 🔵

**Spec:** `.codex/imp29-outcome-repair-loop.md`. **Decision:** ADR 0026, an amendment to ADR 0020 and
ADR 0025.

**The thesis.** Agent Run already measured whether an edit achieved its stated goal and then did
nothing with the answer: `agentOutcomeAssertion.ts` evaluates sixteen outcome metrics in basis points,
and the only consumers were two badge components. The agent checked its own work, found it wrong,
reported it, and stopped. The mechanical blocker was that mutation authority is monotonic — a revert
never returned the unit its attempt consumed — so with `maxMutations: 4` three failed attempts at one
target exhausted the budget before a success could land.

**Decision:** a repair attempt that reverts its checkpoint refunds the mutation-authority unit it
consumed, under proof and under a cap. Only a proven `AgentMutationRevertReceipt` refunds, because the
refund rests entirely on the document being byte-identical to its pre-attempt state; a failed, partial,
or unproven revert refunds nothing and ends the loop. `MAX_AGENT_REFUNDED_ATTEMPTS = 8` per run and
`MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET = 3` bound it. Turns and visual observations are spent per attempt
and never refunded, so after ADR 0025 provider capacity — not document authority — is what limits
iteration, which is the intended outcome. Six terminal outcomes stay distinct: `repaired`,
`non-converging`, `retry-budget-exhausted`, `refund-cap-reached`, `revert-failed`, `not-retry-eligible`.
The convergence guard, not the attempt cap, is the load-bearing one: an attempt that does not move the
governing metric strictly closer to its target ends the loop.

**Reachability was decided in the ADR, not left to the wiring.** The automatic revert → refund →
re-attempt path runs only under milestone-deferred review, which already auto-reverted a failed deferred
edit; extending it adds no reach. Under the default **Review Every Change** posture nothing is reverted
automatically — an `AgentRepairOfferCard` presents the measured per-metric shortfall with **Undo & Try
Again** / **Keep Reviewing**, and the operator's click both performs and proves the revert. Reverting
for them would delete a decision point they hold today, which is new authority; making that posture
automatic needs its own ADR.

**Two spec claims turned out to be wrong about the code, and the ADR overrides the spec on both.**
The spec called for bumping `AGENT_RUN_RECEIPT_VERSION` to v2 with a retained v1 reader; the receipt
version does **not** change, because the reverted-attempt and refunded-unit counts are derived from the
journal rather than carried on the wire, exactly as `provenMutations` and `mutationAuthorityConsumed`
already were. A count computed from the record cannot drift from the record, which is the stronger form
of "a refund never erases evidence"; pre-ADR-0026 receipts carry zero reverted attempts and parse
identically, so no migration exists. The spec also placed predicate targeting in IMP30; IMP30 is instead
the harness UX overhaul, and predicate targeting remains unscheduled.

**Status.** The library layer (`agentRepairLoop.ts`, `agentRepairLedger.ts`), the receipt accounting,
the workspace wiring, and the operator-facing offer card all landed as part of IMP30's Round 0 rather
than as a standalone milestone, so this entry stays 🔵 until IMP30's own typecheck, build, and suite
evidence is recorded. `maxMutations`, `MAX_AGENT_MUTATIONS`, and `AgentRunBudgetV1`'s three-key shape
are untouched.

## IMP30 — Agent Run harness UX overhaul (opened 2026-08-11) 🔵

Four rounds, run serially, each round's lanes in parallel. Only **R0 is underway**; R1–R3 have not
started.

- 🔵 **R0 — foundation**: the receipt-audit fix below, the ADR 0026 repair loop (IMP29 above), and four
  library lanes (preflight, outcome record, budget library, vocabulary) that the later rounds build on.
- ⬜ **R1 — workspace decomposition**: break `AgentRunWorkspace.tsx` apart so R2's lanes can edit it in
  parallel without a merge slate. **Partially done by IMP58** (9,203 → 8,744 lines, five
  presentational regions extracted, behaviour-neutral and proven so). Still ⬜ because the remainder
  is blocked on something R1 did not know about: `AgentRunWorkspace.regions.test.ts` reads the file
  as **text** and lexically pins primary actions, plan/proposal review, rollback and ledger mounts
  inside it, and `providerRecipientCopy.test.ts` scans the same file for consent copy. Moving those
  regions out would silently weaken two safety guards, so R1 is now a milestone about **rewriting
  those source-scanning tests to follow the code**, and only then moving the code. See IMP58.
- ⬜ **R2 — six parallel UX lanes**.
- ⬜ **R3 — navigation shell**.

**R0 measured evidence.** `npm run typecheck` clean · `npx vitest run --no-file-parallelism` 639 files
/ 8,183 passed / 2 skipped, zero failures · `npm run build` clean · `docs:check`, `ui:contract:check`,
`automation:check`, `automation:artifacts:check` all pass.

Bundle at R0 tip: entry **300.63** / 340 · boot **504.80** / 520 · install-precached **1074.78** / 1080 ·
on-demand Agent Run **205.82** / 300 kB gzip; shape guard clean.

**Corrected baseline — read this before attributing any future bundle growth.** The last figures
recorded here were IMP24's (1062.99 precached). Commit `7e0eab1` shipped four editor features and
recorded no budget line, so it silently carried precached from 1063.04 to **1074.70** (+11.66) and boot
from 499.12 to **504.78** (+5.66). Measured per-chunk, that growth is entirely IMP25–27 editor surface —
`pixelProvenance` +3.00, `PixelProvenanceInspector` +2.40, entry +3.90, `cullKeys` +1.72 — and **none of
it is Agent Run**. Against that true baseline IMP30 R0 cost **+0.08 kB precached** and +4.00 kB
on-demand. Baselines from before `7e0eab1` will overstate IMP30 by ~11.7 kB.

> **Headroom figures in this block are a dated snapshot, not a live budget.** They were measured at
> IMP30 R0 and every line below is historical. The `5.22` precached figure in particular went stale
> and was later planned against as though current — it caused one design to declare itself infeasible
> on budget grounds that did not exist. **Measure with `npx vite-node scripts/check-bundle-budget.ts`
> against your own build before sizing anything.** Most recent measurement (2026-08-12, post-J1
> fixes): precached **12.70** · boot **14.25** · entry 38.60 · on-demand 74.37 kB free.

Remaining headroom *(as measured at IMP30 R0 — see the note above)*: precached **5.22** · boot
**15.20** · entry 39.37 · on-demand 94.18 kB. R1 fits —
every file it creates under `src/ui/automation/runWorkspace/` is force-assigned to the lazy `agent-run`
chunk by `vite.config.ts:237`, so decomposition relocates bytes already in the on-demand segment. **Boot
is the budget at risk for R3**, not precached: a navigation shell is boot-path work and boot has 15.20 kB
left. Measure at each lane's tip, not at round end.

**A chunking fragility to know about.** `agentRepairLoop.ts`, `agentRepairLedger.ts`, and
`agentOutcomeRecord.ts` live under `src/lib/automation/agent/` and so match neither `manualChunks`
predicate at `vite.config.ts:235-238`. They stay out of precached weight only because
`onlyExplicitManualChunks` (`vite.config.ts:199`) drops them to Rollup's automatic chunking, which groups
them into the Agent Run graph's private chunk — and that chunk reaches `agent-lazy/` because its
*fallback* name is taken from its last ordered module, `agentRunReplay.ts`, which happens to satisfy
`chunk.name.startsWith('agentRun')` at `vite.config.ts:206`. The module order is stable across builds,
and the gate fails loudly rather than silently if it changes, but it is a naming accident rather than a
rule. Do not "fix" it by widening the predicate to `src/lib/automation/agent/`: that was measured and
costs **+19.05 kB precached and +46.30 kB boot**, because 27 modules under that path are genuinely
dual-use on the entry path, and it emits a boot-critical chunk that the install precache excludes —
breaking the offline shell.

**Two pre-existing failures fixed to clear the way.** `main` had been red since `0eab14c`, before IMP30
opened. (1) `scripts/agent-run-gemini-canary.ts` read the real repository corpus with no injection seam,
so committing one cassette in `0eab14c` made the `cassette-corpus-empty` branch unreachable and its
network-abstinence test stopped testing abstinence; a `cassetteRoot` dependency now lets the test own an
empty corpus. (2) `AppShell.tsx`'s narrow-drawer initial-focus loop focused unconditionally on its first
frame, taking focus back from wherever it had legitimately moved — a ~16% flake (4/25 runs) and a real
one-frame accessibility fault for anyone who Tabs while the drawer opens. The first attempt now carries
the same "focus has not gone somewhere deliberate" precondition as the rest: 12/12 clean after.

**A receipt-parser security fix landed in R0 (`agentRunReceipt.ts`).** Two predicates were too loose,
and only together did they matter. `hasValidSuccessfulSemantics` returned `true` immediately for any
journal entry whose `outcome` was not `ok`, so a rejected, failed, or skipped entry skipped every
remaining semantic check; and the ADR 0026 refund count matched on `summaryCode` alone. A receipt could
therefore carry forged non-`ok` entries bearing `repair-attempt-reverted`, each subtracting from the
mutation-authority ceiling the parser checks the journal against — so a receipt declaring zero mutations
could carry four proven ones, and then render its refund evidence as though it were proof. Both
predicates are now tightened: the summary code is rejected outright unless the entry is an `ok`
mutation performed by `gimpshop.revert_last_agent_change`, and the count that widens the ceiling
applies the same four conditions itself rather than relying on a later loop that runs after the
comparison. Regression coverage is in `agentRunReceipt.repair.test.ts`, describe block "Agent Run
receipt refund forgery".

---

## J1 review response — persona-driven defect pass (2026-08-12) ✅

`docs/comments/project-manager-sr-graphic-designer-J1.md` is a documentation-only evaluation written
in the voice of a 20-year Photoshop user who also runs a team's schedule. It produced ten ranked
complaints. A six-lane design workflow answered each one with a grounded design, adversarially
reviewed; the resulting sequence lives in `.codex/j1-response-plan.md`. This entry records what
**shipped** from it.

**Landed here (the XS/S items, plus one correction that was blocking estimates):**

- **Tab ceiling 8 → 24** (J1 #7). `MAX_DOCUMENT_TABS` was a bare constant; the 512 MiB per-tab and
  1 GiB per-session byte caps are the real guards and still bind. **The value was never the
  constant** — two other caps were silently pinned to the same literal `8`, and raising the tab cap
  alone would have shipped two silent data-loss bugs: `MAX_RECOVERY_SESSION_RECORDS`
  (tabs past it get no crash checkpoint and report "Not protected") and
  `MAX_SAVED_SELECTION_DOCUMENTS` (the eviction in `selectionSlices` *deletes* the oldest
  document's stored selections, which live beside History and are not undoable). All three moved
  together; `MAX_SAVED_SELECTIONS_PER_DOCUMENT` is a different cap and deliberately stayed at 8.
  `documentTabs.capCoupling.test.ts` pins the three-way relationship. Note the plan's claim that
  `documentTabs.test.ts` "self-updates" was **half wrong** — it derives the fixture length from the
  constant but hardcoded `tab-7`; running it caught that, and the ids are now derived too.
- **Light-theme status contrast** (J1 #6). The accessibility manual documented this as live; half of
  it was already fixed (the Tailwind token-alpha defect, guarded by `check-ui-contract` rule 5) and
  half was real. Five fixed-palette classes — the "Planning Canceled" card's `yellow-400`, and the
  star ratings' `amber-400` in `CullMode` and `ProjectDetail` — moved to the theme-aware `warn`
  token (light 6.17:1, dark 7.01:1 on panel). Two `text-amber-300`-over-`bg-black/55` scrims stayed:
  fixed-over-fixed is theme-independent by construction. **`check-ui-contract` rule 6** now bans
  fixed palette hues in colour utilities unless the same line carries such a scrim; it was verified
  by reintroducing the defect and watching it fire, then reverting. `accessibility.md`'s known-gaps
  entry is rewritten to describe the closed state and to name the *remaining* exposure honestly
  (`--accent` / `--danger` as text sit below 4.5:1; 158 sites, its own piece of work).
- **Print Tier 0** (J1 #10). J1 wrote that the capability matrix "says it plainly." **It did not** —
  `docs/CAPABILITY_MATRIX.md` contained zero mentions of `cmyk`, `soft proof`, or `print`. A new
  **Deliver For Print** section states the boundary where a buyer decides fit; the Export dialog
  carries one line beside the format list; and the CMYK Halftone success toast now says "a print
  look, not a color separation", pinned by `wholeLayerFilterRegistry.test.ts` so a copy pass cannot
  shorten it away. The menu command was deliberately **not** renamed: the proposed title collides
  with the shipped GPU `halftone` op that `filters.md` already sets beside it.
- **CMYK output moved from "future work" to declined** in ADR 0017, with the arithmetic on record: a
  `B2A0` CLUT at 33 nodes is ~287 kB and `A2B0` is ~7.1 MB against a **1,080 kB** install budget,
  real press profiles are licensed, and an invented separation (`K = 1 − max(R,G,B)`, no black
  generation, no ink limit) would be worse than none because it ships as a *file*. Soft proofing
  stays open but unfunded.
- **A stale bundle figure corrected.** `PLAN.md`'s IMP30 R0 block recorded `precached 5.22` free.
  It is a dated snapshot, was read as current, and caused one design to declare itself infeasible on
  budget grounds that did not exist. The block now says so and carries the measured figure.

**Verified.** `tsc --noEmit` clean · `vite build` clean · bundle gate green (entry 301.40/340, boot
505.75/520, install-precached **1067.30/1080**, on-demand 225.63/300; this pass cost +0.10 kB
precached) · WASM allowlist clean · `ui:contract:check` clean at 6 rules · `docs:check` clean at 69
files.

**Not shipped, and why.** Pen anchors (J1 #1) and photo-action parameters (J1 #3) are both **L** and
are the two items that would change J1's deployment answer — they need specs before code, and the
working agreement is one milestone at a time. Character/paragraph runs (#2) is **XL**: its
no-regression proof cannot run here (`vitest` is `environment: 'node'`, there is no `canvas` package,
and `renderTextToPixels` calls `document.createElement('canvas')` — which is why `src/lib/text.ts`
has no test today), and its baseline change shifts every glyph on any layer that gains a run.
Straighten (#5) is **deferred on an owner call**: it sets non-zero rotation on every raster layer,
and both the ORA and PSD writers warn-and-drop rotation, so every straightened document would export
un-straightened. Mask unlink (#8) is **blocked on ADR 0027**: `maskLinked` is persisted and
search-indexed but read by nothing, and `compositeDirtyRegion.ts` maps both layer and mask edits
through the *layer* transform, so an unlinked mask would repaint the wrong rect under ADR 0016.

---

## IMP32 — Parameterised photo actions (specified 2026-08-12, shipped 2026-08-12) ✅

Spec: `.codex/imp32-photo-action-parameters.md`. Answers J1 #3. **L**, first in sequence.

21 of the 22 `WHOLE_LAYER_FILTERS` gain a descriptor-driven parameter dialog with live canvas
preview. Reuses the existing `EditorCommandParamSpec` union and `EDITOR_COMMAND_PARAMETERS_V1`
rather than inventing a descriptor type — that table is already the audited headless-parameter path
(Color Range is its precedent), and reusing it makes the automation surface free.

Four constraints the spec exists to carry: the commit transaction is **not** restructured (clip the
pixels, keep the whole-layer verified transaction); parameters **never** reach the
`apply-photo-action` recipe step schema, because `agentExecutionPolicy` vets `step.action` alone and
that would be an unADR'd authority expansion; autosave must be suppressed while a preview is live, or
preview pixels enter `resourceCheckpointRef` and become the document after context loss; and
no-regression is proved by asserting defaults are byte-identical to the current literals rather than
by 22 stored fixtures. Budget ≤ 4.0 kB precached.

**Closeout (2026-08-12, landed in the `j1-response-pass` merge `f4523a9`).** 21 filters gained the
descriptor-driven dialog (`wholeLayerFilterParams.ts` table + one `PhotoActionDialog`, no
per-filter components); History rows record non-default parameters via `photoActionHistoryLabel`,
and the dialog previews the exact string the History entry will carry. **Live canvas preview was
DEFERRED** (recorded in the spec): the autosave-suppression prerequisite is real but the preview's
value is mostly carried by the deterministic parameter labels, and the precached budget was better
spent on IMP33. Action signature is `(options?, params?)` — options first is the agent-gateway
structural-compatibility boundary and must not be reordered.

## IMP33 — Editable Pen anchors (specified 2026-08-12, shipped 2026-08-13) ✅

Spec: `.codex/imp33-editable-pen-anchors.md`. Answers J1 #1, their highest-ranked fix. **L**, serial
after IMP32 (both touch `CanvasView.tsx` and `MenuBar.tsx`; together they consume the precached
headroom).

The read path and the single commit door already exist — `updateVectorContent` validates
all-or-nothing, refuses locked layers, and re-rasterizes on both the do and undo hooks — so undo
correctness is solved. What is missing is a hit test, transient drag state, and pure edit operations
in a new `src/lib/vectorPathEdit.ts`.

**Scope-reduced from XL to L by deferring insert-anchor**: recovering a `(subpath, segment, t)` triple
is impossible from `flattenVectorPath`, whose `FlattenedSubpath` is `{ points, closed }` with no
segment index, and whose `appendCubic` subdivides adaptively so vertex index is not monotone in `t`.
That needs a real `closestPointOnCubic` solver — new math against a 6 kB allowance.

Three further corrections the spec carries: the overlay gate stays true during a `vectorEdit` drag,
so a live preview path is required and the interaction must carry derived content recomputed from
`startContent` each frame; `drawPenAnchors` cannot gain an argument because
`vectorLayerAnchorsInDocumentSpace` flatMaps the `(shape, subpath, anchor)` triple away before it is
called; and drags must map the current pointer with a fixed grab offset, never accumulate a delta,
because `documentToLayerPoint` returns a `-1e9` sentinel that `validateVectorContent` accepts as
finite. Budget ≤ 6.0 kB precached, measured after IMP32.

**Closeout (2026-08-13, two parts).** Part 1 (in `f4523a9`): pure edit module
`src/lib/vectorPathEdit.ts` (+24 tests; `MAX_REASONABLE_COORDINATE` sentinel guard; nearest-wins
hit test with handle tie-break — a handle never beats an anchor on a direct click) and the real
**Direct Selection tool on A** (not a penMode). Part 2 (worktree lane `imp33p2`, commit `6ac2576`):
the drag/commit interaction layer — anchor and handle drags as one History entry each through the
single `updateVectorContent` door, Alt breaks a tangent, arrow-key nudges coalesce into one entry,
Escape abandons with no entry, Inspector gains the anchor row with Convert/Delete, and the
endpoint-convert zero-tangent bug (before/after resolving to the same neighbour) was fixed by using
the anchor itself as the missing end. In-browser verified from the lane's own worktree build.
**+2.47 kB of the ≤6.0 kB precached allowance.** Both "not editable in this version" doc claims are
gone; the shortcuts table gained the `Direct Selection | A` row. J1's #1 request is closed.
Insert-anchor stays deferred as specced (needs `closestPointOnCubic`).

---

## IMP34 — the run surface tells the truth (2026-08-12) ✅

Four independent Fable design critiques — first-run UX, live-run information design, harness
capability, trust calibration — audited the Agent Run area; every load-bearing claim was
re-verified against the tree before implementation. The full collided slate is
`.codex/agent-ux-slate.md`; this entry records what shipped from its first tranche (tier 1, plus
slate items 2.1, 2.3-part, 3.3).

**Tier 1 — shipped copy and layout that later changes had silently invalidated:**

- The keyless build's mode tab said **"Gemini Run"** (hard-coded, predating ADR 0024's keyless
  pivot) — the first named concept a user met was a provider that is not there, beside an
  "On-device" pill saying the opposite. Renamed **Interactive Run** in every build; element ids,
  focus names, and the internal mode value stay as wire/test identity. ADR 0005 carries a dated
  naming note rather than a rewrite.
- The mid-run primary button said **"Approve Proposal Above"** while IMP30's regionization had
  moved the proposal *below* it, disabled at 45% opacity during the run's most decision-critical
  state. Now an enabled **"Go to Proposal Review ↓"** that hands focus to the card via the
  existing registry idiom.
- **Basis points left decision copy.** Expectation lines and the repair card speak percent and
  humanized metrics ("median brightness expected +1% to +5%"; "2.4% short of the expected
  change") via a compile-locked 16-metric display map; raw bp stays in `data-*`, receipts, and a
  collapsed "Measurement details" disclosure. The repair card also stopped explaining refund
  economics to the person deciding.
- **Viewport breakpoints inside a container-sized column**: the diff viewer and candidate rails
  rendered two-up at ~166px/cell at the workspace's 380px floor. Hand-rolled `@container` helpers
  (`.cq-inline`, `.cq-grid-pair`, `.cq-grid-thumbs`) in `index.css` — the plugin was not added
  because the manifest was shared with a live fleet. `ProjectAutomationWorkspace` was correctly
  LEFT on viewport breakpoints: it mounts as a viewport-sized dialog, so the slate's claim about
  it was wrong and the implementing agent proved it by reading the mount site.
- Mutating plan steps carry a visible `· edits the image` marker (was a test-only attribute);
  value+unit pairs can no longer wrap mid-number; the stale accessibility.md budget-narration
  entry now records the gap as closed.

**Capability — the plan card finds the user (ADR 0013 amended 2026-08-12):**

A matched composite goal ("Give this a warm vintage look." — the manual's own starter) refused in
the shipped build unless the operator had pre-armed a checkbox the starters never mention, and the
refusal code was a wrong diagnosis (`goal-unsafe-for-local-planner` for a *matched* goal). Two
halves, both landed: the planner now emits the plan-proposal for a matched composite regardless of
arming (the offer is inert by protocol — consumes no budget, executes nothing), and the workspace
admits it for local-planner runs (`armed` remains the provider path's outbound pre-authorization;
keyless offers have nothing outbound). Declines keep their exact semantics — never sequential
execution — under two new honest refusal codes. A/B-proven by test: the unarmed plan-card test
fails against the pre-fix admission line.

**A live Insights bug found during implementation, same family as `03a5c51`:** the insights
reader's exact-shape top level listed no optional fields, so every history row carrying a `rewind`
ledger (IMP18) or an `outcome` verdict (IMP30) was rejected as corrupt — the runs most worth
analyzing were exactly the excluded ones. Fixed with `optional: ['rewind','outcome']`, regression
proven (52 vs 56 pre/post), and a new `expectations` section aggregates verdicts **as counts,
never a percentage** — the interface doc carries the anchoring argument and the placement rule
(never adjacent to Approve).

**Trust:** the milestone-deferral grant now discloses the one fact it omitted — while review is
deferred, an edit missing its stated expectation is undone automatically (the advisory badge
becomes an actor). Pinned by test as deliberately-kept copy.

**Verified:** tsc clean · 8,540 tests pass (+30) · four byte gates green (install-precached
1070.95/1080; on-demand 226.76/300) · ui:contract clean · docs:check clean. The two e2e browser
suites carry updated locators and need a browser-env run before the next release.

**Remaining slate, awaiting owner picks:** partition-not-veto (ADR 0024 amendment), plan synthesis
for multi-clause goals (new ADR), the Jobs bridge for "apply this to more images" (new ADR),
streak-aware deferral offers (wants the new funnel data first), repair reachability for composites
(expectation templates + Compare Strengths wiring), HUD summarize-until-pressure, and the
progressive-disclosure pass on the first-run concept surface.

---

## IMP35 — light the dark machinery (2026-08-13) ✅

Second tranche of `.codex/agent-ux-slate.md`, executed under delegated owner picks (recorded in the
slate's "Owner decisions" section). Three agents on disjoint lanes plus an orchestrator wave.

**Plan synthesis (new ADR 0027).** "Warm it up and sharpen." is now one ordered, reviewable plan:
a closed clause grammar (`.!?,` except between digits; whole-word `and`/`then`), per-clause matching
that reuses the unchanged single-intent matcher, exactly-one-unique-top-score or the WHOLE synthesis
refuses (partition remains future work under an ADR 0024 amendment), 7 clauses + 1 observe = the
8-step plan bound. Values stay operator-authored at act time; a test pins that a synthesized act is
rejected without the ADR 0021 channel and admitted through it. New honest refusal codes
(`goal-clause-ambiguous` quotes the operator's own clause back; `goal-too-many-steps`).

**The repair loop is reachable keylessly (slate 2.2a).** Composite and synthesized steps carry
closed `{metric, sign}` expectation templates — with vibrance/black-white/selection/mask/clear
pinned EMPTY rather than inventing unfalsifiable predictions — and every multi-step plan prepends
one `inspect_image` baseline (cost, not authority, per ADR 0025). Bands are `[1, headroom]` against
a same-revision baseline and direction-only mid-plan, so overshoot can never false-fail.

**First-run UX.** Cmd/Ctrl+Enter now performs the current primary pipeline action (keymap gains
layered chords with disjoint gates; cheat sheet derives correctly); refusals carry a
"Show What It Can Do" redirect into the starters; starters auto-open once on a true first run
(session-only); one teaching line under Prepare, retired after the session's first preview;
"Expects:" became **"Agent predicts:"** everywhere, with the one-sentence three-voice explainer;
fail cards in milestone review state "Undo is the recommended answer for this card" in words — the
salience flip was REJECTED (recorded in the slate) and a comment plus test keep Keep accent-primary.

**Funnel instrumentation (slate 2.3, journaling half).** A stored keyless refusal's terminal status
now carries the planner's own reason code (`local-planner-goal-unmatched`, …) — zero schema change,
Insights aggregates it automatically, tone classifies as a deliberate stop. Combined with IMP34's
expectation counts, the roadmap can now see both why users bounce and how often predictions hold.

**Latent drift fixed / disproved.** The armed single-intent descriptive plan declared target kinds
admission derives differently (inspect 'document'→'none'; keyless adjustment →'document'); aligned,
old pins updated as deliberate. The reported second drift ("isolate-and-adjust-background uses
plan-ineligible tools") was DISPROVED by an empirical probe — `manage_selection` and
`manage_layer_mask` are plan-eligible; the report conflated eligibility with milestone-deferrable
classes. No working code was "fixed".

**Slate 2.2b (operator-picked repair values) STOPPED correctly.** The dispatched agent verified no
legal channel admits an operator-picked value on a re-attempt — the strength-variant path executes
through the unchanged policy and is pinned by the test "the goal proof is never widened by a variant
choice", and a swapped proposal drops its expectation, making a picked attempt invisible to the
ADR 0026 ledger. Implementing anyway would have shipped a button that always dead-ends. The full
ADR 0028 requirements are seeded in `.codex/imp36-repair-picked-value.md`; superseding load-bearing
safety invariants is an owner-visible decision for a fresh session, not a tail-end judgment call.

**Verified:** tsc clean · 8,585 tests pass (+45) · four byte gates green (on-demand 228.30/300
absorbing the new planner logic; install-precached 1070.93/1080) · ui:contract clean · docs:check
clean at 70 files (ADR 0027 indexed). E2e browser locators updated across tranches; suites still
need one browser-env run before release.

---

## IMP37–41 — the Outcome Editor program (2026-08-13) ✅ (IMP41 code-complete, deployment an owner decision)

`.codex/north-star-outcome-editor.md` implemented end to end by a five-lane fleet plus orchestrator
integration. One sentence in; the app answers with an exact command, a reviewed plan, or a
partitioned plan plus an honest handoff list.

- **IMP37 partition-not-veto (ADR 0024 amended):** mixed goals plan their supported clauses and
  carry the rest as `unservedClauses` — an envelope-sibling like `localIntent`, no wire bump, no
  new refusal codes; unsafe clauses structurally cannot become steps; zero-supported keeps old
  refusals byte-identical. The plan card renders the remainder with per-clause honest reasons and
  "Approving runs only the listed steps." **Receipt carriage of the remainder is recorded as owed**
  (closed-grammar change; deliberately not rushed).
- **IMP38 lexicon 9 → 15** (+`warmth` term): vignette/clarity/posterize/solarize/invert/sepia, each
  policy-proven with pinned exampleGoals; expectation templates only where honest. A closed
  `declinedSingleIntents` table records why blur/noise/hue-saturation/threshold/black-white/
  layer-lock/text are structurally out (unsafe-term collisions, ties, non-deferrable class,
  unprovable args) — the unsafe table was NOT weakened. Collision-regression suite pins every
  pre-widening goal byte-identical. Found a pre-existing shipped defect: starter "Sharpen with
  scale 1." refused as unsafe (`scale`); starter re-phrased to std-dev form.
- **IMP39 front door:** the command palette appends "Plan this with the agent…" for outcome-shaped
  queries the goal preflight marks likely-supported — debounced, lazily chunked (preflight is its
  own non-precached 20.9 kB chunk), hidden in the hub and for manual-only verdicts, draft-only.
  New one-shot goal-draft mailbox (`agentWorkspaceGoalDraft.ts`); the workspace consumes it through
  the ordinary updateGoal path, honouring goalLocked (draft waits, never replaces a live run).
- **IMP40 Jobs bridge (new ADR 0028):** settled runs with recipe-expressible mutations offer
  "Apply This Result to More Images" — a pure mint (journal → AutomationRecipe or a refusal naming
  each blocking edit) into the existing project-batch lane via the custom-recipe library; every
  Jobs consent intact; provenance rides `tags` (the durable decoder rejects new fields). Honest
  grammar gap recorded: effects/adjustments/layer-properties have NO recipe step types, so those
  runs refuse with named blockers — extending the recipe grammar is the follow-up, and it is
  ADR-sized because that grammar is the provider-plan wire.
- **IMP41 hosted provider proxy (new ADR 0029), CODE-ONLY:** `agent-provider-turn` Edge Function
  reusing the hosted auth idiom, executing the same vendored turn core the dev companion runs
  (esbuild bundle, drift-tested under Deno); quota-before-dispatch (missing RPC = refusal, so
  unmetered dispatch is impossible); body/request caps; counts-only logs; key never in responses.
  Client transport double-gated (hosted flag AND session), same parsers, key-absence pinned.
  **Deployment + billing enablement is explicitly an owner/ops decision** (runbook + quota SQL in
  HOSTED_DEPLOYMENT.md; kill-path = disabled function ≙ absent companion). Workspace wiring to
  offer the transport is the recorded follow-up.

**Verified:** tsc clean · **8,682 tests pass** (+97) · gates green (entry 305.00/340, boot
509.40/520, precached 1072.65/1080, on-demand 235.16/300) · ui:contract, docs:check (72 files,
ADRs 0028/0029 indexed) clean · deno `hosted:functions:verify` 76/76. Two agent stash incidents in
the shared checkout were recovered with diff-verified supersets; fleet briefs now must ban stash.
**Follow-ups:** receipt remainder carriage; recipe-grammar step types; workspace proxy-transport
wiring; runSource-aware preflight in the palette; contextual-action-bar affordance; e2e browser run.

---

## IMP42 — the follow-through wave (2026-08-13) ✅

Three parallel branch lanes off `f4523a9`, each in its **own git worktree**, closing the three
"recorded as owed" follow-ups from IMP37–41 plus IMP33 part 2. Merge train on landing:
**recipe-mint-steps → imp33p2 → wsp-proxy-receipt** (receipt last; its reader changes are the most
cross-cutting). Zero merge conflicts.

- **Mint-only recipe steps (new ADR 0030, `25cabb9`).** The IMP40 grammar gap is closed: settled
  runs whose journals contain effect / adjustment / layer-property edits now mint. New `minted-*`
  step-type namespace in `recipe/mintedSteps.ts`, valid **only** under the `agent-run-recipe-mint-v1`
  tag from trusted stores; every provider/import ingestion path rejects them unconditionally
  (`minted-step-not-ingestible`) — the refusal is never tag-dependent, so the provider-plan wire
  gained nothing. Two exhaustive-switch label files were the lane's only cross-lane edits
  (authorized narrow exception, "ADR 0030 deliberate change" comments in place).
- **IMP33 part 2 (`6ac2576`).** Closed out in the IMP33 entry above.
- **Hosted transport wiring + receipt remainder (`705e9fd`).** (a) ADR 0029's follow-up: a new
  `hostedProviderTransport.ts` seam resolves a transport binding from `HostedAccessContext`
  (token re-read per turn, never stored; gate-off ⇒ `null`); the workspace probes it only when the
  dev companion is absent, offers "Gemini (hosted service)" with the **verbose provider-grade**
  consent copy, dispatches the same strict-parsed `AgentTurnRequestV1`, and tears the offer down to
  byte-identical keyless behaviour on `companion-unavailable`. Provider receipts now stamp the real
  model id. (b) ADR 0024 amendment follow-up: `AgentRunReceiptV1` optionally carries
  `unservedClauses` under a closed grammar (exact `{text, reason}` records, closed reason pattern,
  goal-cap length bound; present-but-invalid refuses the whole receipt). **All five receipt readers
  admit the optional field** (parser, Replay, Compare, Insights `optional: [...]`, history-store
  plainness check — the complete list, verified by grep over all 22 `readExactDataRecord` call
  sites), with the required `unservedClausesReceiptParity.test.ts` modeled on the journal-summary
  parity test. Run-scoped sticky carriage cleared at all 7 reset sites; rendered in the receipt
  tail and history detail; Markdown export gains "Not Included (Unserved Clauses)".

**Fleet rule (recorded alongside the stash ban): branches do not isolate working trees.** Two lanes
sharing the main checkout collided mid-wave (one lane's commit briefly landed on local `main`;
repaired and ref-verified). Every concurrent lane gets `git worktree add` from the start — a branch
name is an address, not a sandbox. Standing rules for fleet briefs in this repo: **no `git stash`
in shared checkouts, one worktree per concurrent lane.**

**Verified on the merged tree:** tsc clean · **8,738 tests pass** (674 files, +56) · four byte
gates green (entry 305.99/340, boot 511.56/520, install-precached 1075.84/1080, on-demand
241.24/300; shape guard clean) · WASM + install-precache gates green · ui:contract clean ·
docs:check clean at 73 files (ADR 0030 indexed). **Still owed before the next release:** one
browser-env e2e run (renamed locators from the Interactive Run sweep; the hosted-offer e2e
additionally needs a hosted-configured Playwright project, per ADR 0029). **HELD for explicit
owner review:** IMP36 operator-picked repair values — its ADR must supersede "a value the operator
never typed can never execute"; requirements seeded in `.codex/imp36-repair-picked-value.md`.

---

## IMP43–47 — the Sighted Agent (2026-08-13) ✅

`.codex/north-star-agent-perception.md` implemented end to end: five research lanes (VLM
mechanics, SOTA harnesses, editing-agent prior art, a file:line perception map, a model's-seat
audit) distilled into ten binding principles, then a foundation lane + three parallel worktree
lanes + integration + docs/e2e. New ADRs 0031–0034. Thesis delivered: the harness's own
measurements now reach the model — per-action feedback is the loop JarvisArt couldn't close.

- **IMP43 foundation (`13dae93`)**: optional turn-request fields `outcomeFeedback` /
  `policyFeedback` / `baselineReadResults` / `previewManifest` admitted in every exact reader with
  wire-parity tests; new inspection metrics (16-bin luminance histogram, zone-stats, gray-world
  white balance, saturation, selection coverage); CIEDE2000 validated against 22 Sharma vectors;
  documentGraph `effectParams`; 12-hint closed policy-feedback vocabulary.
- **IMP44 provider surface (`f005cb1`)**: keyword-gated declarations DEAD — one fixed
  goal-independent 17-tool set every turn (cap 14→20, ADR 0032), declared==taught pinned both
  directions; system instruction teaches bp units, journal semantics, the expectation grammar
  VERBATIM, the fallback ranking, and the policy-hint legend; corrective retry rounds for every
  call-shape rejection family (a wrong property name gets a fix-it round, not a dead run);
  narration failures strip-and-accept; schema hygiene (unified handles, export defaults, XOR
  resize); latent `manage_layer_mask` collapse-allowlist bug fixed.
- **IMP45 loop wiring (`4a14496`)**: signed shortfalls, per-assertion deltas, and policy hints
  ride the next turn (A/B-proven); pre-mutation reads preserved as baselines instead of wiped;
  verify turns carry labeled before/after/diff-heatmap parts + optional 1:1 crop under ONE visual
  observation with consent copy that enumerates exactly what rides; previews 768→1024 at high
  detail; 3-strike policy grace (operator Block stays 2 — tighten-only).
- **IMP46 shipped-preset plan steps (`c2b6cfc`, ADR 0034)**: 23 presets byte-pinned to the
  lexicon's shipped values make qualitative goals ("warm this up") plannable; the plan card shows
  the concrete values, execution flows only through the ADR 0021 channel, and drift act-pinning
  tears down a plan whose act deviates from the displayed values. The never-typed-never-executes
  invariant is routed through, not superseded.
- **Integration + finish (`47f3ecc`, `720b2f6`)**: presetId end-to-end; previewParts→labeled
  provider image parts (dimension-mismatch skips, never mislabels); vendored hosted core
  regenerated (76/76) — required, since previewParts postdated B1's regen; a REAL pre-existing
  precached overage (B1+B2 union 1080.63) fixed by evicting three inspection/checkpoint modules
  to the on-demand chunk via the memoized-dynamic-import pattern.
- **IMP47 docs + e2e (`0570f04`)**: manual/CAPABILITY_MATRIX/AUTOMATION truth pass; baseline e2e
  was **6/75 (agent) and 88/17 (desktop)** — repaired to **81/0 and 105/0** with signal-based
  fixes (held-turn fixtures, quiet-ground digest gates, derived budget copy), clearing the
  release-blocking debt from IMP34/41.

**Verified on the merged tree:** tsc clean · full vitest **8,807 pass** (685 files) · gates green
(entry 305.25/340, boot 511.28/520, precached **1078.66/1080**, agent on-demand 250.85/300) ·
hosted verify 76/76 · ui:contract, docs:check clean · both browser suites green.

**Product defects found by the e2e lane (recorded expected-fail, product untouched — cycle-2
queue):** (1) **un-undoable quad transforms, data-loss class** — `commitQuadTransform` commits
against the drag-start document so the predecessor fence silently drops the command
(`useCanvasInteraction.ts:3324`, `editorStore.ts:2532`); (2) composite lexicon matching runs
before the partitioner, so "…but do not touch the sky" gets no remainder; (3)
`focus-automation-panel` targets `#agent-run-goal`, which no longer mounts in the dock; (4)
closing the Agent workspace unmounts a live paused run without confirmation; (5) Plan Mode copy
promises re-timed reads the deferral guard doesn't deliver. Also: the static Gemini Transfer
Details disclosure understates the ADR 0031/0033 wire.

### Cycle-2 defect wave (2026-08-13) ✅

The IMP47 browser queue is closed before IMP48 starts. Transform previews now carry exact
drag-start/owned-preview lineage: move, rotation, and quad commits re-establish the precise History
predecessor, while cancellation and unchanged gestures refuse to overwrite a concurrently replaced
document. The compositor keys same-revision immutable layer/selection graphs (including comparison
snapshots and descendant quads), and establishes every texture filter before final sampler bindings;
this fixes both frozen live perspective previews and the linked-mask backdrop corruption exposed by
Warp → Reset → Undo.

Agent Run now refuses negated fixed-composite requests instead of silently truncating the recipe,
routes **Focus Automation Panel** to the dedicated goal field, keeps the workspace mounted across
Hub/Zen presentation changes, and confirms before every nonterminal workspace close. Plan Mode copy
matches its actual read-review behavior, and Gemini transfer disclosure derives its two-request
per-turn ceiling from the provider runner's shared bound.

**Verified:** focused Vitest **373/373**; real Chromium **3/3** transform/WebGL journeys and **3/3**
Agent Run journeys; permission-enabled full Vitest **8,830 pass / 2 skipped**; typecheck, build,
automation manifest/artifact checks, docs, UI contract, hosted readiness, bundle shape/byte budgets,
and install-precache/WASM gates green. The standalone privacy-dist inspector remains a pre-existing
release audit mismatch with the intentionally shipped Agent Run surface; this wave does not claim
that release gate green. Next unstarted lane: **IMP48 — save in place**.

---

## Agent Run → local Procedure Skill bridge (2026-08-14) ✅

A fully finished, settled Agent Run can now promote its parser-admitted Procedure V3 recording into
the existing device-only Skill Library. The person supplies the lineage name; IndexedDB allocates
the next immutable version atomically across tabs, deduplicates an exact verified artifact, never
overwrites, and refuses the schema ceiling. Proven partial runs retain Copy/Download but cannot use
the primary Library save path.

The stored row contains only symbolic V3 source and declared scalar slots. The run ledger, goal and
provider text, document/layer/run identities, pixels, bindings, preview, consent, and execution
authority never cross the persistence boundary. Saving stops there. A separate **Review Saved
Skill** gesture sends one opaque process-local locator; the always-mounted Reviewed Procedure
receiver reloads and digest-verifies the durable row before fresh admission with empty role
bindings, schedule acknowledgement where required, an exact preview, one-use activation, and human
review. This is a source-reuse bridge, not IMP53's broader History-range recipe recorder.

**Verified:** full serial Vitest **8,892 pass / 2 skipped across 690 files**; typecheck and production
build clean; privacy-dist, automation-artifact, UI-contract, docs, bundle-shape, WASM, and install-
precache gates green. Bundle measurements: entry **305.30/340**, boot **511.79/520**, install-
precached **1102.44/1115**, Agent Run on-demand **243.75/300 kB gzip**. The focused real Chromium
journey passed **1/1** at its final 390×720 save/review state, asserting explicit naming, 44 px
targets, no overflow, no mutation on save, selected-tab focus, empty binding, and disabled preview/
execution. Independent correctness and UX reviews found no remaining blocker.

---

## Theme contrast and canvas presentation (2026-08-15) ✅

`e9ca1a4`. A contrast and presentation pass over the shell and canvas, with the manual, user
guide, accessibility and colour-management pages, and the shipped screenshots re-taken to match.
`AGENTS.md` design tokens updated in the same commit, so the token table stays authoritative.

## Agent Run wire hardening — the P0 pair (2026-08-17) ✅

Two source-level defects raised by the harness audit, closed on `main` before any further authority
was added.

- **Mask and preview wire policy (`2c180c4`).** `gimpshop.manage_layer_mask` no longer reaches
  auto-execution on parse, revision, and target state alone; the policy now proves the goal
  requires it and that it matches an approved plan step. Alongside it, one shared **aggregate**
  outbound wire budget in `agentTurnWireBudget.ts`: individually valid preview images could each
  pass their own 1 MiB cap and still exceed the 2,621,440-byte transport ceiling in combination,
  so a detailed verify turn could pass protocol validation and fail before dispatch. The budget is
  now computed across the whole body, with deterministic prioritization.
- **Multipart preview evidence (`0d902b9`).** A manifest must state exactly one primary part
  (`current` or `after`) whose dimensions match the attached preview, and every extra part must
  arrive at exactly its stated dimensions. Both ambiguities now refuse the turn. The prior
  behaviour — skip the part that cannot be bound — is gone, because skipping is how a mislabel
  happens. `omittedParts` was removed from the manifest grammar.
- **Cassette replay (`60501e2`, `74f20f0`).** The stale `flip-horizontal` cassette that had drifted
  from the transport contract was removed, and the canary test now permits future recordings
  instead of pinning to a recorded past.

**Test debt from the pair, closed same day.** The hardening landed without updating the suite that
asserted the old behaviour, so `agentProviderTurn.test.ts` — "labels extra previewParts in manifest
order…" — was red on `main`. It now asserts the refusals instead of the removed skip, and its name
no longer promises skipping. `main` verifies green: **8,937 passing across 693 files**.

## Creative Studio — the design surface (2026-08-17) 🔵

Spec: **`.codex/north-star-creative-studio.md`** (written retroactively — the program was built
without one, contrary to `CLAUDE.md`; that is recorded as a process failure, not excused).

A separate local workspace that supplies what Agent Run structurally lacks — a brief, several
genuine directions, visible verification, explicit human selection — while Agent Run stays the
protected transaction kernel underneath. The load-bearing rule (**ADR 0035**): the model may author
exact design values, but only inside zero-authority candidate specifications that cannot mutate a
document. Specs are compiled and rendered locally into disposable artifacts; the person sees the
exact preview and its evidence; only then may a one-use activation reach the checked executor.

**Assembled on `codex/creative-studio-integration`** — 41 commits, 240 files, +15,643 / −1,095 vs
`main`. Contracts and artifact grammar; the creative council (three directions, each candidate
validated against its direction's bounded preset set); the candidate compiler and renderer sharing
one percentage-to-pixel mapping with verification so the two cannot drift; the artifact controller
and its canvas host; the five-stage workspace reached from `AppShell`/`MenuBar`; bounded creative
evidence and its ladder. Alongside it the editor lanes that shipped in the same wave: editable
layout frames and bounded text, local 3D LUT assets (**ADR 0038**), tonal controls, checked heal,
checked local segmentation, exact in-place saving (**ADR 0036**), the exact recipe recorder, and
first-use-only bundle boundaries for the workspace and segmentation.

**Committed but not integrated**, one branch each: publication capability boundary
(`codex/studio-contracts` `729f405`), reviewed publication authority and **ADR 0037**
(`codex/studio-publication-authority` `fcd154d`), integrity-tagged storage
(`codex/studio-storage-rebase` `c71978b`), publication preparation
(`codex/studio-materializer-final` `aa0a2c3`), the evidence ladder (`codex/studio-evidence`
`26ed828`), brief intake (`codex/studio-brief` `46bae8c`), the coordinator
(`codex/studio-candidates` `88166f1`), and an alternate workspace UI (`codex/studio-ui` `c667d23`).

**Reconciled on `codex/studio-finish`** (forked from the integration tip, so the lanes could be
merged without disturbing a concurrently active worktree). The publication chain — activation,
authority, host, witness, issuer, canvas executor, materializer, preparation, integrity-tagged
storage — now compiles and tests together on one branch, alongside brief intake. Three ambiguities
were decided rather than deferred: `publicationActivation` had three versions and the 114-line
contracts-lane copy is canonical; the duplicated cover crop resolves to the stack's
`coverCropStudioRgba8V1`, which samples bilinearly through the linear/sRGB conversion where the
lane's copy did not; and `ui/creativeStudio/CreativeStudioRoot.tsx` is the front door, with the
`codex/studio-ui` alternate dropped.

**Why this is 🔵 and not ✅:**

1. **Nothing calls the publication chain.** Wiring it is the step that grants new authority, so it
   needs ADR 0037 review before, not after.
2. The **coordinator** (`codex/studio-candidates`) is deliberately not integrated: it wants
   `publicationActivation` re-exported from the studio barrel, which was deliberately removed so
   the inert grammar cannot drag publication authority into an ordinary workbench, and it expects a
   `render` port and `activationLifetimeMs` budget that no longer exist.
3. The **evidence restructure** (`codex/studio-evidence`) is deferred — genuine new capability, but
   it restructures working code another session is actively building on.
4. The Deliver stage is honestly disabled and says so — the Studio does not publish yet.
5. **The bundle byte budget is red** (below).

**Verified on `codex/studio-finish`:** `tsc` clean; full Vitest **9,296 passing / 3 skipped across
746 files**; `docs:check` (81 Markdown files, 45 mirrored tokens, 61 ops); `ui:contract:check`;
`automation:artifacts:check`; `agent:parity:check` (**416 decisions · 198 Agent Run · 135
reviewed-local · 83 manual-only**); `hosted:check` (19 artifacts); production build clean. Two
suites red since the hardening landed were repaired (`bab6445`).

**Bundle gate red, and it is the program's own debt — not the reconciliation's.** `main` is green
(install-precached 1104.05/1115.00). The stack is over on two classes, and the numbers are the same
before and after the reconciliation: install-precached 1115.04 → **1115.06** kB, and non-Agent
on-demand **340.63 / 320.00** kB, unchanged. The whole publication merge costs **0.02 kB gzip**. The
overage arrives with the `creative-studio-lazy` class the Studio program introduced. It should not
be papered over by editing the constants: the in-flight LiteRT lane drops the unreachable JSPI and
threaded runtimes and retunes this class to a 192.12 kB baseline, which fixes it honestly.

**Browser suites:** `privacy:inspect:dist` passes and the `chromium-desktop` editor canary is
**20/20** on `codex/studio-finish`.

### ⚠️ Agent Run browser suite is red on `main` — cause established (2026-08-17)

`npm run test:e2e:agent-run` fails on `main`. **21 failures were reproduced and attributed**; an
earlier entry here said 23 with no cause, and both the count and the attribution below supersede it.

**This entry has been wrong twice; both corrections are recorded rather than overwritten.**
(1) It first claimed PLAN's last recorded agent-suite state (IMP47, **81/0 on 2026-08-13**) was
"stale". Wrong — that record was *true when written*, and later work simply was never re-run against
this suite. (2) It then blamed `92f6bf2`, from a `git bisect`. Also wrong, and bisect is why: it
finds the commit where a symptom *starts failing*, which is not the commit that *introduced the
mechanism*.

**Owner: `d7e02ca` "wip(agent-ux): IMP30 lane A container + region slots (checkpoint)"**
(2026-08-12). `git log -S` places every piece of the portal machinery in that one commit —
`data-agent-run-ledger` in `AgentRunRegion.tsx`, `useAgentRunLedgerHost` in
`AgentWorkspaceShell.tsx`, and both `AgentRunLedgerRegion` wrappers in `AgentRunWorkspace.tsx` — with
no later commit touching any of them. And `git show 92f6bf2^:src/ui/layout/AppShell.tsx:449` already
reads `agentWorkspaceActive && AgentWorkspaceShell ?`, so the shell was **already** the mount before
`92f6bf2`. This is **not** Studio debt, **not** the reconciliation's, and **not** `2c180c4` /
`0d902b9`.

**The drawer is intentional, designed, and documented — it is not a regression.** Four independent
sources, checked directly: `AgentRunRegion.tsx:1-23` names the surface as three stacked regions
"plus a full-width ledger drawer" and documents the portal and its rationale at length;
`.codex/imp30-agent-ux-foundation.md:46` carries it as a named lane in the layout diagram;
`agentWorkspaceLayout.ts:83` states the default-closed choice outright — *"The ledger drawer is
closed until asked for: it is history, not the run."* — so `raw === 'true'` is a considered default,
not an accident; and `docs/manual/agent-run.md:89` documents the toggle, its tooltips, and that the
drawer starts closed. `AgentWorkspaceShell.tsx:581-595` even explains why the host stays mounted and
hidden with `display:none` rather than unmounting: *if it unmounted, the portal would lose its target
and a closed drawer would show the very thing it is meant to put away* — which is precisely the
failure mode the specs were tripping over. Adapting the specs is therefore correct; changing the
product would have been the error.

**Cluster A — 20 failures, one mechanism.** Every failing assertion targets content that
`AgentRunLedgerRegion` (`src/ui/automation/runWorkspace/AgentRunRegion.tsx:123`) React-portals *out
of* `region "Interactive Agent Run"` and *into* the shell's sibling `region "Run ledger"` drawer,
which is additionally collapsed by default (`loadAgentWorkspaceLedgerOpen()` returns
`raw === 'true'`, and a fresh Playwright profile has no `localStorage` entry). The specs scope every
locator to `page.getByRole("region", { name: "Interactive Agent Run", exact: true })`, and a
workspace-scoped locator cannot cross a portal's DOM boundary. This single mechanism explains all
three symptom shapes: `toContainText` mismatches on timeline detail copy, element-not-found on
`list "Full bounded Agent Run journal"` and `button "Copy Run Receipt"`, and the 120 s timeout on
`getByTestId("agent-run-history")`. The elements exist on the page under their exact accessible
names — this is the **role/DOM-boundary** synthetic-input blind spot, a spec bug, not a product
defect.

**Cluster B — 1 failure** (`runs Color Range, selection mask, then a whole-image effect across
reviewed goals`). The shared helper `approvePendingAgentProposal`
(`tests/e2e/agent-run.browser.spec.ts:330`) asserts `toHaveCount(0)` over *every* Approve control
after clicking one. In a multi-step goal the successor proposal — with its own Approve — appears
immediately, so a correctly consumed one-use authority is indistinguishable from a leaked one. The
authority *is* consumed correctly (an "Applied — Review Result" card is present in the failure
snapshot), so this is an over-strict assertion, not a safety defect: the **transient-publish
identity-watcher** blind spot. The durable fix binds the exact Approve element before spending it
and requires that element to detach. It was trialled earlier and reverted unapplied because a
23-red baseline could not validate a shared helper; with the cause now known, it can be applied
deliberately.

**Repair landed** on `codex/cs1-browser-suite-repair` (worktree `/private/tmp/gimpshop-cs1-browserfix`,
branched from `main`), two commits kept separate so they revert apart: `c83481a` (Cluster B) and
`f2b092d` (Cluster A). 165 insertions / 51 deletions in `tests/e2e/agent-run.browser.spec.ts` only;
`waitForTimeout` count 0; typecheck green with a verified 0-delta on the spec's own diagnostics.

Cluster A was fixed with two shared helpers (`openAgentRunLedger` / `closeAgentRunLedger`) rather
than 20 copy-pasted edits, driving the **real labelled "Ledger" button** and reading its published
`aria-expanded` first so a persisted open state cannot invert the toggle — never `localStorage`,
because driving the control is what proves the control works. No string, count, role, testid, or
click changed; only the locator root moved to the drawer that now contains the node.

Two hazards the triage had not seen. Six specs failed on a *status-copy* assertion, not a ledger
locator: the workspace WATCH region renders only the **current** status and had already advanced, so
the historic line survives only in the portalled timeline — same boundary, different symptom. And
two specs compare canvas pixels across a run; the drawer is a grid participant, so holding it open
resized the canvas between captures (239 px vs 318 px) and the artifact check failed on
**dimensions, not pixels**. Fixed by opening the drawer only around those specs' ledger assertions.

**Verified: 8 passed / 1 failed** across a 6-spec sample spanning all three Cluster A symptom shapes
plus the Cluster B spec, and a 3-spec collateral probe of unmodified specs that call the rewritten
shared helper (which ~28 tests use). **The remaining ~15 failures were not run and are unproven** —
the pattern generalises but "the suite is green" has not been earned.

**One spec is left red on purpose, and it is an owner call.** `runs Color Range, selection mask,
then a whole-image effect across reviewed goals` now advances past the false Cluster B failure onto a
**real product refusal**: the journal records `gimpshop.manage_layer_mask · rejected ·
no-safe-action · validation-failed` and `activeLayerHasMask` stays false. `2c180c4` added
`goalExplicitlyAllowsLayerMask` at `agentExecutionPolicy.ts:1319` as a pure insertion, demanding
`add|create … mask from the active|current selection to|on <target>`; the spec's goal says only
*"…then add a mask from the selection."* So the over-strict helper had been **hiding** a pre-existing
product/spec mismatch, and repairing the helper unmasked it. Either widen the grammar to admit that
phrasing when a selection is live and the layer is already active, or re-author the goal. It was not
massaged to green and the helper was not re-loosened to re-bury it.

Cluster B's fix **strengthens** the safety property. `toHaveCount(0)` over every Approve control
could not answer the question per-proposal — `AgentConversationThread` renders one section whose
heading is the literal constant "Agent Run Conversation", and the workspace renders exactly one
thread at a time, so a successor's fresh Approve is indistinguishable from a leaked one by role or
name. The repair binds the exact element handle before spending it and polls that *that node*
detached, which is the actual consent property and stays fail-closed. Known dependency: React must
unmount the button between proposals (the observed proposal → "Applied — Review Result" → successor
path does). The durable fix is to stamp `data-agent-proposal-action-id` from the turn's existing
`actionId` so identity comes from the proposal rather than the DOM; that is unimplemented.

### ✅ CS0 — publication reconciliation (2026-08-17)

Two publication designs existed under the same ADR number 0037, built concurrently on diverged
branches. `codex/cs0-reconcile` keeps exactly one.

**Winner: the local-publication design** — `ui/canvas/creativeStudioCanvasPublication.ts` and its
Canvas / `CreativeStudioRoot` / `AppShell` wiring, landed by the peer session as `1964252`. It is a
complete call graph from a human gesture to a synchronous mutation tail under a cross-tab Web Lock,
with rollback, quarantine, and postcondition audits.

**Deleted: the reviewed-publication chain, 13 files.** It was not merely unwired — it was
*unreachable by construction*. `mintStudioCanvasPostconditionCapabilityV1` was
`void reservation; return null;`, its `postconditions` WeakMap was declared and read but never
written anywhere in the tree, and `publicationAuthority.test.ts` asserted that `null` twice. The
receipt capability, the persistence ledger, and `completeReservedStudioPublicationV1` could
therefore never execute. The parallel activation chain had zero callers and zero tests, and
`studioCandidateMaterializer.ts` was a two-line re-export whose only referent was the file it
re-exported. **Rule applied: the caller is canonical; a chain with no caller is not a design, it is
a draft.**

Nothing was ported. `preparePublication.ts` went because `prepareCandidate.ts` already enforces five
limit fields against its looser three; `documentFileHandleRegistry` went because its only importer
was itself being deleted and the winner uses Canvas-owned handle maps.

**Surviving and deliberately unwired — inert by design, not mystery dead code:**
`storage/creativeStudioDatabase.ts`, `storage/studioStorageIntegrity.ts`, `intake/localIntake.ts`.
They import only contracts/evidence/idb/exactData, never the authority lattice. Note that `5824152`
claimed durable rows "carry an HMAC tag"; `studioStorageIntegrity` has no importers, so none do.

**ADR:** the losing document was removed rather than renumbered — it never governed reachable code,
and placing it after 0038 would misrepresent it as a later decision. Its reasoning and fate are
recorded in a "Superseded parallel design" section of the surviving ADR; its text remains in git
history.

Both merges were **conflict-free**: the two committed sides touched strictly disjoint file sets
(20 files vs 46, empty intersection), and `contracts.ts` was the only contended file.

**Gates on `codex/cs0-reconcile`:** `tsc` clean · Vitest **9352 passed / 3 skipped across 746 files**
· bundle **GREEN** (entry 304.06/340, boot 517.39/520, install-precached 1111.98/1115, Agent
on-demand 246.87/300, non-Agent on-demand 207.89/220; WASM and install-precache clean) · `docs:check`
(81 files, 45 tokens, 61 ops) · `ui:contract:check` · `automation:artifacts:check` ·
`agent:parity:check` (416 decisions) · `hosted:check` (19 artifacts) · `privacy:inspect:dist` ·
Agent Run browser suite **87/87**.

The bundle gate is worth a note: it was **red on both input branches and green on the merge**,
because the peer's `b27d39d` tightened the fences (non-Agent on-demand 320 → 220 kB, WASM
38,500/11,800 → 19,100/5,850 kB) rather than relaxing them. No budget constant was hand-tuned.

**Quality claim:** none. The evidence ladder proves contracts, bounds, and refusals. It does not
prove taste, brand fidelity, or client readiness, and no blinded professional review has been run.

---

## CS3a-1 bundle repair — two red lines, no budget constant touched ✅

CS3a-1 (rich text runs) landed with the bundle gate red on **two** lines, not one:
boot **520.10/520** (+0.10) and install-precached **1117.96/1115** (+2.96). The second one
matters more than its size suggests, because `main` was already at **1114.62/1115** — 0.38 kB
of headroom, 0.03% — so precache was going to trip on whatever landed next. Rich text runs
were the occasion, not the cause: their +3.34 kB is live, reachable feature code across
`Layer.ts`, `text.ts`, the three persistence surfaces, and the PSD text-run mapping.

**No constant in `scripts/check-bundle-budget.ts` was changed.** The only edits to that file
*tighten* it (one new forbidden prefix).

### Why splitting alone could not fix it

Install-precache sums all of `dist/assets`, so relocating a module is a no-op there and the
per-chunk framing penalty is *positive* — measured at +0.79 kB for the boot fix below. The
lever had to be **fewer bytes or fewer chunks**, not a different arrangement of the same ones.
Three things were ruled out by measurement, not assumption:

- **Duplication: none.** All 74 emitted chunks attributed; zero modules present in two chunks.
- **Dead code: none.** A no-non-test-importer scan found 37 candidate modules; every one is
  already tree-shaken out of the shipped graph. Rollup had left nothing behind.
- **A source-level reachability audit** (import graph from `main.tsx`, stopping at every
  reviewed on-demand root) found exactly **one** precached module unreachable from the eager
  graph — the 117 B `.tflite` URL shim, deliberately left alone rather than edit a review
  allowlist for 117 bytes.

### What actually moved

| Change | Boot | Precache |
| --- | --- | --- |
| Whole-layer filter registry behind first use | **−11.99 kB** | +0.79 kB |
| Creative Studio leak → `creative-studio-lazy` | — | **−2.51 kB** |
| One first-use chunk for the CPU pixel-math family | — | **−0.38 kB** |
| One first-use chunk for the ICC-tagged flat-export writers | — | **−0.90 kB** |

1. **`WHOLE_LAYER_FILTERS` is loaded on first use.** The 22 CPU filters (CLAHE, non-local
   means, SLIC, low-poly, anisotropic Kuwahara, …) are pure pixel functions reachable only from
   a menu command, and 21 of them had exactly one importer tree-wide. The action factory now
   derives its key list from the already-eager `WHOLE_LAYER_FILTER_PARAMS` and awaits the
   registry inside each method, so the **public shape is unchanged**: all 22 keys are present
   synchronously, every method already returned `Promise<CanvasActionOutcome>`, and the
   `AgentCanvasGatewayCommands` assignment, the pinned command ids, and saved recipes are
   byte-identical. The exact key union is still the registry's, via a fully-erased
   `typeof import(...)` type. `medianCut` and `seamCarving` stay eager (second importers).
2. **Three Creative Studio modules were being install-precached by accident.** `layoutProjection`,
   `preparationLimits`, and `candidates/distinctness` are reachable *only* from
   `compiler.ts` / `prepareCandidate.ts` / `creativeCouncil.ts`, all of which live in the reviewed
   `creative-studio-artifacts` root — but because that list is exact-path and these three were
   never named, Rollup gave them their own chunk under `dist/assets/`. Every visitor downloaded
   2.51 kB of Studio scoring at install for a surface that is explicit first-use work by design.
   This is precisely the "newly-deferred sibling silently minting a precached chunk" failure the
   list's own comment warns about.
3. **Two over-split families were consolidated.** Layer > Merge's `exposureFusion` /
   `focusStack` / `imagePyramid` are awaited from the two arms of the *same ternary* and share
   the same pyramid — one user action paying three chunk framings. The ICC-tagged flat-export
   writers (`tiff`, `tiff16`, `srgbProfile`) are the same story: `tiff16` statically imports
   `tiff`, and `encode.ts` awaits the writer and the profile back to back. Both are now one
   chunk each. This is the sanctioned inverse of the gate's own note that each new chunk costs
   ~0.34 kB; both stay under `dist/assets/`, so every one of these commands still works offline
   on a cold first open.

### Guarding it

`src/ui/canvas/pixelOps/wholeLayerFilterRegistry.` was added to **both** the entry- and
boot-forbidden source prefixes. Byte budgets cannot see one careless static import re-pinning the
family, and `CanvasView` already imports the module for its type — turning that `import type` into
a value import would put 11.99 kB back into every cold boot while staying under every fence.

`tests/e2e/whole-layer-filters.editor-canary.spec.ts` proves the boundary in both directions in a
real browser: an editor boot with a document open **never requests** the registry, and invoking
`editor.image.equalize` fetches it, completes, and advances the document revision with no console
error. (Requests are read from Playwright's request event, not `performance.getEntriesByType` —
the Resource Timing buffer caps at 250 entries and a dev boot blows past it.)

### Result

| Budget | Before (CS3a-1) | After | Fence |
| --- | --- | --- | --- |
| entry | 304.82 | **292.83** | 340 |
| boot | 520.10 🔴 | **508.03** | 520 |
| install-precached | 1117.96 🔴 | **1114.52** | 1115 |
| on-demand Agent Run | 246.87 | **246.87** | 300 |
| non-Agent on-demand | 208.74 | **210.90** | 220 |

**Gates:** `tsc --noEmit` clean · Vitest **9496 passed / 3 skipped across 749 files** · bundle
**GREEN** on all five JS fences plus WASM, install-precache membership, and the shape guard ·
`docs:check` · `ui:contract:check` · `agent:parity:check` (416 decisions) ·
`automation:check` · Playwright **chromium-desktop 103/103**.

**Open, and the owner should see it:** precache is green by **0.48 kB**. Boot now carries
11.97 kB of real headroom, but the install fence does not, and CS3a-2 / CS4b / CS5 will each hit
it on the day they land. Nothing at the 3 kB scale remains that is not a product decision the
codebase has already flagged as ADR-gated — the Automation panel's precached lazy graph
(~312 kB, ~27% of the fence, named in the gate's own comment) and `photoshop-vendor` (88.38 kB,
whose deferral means PSD open stops working offline before first use). Both trade an offline
promise for kilobytes. That trade wants an ADR, not another eviction.

## Designer Team (DT0–DT8) — from a pair of hands to a design team (2026-08-18) 🔵

North star: **`.codex/north-star-designer-team.md`**. The program that turns the harness from a
superb pair of hands plus a fixed-skeleton poster generator into something that can do a designer's
job: a brief in, several genuinely independent model-authored directions out, each **measured**
rather than eyeballed, critiqued on those measurements, chosen by the person, delivered as editable
artboards and a production package, and remembered so the next brief starts better.

Grounded in three code-level audits (2026-08-18) of the Agent Run harness, the Creative Studio and
the editor substrate. The five walls the program exists to remove:

1. **It may not author design.** Agent Run's invariant is enforced by regex goal-proving
   (`agentExecutionPolicy.ts:742-758`); `add_text_layer` takes no coordinates, fonts are a 4-item
   enum, colours a 9-name map. The lawful escape — ADR 0035 zero-authority specs — is a grammar of
   five frames, one rectangle, one image and derived typography.
2. **No model is ever consulted about design.** The council is three frozen presets
   (`creativeCouncil.ts:80-146`); the critique port has no implementation; references become
   `{digest, filename}`; the UI passes `brandPolicy: null`.
3. **It cannot measure design.** Four of five Studio evaluators are hard-coded `pass`
   (`creativeStudioCanvasArtifactHost.ts:215-225`); the evidence ladder always executes 0 cases; no
   contrast, typography, alignment or brand metric exists anywhere.
4. **The substrate is a photo editor's.** No artboards, no layout/baseline grid, no distribute,
   solid-only vector fills, no gradients on shapes, one Studio font stack, no embedded fonts, no SVG
   export, RGB-only PDF.
5. **It remembers nothing, and it is single-model.** No brand, references or taste persist or reach
   a model; Agent Run is Gemini-only.

**Capability ladder:** L0 skeleton generator (today) → L1 authored directions (DT1, DT2) → L2
measured critique (DT3) → L3 personal designer (DT4, DT5) → L4 production studio (DT6, DT7) → L5
team with a track record (DT8).

**Standing invariants, unchanged by any lane:** Agent Run's "a value the operator never typed can
never execute"; design values are authored only inside zero-authority specs (ADR 0035) and reach a
document only through human selection + one-use activation + the checked executor (ADR 0037);
provider output that fails the grammar is refused, never repaired; findings are harness-computed and
not model-writable; itemised consent for any pixels that leave the browser (ADR 0023); bundle
budgets are never hand-tuned to green.

| Lane | Branch | Weight | Depends on |
| --- | --- | --- | --- |
| DT0 foundation | `main` (inert) | S–M | — |
| DT1 grammar v2 compiler + renderer | `dt1-design-grammar` | L | DT0 |
| DT2 real council | `dt2-real-council` | L | DT0, DT5 (transport), DT3 (findings, soft) |
| DT3 design evaluators | `dt3-design-evaluators` | M–L | DT0 |
| DT4 brand + reference + taste memory | `dt4-brand-memory` | M | DT0 |
| DT5 providers incl. Anthropic | `dt5-providers` | M | DT0 |
| DT6a–d designer substrate | `dt6-*` | L / M / XL / M | DT0 |
| DT7 delivery matrix | `dt7-delivery-matrix` | M–L | DT1 |
| DT8 quality lab | `dt8-quality-lab` | M | DT3, DT2 |

### DT0 — foundation ✅ (2026-08-18)

Spec: `.codex/dt0-foundation.md`. Pins every shared surface the eight lanes code against and adds
**zero** runtime behaviour — no authority, no provider call, no compiler/renderer/UI change.

- **ADR 0040 — Design Spec Grammar v2.** `DesignCandidateSpecV2` beside V1 (V1 untouched, cassettes
  valid). Palette tokens, a real type scale, explicit z-order, gradients, strokes, multiple images,
  rich text runs, a grid, artboards, and a stated rationale. The load-bearing rule is **values are
  referenced, never invented**: colour resolves only through a brand-kit slot, a rank in a reference
  image's locally extracted palette, or one of twelve frozen system colours; font only through a
  brand slot or one of the 15 shipped `fontCatalog` ids. A model chooses *which source*, never
  *what value* — the ADR 0034 shipped-preset channel generalised to design tokens, enforced by the
  parser rather than by a downstream check. Every element carries a stable id so findings and
  critiques ground on marks, not prose. Authored copy is admitted but must declare itself.
- **ADR 0041 — Council provider authority is propose-only.** A council call may return a spec and a
  critique and nothing else: executes nothing, publishes nothing, writes no storage, authors no
  value, grades nothing. Grammar-invalid output is refused, never repaired; egress is itemised;
  budgets are cost, not authority.
- **ADR 0042 — Brand Kit and Reference Board are first-class local assets.** Human-written,
  locally persisted, integrity-tagged; `ReferenceFactsV1` is what a council sees instead of pixels.
  Wiring `studioStorageIntegrity.ts` is made conditional on it finally getting a test file.
- **Modules:** `studio/grammar/designSpecV2.ts` (types, parser, canonical digest),
  `studio/evaluators/evaluatorPort.ts` (closed evaluator/metric/unit ids, unit legend, fail-closed
  registry, bounds-checked finding constructor, DT0 ships zero implementations with a written
  pending reason for each), `studio/references/referenceFacts.ts` (closed local description of a
  reference image plus its deterministic text form).
- **Bundle:** five reserved first-use roots — `design-grammar`, `design-council`,
  `design-evaluators`, `design-substrate`, `design-delivery` — registered in the chunk policy, the
  Vite output router, and all three budget lists (boot-forbidden, precache-on-demand,
  non-Agent on-demand). Separate roots so the auditor can attribute a move to a *lane*. No fence
  number changed: nothing is emitted into them yet.

**Verified:** `tsc --noEmit` clean · new suites **72 passed** (35 grammar, 20 evaluator port, 17
reference facts) · `chunk-policy` 19 · `check-bundle-budget` 54 · full battery and bundle gate below.
The V2 grammar has **no production importer** — inert by design until DT1.

### DT1–DT5 — wave one ✅ (2026-08-18)

Four lanes built in parallel isolated worktrees, each spec-first with the full gate battery run
in-lane, then each put through an **adversarial verifier** whose only job was to falsify the lane's
own report. All four came back `sound-with-defects`; none overclaimed outright. The verifiers
falsified **12 claims** and evidenced **10 defects** (3 major, 7 minor), every one of which was
fixed on the integration branch before this reached `main`, each with a regression test.

**The adversarial pass earned its cost.** Two of the three majors were the same failure this whole
program exists to delete — *a number that reports success about something visibly broken* — and both
would have shipped as "measured".

#### DT1 — Design Spec V2 compiler and renderer (`dt1-design-grammar`)

A `DesignCandidateSpecV2` now becomes real editor layers. `compileDesignCandidateV2` produces a
bounded, validated materialization plan with 17 closed refusal codes, each carrying the element id
it is about; every colour, font and line of copy is resolved against *this* context or the whole
compile is refused. `prepareDesignCandidateV2` builds the stack in authored z-order: a **background
layer** (V1 has none, which is why every V1 preset needed a full-bleed photograph), cover/contain
images with a focal-aware crop, shapes as live editable `VectorContent` with corner radii, gradient
and solid fills and strokes, text as real `TextContent` with ADR 0039 per-run styling driven by a
genuine type scale, and the treatment as a document-wide adjustment layer. Each text element returns
a typed `DesignTextRenderV2` record — the measured line boxes DT3's typography evaluators are
blocked on. `distinctnessV2` generalises V1's A1–A3 from "one rect per role" to "the union of the
rects of a kind" and adds type-scale, palette and element-count distance, importing V1's threshold
object so the gate is provably no weaker.

Defects found and fixed:
- **major** `compilerV2.ts` sized the `maxLines` box with `Math.round`. The renderer fits whole line
  boxes by floor division, so a box a fraction of a pixel short of N line boxes holds N−1: "at most
  3 lines" painted 2 and reported the missing line as a clip the author never asked for. Now
  `Math.ceil`, with the frame clamp still the hard bound.
- **major** `prepareV2.ts` reported the element **frame** as the text's box and measured overflow
  against it rather than against the box the text was laid out and clipped to. `overflowYPx` read
  0 px while lines were being dropped — a number saying "it fits" about text that does not, fed
  straight to DT3's copy-fit evaluator. Now both come from the layout box.

Both regression tests were checked by reverting each fix **independently** and confirming the
matching test fails — reverting both together masked the first, which is exactly how a
self-fulfilling test hides.

#### DT3 — Design evaluators (`dt3-design-evaluators`)

The four hard-coded `pass` results are gone. Shipped and registered: contrast (WCAG 2.2 SC 1.4.3
ratio **and** APCA Lc, measured against the actual rendered pixels behind each text frame, via Otsu
ink/ground separation), layout-alignment, spacing-rhythm, grid-conformance, safe-area (replacing the
5 % inset), brand-palette (CIEDE2000, reusing the shipped `agentColorDifference`), hierarchy,
colour-vision, small-size-legibility, image-subject-conflict. `typography` and `copy-fit` stay
**pending on purpose** with a written reason pointing at DT1's render record — synthesising them
from `maxLines` would be a guess wearing a number.

Defects found and fixed:
- The composition-wide `min-text-contrast` finding paired the **minimum observed ratio** with the
  **strictest target across elements**, so the two numbers could describe different pieces of text —
  producing a finding marked `pass` whose own window showed a shortfall. It now reports the element
  with the smallest margin against the target *it* was held to, grounded on that element's id.
- `image-subject-conflict` measured overlap on a 1 %-resolution coverage grid, so a real overlap
  narrower than one cell rounded to zero and was reported as `pass` — a pass that means "we did not
  look", the precise failure the lane exists to delete. Overlap is now exact geometry
  (`designExactUnionAreaV1`, coordinate-compressed union), and severity keys off whether overlap
  *exists*, not off the rounded number.
- The pending-table comment claimed a compile-time guarantee in both directions. Only one direction
  is the compiler's; the other is a runtime parity test. The comment now says which is which.

#### DT4 — Brand kit, reference facts and taste memory (`dt4-brand-memory`)

`studioStorageIntegrity.ts` finally has a test file — ADR 0042 made wiring it conditional on exactly
that, since its sign/verify path had never had an assertion run against it. A `BrandKit` grammar with
index-addressable colour and font slots (because `DesignColorSourceV2` names `{source:'brand',
index}`), producing `BrandKitFactsV1` for the evaluators. `computeReferenceFactsV1` derives a
deterministic ranked palette, luminance percentiles, contrast class, warmth and chroma from pixels
locally, satisfying DT0's parser. Kits, reference facts and taste events persist with integrity tags;
taste memory records which bounded option won and summarises into closed preference facts.

Defects found and fixed:
- **major** The taste-event cap counted **expired** rows and nothing ever pruned them. Every reader
  filters expired events, so once 128 choices were recorded the store was simultaneously full and
  empty: `recordTasteEvent` returned `quota-exceeded` forever while `listTasteEvents` returned
  nothing — and the symptom, "no preferences learned", is invisible. Expiry is now enforced by the
  writer that owns the cap, pruning inside the same transaction that counts, for both the
  IndexedDB and the no-IndexedDB paths. A store with no retention window is never pruned.
- `meanChromaBp` is an upper-trimmed mean (a deliberate, correct choice — a plain mean legitimately
  exceeds its own p95 on a near-monochrome image with one saturated accent, and clamping would be
  repair). But DT0's model-facing legend described a plain mean, so a council prompt could be told a
  reference is desaturated when it is not. The legend and the rendered description now name it.
- A test called "keeps durable assets when the session that used them is deleted" never created or
  deleted a session — it asserted that acquiring a capability for a session that never existed
  returns null, which is true and proves nothing. It now creates a real session, deletes it, and
  checks the durable rows survive.

#### DT5 — Provider layer and Anthropic (`dt5-providers`)

An Anthropic Messages transport translating the internal Responses-shaped wire both ways (system,
messages, tools, `tool_use`/`tool_result`, stop reasons, usage, images), `AutomationProvider`
extended to three vendors with mismatch refusals, a council-shaped parallel dispatch with per-call
budgets and honest partial success, structured-output enforcement that refuses rather than coerces,
and cassette coverage for all three vendors. **Scoped out deliberately:** the hosted Supabase proxy
and the vendored hosted core (they need a deno toolchain and an ADR 0029 amendment).

Defects found and fixed:
- **major** The new credential sentinel `/sk-[0-9A-Za-z_-]{20,}/` false-positived on ordinary
  hyphenated English, because `-` is inside its own character class: `"risk-averse-but-confident-
  brand-identity"` contains `sk-` followed by twenty-odd word and hyphen characters. That refused to
  record legitimate exchanges carrying a design brief — a regression on the **pre-existing** Gemini
  recording path, and design briefs are exactly the bodies the council must record. The sentinel now
  requires the `sk` to start a token and the tail to contain an unbroken 16+ alphanumeric run, which
  prose never has.
- `anthropicMessages` silently dropped unrecognised transcript items and content parts, sending a
  quietly different question than the caller assembled — while the same function refused a non-data
  image URL on exactly the grounds that dropping a part is "repair by another name". Every arm now
  refuses.

**Verifier claims that were themselves wrong, checked rather than accepted:** DT4's verifier reported
a full-suite failure in `scripts/ai-treatment-run.test.ts` (a Playwright 180 s timeout in a file the
diff does not touch). It did **not** reproduce on the merged tree across two full runs. It was
contention from eight agents sharing one machine, not a defect — recorded here so a future reader
does not go hunting for it.

**Verified on the merged tree:** `tsc --noEmit` clean · Vitest **9,959 passed / 3 skipped across 783
files** (+358 since DT0) · `docs:check` (85 Markdown files) · `automation:artifacts:check` ·
`agent:parity:check` (416 decisions · 198 Agent Run · 135 reviewed-local · 83 manual-only) ·
`ui:contract:check` (7 rules) · `hosted:check` (19 artifacts) · `privacy:inspect:dist` ·
production build · **bundle gate green**: entry 293.00 / 340, boot 508.20 / 520, install-precached
1090.21 / 1115, on-demand Agent Run 271.91 / 300, non-Agent on-demand 213.36 / 220 kB gzip. No fence
was touched; the five reserved `design-*-lazy` roots emit nothing yet because every module in these
four lanes is still inert by design.

**Still inert:** nothing in the UI imports the V2 grammar, the compiler, the evaluators, the brand
store or the Anthropic transport. Wiring is DT2 (council), DT6 (substrate), DT7 (delivery).

### DT2, DT6a, DT6b, DT7, DT8 — wave two 🔵 (2026-08-18)

Five lanes built in parallel worktrees. **The process failed twice and the recovery is the
story**: the orchestrating workflow lost all five agents to transient API errors after ~55
minutes, and a later fleet crashed the host machine twice. In both cases the worktrees survived
with their work intact, so each lane was RESUMED from disk rather than restarted — recorded in
`memory/workflow-agent-crash-recovery.md` because re-running would have orphaned the work and paid
the cost twice. The final integration was done serially, by hand, for the same reason.

| Lane | Branch | Landed |
|---|---|---|
| DT2 real council | `dt2-real-council` | 6 modules, 5 test files, ~4,100 lines |
| DT6a typography | `dt6a-typography` | paragraph model, named styles, run controls, ADR 0044 |
| DT6b vector | `dt6b-vector` | linear-light gradients, stroke align/cap/join/dash, radius, star |
| DT7 delivery | `dt7-delivery-matrix` | 29 files, deliverable catalogue, declared reflow, manifest, ADR 0043 |
| DT8 quality lab | `dt8-quality-lab` | 32-case corpus, scorecard, regression gate, blind-review apparatus |

**Verified on the merged tree:** `tsc` clean · Vitest **10,380 passed / 3 skipped across 805
files** (+421 since wave one) · `docs:check` (87 Markdown files) · `agent:parity:check` (416
decisions) · `ui:contract:check` · production build · **bundle green**: entry 293.93/340, boot
**513.71/520**, install-precached 1098.70/1115, Agent on-demand 271.92/300, non-Agent on-demand
213.35/220 kB gzip. No fence was touched.

**Two collisions only the merge could catch**, both recorded because each lane was green alone:
1. **ADR number collision.** DT6a and DT7 independently created ADR 0043. DT7 committed first, so
   DT6a renumbered to 0044 — the same failure the Creative Studio program already hit once with a
   duplicate 0037.
2. **`ResolvedRunStyle` break.** DT6a added four run-scoped fields; DT8's lab rasterizer test
   constructs that type as a literal and stopped compiling. Fixed in `08dbb53`.

**Boot budget:** DT6b and DT6a each spent from the same 9.42 kB of boot headroom independently.
They proved additive and fit, but the margin is now **6.29 kB** and the next lane touching the
eager editor path must measure before assuming room.

#### Adversarial verification — 17 defects found, 5 fixed, 12 OPEN

Four lanes were put through independent falsification. **The findings are recorded here as open
work rather than quietly carried**, because every one of them is the shape this program exists to
delete: a number that reports success about something visibly broken.

**DT6b — verifier reproduced every gate number exactly and confirmed the core claims by mutation**
(it recomputed both asserted gradient pixel rows by hand, reverted the linear conversion to prove
the test falsifies, and broke 7 parity tests by injecting one materialized default). No blockers.
Open: a dashed stroke with a non-butt cap under inside/outside alignment paints dashes **25% too
long** because the doubled-width construction makes canvas extend each cap by `w` not `w/2`, and
the one test covering it asserts only that arguments reached the context; a closed self-intersecting
path measures zero area so alignment silently degrades to centred; a missing React dep; a
full-document scratch canvas allocated per outside-aligned stroke; `starInnerRatio` repairs instead
of refusing and is unreachable dead surface. Two overstatements to correct: "pixel-asserted" is
really "asserted against a modelled canvas", and "at 45° the axis lands on the box corners" holds
only for a square box.

**DT7 — 27 mutation probes; reflow-declared-never-inferred, no new authority, determinism, PDF
geometry, colour honesty and the catalogue all survived.** Open, and both are honesty defects:
(a) the lane's **headline claim is unpinned** — setting `findingsFail = false` leaves all 148 tests
green, and one deliverable in its own matrix is failing *only* because of a DT3 finding, so under
that mutation it prints `[passing]`; (b) a **refused deliverable is recorded without its reason** —
the outcome carries `code` and `elementId`, the manifest entry has nowhere to put them, so one
refusal reads with no cause at all in the artifact whose docblock calls it "a RECORD, not a
certificate". Also: `media-fit` cannot fail on anything it is asked about; no test ever fires a
`dropAt` through the real plan builder; the spec's required e2e is absent and ADR 0043 does not
record that.

**DT2 — 7 defects, one serious.** `previewDisposition: 'attached'` is documented as "whether the
reviewer saw pixels" and the prompt **tells the model the image is attached**, but DT2 implements
no image egress at all — if egress were completely broken the field would still read `attached`.
Also: a dead socket is reported as a bad-reply refusal (DT2's own board module gets this right and
says why; the critique path does not); `foldDesignCouncilLedgerV2` mixes a distinct-role count with
an entry count and dropped every validation the V1 fold performs; `seesFindings` is a hard-coded
`true` nothing reads; `too-many-items` is reachable at exactly one input length; the duplicate-role
board check is untested (its test passes for a different reason); a round that spent nothing is
reported as `budget-exhausted` and one invalid round locks the council out permanently.

**DT8 self-audit found and FIXED four defects in inherited work** before committing: a literal NUL
byte made `labBlindReview.ts` a binary file that `grep` silently skipped; a test recorded
`bytes.byteLength` instead of bytes, so it would have passed if every sheet were the same image;
the ink guard counted pixels *visited* rather than *painted*, so a fully transparent run would have
reported thousands of ink pixels. It also diagnosed `small-size-legibility` at 0.00% as an artifact
of the lab's coverage-bar rasterizer rather than of the designs, left DT3 untouched, and made the
scorecard print the method caveat beside the number.

**Standing state:** every wave-two lane is inert — nothing in the UI imports the council, the
delivery matrix, the lab, or the V2 compiler. The program still does not claim designer quality,
and DT8 ships the apparatus that could one day earn it, not the claim.

#### Defect repair pass — 9 of 12 closed (2026-08-18)

Done serially, by hand, after the parallel agent fleet crashed the host machine twice. Every fix
below is **mutation-proven**: the buggy code was restored and the new test confirmed to fail before
being accepted. A test that passes with the bug present is not a regression test, and this program
has now caught that mistake three separate times.

**DT7 — both majors closed.**
- The manifest's headline claim is pinned. `statusFor` fails a deliverable for either a DT7 class
  check or a DT3 finding, and every acceptance-matrix spec trips a safe-area class check — so
  `findingsFail = false` left all 148 tests green. `cleanSpecV2` is the one fixture that separates
  the halves: all class checks pass, so the only thing that can fail it is what the evaluators
  measured. (The verifier's claim that `poster-a3-proof` had all-passing checks was itself wrong —
  checked against the data rather than taken on trust.)
- Every refusal now names its cause. `refusalCode` and `refusalElementId` reach the manifest entry
  and the text form, and are null exactly when the deliverable was produced.

**DT2 — all seven closed.**
- `previewDisposition: 'attached'` was a lie the module told about itself: DT2 sends no images, yet
  the prompt told the model the preview was "attached under an itemised consent grant". The arm is
  now `granted` — a fact about permission, not transmission — and **neither** arm tells the reviewer
  it saw anything.
- A dead socket is no longer reported as the model's bad reply (the sticky `lastRefusal()` across
  two attempts made an untyped catch blame the wrong party).
- The ledger score compared two different units — support by distinct role, concern by entry — and
  had dropped every validation V1's fold performs. Both fixed; a duplicate vote now throws rather
  than folding to a quietly wrong number.
- A sticky blocker no longer vanishes from `opposingRoles`, so a standing can no longer read
  `blocked` with nobody opposing.
- A round that spent nothing no longer closes the council forever; `already-run` is its own code.
- `too-many-items` was reachable at exactly one input length; now pinned at 8, 12 and 40.
- `seesFindings` (literal `true` on all five roles, read by nothing) deleted rather than wired.

**Two more NUL-byte files found and fixed.** `candidates/distinctness.ts` and
`council/designCouncilRevision.ts` used raw NUL as a composite map-key separator, which makes `grep`
silently skip the whole file — the same defect DT8 caught in its own module, and it cost several
searches here before the pattern was recognised. Escaped to `\u0000`: byte-identical at runtime.

**DT6b — all five closed** (`facc9e8`), each mutation-proven:
- A dashed stroke with a round or square cap painted dashes **25% too long** under inside/outside
  alignment. The construction strokes at double width and canvas extends a cap by `lineWidth / 2`,
  so each dash end overshot by `w` rather than `w / 2` — 6/2 at width 4 painted 14 on. The pattern
  is now authored down by `w` on every dash and up by `w` on every gap: painted lengths exact,
  period preserved, cap SHAPE unchanged. A dash no longer than the cap extension cannot be
  corrected and falls back to a centred stroke instead of painting a quarter-wrong dash. The one
  test covering this asserted only that arguments reached the context, so it passed throughout.
- `pathEnclosesArea` disagreed with the `nonzero` fill it gates: `Math.abs` ran per subpath AFTER
  the shoelace sum, so a bowtie's opposite-winding lobes cancelled to zero and alignment silently
  degraded to centred on a shape the renderer plainly fills. The gate now asks whether a closed
  subpath spans two dimensions; `pathEnclosedArea` keeps measuring exactly what it claims to.
- One scratch canvas per render rather than per outside-aligned stroke (~96 MB each at 6000×4000).
- The overlay effect's missing `shapeCornerRadius` dependency.
- `starInnerRatio` repaired out-of-range values instead of refusing, on an option with no caller,
  no tool option and no control — dead surface with a repair in it. Deleted.

Both prose overstatements corrected: the linear gradient axis lands on the box's **extent**, not its
corners (true only for a square — a 40×20 box at 45° puts the endpoints at (35,25) and (5,−5)), and
the gradient pixel assertions run against a **modelled** canvas, not a real rasteriser.

**All 12 open defects are now closed.** Program state: `tsc` clean · Vitest **10,395 passed / 3
skipped across 805 files** · docs:check (87 files) · build · bundle green (entry 293.93, boot
513.93/520, precached 1098.89, non-Agent on-demand 213.34). No fence was touched at any point.

**Verified after the repair pass:** `tsc` clean · Vitest **10,390 passed / 3 skipped across 805
files** · `docs:check` (87 files) · production build · **bundle unchanged and green** (entry 293.93,
boot 513.71/520, precached 1098.63, non-Agent on-demand 213.34).

## IMP48 — Blend If (2026-08-19) ✅

First milestone of the **Photoshop-parity program**, opened after a capability review named the three
absences a compositing retoucher feels on day one: no Channels panel, no Smart Objects, no Blend If.
Spec: `.codex/imp48-blend-if.md`. Planned order: IMP48 Blend If → IMP49 PSD layer-effects import →
IMP50 PSD layer-effects export → IMP51 channels view/paint → IMP52 Smart Objects.

**What shipped.** A per-layer `blendIf` property — This Layer / Underlying Layer bands, four stops
each in 0-255 display values, split halves for a feathered cut, over Gray or one RGB channel —
editable from a new **Inspector ▸ Blend If** disclosure, persisted, undoable, and round-tripping
through PSD in both directions.

**Why it was small.** The composite fragment shader already samples `uBase` and `uLayer` in one
fragment and already funnels every coverage input through one term,
`clamp(uOpacity * mask * clipBase, 0, 1)`. Adding one factor there means all 61 blend modes honour
Blend If for free, including the five structural modes that return early inside `blend_rgba` — each
computes `layer.a * opacity` before returning. `linear_to_srgb` was already injected, so the
sRGB-encoded comparison space Photoshop uses needed no new helper.

**The four traps, all found by adversarial recon before they shipped.**

| Trap | Why it bites | Fix |
| --- | --- | --- |
| `drawClippingRun`'s `isolatedBase` | Applies the property against the *empty run buffer*, then again at the real backdrop | `blendIf: undefined` joins `blendMode`/`opacity` in the strip list; `runLayer` re-applies once |
| `LayerStyleRenderer`'s `sourceLayer` | Draws onto a buffer cleared to transparent, where every backdrop texel reads black — a non-default Underlying band annihilates the drop shadow | Strip it; Blend If belongs to the final composite |
| `groupEffectSourceKey` | Hand-lists layer properties because `document.revision` alone is insufficient there; omitting one renders a stale frame with no visible cause | Added to the key |
| `drawAdjustmentLayer` | Uses a *separate* `adjustmentMixProgram` that never reaches `blend_rgba`, so the property would silently no-op on adjustment layers | Shared `blendIfGLSL` injected into both shaders |

Also: `passThroughGroupIsolationReasons` gained `has-blend-if` (a pass-through group has no composited
result to test against), and `pixelProvenance`'s `canonicalStageLayer` gates it on `blend` exactly as
it gates `blendMode`.

**Compile-time guards that earned their keep.** The exhaustive
`Record<PassThroughGroupIsolationReason, string>` in `layerMeta.ts` caught the missing label
immediately, and `Compositor.layerQuad.test.ts`'s exact uniform-name-sequence pin turned red the
moment a uniform was added. `blendIf?` being *optional* means TypeScript flags none of the IO
omissions — those were found by recon and by tests, not the compiler.

**Persistence.** `.gimpshop` gained `BLEND_IF_PROJECT_VERSION = 5`, claimed **conditionally** — only
when a layer actually carries a non-default value — following the `runs`/`paragraphs` doctrine rather
than `quad`'s silent-additive one, because a pre-IMP48 reader enumerates layer fields and would drop
the property while silently changing how the document composites. `normalizeLayerBlendIf` is composed
into `createDocument`/`replaceLayers` for the IndexedDB surfaces that carry a `Document` with no
manifest and no version to gate on.

**Fidelity, stated rather than hidden** (`GIMP_ALGORITHMS.md` §1.6, renumbering the dispatcher to
§1.7 and blend-mode caveats to §1.8):

1. Gray is Rec.709 LUMA on encoded values — what `histogram.ts` plots — not Photoshop's ~0.30/0.59/0.11
   composite gray. Stops round-trip byte-exactly; a saturated-colour *result* can differ.
2. PSD stores a gray band *and* one per channel and multiplies them all; one selector here, extra
   bands reported lossy.
3. On a clipping-run base, This Layer tests the flattened run.
4. Layer styles are not attenuated.

**Verified.** `npm run typecheck`, `npm run build`, `npm run test`, `npm run docs:check` all green;
bundle gate green (boot 513.93 → **516.04 kB** of 520.00 — headroom is now **3.96 kB**, which the rest
of the program has to fit inside). GLSL is runtime-only, so it was exercised in a real browser: both
programs compiled, a black→white ramp with This Layer `0→160` faded to transparency with a visible
feather, a pointer drag produced **one** history entry, undo restored the exact pre-drag stops in one
step, Reset returned to open and self-disabled, and the console stayed clean.

**Deliberately not shipped:** independent per-channel ranges rendering simultaneously, Knockout, and
"Blend Interior/Clipped Effects as Group".

## IMP49 — PSD layer-effects import (2026-08-19) ✅

Second of the Photoshop-parity program. Spec: `.codex/imp49-psd-layer-effects-import.md`.

**What shipped.** Photoshop effects stop being discarded. Drop shadow, inner shadow, outer/inner
glow, bevel, stroke, colour overlay, and gradient overlay rebuild as ordinary editable layer styles
on raster layers, in Photoshop's paint order, with multiple instances of one effect becoming
multiple styles. The capability row moves `import: 'none'` → `'partial'`.

**Why it was a mapping, not a feature.** `LayerStyleRenderer` already draws all eight styles and
`render()` already iterates every enabled one, splitting into a below-layer pass (drop-shadow,
outer-glow) and an above-layer pass. ag-psd already parsed `layer.effects`; the adapter just warned
and threw it away. Nothing new is drawn — the risk was entirely in the units.

**The angle is three different conversions, and two lanes of recon disagreed about it.**

One recon lane asserted "the angle is already correct — copy `effect.angle` straight through". That
is wrong, and it was settled by rendering rather than by argument:

| Param | Renderer's meaning | Conversion | How it was verified |
| --- | --- | --- | --- |
| drop-shadow / inner-shadow `angle` | direction the shadow **falls**, clockwise from east | `180 − a` | the app's own 135° renders lower-**left**; Photoshop's 135° renders lower-**right**. Setting 60° (= convert(120)) renders lower-right, matching Photoshop's default |
| bevel-emboss `angle` | a **light vector**, `uLight = (cos a, −sin a)`, highlighting edges whose outward normal is `(cos a, sin a)` screen-y-down | `−a` | at 135° the app highlights left+bottom; Photoshop highlights top+left |
| gradient-overlay `angle` | `(cos a, +sin a)` in y-up UV — already counter-clockwise from east | unchanged | direction matches at 0° and 90° |

The app is internally inconsistent by 180° between its own shadow and bevel conventions. That is
pre-existing and deliberately **not** changed here: altering it would silently move the shadows in
every existing document. The importer absorbs the difference instead.

**Other traps recon caught.**

- **Group effects render nothing.** `Compositor.hasActiveStyles` requires `layer.type === 'raster'`,
  so styles attached to a group inspect correctly, save correctly, and draw nothing. Groups keep a
  dedicated `group-layer-effects-not-imported` refusal rather than a silently inert model.
- **`size` is not one quantity.** Gaussian σ = size×0.5 for drop-shadow/outer-glow, a ring-sample
  radius for inner-shadow/inner-glow/stroke, a normal-probe half-width for bevel. Only the first
  family is a true match; the rest are documented approximations.
- **Measurements are `UnitsValue`, not numbers.** `Number(effect.size)` is `NaN`, which the renderer
  silently turns into its clamp floor. Physical units resolve through document DPI (hoisted above
  the layer walk for this); non-lengths are refused with a warning.
- **`opacity` is already 0..1** — ag-psd's `parsePercent` divides by 100 and returns 1 for absent.
  A second divide would have made every effect nearly invisible; a copy assuming 0..100 would have
  clamped every effect to fully opaque. A second recon lane got this wrong too.
- **CMYK carries a `k` field**, so the existing `psdColorToHex` renders CMYK as near-black. This
  milestone uses a dedicated converter that handles RGB/FRGB exactly and refuses the ambiguous
  spaces; the text-path bug is filed separately.
- **Style ids need their own counter** — `nextLayerId` doubles as the fallback name index, and
  `gimpshop.ts` throws on a duplicate style id at save time.
- **Paint order is semantic**, and ag-psd's key order is not it.
- **No style cap existed anywhere.** Effect arrays are unbounded and bypass every byte gate, so a
  hostile PSD could queue thousands of full-document GPU passes per frame. Capped at 32 per layer.

**Verified.** `typecheck`, `build`, `test`, `docs:check` green; 24 new tests. In a real browser, an
app angle of 60 — exactly `psdShadowAngleToEditor(120)` — renders the shadow lower-right, matching
Photoshop's default, with a clean console.

**Not in scope:** export (IMP50), and approximating anything in the refused list.

## IMP50 — PSD layer-effects export (2026-08-19) ✅

Third of the Photoshop-parity program, and the inverse of IMP49. A PSD written here now reopens in
Photoshop with real, editable Layer Style entries instead of nothing. Capability: `export: 'none'`
→ `'partial'`, so the row is now `import: 'partial', export: 'partial'`.

**Why it was cheap.** Two of the three angle conversions established in IMP49 are self-inverse
(`180 − a`, `−a`) and the third is the identity, so the same functions serve both directions. ag-psd
writes effects through `serializeEffects`, choosing `lfx2` for single instances and `lmfx` when any
kind has more than one — so the multi-instance arrays IMP49 imports also survive the way out.

**The design decision worth stating: export reproduces what this renderer DREW.**

Photoshop's convention is Multiply for a drop shadow and Screen for a glow. `LayerStyleRenderer`
composites shadows, glows, and overlays with plain src-over. Writing Multiply would make the file
look *different in Photoshop than it looked here*, which is the failure this program exists to avoid,
so Normal is written and the divergence from Photoshop's convention is reported as
`layer-style-blend-mode-normalized`. Bevel is the exception: its screen-highlight/multiply-shadow
pair genuinely matches, so those are written as-is.

**Writer details that had to be right.**

- `unitsValue` **throws** on a bare number, so every measurement is built as `{units:'Pixels', value}`.
- `unitsPercent` multiplies by 100 on the way out exactly as the parse divides on the way in, so
  opacity stays the 0..1 fraction the model already holds — no conversion in either direction.
- `serializeEffectObject` only writes keys present on the object, so omission is safe rather than
  producing an invalid descriptor.
- ag-psd's write loop emits **every** handler whose predicate matches, and `lrFX` (legacy),
  `lfx2`, and `lmfx` all key on `effects` — so a legacy section is written alongside the modern one.
  The legacy writer is defensive (missing colour and blend mode are handled, only the first of each
  array and six of the kinds are written), so this is redundant rather than harmful. Noted, not
  worked around.
- Photoshop keeps one slot each for Outer Glow, Inner Glow, and Bevel. A second instance is dropped
  with `layer-style-singleton-dropped` rather than silently overwriting.
- Groups are not exported, matching IMP49's import refusal, because group styles never rendered.

**A test caught a real bug.** The full editor → PSD → editor cycle test compares every param of all
eight style types for byte-identical equality; it failed on gradient overlay because the export
payload omitted `opacity`. A probe against ag-psd directly confirmed the library round-tripped it
fine, so the loss was ours. That assertion is the reason this milestone is trustworthy.

**Verified.** `typecheck`, `build`, `test`, `docs:check` green; bundle gate green. 31 tests in
`layerEffects.roundTrip.test.ts` now, covering both directions.

## IMP51 — Channels panel (2026-08-19) ✅

Fourth of the Photoshop-parity program. Spec: `.codex/imp51-channels-panel.md`.

A Pro-workspace **Channels** panel: RGB composite, Red/Green/Blue, and the composite's Alpha.
Selecting a row views that channel as greyscale and restricts painting to it; the eyeball column is
independent. Spot channels and channel duplication are declared out of scope.

**Three decisions worth keeping.**

1. **The view lives in the present shader.** No readback path calls `present()` — export, thumbnails,
   the histogram, Scopes, the Navigator, clone/heal sources, and agent inspection all go through
   `composite()` → `CompositorReadback` — so a present-shader uniform is view-only *by construction*.
   Masking during compositing would have needed a new composite-cache-key term and would have leaked
   into every export.
2. **Visibility and paint target are two fields.** The first draft derived the write mask from the
   view, so hiding Blue silently stopped you painting Blue. Photoshop separates the eyeball from the
   row selection exactly so you can watch the full-colour image while painting one channel.
3. **Channel-restricted painting is done in the shader, not with `gl.colorMask`.**
   `applyCoverageToDrawable` draws into a **pooled** framebuffer and copies the whole thing back;
   `FboPool.acquire` does not clear, so masked components would carry the previous tenant's garbage.
   And `withGlState` does not save/restore `COLOR_WRITEMASK` with no per-frame GL reset anywhere, so
   a leak would corrupt every later draw including `copyTexture` — which backs every undo snapshot.
   One line in the paint shader, `mix(dst, outColor, uChannelWrite)`, is exact and leaks nothing.

**Traps handled:** the rAF loop's `dirtyRef`/`latestRef` pair (a toggle that never redraws); a stale
Before/After capture (`effectComparisonCaptureKey` has no channel term, so `setChannelView`
invalidates it like `setBackdrop` does); alpha being the *document composite's* coverage rather than
the active layer's; an exclusivity guard that fired before it could clear alpha; rows that had to
report what the canvas actually shows; `PRO_ONLY_PANEL_DOCK_PANEL_IDS` and `MenuBar`'s hand-copied
`proOnlyPanelIds` Set, neither exhaustive-checked; the byte-for-byte command-catalog pin and the
agent parity decision table for two new command ids; and resetting channel state in the
session-restore path, which `quickMaskActive` skips and therefore leaks across a tab switch.

**Verified.** All gates green. In a browser, red/green/blue bands under the Red channel render
white/black/black — the raw component, not a luma — the layer thumbnail keeps full colour, and
restoring the composite eyeballs returns the canvas to colour with Red still the paint target.

## IMP52 — Smart Objects (opened 2026-08-19) 🔵

Fifth and last of the Photoshop-parity program. Owner authorized "build it all, raise the budget".
ADR: [0045](docs/adr/0045-smart-objects.md). Spec staging follows the ADR's three stages.

**The scoping finding, which changes the milestone.** The obvious reading of "no Smart Objects" is
"this editor transforms destructively". That is false here, and checking it first was worth more than
any amount of implementation planning:

| Photoshop reaches for a Smart Object to get… | Already true here? |
| --- | --- |
| Transform without degrading pixels | **Yes.** `sourceSize` is the texture; `size` is the *display* size. `resetLayerTransform` restores one from the other without touching the texture, and `commitDocumentChange('Free transform', …)` is model-only. Scale to 10% and back and the pixels are pristine |
| Filters that stay editable | **Yes.** `effects: AdjustmentNode[]` per layer, each with a permanent Fade |
| Warp / perspective without baking | **Yes.** `Layer.quad`, ADR 0012 |
| Knowing where placed art came from | **Partly.** `RasterSourceProvenance` already records name, type, byte size, modified time, and a fingerprint |

So the genuinely missing capabilities are **Replace Contents**, **Edit Contents** (a source that is a
whole layer stack — the only part that makes the model recursive), and a **destructive-edit guard**.
Two of the four stages originally planned turned out to be redundant with what already ships.

This matters beyond scheduling: the capability matrix must **not** claim Smart Objects add
non-destructive transform here, because they do not, and a Photoshop user converting layers for a
benefit they already have would be misled by the claim.

**Stages:** A — Replace Contents (no nesting). B — smart-object identity and the destructive-edit
guard. C — Edit Contents, where the recursion, not the editing, is the risk: a `Document` inside a
`Layer` is seen by `createDocument`, `replaceLayers`, the normalizer chain, the `.gimpshop` writer
and parser, recovery metadata, and byte admission.

### IMP52 stage A — Replace Contents ✅ (2026-08-19)

**File ▸ Replace Contents…** swaps the selected raster layer's pixels while preserving its displayed
size, position, rotation, perspective quad, mask, layer styles, effect nodes, blend mode, opacity,
clipping, and stack position. One undo step.

**No embedded source, no nesting.** Because `size` is already a display transform over a texture
stored at `sourceSize`, dropping a new source into the existing box is exactly what Photoshop's
Replace Contents does — and it needs neither a second pixel buffer nor a recursive document. That
keeps the whole class of recon-flagged hazards (byte admission blind to sidecars, the 4 MiB recovery
metadata cap, `cloneDocumentMetadata`'s shallow spread, double-billing history against the document
estimator) out of this stage entirely; they belong to stages B and C.

**Reused rather than added.** The first draft added a `replaceLayerPixels` primitive to the
compositor — then `ResourceManager.ensureLayerTexture` turned out to already recreate the texture on
a size mismatch, so `uploadImageToLayer` had done the job all along. The addition was reverted rather
than shipped as duplicate surface.

**Details that mattered.** Admission is probed with `probePlacedImageSourceSize` *before* decoding,
because this is the one gesture that genuinely grows an existing document (open/place paths are
deliberately excluded from admission, and `after <= before` is always admitted). Undo is a texture
pair via `copyLayer`/`replaceLayer` rather than a retained bitmap, so redo restores from a texture
instead of re-decoding a file that may no longer be reachable. A differently sized source resamples
the mask so the two keep sharing a pixel grid. Text and shape layers are refused, because they
re-rasterize from their own sidecar and would silently overwrite the replacement.

**Verified.** `typecheck`, `build`, `test` (10,526), `docs:check` green; command-catalog pin and
agent parity decision updated. In a browser the app boots clean and **File ▸ Replace Contents…**
appears under Place as Layer…, enabled for an unlocked raster layer. A console `ReferenceError` seen
mid-session was chased down and proved to be a stale HMR generation, not a defect.

**Not verified:** the file-picker round trip itself, which opens a native OS dialog that cannot be
driven from here. The decode, admission, upload, mask resample, and commit path is covered by
typecheck and the suite but has not been exercised against a real chosen file.

### IMP52 stage B — Smart-object identity and the destructive-edit guard ✅ (2026-08-19)

**Layer ▸ Smart Object ▸ Convert to Smart Object / Rasterize Smart Object.** A `smartObject` marker
on a raster layer; while set, every destructive pixel tool refuses the layer and says why. Both
commands are model-only single undo steps that never touch a pixel.

**A marker, not a container — and that is the honest shape.** ADR 0045 established that this editor
already transforms, warps, adjusts, and filters every raster layer non-destructively, so a Smart
Object here cannot sell non-destructive editing; that would be selling something the user already
has. What it sells is the **contract**: the placed pixels stay the placed pixels.

**One seam, with a message.** The guard sits at the pointer-down tool dispatch rather than inside
`getDrawableTarget`, because returning no target would refuse *silently*. `SMART_OBJECT_REFUSED_TOOLS`
extends the existing Quick Mask refusal set with brush/pencil/eraser, and the toast names the layer,
what still works, and the way out. The layer's **mask** stays paintable — the check is on
`kind === 'layer'` — which matches Photoshop and keeps masking a smart object possible.

**No version bump**, by the project's own discriminator: an older reader that drops the marker
renders the document identically and only loses the guard. That is the `vector`/`quad` case, not the
`blendIf` case where appearance depends on the field.

**PSD import now marks them.** A smart-object layer arrives with the marker set and Photoshop's
rendered preview as its pixels, and its warning says plainly that the embedded source is not readable
here — Photoshop stores it as a PSB, which `readPhotoshopHeader` rejects outright, so contents
editing through PSD is a separate ADR rather than a stage.

**Verified in a browser, which is the only place this could be proven.** The identical brush drag
that painted the layer before conversion leaves it untouched after, and the notification reads:
*"Smart probe.png" is a Smart Object, so its pixels are protected. Transform, adjust, mask, and style
it freely, or use Layer ▸ Rasterize Smart Object to paint on it.* An earlier attempt looked like a
guard failure and was not — the palette Return had never run Convert, and the history panel showed
no entry for it. Worth recording: "the guard didn't fire" and "the command never ran" look identical
from a screenshot.

`typecheck`, `build`, `test` (10,541), `docs:check`, bundle gate green; command-catalog pin and both
agent parity decisions updated.

### IMP52 stage C — Edit Contents ✅ (2026-08-19)

**Layer ▸ Smart Object ▸ Edit Contents** opens a Smart Object's pixels as their own document tab —
the whole editor, layers and all. **Commit Contents** flattens that tab back into the parent layer as
one undo step and closes it.

**The recursion turned out to be avoidable.** ADR 0045 assumed stage C meant a `Document` nested
inside a `Layer`, and recon priced that: the byte-admission gate counts sidecars as zero bytes, four
4K sources is exactly 1 GiB, history transitions are non-reentrant, and recovery metadata mis-measures
typed arrays. Opening the contents as an **ordinary document tab** delivers the workflow while the
model stays flat, so none of those four had to be settled. The persisted nested layer stack is
explicitly deferred and the ADR now records why.

**The link lives on the child tab**, not the parent, because the child is what needs to know where to
commit back to — and because a parent can be closed while the child is open, at which point the
commit must refuse rather than write into whatever tab took its place. Every field is re-verified at
commit: the parent tab still exists, its document id still matches, the layer still exists, it is
still a Smart Object, and the contents are still the expected size.

**Bundle budgets did not need to rise.** The owner authorized a raise; none was spent, because this
reuses machinery that already ships. Worth recording — an authorization is not a licence.

**Two bugs the tooling and the browser caught, respectively.** A memoization dependency audit failed
because the menu captured `editingSmartObjectContents` without listing it, which would have frozen
Commit Contents' enabled state. And the first working commit ended with a *"Close document? Unsaved
changes will be lost"* prompt on a tab whose changes had just been committed — the contents tab is
now marked clean before closing, which is what it actually is.

**Verified in a browser end to end:** convert → Edit Contents opens a second tab holding the pixels →
paint a stroke there → Commit Contents → the parent canvas and its layer thumbnail carry the stroke,
the contents tab closes with no prompt, and the parent layer is still a Smart Object that still
refuses the brush.

`typecheck`, `build`, `test` (10,541), `docs:check` green; bundle gate green with no constant raised.

### PSD text colour — CMYK read as an inverted grey ✅ (2026-08-19)

Found while writing IMP49's effect-colour converter and deliberately deferred rather than folded in.

`psdColorToHex` tested `'r'`, then `'fr'`, then `'k'`. **CMYK also carries a `k`**, so every CMYK text
colour was read as a grey — silently, with no warning. Worse, the two `k` axes are **inverted**:
grayscale `k` is a luminance (255 = white) while CMYK `k` is ink coverage (255 = black). Plain black
CMYK text therefore imported as **pure white**, which is about as visible as a colour bug gets.

The fix is a dispatch order plus a real conversion rather than a refusal. ag-psd's text `decodeColor`
produces exactly three shapes and scales all of them to 0..255 — grayscale `{k}`, RGB(A), and CMYK —
and throws on anything else, so the ink fractions are known and a profile-free conversion is a real
answer. It is still an approximation (a faithful one needs an ICC transform, out of scope per
ADR 0017), so it reports `text-color-approximated`. The HSB/Lab fallback is unreachable from a real
PSD but kept as defence, and is pinned by an existing fixture.

**The regression test was checked against the old code before being trusted** — and that is what
corrected the write-up: the first draft claimed pure-K "came out accidentally right". It did not. It
came out inverted. A regression test that has never failed on the defect proves nothing.

## IMP53 — Single-source tool registry (2026-08-19) ✅

Spec: `.codex/imp53-tool-registry.md`. Not a Photoshop-parity feature — this closes the structural
debt the codebase audit ranked as the worst thing about the tools layer: adding a tool was a
documented 14-file shotgun edit, and `021e8f0` (Magnetic Lasso) proved it, touching 14 `src/` files
of which only three carried behaviour.

Every per-tool *fact* now lives once, in `src/model/toolRegistry.ts`: id, canonical label, status-bar
label, paint-chip label, shortcut-help copy, shortcut binding, toolbar group, and behavioural family.
`ToolId` is derived from that array (`EditorValueTypes.ts` re-exports it, so ~16 import sites were
untouched), and nine consumers now read the registry instead of keeping a copy. Net −214 lines across
the consumers.

**The duplication was not theoretical. It had already shipped three defects, all fixed here.**

1. **Drift.** `TOOL_LABELS` existed twice — `keymap.ts` and `statusBar.ts` — and disagreed: `bucket`
   was `'Bucket Fill'` in one and `'Bucket'` in the other. Both compiled, both were exhaustive
   `Record<ToolId, string>`, and nothing noticed. Resolved by *declaring* the divergence rather than
   picking a winner: the status bar is width-constrained, so `statusLabel` is a registry field and
   the bar still reads `Bucket` while menus read `Bucket Fill`.
2. **Dead code that was still being maintained.** `DEFAULT_TOOL_OPTIONS` existed twice; the
   `editorStore.ts` copy was never read (`grep -c` = 1, the definition), yet `021e8f0` dutifully
   added two magnetic-lasso fields to it. Deleted, 81 lines.
3. **A shortcut that did nothing.** `TOOL_SHORTCUTS.directSelect = 'A'` and the help-dialog row
   shipped, but `toolForKey()` had no `'a'` branch. Now wired — and verified with a real key event in
   a browser, not a synthetic dispatch.

**Two decisions worth keeping.**

1. **Type exhaustiveness cannot catch this class of bug, so the guard reads source.**
   `Record<ToolId, …>` forces a copy to stay *complete*; it never notices the copy *exists* — which
   is exactly how two `TOOL_LABELS` drifted with every test green. `toolRegistry.contract.test.ts`
   scans `src/**` for any `Record<ToolId, …>` literal or `new Set<ToolId>([…])` outside the registry,
   with a one-entry allowlist (`Toolbar.tsx`'s `toolIcons` — icons are React components the model
   layer must not import) that carries its reason inline. Proven to fail closed by injecting both
   forms into a real source file: it named the file, line, binding, and the registry field to use.
2. **The registry reproduces old behaviour rather than tidying it.** `toolForKey` was never uniform:
   keys with a Shift sibling matched exactly, keys without one fired regardless of Shift, and `clone`
   alone was `key === 's' && !shiftKey`. That last is now the `exactShift` flag, and Shift+S stays
   unbound. An equivalence test proved all 26 labels, all 26 shortcut strings, all 52 key/shift
   dispatch pairs, the six family sets, and the toolbar arrays identical *before* any consumer was
   rewritten, so the one intended behaviour change stood alone.

**Bundle: boot budget raised 520 → 521 kB, with the measured argument the gate demands.**
Consolidation *relocates* bytes: the metadata previously shipped twice (editor-core, boot; and
EditorChrome, lazy) and now ships once, but in boot, because `keymap.ts` needs `toolForKey` at
startup. Boot 519.62 → 520.05 kB; total shipped JS +0.09 kB with one duplicate copy eliminated.
Shaving attempts and their numbers are recorded in `scripts/check-bundle-budget.ts`. The identified
follow-up is logged there too: `KEYBOARD_SHORTCUT_SECTIONS` is ~1 kB of help-dialog copy sitting in
boot whose only non-test consumer (MenuBar) is lazy — moving it would put boot back *under* the old
520 fence. It was left out because it restructures the shortcut-help surface, which has nothing to do
with the tool registry.

**Verified in a browser end to end:** `A` selects Direct Selection; Cmd+A still selects all without
changing tool; the status bar reads `Bucket (Shift+G)` while the palette reads `Bucket Fill`; a
second `M` still cycles the marquee shape; Shift+S is still unbound and `S` still selects Clone; the
shortcut-help Tools section lists all 26 rows in toolbar order. Console clean.

`typecheck`, `build`, `test`, `docs:check` green; the editor-command catalog pin is unchanged.

**Docs:** `docs/ARCHITECTURE.md`'s "When adding a tool" checklist rewritten — step 1 is now one
registry entry, and steps 2-6 are the irreducible per-tool code. `docs/USER_GUIDE.md` gained the
missing Direct Selection row.

## IMP54 — God-component decomposition, and what the render-cost claim actually is (2026-08-19) ✅

Spec: `.codex/imp54-god-component-decomposition.md`. Structural debt, not a feature. An audit named
the three biggest `src/ui` files and claimed MenuBar's whole-`document`/`history` subscriptions made
every mutation expensive. Two of those claims survived measurement; one did not, and this entry says
so rather than shipping churn to satisfy it.

**Measured first, in a real browser, before anything was changed.** MenuBar was instrumented with a
render counter and a synchronous timer around the menu memo:

| scenario | renders | menu-tree rebuilds | ms per rebuild |
|---|---|---|---|
| 5 × duplicate layer | 22 | 14 | 0.31 |
| 8 × select all | 26 | 20 | 0.28 |
| 5-notch wheel zoom | 16 | 0 | — |

A rebuild costs **a third of a millisecond**. An earlier reading of 62 ms was an artefact of timing
with `queueMicrotask`, which measures to the end of the whole task; it was re-run synchronously
before any conclusion was drawn. **The size and churn claims did hold**: CanvasView 8,687 lines /
137 commits in 2026, MenuBar 4,962 / 117, AgentRunWorkspace 8,911 / 90 — and 77 commits touched two
or more of them. Zero `React.memo` in all of `src/ui` was exactly true.

**The real hot path is slider drags, not commands.** `withTransientRevision`
(`editorStore.ts:1224`) returns `{ ...document, revision }` — a new Document object — on **every
pointermove tick** of an effect or opacity drag, so every whole-`document` subscriber re-renders per
frame: MenuBar, `PanelDock`, and through it eight unmemoized panel bodies.

**Three decisions worth keeping.**

1. **A pin was built before a single line was moved.** `commandCatalogPin` covers command *ids* and
   side-effect class — the automation fingerprint — and is blind to everything an operator sees.
   `MenuBar.menuTreePin.test.tsx` renders the real component across four surfaces and pins **1,230
   rows**: labels, separators, nesting, shortcuts, checked state, and every `disabled` flag and
   reason. All four surfaces were verified to genuinely differ, and the pin was proven to fail
   closed by deleting one `-` separator. The MenuBar extraction then landed with that pin
   **unchanged and not regenerated**, which is the actual proof it was behaviour-neutral.
2. **Only the seams where a mistake cannot be silent.** CanvasView lost 915 lines to three
   module-scope, zero-closure modules (`overlay/overlayPainters.tsx`, `exportRegions.ts`,
   `snapshotEncode.ts`). Every moved line is byte-identical to HEAD — machine-verified by
   reconstructing each module from `git show HEAD` at the original ranges — and CanvasView's diff is
   36 insertions, all of them imports, against 951 deletions. Nothing inside the component body
   moved, so no effect order, ref identity, or transient `getState()` read could change. MenuBar
   lost 253 lines the same way (`paletteDisabledReason`, a pure title→reason dispatcher that lived
   inside the memo for no reason).
3. **The negatives are recorded, because they are the expensive part to rediscover.** `LayerRow`'s
   call site passes **sixteen inline arrow functions**, so `memo(LayerRow)` would compare a fresh
   identity every time and never bail out — it is pure cost until every callback is stabilised.
   `EffectRow` has the same shape with eleven. And `visiblePanelIds` *looks* like a fresh array in
   the memo's dep list but `visiblePanelDockPanelIds` returns one of two module-level constants — it
   was checked before being "fixed".

**Honest scorecard on the memo dependency work.** The 1,551-line memo listed `document` and
`history` among ~203 dependencies while using exactly three facts from them (`guides.length`, the two
stack lengths). Those are now scalars and the objects are gone from the array. **Rebuild counts are
identical before and after** — eight `*Meta` values in the array come from lib helpers returning
fresh object literals keyed on `document`, so they carry the dependency transitively. It is right
that a computation of that size no longer claims to depend on a whole document to read one array
length, but it is hygiene, not a measured win. The one measured win is smaller and separate: the
size-draft effect now keys on `[documentId, documentWidth, documentHeight]` instead of `[document]`,
so it stops firing eight `setState`s per frame during a slider drag — and stops resetting a
half-typed Canvas Size draft under the operator mid-drag.

**Render waste actually removed.** `ColorPanel` and `ChannelsPanel` are the first two `React.memo`
uses in the repo, chosen because they are rendered with zero props and subscribe to nothing on the
hot path, so the eliminated work is provably total. `PanelDock` narrowed from six whole-object
subscriptions to eleven primitive selectors, each verified to return a string/number/boolean so
`Object.is` does real work. That lane **added 101 net lines and reported it as a negative number**
rather than manufacturing a line-count win; its `PanelDock.badgeParity.test.tsx` recomputes every
badge from the original in-render derivations and was falsified before being trusted.

**Not done, deliberately.** CanvasView's *component body* stays intact: commit `8e03623` already took
this file 10,991 → ~6,100 by extracting hooks, and that extraction **shipped a production
regression** (PLAN.md:5479-5484) where a lifetime-scoped Proxy froze `DocumentTabStrip` because React
context propagates by identity; IMP17 then declined further splitting (PLAN.md:6140). What remains
inside is bound to the WebGL2 lifecycle, two rAF loops whose registration order is load-bearing, and
the `dirtyRef`/`compositorRef`/`latestRef` triad. **AgentRunWorkspace stays intact for the opposite
reason** — its view-model extraction already happened: 291 imported symbols from 111 modules, ~10,040
lines already under `runWorkspace/`, and what is left is an authority spine with 93 refs across 949
read/write sites, refs read during render on purpose, and observable effect ordering. It is big
because the surface is big. **The slider-drag path is diagnosed, not fixed** — the two candidate
fixes are stabilising eight `*Meta` memos across transient revisions, or giving whole-document
subscribers an equality function that ignores transient ticks, and the second risks freezing the very
previews the transient revision exists to drive. That wants its own milestone with frame timings.

**Net:** CanvasView 8,687 → 7,772, MenuBar 4,962 → 4,727. 1,168 lines out of the two god-components,
into four modules that are unit-testable for the first time.

**Verified in a browser end to end:** editor boots and composites; rulers and marching ants — both
moved painters — draw correctly; dock badges stay reactive (layer count 7 → 8 on duplicate, history
badge updating); the memoized ColorPanel still swaps foreground/background on `X`; and the extracted
dispatcher renders "Rasterize Text Layer unavailable · Select an editable text layer first" in the
palette. Console clean apart from stale HMR transients, confirmed stale by re-fetching the module.

`typecheck`, `build`, `test` (10,606), `docs:check` green; both MenuBar pins unchanged; bundle gate
green with no constant raised (boot 520.63 kB against the 521 kB fence).

## IMP55 — The audit remainder: budget truth, GPU truth, lossless project pixels, and two structure claims (2026-08-19) ✅

Spec: `.codex/imp55-audit-remainder.md`. Five findings survived the audit that produced IMP53 and
IMP54: two correctness bugs, one verification hole, and two structural claims about size. They share
nothing but provenance, so each is its own stage with its own proof. **Every claim was re-verified in
this repo before any code was written**, and where a claim needed a correction the correction is
recorded rather than quietly applied.

### A — Selection masks were invisible to the 512 MB undo budget ✅

Verified, and **wider than claimed**. `Selection.data` is a `Float32Array` — 4 bytes per pixel, 96 MB
on a 6000 × 4000 document — and `applySelection` / `setSelectionDirect` hand `executeCommand` a
before/after document pair with no `memoryBytes`, so `estimateStackMemory` counted them as zero. The
second place, not in the finding: `estimateDocumentMemoryBytes` *did* count the live selection, at
`MASK_BYTES_PER_PIXEL = 1` — right for a layer mask (whose only full-resolution copy is its R8
texture), **4× under** for the selection, whose authoritative copy is the CPU array. The repo already
had the right answer twenty lines away: `documentTabs.ts`'s `estimateDocumentRetainedBytes` reads
`selection.data.byteLength`, so the app was showing two different figures for the same document. The
agreement is now pinned instead of left to two independent constants.

The accounting rule is the substance. Commands *chain* — `after_i` is the same object as
`before_{i+1}` — so billing `before`, or billing both, charges the same mask twice on every ordinary
paint command. The rule that is right in both directions is **bill the mask a command introduces**:
`after.selection` when it differs from `before.selection`. A selection op pays once; a paint op pays
nothing; after an undo the command still owns `after` in the redo stack, where history is its only
owner, so the number stays correct with the stacks reversed. One mask is deliberately unbilled and
the reason is written down.

It is billed at the **two central push points**, not the fourteen call sites, so a new selection op
cannot forget to opt in. `selectionMemoryBilling.contract.test.ts` fails closed on a third push
point, on a push point that stops billing, and on billing *after* the push (which would let an
over-budget push through untrimmed) — all three proven by injecting the defect.

### B — `.gimpshop` and `.ora` save was lossy for semi-transparent pixels ✅

Verified in Chromium **on the encoded bytes**, by decoding the produced PNG's IDAT directly so the
readback could not be blamed: **25 of 33 straight-alpha samples came back wrong**, and
`(200, 100, 37, 1)` came back as `(255, 0, 0, 1)`. The cause is that `encodePixelsToBlob(…, 'png')`
goes `putImageData` → `convertToBlob`, and a 2D canvas backing store is premultiplied 8-bit. The
error is bounded by ≈ `255 / (2α)`: one code value at α 128, four at 32, sixteen at 8, total colour
destruction below that — exactly where soft brush edges, feathered masks and anti-aliased text live.
The finding's correction holds: decode is clean (`createImageBitmap` with `premultiplyAlpha: 'none'`
straight to WebGL), so the loss was one-time on save, not compounding.

`src/lib/export/pngWriter.ts` is now an exact 8-bit RGBA PNG writer — IHDR/IDAT/IEND, adaptive
per-scanline filtering, fflate's `zlibSync`, no canvas anywhere on the path. Both project writers use
it. **The seam the finding called untested is now tested against the production encoder with no test
seam at all**: every existing project test passes an `encodePixels`/`encodePng` seam, which is
precisely how it went unnoticed that the production encoder was a canvas.
`projectPixelFidelity.test.ts` decodes the archive entry with pngjs and compares bytes, and first
asserts that the pixels it is testing *are* ones a premultiplied encoder would have damaged —
otherwise the comparison proves nothing. Re-running it against a deliberately premultiplying encoder
turns it red.

**Beyond the finding, flagged as such:** the same encoder serves PNG *export*, so unscaled
transparent exports had the identical defect. That path now uses the same writer (scaled exports
still go through the canvas, where the premultiplied step is intrinsic to the resample). Verified in
a real browser: 0 of 36 pixels changed, and the file came out **smaller** — 106 bytes against the
canvas encoder's 207 on the same input.

### C — GPU-truth verification gap ✅

Verified. The blend and Blend If parity canaries are carefully built — the epsilon is modelled term
by term and asserted from both sides — but their pixel assertions sat behind
`describe.skipIf(parityGl === null)` in a suite that runs under `environment: 'node'`, which has no
WebGL. **They had never executed.** The files even exported their tables "so a browser-side runner
can drive them"; that runner was never written.

The harness now lives in shipped modules (`blendParityHarness.ts`, `blendIfParityHarness.ts`) that
nothing in the app imports — confirmed by the build: neither appears in any chunk. The Node tests
keep the source pins and the epsilon model; `tests/e2e/blend.parity.browser.spec.ts` runs the pixels
in real Chromium and **fails rather than skips** if no float-renderable context exists.

Coverage went from 4 modes to **18**, admitted by a stated test — closed form, no `safe_div`, no
discontinuity a sample could land on — with the exclusions pinned so a later sweep cannot quietly
inherit an epsilon built for other modes. The four piecewise additions (Overlay, Hard light, Linear
light, Pin light) have their branch-point continuity *checked*, not assumed.

**Running the never-run assertions immediately found a bug in the epsilon model.** It set
`OUTPUT_QUANTIZATION = 2 ** -12`, half a binary16 step, assuming the RGBA16F write rounds to nearest.
It does not: Chromium returned `0.735840` where the reference had `0.736310`, and `0.735840` is the
*lower* neighbour — `0.736328` is nearer by a factor of 26. The write truncates toward zero, so the
term is a **full** step and the model had been 2× optimistic for as long as it went unrun. Corrected
to `2 ** -11`, with `EPSILON_HEADROOM` lowered 3 → 1.5 because the dominant term is now measured
rather than estimated. A magnitude-aware `parityTolerance` was added for the unclamped modes whose
composited value leaves [0, 1], where binary16's step doubles per binade — identical to the flat
epsilon for every displayable value, and the browser spec additionally requires every in-range case
to clear the unscaled epsilon on its own. Measured across 90 cases: worst delta 7.55e-4 (linear
light, a result of 1.2595), worst in-range 4.72e-4, median 4.8e-5, against a 1e-3 epsilon. A 0.001
drift injected into the pin-light shader turns the spec red.

### D — `recipes.ts` was a 3,123-line god module ✅

Verified: types, the built-in recipe table, stats and labels, markdown rendering, validation, four
JSON parsers, `localStorage` persistence, eleven JSON wire schemas, the agent command schema and its
examples, the designer-loop task packs, the agent playbook, the capability table and the LLM tool
manifest — read by **42 non-test value importers**, every one of which pulled the whole body.

A pin came first, because "nothing changed" had to be checkable rather than asserted:
`recipes.surfacePin.test.ts` captures every wire schema, the capability table, the tool manifest, the
rendered playbook and per-recipe markdown, and the *exact* validation and parse error strings —
831 kB of pinned contract. It was proven to ignore a no-op edit and to catch a one-character change
to the mint tag. The module then split into **13 modules named for what they hold**, and the pin went
through **byte-identical**. All 65 importing files were repointed at the specific module they need;
**zero files import the barrel** now.

Two consequences, both handled rather than absorbed: the bundle gate's `recipes.` entry-fence would
have been left guarding an orphan while the catalog walked into the entry chunk under any of the new
names, so all 13 are now fenced by name; and the split cost **+2.06 kB gzip** of install-time bytes
for zero new code. That cost was chased down before it was priced in — it is *not* per-chunk overhead
(naming the catalog back into one chunk took the build 66 → 62 chunks and moved 0.03 kB) and *not*
the ten small internal symbols the split had to promote to cross-module exports. It is the module
boundaries themselves. Precache repriced 1116 → 1118 kB with that measurement written down.

### E — "The automation subsystem has become a second application" ✅

Every number in the finding is exactly right: `src/ui/automation` is 228 files / 84,900 lines —
**51.8% of `src/ui`** and **2.7× `src/ui/canvas`** — beside 556 files / 168,223 lines under
`src/lib/automation`.

**But proportion is a measurement, not a defect, and this milestone did not manufacture one.** The
subsystem costs no install-time bytes it has not already paid for: Agent Run ships as an on-demand
segment under its own fence, and the entry chunk is forbidden by name from reaching
`automation/provider/`, `procedure/`, `project/`, and the whole recipe catalog.

Where the proportion *does* cause a real defect is the test gate, and the size of that defect was
measured rather than assumed:

| glob | files | statements | branches | functions |
|---|---:|---:|---:|---:|
| `src/ui/**` | 261 | 46.15% | 78.48% | 55.55% |
| `src/ui/automation/**` | 115 | **60.81%** | 78.32% | **70.92%** |
| everything else in `src/ui` | 146 | **34.24%** | 78.74% | **42.60%** |

`vitest.config.ts` gated `src/ui/**` as one aggregate at 15% statements / 40% functions. Automation
is nearly **twice as well covered** as the editor's own UI and outweighs it, so the aggregate is
carried by it: canvas, panels, layout, dialogs and hub could fall from 34% to the 15% floor and the
gate would stay green. The threshold now splits `src/ui/automation/**` (60/78/70/60) from
`src/ui/!(automation)/**` (34/78/42/34), each at its own measured floor rounded down. Neither is
lower than the aggregate it splits, and the aggregate is kept as a backstop. The negation glob was
verified to be honoured by vitest — by setting it to an impossible value and watching the run name
it — rather than assumed to work. `docs/ARCHITECTURE.md` records the measurements and names
automation as its own application boundary, so the next audit compares against a number instead of
re-deriving one.

### Also fixed in passing

The bundle gate carried a recorded follow-up claiming `KEYBOARD_SHORTCUT_SECTIONS` (~1 kB of
help-dialog copy in boot) could be moved out because "its only non-test consumer is MenuBar, which is
lazy". **It is not lazy** — `dist/assets/index-*.js.map` lists `MenuBar.tsx` among the entry chunk's
own sources. The split was implemented, measured at **0.12 kB worse**, and reverted; the note is now
a withdrawal with the measurement, so nobody spends a day on it again.

**Verification.** `typecheck` clean; `build` clean; full suite **826 files / 10,640 tests passed,
1 skipped**, run under coverage so the two new thresholds were evaluated on real numbers (exit 0, no
threshold errors); `docs:check`, `automation:check`, `ui:contract:check` and `agent:parity:check`
clean; Playwright `chromium-desktop` **106 passed**, including both new GPU parity specs. Bundle gate
green: entry 298.88 kB, boot 521.22/522, install-precached 1117.10/1118, on-demand 272.17/300, shape
guard clean. The editor-command catalog pin, the MenuBar menu-tree pin and the new recipes surface
pin are all unchanged.

**Verified in the app, not only in Node.** On a 900 × 700 blank document the memory readout goes
5,040,000 B → 10,080,000 B on Select All (document 5,040,000 + live mask 2,520,000 + billed history
mask 2,520,000, exactly) and +2,520,000 for the next selection command — one mask per selection
state, matching the rule. Before this it would have read 5,670,000 B. `A` selects Direct Selection
from real keyboard input (IMP53's fix, re-verified after it had to be rebuilt mid-milestone). A full
`.gimpshop` save → reopen round trip through the real `createGimpshopArchive` — which now reaches the
writer through a dynamic import, a failure mode Node cannot see — returned **0 of 36 pixels changed**
across the alpha sweep.

Every guard added here was proven to fail closed by injecting the defect it exists to catch: the
selection billing (three separate defects), the project fidelity test, the recipes surface pin, and
the GPU parity spec.

## IMP56 — Convention becomes enforcement (2026-08-20) ✅

Spec: `.codex/imp56-convention-becomes-enforcement.md`. Structural debt, not a feature. Three
stages, run serially: **A — the lint tier** ✅ · **B — one guard vocabulary, and a layer lookup** ✅ ·
**C — the dead surface the marker count hides** ✅ · **D — the anti-drift rule** ✅ (added after review
asked the obvious question: what stops copy 26?) · **E — the V2/V3 array-hardening claim, settled** ✅.

An audit of code quality found this repo's idiom is excellent and **entirely unenforced**: 14 `any`
across 1,669 files, zero `@ts-ignore`, zero empty catches out of 1,286, ten `console.*` calls in all
of `src` — held by convention, with no ESLint, no Prettier, and `strict: true` without
`noUncheckedIndexedAccess` or `noUnusedLocals`. The 94 gate scripts guard **contracts**; nothing
guarded **idiom**, and it had already begun to drift.

### Stage A — the lint tier ✅

ESLint 9 flat config + `typescript-eslint` + `eslint-plugin-react-hooks`, **devDependencies only**,
so the stage has zero bundle impact by construction. `npm run lint` / `lint:fix` added (additive
siblings, per the AGENTS.md rule), wired into `.github/workflows/ci.yml` ahead of `Type-check`.

**Measured before it was configured.** A candidate-rule pass over the whole repo produced the
counts the final rule set was chosen from: **38,127 quote violations (100% autofixable)**, 385
`no-unused-vars`, 132 `no-console`, and a thin tail. Two of those counts were misleading and were
run down rather than acted on: `no-console` is almost entirely `scripts/**` and the generated
`automation-agent-kit/**` — CLI tools that print for a living — so the rule is scoped to `src/**`
non-test code, where it finds exactly **3**. And the "2 parse errors" were **stale
`eslint-disable` directives**: this codebase was already written *as if* it were linted, including
five `// eslint-disable-next-line react-hooks/exhaustive-deps` comments for a plugin that had never
been installed. That is why the plugin is now installed rather than those lines deleted.

**The autofix, and the proof it was safe.** 38,040 quote fixes across 298 files, plus 11
`prefer-const`. Safety was *proven*, not asserted: a normalized diff (both revisions with all quote
characters stripped) showed the only non-quote changes were the `prefer-const` rewrites; `avoidEscape`
means no string value changed, confirmed by evaluating the two escape-affected literals — 
`"…[type=\"hidden\"]…"` and `'…[type="hidden"]…'` are the same string; and all three byte-exact
surface pins (`recipes.surfacePin`, `MenuBar.menuTreePin`, `MenuBar.commandCatalogPin`) went through
unchanged.

**A full Prettier reflow was considered and rejected**, with the reason recorded in `AGENTS.md` and
in `eslint.config.js`: reformatting ~311k production lines would destroy `git blame` repo-wide,
produce an unreviewable diff, and put those pins at risk for zero behavioural gain. The drift that
actually happened is quote style, and one autofixable rule closes it.

**The config's own first draft was wrong, and the correction is the load-bearing lesson.** ESLint 9
enables `reportUnusedDisableDirectives` **by default** in flat config, and `--fix` then *deletes* the
directive. On first contact that removed **six hand-written justifications**, including a two-line
note explaining why a hook dependency was safe to omit — whose second line was left behind as an
orphaned fragment — and the whole-file `/* eslint-disable */` on `text.legacy.fixture.ts`, a fixture
whose entire value is being character-for-character unchanged. The option is now set to `'off'`
**explicitly**, because omitting it re-enables the default, and the six files were restored and
re-fixed. A directive for a rule the config does not enable is a record of intent, not litter.

**The 323 remaining errors were fixed across 8 parallel lanes** partitioned by *file ownership*
rather than by rule (120 error-carrying files; only 11 carried more than one rule class), so no two
lanes could collide. Every added `eslint-disable` carries a written reason — verified by grepping the
diff — and several are better judgements than a mechanical fix would have made: six `no-sparse-arrays`
sites were silenced because **the array hole IS the test subject** (writing `undefined` makes the
array dense and tests a different rejection path), and unused-symbol sites were disabled-with-reason
rather than deleted, deferring removal to Stage C's per-symbol protocol instead of overstepping the
milestone boundary.

**Four findings the tier produced on day one.**

1. **21 `rules-of-hooks` violations were naming collisions, not hook bugs.** `useText` is a *parser
   helper* called in loops; `useAsGoal`, `useComparisonSummary`, `useTreatmentHandoff`,
   `useReviewSummary` are *"apply this" button callbacks*. In a React codebase `useX` means "hook" to
   every reader and every tool, so all five were renamed (`takeText` — not `consumeText`, which would
   have shadowed an existing local — and `applyAsGoal`, `applyComparisonSummary`,
   `applyTreatmentHandoff`, `applyReviewSummary`). Zero stale references survive. The exported
   `onUseAsGoal` prop was deliberately left alone: ESLint does not flag it and renaming it is an API
   change.
2. **One real latent defect, confirmed by an adversarial reviewer that tried to refute it.**
   `withRevertedDocumentState` (`useDocumentIO.ts`) threw `new Error('Automation lost its source
   document tab.')` from inside a `finally`, which by plain JS semantics **discards any exception
   already propagating out of the `try`** — including the store's `CleanupAggregateError`, i.e. the
   diagnosis naming the failing work and whether a variant branch was left quarantined. The `finally`
   now records the verdict and the throw happens after it, so an in-flight rejection survives. The
   *second* `no-unsafe-finally` site (`saveProject`) was the opposite verdict and is left as-is behind
   a documented disable: its enclosing `catch` converts every save failure to `return false` before
   the `finally` runs, so that `return` can only downgrade a result, never report a failed save as
   saved. Same rule, two sites, opposite correct answers — which is why the brief forbade guessing.
3. **7 of 8 claimed "real bugs" were refuted** by independent skeptics prompted to disprove them —
   the strongest argument for the adversarial pass. Two claimed a component was "rendered nowhere"
   and were simply wrong: `AgentTrustDial` is rendered at `AgentRunSettingsDisclosure.tsx:305` and
   `AgentCandidateContactSheet` via `AgentCandidateComparisonPanel`. Others (`billingReturnUrl`
   ignoring its `intent`, `exactQuotedContentInGoal` "never running", `detachedKeyCopy` as a missing
   guard) were shown unreachable or superseded. None was reported as a defect.
4. **`editorStore.ts`'s 53 unused bindings were all unused *imports*, and they have one cause**:
   the `workspaceSlice` / `presetSlices` extraction **copied** imports and helpers into the new
   slices without removing the originals, leaving the store carrying a dead shadow copy of its own
   workspace/preset layer. This is why the entry chunk got *smaller*.

**Five tests broke, all one mechanism, and the repair made them stronger.** Source-reading guards
(`readFileSync` + `toContain`) assert on source *text*, so quote-normalisation broke them even though
every value was preserved. Each was made **quote-agnostic** rather than re-pinned to the new
spelling, because their false-negative direction is the dangerous one: `copy.checkpoint.policy` would
have reported live UI copy as dead (inviting someone to delete a rendered sentence), and
`AgentRunHistoryPanel.replay` would have reported a still-lazy import as eager. Every repaired
matcher was then **proven not to be vacuously true** by testing it against the wrong spelling as well
as the right one, and the dead-copy guard was proven to still return `false` for a key the workspace
does not read. Notably `agent-run-live-browser-eval.test.ts` already used `["']` in three assertions
directly above the three that were pinned to double quotes.

**Also fixed: CI was red on `main` before this milestone opened.** `npm audit --audit-level=high` is
a CI step, and the committed lockfile carried `nanoid@3.3.16` (GHSA-2v37-7h3g-55p8). Closed by an
in-range transitive bump to **3.3.18** — lockfile only, no `postcss` change, no `package.json`
change. That nobody noticed a red CI step is the same thesis this milestone is about.

**Verification.** `npm run lint` **0 errors** (134 warnings, all `react-hooks/exhaustive-deps`,
deliberately warning-level — see below) · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **827 files / 10,642 passed / 1 skipped, zero failures** ·
`docs:check`, `ui:contract:check`, `agent:parity:check`, `automation:check`,
`automation:artifacts:check` all pass · `npm audit --audit-level=high` clean.
Bundle green and slightly *better*: entry **298.87 → 298.05**
(−0.82 kB, the editorStore import removal), boot 521.22 → **521.20**, install-precached 1117.06 →
**1117.08**, on-demand Agent Run 272.17 → **272.14**, non-Agent on-demand 214.33 → **214.34**; shape
guard clean, WASM and precache gates clean.

**Deferred, explicitly.** `react-hooks/exhaustive-deps` is a **warning**, not an error: 134
pre-existing cases are real debt, but they are not lint fixes — adding a dependency changes when an
effect re-fires. The largest clusters are `CanvasView.tsx` (22, nearly all deliberately-omitted
stable `*Ref` objects) and `useDocumentIO.ts` (33). Promoting the rule to `error` is its own
milestone.

> CORRECTED 2026-08-26: the "134 pre-existing cases" figure above was true when measured and is left
> in place as the record of what was believed then, but it is **superseded** — IMP59 R2 took the
> backlog 133 → 33. The measured state as of 2026-08-26 is **33 warnings / 0 errors**;
> `CanvasView.tsx` and `useDocumentIO.ts` now emit **zero**, and the clusters are
> `AgentRunWorkspace.tsx` (10), `HistoryPanel.tsx` (3), `FullProjectRequestWorkspace.tsx` (3),
> `AgentOutputWorkspace.tsx` (3), then a 1–2 long tail. The reduction was achieved via 53 reasoned
> `eslint-disable-next-line react-hooks/exhaustive-deps` directives, 40 of them in those two files.
> See "IMP59 R2–R7" below. Do not cite the 134 as current.

Also deferred to Stage C, each currently disabled-with-reason rather than deleted:
`restoreRuntimeFrames` (78 lines, superseded by `replayCheckpoint`), `thumbnailFragmentShader` in
`Compositor.ts` (a dead duplicate of the shader `CompositorReadback.ts` actually compiles — confirmed
dead, and confirmed *not* a defect), and the staged evidence-ladder scaffolding in
`scripts/agent-run-evidence-ladder.ts`.

### Stage B — one guard vocabulary, and a layer lookup ✅

Two shared surfaces, **156 call sites repointed**, across 7 lanes partitioned by disjoint file
ownership. Every behaviour-changing edit was audited by an independent reviewer prompted to refute
it; **both audits came back clean**.

**B1 — the guards had already drifted into a hardening gap.** The audit reported `isRecord` copied
13× beside the exported one. Reading all 23 relevant definitions (13 `isRecord` + 10 `isPlainRecord`)
showed they had drifted into **six distinct semantics under two names**, and the drift had already
produced a real defect: `provider/structuredOutcome.ts` declared a function **named `isPlainRecord`
whose body performed no prototype check at all**. A reader trusting that name got a guard admitting
`Object.create({ polluted: 1 })`.

Two tiers now live in `src/lib/automation/guards.ts` — automation-side, because `src/lib/guards.ts`
is entry-chunk-resident and boot had 0.78 kB free:
`isPlainRecord` (prototype is `Object.prototype` **or null**) and `isExactDataRecord` (+ no own
symbols + every own property an enumerable **data** property). 20 table-driven tests pin every tier
against an adversarial corpus (inherited prototype, class instance, accessor, non-enumerable, symbol
key, `Proxy`, and a `JSON.parse`d own-`__proto__` payload), assert the tiers stay strictly nested,
and prove the accessor case is rejected **without invoking the getter**.

**Neither tier rejects a null prototype, and that was measured rather than chosen.**
`Object.create(null)` appears **214 times** in `src` as the house idiom for an opaque DTO, and
`src/test/agentWireFixture.ts` deliberately feeds null-prototype objects to wire parsers. A tier
rejecting them would reject values the app builds on purpose.

23 copies became **6 deliberate outliers plus one rename**, each now carrying a comment saying
exactly why it differs:
- Five files in `automation/project/` require `Object.prototype` **exactly**, so they are *stricter*
  than the shared tier. Repointing them would **weaken** them, which the milestone forbids. Kept.
- `runWorkspace/hostedProviderTransport.ts`'s copy omitted the array check, so **arrays passed it**.
  The defect was the misleading name, not the predicate: renamed to **`isObjectLike`**, predicate
  untouched.

**A second realised instance of the drift, found by a lane rather than by the spec.**
`agent/agentRunPlan.ts` and `agent/agentRunProtocol.ts` are two halves of one ADR 0013 contract over
the same bytes, and they were enforcing **different tiers** — `agentRunPlan` had no descriptor check.
A test asserting the two agree was passing only because its corpus contained no accessor or
non-enumerable shape. Repointing `agentRunPlan` at `isExactDataRecord` restores the invariant that
test claims to hold; the audit confirmed the weakening set is empty. `Object.freeze`d literals still
pass (a frozen property remains an enumerable data property), and an explicit assertion now pins
that, because the codebase's pervasive `freeze({...})` idiom depends on it.

**A 24th copy exists and is deliberately kept.** `agent/agentProtocolJson.ts`'s `ownRecord` admits
exactly the same values as `isExactDataRecord` but is built from primordials captured at module load
and walks keys with an index loop, because that module refuses to depend on mutable
`Array.prototype` methods while canonicalizing an untrusted procedure. The shared tier reaches
through live `Object.values`/`every`, so repointing it would be a **weakening**. It now carries a
comment saying so by name, so a later sweep cannot mistake it for a missed dedup.

**B2 — `findLayerById` / `activeLayerOf`.** `document.layers.find((c) => c.id === someId)` was
written out **186 times** (140 in production code) — the audit's "19+" was a substantial undercount,
and 53 of them were specifically *"find the active layer"*. Both helpers went into the existing
`src/model/Layer.ts` rather than a new module: IMP55 measured module boundaries alone at **+2.06 kB
gzip**, and `Layer.ts` already carries 44 runtime exports, imports **only types**, and is already
value-imported by 122 files.

**The helper was not a hypothesis — the codebase had already invented it.** `PanelDock.tsx` carried a
module-scope `activeLayerOf(document)` whose body was character-for-character the shared one, and
`recipe/mintedSteps.ts` and `state/slices/presetSlices.ts` each had their own `activeLayer` copy.
All three were deleted and repointed.

**The signature was widened after the first version proved wrong at the call site.**
`findLayerById` originally required a definite array, and twelve sites had to write
`doc ? findLayerById(doc.layers, id) ?? null : null` or `doc?.layers ?? []` around it. Accepting an
optional array collapsed **33** such workarounds. The lesson is recorded in the helper's own doc
comment.

**Two repoints that the obvious reading would have got wrong**, both caught by lanes rather than by
tests: `LayersPanel.tsx:874` and `PropertiesPanel.tsx:320` read the **store-level** `activeLayerId`
mirror (`editorStore.ts:307`), which is populated separately from `document.activeLayerId` —
collapsing them to `activeLayerOf(document)` would have silently swapped the id source. And seven of
MenuBar's ten sites had **no** trailing `?? null`, so they must keep yielding `undefined`;
`activeLayerOf` would have changed their shape to `null`.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **829 files / 10,675 passed / 1 skipped** · all five contract
gates pass · all three surface pins byte-identical.

**Deduplication made the bundle smaller on every class**, which is the argument against the fear
that shared helpers cost bytes — 23 guard bodies and 156 inline arrow predicates collapsed into two
functions and two calls:

| class | IMP55 baseline | after Stage A | after Stage B | budget |
|---|---:|---:|---:|---:|
| entry | 298.87 | 298.05 | **297.81** | 340.00 |
| boot | 521.22 | 521.20 | **520.79** | 522.00 |
| install-precached | 1117.06 | 1117.08 | **1116.54** | 1118.00 |
| on-demand Agent Run | 272.17 | 272.14 | **272.01** | 300.00 |

Boot headroom went from **0.78 kB to 1.21 kB** and precached from 0.94 to 1.46.

### Stage C — the dead surface the marker count hides ✅

**The headline is that the finding was mostly wrong, and saying so is the result.** A reference scan
over every tracked file found **446 exported symbols referenced nowhere outside their defining
file** — 72% of them in automation. Read as "446 pieces of dead code", that number would have
licensed a large, confident, and destructive deletion. Reading the symbols instead changed the
conclusion three times, and each narrowing is recorded because the next audit will hit the same
trap.

**First narrowing — delete vs un-export.** Counting each symbol's uses *inside* its own file splits
the 321 automation candidates into 31 referenced nowhere at all and **290 that are live code with an
over-broad `export`**. Only the first population is dead code; for the second the correct action is
dropping a keyword, which deletes nothing.

**Second narrowing — what kind of thing they are.** **255 of 321 (79%) are CONSTANTS**: per-module
version tags (`DELIVERY_CATALOGUE_V1`, `DESIGN_LAB_SEED_V1`), tunable limits
(`PROJECT_VISUAL_ANALYSIS_MAX_ENCODED_BYTES`, `SPATIAL_MASK_UNREFERENCED_RETENTION_MS`), and
reason/outcome tables. This subsystem's style is to **declare** its versions, limits and enumerations
as a named surface whether or not anything imports them today, and `BRAND_KIT_LEGEND_V1` says so in
its own doc comment — *"the legend that must accompany any model-facing rendering of a kit"*, a
contract that is unrendered because Creative Studio is pre-release, which is not the same as unused.
**29 of the 31 "dead" symbols were Creative Studio version tags.** Deleting or un-exporting these
would hide documented values from the next reader and from any test that wants to assert them.

**Third narrowing — the real target.** 53 unreferenced **functions** outside Creative Studio, run
through the four-check protocol individually across 6 lanes.

**Result: 5 deletions (111 lines), ~30 un-exports, and 15 candidates deliberately kept.** Every
deletion was then handed to an independent reviewer told to assume it was wrong; **all five were
cleared, none refuted**. The deletions:
`restoreRuntimeFrames` (81 lines — supersession by `replayCheckpoint` was *verified* rather than
trusted: `replayCheckpoint` is stricter in every dimension including the empty-receipt-chain case,
so removing the weaker parallel restore is a small hardening as well as a cleanup),
`thumbnailFragmentShader` (24 lines of GLSL — a dead duplicate of the shader `CompositorReadback.ts`
actually compiles, worth removing precisely because an editor of that copy would change nothing
while believing they had), and three evidence-ladder scaffolds.

**Why the kept ones were kept matters more than the count.** Guards, parsers and validators were held
to a higher bar than ordinary functions, because a validator nobody calls *yet* is a different thing
from dead code — `parseAgentProcedureCheckpointV1` is named by ADR 0005's declared module surface,
`parseAiTreatmentNdjsonEnvelope` is the sole fail-closed gate on companion NDJSON, and
`isMcpInboxOutcomeV1` narrows a type that crosses the process boundary into `scripts/mcp-companion.ts`.
Two `ProjectMissionWorkspace` draft validators were kept exported because that module's convention is
to export admission logic for its colocated test — these two are the members that never got the test,
and un-exporting them would have cemented the gap instead of recording it.

**A systematic blind spot in the scan, worth knowing before the next audit.** Two candidates *are*
referenced in a tracked file, and a `\b<name>\b` grep could not see it: `.codex` specs habitually
elide shared prefixes when listing a symbol family —
``aiTreatmentProjectMissionScopeIsFrozen`/`...ScopeForHandoff`/`...HasMaterialChange`` — so only the
first member matches. The passage in question was a dated deviation record concluding those exports
were kept *on purpose*. Every remaining candidate was re-checked with loose prefix/suffix patterns
and the ellipsis form.

**Two Stage A hand-offs were already resolved.** `detachedKeyCopy` and `exactQuotedContentInGoal`
were deleted outright by Stage A rather than deferred, so this stage re-ran check 4 against those
upstream removals instead of re-deleting: `appendArrayItem` is still live at 12 call sites, and the
quoted-content gate still runs through the strictly stronger path at `agentExecutionPolicy.ts:606-633`,
which additionally rejects content containing quote characters and a second quoted phrase.

**`immer` removed** from `dependencies` — a declared runtime dependency with zero imports. Verified
three ways: the only five `immer` matches in `src` are the word *immersive*; nothing imports
`zustand/middleware/immer`; and zustand declares `immer` as an **optional** peer, so no installed
tree changes. `package-lock.json` lost its entry entirely.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **829 files / 10,675 passed / 1 skipped** · all five contract
gates pass. Bundle: entry **297.81**/340 · boot **520.80**/522 · install-precached **1116.53**/1118 ·
on-demand Agent Run **272.01**/300 · non-Agent on-demand **214.30**/220; shape guard clean.

### One finding deferred out of IMP56, with a task chip

`ReviewedProcedureWorkspace.tsx:1771` documents a UI-wide rule — *"V2 admission deliberately
detaches Array.prototype. Never call instance methods or rely on iteration for the immutable
procedure IR in this UI"* — and its sibling helper's comment names **"V2/V3"** explicitly. But
`ReviewedProcedureWorkspaceV3.tsx` imports neither helper and defines no equivalent, while calling
`.join(', ')` at line 2148.

Checked before filing rather than reported as alarming: that array is **not** raw untrusted IR — it
is built locally at `ReviewedProcedureWorkspaceV3.tsx:332` with `Object.freeze` over a closed enum
(`AgentProcedureCheckedLocalInvariantKindV3`). So the exposure is far narrower than "V3 renders
untrusted IR unhardened", and this is likely a stale comment rather than a live vulnerability.
Settling it needs the actual threat model — whether `Array.prototype` method replacement is reachable
at all given that the parsers already reject `__proto__`/`constructor`/`prototype` keys — which
decides both whether V2's hardening is load-bearing and whether V3 needs it. That is its own piece of
work, not a drive-by edit inside a lint-and-dedup milestone.

### What IMP56 changed about the audit that prompted it

Three of the audit's four quality claims survived contact with the code, and one did not:

- *"Two god-components plus a god-store"* — **stands**, untouched here. `CanvasView` is still a
  ~6,900-line function body; IMP54 already measured why extraction is a program, not a cleanup.
- *"Systematic copy-paste of small primitives"* — **stands, and understated it.** The copies were not
  redundant; they had drifted into six semantics and had already produced a hardening gap.
- *"186 hand-written layer lookups"* — the audit said "19+". **Understated by an order of magnitude**,
  and the codebase had independently re-invented the helper three times.
- *"483 dead exports"* — **the measurement was right and the interpretation was wrong.** Four fifths
  are a declared-surface convention. The actionable remainder was 5 symbols.

### Stage D — the anti-drift rule ✅

**Stage B consolidated the guard vocabulary; nothing stopped it drifting again.** A milestone titled
"convention becomes enforcement" that fixes 25 copies and adds no rule has done half a job — the 26th
copy would have landed silently, exactly as the first 25 did. `eslint.config.js` now carries a
`no-restricted-syntax` pair banning local declarations of `isRecord`, `isPlainRecord`,
`isExactDataRecord`, `isPlainObject`, `isPlainRecordContainer` and `ownRecord` across `src/**` and
`scripts/**`, exempting only the two modules that *are* the vocabulary. Both the
`function foo()` and `const foo = () =>` forms are banned, because the arrow form is the obvious way
around a rule that only matched declarations.

`isObjectLike` is deliberately **absent** from the ban list: IMP56 chose that name for the one guard
that lets arrays through, precisely so it reads as "not a record guard". Banning it would punish the
fix.

**Turning the rule on immediately found five more copies that Stage B's scan had missed** — the scan
searched `src` for two names, and these were in a third name or outside `src`:

| site | what it was | action |
|---|---|---|
| `agent/agentRunContinuation.ts` | a **25th** copy named `ownRecord`, using *live* `Object.*` — exactly `isExactDataRecord` written longhand | repointed to a narrowing wrapper, renamed `asExactDataRecord` |
| `scripts/openai-automation-smoke.ts` | plain `isRecord` | repointed to `../src/lib/guards` |
| `scripts/local-ai-companion-plugin.ts` | plain `isRecord` | repointed |
| `scripts/local-planning-harness-contract.ts` | plain `isRecord` | repointed |
| `scripts/mcp-companion.ts` | **a third instance of the mis-naming defect** — named `isPlainRecord`, body did no prototype check | repointed to the shared `isRecord`, call sites renamed |

**A documented constraint turned out to be overstated, and the correction is worth keeping.**
`mcp-companion.ts` claimed it "may take only `import type` from application code" because Vite's
config loads it before the `@` alias resolver exists. The binding constraint is the **alias**, not
the import kind: a relative runtime import is fine provided the imported module and its whole
transitive graph avoid `@/`. `src/lib/guards.ts` qualifies — it is a leaf with **zero imports** — and
`local-ai-companion-plugin.ts` was already doing exactly this. Proven empirically by building with
the new import in the config load path. `@/lib/automation/guards` does **not** qualify, because it
reaches its base tier through the alias; that is now recorded in the file's own header.

Seven sites keep local guards and carry an `eslint-disable` naming the precise difference: the six in
`automation/project/` that require `Object.prototype` **exactly** (so they reject a null-prototype
bag the shared tier accepts — folding them in would be a *weakening*), and `agentProtocolJson.ts`'s
`ownRecord`, built from primordials captured at module load.

**The rule is proven to fail closed.** `src/lib/automation/guards.lint.test.ts` runs ESLint's own API
over synthetic sources: 17 assertions covering every banned name in both declaration forms, the
`scripts/` scope, both exempt modules, a legitimate import, a call site, and two names that must NOT
trip it. Disabling the rule turns **16 of the 17 red** — the survivor is the negative test, correctly.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **830 files / 10,692 passed / 1 skipped** · all five contract
gates pass. Bundle improved again as five more copies collapsed: entry **297.81**/340 · boot
**520.79**/522 · install-precached **1116.47**/1118 · on-demand Agent Run **271.98**/300.

**True copy count, for the record:** ~29 across `src` and `scripts`, not the 23 Stage B measured.
The gap was methodological — Stage B searched `src` for two names. Any future vocabulary audit should
search every plausible name (`ownRecord`, `isPlainObject`, …) across `scripts/` as well as `src/`.

### Stage E — the V2/V3 array-hardening claim, settled ✅

Stage C deferred this with a task chip rather than fixing it inside a lint milestone. Settled here,
and the investigation changed the explanation twice.

**The inconsistency.** `ReviewedProcedureWorkspace.tsx` (V2) documented a UI-wide rule — *"V2
admission deliberately detaches Array.prototype. Never call instance methods or rely on iteration for
the immutable procedure IR in this UI"* — with a sibling helper naming **"V2/V3"** explicitly. But
`ReviewedProcedureWorkspaceV3.tsx` imported neither helper while calling `.join(', ')`.

**First correction: the helpers could not simply be shared, because V2 already imports V3**
(`ReviewedProcedureWorkspace.tsx:93` — V2 is the single mounted entry point and hands off to V3 by
version). Exporting them from V2 for V3 to consume would have closed an import cycle. They moved to
`src/ui/automation/reviewedProcedureArrays.ts`, which both import. V3's single `.join` now uses the
helper, so **V3 has zero raw `Array.prototype` calls over the IR** and the inconsistency is gone
rather than merely explained away.

**Second correction, and the interesting one: the documented rationale was backwards.** Running the
first version of the regression test against a deliberately naive implementation turned only *one* of
eight assertions red, which is a finding rather than a weak test. Measured directly:

| how the array is built | intercepted by a numeric setter on `Object.prototype`? |
|---|---|
| `arr[index] = value` | **yes** |
| `arr.push(value)` | **yes** |
| `items.map(project)` | **no** |

`Array.prototype.map` writes through `CreateDataPropertyOrThrow` (`[[DefineOwnProperty]]`), which
bypasses inherited setters entirely. So a plain `.map()` was never exposed to the setter vector, and
**the helper's own hand-rolled `output[output.length] = …` loop is what introduces that exposure** —
the null-prototype window closes a hole the manual loop opened.

That does not make the helpers pointless; it means their real justification is the *other* vector.
A replaced `Array.prototype.map`/`.join` returns whatever an attacker wants, and hand-rolling calls
no `Array.prototype` method at all. **Method replacement is the only vector that distinguishes these
helpers from the built-ins**, and it is what the tests now pin. The module comment says all of this
explicitly, including the counter-intuitive `.map()` fact, so the next reader does not re-derive it
backwards.

**11 tests, each poison paired with a CONTROL proving it would otherwise land** — a control-free
version of this test would pass just as happily in an environment where the attack never worked.
Injecting naive implementations turns exactly the two discriminating assertions red. One incidental
lesson worth keeping: a numeric setter parked on `Object.prototype` in an `afterEach` **took the test
runner itself down**, because it intercepts every array write in the process; the poison window has
to be a few synchronous statements wide, restored in a `finally`.

**Scope, restated honestly.** The rule is *"do not build an array from untrusted procedure IR with
`Array.prototype` attached, and do not render one through an `Array.prototype` instance method"* — a
rule about array construction and rendering, not about a file. V3 performs **zero** array-constructing
operations over the IR, which is why it needs only the `join` helper; V2 has four and uses both. The
old "V2/V3" wording was aspirational, and the pre-existing note calling the helpers *"retained as an
export with no out-of-file consumer"* is now simply false — they have two.

This is **defence in depth and is not justified by a live exploit**: thirteen parser sites in
`src/lib/automation` already reject `__proto__`/`constructor`/`prototype` keys. Second walls on a
consent surface do not need a reachable attack to earn their place — but they should not be described
as more than they are, which is the whole point of this stage.

**Verification.** `npm run lint` 0 errors · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **831 files / 10,703 passed / 1 skipped** · all five contract
gates pass. Bundle: entry **297.81**/340 · boot **520.80**/522 · install-precached **1116.53**/1118 ·
on-demand Agent Run **271.99**/300. The new module boundary cost **+0.06 kB gzip** — three orders of
magnitude below IMP55's 13-way split, because it is one small leaf rather than a fan-out.

## Frontier-agency M1 — BYO-key browser provider transport (2026-08-20) ✅

**Program:** `.codex/north-star-frontier-agency.md` (owner decisions) · plan for all seven milestones in
`.codex/north-star-frontier-agency-plan.md` · this milestone's spec in
`.codex/fa1-browser-provider-transport.md` · the decision in
[ADR 0046](docs/adr/0046-byo-key-browser-provider-transport.md).

**What shipped.** A third build artifact, `agentic` (`npm run agentic:build`), in which the operator
pastes their own OpenAI or Gemini API key and Agent Run calls the provider directly from the page —
no backend, no companion, no vendor account of ours. `npm run build` still produces the standalone
artifact unchanged.

**Why it needed almost no new wire code.** The harness already speaks one internal wire and each
vendor already has a pure request translator, a pure bounded response normalizer, and a
`fetch`-seamed responder; `hostedAgentTurnCore.ts` already proved the turn core environment-neutral
by running the identical bytes under Node and Deno. The browser responder swaps exactly two things:
the `fetch` seam and the credential source. Wire parity is proven by driving the same request
through the Node responder and the browser responder with capturing fetchers and asserting the URL,
method, headers, and body **string** are identical — falsified by injecting a hand-rolled fetch that
differs only in header casing.

**The architectural finding that decided the shape.** A Content-Security-Policy is baked in at build
time, so **no per-user consent gesture can widen one**. "Opt-in egress" therefore cannot be enforced
by CSP at all; CSP either permits an origin for everyone holding that artifact or for no one. The
repo had already solved this shape once — `CspBuildMode` with per-mode `connect-src` — so the answer
was a third mode rather than a widened default.

**The cost, recorded rather than discovered later.** In the `agentic` artifact CSP stops being the
privacy backstop for those two origins: today its value is that an endpoint the build-time scan
missed would still be blocked by the browser, and there that second wall is gone. The app's consent
gate is the only enforcement. Bought deliberately, confined to an artifact a user must choose to run.

**The gate that got stronger in the same change.** As the provider-endpoint rule became mode-scoped
(a failure in `standalone` and `hosted`, permitted in `agentic`), a new **key-shaped-literal rule was
added that fails in EVERY mode, `agentic` included** — because a credential compiled into a bundle is
readable by anyone who can read the bundle. A shipped key stays forbidden absolutely; only a
*user-supplied* key is permitted, and only there. Both halves are pinned by tests.

**Consent: storing is not authorizing.** Three independent conditions, none inferable from the
others — compiled in (`__AGENTIC_PROVIDERS__`), stored (the key), consented (the run's own arming
gesture). The gesture mints a one-use, process-local grant bound to run + document + provider that
buys a bounded number of outbound turns, spent before each request and never refunded; changing the
run, document, or provider **revokes** it rather than merely refusing the call. `auto` can never
resolve to a browser source. Authority is unchanged: these proposals collapse onto the same six
closed companion failure codes, so every downstream budget, review, witness, and receipt surface is
untouched.

**The key never leaves.** IndexedDB in the client-only `gimpshop-library` scope, cleared by
account-level erase and by an explicit Forget. A dedicated suite proves a sentinel absent from all
five serialized surfaces — project file, run report, Agent Run receipt, export, cloud-backup payload
— each with a **positive control** feeding the same sentinel through an operator-controlled field of
the *same* serializer, so an absent-sentinel pass cannot come from a scanner pointed at the wrong
bytes.

**Two cross-lane defects caught in review, worth recording.**
1. The grant was first minted before the run's canonical id existed, so the id was overwritten
   moments later and every grant would have been bound to a dead run — failing closed on turn one.
   Minting moved to the point where run id and document are both final.
2. Building the `agentic` and `standalone` artifacts into one `dist/` while other work ran in the
   same checkout produced a mixed artifact whose two CSP projections disagreed. A clean repro shows
   mode-switching is fine; it was a concurrent-build race, and **the privacy inspector caught it** —
   the gate working, not a defect. The agentic Playwright config builds to its own `dist-agentic`.

**Four defects the real-browser pass caught that unit tests could not.** All four were invisible to
`tsc`, lint, and 10,800 unit tests, and three were only reachable in the *built* artifact.

1. **The whole capability was unreachable.** A render-time readiness predicate still measured a
   BYO-key source against companion/hosted readiness — neither of which exists in that artifact — so
   **Prepare Exact Preview was permanently disabled**, with a dangling `aria-describedby` pointing at
   an element that never rendered. `run()` had the correct rule written out 2,700 lines away; the
   render path had not been taught it.
2. **The consent card named the wrong company.** An `openai-browser` run asked the operator to
   approve sending their preview to *Google Gemini* while the bytes went to `api.openai.com`. A
   consent surface that names the wrong recipient is worse than none, because the person believes
   they decided. Fixed by deriving the recipient from the bound source through one shared label, with
   a regression test that also forbids reintroducing an inline company name in that copy.
3. **"Not sent to Google"** was a reassurance about bytes that never left — so it must not name a
   company at all. Now provider-agnostic in all three places.
4. **An enabled button that silently did nothing.** Un-armed, the primary action passed its own
   gate and `run()` returned early, which reads as broken. The arming gesture is now part of
   `canRun`, so the action is visibly disabled and states why.

Two of my own fixes then over-corrected and had to be walked back: rewriting `Ask Gemini For A
Proposal` into `Ask Google Gemini…` changed copy that was never wrong, and broke 61 unit tests. The
lesson is recorded because it is the same shape both times — **when a second case appears, fix the
case that is wrong; do not rewrite the case that was right.** Hence two labels: a full legal name for
consent prose, a short one for chrome.

**Verification.** `npm run lint` **0 errors** · `npm run typecheck` clean · `npm run build` clean ·
`npx vitest run --no-file-parallelism` **837 files / 10,806 passed / 1 skipped** (baseline 10,703;
+103) · `docs:check`, `automation:artifacts:check`, `ui:contract:check`, `agent:parity:check` all
clean · `privacy:inspect:dist` passes and the standalone dist contains **zero** provider-endpoint
strings, while the agentic dist **does** contain them — the elimination is proven in both
directions, so it cannot be hiding a feature that is dead at runtime · `agentic:build` +
`agentic:inspect:dist` pass with `connect-src 'self' https://api.openai.com
https://generativelanguage.googleapis.com` in both `_headers` and the meta tag · agentic + hosted
together fails the build loudly · **no bundle budget raised**: entry 297.82/340 · boot 520.82/522 ·
install-precached 1116.51/1118 · on-demand Agent Run 273.68/300 · non-Agent on-demand 214.28/220.

**E2E: 101 browser tests across three artifacts.** `test:e2e:agent-run:shipped` **7/7 with zero spec
edits** (the standalone-parity proof) · `test:e2e:agent-run` **87/87** · the new
`test:e2e:agent-run:agentic` **7/7**, which drives a real armed run against an intercepted
`api.openai.com`, asserts the exact `Authorization: Bearer <the operator's own key>` header, and
pins the fail-closed half: the same wire with a malformed body lands on `invalid-plan` from the
existing six-code taxonomy. Its "no request before arming" negative carries a positive control in
the same test — the only thing that changes is the arming tick.

**Not claimed.** No provider-quality claim. Whether a frontier model produces good photo edits is
unmeasured; that is what the program's benchmark milestone is for.

## IMP58 — The five findings the module report card ranked worth doing (2026-08-21) ✅

Spec: `.codex/imp58-report-card-remediation.md`. A full grading pass over 32 modules scored the
repository **B+**, with an inverted profile: the automation subsystem is the best-engineered code
here and the photo editor's own React surface is the weakest. Five findings were ranked worth
acting on; all five are done. Seven file-ownership lanes, implemented by Codex (gpt-5.6-sol,
effort `ultra`) in seven isolated worktrees, each audited by mutation before merge.

**1 — The 0%-coverage editor UI.** Eleven plain-React files had never been loaded by a unit test.
Every one of them now sits between **82.76% and 100%** statements:

| file | lines | before | after (stmts) |
|---|---:|---:|---:|
| `ui/panels/LayersPanel.tsx` | 2,460 | 0% | 86.18% |
| `ui/layout/ToolOptionsBar.tsx` | 2,039 | 0% | 91.29% |
| `ui/dialogs/ExportDialog.tsx` | 1,215 | 0% | 82.76% |
| `ui/panels/ProjectPanel.tsx` | 665 | 0% | 85.24% |
| `ui/panels/NavigatorPanel.tsx` | 481 | 0% | 93.26% |
| `ui/layout/Toolbar.tsx` | 360 | 0% | 98.46% |
| `ui/layout/StatusBar.tsx` | 241 | 0% | 93.93% |
| `ui/dialogs/TextLayerDialog.tsx` | 240 | 0% | 100% |
| `ui/panels/ScopesPanel.tsx` | 157 | 0% | 91.45% |
| `ui/layout/DocumentTabStrip.tsx` | 143 | 0% | 98.40% |
| `ui/layout/AutosaveProtectionIndicator.tsx` | 50 | 0% | 100% |

**These are behaviour tests, and that was verified rather than asserted.** Each lane was audited by
mutating the *source* — inverting the drop-indicator midpoint, collapsing a Shift-range to a single
row, dropping the busy guard from the tab strip, inverting `DEG_TO_RAD`, sending 8-bit when deep
colour is on — and requiring the new tests to go red, then restoring byte-identically. Every
mutation was caught by a specifically named test.

**The tests found a real shipping bug.** `ToolOptionsBar`'s fallback is the else-branch of a
hand-maintained exclusion list, and `liquify` was never added to it: it is in neither
`isSelectionTool` nor `isPaintTool`, so selecting Liquify rendered its mode/size/strength controls
**and** a stray "Ready" underneath them. Fixed, and pinned by the general invariant — the fallback
appears for exactly the tools whose branch family is `null` — because the drift that actually
happens is the next tool, not this one.

**2 — The three ungated coverage globs.** `vitest.config.ts` instrumented `src/engine`, `src/tools`
and `src/app` and gated none of them, carrying `TODO(owner): set measured floors after the next
coverage run`. Measured and set, rounded DOWN as the existing gates were: **engine 64/82/55/64**,
**tools 92/85/94/92**, **app 76/79/58/76**. Every instrumented glob is now also gated.

`src/engine/**` reads low and is not: the uncovered half is GL-bound (Compositor 43%, ops/executor
18.8%, LayerStyleRenderer 17.4%) and is proven by the browser parity specs on a real GPU. The
config now says so, so nobody chases the number with jsdom stubs.

The UI floors were re-measured and ratcheted rather than left stale: `src/ui/**` **15 → 54**,
`src/ui/!(automation)/**` **34 → 49**, `src/ui/automation/**` **60 → 61**. The gap IMP55 split
these globs to expose — automation nearly twice as well covered as the editor's own UI — has
narrowed from **26 points to 12**.

**3 — `AgentRunWorkspace.tsx`.** **9,203 → 8,744 lines** (−459, −5.0%), five presentational
regions extracted to `runWorkspace/`. IMP54 examined this file and declined to split it; that
refusal was half right and this entry supersedes only the half that was wrong. Its finding holds —
the file is a 446-line preamble plus **one 8,577-line component body**, so no module-scope code
remained to lift — but the trailing JSX return is a different risk class from `run()`'s ref spine,
and that is the only part touched.

Behaviour-neutrality was verified structurally, not assumed: **135 hook calls in identical
sequence** before and after, **zero** user-visible string literals lost across the extraction,
**zero** `aria-*`/`role`/`data-testid` values lost, and no hook, state, effect or `React.memo` in
any of the five new modules. `npx vitest run src/ui/automation` 116 files / 1,064 tests before and
after; **`test:e2e:agent-run` 87/87**, matching its baseline exactly.

**Why the reduction is 5% and not more, established rather than guessed.**
`AgentRunWorkspace.regions.test.ts` reads the file as **text** and lexically pins primary actions,
plan/proposal review, rollback and ledger mounts *inside it*. **The file is pinned in place by its
own source-scanning tests, so decomposing it further is a milestone about those tests first** —
which is a different piece of work from this one, and IMP30 R1 stays open above rather than being
marked done on a technicality.

> **Correction (IMP59 recon, 2026-08-21).** This paragraph originally also named
> `providerRecipientCopy.test.ts` as a blocker. That was wrong, and the error is instructive rather
> than cosmetic: that test is **fail-open**, not fail-closed. It applies five offender regexes as
> `expect(workspace).not.toMatch(...)` over a `readFileSync` of `AgentRunWorkspace.tsx`
> (`providerRecipientCopy.test.ts:47-65`), so once the consent copy moves out of that file the
> assertions pass **vacuously** — it goes green while protecting nothing. It never blocked
> extraction; it silently stops guarding after one. Two further scanners that IMP58 never identified
> — `copy.checkpoint.policy.test.ts` and the human-gesture-isolation block in
> `agentRunRollback.test.ts:659-745` — are the real additional constraints. See
> `.codex/imp59-the-remainder.md` §5.

**4 — The layering inversion.** `lib/automation/recipe/editorCommands.ts` imported
`photoActionCommandParameters` from `@/ui/canvas/pixelOps/` — the only production file in the
repository breaking AGENTS.md:121's UI-neutrality rule. The table moved to
`src/lib/wholeLayerFilterParams.ts` as a pure rename (0 content changes) plus seven import lines.

**Not `src/lib/automation/recipe/`, deliberately.** `MenuBar.tsx` imports
`WHOLE_LAYER_FILTER_PARAMS` eagerly and `check-bundle-budget.ts` forbids the entry chunk from
reaching every module of the recipe catalog; that destination would have traded a layering
violation for a bundle-gate failure. `grep -rn "from '@/ui" src/lib` over production files now
prints nothing, and the entry chunk is unchanged at 297.81 kB with the shape guard clean.

**The rule now fails closed.** The move left an `eslint-disable-next-line no-restricted-imports`
guarding an edge that no longer exists. Pruned deliberately, with the reason recorded, as
`eslint.config.js` asks. **No `no-restricted-imports` suppression remains anywhere in the repo**, so
the inversion cannot return the way it arrived.

**5 — `ui/hosted` had no unit test at all.** Five files, 1,488 lines, 1.13% statements / 0%
branches / 0% functions — the only module in the repository with no test of any kind, and its two
Playwright journeys run only in `chromium-hosted`, which is not part of the default e2e run. Now
**37 tests across all five files**: `HostedAccessGateImpl` 84.88%, `HostedAccountButton` 98.33%,
`ProjectSyncController` 98.21%, the other two 100%.

The two highest-value tests are the fail-closed ones: an unopted local snapshot is never fetched,
serialized or uploaded (AGENTS.md's cloud-backup guardrail), and a stale claim that resolves after
the signed-in identity changes never grants access. **The identity-guard audit is worth recording
because it corrected itself:** neutralising any single one of the twelve
`sessionIdentityMatches(currentIdentity(), expected)` checks leaves the tests green, which reads as
an unprotected behaviour — but neutralising all twelve turns the stale-claim test red. The guards
are layered defence-in-depth, so a single-guard mutant is *equivalent*, not surviving. Mutation
testing over redundant guards always reads this way; the conclusion was checked before it was
believed.

**Measured evidence.** `npm run typecheck` clean · `npm run build` clean · `npm run lint` **134
warnings / 0 errors**, byte-identical to the entry baseline — seven lanes added **zero** new
warnings · `npm run test:coverage` **853 files / 10,944 passed / 1 skipped** (baseline 10,806;
**+138**), every threshold green including the three added this milestone ·
`npm run test:e2e:agent-run` **87/87**.

Coverage moved **71.53 → 75.43 statements**, 84.44 → 84.47 branches, 82.17 → 82.00 functions
(functions dips 0.17 because the newly instrumented components contribute many small handlers).
`src/ui/!(automation)/**` moved **34.24 → 49.45 statements** and **42.60 → 49.13 functions**.

**No bundle budget raised:** entry 297.81/340 · boot 520.82/522 · install-precached 1116.50/1118 ·
on-demand Agent Run 275.02/300 · non-Agent on-demand 214.28/220; shape guard clean.

**Reported, deliberately not fixed here** — found by lane A while writing LayersPanel tests, both
real, both outside the five and both carrying a test blast radius that makes them a copy decision
rather than a bug fix. **Both were resolved in IMP59 below, and the first one only after the rule
itself was corrected:**
- `layerMeta.ts` uses **"Create or open a document to …"** in five places while the same file uses
  **"Open or create a document to …"** in others. This entry originally called AGENTS.md's binding
  form "Open or create a document before …" — which turned out to be the wrong rule for this
  surface, not the wrong copy. IMP59 re-scoped the convention (`before …` for toasts and errors,
  `to <do X>` for labels, tooltips and empty states) and fixed only the word order.
- `layerDelete.ts:47` and `layerMerge.ts:46` build quoted layer names with **straight ASCII quotes**;
  AGENTS.md requires curly quotes for every quoted name. Three sites in `layerDelete.ts`, not the one
  named here. Fixed in IMP59.

**Not claimed.** No claim that `AgentRunWorkspace.tsx` is now a reasonable size — it is 8,744 lines.
No claim that the editor's UI coverage is good; 49% is merely no longer 34%, and `ui/canvas`
(26.1%) was out of scope for this milestone and remains the weakest module in the repository.

## IMP59 — The remainder: ui/canvas, the copy violations, and the god files that are left ✅

Spec: `.codex/imp59-the-remainder.md`. **Draft plan, not started. Four owner decisions gate R0.**

The three things IMP58 named and did not fix. Scoped by a seven-investigator recon at `ff8cda3`
plus a completeness critic that re-derived every coverage aggregate independently and spot-checked
nine claims, **refuting two of them**.

**The recon changed the shape of the work, twice.**

**The binding constraint is function-coverage headroom, not line count.** v8's function denominator
grows with execution, and the gates have **5** net-uncovered functions of headroom on
`src/ui/!(automation)/**` and **4** on `src/ui/**`. `CanvasView.tsx` reports `fn 11/40` while holding
91 `useCallback(` sites. So mounting it — the recon's own flagship proposal, priced at ~2,137
statements — **reddens the build on its own**, as do the three component tests, both PropertiesPanel
sections, and AutomationPanel's handlers. R0 buys headroom (~57 functions from seven pure canvas
modules whose scope is already loaded, plus ColorPanel's 89-function hole) and everything else is
sequenced behind it. No floor is lowered.

**The lint backlog was hiding two real user-visible defects.** The 101 `exhaustive-deps` warnings in
`src/ui/canvas` triage to 2 bugs / 13 intentional / 86 mechanical no-ops. The Liquify brush ring is
drawn from a stale `toolOptions` (`CanvasView.tsx:3089` omits `liquifySize` from a twelve-field dep
array), and Enter commits a pen path with pre-change vector colours (`useCanvasInteraction.ts:5284`
holds a stale `commitPenPath`). Neither has any test coverage; both need `[Unreleased]` CHANGELOG
entries per AGENTS.md.

**The copy fix rests on a premise that is false at the render site.** The recon committed to "word
order only, these are a different surface"; the critic refuted it — `LayersPanel.tsx:1922-1923`
renders those strings as the label and tooltip of a `<PanelButton disabled={!document}>`, which makes
them disabled reasons. And `Toolbar.tsx` uses the same "…to use this tool." form in a field literally
named `disabledReason`. **Either AGENTS.md:245-246 is violated ~20 times and `layerMeta.ts` is not
special, or the rule needs re-scoping.** That is an owner ruling, and it comes before any edit. The
blast radius itself is far smaller than this file previously implied: 16 occurrences on 13 lines for
violation 1, 15 lines for violation 2, and **zero e2e locators** either way — violation 2's quoted
name reaches `aria-describedby`, never an accessible name.

**Eight source-text scanners bind `AgentRunWorkspace.tsx`, not the two IMP58 named.** Rewriting them
unblocks nine JSX blocks worth 1,180 lines (8,743 → ~7,860, −10%), and the ordering guarantee is
already carried by a browser canary that follows the code wherever it lives.

> **CORRECTED 2026-08-21 (IMP60B).** This paragraph said "Four", and said "the most dangerous one
> fails *open*" in the present tense. Both are now wrong. The reader set was determined empirically
> rather than by grep — `chmod 000` on `AgentRunWorkspace.tsx`, then every candidate test file run
> individually, keeping those that failed with `EACCES` — and the real number is **eight**. The three
> this file never named are `src/app/creativeStudioReviewFence.test.ts`,
> `src/lib/automation/spatial/localSegmentationAcceptedStore.test.ts`, and
> `scripts/check-ui-contract.test.ts`; each was confirmed by introducing a deliberate violation,
> watching it go red, and restoring byte-identically. The fail-open clause is stale: the scanner it
> refers to is `providerRecipientCopy.test.ts` (named at PLAN.md:9556-9566, not the one IMP60B's spec
> first guessed), and **IMP59 R3 already closed it** by rewriting it as a recursive walk over every
> production `.tsx` under `src/` — see PLAN.md:9750-9756. Verified: injecting the offender sentence
> into `AgentRunWorkspace.tsx` now turns that test red. A separate nuance worth keeping:
> `agentRunRollback.test.ts`'s *allowlist* assertion is fail-open for this file by design, since it
> lists `AgentRunWorkspace.tsx` among allowed files — but a sibling assertion in the same file pins
> exact occurrence counts and does bind it. The file is bound, just not by the assertion one would
> first assume.

**Three honest negatives, recorded so nobody re-derives them.** `editorStore.ts` has exactly one
extraction worth doing (the pure prelude, `:358-1394`, 1,037 lines → ~5,300); slicing further action
groups is net +40 lines each and "split it to reduce the merge-conflict tax" is impossible as framed.
`src/lib` flatness is worth one prerequisite — making the 30 source-path pins in `vite.config.ts` and
`check-bundle-budget.ts` fail closed — and probably nothing else. And `src/ui/canvas` will still be
the worst module afterwards: its three monsters are **97.7% of the gap**.

### IMP59 R0 + R1 + the copy ruling — delivered 2026-08-21 ✅

Five lanes, implemented by Codex (gpt-5.6-sol, `ultra`) in five isolated worktrees, each audited by
source mutation before merge. **R2, R3, R4 and R5–R7 remain ⬜.**

**R0 did what it existed to do, and the number that proves it is not a percentage.**
`src/ui/!(automation)/**` functions went **49.13% → 56.11%** and `src/ui/**` **58.07% → 62.21%**.
In absolute terms, which is what the constraint is actually about, headroom went from **5 and 4
net-uncovered functions to 140 and 139**. Seven pure modules whose functions were *already* in the
denominator (`overlayPainters`, `exportRegions`, `pixelOps/coverage`, `rectTransform`,
`snapshotEncode`'s Node half, `quickMaskOverlay`'s wrappers, `useDrawableTarget`) plus ColorPanel's
89 dark handlers — 2,511 test lines, **+79 tests**, no component newly mounted.

**The floors are ratcheted by a rule that now differs per axis, and that is the milestone's real
finding.** Statements, lines and branches are floored at measured-rounded-down as always, because
their denominators are fixed by the source. **The function denominator is not** — under v8 it grows
with execution, so flooring functions at measured would have put the glob back to *two* functions of
headroom and re-blocked R4 the moment it landed. IMP58 set that trap by following the normal
convention; IMP59 names it and sets the function floor deliberately **below** measured (53 against
56.11), leaving a stated ~62-function budget for the next round to spend on mounting something worth
mounting. It still ratchets, 49 → 53; it must never be lowered.

**R1 — two real user-visible defects the lint backlog was hiding, both fixed.** The Liquify brush
ring drew from a stale `toolOptions` (the effect passes the whole object to `brushCursorMetrics`,
which reads `liquifySize`, while the dep array enumerated twelve individual fields and omitted it —
so the string `liquifySize` appears **nowhere in `CanvasView.tsx`**, which is why no review would
find it). And Enter committed a pen path with pre-change vector colours, because the keydown effect
omitted `commitPenPath` from its dep array. Both one line; both in `CHANGELOG.md`.

**Recorded correction:** the milestone's own acceptance criterion said both lint warnings must
disappear. Only one did (134 → 133). The CanvasView warning stays because the rule sees the whole
`toolOptions` argument and wants the object, and broadening the dependency that far would restart a
**load-bearing rAF loop** on unrelated option changes. The behaviour is fixed; the warning belongs
to R2. `brushCursorMetrics` is a pure exported function, so the Liquify contract the dep array must
honour *is* pinned by a test — the dep-array edit itself is proven by review, and this entry says so
rather than implying otherwise.

**The copy ruling — the rule was wrong, not the copy.** A recon round argued the `layerMeta`
strings were "a different surface"; the critic refuted it at the render site
(`LayersPanel.tsx:1922-1923` renders them as the label and tooltip of a disabled `PanelButton`) and
found `Toolbar.tsx` using the same form in a field literally named `disabledReason`. The owner ruled
**re-scope**: `before …` for toast and error text, `to <do X>` for aria labels, tooltips and
empty-state bodies, "Open or create" in both. AGENTS.md amended, word order and curly quotes fixed
(three `layerDelete` sites, not the one previously recorded), and a **`check-ui-contract` rule** now
bans `Create or open a document` repo-wide — verified fail-closed by reintroducing the phrase. No
repo-wide straight-quote rule: ~120 candidates with false positives that are parsers, not copy.

**Measured.** `typecheck` clean · `lint` **133 warnings / 0 errors** · `docs:check`,
`ui:contract:check`, `automation:check` clean · `test:coverage` **860 files / 11,023 passed / 1
skipped** (baseline 10,944; **+79**), statements **75.43 → 75.93**, functions **82.00 → 83.25**.
Every lane's tests proven to fail closed by mutation.

### IMP59 R2–R7 — delivered 2026-08-21 ✅

Six file-ownership lanes, implemented by Codex (gpt-5.6-sol) in six isolated worktrees, each audited
by source mutation before merge. **IMP59 is now complete.**

**R2 — the exhaustive-deps backlog: 133 → 33 warnings, and the interesting part is what it did NOT
do.** 48 `eslint-disable` directives, each naming *what would break* rather than saying
"intentional", plus 44 dependency additions. Every added dependency was verified to be a stable
identity — 25 refs, 8 `useState` setters, 10 module-scope helpers, 1 Zustand action selector — so
none can change an effect's teardown frequency. The overlay rAF effect was deliberately left as a
documented disable: *"whole canvasSize/toolOptions objects would restart the load-order-sensitive
overlay rAF"*. That is the judgement the lane existed to make, and getting it wrong would have put a
per-frame teardown on the canvas hot path. **No further stale-closure bugs were found**, which the
lane reported plainly.

**R3 — `AgentRunWorkspace.tsx` 8,743 → 7,736** (−1,007), ten presentational region modules. Verified
structurally: **135 hook calls in identical sequence**, zero `aria`/`role`/`data-testid` values lost,
no hook, state, effect or `React.memo` in any new module, `src/ui/automation` 1,064 tests green
before and after.

**The scanner rewrite is the real deliverable, and one of the four was actively dangerous.**
`providerRecipientCopy.test.ts` applied five offender regexes as `not.toMatch` over a single file —
so the moment consent copy left `AgentRunWorkspace.tsx` it passed **vacuously**. It is now a
recursive walk over every production `.tsx` under `src/`, and that was proven by injecting offender
copy into an *extracted* module — the exact case that used to pass silently — and watching it go red.
`regions.test.ts` became a file-membership matrix; `copy.checkpoint.policy.test.ts` unions the parent
with the extracted modules; `agentRunRollback.test.ts`'s allowlist gained the new modules with
written justifications.

**R4 — the two panels, and a coverage gap the mutation audit caught.** `PropertiesPanel` effect stack
and `AutomationPanel` agent commands, 438 test lines. The seven dark sub-components were dark for a
mechanical reason: every Inspector disclosure ships closed (`panelDock.ts:55-65`), so their children
never mount. One mutation survived the lane's own tests — replacing the panel's
`.filter(effect => effect.enabled)` with a bare `.length` — because `effectMeta.test.ts` pins the
*helper* while nothing pinned the panel passing it a correctly filtered count. A test for that wiring
was added at integration and the mutation now goes red.

**R5 — `editorStore.ts` 6,308 → 5,308.** The pure module-scope prelude split into four modules
(`layerStateHelpers`, `effectStateHelpers`, `textStateHelpers`, `selectionMemoryBilling`); no slice
imports `editorStore`. **The fail-closed guard came out stronger than it went in**:
`selectionMemoryBilling.contract.test.ts` now reads *both* the store and the new billing module,
pins the contract at its new home, and applies its negative regex to the **union** of both sources —
where the obvious move, re-pointing the assertion at the new file, would have quietly stopped
guarding `editorStore.ts`.

**R6 — the source-path pins fail closed.** `vite.config.ts` binds 27 `src/lib` root files by exact
path and `check-bundle-budget.ts` three more; a file move silently voided a ban and nothing noticed.
The check now asserts every pinned path exists, and **imports the pin list from `vite.config`**
rather than duplicating it — a second hand-maintained copy being the bug it is fixing. Proven by
pointing a real pin at a missing file: *"manualChunks 'lut-picker' has a dead exact source pin …
Restore the source or update/remove the pin in vite.config.ts."*

**R7 — AGENTS.md's directory tree, gated.** The block told contributors to keep it aligned and
nothing enforced it. `docs:check` now reports **46 documented source directories** alongside the 45
mirrored design tokens, and fails naming the specific directories when they drift.

**The `interactionTypes.ts` coverage exclusion, and why it buys nothing.** 279 lines of `import
type` / `export interface` with zero executable code, which v8's untested-file backfill reported as
0/279 raw source lines — uncoverable by any test that could ever be written. Excluding it corrects a
measurement artifact. It gave back **0.29 points** on `src/ui/!(automation)/**`, and that glob's
statement floor was ratcheted **51 → 52**, a 1.14-point rise, so the gate now demands *more* covered
statements than it did before the exclusion.

**Functions were deliberately NOT ratcheted, and R4 proved the rule right.** `src/ui/!(automation)/**`
functions went **56.11 → 55.86** across this round — *down*, despite R4 covering both panels well —
because mounting grows the v8 denominator. Holding the floor at 53 against 55.86 measured preserves
~58 net-uncovered functions of budget, which is precisely what `LayerStylesSection` (~68 closures)
and `LayerPositionSection` (~45) were deferred to spend. Ratcheting to measured would have re-blocked
them and undone the reason R0 was run.

**Measured.** `typecheck` clean · `build` clean · `lint` **33 warnings / 0 errors** (from 133) ·
`docs:check`, `ui:contract:check`, `automation:check`, `agent:parity:check` clean ·
`test:coverage` **863 files / 11,041 passed / 1 skipped**, statements **75.93 → 76.31** · editor
canaries **26/26** · **no bundle budget raised**: entry 298.09/340 · boot 521.09/522 ·
install-precached 1116.76/1118 · on-demand Agent Run 276.90/300 · non-Agent on-demand 214.27/220,
shape guard clean.

**Still not claimed.** `src/ui/canvas` remains the weakest module. Its three monsters —
`CanvasView.tsx`, `useCanvasInteraction.ts`, `useDocumentIO.ts` — are still ~97% of its coverage gap,
and the spec's §9 reasoning for not chasing them with jsdom stubs is unchanged.

---

## IMP60 — The agentic-weakness round: measure what was never measured, and stop the four quiet failures (2026-08-21) 🔵

**How this round was chosen.** A 15-agent audit ranked the agentic stack's subsystems by maturity and
then adversarially verified the top eight weakness claims (7 confirmed, 1 confirmed-with-correction).
The weakest point was not a missing feature: it is that **nobody measures whether the agent's edits are
good**, which `.codex/north-star-frontier-agency-plan.md` §M7 and `.codex/imp57-…md`'s non-claim both
admit in writing. A 5-agent scoping round then took each candidate fix to implementation grade, and
**two scopes overturned their own premise before a line was written** — recorded below, because a round
that only reports what it built hides the most useful half of what it learned.

Five lanes ran in parallel worktrees (Codex `gpt-5.6-sol`, effort `ultra`), each audited by mutation
afterwards. `PLAN.md` was written by the orchestrator alone, per `docs/agents/spec-authoring.md` §3.

### What the planning rounds got wrong, and how it was caught

- **IMP57 Stage B's starvation premise is false.** It proposed raising `maxTurns` 20→32,
  `maxVisualObservations` 12→20 and `MAX_AGENT_PLAN_TURNS_V1` 16→20 because an 8-step plan "derives
  `2×8+2 = 18` turns and is currently truncated to 16". Exhaustive enumeration of **all 42 legal plan
  shapes** (N = 2..8 steps × M = 0..N mutating) shows every one fits: real cost is `requiredTurns =
  N + M` against `min(16, 2N+2)`, tight only at N=8,M=8. **No constant was raised.** The spec is
  corrected in place at `.codex/imp57-on-device-cognition-and-autonomy.md`.
- **The keyless vendor wire-shape gate the cassette lane was scoped to build already exists** —
  `geminiNodeTransport.test.ts` (1,116 lines, 20-case `it.each` over the closed terminal taxonomy) and
  `responsesProtocol.test.ts` (1,869 lines), plus two-vendor wire parity at
  `agentBrowserProviderTurn.test.ts:173`. Building it would have duplicated ~3,000 lines of stronger
  coverage. Dropped before implementation.
- **Three orchestrator errors, each caught by a lane and fixed here.** (1) Every spec required
  deviations to be recorded in itself while leaving that file out of its own ownership list — two lanes
  refused to start rather than edit an unowned file, which is the correct reading. (2) Two lanes'
  ownership omitted `CHANGELOG.md` though `AGENTS.md:282` requires an `[Unreleased]` entry for
  user-visible change; the blur lane cited the contract over the spec and stopped. (3) Every spec's
  acceptance section claimed `npm run build` runs the bundle-budget gate. **It does not** — `build` is
  exactly `tsc -b && vite build` and `vite.config.ts`'s `closeBundle` only rewrites the CSP header and
  stamps the service worker. Three lanes found this independently. `PLAN.md:9666`'s "four source-text
  scanners" claim was likewise wrong (the number is **eight**) and its "fails open" clause stale; both
  are corrected above.

### Lanes

- ✅ **FA7 stage A — task-success benchmark.** *(Landed on `main` 2026-08-26 by IMP61A as a
  fast-forward, `efbcc33c`/`3ee963c2`/`f6f90086`, so the tree that was gate-swept is byte-identically
  the tree that shipped.)* The harness can now *measure* an agent edit, not just prove it obeyed its
  budget. Stage A is the pure half: 12 seeded in-memory RGBA8 fixtures bounded at 128×96, 28 closed
  tasks across 8 families — **4 of them refusal-honesty rows that a correct agent must decline** — a
  6-arm predicate union, and a versioned scoreboard grammar, all under
  `src/lib/automation/benchmark/`. **Predicates delegate to shipped product contracts rather than
  inventing a benchmark-only DSL**: image outcomes go through the existing `AgentOutcomeExpectationV1`
  grammar, perceptual change through the existing checkpoint-diff CIEDE2000 sampler, layer/effect
  claims through the parsed provider-safe document graph; selection coverage is host-supplied and
  **fails closed when absent**. `AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1` is pinned to the shipped
  `AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`, so a task can never be recorded as an agent failure when
  it is a suite-design error. **What stage A deliberately does NOT include: any score.** No scoreboard
  row is committed, no test asserts a pass rate, there is no runner script and no npm script (stage B
  owns the browser harness), no provider or network code (stage D), and no ADR — 0049 stays reserved
  for stage E, and its number stays provisional under the plan's next-free rule. The directory is
  forbidden from every source-bearing emitted Rollup chunk by a new whole-dist sourcemap scan in
  `scripts/check-bundle-budget.ts`, which this round gave its own unit test.
  **The previous entry here was a bare ✅ next to "(in progress at time of writing)" with a "see
  below" that pointed at nothing** — the FA7 lane correctly declined to edit `PLAN.md` per its spec's
  rule 2 and handed its paragraph back, and the orchestrator never applied it. IMP61A removed the
  authorship step that failed: the spec pre-wrote this paragraph with placeholders, and the lane
  returned it filled in. Gate evidence, run serially at landing: vitest **871 files / 11,131 tests
  green, 1 file / 1 test skipped** (the live-provider-gated `agent-run-live-score.test.ts`; 872 files
  on disk); lint 0 errors / 33 documented warnings, typecheck, build, `docs:check`,
  `automation:check`, `automation:artifacts:check`, `agent:parity:check`, `ui:contract:check`,
  `hosted:check` all green; bundle entry `298.10`/340 kB, boot `521.10`/522 kB (0.90 kB headroom),
  install-precached `1117.43`/1118 kB (0.57 kB headroom), on-demand agent-run `276.92`/300 kB, with
  the benchmark directory absent from every measured chunk. **Orchestrator verification** (not the
  lane's own claim): the new shipped-source guard was mutation-audited in both arms — neutralising the
  offender check and neutralising the empty-inventory fail-closed path each turned
  `scripts/check-bundle-budget.test.ts` red (1 of 58), and the file was restored byte-identically
  (sha256 `ecfb5fe4…`). **This entry claims a working instrument and zero measurements. Nothing here
  says the agent is good at anything.**
- ✅ **FA1a — the BYO-key dispatch deadline.** Every agentic browser provider turn now carries one
  45-second **whole-turn** deadline (`AGENT_BROWSER_PROVIDER_TURN_TIMEOUT_MS`), at parity with
  `TURN_TIMEOUT_MS` and `HOSTED_TURN_TIMEOUT_MS`. Expiry settles onto the **existing** closed `timeout`
  code; no taxonomy, consent seam, or downstream consumer changed. **The scoping recommendation against
  an explicit `Promise.race` was falsified by the lane and the falsification was verified:**
  `runAgentProviderTurnV1` awaits an AbortSignal-unaware WebCrypto fingerprint at
  `agentProviderTurn.ts:985` *after* the provider answers, so abort-alone would let a turn succeed past
  45 s. Late results are quarantined — they cannot become a success and cannot start a corrective
  dispatch. **Retry was deliberately refused**: `AgentRunSettingsDisclosure.tsx:383` and
  `docs/AUTOMATION.md:709` tell the operator "there is no automatic transport retry", so adding one is a
  consent-model change requiring an ADR first. Audit killed 7 of 10 mutants and found 3 material
  survivors on the caller-abort arm, all now pinned by a follow-up commit.
- ✅ **IMP60B — turn-budget exhaustion, said out loud.** Two exits that ended a run without ever naming
  turn exhaustion now record the existing `turn-budget-exhausted` status, cause before consequence, so a
  successfully prepared final preview still owns the banner while the receipt tail carries the cause.
  **Zero constants moved** (verified sha256-identical against base across five modules). The audit ran
  the real cap-15 mutant on production `agentRunPlan.ts` that the lane could not, confirming the
  arithmetic, and confirmed the new tests assert the **receipt-tail row, not the banner** — the
  equivalent-mutant trap the spec warned about.
- ✅ **IMP60C — the vacuous cassette green, made legible.** CI's two cassette steps stay green by
  design, but now say `(0 recorded, wire-shape UNGATED)` and append a `GITHUB_STEP_SUMMARY` notice, and
  a **bidirectional** honesty pin makes the corpus, both CI step names, `tests/cassettes/README.md` and
  `docs/AUTOMATION.md` unable to disagree in either direction. The audit proved the seeded direction is
  live by generating a genuinely digest-valid cassette and watching the guard name all four stale
  claims. A re-seed runbook records the three billed commands; re-seeding stays owner-gated on a live
  key. Follow-up closed three gaps, including a real hole: a cassette under a dot-prefixed directory
  evaded both halves of the guard **and** silenced the UNGATED summary.
- ✅ **IMP60D — Regional Blur admits the photograph people actually have.** The fixed source bound
  rises 8,388,608 → **12,582,912**, admitting every standard 4:3 12 MP phone source, and the refusal now
  arrives **before** Preview instead of after the person marked regions and possibly pulled the ~26 MB
  segmentation model. The bound was tested and found not load-bearing: perf is linear with no cliff at
  2²³, the per-side GPU limit is enforced separately and earlier, and
  `Compositor.regionalGaussianBlurReviewedMask` already accepted double. The decisive evidence was
  inconsistency — the two sibling treatments have no source bound at all. ADR 0003 amended in place,
  dated; four doc echoes updated. The audit verified the Background-mask trap is **triple**-guarded:
  three mutations each killed a *different* test.

### Deliberately not done, with reasons

- **The 50 % mask-coverage cap stays.** It measures the *stored subject* mask, so a close-up portrait
  whose subject fills >50 % still cannot have its *background* blurred even though the treated region is
  under 50 %. Real defect, but fixing it changes a capability-mint invariant stated verbatim in
  ADR 0008:71 — new-authority territory needing its own ADR and lane. Raising the pixel bound was
  necessary but **not sufficient** for that user; both bounds bite and only one was in scope.
- **No cost-budget raise.** ADR 0025 permits tuning cost budgets to *verified* provider capacity without
  a new ADR, but the instrument has never been *consulted*. It is fully wired:
  `agentRunInsights.ts:853` computes `runsAtTurnBudget`, and `:990`–`:995` renders it to the operator
  as a `turn-budget-pressure` observation ("N of M stored runs (X %) used every turn their budget
  allowed") once the share clears `AGENT_RUN_INSIGHTS_TURN_PRESSURE_SHARE_BP`. The gap is **human,
  not mechanical**: nobody has yet looked at what that number says on real runs — the value is not
  dead, so do not "fix" it by wiring it again.
  *(CORRECTED 2026-08-26: previously read "**nobody has read it**", which reads as an unwired dead
  value and would send a lane to build what already exists.)*
  Raising before reading the instrument is what ADR 0025 exists to prevent, and
  `north-star-frontier-agency-plan.md:285-286` commits the flat default to staying byte-identical
  through M5 anyway.
- **A new finding not in any spec, recorded for the owner:** the tight axis is
  `maxVisualObservations`, not turns. Flat worst case needs `1 + 4 + 8 = 13` against 12; on an approved
  plan `deriveAgentRunPlanBudgetV1` gives `min(M+1, 9)` and the admission preview has already spent one,
  so an M-mutation plan has exactly M left and **cannot afford a single ADR 0026 repair attempt**.
  Deliberate for ADR 0022, unintended for ADR 0026, which landed later. Pinned as a test, not changed.
- **Provider-side cancellation is not claimed.** The deadline is client-side cancellation and local
  settlement; it is not proof that provider generation or billing stopped.

## IMP61 — The carry-forward round: land what was stranded, close the silent cliffs (2026-08-26) 🔵

**IMP61A, IMP61E and IMP61F landed; IMP61C landed Half A and split Half B; IMP61B was falsified and backed out; only IMP61D remains unstarted.** This round was opened by a
documentation-honesty pass that found several load-bearing claims measurably wrong — the lint backlog
(134 → **33 warnings / 0 errors**), the Vitest counts in `README.md` and `docs/CAPABILITY_MATRIX.md`,
a `runsAtTurnBudget` note that read as if a wired instrument were dead, and a ✅ on FA7 stage A that
no file on `main` supports. Those corrections are annotated in place above, each stamped
`CORRECTED 2026-08-26`, so the record of what was previously believed survives alongside the fix.

Six specs were authored for this round, each implemented by Codex (`gpt-5.6-sol`, effort `ultra`) in
a dedicated worktree, one lane at a time, gate-swept once serially. **IMP61A is ✅** — landed as a
fast-forward and independently mutation-audited by the orchestrator. **IMP61B is ⚠️ — its spec was
falsified by the implementation and no product change landed**; the lane proved the fix would not
work and backed it out, which is the outcome the spec-then-falsify rule exists to produce. Its
replacement folds into IMP61C. The remaining four are ⬜: **written, none started, none verified.**

A note on IMP61B for anyone reading this round as a template: **two of the three lanes so far
corrected the orchestrator's spec against source, and one of them killed its own premise.** Specs in
this repo are hypotheses. The rule that makes that safe is that reality wins and the deviation is
recorded in the spec file, not worked around in the code.

### Lanes

- ✅ **IMP61A — resolve the stranded FA7 task-success benchmark.** Spec
  `.codex/imp61a-fa7-benchmark-landing.md`. Owner ruling: **land it**, since demotion is the repair
  for a false claim over *absent* work and this work was present and complete. Landed 2026-08-26; the
  FA7 stage-A entry above is now ✅ and checkable line by line. The lane recorded three deviations
  against the spec in the spec file itself (the shipped-source arm was not untested; six production
  modules, not seven; the bundle gate cannot run before a build because it reads `dist/`) — reality
  won each time, which is the outcome the spec-then-falsify rule is for.
- ⚠️ **IMP61B — Plan Mode repair reachability. Spec superseded 2026-08-26; no product change landed.**
  Spec `.codex/imp61b-plan-observation-budget.md`. The scoped `min(M + 2, 9)` budget edit was built,
  proven, and then **backed out** — because runtime falsification showed the observation budget was
  never the binding constraint. `agentRunProtocol.ts:959-966` gross-counts journal rows
  (`sideEffect === 'mutation' && outcome !== 'skipped'`), so a failed mutation **and its proven
  revert** count as `M + 1` against a grant of `M`; `parseAgentTurnRequestV1` returns `null` and the
  run dies **before provider dispatch**. `interactiveRunCheckpoint.ts:328` carries the same net/gross
  mismatch, and the already-advanced plan cursor normally drops a retry to the ordinary `20/4/12`
  budget. A spare observation buys nothing against any of that. The lane proved the `+2` arithmetic
  pin bound in both directions (rejecting `+1`, `+3`, and ceiling `10`), restored both files
  byte-identically, and declined to commit a green pin whose title would claim reachability the
  runtime does not have. **That refusal is the deliverable.** Two orchestrator errors are corrected in
  the spec: ADR 0022:35-37 adopts `maxVisualObservations = maxMutations + 1` as an *exact* formula,
  not merely ADR 0020's floor, so a change amends ADR 0022; and the "exactly three call sites" count
  was wrong. Restored-baseline gates green: lint 0 errors / 33 warnings, typecheck, build, bundle
  boot `521.08`/522 kB (0.92 kB headroom) and install-precached `1117.23`/1118 kB (0.77 kB), 871 test
  files / 11,131 tests passed with 1 file / 1 test skipped, `docs:check` clean. **The replacement work
  is checkpoint-and-ledger territory and should be scoped with IMP61C, not as a standalone budget
  lane** — it must own proven-revert gross/net accounting across the request and checkpoint parsers
  and plan-cursor identity across a revert *before* anything claims ADR 0026 repair reachability.
- 🔵 **IMP61C — Frontier M3 run-level undo net. Half A ✅ landed; Half B ⬜ remains.** Spec
  `.codex/imp61c-undo-net-scale.md`, widened 2026-08-26 by spec §0 to absorb IMP61B's replacement.
  The lane **split on evidence**, which was authorised in its brief and is the right call.
  **Half A (landed, `2296aca1`) — proven-revert accounting.** Provider requests, receipts, live repair
  paths and durable Jobs checkpoints now share one strict accounting derivation
  (`deriveAgentRunMutationAccountingV1`, `agentRunLimits.ts`). An exact system-proven repair revert is
  exempt from mutation authority; the first eight paired failed attempts also get their unit back;
  **ordinary, operator-requested, asserted, failed, malformed, orphaned, cross-turn, wrong-revision,
  wrong-tool and unpaired reverts get no relief.** Provider dispatch enforces both current use *and*
  the historical prefix peak, so a later revert cannot erase an earlier budget violation. Durable
  checkpoints store the monotonic peak. Live repair refunds now require the existing opaque one-use
  mutation checkpoint rather than revision arithmetic plus redo-label identity, and a reverted Plan
  step restores only its **exact pre-advance plan object** — a structural clone, changed
  action/run/document binding, or a moved cursor closes the plan fail-closed.
  **Authority: no new ADR, and ADR 0047 was deliberately NOT minted.** ADR 0026 already decides this —
  `0026:44-55` authorises refunding a mutation-authority unit "under proof and under a cap", with
  `MAX_AGENT_REFUNDED_ATTEMPTS = 8`. Half A makes that existing decision consistent at four boundaries
  that disagreed; it adds no command class, budget, or consent change. 0047 stays reserved for the
  snapshot consent downgrade that did not ship — the lane refused to burn a reserved number on
  undelivered authority, which is the correct instinct.
  **Orchestrator verification** (not the lane's claim): removing the system-produced repair-marker
  requirement from the pairing condition — so any aligned revert would earn relief — turned 3 of 38
  accounting tests red, including the case where an **operator-requested** revert wrongly earned it.
  File restored byte-identically, sha256 `5242d872…`. The lane itself ran 17 deliberate-red mutations
  and, unusually, **listed seven guards it did not prove** (mounted plan-cursor mismatch, repair-token
  refusal, workspace↔database save/hydrate integration, the 48-row journal truncation refusal, real
  Web Lock contention, real GPU resource restoration, browser-reachable checkpoint resume). Treat
  those as the known edge of the proof.
  **A late authority review found a post-gate ordering defect** — terminal and plan-refusal branches
  could omit already-proven reverts from the audit — so the full sweep was re-run rather than trusting
  the earlier green. Gates: lint 0 errors / 33 warnings, typecheck, build, `docs:check`, the affected
  Playwright case at one worker; Vitest 871 files / **11,158** tests, 1 skip.
  ⚠️ **Bundle watch:** install-precache measured `1117.66`/1118 kB — **0.34 kB of headroom, now the
  tightest budget in the repo** (boot unchanged at `521.09`/522, Agent on-demand `280.40`/300). The
  next lane touching the eager or precached path must measure before assuming room, and the fix if it
  trips is to keep the module off the graph, not to raise the budget.
  **Half B (⬜) — the durable net**, deferred with reasons that are themselves a finding: the current
  Automation Canvas port has neither exact whole-document source capture nor atomic installation,
  recovery remaps document and layer identities, and `Document` has no durable lineage field, so a
  byte-exact same-document restore cannot be proven without either editing the read-only
  Canvas/recovery boundary or recreating the autosave hazard. It still owes provisional ADR 0047, a
  Canvas-owned capture/atomic-restore port, a durable lineage witness surviving recovery, per-layer
  first-touch IndexedDB copy-on-write (256 MiB per run / 512 MiB aggregate), snapshot GC and
  counter-snapshot downgrade protection, the 32-entry non-authority rewind net with coded no-offer
  reasons, and a scalable answer to the 48-row journal boundary. Storage arithmetic stands: a
  4000×3000 RGBA8 layer is 48 MB, eight layers 384 MB before masks, float16 double that.
  **Not claimed:** ADR 0026 repair reachability. Fixing the accounting is necessary and not
  sufficient, and nothing here says the repair loop now runs end to end.
- ⬜ **IMP61D — decompose `AgentRunWorkspace.tsx`, scanner-first.** Spec
  `.codex/imp61d-workspace-decomposition-scanner-first.md`. IMP30 R1: rewrite the source-text guards
  before any UI code moves.
- ✅ **IMP61E — the three silent provider-path cliffs.** Spec `.codex/imp61e-provider-cliffs.md`.
  **Cliff 1 (cap overflow):** a derived CI invariant now asserts `fixed.length + 1 ≤
  MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1`, and at runtime an armed Plan Mode that cannot fit emits
  one persistent, **non-terminal** `agent-plan-declaration-capped` receipt (`skipped`, not `rejected`
  — the run continues under ordinary settings). The generated agent kit now reports
  `planDeclarationHeadroom`, currently **2**. **Cliff 2 (429):** automatic retry stays **refused**;
  ADR 0056 (accepted) records the refusal and the conditions a future change must satisfy *together*
  before it is revisited. The key correction is mine to own: `rate-limited` is a **shared** outcome
  code also covering hosted quota/admission and local companion pacing, so a 429-keyed retry would
  retry conditions that are not transient. The copy is now origin-neutral, request-scoped, and
  promises no further automatic request. **Cliff 3 (deadline):** `docs/AUTOMATION.md` now states
  plainly that the 45 s deadline is client-side cancellation and local settlement only and cannot
  establish whether provider generation or billing stopped. **A fourth, unasked-for fix:**
  `browserProviderArmed` could survive a terminal run and mint a fresh run-bound BYO-key grant without
  a new checkbox gesture — a consent-lifecycle hole against ADR 0046. Withdrawal now happens inside
  `setStage` on both `finished` and `stopped`, so it is fail-closed by construction rather than by
  per-call-site discipline. **Orchestrator verification** (not the lane's claim): narrowing that
  withdrawal to `finished` only turned the stopped-path test red in `AgentRunWorkspace.test.tsx`
  (1 of 64); file restored byte-identically, sha256 `365d4513…`. The lane recorded **thirteen** dated
  spec deviations, including that my claimed pre-M6 cap overflow was wrong. **Recommendation adopted:
  do not pull the cap raise forward from M6** — M2 reaches 18, M4 reaches exactly 20, M6 is both the
  first real overflow and the owner of the raise, so keep those changes atomic; the new CI assertion
  is the signal if an unplanned declaration lands sooner. Gates green: lint 0 errors / 33 warnings,
  typecheck, build, `docs:check` (93 files), `automation:check`, `automation:artifacts:check`,
  `agent:parity:check`, `ui:contract:check`, dev boot; Vitest 871 files / 11,139 tests, 1 skip; bundle
  boot `521.09`/522 kB, install-precache `1117.30`/1118 kB. **Not claimed:** that any provider accepts
  18–20 declarations, that a downstream consumer cannot build a different list, that provider-side
  truncation is detectable, or anything about 429 transience or billing.
- ✅ **IMP61F — proposal identity and bounded layer-mask goal grammar.** Spec
  `.codex/imp61f-proposal-identity-and-grammar.md`. Agent Run now carries each turn's existing
  `actionId` into pending proposal review, preserves it across Compare Options, stamps it **only** on
  Approve as `data-agent-proposal-action-id`, and binds the browser consent proof to the scripted
  companion's independently known identity — so consent identity comes from the proposal instead of
  resting on React happening to unmount the button. **ADR 0057 (accepted) is a narrow widening *and* a
  real tightening.** It admits exactly one new source phrase (`the selection`) while articleless and
  indefinite forms stay refused, and it closes a genuine authority hole: `hasDirectCommandClause` and
  the mask expression were **independent whole-goal scans**, so descriptive prose ("Add warmth… the
  workflow will create a mask from the active selection to the active layer") could borrow a
  direct-command clause from an unrelated sentence and pass. Anchoring the mask clause to a
  direct-context boundary makes the policy strictly tighter on that axis; the mandatory active-layer
  target, the region/state/Plan-Mode fences, and the white/black/enable/disable branches are all
  unchanged and pinned. Refusal copy now teaches the accepted form instead of merely refusing. Five
  deliberate-red mutations produced their intended failures (constant identity, absent attribute,
  re-minted Compare Options identity, optional target tail, restored loose cross-clause scan).
  **Orchestrator verification** (not the lane's own claim): reverting the direct-context anchor turned
  the cross-clause negative red in `agentExecutionPolicy.test.ts` (1 of 54); file restored
  byte-identically, sha256 `84d8879a…`. Landed by rebase with the source hash unchanged, so the
  gate-swept source is byte-identically what shipped. Gates green: lint 0 errors / 33 warnings,
  typecheck, build, `docs:check`, `ui:contract:check`, `agent:parity:check`, `automation:check`,
  `automation:artifacts:check`, `privacy:inspect:dist`; Vitest 871 files / 11,132 tests with 1
  pre-existing skip; the affected Playwright spec 59/59 at one worker; bundle boot `521.08`/522 kB
  (0.92 kB headroom), install-precache `1117.29`/1118 kB (0.71 kB). **Not claimed:** cross-run
  identity uniqueness — local-planner IDs may legitimately repeat across separate runs — and the
  grammar proof is bounded to the closed grammar and its tested compositions, not over English.

## The UX and agent improvement sweep (2026-08-24) ⬜

Spec: `.codex/north-star-ux-agent-improvements.md`. A parallel survey of the whole product for the
best available UX/UI and agent improvements — **33 lanes**, an independent skeptic per lane, two
synthesists, a completeness critic, and a verification round on what the critic produced. 75 agents,
129 proposals, 128 survivors, 1 drop. Nothing here is scheduled; this is the menu the next
improvement phases get drawn from.

**Why it is shaped this way.** With IMP1–IMP59 behind us the dominant risk in any "what next" pass is
re-proposing shipped work, so every lane had to write down *what already exists here, with paths*
before proposing anything, and every proposal was then handed to a skeptic told to default to drop and
run its own greps. That is what the 81 `revise` verdicts bought: the framing, scope or size of three
quarters of the proposals changed under scrutiny.

**What the sweep actually found.** Almost nothing at the top of either ranking is a feature request.
The lanes converged on one class — **shipped code that contradicts a shipped promise** — which
survives improvement phases precisely because `tsc`, `eslint` and `vitest` cannot see it:

- the crash-recovery dialog's `onOpenChange` deletes every checkpoint on Escape/outside-click/X
  (`CanvasView.tsx:7447`, `Dialog.tsx:51` defaults `dismissable = true`) — the only data in the app
  with no second copy
- `event.pressure || 1` never fires for a mouse, so every mouse user paints at half the brush size and
  half the flow the cursor draws (11 sites in `useCanvasInteraction.ts`, `brush.ts:255-259`)
- the agent's system instruction calls effect parameters "intentionally absent"
  (`agentProviderTurn.ts:125`) while `effectParams` has ridden the wire since ADR 0031
  (`agentDocumentGraph.ts:65`)
- `decodeRun` omits the `optional` key list its two sibling readers carry, so Compare Runs refuses
  every run whose mutations were still the top of the undo stack (`agentRunComparison.ts:658-670` vs
  `agentRunHistoryStore.ts:373`, `agentRunInsights.ts:547`)

**The cross-cutting finding** is that `Layer.ts:984-990`'s sidecar — live type and shapes riding on a
layer that stays `type: 'raster'` — is invisible to every target resolver except the Layers panel:
`useDrawableTarget.ts:9-12` (human paint), `agentRecipeActionExecution.ts:79` (`apply_portable_look`),
and `agentDocumentGraph.ts:47` (the wire). Paint applied to live type is silently discarded by
`renderTextLayerPixels`' clear-and-re-upload (`editorStore.ts:1209-1224`), including in the undo phase,
so Ctrl+Z does not recover it. The repo already refuses this hazard twice for the same stated reason —
Replace Contents (`useDocumentIO.ts:2902-2906`) and the Smart Object gesture guard
(`useCanvasInteraction.ts:215-224`) — so the fix widens an existing seam rather than adding machinery.

**Two things the sweep corrected about itself,** recorded because they are the evidence the
verification layers were load-bearing. The completeness critic argued one ranked item was gated on the
Agent Run browser suite "red on `main`" at `PLAN.md:7621`; a verifier established that suite has been
green since 2026-08-20 (`agent-run.browser.spec.ts:285`, `:5479`), as `PLAN.md:9475`, `:9548` and
`:9604` already record. And the critic's headline cross-cutting proposal was half refuted: the
destructive-detach warning it wanted would describe an event the agent cannot cause, since both
rasterize commands are `manual-only` (`agentCommandParityDecisions.ts:619`, `:624`) and undo genuinely
restores the sidecar.

**Verification.** The load-bearing `file:line` claims were re-checked by hand against the working tree
rather than taken from the agents' reports; the checks are tabulated in the spec under *Evidence
spot-checks*. No source, test or config changed in this entry — `lint`, `build` and `typecheck` are
untouched.

**Next.** Three items are worth doing first and only one ordering dependency exists across the whole
document; both are named in the spec's *What to ship first*. One collision warning carries forward:
the three export proposals all rewrite `ExportDialog.tsx` queue state and must be a single spec under
the one-worktree-per-lane rule.

**Dating note (2026-08-31, at landing):** this entry and its spec were authored 2026-08-24 on a
cloud-session branch and found unpushed during the remote-branch review. The AX program
(2026-08-27..30, 33 lanes) opened independently afterward and was not drawn from this menu —
re-screen Track B against the AX outcome before scheduling anything from it; Track A (UX/UI), the
gap round, and the sidecar cross-cutting finding are likely still unmined.

## Agent-experience (AX) program — Round 0a: the runway (2026-08-27)  🔵

**Program spec:** `.codex/north-star-agent-experience.md`. Owner-directed: make *giving the agent a
project* work. The diagnosis is that **the run is the wrong unit for delegation** — a run binds one
document, lives in component state, dies with the panel, and cross-document work is a separate
frozen-recipe system the interactive agent never touches. Thirty-three lane specs
(`.codex/ax1..ax33-*.md`, ~22k lines) were authored in the IMP61F template and then audited; this
entry records the four Round-0a lanes that landed. Implementation was by Fable subagents, one git
worktree per lane, verified and merged by the orchestrator.

**Round 0 is not optional and it splits.** The conflict audit found AX0 and AX2 both claiming
`AgentRunWorkspace.tsx` — the file that may have only one owner per round. Round 0a is AX0 alone on
the workspace plus AX1/AX3/AX4 (disjoint files); **Round 0b is AX2**, rebased, and AX2 alone decides
whether Rounds 2–6 run parallel or serial.

### Lanes

- ✅ **AX0 — `AgentRunWorkspace.tsx` decomposition, scanners first.** Spec
  `.codex/imp61d-workspace-decomposition-scanner-first.md` (written for IMP61, unstarted until now).
  Stage 1 rewrote the source-text scanners **before** any component code moved, as its own commits:
  the region-membership and provider-recipient walkers now admit `.ts`, not only `.tsx`, and the
  rewind-port occurrence counts became a cross-file sum. Stage 2 then extracted `useAgentRunReceipt`,
  `useAgentOperationPolicy` and the run-source/stage derivations. **Orchestrator verification** (not
  the lane's claim): planting the marker `<RunCheckpointList` into the extracted
  `runWorkspace/useAgentRunReceipt.ts` turns the exact-owner assertion red (1 of 8) — the `.ts`
  admission genuinely guards extracted logic. **Recorded honestly: reverting the walker to `.tsx`-only
  is an *equivalent mutant today***, because no membership marker currently lives in a `.ts` file; the
  admission protects future extractions rather than a present one. File restored byte-identically.
- ✅ **AX1 — execution-policy dispatch seam.** Spec `.codex/ax1-policy-dispatch-seam.md`. No ADR: a
  behaviour-preserving refactor moves authority in neither direction. `classifyAgentExecutionCall`'s
  sixteen-arm `if (canonicalName === …)` chain became a frozen, exhaustively-typed
  `AGENT_EXECUTION_POLICY_DISPATCH_V1` keyed by canonical tool name, so a future lane adding a policy
  branch adds one Record line instead of a hunk in a 289-line shared function. The previously **dead**
  `executionPolicyBranch` tag (declared on all eighteen tools, read by nothing) now has a consumer
  that fails on drift — but it is deliberately **not** the dispatch key, because `validate_recipe` and
  `apply_recipe` share a tag and not a policy. Proven by a 132-row golden generated from the
  *unmodified* chain and committed **before** the refactor (`git show --stat` proves the refactor
  commit does not touch it); `agentExecutionPolicy.test.ts` is byte-identical to its base. The lane's
  load-bearing deviation: **the spec's own suggested `entry?.classify` guard would have made the
  prototype-pollution mutation an equivalent mutant**, so it implemented a falsifiable shape instead.
  **Orchestrator verification:** independently weakening that guard (`!== null` → `!== undefined`)
  turned 8 of 137 parity tests red; file restored byte-identically, sha256 `7cc5fa73…`.
  Honest cost: the file **grew** 1,694 → 1,761 lines — the seam is the deliverable, not the line count.
- ✅ **AX2 — deferred to Round 0b.** Not started; must rebase onto post-AX0 `main` and **re-derive**
  the `REGION_MEMBERSHIP` line numbers rather than trusting the spec, since AX0's extractions shift them.
- ✅ **AX3 — bundle runway.** Spec `.codex/ax3-bundle-runway.md`. Reserved four on-demand chunk roots
  before any lane emits a byte — `agent-brief-lazy/`, `agent-review-lazy/`, `agent-project-lazy/`,
  `agent-learn-lazy/` — the DT0 precedent applied to the Agent budget, all four summed with
  `agent-lazy` against the **unchanged** 300 kB fence as one family, so the gate now names which
  family spent a kilobyte. **No budget constant moved.** The lane's strongest evidence is its
  counterfactual: routing a probe module the old way put it in `dist/assets/` **and into the precache
  manifest** at install-precached `1117.96`/1118 kB — **with the gate still green, 0.04 kB to spare**.
  A module reached install precache silently under a fully green gate; that is the failure mode the
  reservation closes. The per-lane byte contract landed as `docs/agents/bundle-audit.md` §5.
  Two measured corrections to the program doc: install-precache headroom is **0.26 kB**, not 0.34; and
  because `__BUILD_SHA__` is stamped into the bundle, **a lane's before/after must be measured at one
  HEAD** or sha churn drifts every axis by ~0.1 kB and masquerades as feature cost.
- ✅ **AX4 — the authority round (docs only, no product code).** Spec `.codex/ax4-authority-round.md`.
  Seven ADRs drafted in one pass so six later lanes share one consent doctrine — *narrowed, counted,
  revocable, never deleted* — instead of inventing it in parallel: **0058** the Assignment (durable
  record above the run, `executionAuthority: 'none'` by type, resume re-prepares and re-consents),
  **0060** per-document interactive review (fourth *additive* profile; `project-l` byte-identical),
  **0061** segment-scoped preview consent (a **counted** allowance — ADR 0023's plan grant is
  uncounted), **0062** pre-authorized repair in the default posture (the ADR that ADR 0026's
  reachability section demanded), **0065** durable trust graduation (what persists is a **track
  record, never a grant**), **0066** the centaur turn, **0067** numeric verification evidence.
  **0063 and 0064 were released unused** — AX14 and AX10 each reached their own authority section and
  declined their number with arguments this session accepted. **0059 was deliberately not written:**
  the lane re-verified AX8's count-only recommendation against source and found **ADR 0025 contains no
  "never a figure" rule at all** — that rule lives only in a test comment
  (`agentRunBurndown.test.ts:509-511`), a serialization-scope decision. An unspent number is the
  better outcome. `AGENTS.md` gained the AX-envelope bullet and a guardrail clause that an ADR number
  comes from its program's schedule, never from scanning `docs/adr/`.

### Orchestrator gate sweep on the merged tree

lint **0 errors / 33 warnings** (ceiling held) · typecheck clean · build clean · Vitest **877 files
(876 passed, 1 skipped) / 11,330 tests (11,329 passed, 1 skipped)** — up from 872 / 11,159 · bundle
entry `298.09`/340, boot `521.09`/522, install-precached `1117.67`/1118 (**0.33 kB**), on-demand Agent
Run `281.38`/300 (**18.62 kB of program runway left, down from 19.60**), non-Agent on-demand
`214.27`/220 · `docs:check`, `automation:check`, `automation:artifacts:check`, `agent:parity:check`,
`ui:contract:check` all clean. Four lanes merged with **zero conflicts** — the file-ownership
discipline held.

**Not claimed.** No AX *feature* shipped in Round 0a — this round bought seams, roots, and doctrine,
nothing a user can see. AX1's parity is proven over its 132 enumerated scenarios, not over all inputs
and emphatically not over all goal text. AX3 bought attribution, not headroom: four empty rooms under
one 300 kB ceiling still leave ~18.6 kB for ~29 remaining lanes. **No ADR is owner-accepted** — all
seven are provisional in prose, and if the owner declines one, exactly one lane stalls. Parallel-safety
is improved, not proven: two lanes adding dispatch keys still touch one file, and the merge is now
line-local rather than hunk-overlapping. No Playwright config beyond `test:e2e:agent-run` was run, and
the billed live config was never run.

## Agent-experience (AX) — Round 0b and Round 1 substrate (2026-08-27)  🔵

Three more lanes landed, each implemented by a Fable subagent in its own worktree and verified by the
orchestrator. **A session usage limit killed all three mid-flight**; the lane that had been committing
incrementally lost nothing, the two that had not lost a full session of design work. *"Commit at every
green milestone" belongs in the opening brief, not the resume* — that is the durable lesson.

### Lanes

- ✅ **AX2 — the region seam.** Spec `.codex/ax2-region-seam.md`. The program's load-bearing lane, and
  it bought two things. **First**, the ten props all three regions received *byte-identically* now
  travel as `AgentRunCoreV1` over a context (`runWorkspace/agentRunCoreContext.ts`), **assembled fresh
  on every workspace render and deliberately never memoised**. That rule is not prose: the lane's M3
  froze the value with `useMemo(…, [])` and turned the workspace suite red 28 times over. Region props
  drop **56/49/65 → 46/39/55** and the three interfaces are now exported. **Second**, `REGION_MEMBERSHIP`
  stopped being one central matrix — each region declares its own markers in
  `runWorkspace/<Region>.membership.test.ts` over a shared, marker-free scanner
  (`src/test/agentRunRegionMembership.ts`), so two lanes touching different regions now touch different
  files. The scanner blanks comment prose (length-preserving, `check-ui-contract.ts` precedent) before
  the ownership scan, retiring IMP61D's marker-in-a-comment landmine **for this scanner** — proven by
  the M6-red / M7-green / M7b-red triple, where M7b shows a marker in a *string literal* still counts as
  code. The lane engaged the repo's React-identity catalogue honestly rather than skipping it: entry 6
  condemns a mutable object registered once, and this design inverts that shape.
  **Orchestrator verification** (not the lane's claim): removing the fail-closed `useAgentRunCore`
  guard turned 1 of 3 context tests red, and `runCore` is structurally a bare object literal with no
  `useMemo` anywhere near the provider. File restored byte-identically.
  **An honest process failure, reported rather than hidden:** a first e2e baseline was **discarded as
  invalid** because the lane edited the tree mid-suite and the dev server HMR'd, producing four phantom
  failures — the `docs/agents/e2e-discipline.md` rule, confirmed the hard way. Both counted runs (base
  87/87, tip 87/87) were on the shipped script against a quiet tree.
- ✅ **AX6 — the Assignment record.** Spec `.codex/ax6-assignment-record.md`, implemented against
  **ADR 0058**. The object the program was missing now exists: a named, durable, digest-sealed record
  carrying brief, constraints, success checks, scope, lifecycle and an append-only chain of segment
  references. **The lane escalated a genuine spec-versus-ADR contradiction rather than picking**: the
  spec mandated a new IndexedDB database plus a hand-maintained `PRIVATE_DATABASES` append, and ADR 0058
  decision 4 mandates `localStorage` under a `gimpshop:` key and explicitly rejects that alternative.
  **The ADR won**, and its argument is not new — it is inherited from the shipped
  `agentOperationPolicyStore.ts`, which chose the same thing under ADR 0014 because
  `clearGimpshopStorage` erases every `gimpshop:`-prefixed key with zero edits elsewhere: cleanup
  cannot be forgotten, whereas a forgotten `PRIVATE_DATABASES` append is a silent privacy hole. The
  orchestrator added two constraints the ADR did not carry — a bounded, **visible** `QuotaExceededError`
  path (a silently dropped record is AX3's silent-precache defect in another costume), and
  *reading never writes*. `executionAuthority: 'none'` is **parse-enforced, not merely typed**: the
  lane's M1 proved a tampered record with an honestly recomputed digest would otherwise parse.
  **Orchestrator verification:** independently widening that guard to accept any string turned 1 of 27
  record tests red; restored byte-identically. Verified live in a real browser — create an Assignment,
  hard-reload the tab, it survives, and starting a segment drafts the brief into the goal composer with
  **no run started and no review prompted**. Ships **unmounted** by design, so zero feature bytes.
- ✅ **AX7 — delegation profiles and the trust track record.** Spec `.codex/ax7-trust-track-record.md`.
  Round-1 substrate with **no production importer by design**: a strict closed-key codec for named
  *posture* bundles, a `localStorage` store on the same erase-path reasoning, and a pure per-class
  rollup over run history. **A profile can never carry a session grant** — mutation-proven from two
  directions (a grant-spelling injection into the serializer, and a storage touch in the codec's parse
  path), with `agentOperationAllowlist.test.ts` left **byte-unchanged**. All three claims the lane was
  told to distrust were confirmed stale or wrong: milestone mode already accepts an allowlist grant,
  `review-destructive-only` is unreachable by design, and the library carries **five** non-destructive
  classes, not two — "two" is only the trust dial's UI copy. The lane also **falsified its own spec's**
  `repairReverted` derivation (the ADR 0026 marker rides only the revert tool's null-class row, so the
  specced table computes constant zero) and replaced it with the `agentRunLimits.ts` pairing discipline.
  Bundle delta **zero to the byte**, proven by a same-HEAD A/B. What it will not claim is as valuable as
  what it will: **there is no per-class kept/undone rate**, because Keep/Undo is not journalled per
  mutation and a proven rewind truncates its own checkpoints — so it ships a documented run-level lower
  bound instead of an invented statistic.

### Orchestrator gate sweep on the merged tree

lint **0 errors / 33 warnings** (ceiling held) · typecheck clean · build clean · Vitest **891 files
(890 passed, 1 skipped) / 11,439 tests (11,438 passed, 1 skipped)** — up from 877 / 11,330 at the end of
Round 0a and 872 / 11,159 at the program's start · bundle entry `298.09`/340, boot `521.09`/522,
install-precached `1117.72`/1118 (**0.28 kB**), on-demand Agent Run `281.54`/300 (**18.46 kB of program
runway left**), non-Agent on-demand `214.27`/220 · `docs:check`, `automation:check`,
`automation:artifacts:check`, `agent:parity:check`, `ui:contract:check` all clean. **Seven lanes have
now merged with zero conflicts.**

### Corrections and a closed loop

`agentOperationPolicy.ts` and `agentOperationPolicyStore.ts` both described the operation-class enum as
**21 values**; `AGENT_OPERATION_CLASS_IDS_V1` has held **23** since ADR 0021. Found by AX7, verified by
count, corrected. Separately, AX2 flagged `PLAN.md:10068` ("IMP61C Half B still owes provisional ADR
0047") as contradicting the north star's reservation of 0047–0053 for Frontier M2–M7. **It does not:**
IMP61C *is* Frontier M3, and 0047 is precisely M3's reserved number, so the two statements agree. No
change; recorded so the question is not re-opened.

**Not claimed.** Round 0b bought a seam, not a feature — nothing a user can see shipped in any of these
three lanes, and AX6's strip is deliberately unmounted. **Whether the seam actually makes a Round-2 lane
cheaper is a claim only Round 2 can settle**, and AX2 declined to make it: parallel-safety is real for
the three region files and their membership tests, and explicitly *not* claimed for the parent
`AgentRunWorkspace.tsx`, `runWorkspace/types.ts`, `copy.ts`, or the Receipt/History/Settings/Auxiliary
props. AX6's segment chain never closes in the shipped app until AX9 wires it. AX7's numbers are proven
derived, not meaningful — nothing in AX measures edit quality. No `shipped`/`live`/`agentic` Playwright
config was run, and the billed live config never was.

## Agent-experience (AX) — Round 1 complete (2026-08-27)  🔵

- ✅ **AX5 — the brief object and the brief inbox.** Spec `.codex/ax5-brief-object-and-queue.md`. A
  handoff into a busy Agent Run now **queues instead of bouncing**: a closed versioned `AgentBriefV1`
  codec (with reserved `attachments`/`regions`/`scope` shapes for AX13/AX14/AX16), a bounded FIFO under
  `gimpshop:agentBriefInbox` that **refuses when full rather than evicting**, and a pump that promotes
  the head only when the pending draft, composer occupancy and live-run gates are **all** clear —
  peek-publish-then-remove, so a failed publish is recoverable rather than lost. Creative Studio's
  Delivery bounce and Run History's "Use as New Goal" both queue now.
  **Two measurements are the lane's real value.** Its spec instructed it to import `agentRunProtocol`
  for the shared guards; doing so **hoisted the protocol cluster into install-precache at 1133.09/1118
  — a live red gate, +15.39 kB.** It duplicated two small guards instead, test-pinned byte-identical to
  their originals. And deleting the chunk pin (M7) put the modules into precached `assets/` at
  **1120.07/1118**, over budget — ~2.4 kB is the measured cost of forgetting a pin. This is also the
  **AX3↔AX5 seam closing from both sides**: AX3 reserved the root everywhere but could not write the
  pin (a dead pin fails the gate); AX5 wrote the one pin. Both reports state their half.
  **Orchestrator verification:** removing the live-run gate from the pump turned 3 of 10 tests red;
  restored byte-identically.
  **Known gap, by design and stated plainly:** no surface lists the queue yet, and the pump arms only
  after a same-session enqueue — a brief queued and then reloaded into sits until then. AX9/AX18 own it.
- ✅ **AX8 — run cost disclosure, and the number that was not written.** Spec
  `.codex/ax8-cost-disclosure.md`. Shipped **option (c): counts, never currency**, and **ADR 0059 was
  not minted** — the lane independently re-verified that `grep -in "figure"` over ADR 0025 returns
  *nothing*, and that the "never a figure" rule exists only as a test comment at
  `agentRunBurndown.test.ts:509-511`. The BYO-key arming card now states what arming buys in the
  provider's own unit — at most `maxTurns × MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` requests, the
  recipient by name, and the compare dialog's exact words, *"never a cost or a price"*.
  **The hard gate paid off twice.** The lane was told to confirm at runtime that `activeProviderVariant`
  is null for BYO-key before writing copy. It is — and the check found something worse than predicted:
  the settings panel affirmatively tells a BYO-key operator that the run *"makes no network request"*
  on a run that will hit `api.openai.com`. Reported, not fixed (a Round-2 workspace lane owns it).
  A turn-1 key failure also no longer reads as an agent failure: source-scoped BYO copy replaces
  *"Gemini is temporarily unavailable. Wait a moment"* on an OpenAI run, with **zero workspace edits**.
  A live "test this key" probe was **escalated, not built** — it is a third gesture beyond ADR 0046's
  two and needs that ADR amended.
  **Orchestrator verification:** injecting a `$` into the arming card turned the extended currency guard
  red; and `git diff 102fb644` over both original guard tests is **empty** — they were extended, never
  weakened. Restored byte-identically.

**Bundle ruling (orchestrator).** AX5 measured +2.65 kB on the Agent family and **escalated before
landing**, exactly as `docs/agents/bundle-audit.md` §5.2 requires of a lane over 2 kB. **Accepted**, on
four grounds: boot and install-precache deltas are **0.00** (the two tightest budgets are untouched);
the 2.31 kB sits in the dedicated on-demand `agent-brief-lazy/` root and is confirmed absent from the
precache manifest; it is *foundational* — AX13/AX14/AX15/AX16 consume `AgentBriefV1` instead of each
inventing one, so the cost amortises across four lanes; and the lane proved the cheaper-looking
alternative was 6× worse. **Consequence for every later lane: runway is now 15.64 kB across ~24
remaining lanes — about 0.65 kB each. A brief-consuming lane that builds a parallel structure instead
of reusing this one will be sent back.**

### Orchestrator gate sweep

lint **0 errors / 33 warnings** · typecheck · build · Vitest **897 files / 11,505 tests (11,504 passed,
1 skipped)** — from 872 / 11,159 at the program's start · bundle entry `298.08`/340, boot `521.08`/522,
install-precached `1117.67`/1118, on-demand Agent Run `284.36`/300 **[agent-lazy 282.05,
agent-brief-lazy 2.31]** — AX3's per-family attribution now visible in the gate line — non-Agent
`214.70`/220 · docs/automation/artifacts/parity/ui-contract all clean. **Nine lanes merged**; the only
conflict in the program so far was one `CHANGELOG.md` append, resolved by concatenation exactly as §10
predicted.

## Agent-experience (AX) — Round 2: the run loop (2026-08-27)  🔵

**Four lanes in parallel — the first round to test whether AX2's seam bought real parallelism. It did:
three region lanes and the workspace lane ran concurrently and merged with exactly one conflict, a
`CHANGELOG.md` append resolved by concatenation.**

- ✅ **AX9 — park and resume.** Spec `.codex/ax9-park-and-resume.md`. Corrected the round's framing: the
  panel-close guard was never missing (IMP47's cost-stating confirm); what was missing was **the tab
  door** and a non-destructive way through the panel door. Shipped a run-scoped `beforeunload`
  registered exactly while a stage is nonterminal, **Park Run & Close** as a third door offered *iff*
  the checkpoint writer's own refusal predicate says the save would succeed, and mid-goal rehydration
  under ADR 0058 — Park retains goal text as an authority-free Assignment record and resume drafts it
  back **only when its digest equals the checkpoint's own plan digest**. Both inherited handoffs
  honoured: **AX6's segment chain now closes** and **AX5's brief pump arms at workspace mount** — each
  had zero production callers before this lane.
  **It also found and fixed a latent shipped defect**: modern Chrome reports client rects for a closed
  `<details>`' content-visibility-hidden children, so the sheet's modal focus walk disagreed with
  native Tab order and **focus could escape the modal**. Fixed with `checkVisibility()`, attributed at
  baseline in a throwaway worktree.
  **Two of its own specced mutations were exposed as equivalent over layered guards** — the legacy
  `Event.returnValue` cancel alias, and the draft path's stage re-clear — and each test was
  strengthened until the red was real. **Orchestrator verification:** inverting the Assignment
  authority guard so a non-`'none'` value parses turned 1 of 34 tests red across the record and park
  suites; restored byte-identically.
- ✅ **AX10 — goal composition.** Spec `.codex/ax10-goal-composition.md`. When preflight settles on
  `too-vague` for a reason an interview can serve, clarifier chips **append their exact visible words**
  to the operator's goal — byte-preserving, cap-guarded (disabled, never clipped), stack-guarded, and
  scanned against the very tokens the policy grammar refuses. **ADR 0064 stays unminted**: append is
  strictly narrower than four whole-textarea overwrites already shipping. It built **no** second
  capability surface, having confirmed `AgentCapabilityBrowser` already reasons over nine live document
  flags. Its own M4 survived as an equivalent mutant (reason-keying subsumes the admissibility check)
  and went six-red once every layer was neutralised. **+0.88 kB — under the line, no escalation.**
- ✅ **AX11 — decision surfaces.** Spec `.codex/ax11-decision-surfaces.md`. **The honest answer to
  partial acceptance is that it is impossible, and the lane says so.** The undo fence is *positional*,
  not class-based: every deferred card is already a non-destructive ADR 0010/0021 class and a middle
  edit still refuses, because a forward inverse would trip `foreign-commands-after-run` and destroy
  whole-run rollback plus all seven checkpoints. So the lane made the **provable** set cheap — Keep All
  Passed in one press, Undo the newest suffix behind the two-press destructive grammar, and *words*
  rather than a button for the blocked set, naming whole-run rollback as the sound route. Non-newest
  cards state the positional fact **before** the press and keep their button enabled, because a
  disabled mystery button is the named anti-pattern. Also corrected `RunCheckpointList.tsx`'s stale
  "at most three rows" to seven. **Escalated at +2.41 kB; the orchestrator directed option (c)** —
  defer the Refine card mount, since it renders nothing until AX9 wires it — landing at **+1.77 kB**.
  Copy trims were **refused**: the program does not buy runway with legibility.
- ✅ **AX12 — narrative.** Spec `.codex/ax12-narrative-and-waiting.md`. Four surfaces: an away digest
  as a pure projection over the bounded journal, a **session-measured** wait estimate (median of this
  device's own latencies, labelled "in this session", no countdown or percentage can render), a
  seven-kind failure story failing closed to nothing for unknown codes, and a closed attention-reason
  seam. It extended **AX8's BYO seam to all five remaining wrong-company codes**, so an OpenAI BYO run
  no longer reads *"Gemini is temporarily unavailable"* mid-turn. **Escalated at +2.07 kB and was
  accepted as measured**; its offer to drop the 45-second honesty sentence for 0.1 kB was **refused**.
  Honest to the end: it flagged that the wait-estimate line was the one item it could verify only in
  jsdom, because a mocked route cannot hold a stream open.

### Orchestrator gate sweep

lint **0 errors / 33 warnings** · typecheck · build · Vitest **906 files / 11,635 tests (11,634 passed,
1 skipped)** — from 872 / 11,159 at the program's start · docs/automation/artifacts/parity/ui-contract
all clean · **13 lanes merged, 2 CHANGELOG conflicts total across the whole program.**

### ⚠️ The runway is now the binding constraint — an owner decision is due

| budget | measured | limit | headroom |
| --- | --- | --- | --- |
| on-demand Agent Run | **293.11** | 300 | **6.89 kB** |
| install-precached | **1117.89** | 1118 | **0.11 kB** |

**Twenty-one lanes remain and 6.89 kB is 0.33 kB each** — below what any lane in Rounds 0–2 achieved
except the deliberately unmounted ones. Rounds 3–6 cannot land as designed against this fence.

The cause is not sprawl; it is arithmetic plus one accounting truth this round established:
**unmounted is deferred, not free.** AX6 and AX7 honestly reported zero bytes because nothing imported
them; ~3.1 kB arrived the moment AX9 wired the handoff, landing on AX9's measurement. Roughly 3 kB of
what looks like Round 2's spend is Round 1's features finally being paid for. Splitting cannot help —
**all five `agent-*-lazy/` roots sum against the one 300 kB fence**; three lanes re-derived that
independently this round.

**This is an owner call and it is deliberately not being made here.** `check-bundle-budget.ts` states
the on-demand budget is "an aggregate (rather than a feature-size exemption)", and `AGENTS.md` names
raising a fence to fit a feature as the anti-pattern — while the repo *has* repriced twice before
(boot 520→521 in IMP53; precache 1116→1118 for the `recipes.ts` split), each as its own deliberate,
measured act. The honest options are a measured reprice of the Agent on-demand fence *with the trade
stated* (only operators who open Agent Run pay; boot and install are untouched), or a scope decision
about which of the remaining 21 lanes ship. **Nothing further should land against a 0.11 kB
install-precache headroom without that decision.**

## Agent-experience (AX) — the zero-byte round (2026-08-27)  🔵

With the runway at 6.89 kB and the fence decision pending, four lanes were reordered out of Rounds 5–6
and run under a **lib-only** constraint: ship the pure modules, mount nothing, target a 0.00 kB delta.
**All four complied. Their combined cost was +0.18 kB** — a single provider instruction sentence.

- ✅ **AX22 — numeric verification substrate.** Spec `.codex/ax22-numeric-verification.md`, ADR 0067.
  Two inert modules plus one taught sentence. The record — never the verdict — is the evidence:
  `buildAgentNumericVerificationV1` **re-derives every condition from the underlying measurements**, so
  a forged evaluation carrying `verdict: 'pass'` over an unverifiable assertion is still refused
  (M5 proves the re-check is load-bearing rather than inherited from the evaluator). `agentOutcomeAssertion.ts`
  invariant 2 stands unamended. It **claims no budget relief** and changed no budget constant — the
  IMP61B grave, avoided by name. Landed as **substrate and a handoff, not a working feature**: the fence
  is byte-unchanged until AX23 applies the committed H1–H4 patch, and the lane says so plainly.
- ✅ **AX24 — earned autonomy, lib half.** Spec `.codex/ax24-earned-autonomy.md`, ADR 0065.
  **The lane escalated a head-on spec-versus-ADR collision instead of picking**, exactly as §8b requires:
  its spec mandated a persisted acceptance that re-mints grants on load; ADR 0065 forbids it in terms
  ("Nothing restores a grant on load, under any wording"). The ADR won, and what replaced it is better
  than either document asked for — **the only durable object is a tighten-only suppression memory** that
  can remove offers and never create one, and fails *unreadable → no offers*. Eligibility is judged from
  derived evidence; accepting still takes one human click per session through the ordinary grant path.
  The friction win is stated honestly: **four gestures become one, per session, per earned class — never
  zero.** ADR 0010's "no remember-this" sentence needed no amendment and `agentOperationAllowlist.ts`
  gained zero edits. **Orchestrator verification:** widening the offer ceiling from the dial's manual
  surface to the full library set turned **7 of 36** tests red; restored byte-identically.
- ✅ **AX27 — taste ledger, lib half.** Spec `.codex/ax27-taste-ledger.md`. Bounded integer tallies with
  a five-decision minimum and tie-silence, 255-cap floor-halving decay, reading-never-writes, and
  inspect/reset as library functions. **Its value is mostly what it refused to build:** Compare Options
  is a closed monotone triple, the starters are two items, and `proposalParameterDeltas` carries no
  before-values — so there is nothing rankable and no parameter delta to learn from. It says so rather
  than inventing a statistic. Part (b), injecting a behavioural prior into the provider request, was
  **not built and is recommended to stay unbuilt**. It also corrected the record: the "remember kept
  result" checkbox **does** have consumers, contrary to the ideation note.
- ✅ **AX30 — critic bench, and FA7's first measurement.** Spec `.codex/ax30-critic-bench.md`. Eight pure
  deterministic critics over receipts the harness already holds, with a taste-free lexicon enforced by
  test. It argued the **diagnosis-versus-outcome-target** distinction rather than glossing it: a critic
  runs *after* the commit, is invisible to the model, and drives nothing, so it may read the bins and
  percentiles the outcome vocabulary deliberately excludes — and `AGENT_OUTCOME_METRICS` is untouched.
  A cross-model judge was recommended against and not built.
  **FA7 now has a measurement.** The instrument has had none since IMP61A. The committed
  `agent-local-planner-v1` row, verified independently by the orchestrator: **28 tasks — 11 pass,
  13 unverifiable, 4 refused (3× `goal-unsafe-for-local-planner`, 1× `goal-unmatched`), 0 fail.** The 13
  unverifiable are exactly the tasks whose predicate needs document-space image evidence that has not
  shipped. That is an honest absence, **not "almost 24 of 28 passing"**, and no test asserts a pass rate.
  **Its M8 is the round's most useful finding:** a static import of the critic from the boot graph passed
  **every byte gate green** (install-precache 1117.79 → 1117.90/1118) and was caught only by the lane's
  own import sweep — AX3's silent-landing failure mode reproduced live. With the `agent-learn` pin now
  in place the same mutation goes **gate-red at 1118.81/1118**.

### Orchestrator gate sweep

lint **0 errors / 33 warnings** · typecheck · build · Vitest **910 files / 11,787 tests (11,786 passed,
1 skipped)** — from 872 / 11,159 at the program's start · bundle entry `298.11`/340, boot `521.14`/522,
install-precached `1117.80`/1118 (**0.20 kB**), on-demand Agent Run `293.29`/300 (**6.71 kB runway**),
non-Agent `214.69`/220 · all five checkers clean. **17 lanes merged.**

### Where the program stands

**Sixteen of the thirty-three lanes remain, and every one of them ships UI.** Three of the four lanes
above additionally left a *measured* deferred bill for whoever wires them — AX22 ≈2.25 kB, AX27 ≈1.80 kB,
AX24 ≈4.8 kB (its own pair plus AX7's track record arriving with its first consumer). Against 6.71 kB of
runway, **the wiring alone exceeds what remains**, before a line of JSX. The fence decision is now the
program's gating item, not a caution.

## Agent-experience (AX) — Round 3/4 batch: briefing, carry, restore, touch (2026-08-27)  🔵

Four lanes, disjoint ownership, run against the repriced fence. **Two escalated over the 2 kB line and
both were accepted as measured; four separate offers to trim honest copy were refused.**

- ✅ **AX14 — region briefs.** Spatial delegation on ordinal slots with the **wire and the policy
  byte-identical**. The composer gains a "Point at a Stored Selection" picker whose click *appends* the
  canonical `Load saved selection N.` — minted from the wire-contract bounds, never hand-written digits
  — and a binding readout that asks the **real** `classifyAgentExecutionCall` about every slot the goal
  names. The renumbering hazard is answered live: M3 proved that deleting a slot flips the readout from
  "Face" to "Shirt" under the operator's eyes while the goal text stays put. **ADR 0063 confirmed
  unnecessary and released.** +2.16 kB, escalated and accepted.
- ✅ **AX19 — the segment carry.** **The lane refused to build its own §3.3.** ADR 0061 Decision 3 kills
  a grant "at … continuation seam (a new run id)" and Decision 4's count is *observations within a
  segment*, not segments — so a cross-seam counted grant is contradicted by name. It shipped the carry
  half alone: posture, preview binding, plan-mode arm and the unserved-clause remainder cross the seam;
  **consent never does.** Its `segment-source-changed` refusal closes a real silent-provider-switch
  hole. **Two of its specced mutations were exposed as equivalent over layered guards** (M4's ordering
  is defensive, not load-bearing; M10's consent revocation is enforced independently at three shipped
  layers) and it wrote a harder one (M10b) rather than claim a proof it did not have.
  **Its most valuable finding is a program constraint:** pinning a *new* chunk costs about **+0.11 kB of
  install-precache in preload-edge strings alone**, and with value imports its pinned chunk hoisted
  `agentLocalPlanner` into a shared precached chunk — **install-precache 1146.68 kB, gate RED at
  +28.68**. It withdrew the pin; `vite.config.ts` ends byte-identical. Against ~0.13 kB of precache
  headroom this means **a lane can rarely afford to mint a new pinned root at all**. +0.88 kB.
- ✅ **AX21 — the Library restore point.** A durable road back **without touching what IMP61C Half B is
  blocked on** — explicitly not byte-exact in-place restore, and Half B is neither closed nor weakened.
  One ordinary Library version is minted at the operator's own Run press, behind six fail-closed
  refusals: it **refuses at the version cap rather than evicting a hand-saved version**, and never
  silently downgrades editable→flattened. The offer reads "Reopen pre-run version" and the copy carries
  all three limits — new tab, current document unchanged, post-run-start edits absent. Capture measured
  **≈0.94 s** on a 2000×1500 four-layer noise document. M8 (making the field required on decode) turned
  **26 of 43** store tests red, including a pre-AX21 seven-name row — the additive-optional contract is
  real. +2.20 kB, escalated and accepted. **Orchestrator note:** it shipped dormant behind three
  optional props; the activation patch it specified verbatim is applied in this round (see below).
- ✅ **AX33 — touch review, and a live shipped defect.** The lane's first finding was a **desktop** bug:
  the Keep Edit / Undo Edit consent pair used `sm:grid-cols-2`, a *viewport* query that is always true
  beside the canvas, so consent buttons rendered ~154 px wide inside the 380 px column at every desktop
  size. Fixed with **zero new CSS** by moving three grids onto the shipped container query. The
  swipe-never-approves invariant is proven by **real CDP touch drags**, not synthetic events, and its
  mutation reddened both the source guard and the e2e. It **refused to build a mobile before/after
  toggle**: below 480 px of container, Side-by-side already *is* the stacked mobile diff. §3.6.2 was
  measured (inside hash noise, but the group's only new boot-charged rule) and declined. ~+0.04 kB.

### Orchestrator integration and verification

**The merge needed a hand.** AX14 and AX19 both touched `GoalComposer.tsx`; a mechanical
concatenate-both-sides resolution — correct for `CHANGELOG.md`, wrong for code — produced a duplicate
`RunContinuationSummary` import that `tsc` caught immediately. Resolved by keeping AX19's superset
import and dropping AX14's single-symbol line. **Recorded because the auto-resolver is only safe for
append-only files, and this round is where that stopped being true.**

**AX21's activation applied by the orchestrator**, exactly as its report specified: three optional
props (`captureLibrarySnapshot`, `runIdRef`, `stage`) on the `AgentRunHistoryRegion` mount, which sits
outside the run-core provider — the falsification AX21 recorded against its own spec §3.7. Without it
the lane would have shipped a feature that never captures. Verified: typecheck clean, the restore-point,
regions and membership suites green, full suite unchanged at 922 files / 11,923 tests, +0.02 kB.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **923 files / 11,924 tests
(11,923 passed, 1 skipped)** · bundle entry `298.11`/340, boot `521.15`/522, install-precached
`1117.82`/1118, on-demand Agent Run `298.58`/**355** (**56.42 kB runway**), non-Agent `214.70`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **21 lanes merged.**

## Agent-experience (AX) — Round 5: repair, provenance, plan editing, segment consent (2026-08-27/28)  🔵

Four lanes landed serially against ADR 0062 (pre-authorized repair), the provenance-manifest decision,
and ADR 0061 (segment-scoped preview consent) — the last two explicitly built on the first two's H1–H3
handoffs.

- ✅ **AX32 — procedure provenance.** A pure manifest/envelope projection over an existing procedure
  export, plus an import-review card behind a first-use gesture. Signing was **dropped for v1** in
  favor of shipping a digest; sanitization ships as **disclosure, not default stripping** — both
  recorded as deliberate scope cuts rather than deferred work. Recorded two implementation deviations:
  `main` moved between the spec's read and the lane's start, and the inherited
  `agentProcedureProvenanceV1.test.ts` fixture needed a rebase-driven correction. Pinned to
  `agent-learn-lazy`.
- ✅ **AX25 — informed repair, Half A′.** Ships the retry outlook on the repair-offer card — predicted
  direction and distance from the last attempt — as a pure projection with no wiring into an actual
  retry. Explicitly **does not** ship Half B (the pre-authorization grant module) as running behavior:
  with AX23's handoff unlanded at the time, no grant is minted, no auto-revert fires, and no
  auto-preview renders. Handed H1–H3 to AX23 as exact file:line edits. Its own mutation audit records a
  fail-closed null-vs-zero distinction (M5: `previousDistanceBp === null` means "no previous attempt",
  never `0`) as the one most likely to be silently broken by a later edit.
- ✅ **AX26 — the plan board.** Adds a tighten-only plan-edit algebra (`agentPlanEdit.ts`) and a
  durable per-step tally, keeping the existing two-gesture (approve/decline) admission model —
  editing narrows a plan, it never patches an approved one. Touched one file outside its own
  ownership, flagged rather than silently expanded: `touchConsentInvariant.test.ts` (owned by AX33)
  scans `PlanReviewCard.tsx`'s source text for handler names and cannot distinguish a forwarded
  `onEditChange` prop from a DOM handler, so the lane added `'onEditChange='` to that file's per-file
  allowlist with a justifying comment, leaving the actual touch-ban assertions untouched. **Orchestrator
  verified this independently**: widening the allowlist further changes nothing (the allowlist alone
  doesn't enforce the ban), while planting a real `onTouchEnd` handler in `PlanReviewCard.tsx` turns
  2/16 tests red — the actual touch-ban scan still works. Both probes restored byte-identically.
- ✅ **AX23 — segment-scoped preview consent (ADR 0061).** Wires ADR 0061 end to end and completes
  AX25's H1–H3 repair handoff. **Found and fixed a real bug along the way**:
  `agentRunDocumentGeneration()` is a non-idempotent publish-order counter, so calling it a second time
  at outcome-evaluation always read as spurious drift — AX25's pre-authorized repair grant would have
  *always* refused to consume, shipping silently broken. Fixed by capturing the generation once per
  turn and reusing it for both mint and consume. **Orchestrator independently mutation-verified this**:
  re-deriving the generation live at the consume site (rather than reusing the captured value) turns
  `AgentRunWorkspace.preauthorizedRepair.test.tsx` red (1 failed / 1 passed), confirming the fix is
  load-bearing; restored byte-identically after. The lane also strengthened its own M3 proof after
  finding the spec's suggested version (checking that a consent chip disappears) survives the mutation
  it's meant to catch — the underlying grant ref stays live with no visible sign — and while
  strengthening it, found a second real bug: the primary consent checkbox's untick didn't recognize a
  segment-consented generation, leaving the grant live for the next preview. Reported honestly that its
  M5 mutation did not reproduce in the RTL harness, and that AX25's auto-preview exercise is not yet
  reachable because nothing reads `repairOriginRef` — a documented gap, not a claimed pass. Updated ADR
  0061's Status/Consequences sections to record the actual shipped outcome.

Gate sweep after AX23: lint **0 errors / 33 warnings** · typecheck · build · Vitest **936 files /
12,061 tests (12,060 passed, 1 skipped)** · bundle entry `298.10`/340, boot `521.14`/522,
install-precached `1117.76`/1118, on-demand Agent Run `306.97`/**355** [agent-lazy 301.23,
agent-brief-lazy 2.31, agent-learn-lazy 3.43] (**48.03 kB runway**), non-Agent `214.69`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **25 lanes merged.**

## Agent-experience AX13 — reference attachments (2026-08-28)  ⚠️

Adds a reference-attachment strip to the goal composer: drop or pick local images, inspect them, and
choose whether to append a bounded description to the goal text — with a separate, enumerated
disclosure of what's actually sent to the provider (`agentBriefAttachmentDisclosure.ts`). Per the
binding orchestrator amendment, the drop path's four size/dimension limits are enforced by a **narrow
local header probe** the lane wrote itself, with **zero import** from
`src/lib/image/encodedDimensions.ts` — avoiding the precache hazard a forecast pass had found in the
spec's original design (importing the install-precached `ProjectAutomationWorkspace` chunk's decoder
would have forced a new shared `assets/` chunk into precache). The lane's `agent-brief-lazy` chunk
binding did not hold as specced — the prefix match is case-sensitive and its files are under
`src/ui/…`, not `src/lib/automation/agent/agentBrief` — so its modules fold into `agent-lazy` instead;
not a budget problem, since all five Agent roots sum against one fence.

**Recorded three implementation deviations** in its own spec: the recipient-copy scanner was rebased
to admit both `.ts` and `.tsx`; M9's prescribed marker-collision mutation is no longer reachable
because `AgentBriefAttachmentStrip.tsx` sits outside the region-membership walker's scanned paths (a
recorded blind spot, not silently patched over); and Part B (a proposed goal-history parameter-delta
surface) is blocked pending an orchestrator-assigned ADR number, since both 0066 and 0067 are already
taken by AX31 and AX22.

**The lane's own process crashed before writing its report or running its final verification pass** —
`codex exec` exited with an empty last-message and zero commits, leaving ~2,900 lines of implementation
and tests uncommitted in the worktree. The orchestrator snapshotted the dirty tree as a `wip` commit
before it could be lost, then ran the full verification pass itself: typecheck clean; targeted and full
Vitest green (939 files / 12,077 tests, then 941/12,089 after the fix below); lint at the **0 errors /
33 warning** ceiling. **The bundle gate initially failed** — a same-fork-point comparison found install-
precache at `1118.01`/1118, **0.01 kB over budget**, because the new attachment strip imported
`Paperclip` from `lucide-react`, the only icon in the file unused anywhere else in the app, pulling
+870 raw bytes into the shared, install-precached `icons` chunk. **Fixed by the orchestrator**: swapped
the header icon to `Images`, already precached and already imported in the same file for another
purpose. Rebuilt clean at `1117.88`/1118 (**0.12 kB runway remaining — the tightest point yet**).

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **941 files / 12,089 tests
(12,088 passed, 1 skipped)** · bundle entry `298.11`/340, boot `521.21`/522, install-precached
`1117.88`/**1118** (**0.12 kB runway**), on-demand Agent Run `316.06`/355 [agent-lazy 310.32,
agent-brief-lazy 2.31, agent-learn-lazy 3.44] (**38.94 kB runway**), non-Agent `214.70`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **26 lanes merged.** ⚠️ marked because
install-precache runway is now critically thin: any further lane that shifts a shared chunk's byte
count — a new icon, a new dependency, even certain import-order changes — risks tipping the gate red,
and there is no more slack to spend without either trimming an existing precached chunk or a measured,
justified reprice of the 1118 kB constant itself.

## Agent-experience (AX) — the Sol round: five lanes planned and built autonomously (2026-08-28)  🔵

The owner moved implementation to Codex on `gpt-5.6-sol` at `ultra` effort, with an explicit mandate to
plan, handle edge cases, and decide rather than ask. Seven lanes ran concurrently in detached
worktrees. **Three launch attempts were needed and the first two failures are worth recording**: the
handoff script blocks forever on `Reading additional input from stdin...` unless stdin is closed, and
`nohup … &` alone does **not** survive the launching shell — every lane died ~90 s in with `exit=0`,
`produced_work=NO`, and a log ending mid-read. A `setsid` double-fork launcher fixed it; the surviving
lanes all show `ppid=1`. **`exit=0` never means a lane did anything** — the receipt's `produced_work`
field is the only honest signal, and it read `NO` for all five on the failed attempts.

**The orchestrator repriced install-precache 1118 → 1120 kB** against a measured 1117.97 kB before the
round started. The prior reprice's 0.90 kB had been spent down to **0.03 kB** by ordinary hash-cascade
accounting across 25+ lanes plus the ADR 0060 profile literal — no new precached feature, just the
per-merge cost of renaming ~65 chunk hashes. Per-lane allocations were then handed out explicitly
(boot ≤0.60 for AX15a, precache ≤0.30 for AX20, ≤0.25 for AX29/AX31, 0.00 for AX16), because the
lanes' own amendments all cited a stale 0.18 kB figure.

- ✅ **AX20 — the overnight shift.** Durable local not-before floors for already-approved Jobs land
  live; the full shift controller and banner ship dormant. It measured the minimum subset **first** as
  instructed and finished at **+0.22 kB precache against its ≤0.30 allocation**. It kept the honesty
  the spec demanded: the tab must stay open, there is no service-worker execution path, and a floor is
  never a punctuality promise. **Orchestrator-verified by mutation**: deleting the transactional claim
  recheck (`database.ts:968`) turns `refuses a direct claim before the durable not-before floor` red —
  the coordinator's sibling filter does **not** mask it, so the two guards are genuinely independent
  rather than the equivalent-mutant pair they resemble. Restored byte-identically (sha256 match).
- ✅ **AX17 — project fan-out, second attempt.** Its first attempt correctly **stopped without writing
  code** because ADR 0060's fourth authority profile did not exist and was outside its ownership. The
  orchestrator minted `project-review-l` exactly as Decision 1 specifies and confirmed the ADR, then
  relaunched it scoped to build dormant. It shipped 5,346 lines of plan/ledger/store/conductor/panel
  as pure isolated modules at **+0.03 kB precache, 0.00 boot**, with no live mount. Its own final
  adversarial review caught a bypass in its own store — `create()` accepting an already-progressed
  ledger — and closed it in `f26bf490`. **Orchestrator-verified**: dropping only the freshness guard,
  leaving its two siblings on the same line intact, turns the store test red. Restored byte-identically.
- ✅ **AX16 — the project scope pill.** Built inside the Agent chunk per its amended criterion 9, at
  **+0.03 kB precache / +0.02 boot** (hash noise). It respected its ownership boundary exactly:
  `ProjectDetail`, `ProjectAutomationWorkspace` and the `libraryStore` hub actions are untouched, so
  the hub multi-select → "Brief the agent" gesture stays deferred and the pill renders nothing until a
  later lane supplies a scope. **Its process was killed before it could write a report**; the
  orchestrator committed its in-progress deviation record and verified it independently.
- ✅ **AX29 — the ghost run.** A keyless, on-device preview that plans the typed goal and stages every
  previewable step in a disposable branch, proving exact document/history/generation restoration before
  resolving. If any step of the family cannot be previewed, the **whole** ghost refuses — no partial
  thumbnail. **+0.04 kB precache.** It reported one gate not green — the Agent Run browser suite at
  90/91 — and, rather than claim a flake, reproduced the failure in an isolated clean worktree at the
  branch point. **The orchestrator independently confirmed it**: the test fails on `main` with AX29 not
  merged. AX29 also flagged that it could not write its own `CHANGELOG.md` entry because that file is
  outside its ownership; the orchestrator added it.
- ⬜ **AX15a — the standing project brief. Built, verified, and deliberately NOT landed.** It stopped
  on the budget condition rather than weaken validation or widen a fence, and it was right to: the
  measured cost is **+0.79 kB boot against its ≤0.60 allocation and +0.78 kB precache against 0.00**,
  taking the boot gate **red at 522.04/522.00**. **Orchestrator-verified by building the branch
  directly** — the gate is red exactly as reported. The lane also correctly argued that the
  dormant-module fallback does not apply here, because the deliverable *is* live `libraryDb`
  persistence and `libraryStore` actions; making it unreachable would delete the feature rather than
  defer its cost. **The judgment call is the orchestrator's and it is to defer.** Boot is the budget
  this repo defends hardest, it is paid by every user before first paint, and AX15a delivers **nothing
  user-visible on its own** — it is substrate for AX15b, which is itself deferred. Repricing boot for
  an unreachable feature with no scheduled consumer would be the weakest justification in that
  constant's history. The branch is kept; the standalone bill AX15b would inherit is **+920 B gzip**
  (`libraryDb` +640 B, `libraryStore` +280 B).

### The regression this round caught, and the one the unit suite could not

Verifying AX29's honest 90/91 report surfaced a **real shipped defect on `main`**, and bisect pinned
it: the first-screen e2e passes at `7fabbbc5` and fails once **AX13** landed. AX13's reference-
attachment strip mounted *between the goal and the primary action* and rendered always-expanded,
pushing **Prepare Exact Preview about 35 px past the fold at 390×720** — measured, not estimated: the
action sat at y 710–754 inside a scroll container ending at 719. The shipped guarantee that "the goal
and the current next action stay together on the first screen" was broken for every mobile-width user,
and **12,273 unit tests were green the whole time** — no unit test covers the geometry.

Fixed by the orchestrator in two steps, neither of which trims a word of copy: the strip is collapsed
into the shared `intakeDisclosure` its four siblings already use, and moved **below** the primary
action, where Plan Mode, Run source and Starters & Recent Goals already sit. AX13 had put it in the one
position that breaks the pattern. **`npm run test:e2e:agent-run` is 91/91**, up from the 90/91 AX29
inherited. The lesson for the remaining lanes: an intake surface added above the primary action is a
mobile-layout regression that only the browser gate can see.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **955 files / 12,273 tests
(12,272 passed, 1 skipped)** · Agent Run e2e **91/91** · bundle entry `298.14`/340, boot `521.25`/522,
install-precached `1118.35`/**1120**, on-demand Agent Run `322.67`/355 [agent-lazy 312.26,
agent-brief-lazy 2.31, agent-learn-lazy 8.10], non-Agent `214.72`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **30 lanes merged**, AX15a deferred, AX18 and AX31
still running, AX28 still blocked on the owner.

## Agent-experience (AX) — the budget decision, AX15a, AX18, and AX28 unblocked (2026-08-28)  🔵

**The owner raised two fences and ruled on the last blocked lane.** Boot **522 → 524 kB** and
install-precache **1120 → 1122 kB**, measured against boot 521.25 / precache 1118.35, with the argument
written into the constants themselves.

**The finding that drove the reprice corrects the AX28 amendment.** `assets/toolRegistry-*.js` is
**both a modulepreload and an install-precached chunk** — verified in `dist/index.html` and
`dist/precache-manifest.json` — so a byte added there is **charged twice**. AX28's synchronous mint
witness lands in exactly that chunk. At the old fences its expected **+0.89 kB reddened boot at
522.14**, while precache, with 1.65 kB free, would have passed. The 2026-08-27 amendment called
install-precache "the real and larger overrun": true of magnitude, **false about which fence breaks
first**. Boot was the blocker all along.

- ✅ **AX18 — the Review inbox.** A lazy Project Hub review inbox at **0.00 kB boot, 0.00 kB precache**,
  +1.98 kB Agent, widening no decision authority, persistence, provider, or eager-bundle boundary. All
  16 changed paths inside its ownership list.
- ✅ **AX15a — the standing project brief, landed after all.** Held back one round on value-per-byte
  grounds (it is substrate for the deferred AX15b and delivers nothing user-visible alone); the owner
  ruled it should land once boot had room. Measured **+0.77 kB boot / +0.77 kB precache**, landing at
  boot `522.02`/524. Brief records, `libraryDb` persistence with 400-char objective / 6-line /
  240-char-line / 160-char-decision / 24-decision caps, and three `libraryStore` actions, all on the
  existing atomic `mutateProject` path. **Orchestrator-verified by mutation**: adding `brief` to
  `toSyncableProject` in `syncEngine.ts` turns `projectBriefCloudBoundary.test.ts` red — the privacy
  boundary keeping briefs and decision ledgers off the Cloud projection is real, not decorative.
  Restored byte-identically (sha256 match).
- 🔵 **AX28 — the demonstration compiler, unblocked and running.** Four decisions recorded as an OWNER
  RULING appended to its spec: **(1)** build full mint coverage and **keep supersession** — the ~3-site
  cut is rejected, because it trades the load-bearing capability for bytes that are now paid for;
  **(2)** mint synchronously in `editorStore`, extending the already-statically-imported
  `historyRecipeMintWitness.ts`, with the "sync capture, lazy compile" split considered and explicitly
  not chosen; **(3)** two goals are **cut by decision, not missed** — ADR 0030 and
  `recipeValidation.ts:365` ban template tokens so "a Procedure with parameter slots" cannot exist, and
  milestone mode and project batch consume different artifacts so one minted artifact cannot arm both;
  **(4)** most of the spec **already ships** — the recorder, its blocker list, its all-or-nothing
  refusal, and its History-panel button all exist, and **the one real gap is that every witness
  producer is an agent executor, so no hand gesture is recordable.** Closing that gap is the whole
  lane. No new ADR: in charter under ADR 0030 §Decision item 1.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **961 files / 12,316 tests
(12,315 passed, 1 skipped)** · bundle entry `298.13`/340, boot `522.03`/**524**, install-precached
`1119.15`/**1122**, on-demand Agent Run `324.64`/355, non-Agent `214.72`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **32 lanes merged.** AX31 and AX28 still running.

## Agent-experience (AX) — the fence-raise post-mortem and the rule it produced (2026-08-28)  ✅

The owner asked whether raising the budget was a good idea. Reviewed honestly, **it was two decisions
and only one of them holds up.**

**The precache reprice (1118 → 1120) was maintenance and stands.** Headroom had eroded to **0.03 kB**
— not enough to absorb a chunk-hash shift, let alone a feature — through ~65 filenames changing across
25 merges. No new precached feature caused it.

**The boot reprice (522 → 524) is the one that broke the repo's own rule.** `git log` shows boot has
been repriced **three times in the project's history**. The previous one (2026-08-20) bought
user-visible correctness: undo accounting that stopped a 512 MB budget under-counting a 96 MB
`Float32Array`, and an exact PNG writer that stopped `.gimpshop` saves quantizing straight alpha. This
one bought **unreachable substrate**: boot went 521.13 → 522.03, and **+0.77 of that +0.90 kB is
AX15a**, whose only consumer (AX15b) is deferred. About **85% of the day's boot growth is code no user
can reach**, paid by every user on every cold load.

The sharpest form of the criticism is that the orchestrator had written the counter-argument itself one
turn earlier — deferring AX15a precisely because boot "is paid by every user before first paint" and
the lane "delivers nothing user-visible on its own" — and then, when the fence moved, landed it anyway.
Nothing about the value changed; only affordability did. `AGENTS.md` already named "an eager import
with a raised fence" as the anti-pattern, and the AX28 amendment had named it again in writing.

**What was done about it**, rather than reverting work that is correct and verified:

1. **`AGENTS.md` gained the rule it was missing** — *dormant code does not get boot bytes, and "it fits
   now" is not a reason to spend them*. The test to apply before any reprice: **can a user reach the
   bytes you are about to charge them for?** If not: lazy, defer, or drop — do not move the fence. The
   2026-08-20 raise is named as the bar (user-visible correctness, not scheduling convenience).
2. **AX28 was told there is no third fence move.** Its addendum caps it at the measured 1.97 kB boot /
   2.85 kB precache, forbids proposing a reprice, and forbids treating the recent movement as
   precedent. AX28 is the strong case for spending bytes — it makes a person's own edits recordable,
   which is reachable and user-visible — and it is told to keep it that way.
3. **The debt was written where the next reprice will be considered**: at the `BOOT_GZIP_BUDGET_BYTES`
   constant, and on `LibraryProjectBriefV1` itself. It resolves exactly two ways — **AX15b ships and
   the bytes are paid for, or AX15b is abandoned and AX15a is removed rather than left resident.** A
   third outcome, AX15a sitting unreachable while a later lane cites this reprice as precedent, is
   named as the thing not to let happen quietly.

No code was reverted: AX15a is correct, mutation-audited work, and its privacy boundary (briefs never
reach the Cloud projection) is proven. The defect was in the byte-for-value trade, not the lane.

## Agent-experience (AX) — AX28 and AX31 land; the program's 33 lanes are resolved (2026-08-28)  ✅

- ✅ **AX28 — the demonstration compiler. The lane the budget was raised for, and it earned it.** A
  person's own gestures now mint exact local History-recipe witnesses through the recorder that
  already shipped: hand-added adjustment layers mint document-scoped `minted-adjustment-add`, hand-
  added effects mint layer-scoped `minted-effect-add`, and single-layer visibility/opacity/blend
  gestures mint `minted-layer-property`. Effect parameter, opacity, reset and settled-drag changes
  refresh the full-valued node witness. **Nothing ships dormant** — the witnesses are wired into the
  live store actions and the existing History-panel recorder consumes them with no new mount. It
  measured **+0.69 kB on boot and +0.69 kB on install-precache**, inside the capped headroom, and
  **did not ask for another reprice.** It independently re-derived the dual-membership finding:
  synchronous editor-store bytes land in `assets/toolRegistry-*.js`, present in both
  `dist/index.html` as a modulepreload and `dist/precache-manifest.json` as precached, so AX3's root
  assignment for this lane was stale. Both owner-cut goals are recorded as deviations rather than
  quietly attempted. **Orchestrator-verified by mutation on the capability the reprice was spent to
  keep**: moving the supersession skip *ahead* of the duplicate fence lets a genuinely duplicated
  `Command` slip past as a superseded one, and the recorder's duplicate test goes red. The ordering
  is load-bearing, not incidental. Restored byte-identically (sha256 match). Its honest disclosure
  that two of the 91 browser cases are pre-existing annotated `test.fail()` contracts was confirmed
  at `agent-run.browser.spec.ts:5672` and `:6124`.
- ✅ **AX31 — the centaur turn, landed dormant after a stall.** Its process **hung**: last log write
  11:56 against 16:34 wall clock, with **14 seconds of CPU across five hours elapsed**. It had
  already committed four coherent chunks, which typecheck and pass 23 tests, so the orchestrator
  killed the wedged process and verified and merged the committed work rather than restarting it.
  **Measured at 0.00 kB on every axis** — the substrate has no importer yet, so Rollup shakes it out
  entirely. That is the sharpest illustration of the program's own "unmounted is deferred, not free"
  rule: the bill is not waived, it is simply not due until a wiring lane arrives.
  **Its 13 deviations are the valuable output.** Two are live-tree findings a future wiring lane must
  honour: (1) Accepted **ADR 0066 decision 1 unconditionally routes every `unsupported-command` gap
  to the human window, including one reported on the last available turn — but the live loop cannot
  dispatch another turn at `turn === maxTurns`** (`AgentRunWorkspace.tsx:3593-3598`), so the card's
  promise that the same run continues would be false there. Adding a budget gate would contradict the
  ADR, so **the lane refused to choose either behaviour** and left it for an ADR amendment. (2)
  Invalidating the current preview does **not** by itself force fresh consent — `:2284-2304`
  auto-consents a newly prepared preview while an ADR 0023 plan grant or ADR 0061 segment grant is
  live — so a live mount must also call `revokePreviewConsentGrants()`. The lane granted no consent
  rather than half-landing the missing revocation.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **964 files / 12,346 tests
(12,345 passed, 1 skipped)** · bundle entry `298.12`/340, boot `522.69`/**524**, install-precached
`1119.71`/**1122**, on-demand Agent Run `324.62`/355, non-Agent `214.86`/220 ·
docs/automation/artifacts/parity/ui-contract clean. **34 lanes merged**, AX15b deferred with a
recorded bill, and **no AX lane remains blocked.**

## Agent-experience AX15b — the standing project brief editor, and the debt it repaid (2026-08-30)  ✅

**This lane existed to pay a debt, and it did — then found the bug the debt was hiding.**

AX15a had landed on a boot fence raised for it, with ~85% of that day's boot growth going to a
persistence layer no user could reach. `AGENTS.md`, the `BOOT_GZIP_BUDGET_BYTES` comment, and
`LibraryProjectBriefV1` all recorded the same two-way resolution: **AX15b ships and the bytes become
reachable, or AX15a is deleted.** The owner chose ship. AX15b was briefed with the constraint inverted
from every recent lane — **nothing may ship dormant** — because a dormant AX15b would have deepened the
debt it existed to clear.

**What shipped, reachable.** A Standing Project Brief disclosure in Project Detail: an unconditional
section with a real toggle, the editor behind `lazy()`, and the compiler/handoff in the Agent graph.
The mount, toggle and copy constants are the only things living in the install-precached
`ProjectDetail.tsx`. `agent-brief-lazy` grew `2.31 → 4.19 kB`; **nothing brief-related appears in
`dist/precache-manifest.json`.** Measured: **+0.03 kB boot, +0.60 kB install-precache** (exactly its
allocation), **+5.30 kB Agent on-demand** against ~30 kB free.

**The bug it found, and why it was invisible.** AX15a's `setProjectBrief` / `clearProjectBrief` /
`appendProjectDecision` advanced the project-wide `updatedAt`. That field is Cloud backup's
**project-granularity last-write-wins arbiter** (`syncEngine.ts:17`, sent at `:179`) — even though
`brief` and `decisions` are excluded from the upload allowlist. So a local-only brief edit on a stale
device could make its **stale allowed metadata overwrite a newer remote project.** The lane stopped
advancing that clock and stopped re-sorting on autosave. **Orchestrator-verified by mutation**:
restoring the `bumpedUpdatedAt` call and `reorder: true` turns two `libraryStore` tests red. Restored
byte-identically (sha256 match). **The bug shipped in AX15a and was unobservable precisely because
nothing could reach it** — the concrete case for the rule the reprice produced.

**It corrected the orchestrator twice, and was right both times.**
1. *First attempt, stopped without shipping.* The ruling claimed a lowercase
   `src/ui/automation/agentBrief/` editor "will fold into `agent-lazy`, which is fine". False:
   `manualChunkForPinnedSource` matches **case-sensitively** and an unmatched chunk falls through to
   install-precached `assets/`. A 296-byte editor shell behind the required `lazy()` mount emitted into
   the precache manifest at **+0.90 kB**, over allocation before the real editor existed. It measured
   it, reported it, and **deleted its own working prototypes rather than leave dormant substrate** —
   obeying the rule it had been given even at the cost of its own work.
2. *Second attempt.* Capital-`A` routing (`src/ui/automation/AgentProjectBriefEditor.tsx`, matching the
   existing `src/ui/automation/Agent` prefix at `vite.config.ts:305`) was **necessary but not
   sufficient**: a direct `ProjectDetail` → editor lazy edge still expanded Vite's precached
   dependency-name map for the whole Agent Run graph, `1119.75 → 1120.57 kB`. It used a **two-stage
   edge through an existing root** instead.

**Four further live-tree corrections**, each recorded as a dated deviation rather than silently
absorbed: §3E/AC-8 predate AX5's shipped brief inbox, so the handoff queues `{ origin: 'workspace' }`
instead of publishing; §1F's "no document-to-project provenance exists" is stale
(`projectDocumentLinkage.ts` carries a session-only witness); §3D's editor-owned disclosure would have
mounted the Agent lazy graph on **every** Project Detail open, breaking cold-offline first use, so the
shell and toggle stay precached and collapsed; and AX5's three volatile busy signals are **not** the
complete FIFO condition after a reload — a durable inbox entry can survive with all three clear, so a
direct publish would overtake an older draft. A non-empty persisted inbox is now a queue condition.

**The AX15a debt is closed.** The boot bytes are reachable, and the latent sync defect they were
hiding is fixed and pinned.

## AX13 recovery — the finished lane work the orchestrator lost, and the consent defect it was hiding (2026-08-30)  ✅

**This is an orchestrator error, found while auditing which branches were still unmerged.** AX13's
process appeared to have crashed with an empty report, so its dirty working tree was snapshotted at
**10:06** and merged. The lane was in fact still alive: it committed its finished work at **11:08** in
three proper commits on a ref that was never merged. Main therefore shipped **AX13's mid-work state**,
and `git branch --no-merged` was the only thing that ever said so.

**What that cost, and why it mattered.** The merged snapshot counted an inserted description only on
an **exact whole-block match** (`goalContainsDescriptionBlock`). Editing a single character of an
inserted description dropped it from `countAgentBriefInsertedDescriptionsV1` — while the edited text
**still travelled to the provider inside the goal**. The Reference Attachments disclosure ("N local
descriptions … sent to X") could therefore **understate what was actually sent**. That is a consent
surface, so an undercount is the failure direction that matters. The finished lane fixes it with span
projection, keeping an edited description counted until its whole inserted span is removed.
**Orchestrator-verified by mutation**: reverting the counter to the shipped exact-match behaviour turns
**11 tests red** across two files. Restored byte-identically (sha256 match).

**Five further behaviours were recovered with it**, none present in the snapshot: multi-file overflow
refused **before** any header read; one serial queue for stale and current document decodes; a Run
History retry after a transient `unavailable` result; EXIF-**oriented** browser-display dimensions; and
honest strip copy — the section is now **"Local Reference Descriptions"**, carries an `N/4 · attachment
pixels stay local` counter, states that a prepared preview uses separate consent, and says plainly that
**source pixels are never attached to the run request**.

**Integration was manual, not a merge.** The branch is stale by 30+ lanes, so merging it directly
proposed 17,578 deletions. Main had only ever touched one of the ten files
(`AgentBriefAttachmentStrip.tsx`), so the other nine were taken wholesale and the strip was resolved by
three-way merge. The conflict was instructive: **the lane had independently solved the same mobile
first-screen problem**, using a raw `<details>` where the orchestrator had used the shared
`intakeDisclosure`. The lane's version won on merit — its tests require `aria-busy` on the strip, which
the shared component does not accept, and its copy is more honest about what leaves the device. The
orchestrator's own fix survives where it was actually load-bearing: the strip still sits **below** the
primary action in `AgentRunIntakeRegion.tsx`, which is what the e2e proved was necessary.

**Bundle improved**, because the finished strip imports **no lucide icon at all** — the `Paperclip`
overrun that cost a post-merge fix is moot. Boot `522.74 → 522.66`, install-precache
`1120.39 → 1120.17`, Agent on-demand `329.93 → 331.42`.

**The lesson, recorded because it will recur:** an orchestrator snapshot of a *running* lane's dirty
tree is not that lane's output. `produced_work=NO` and an empty last-message meant the process had not
*reported*, not that it had stopped working. Before merging a rescued snapshot, confirm the process is
actually dead — and audit `git branch --no-merged` at the end of a program, which is the only reason
this was found at all.

**Docs followed on 2026-08-31.** The lane's fourth deliverable — commit `70f36f6e`, the documentation
of the recovered feature — was found still unlanded by the branch-triage sweep and cherry-picked to
main as `4f6c5ec0`: the USER_GUIDE "Add optional local reference descriptions" section, the
AUTOMATION.md contributor note, the corrected CHANGELOG wording (the shipped strip is **Local
Reference Descriptions**, not the snapshot-era "Reference Attachments"), and the lane's DEVIATION
records in `.codex/ax13-reference-attachments.md`. Conflicts resolved by keeping main's newer
"Project-scope handoff status" paragraph alongside the feature docs. `docs:check` and lint (0/33)
green. With this, every commit on `ax13-attachments` is content-landed.

Gate sweep: lint **0 errors / 33 warnings** · typecheck · build · Vitest **968 files / 12,381 tests
(12,381 passed, 1 skipped)** · Agent Run e2e **91 passed** · bundle entry `298.14`/340, boot
`522.66`/524, install-precached `1120.17`/1122, on-demand Agent Run `331.42`/355, non-Agent
`214.90`/220 · docs/automation/artifacts/parity/ui-contract clean.

## Coherence pass — the docs stopped contradicting the tree (2026-09-02)  ✅

A five-auditor sweep with adversarial verification over `.codex/`, PLAN.md, the binding contract
docs, the live-Gemini chain, and the ADR set. **133 raw findings → 16 confirmed** — the verifier
rejected 117, correctly refusing to flag this repo's deliberately-preserved superseded entries as
defects. Two things it found were worth the whole pass:

**One shipped fix was incomplete in the way that mattered most.** IMP62 A1 removed the tooltip that
told users to "clear site data" when storage is full — guidance that destroys the very projects the
badge is warning about. But `docs/manual/performance-and-privacy.md` **still gave that advice in two
places**, present tense, describing current UI. The manual now quotes the shipped tooltip verbatim
and states plainly why clearing site data is the wrong move here. A1 is only now actually done.

**ADR 0004 carried the same falsehood A2 had just corrected in the model teaching** — it said the
provider receives "no … parameters", while `effectParams` has shipped since ADR 0031 and
`contentKind` landed in wave 2. Amended, with the amendment explaining itself.

**Fourteen status lines were lying about their own work.** Five active-program specs said ⬜
"awaiting owner go" or "blocked — do not start" for rounds that had fully merged (QR1, IMP62,
IMP31RC, the IMP31R merge plan, QR2's pilot); nine older specs and north-stars claimed "nothing here
is started" for programs that shipped weeks ago. **This is the highest-value class of finding in the
sweep**: a lane handed `imp62-improvement-round.md` as its brief reads line 3 before it reads
PLAN.md, and would either stall waiting for permission already given or re-dispatch merged work.
Every one now states what shipped and points at the PLAN entry, with the original planning prose
preserved below it.

Also closed: the branch-capability ledger contradicted itself (§3 said IMP31 was unlanded and its
source branches undeletable; §4 fifty lines later described the retirement that already happened);
FLAKE1's record still said a twentieth poisoned file needed a follow-up grant, when the orchestrator
migrated it in `7eebe42a`; and seven IMP62 user-visible changes had no CHANGELOG entry.

**The convention this pass establishes:** a spec's Status line is not a historical record — it is
read as an instruction by the next agent, and it must be updated on landing. Deviation records and
superseded analyses below it *are* history and stay untouched.

## IMP62 wave 4b — keyboard contracts, authority honesty, two wrong surfaces (2026-09-01)  ✅

Three lanes. Gate sweep: lint **0/0** · typecheck · build · docs:check · Vitest **12,564 passed /
1 skipped** · Agent Run e2e **91 passed**.

**Keyboard contracts the markup already promised.** Curves had **no keyboard route to create a
control point** — a keyboard-only or switch user could open it and never produce anything but the
identity line. The Layers panel is marked up as a `treegrid`, advertising Left/Right/Home/End to
assistive tech, and handled only Up/Down. The history timeline had zero `onKeyDown` and 121 bare
tab stops at the command cap, **each firing a full-canvas preview and a thumbnail capture on
focus** — an a11y defect and a performance one at once; it now has a roving tab stop and focus no
longer triggers the expensive path.

**The trust dial no longer promises authority the engine overrides.** `grep operationPolicy` in the
dial returned zero hits, so an operator could spend the two-click grant gesture and be told a
relaxation happened that the saved operation policy would never honour. Grants for such classes are
now refused at the gesture, ADR 0021's widened classes are disclosed, and the dead `'run-ended'`
expiry reason is retired. **Defect 3 (a durable record of how much review actually happened) was
NOT attempted**: the lane found it ripples through 10+ files including a generated bundle, recorded
the scope, and explicitly disclaimed completion rather than half-landing it. That is the correct
call and it remains open.

**Two surfaces stopped showing the wrong thing.** With Quick Mask on, the status bar said "Editing
pixels for <layer>" while strokes routed to the selection mask — and it is the only standing signal,
since marching ants are suppressed. And the inline text editor never hid the layer being edited, so
the committed raster stayed painted under the live draft; the restore path is pinned so an editor
abandoned by unmount cannot strand a layer invisible.

**Two integration regressions caught at the merge gate, not in production.** (1) The Curves keyboard
route added a `role="status"` point-count region, which made wave 4a's histogram assertion ambiguous
(`getByRole('status')` found two). Fixed by naming the message rather than assuming a single live
region — and re-proven to still fail when the product stops rendering the refusal. (2) The honest
trust dial disables a grant the policy would override, so an older ADR 0014 test could no longer
complete its setup through the dial. Rewritten to assert **both** layers — the dial disables the
grant AND the engine still forces review — so the tighten-only proof got stronger, not weaker.
Neither lane could have seen these: both were cross-lane, in files the lanes did not own.

**Bundle repriced 1124 → 1126 kB (owner decision, the second today).** Eviction was investigated and
found unavailable rather than skipped — no new precached chunk, growth is boot-resident, and the
trust dial already lives in agent-lazy. The constant now carries the **trend** (1122 → 1124 → 1126,
+4 kB in one day) so a third reprice must do eviction work first: a ceiling that only ever rises is
not a budget.

## IMP62 wave 4a — three surfaces that were quietly lying (2026-09-01)  ✅

Wave 4 was drafted as "opportunistic, attach to feature lanes." These three were promoted to a
scheduled wave because they are the same species as the rest of the round: **the app displaying
numbers that are not true.**

**Scopes no longer plot transparent pixels as opaque black.** `src/lib/scopes.ts` read only offsets
0/1/2 in every accumulator, so a fully transparent composite pixel was counted as pure black — erase
a hole, open a transparent PNG, or nudge a layer off-frame and the waveform grew a **false black
floor at 0 IRE**, exactly the reading a colorist uses to set black point. Alpha is now coverage:
transparent contributes nothing, partial alpha contributes proportional density. Orchestrator
mutation, **both directions**: forcing weight to 1 (ignore alpha) reddens 3 tests; forcing it to 0
(the naive over-suppression that would also erase a legitimate opaque-black floor) reddens 9.

**Four Auto commands no longer fail silently.** `captureLayerHistogram` returns null for non-raster
layers, so with an adjustment layer active — the primary non-destructive tone workflow — the
Properties histogram was blank and Auto Levels / Color / Contrast / White Balance did nothing, with
no way to tell "not applicable" from "broken". The lane took the legible-refusal option: a typed
reason (`unavailable` | `empty`) rendered through the existing one-shot refusal channel, with the
copy in a module per the QR1b convention. Mutation: stripping the refusal to restore silence
reddens 5.

**The library tells the truth about storage.** Size figures built their id set from
`tileDocumentId` alone, ignoring `document.versions`, so a fully-versioned document's true residency
was up to **6×** what "Size here" reported — and what `automationProjectAnalytics` handed an agent;
it now uses the documented complete accounting. And `claimTileDeletion` had one caller inside crash
recovery, so deleting a project freed **zero bytes until reload** — a user deleting 2 GB to unblock
a save got nothing back, because the quota gate kept counting the deleted project. Deletions now
drain eagerly at project-delete while the integrity reconciliation keeps its own path. Mutation:
reverting to `tileDocumentId`-only accounting reddens 1.

**Bundle budget repriced 1122 → 1124 kB (owner decision).** The gate went red by 1.39 kB and did
exactly its job: no new precached chunk appeared, so there was nothing structural to evict, and the
1.53 kB bought the three fixes above. The constant and its pinned test both carry the measurement
and the rejected alternative — the pin exists so this can never be silent drift, and it worked.

Gate sweep: lint **0/0** · typecheck · build · docs:check · Vitest **12,536 passed / 1 skipped** ·
Agent Run e2e **91 passed** · bundle green at the new ceiling.

## IMP62 B1 — Compare Runs works again, and a fifth reader can no longer drift (2026-09-01)  ✅

The round's highest-value item, landed as the two commits its ordering required.

**The defect.** `exactData` is fail-closed on membership, and the four readers of a stored run row
had drifted apart: the store admitted `rewind`/`outcome`/`restorePoint`/`planBoard`, Insights and
the delegation record admitted two of those, and `agentRunComparison.decodeRun` admitted **none**.
Production writes `rewind` on every run and `restorePoint` on any AX21 run — so **Compare Runs
returned "not comparable" for exactly the runs worth comparing** (any run whose mutations are still
undoable), and Insights and the delegation record failed the same way. Three broken readers, one
root cause.

**The fix, and why it should not recur.** All four readers now consume one shared grammar
(`agentRunHistoryEntryNames.ts`). Crucially the constant is **derived from the entry type** by a
mapped conditional, so adding an optional property to `AgentRunHistoryEntryV1` is a **compile
error** naming the offending record — stronger than the runtime parity test the spec asked for.
Orchestrator-verified: adding a fifth optional key fails `tsc` with
`TS1360 … does not satisfy the expected type`, and narrowing either reader back to its old list
reddens the parity pin (2 cases each). The second commit wired `agentOutcomeRecordV1` into the real
append path, so the outcome badge documented in the manual is reachable at last —
landed **after** the read side, since writing `outcome` first would have widened the defect from
most rows to all rows.

Gate sweep: lint **0/0** · typecheck · build · docs:check · Vitest **12,514 passed / 1 skipped** ·
Agent Run e2e **91 passed** · bundle clean.

**IMP62 waves 1–3 are complete.** What remains is wave 4 — the opportunistic tail, explicitly not
scheduled: attach those to feature lanes already in the neighbourhood, keeping the sweep's two hard
constraints (the three export proposals must be one spec; ADR 0068 §4 governs the seven big files).

## IMP62 wave 2 — the half-pressure bug, the sidecar cross-cut, recipient truth (2026-09-01)  ✅

Three lanes, disjoint, all mutation-audited. Gate sweep: **lint 0/0** · typecheck · build ·
docs:check · Vitest **12,507 passed / 1 skipped** · Agent Run e2e **91 passed** · bundle clean
(entry 296.37 / boot 521.10, both inside budget).

**A3 — every mouse user has been painting at half strength.** Brush pressure was read as
`event.pressure || 1`, but the Pointer Events spec has a pressure-less device report **0.5** while
a button is held, and `0.5` is truthy — so the fallback never fired. The new `pointerPressure()`
helper returns a true 1.0 for the mouse/touch sentinel while **a pen's genuine 0.5 passes through
unchanged**, which is the half the naive fix would have broken. The lane found **10** call sites
where the orchestrator's brief named 6 — it verified rather than trusting the count.

**Sidecar cross-cut, both halves.** Human: the gesture refusal now covers layers carrying
text/vector content, reusing the Smart Object toast and keeping the refusal *at the gesture* (a
null target would refuse silently). Agent: the recipe-execution guard requires real pixel content,
and the document graph now carries `contentKind` so the agent can see what it is about to act on.
**A2's contract pin worked exactly as designed** — adding the wire field failed the build until the
system instruction taught it, which was the entire point of sequencing A2 first. An adversarial
review inside the lane also found and closed a fail-closed hole in the first guard shape.

**B2 — recipient truth.** The falsehood tier the verifier proved never shipped: status and stage
copy can no longer name a recipient the run is not bound to. Mutation: hardcoding `'Google Gemini'`
back in turns 4 tests red.

Mutation audits (orchestrator): restoring `|| 1` reddens the pressure pin; making the recipe guard
fail open reddens 2; un-teaching `contentKind` reddens the A2 graph pin; the recipient hardcode
reddens 4.

**Remaining in IMP62:** B1 (now unblocked — the sidecar agent half has landed, so `graphDigest` has
settled), then wave 4's opportunistic tail.

## IMP62 wave 1 + LIVE1 + QR2 pilot — six lanes, one falsified hypothesis (2026-09-01)  ✅

Six Codex lanes, concurrent in disjoint worktrees, all mutation-audited before merge.
Gate sweep: **lint 0/0** · typecheck · build · docs:check · Vitest **12,488 passed / 1 skipped**.

**A1 — the destroy-data fix (the sweep's #1).** Dismissing the crash-recovery notice was calling
`discardRecoverySessions()`, destroying the checkpoints; it now clears only local UI state, so
dismissal no longer destroys. The autosave tooltip stopped telling users to *"clear site data"* —
which would have destroyed their uniquely-held projects — and now tells them to export first.
Mutation-audited: restoring the destructive dismissal turns the new pin red.

**A2 — the "intentionally absent" instruction.** Rather than deleting the false clause, the lane
rewrote the teaching to enumerate the **actual** wire shape (graph/document/layer/transform key
scopes, `effectParams` index-aligned with `effectTypes`, the optional-key compatibility nuance).
Its pin builds a real graph through `buildAgentDocumentGraphV1` and set-compares the teaching
against all four emitted key scopes, so the rest of the graph cannot drift silently either.

**B3 — BYO-key legibility (arm 3).** `forgetProviderKey`'s boolean is no longer discarded: a
storage failure can no longer make the UI claim a credential was forgotten while it is still
stored. **B4 — repair honesty.** Give-ups no longer render as "Repaired"; the state→wording map is
pinned so a new terminal state cannot silently inherit it.

**QR2 pilot — VectorSection extracted**, with an ADR 0068 §4.2 finding worth recording: the
mandatory chmod-000 probe found **eleven** source-text readers where grep found **one**. The ADR
warned grep undercounts by ~4×; here it undercounted by 11×. Seven were class-A recursive walkers
(no rewrite needed), the class-C LUT reader correctly stays parent-local. The advertised shared
primitives were also wrong — `VectorSection` uses `TextActionButton`, not the two named — so the
lane corrected the seam while keeping the no-duplication ruling.

**LIVE1 — repaired, then its own hypothesis falsified by the billed run.** The scenario rewrite
landed (the old `stdDev = 2` assertion was unrunnable since `45a82526`, so it could never have
passed). But one billed acceptance run — against a main *already carrying A2* — still failed at
`paused`: **the agent takes a second companion turn for an effect-add regardless**. Neither the
parameter nor the instruction was the cause. Blur is reclassified as genuine multi-turn behaviour
needing its own budgeted scenario id; the one-POST fuse on the three single-turn scenarios stays
untouched. Spend: one attempt, ≤2 dispatches. The orchestrator also fixed two out-of-ownership
blockers the lane flagged: the playbook still carried the retired admission title (its command
would have failed admission) and PLAN's superseded fuse diagnosis is now marked as such.

## The last three open items, planned on evidence (2026-09-01)  ⬜

A 30-agent investigation (every SHIPPED/SUPERSEDED call and every M/L still-open call adversarially
verified) turned three loose ends into three committed specs. The headline is that **one of the
three was framed wrongly all along**:

**`.codex/live1-blur-scenario-repair.md`** — the Gaussian Blur live failure was never an
evidence-boundary decision. The test asserts an effect-parameter capability the product
**deliberately removed on 2026-08-17** (`45a82526`): `manage_effect`'s declaration is lifecycle-only
and rejects any `params` key, so the goal is not expressible in one declared call and the run loop
posts a second continuation turn. **Widening the fuse would not have fixed it** — a param-free add
yields 1.5, not 2, so fuse work would have spent billed dispatches to reach a different red. Also
established: the fuse is a *spend* bound (one POST composed with the ≤2-dispatch companion cap gives
each ledger row a closed arithmetic ceiling), the one-mutation claim never rested on it, and
"widening the fuse" would really mean relaxing the companion's server-side containment. Decision:
rewrite the scenario to a single-turn goal, touch nothing else, correct the ledger's 2026-08-31
analysis.

**`.codex/imp62-improvement-round.md`** — the 2026-08-24 sweep re-screened against today's tree:
**60 still-open, 1 superseded, 4 verdicts overturned**. The overturns cut both ways and are the
lesson: `Track B #13` had shipped *before the sweep was written* under vocabulary it never grepped
for; `Track B #3` and `#10` and `Recipes #1` had shipped **partially**, which reads as done to a
screener and as lost work to a verifier. Organised into four waves; wave 3's `B1` is materially
**wider than the sweep measured** — `agentRunComparison` decodes stored rows with no `optional`
list while the store grew four optional keys, so Compare Runs fails on exactly the runs worth
comparing, and Insights and the delegation record break too.

**`.codex/qr2-properties-panel-sections.md`** — a pre-audited move path for the PropertiesPanel
margin, ordered VectorSection → LayerPositionSection → TextEditorSection, with the mandatory
ADR 0068 §4.2 empirical scanner step. **ADR 0068 §2 corrected in the same commit**: its
"boolean-and-callback pair" description was an undercount (1 / 4 / 5 props respectively, and
TextEditorSection carries two disclosure pairs).

## QR1 wave 2 — lint zero reached, MenuBar margins retired (2026-09-01)  ✅

**QR1a-b (the five orphan warnings)** — the warnings QR1a could not reach, each a genuine trap
rather than a mechanical fix: a lazy **remint token** ESLint called "unnecessary" (deleting it
breaks bounded retry after a failed chunk fetch), two **deliberately narrowed** dependency arrays
(widening them would reset user-edited variables), a ref-cleanup false positive on a never-
reassigned ref, and one real missing dependency. All five closed with pins first. Orchestrator
mutation audit: the naive "fix" for the remint token (drop it, empty the array) and the naive
widening of the recipe dependency each turn a pin red. **`npm run lint` is now 0 errors / 0
warnings** — binary gate restored, 134 → 33 → 0 across the program.

**QR1c (MenuBar margins)** — the five tail dialogs (About, Editor Handoff Fallback, Preferences,
Save Project As, Shortcuts) moved to the shared lazy dialog barrel, shortcut-help data moved off
the MenuBar source path, and Color Range converted to the zero-prop store-owned host precedent
(`SavedSelectionDialog`'s shape). ADR 0068 §4 followed: empirical reader discovery first, scanners
rewritten before the move, and **the menu-tree and command-catalog pin fixtures are byte-identical
and green** — which is the proof the product did not change. Independent review caught a
StrictMode effect-replay edge in the new Color Range host; fixed with a teardown before landing.

**Bundle moved the right way, verified independently by the orchestrator:** entry 298.14 → **296.11
kB**, boot 522.66 → **520.63 kB**, no budget reprice, shape guard clean.

Final gate sweep: **lint 0/0** · typecheck · build · docs:check · Vitest **12,470 passed / 1
skipped** (+58 pins over the round) · Agent Run e2e **91 passed** (the suite that drives the
consent checkboxes QR1b rewrote — the real proof that refactor was copy-neutral).

`AGENTS.md` and `CLAUDE.md` lint policy updated from "33-warning backlog" to the zero-warning
binary gate, with the classification method recorded so the next lane inherits it.

**QR1 is complete.** All four planned lanes plus the orphan-warning follow-up landed; nothing
deferred except the items ADR 0068 deliberately left for feature lanes in the neighborhood
(PropertiesPanel's sibling sections).

## QR1 wave 1 — greppability, lint backlog, session-machine dedup (2026-09-01)  ✅

Three Codex lanes, concurrent in disjoint worktrees, all mutation-audited before merge.

**QR1b (greppability)** — every JSX-broken consent/authority sentence now lives as one constant in
`runWorkspace/copy.ts` and is interpolated; tests import the constants instead of quoting them.
`git grep "I approve Interactive S sending this exact preview…"` now returns exactly one source
hit where it previously returned **zero** — that grep-blindness burned a billed provider call on
2026-08-31 and cost four wrong turns in one audit. Copy scanners rewritten first with
two-direction mutation proof; PropertiesPanel's twice-instantiated Add-popover collapsed to one.
Convention landed in AGENTS.md.

**QR1a (lint backlog)** — 28 of 33 warnings retired with per-warning triage: 16 class-(a)
identity-stable additions, 11 class-(b) behavior-bearing (each with a mutation-proven pin, all 11
red on mutation, green on restore), 1 class-(c) removal. Eight of AgentRunWorkspace's nine proved
to be stable `useCallback([])` identities after the authority-spine audit; its pending-goal
mailbox stayed class (b). **The chmod-000 reader discovery found exactly 8 source-reader suites —
independently confirming ADR 0068 §1.3's count.** Hook-call sequence identical, 268/268. The
remaining 5 warnings live in files no lane owned (an orchestrator scoping miss, honestly
reported): handed to QR1a-b.

**QR1d (session machines)** — convolve/smudge/clone/liquify folded into one parameterised factory
**in place**; all four intra-file scanners untouched and green. Machine surface 554 → 494 lines
while the file grew 238 (explicit contracts) — recorded as fact, not as the win. The win is *a fix
lands once instead of four times*, and the fold immediately proved it: adversarial review found
the shared finish callbacks retained the whole ports object and session for each undo entry's
lifetime, fixed by narrowing the closure to `restoreTarget`/`target`/`finalId`/`backupId`.

Gate sweep: lint 0 errors / 5 warnings (down from 33) · typecheck · build · docs:check ·
Vitest **12,458 passed / 1 skipped** (+46 new pins). Orchestrator mutation audit: qr1a's dep pins
red in both directions, qr1b's copy scanner red on a reintroduced bare-recipient violation, qr1d's
narrowed-closure pin red on re-capturing `ports`.

## The big-file question settled — ADR 0068, deliberate largeness (2026-09-01)  ✅

Owner asked whether the seven largest files work better big. Seven independent deep-reads plus
an adversarial verifier per verdict, plus a full mining of the five prior decomposition rounds
(pre-IMP17 → IMP54 → IMP58 → IMP59 → IMP61D/AX0/AX2). **All seven verdicts survived
verification; none came back "should shrink wholesale."** Three are better big outright
(`editorStore.ts`, `CanvasView.tsx`, `AiTreatmentWorkspace.tsx`); four are mixed with named
load-bearing cores and named, priced accretion margins (`AgentRunWorkspace.tsx`,
`useCanvasInteraction.ts`, `MenuBar.tsx`, `PropertiesPanel.tsx`). The binding forces are
mechanisms, not taste: shared-closure authority minting, ordering-as-semantics transactions,
the empirically-counted source-text scanner sets (2 named → 4 assumed → 8 real, IMP60B), and
the single-closure command catalog. Decision, per-file region maps, margins, and the five
binding rules for any future extraction: `docs/adr/0068-deliberate-largeness.md`, cross-linked
from ARCHITECTURE.md §UI Layout. Improvement sweeps must stop ranking these files by size.

## Branch estate retired — 195 refs to 1, zero loss (2026-08-31)  ✅

Per the capability ledger's recipe, on the owner's instruction: 157 fully-main-reachable refs
deleted; 38 unique tips archive-tagged (`archive/<branch>`) then deleted; the last three lane
worktrees removed. `git fsck` clean; every commit ever referenced remains reachable. The
capability record for what each branch held lives in `.codex/branch-capability-ledger.md`.

## Live-Gemini billed validation, second pass — opacity ✅, Gaussian Blur blocked on a real boundary (2026-08-31)  ✅

Opacity scenario: **1 passed, 10.0 s**, first try, full chain. Gaussian Blur: **deterministic
failure ×2** — the current agent issues a second companion turn POST for the effect-add flow and
the evaluation's designed one-POST evidence fuse aborts it; the 2026-08-12 evidence predates this
behavior. Recorded as a bounded negative result in the ledger with the open decision: admit an
asserted-observation second POST (weakens the one-POST evidence claim) or leave blur unvalidated
live. Not a product defect; no product or fuse change made. Total second-pass spend ≤6 flash
dispatches.

> **Superseded 2026-09-01 (LIVE1).** The fuse diagnosis above is wrong and is retained only as the
> record of what was believed. The scenario asserted an effect-parameter capability the product
> **deliberately removed on 2026-08-17** (`45a82526`) — `manage_effect` is lifecycle-only — so the
> goal was not expressible in one declared call and widening the fuse would not have fixed it (a
> param-free add yields the registry default, not 2). Repaired by rewriting the goal to a single
> turn; the fuse, the companion admission, and the ≤2-dispatch ceiling were never touched. See
> `.codex/live1-blur-scenario-repair.md`.

## Live-Gemini billed validation — the admission-gated path works (2026-08-31)  ✅

Owner-authorized. One flip-horizontal scenario through the IMP31RC strict wrapper: **1 passed,
9.8 s** — fd-3 admission consumed once, companion source chosen through the real Run source
disclosure, 20/4 segment consent, ≤2 upstream `gemini-3.6-flash` dispatches in one companion
POST (header-asserted), one checked reversible revision, receipt validated and scored. It took
five attempts: two free failures (dead pre-IMP30 Automation-panel entry; consent sentence
templated wrong — the green suite's `AGENT_RUN_DEFAULT_BUDGET_V1` template is the fix), one
billed attempt that completed its provider turn but failed at the receipt step (IMP30 portals
the receipt into the Run ledger drawer), then the pass. All repairs were to the 19-day-stale
billed spec — zero product changes; every UI string the spec depends on now comes from source
constants or mirrors the daily-green suite's patterns, so the next drift shows up in the free
suites first. Ledger carries the dated entry; the playbook status is flipped with the
one-scenario scope caveat. Estimated spend: ≤4 flash dispatches on a 64 × 48 fixture.

## Suite-flake diagnosis — the prototype-poison / IPC collision (2026-08-31)  ✅

The intermittent full-suite red (~1-in-5 runs; noted open in the IMP31R closeout) is **pinned**:
19 test files install throwing `Object.prototype.toJSON` / counting `then` tripwires held open
across `await`s; vitest's forks-pool IPC flush (`JSON.stringify` consults inherited `toJSON`)
landing inside a poisoned window throws from node's child-process serialization — a suite-level
unhandled error with zero failing files, and the dropped batch silently loses up to ~15 test
results. Captured red: `approvedMaskAuthority.test.ts` (install at :38-40); reproduced at clean
`935bccee` run 3/3 while 5/5 green solo; deterministic standalone repro preserved. Corollary
worth remembering: **a red of this class under-reports — "969 files passed" on a red run is not
proof every test reported a verdict.** Fix lane specced at `.codex/flake1-prototype-poison-ipc.md`
(shared recording-passthrough helper in `src/test/`, product-frame-filtered assertions, tripwire
intent preserved across all 19 files).

**FLAKE1 closeout.** `src/test/prototypePoison.ts` now installs an identity-returning recording
`toJSON` hook and an undefined-returning recording `then` getter, filters complete stacks to the
owned product roots, restores exact descriptors in `finally`, and rolls back atomically if the
second hook cannot install. Its two unit tests prove test/node-internal exclusion, synthetic product
detection for both hooks, unchanged JSON/await behavior, restoration, and rollback. The 19 granted
async-window files now assert zero product-frame calls while retaining every guarded path, test
case, result-shape check, and the three original authority-receiver predicates.

Verification: all 19 migrated files green as separate solo runs (**293 tests**) plus helper **2/2**;
lint **0 errors / 33 pre-existing warnings**; typecheck; production build over **2,632 modules**;
`git diff --check`; five strictly serial normal full-suite runs, each **970 passed / 1 skipped files,
12,412 passed / 1 skipped tests** (52.56s · 51.68s · 49.91s · 51.47s · 53.28s); and the required
`--no-file-parallelism` hygiene run at the same counts (327.10s). Five greens meet the acceptance bar
but are not proof against every probabilistic recurrence. No product source or Vitest config changed.

**Known ownership-limited remainder:** independent review found a twentieth alias-based async
`Object.prototype.then` hook in `regionSuggestionRequestReceipt.test.ts` that the 19-file inventory
missed. It retains the never-settling-then hazard. The handoff made the 19-file ownership absolute,
so FLAKE1 records rather than silently edits that file; it needs an explicit follow-up grant. Exact
inventory, receiver-filter rationale, and evidence are in `.codex/flake1-prototype-poison-ipc.md`.

## IMP31RC — the billed live-eval path is admission-gated (2026-08-31)  ✅

Closes the gap IMP31R's ownership boundary left open: `GIMPSHOP_AGENT_LIVE_BROWSER_EVAL=1` in the
ambient environment is no longer what stands between a stray export and a provider-billed browser
run. The wrapper (`scripts/agent-run-live-browser-eval.ts`) is now the only creator of a one-use,
title-bound, mode-0600, **unlinked** admission passed as fd 3; `playwright.agent-live.config.ts`
consumes it exactly once before workers collect and fails closed to zero tests (naming the wrapper
on stderr); the spec gates on config metadata, never env. The legacy variable survives only as the
wrapper's **child-scoped** bridge to the companion fuse (an owner-authorized spec amendment —
without it a billed run would have completed the provider call and then failed to emit the
dispatch-count evidence headers) and is proven by test never to touch the operator's environment.

**Orchestrator mutation audit, all red as required:** `unlink`+`rm` pair removed → the new ENOENT
property test fails (the one gap round 1 left open); config consume → `null` → 5 tests fail; spec
metadata gate neutralised → 1 test fails; companion fuse always-armed → 65 tests fail. Round-1
guard families (perms, expiry, exact-keys, containment, 3-guard symlink layer) re-verified after
the module's +19/−7 change. Bare `playwright test --config=playwright.agent-live.config.ts`
resolves to **No tests found**.

Gate sweep: lint 0/33 · typecheck · build (bundle untouched — scripts/tests lane) · docs:check ·
focused 155/155 · full Vitest **12,410 passed / 1 skipped** (+8 new guard tests). The merged
evidence ledger carries both the overclaim rewording and the dated 390 × 420 correction, re-pinned
once from the merged bytes. Deliberately unclaimed: no live provider call was made — first billed
validation is an owner-attended run per `docs/agents/agent-run-live-gemini-evaluation.md`.

## IMP31R — re-landed manual, current atlas, and dated Gemini evidence (2026-08-31)  ✅

The original IMP31 documentation/evidence lane was lost from main. IMP31R reconstructed its durable
parts without merging the stale source branch: historical artifacts were read only with explicit
`git show codex/live-gemini-manual:<path>`. The first round then claimed that every manual claim had
been rechecked against the current AX-expanded product. A separate adversarial audit disproved that
claim with 39 confirmed defects, including a blocker where correct whole-layer selection semantics
from main had been replaced with the opposite behavior. Its per-chapter kept/corrected/dropped table
and closure attestation are therefore historical failed-review records, not manual-truth evidence.

IMP31R-b performed the missing source pass with parallel read-only audits over all manual chapters,
then repaired all 39 findings and the cross-file contradictions those audits exposed. The repair
restores whole-layer photo-action semantics, current accessibility and Agent Run consent/reference
surfaces, the three build/privacy modes, 24-record recovery, Standing Project Brief and Jobs controls,
complete Select/text/color/shortcut enumerations, current save destinations, and the 474 × 152 export
caption. It also shortens the root Agent Run overview to stable current boundaries instead of
retaining obsolete provider budgets.

The 2026-08-12 live-Gemini manifests, capture records, and JPEGs remain byte-for-byte **dated
historical evidence**. IMP31R-b adds explicit historical-scope warnings to the two narrative wrappers
and repins their digests. `docs:check` validates the retained tree, pinned artifacts, capture records,
and frame hashes; the seven evaluator-source digests remain recorded attestations and are not
reconstructed with `git show`. The current atlas was freshly captured transactionally in the first
round; IMP31R-b strengthens the state assertions and re-runs that transaction rather than treating
`docs:check` as freshness proof.

The owned offline live-evaluation boundary is materially harder: a mode-0600 unlinked one-use
descriptor primitive and an atomic, strict-child, symlink-resistant evidence publisher now have 21
focused tests. Mutation checks proved the one-use, outside-root, repository-root, and symlink-root
tests each go red when their guard is removed. Adversarial review found and fixed the repository-root
equality gap, then reported no remaining correctness or security finding in the owned files.

**One acceptance item remains blocked by the spec's absolute ownership boundary.** The config,
live scenario, and wrapper test needed to replace the ambient admission marker and publish evidence
from the billed browser path are out of scope. The lane did not install a decorative unused
descriptor or make a provider call; both live playbooks say not to run that path until those files are
explicitly admitted. Full details are in DEVIATION 1.

First-round reported gate sweep (useful regression evidence, but not proof of the failed manual
truth pass): lint **0 errors / 33 warnings** · typecheck · production build · focused live hardening
**21/21** · Vitest **969 files / 12,402 passed / 1 skipped** · docs check **104 Markdown / 12 current
atlas / 12 dated evidence frames** · fresh atlas **1 passed (59.0 s)** · shipped Agent Run browser
artifact **7/7** · standalone privacy inspection clean · bundle entry `298.15`/340, boot
`522.67`/524, install-precache `1120.14`/1122, Agent on-demand `331.42`/355, non-Agent on-demand
`214.87`/220. A fixed-build-identity comparison against pre-lane `80e136f3` produced **176/176
byte-identical dist files** and byte-identical bundle-gate output. No `src/**` file changed and no
live provider command ran.

Post-repair gate sweep (the evidence for IMP31R-b): lint **0 errors / 33 pre-existing warnings** ·
typecheck · production build over **2,632 modules** · serial Vitest **969 passed / 1 skipped files,
12,402 passed / 1 skipped tests** · repair-focused Vitest **105/105** · live admission **21/21** ·
shipped artifact **7/7** · evidence publication **15/15** · docs check **104 Markdown / 12 current
atlas / 12 dated evidence frames** · final strengthened atlas **1 passed (58.3 s)** ·
`git diff --check` clean. The repair contains no `src/**` change and made no provider call.

One deliberately unclaimed documentation boundary remains: the explicit ownership grant allowed
only two dimension fixes in `docs/USER_GUIDE.md`. A verifier found older three-section Project Hub,
eight-document, Agent Run budget, and static/hosted-availability prose there; IMP31R-b records those
as out of scope instead of widening the checkout. The out-of-scope billed browser-entry integration
also remains blocked under DEVIATION 1.

**Orchestrator closeout (2026-08-31).** Round 1's manual pass failed an independent audit — 39
confirmed defects (1 blocker, 16 major, 22 minor), including deleting main's correct
selection-semantics text and self-contradicting `filters.md`. Round 2 (the repair) closed 38/39
but introduced 19 new confirmed defects (a fabricated Gradient Map description, the 60-vs-61 /
3D-LUT omission, three wrongly-deleted known-gaps entries). Round 3 split per file: three Codex
lanes (filters+adjustments · agent-run · accessibility) with findings inlined, plus direct
orchestrator fixes for the twice-failed items (justify enumeration, the ledger's phantom
390 × 420 viewport — corrected with a dated ledger note and digest re-pin) and a user-guide
refresh lane. Every round-3 lane passed a fresh adversarial audit (filters/agent-run: zero
findings; accessibility/user-guide: one minor each, fixed on top). Verbatim coverage: all 61
`opSearch` descriptions present exactly; 23 whole-layer actions stated once, consistently.
Capture note: one re-run of `docs:screenshots` reproduced 11/12 images byte-identically;
`project-detail.jpg` drifted (capture nondeterminism, committed bytes kept). The pre-existing
suite flake (1 red in one of five full runs today, identity not captured) predates this work
and remains open for a verifier pass.

Gate sweep at merge: lint 0 errors / 33 warnings · typecheck · build (bundle unchanged) ·
Vitest 12,402 passed / 1 skipped · docs:check (104 MD, 12 atlas, 12 evidence) ·
docs:screenshots 1/1.