# Build Plan & Milestones

Implementation by **Codex (gpt-5.5)**; planning/research/review by **Claude**.
Each milestone is handed to Codex as a self-contained spec, then verified before the next.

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
fit-on-load fixed. Deferred: pass-through groups→isolated fallback, merge-down, structural modes.)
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
each add. Deferred: adjustment-layer group scoping, large-σ IIR blur, exact GEGL noise RNG.)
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
- **Deploy.** `base: './'` (one build runs from a Pages subpath, a root domain, or local preview);
  `.github/workflows/deploy.yml` builds, type-checks, tests, and publishes `dist/` to GitHub Pages on `main`.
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
Deferred (documented): the Retinex Gaussian *surround* still includes transparent RGB (minor illumination
skew only near alpha=0 edges; the output stretch is already alpha-correct) — not worth a premultiplied-blur
rewrite for a LOW cosmetic effect on a non-primary use case. Full suite **1070 tests green**; build clean.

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
