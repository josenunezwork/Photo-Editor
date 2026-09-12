# Improvement phase I1–I30 and the hardening pass

> Archived from `PLAN.md` on 2026-09-02 and editorially revised on 2026-09-12. The entries remain
> oldest first, with their original headings, identifiers, status markers, requirements, measurements,
> deviations, and limits preserved. The original wording is recoverable from `ecf9920c`; status markers
> describe the archive date unless a dated *Status note* says otherwise. For current work, use
> [`PLAN.md`](../../PLAN.md) and its archive index.

This phase records new filters, creative colour operations, presets, layer styles, text layers,
transforms, export options, and the intervening audits. It ends with the historical resume-grade
hardening pass.

> **Reading evidence in this archive.** Validation statements record the checks available when the
> item closed. They do not establish present-day runtime, deployment, browser, or compatibility status.
> Source-verified, manual, CDP, and browser evidence retain those distinct meanings.

---

**Phase — Improvement phase (historically implemented directly by Claude, without Codex)**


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
