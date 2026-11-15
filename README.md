<div align="center">

# GIMPshop Web

**A Photoshop/GIMP-class photo editor that runs entirely in your browser.**
WebGL2 compositor · non-destructive GEGL-style pipeline · layers, masks, selections · installable & offline.

[![Tests](https://img.shields.io/badge/tests-989_Vitest_files-22c55e)](#testing--quality)
[![Coverage](https://img.shields.io/badge/coverage-threshold_gated-22c55e)](#testing--quality)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](./tsconfig.json)
[![PWA](https://img.shields.io/badge/PWA-installable_·_offline-7c3aed)](#install-as-an-app-pwa)
[![Hosted](https://img.shields.io/badge/hosted_control_plane-optional-6366f1)](#hosted-production--10-free-concurrent-users)

<a href="./docs/screenshots/essentials-workspace.jpg">
  <img src="./docs/screenshots/essentials-workspace.jpg" alt="Essentials workspace with the sample canvas, Focus Dock layer controls, and contextual action bar" width="1100" />
</a>

<sub>Essentials workspace · layered sample at 47% · editable text selected · click for full resolution</sub>

</div>

---

## Contributing? Start here

- [AGENTS.md](./AGENTS.md#directory-layout) — read § Directory layout, § Session hygiene, and § Guardrails.
- [PLAN.md § Open work](./PLAN.md#open-work) — check the live work before starting.
- [docs/agents/moving-files.md](./docs/agents/moving-files.md) — read before any source move or rename.

```bash
npm install
npm run dev
npm run verify
```

For everything else, start with the [documentation router](./docs/README.md).

## What it is

GIMPshop Web is a layered image editor with a static web-app delivery model. The default build has
no server or upload path: image editing stays in the browser. An optional hosted control plane adds
sign-in, admission, and billing; it receives project metadata and snapshot archives only when a
signed-in user explicitly enables Cloud backup for that individual project.

The image-processing core deliberately **ports GIMP / GEGL algorithms** — blend modes, tone and
color operations, spatial filters, selections, and color management all follow documented formulas
([GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md)) rather than ad-hoc canvas tricks.

| | |
|---|---|
| **62** non-destructive operations across 8 categories | **61** GIMP/GEGL blend modes (40 default-linear + 21 legacy) |
| **8** Photoshop-parity layer styles + **11** style presets | Text Type Styles + Text/HTML/CSS/SVG handoff preview |
| **24** live-preview look presets + histogram auto-enhance | Automation recipes + LLM/browser-agent command inbox |
| Default static build: client-side, installable PWA, and offline after installation | Native `.gimpshop` + layered OpenRaster/PSD interchange |

<sub>Feature counts above are generated from the runtime registries by [`npm run stats`](#feature-stats) and gated in CI by `npm run docs:check`; the test badge counts the Vitest files the runner collects, not individual assertions.</sub>

The same editor can be presented as an **Essentials** workspace for a calmer first run or a **Pro**
workspace with every precision and automation surface visible. This is progressive disclosure, not
a reduced-capability edition: documents, history, file formats, shortcuts, menu commands, the command
palette, and automation all use the same underlying engine in both workspaces. Switch at any time from
the top-bar mode control, View menu, or Preferences without changing the open document. Essentials uses
a compact **Focus Dock**—Layers, Inspector, History, and Color are always one click away while only the
selected panel fills the dock—so opening a document does not bury everyday controls below a long scroll.
Its top-bar **What do you want to do?** launcher turns `Cmd/Ctrl+K` into a contextual command center:
with a document open it offers up to three enabled next actions for the current layer, selection, lock,
and save state, while natural outcome searches such as `brighten photo`, `remove selected object`,
`add headline`, and `export for web` still reach the complete shared command catalog. Essentials also
puts those same live actions directly above the canvas: run the primary step without leaving the edit,
open **More** for all commands, or collapse the bar to a compact next-actions pill.
On a newly created blank canvas, that guidance becomes a **Fresh Canvas Launchpad**: Add Text Layer,
Place as Layer, and Brush replace photo corrections that cannot produce a visible result yet. Tools,
workspace changes, zoom, guides, selections, and layer organization keep the launchpad available; the
first authored content advances to ordinary context-aware suggestions, and undo brings the launchpad back.

## Why GIMPshop for project work

Most editors treat "a project" as one open document. GIMPshop Web treats a project as a **shoot** — a
durable, named collection you organize, cull, and version without leaving the app, and every part of that
workflow is shipped and on-device, not a roadmap promise:

- **Ingest without opening tabs.** Drag a whole folder onto a project card (or use **Add files… / Add
  folder…**) and every supported image lands as a project document — no tab opens, no GPU compositor
  spins up. On Chromium a cheap re-openable file handle plus a 192px thumbnail is stored per file, so a
  drop scales to hundreds of photos.
- **Cull it keyboard-first.** A full-viewport **Cull** overlay drives ratings (`1`–`5`), pick/reject
  flags (`P`/`X`), and navigation (arrows / `Space`) with Lightroom-style auto-advance, plus a grid
  filter row (All / Picks / Rejects / ★1–5), a sort control, **Export picks**, and **Remove rejects**.
- **Keep per-document version history.** **Save version** archives the current head as an editable on-device
  copy when its layer sources and masks fit the Library budget (up to 5 per document, oldest evicted); restore or
  **open a copy** later, non-destructively. When only a rendered capture fits, the app asks before saving an
  explicitly labelled flattened fallback.
- **Find anything.** One hub search box scans every project name, note, and document title across your
  whole library and jumps straight to the hit.
- **Move a whole project as one file.** **Export project…** writes a bounded portable `.gimpshoproj` archive
  (metadata, ratings/flags, and every readable local document) that re-imports into the Library on another
  device — no account and no cloud required. Its results identify skipped and intentionally excluded documents.

GIMPshop Web keeps ingest, culling, versioning, search, and portable projects in the same editor.
Cloud backup is the one optional, hosted-only, per-project opt-in: ratings and flags can travel with
the project, while version history remains local by design.

## Product tour

### Pro workspace

[![GIMPshop Web Pro workspace showing the layer stack and selected-layer inspector](./docs/screenshots/pro-workspace.jpg)](./docs/screenshots/pro-workspace.jpg)

<sub>The same layered sample in Pro · expanded stack, history, and Inspector · click for full resolution</sub>

Pro opens the complete split dock on the same document: the layer stack and history stay visible alongside selected-layer
inspection, typography, effects, automation, scopes, and navigation.

### Export for Web

[![GIMPshop Web Export for Web dialog previewing a transparent active-layer export](./docs/screenshots/export-for-web.jpg)](./docs/screenshots/export-for-web.jpg)

<sub>Active-layer PNG · transparent 474 × 152 crop · responsive size queue · click for full resolution</sub>

The export workspace previews real compositor output, measures encoded size, supports document, selection, and
layer scopes, and queues responsive dimensions without changing the canvas.

## Why this is hard

The editor keeps its image-processing work explicit rather than delegating it to CSS filters:

- **A real compositor, in linear light.** Layers are composited bottom-to-top in **RGBA16F
  linear-light space** with sRGB display conversion, ping-pong framebuffer passes, and the full
  two-family GIMP blend-mode set (including the LCh and legacy/perceptual families). Float
  intermediates avoid banding; the engine feature-detects `EXT_color_buffer_float` and falls back
  to RGBA8 when needed.
- **A non-destructive node graph (GEGL-style).** Every adjustment and filter is an editable node in
  a per-layer effect stack — nothing is baked into pixels. Re-order them, toggle them, dial each
  one back with a per-effect **Opacity (Fade)** control, and the result re-renders live. Adjustment
  layers apply the same graph to everything beneath them.
- **Bounded, leak-free GPU memory.** Undo/redo snapshots are GPU textures owned by the history
  stack and released *exactly* when a command permanently leaves history, with a memory cap that
  trims under pressure. The History panel shows retained snapshot usage against that cap. An adversarial audit caught an unbounded texture leak here; it is fixed and
  covered by tests that prove snapshots free on trim/redo-clear but never during ordinary undo/redo.
- **Selections that actually clip.** A document-wide float selection mask (feather + antialias)
  drives paint, fill, and *filters* — adjustments mix `original → adjusted` by selection coverage.
- **A native project format.** `.gimpshop` is a bounded ZIP manifest plus per-layer PNG assets that
  round-trips canonical source pixels separately from displayed geometry, masks, adjustment stacks,
  clipping/scopes, layer styles, editable text, source provenance, and ICC metadata. Layered OpenRaster
  and the common PSD subset are explicit interchange paths, with fidelity warnings instead of silent loss.
- **Textbook computer-vision algorithms, from scratch.** The flagship retouching features are the
  same algorithms shipped in GIMP's marquee plugins and Photoshop — implemented here in plain
  TypeScript with no libraries, fully unit-tested:
  - **Content-Aware Scale** = **seam carving** (Avidan & Shamir, 2007): a dual-gradient energy map and
    a **dynamic program** find the lowest-energy connected seam to remove/insert, so a photo can be
    re-proportioned without distorting its subject.
  - **Content-Aware Fill** = **PatchMatch** (Barnes et al., 2009): randomized approximate
    nearest-neighbour patch search (propagation + exponential random search) in an EM loop synthesizes
    a plausible fill for any selection from the surrounding texture — deterministic via a seeded PRNG.
  - **Adaptive Equalize** = **CLAHE** (Zuiderveld, 1994): per-tile, contrast-limited histogram
    equalization with bilinear tile blending — the local-contrast method from medical/satellite
    imaging — applied to luma so colour is preserved.
  - **Smooth Fill** = **Poisson / harmonic inpainting** (the gradient-domain math behind the healing
    brush): solves Laplace's equation ∇²f = 0 over the selection (Gauss–Seidel + SOR) so the hole
    becomes the smoothest surface matching its boundary — clean removal of scratches/wires on
    gradients.
  - **Dehaze** = **Dark Channel Prior** (He, Sun & Tang, CVPR 2009 best paper): estimates the
    atmospheric light and per-pixel transmission from the dark channel and inverts the haze model
    to recover the clear scene.
  - **Match Color** = **Reinhard colour transfer** (2001): matches per-channel mean/std in the
    decorrelated **lαβ** space to graft one layer's colour palette onto another without cross-channel
    casts.
  - **Denoise** = **Non-Local Means** (Buades, Coll & Morel, 2005): weights neighbours by whole-*patch*
    similarity, accelerated with per-displacement **integral images** so full-resolution NLM is tractable.
  - **Retinex** = **MSRCR** (Jobson, Rahman & Woodell, 1997 — the NASA Retinex): multi-scale log-domain
    reflectance recovery lifts shadow detail and neutralises colour casts (big surround via a 3×-box
    fast-Gaussian approximation, alpha-weighted so hidden RGB under transparent pixels cannot skew the
    illumination estimate of visible neighbours).
  - **Edge-Preserving Smooth** = **Perona–Malik anisotropic diffusion** (1990): a nonlinear PDE whose
    conductance stops diffusion at edges, so flat regions denoise while boundaries stay crisp.
  - **Ink Sketch** = **XDoG** (Winnemöller et al., 2012): a sharpened, soft-thresholded difference of
    Gaussians renders hand-drawn ink/charcoal line art.
  - **Stipple** = **weighted Voronoi stippling** (Secord, 2002, via Lloyd's centroidal Voronoi
    tessellation): density-weighted points relaxed to even spacing reproduce pen-and-ink stippling.

## Performance

"Real-time" is measured, not asserted. The editor ships a built-in benchmark (**View ▸ Show
Performance HUD ▸ Run benchmark**, or the command palette Benchmark starter search) that forces a full recomposite
each iteration and brackets the loop with `gl.finish()`, so the wall-clock time reflects real GPU work rather than queue submission.

On the bundled **7-layer 1600×1000** sample — a raster gradient with two effects, an adjustment
layer, a pass-through group, a masked screen-blend layer, editable text, and five layer styles — the
full composite runs in **≈0.8 ms/frame (~1,270 fps)** measured in Chrome on a recent MacBook.
That headroom is what keeps slider drags, brush strokes, and the live scopes interactive even on
large documents. Numbers vary by GPU; run the benchmark on your own machine to see yours.

The live HUD also shows per-frame CPU-submit time, the active document size, layer count, and an
estimated working-set size, so regressions are visible while you edit.

## Highlights

- **WebGL2 engine** — linear-light RGBA16F compositor, 61 blend modes, ping-pong filter passes, FBO pool.
- **Source-preserving geometry and compositing** — raster `sourceSize` remains the canonical texture grid while
  display size, offset, scale, and rotation stay metadata. Free Transform and canvas Crop preserve hidden pixels;
  Image Size is the explicit resampling boundary. Same-parent clipping runs, adjustment scopes, and transformed
  layer styles are planned and rendered without leaking into unrelated backdrop content.
- **Desktop-grade direct manipulation** — Move can auto-select a layer or group under the pointer, right-click lists
  layers under the cursor, groups move as a unit, text edits inline, and cancelled drags roll back cleanly. Touch uses
  two-finger pan/zoom while paint and transform tools retain their own pointer ownership.
- **Essentials / Pro workspaces & Graphite chrome** — Essentials keeps the core tools, a four-destination Focus Dock, guided
  start choices, a contextual canvas action bar, a concise hint line, and an outcome-first command center in view; Pro
  discloses the complete toolbar, dense command palette, Automation, Scopes, Navigator, full diagnostics,
  a resizable split dock that reserves room for whole layer rows ([ADR 0110](./docs/adr/0110-pro-dock-layer-room.md)), and a progressively disclosed Inspector that becomes a narrow-screen drawer.
  The dark editor uses **Graphite** near-neutral surfaces, system typography (13 px base), filled 28 px controls, continuous top chrome, inset layer selection, blue focus/selection, and a warm coral signature (`#ff7a50`) for Ask with a neutral 1 px draft outline and dimmed inactive tools while reviewing ([ADR 0112](./docs/adr/0112-graphite-theme.md)). Dark, Light, and System appearance modes update both semantic UI tokens and the WebGL backdrop. Fresh installs start
  in Essentials, while existing GIMPshop browser profiles migrate conservatively to Pro so established
  workflows do not lose visible controls.
- **True multi-document tabs** — up to 24 documents stay live with their own GPU resources, history, viewport,
  active layer, and dirty state. Imported ids are remapped to avoid cross-document collisions, while per-tab and
  aggregate retained-memory bounds prevent runaway sessions. Dirty tabs receive separate, atomic IndexedDB recovery
  checkpoints whose 256px source/mask/selection tiles rewrite only when their content fingerprints change. These
  restart checkpoints preserve 8-bit visible data but intentionally do not promise float precision or undo history.
  A separate exact raw WebGL checkpoint restores live texture precision and GPU-backed history after context loss only
  when its state signature still matches.
- **Photo-first Project Hub** — the app opens into a full-screen **Project Hub** ([ADR 0120](./docs/adr/0120-photo-first-project-hub.md)) that makes opening or dropping a photo primary for both new and returning people (**Open File**, paste, and a blank canvas sit together, with two locally authored illustrated samples and a brief introduction to Ask's preview-and-Keep flow; returning users land on **Projects** with the same photo entry above saved work). The editor is a space you enter by opening a document and leave again with your tabs preserved. A left rail switches four sections: **Projects** (every project
  and document), **Recents** (recent-file cards with thumbnails and one-click reopen), **Review** (local culling work),
  and **Start** (New, Open, Import, quick canvas, and the guided sample tours). Return to the hub from the menu-bar wordmark button, **Window ▸ Project
  Hub** (**Shift+Cmd+P**), the tab-strip Home button, or by closing the last tab; a **Continue editing** strip jumps
  back to any open tab. Chromium browsers capture re-openable file handles for lossless one-click reopen and true folder
  import; Safari and Firefox fall back to the multi-file picker and Pick-again recents, with nothing disabled. The free
  **Projects** section shows every project and every document, with inline rename, an eight-swatch color tag, notes,
  honest device-local analytics
  (documents, on-device size, megapixels, layers, storage meter), and per-document Open/Remove/Export. **Pro** adds the
  in-editing **Projects** dock panel — reopen-into-tab, one-PNG-per-document batch export, and a **Project documents**
  batch source for automation. All of this is client-side by default: a dedicated `gimpshop-library` IndexedDB store on
  this device. The single opt-in exception is **Cloud backup** (hosted builds only): a signed-in user can back an
  individual project up to a private, owner-scoped Supabase Storage bucket (metadata + a lossless `.gimpshop` archive
  per snapshot document, ≤50 MiB each, last-write-wins) and restore it on another device. Analytics, recents, undo,
  recovery, and on-disk file handles are never uploaded in any build.
- **Export for Web** — preview the actual document, feathered selection, or active layer/group bounds; inspect encoded
  size against grid, white, or black; choose PNG/JPEG/WebP, quality, alpha/matte, and persisted presets; then queue up
  to eight exact, aspect-linked output dimensions without changing the canvas.
- **Layered interchange and color honesty** — OpenRaster import/export preserves its baseline layer/group subset and
  also offers an explicit appearance-first flattened export. PSD support is lazy-loaded and covers common raster,
  group, clipping, mask, text-preview, guide, and blend metadata with structured compatibility/fidelity warnings.
  PNG iCCP/sRGB, JPEG APP2 ICC, and WebP ICCP metadata are inspected with bounded decoding; browser-managed import
  normalizes pixels to sRGB for the linear-sRGB working pipeline while retaining the source profile in `.gimpshop`.
- **Professional creative controls** — editable multi-stop custom gradients include position, color, opacity, presets,
  reverse, dither, and blend-space controls. The permission-gated local-font browser adds search plus numeric weight
  and width axes. Named history bookmarks point truthfully into the retained undo timeline, and pinned picker samples
  remain labeled static references instead of pretending to resample changed pixels.
- **Ask** — describe a supported on-device edit or choose from photo-specific split starting-point tiles
  ([ADR 0121](./docs/adr/0121-ask-split-starting-points.md), [ADR 0126](./docs/adr/0126-photo-specific-starting-points.md)) to audition on hover/focus and see a draft at display resolution on the photo.
  Hold to See Before, refine with “less” or “more”, then **Keep** to apply the exact editable operations (and refined subject masks) at full photo size in one History step with exact Undo ([ADR 0106](./docs/adr/0106-drafts-preview-keep-applies.md), [ADR 0124](./docs/adr/0124-gpu-native-identity-for-large-local-drafts.md), [ADR 0129](./docs/adr/0129-working-cutout-cache-and-edge-upsampling.md)), or apply a kept look to other open photos ([ADR 0114](./docs/adr/0114-kept-ask-look-on-open-photos.md)).
  Optional **Image Engine** requests connect with one click to a local worker ([ADR 0115](./docs/adr/0115-engine-discovery-and-send-estimates.md)), disclose source, recipient, spending limit, and time estimates before the first send, support area edits via **Point at Object** and **Brush Area** ([ADR 0119](./docs/adr/0119-engine-area-edits-preserve-outside.md)), scale whole-photo requests on 12–50 MP photographs ([ADR 0123](./docs/adr/0123-whole-photo-engine-scaling.md)), offer 1 or 3 human-selected options ([ADR 0117](./docs/adr/0117-human-engine-candidates.md)), and are keepable immediately on arrival while optional model review runs as background advice ([ADR 0107](./docs/adr/0107-engine-result-is-keepable-on-arrival.md), [ADR 0127](./docs/adr/0127-non-blocking-full-size-engine-keep.md)).
  See [Ask](docs/manual/ask.md) and [engine editing](docs/manual/general-image-editing.md).
- **Next and instant-edit controls** — contextual suggestions follow the newest edit and preview supported
  changes on hover. Effects and multi-effect looks can offer Less, More and Undo directly over the photo.
- **Marketplace images from the open photo** — File → Make Marketplace-Ready Images captures the current
  pixels when run; Open Result opens a rendered PNG in a new tab. Cut-out PNGs run locally with no shadow;
  opaque-photo cutout requires a separate worker workflow. See [the manual](docs/manual/saving-and-export.md#make-marketplace-ready-images-from-the-open-photo).
- **Automation recipes** — repeatable designer loops for social variants, product cleanup, thumbnails,
  watermark proofs, handoff exports, designer loop task packs, templated job parameters, variant queues, custom JSON imports,
  and agent-visible run reports. LLM/browser-agent workflows get the same runtime through a live
  `window.gimpshopAutomation` API, DOM event bridge, preflight status snapshots, one-command agent canvas-and-recipe runs, schema/tool manifest, agent playbook, visible bridge self-test,
  direct task-pack run commands, creative-brief planning, deterministic browser AI-edit mocks, a direct `gimpshop_apply_photo_action` tool for single-step edits like denoise/dehaze/equalize, and live `list` / `preview` / guarded `run` editor-command tools that expose menus, tools, tool options, and presets through stable semantic ids. Promise-returning edits are awaited and explicit no-op receipts stop a run before later exports. The toolkit also includes a local task-pack CLI for config-file customization, queue-level job sheets, portable agent handoff bundles, local agent-kit exports, a machine-readable agent capability map, API-safe function tool definitions, local LLM tool-call conversion, ready Agent Command JSON emission, and a schema-backed Agent Command inbox with machine-readable results for sandboxes that can only type into the page.
  `npm run automation:validate` gives LLM/operator loops an offline preflight for generated recipes, commands, job sheets, creative briefs, and the shipped manifest contract.
  Paste `automation-agent-kit/examples/openai-mock-edit-agent-command.json` into the Agent Command inbox for no-key deterministic browser proof. This recipe/command-inbox path accepts no browser provider credential and sends no image context to a provider. Ask has its own documented provider boundaries.
- **62 operations** — tone (curves/levels/exposure…), color (hue-sat/balance/temperature/split-tone/tritone/sepia…),
  blur, sharpen/clarity/high-pass, noise, stylize (emboss, edge-detect, halftone, oil paint, comic,
  glitch, lens flare…), and distort (twirl, ripple, pinch, polar, kaleidoscope, lens correction…).
- **Live Before/After effects comparison** — drag a GPU-backed split directly over the document, nudge its accessible
  slider from the keyboard, or hold `\` for a full Before-effects peek. The view bypasses live adjustments and styles
  without touching pixels, project data, save state, history, exports, or canonical composite readbacks.
- **Live Look Audition** — hover a look with a mouse or pen, or focus it from the keyboard, to preview its complete
  editable stack directly on the canvas. Escape or leaving restores the exact canonical pixels; click, Enter, or Space
  applies the exact previewed nodes as one undoable command. Preview state never enters project data, history, recovery,
  exports, scopes, Navigator, handoff, or automation, and Before/After keeps the audition on its After side.
- **Live Effect Solo Audition** — select any effect and use the visible **Solo** control to isolate it on the canvas
  without changing the stack's eye states. Disabled targets are temporarily enabled, sibling nodes on that layer are
  bypassed, and parameter tuning remains live in isolation. Tap Solo again or press Escape to restore the exact full
  stack; history, save state, project data, exports, and other layers remain canonical throughout.
- **Layers** — raster, group, adjustment, and text layers; masks, opacity, visibility, lock, grouping,
  reorder, viewport-bounded render-only blend-mode preview on hover/arrow navigation with single-command apply or Escape restore,
  alignment and anchor placement, pixel-layer fit/fill/crop commands, menu/context 90-degree rotation and layer flips, Inspector position/reset/rotation/fit/fill/crop/anchor/flip quick controls and CSS handoff, transforms, color labels, editable typography with line-height/tracking plus Inspector quick actions,
  Type Style presets, live Text/HTML/CSS/SVG handoff preview, menu/palette/context text handoff, and layer-position CSS/HTML handoff, layer-bounds
  and text-to-selection combine workflows, rasterize workflows, search/filter, and a visible stack composition readout.
- **Ruler guides** — persistent horizontal/vertical guides dragged from live rulers, exact-position dialog, keyboard
  nudge/delete, move-tool displayed-edge/center snapping (including rotated layers) with Alt bypass, undo/redo, project round-trip, and geometry-aware
  transforms across scale, content-aware scale, crop, canvas resize, flip, and rotation.
- **8 layer styles** — drop/inner shadow, outer/inner glow, bevel & emboss, stroke, color & gradient
  overlay — rendered in the compositor, with 11 one-click presets.
- **Tools** — brush/pencil/eraser (GIMP dab engine), **Liquify** (GPU forward-warp: push/grow/shrink/
  twirl), clone stamp, bucket, gradient, marquee/lasso/wand selections, crop (with live editable
  preview), move, transform, color picker, zoom, hand.
- **Content-Aware Scale** — seam-carving (dynamic-programming energy minimisation) re-proportions a
  photo while preserving its subject; either axis can grow or shrink. *(Image ▸ Content-Aware Scale)*
- **Content-Aware Fill** — PatchMatch inpainting synthesizes a selection's fill from the surrounding
  texture for blemish/object removal, fully on-device. *(Edit ▸ Content-Aware Fill)*
- **Adaptive Equalize (CLAHE)** — contrast-limited adaptive histogram equalization lifts local
  contrast (great for flat/hazy photos) without shifting colour. *(Image ▸ Adaptive Equalize)*
- **Smooth Fill (Poisson)** — gradient-domain harmonic fill reconstructs a selection as a smooth
  membrane matching its surroundings — ideal for scratches/wires on gradients. *(Edit ▸ Smooth Fill)*
- **Dehaze** — Dark Channel Prior haze removal recovers contrast and colour from flat/hazy photos,
  fully on-device. *(Image ▸ Dehaze)*
- **Match Color** — Reinhard lαβ colour transfer grafts the colour palette of the layer below onto the
  active layer. *(Image ▸ Match Color to Layer Below)*
- **Surface Blur** — a bilateral filter smooths noise/texture while keeping edges crisp (skin
  smoothing / denoise). *(Image ▸ Surface Blur)*
- **Pixel Sort** — the glitch-art technique: sorts luminance spans into melting streaks.
  *(Image ▸ Pixel Sort)*
- **Quantize Colors** — median-cut adaptive-palette quantization (the GIF algorithm) posterizes to N
  colours from the image's own distribution. *(Image ▸ Quantize Colors)*
- **Dither (Floyd–Steinberg)** — error-diffusion dithering to that adaptive palette renders gradients
  as a fine stipple. *(Image ▸ Dither)*
- **Superpixel Mosaic** — SLIC superpixel segmentation abstracts the image into a stained-glass mosaic
  of perceptually-uniform regions. *(Image ▸ Superpixel Mosaic)*
- **Low Poly** — Bowyer–Watson Delaunay triangulation renders the image as faceted low-poly art.
  *(Image ▸ Low Poly)*
- **Ink Sketch (XDoG)** — eXtended difference-of-Gaussians renders hand-drawn ink/charcoal line art.
  *(Image ▸ Ink Sketch)*
- **Denoise (Non-Local Means)** — patch-similarity denoising (integral-image accelerated) cleans noise
  while preserving texture and edges. *(Image ▸ Denoise)*
- **Retinex (MSRCR)** — multi-scale Retinex with colour restoration lifts shadow detail and neutralises
  colour casts. *(Image ▸ Retinex)*
- **Edge-Preserving Smooth** — Perona–Malik anisotropic diffusion smooths flat regions while keeping
  edges crisp. *(Image ▸ Edge-Preserving Smooth)*
- **Stipple** — weighted Voronoi / Lloyd-relaxed stippling renders the image as pen-and-ink dots.
  *(Image ▸ Stipple)*
- **Painterly (Anisotropic Kuwahara)** — structure-tensor-oriented elliptical-sector Kuwahara gives an
  organic oil-paint look whose brush strokes follow image contours. *(Image ▸ Painterly)*
- **CMYK Halftone** — four rotated process-colour dot screens composite to an authentic offset-print /
  comic-book rosette. A print *look* rendered in RGB, not a colour separation; the app has no CMYK
  output path. *(Image ▸ CMYK Halftone)*
- **Canny Edges** — the textbook edge detector (Gaussian → Sobel → non-maximum suppression → hysteresis)
  renders crisp, connected, single-pixel contours. *(Image ▸ Canny Edges)*
- **Normal Map** — treats luminance as a height field and packs Sobel slopes into a tangent-space normal
  map for real-time bump/relief lighting. *(Image ▸ Normal Map)*
- **Total Variation Denoise** — the ROF variational denoiser (Chambolle projection) removes noise while
  keeping edges crisp, flattening regions for a clean near-cartoon finish. *(Image ▸ Total Variation Denoise)*
- **Crosshatch Sketch** — tonal pen-and-ink crosshatching builds shade from the density of overlaid hatch
  line sets at classic engraving angles. *(Image ▸ Crosshatch Sketch)*
- **Median Filter** — the classic order-statistic rank filter deletes salt-and-pepper / impulse noise while
  preserving edges. *(Image ▸ Median Filter)*
- **Pixel Art** — box-downscale to a small grid, reduce to an adaptive palette (median-cut), and
  nearest-neighbour upscale for a crisp retro low-resolution look. *(Image ▸ Pixel Art)*
- **Equalize** — global per-channel histogram equalization remaps tones via the CDF to maximise contrast.
  *(Image ▸ Equalize)*
- **Pro scopes** — a dockable **Waveform / RGB parade / vectorscope** panel computed live from the
  composite, the same instruments colorists and broadcast engineers use for exposure and color.
- **Navigator** — a minimap of the composite with a live viewport rectangle; click or drag it to
  recenter the view, use Fit / 100% / zoom controls, jump to the active selection or layer from
  the dock, View menu, command palette, or Layers context menu, and read the exact visible document span and coverage.
- **Performance HUD** — an opt-in overlay with live frame timing plus a `gl.finish()`-synchronized
  benchmark, reachable from View or the command palette Benchmark chip, that measures true sustained composite
  throughput (see [Performance](#performance)).
- **Search Commands** — supported on-device requests open a draft in Ask; other requests can be staged there
  without sending. `Cmd/Ctrl+K` reaches the same fuzzy launcher over every menu command,
  adjustment, filter, preset, and tool. With a document open, Essentials can lead with up to three live
  **Suggested next** actions both on the canvas and in the command center, plus outcome-oriented starter searches;
  a fresh blank canvas starts with Add Text, Place as Layer, and Brush instead of no-op photo corrections;
  Pro preserves the dense command-browser taxonomy. Both include curated
  synonyms ("resize"→Image Size, "grayscale"→Desaturate), clearable recent actions, favorites, disabled-state
  guidance, and shortcut/group hints.
- **Guided sample tour** — first-run cards plus File / command-palette sample variants open the bundled
  layered demo directly into editable type, live-stack, or text-handoff workflows.
- **Import / export** — open/place/paste PNG/JPEG/WebP; round-trip the native `.gimpshop` archive with source geometry,
  profiles, provenance, and editor-only state; exchange layered OpenRaster and common-subset PSD with visible warnings;
  or use appearance-first flattened OpenRaster and queued PNG/JPEG/WebP web exports when exact rendering matters most.
  Camera RAW containers such as CR2, NEF, ARW, and DNG are not currently shipped as supported formats: a technically
  qualified decoder candidate is not included until its modified LibRaw binary has a distribution-cleared
  corresponding-source build.
- **Installable PWA** — add it to your dock/home screen and it runs **fully offline**.

## Install as an app (PWA)

The editor ships a web manifest and a service worker, so supporting browsers offer an **Install**
action. Once installed it launches in its own window and works **with no network connection** — the
app shell and every code and asset chunk are cached on first visit (stale-while-revalidate). Fitting,
since the editor never needed a server in the first place. Two specialist payloads are deliberately
fetched on first use rather than at install: the local-segmentation model and its selected LiteRT runtime
(about 26 MB raw on a device's first use, behind Local Region Treatment) and any future RAW decoder. The worker caches each on that first
load, so they too keep working offline afterwards.

The optional commercial hosted build deliberately removes the manifest and replaces the offline
worker with a cache-clearing, self-unregistering kill switch because it must maintain a current
admission lease. Production additionally uses a fresh origin and no-store shell responses. The
default/local build remains the full offline PWA.

## Hosted production · 10 free concurrent users

Hosted mode wraps the same local image engine in a production control plane:

- Supabase passwordless Auth with PKCE and Cloudflare Turnstile protection.
- An atomic PostgreSQL lease admits up to **10 simultaneous free users** globally.
- The 11th free user sees a clear upgrade screen; a current Stripe subscriber bypasses the free pool.
- 90-second leases, 30-second heartbeats, per-account rate limits, and automatic expiry reclaim abandoned seats.
- Stripe Checkout, signed/idempotent webhooks, and Customer Portal self-service keep billing server-authoritative.
- Hosted builds fail closed when Supabase, CAPTCHA, support, privacy, or terms configuration is missing.

See [the cost model](./docs/HOSTED_COSTS.md) for the dated operating assumptions, vendor sources,
and the conditions under which they must be refreshed before a budget decision.

Start with the [database architecture](./docs/DATABASE_ARCHITECTURE.md), then follow the
[production deployment runbook](./docs/HOSTED_DEPLOYMENT.md). A normal `npm run build` remains offline-first;
only `npm run hosted:build` creates and inspects a commercial artifact. Production releases run after the
complete CI workflow succeeds for the exact `main` commit and reject placeholder, test, or administrative keys.
The ordered publisher applies reviewed migrations, deploys every Edge Function, and passes remote CORS and
webhook availability checks before it publishes the matching frontend.

## Architecture

```mermaid
flowchart LR
  UI["React UI<br/>(panels · canvas · menus)"] -->|dispatch| Store["Zustand store"]
  Store -->|reversible command| History["Undo/redo history<br/>(GPU-snapshot aware)"]
  Store -->|narrow ops| Bridge["Canvas bridge"]
  Bridge -->|owns| GL["WebGL2 resources<br/>(textures · FBO pool)"]
  Model["Document model<br/>Layer · Mask · Selection · AdjustmentNode"] --> Store
  Bridge --> Compositor
  Compositor -->|sRGB blit| Canvas([Canvas])
  HostedGate["Optional hosted gate"] -. "auth · lease · billing metadata" .-> ControlPlane["Supabase + Stripe"]
  HostedGate --> UI
  Library["Local Library"] -. "per-project opt-in backup" .-> Backup["Supabase project metadata<br/>and private archive Storage"]
```

TypeScript model objects hold document data; the canvas bridge owns all GPU-side resources and
exposes a narrow set of operations (create layer, write pixels, read histogram, flip/rotate,
invalidate cached filter output). Every mutation flows through the Zustand store, which records a
reversible command into the history stack.

**Rendering is bottom-to-top, per visible layer:**

```mermaid
flowchart TD
  A["Layer source texture"] --> B["Apply effect stack<br/>(ping-pong FBO passes)"]
  B --> C["Modulate by mask × opacity"]
  C --> D["Apply layer styles"]
  D --> E["Blend into accumulator<br/>(GIMP blend-mode family)"]
  E --> F["Linear → sRGB tonemap"]
  F --> G(["Viewport blit (zoom/pan)"])
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full contributor map.

## Tech stack

| Layer | Choice |
|---|---|
| Build / dev | Vite 6, TypeScript 5 (strict) |
| UI | React 18, Tailwind CSS, Radix UI primitives, lucide-react |
| State | Zustand + a custom undo/redo command-history layer |
| Rendering | WebGL2 (RGBA16F), hand-written GLSL shaders — no canvas2d compositing |
| Files | `fflate` (ZIP), `ag-psd` (lazy PSD adapter), native File/Clipboard/Drag-drop APIs |
| Tests | Vitest + V8 coverage, Playwright browser canaries |

The default editor needs no backend, WASM toolchain, or native dependencies: it ships as static,
offline-capable assets. The optional hosted build adds the narrow Supabase/Stripe identity,
admission, and billing control plane described above; pixels and project files stay local except for
the per-project **Cloud backup** a signed-in hosted user explicitly opts into.

## Run locally

Requires **Node 20+** and npm.

```bash
npm install
npm run dev        # start the Vite dev server
npm run build      # tsc -b + the default offline production build
npm test           # run the Vitest suite once
npm run test:e2e   # run the Playwright canaries across desktop, narrow, and hosted profiles
```

To publish, `npm run build` and serve `dist/` as static files — see
[docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for the two deploy tracks (the free
static-only build and the optional hosted control plane) and the host-portability
caveats around `public/_headers`.

### Ask

**Ask** opens beside imported photos on eligible wide desktops, folding the right dock to a narrow rail and refitting the photo ([ADR 0111](./docs/adr/0111-ask-gives-the-photo-the-stage.md)). **Close Ask** retains the session and draft; **Show Ask when a photo opens** in Preferences controls automatic opening. Try “too dark”, “noir with vignette” or “fix the colours”, or pick from photo-specific split starting-point tiles that audition on hover/focus ([ADR 0121](./docs/adr/0121-ask-split-starting-points.md), [ADR 0126](./docs/adr/0126-photo-specific-starting-points.md)). **Enhance** reads the photo’s light and colour on the device; already-satisfied single-clause requests reply in plain words without staging an invisible draft or routing to the engine ([ADR 0125](./docs/adr/0125-on-device-already-satisfied-and-cast-diagnostics.md)), and moods (`Cinematic`, `Moody`, `Noir`) adapt to highlight/shadow headroom ([ADR 0128](./docs/adr/0128-perceptual-clipping-diagnostics-and-mood-rolloff.md)). Supported subject/background requests isolate a clear subject on a cached working copy (`≤ 1500 px`) and refine edges at full resolution on Keep ([ADR 0129](./docs/adr/0129-working-cutout-cache-and-edge-upsampling.md)). Press Enter to send, Shift+Enter for a new line, and Up arrow in an empty composer to recall a request. Steer the draft with Strength or more/less, hold Before to compare, and Discard to drop the whole draft. On-device drafts preview at display resolution and upload nothing; **Keep** applies the same editable operations at full photo size in one History step (using GPU-reduced native checks above 3 MP) with exact **Undo** ([ADR 0106](./docs/adr/0106-drafts-preview-keep-applies.md), [ADR 0124](./docs/adr/0124-gpu-native-identity-for-large-local-drafts.md)), and kept looks can be applied to other open photos ([ADR 0114](./docs/adr/0114-kept-ask-look-on-open-photos.md)).

The optional **image engine** connects with one click to a running local worker (`npm run engine`) with pre-send time estimates and explicit sharing/spending limits ([ADR 0115](./docs/adr/0115-engine-discovery-and-send-estimates.md)). It supports **Point at Object** and **Brush Area** area edits that preserve outside pixels bit-identically ([ADR 0119](./docs/adr/0119-engine-area-edits-preserve-outside.md)), whole-photo scaling on 12–50 MP photographs ([ADR 0123](./docs/adr/0123-whole-photo-engine-scaling.md)), 1 or 3 human-selected options ([ADR 0117](./docs/adr/0117-human-engine-candidates.md)), on-photo progress and wipe reveals ([ADR 0118](./docs/adr/0118-engine-wait-and-reveal-on-photo.md), [ADR 0122](./docs/adr/0122-engine-result-chrome.md)), follow-up refinement chains ([ADR 0116](./docs/adr/0116-engine-followup-chain.md)), and immediate **Keep** on arrival with non-blocking full-size GPU verification ([ADR 0107](./docs/adr/0107-engine-result-is-keepable-on-arrival.md), [ADR 0127](./docs/adr/0127-non-blocking-full-size-engine-keep.md)). The separately built `agentic` artifact keeps its own explicit sharing and consent controls. See [Ask](./docs/manual/ask.md) and the [Capability Matrix](./docs/CAPABILITY_MATRIX.md). The earlier reviewed-run workspace and Autopilot are retired ([ADR 0101](./docs/adr/0101-ask-only-ai-surface.md)).

For local image batches, **File → Prepare Image Sizes…** and the Project Hub
open the same workflow for supported JPEG and PNG sources, named dimensions and
selected PNG delivery. [Prepare Image Sizes](docs/IMAGE_SIZE_PACK.md).

### Useful scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server with HMR |
| `npm run data:merge` | Produce local campaign graphics from CSV rows and a reviewed design. See the [data merge guide](docs/DATA_MERGE.md). |
| `npm run catalog:cards` | Pair each promotion with its approved SKU photo and review all product cards before export. See [catalog cards](docs/CATALOG_CARDS.md). |
| `npm run campaign:editions` · `npm run campaign:changes` | Publish square, story and banner graphics and a buyer line sheet from a verified catalog. Send only changed files on the next revision. See [Campaign Editions](docs/CAMPAIGN_EDITIONS.md). |
| `npm run campaign:compare` | Review changed artwork, prices and buyer-sheet positions before approving the next edition. See [Campaign Review Changes](docs/CAMPAIGN_REVIEW_CHANGES.md). |
| `npm run studio:annotate` | Mark two listing details, a white-margin frame and packaging areas in an offline proof, then collect the reviewed scope for `studio:features`. See [Feature Annotation](docs/FEATURE_ANNOTATION.md). |
| `npm run studio:features` | Create square and landscape product gallery cards from a photo and two marked details. Protect packaging text and review the exact files to deliver. See [Product Feature Graphics](docs/PRODUCT_FEATURES.md). |
| `npm run campaign:locations` | Split approved campaign artwork into a separate offline proof and ZIP for each store using its exact offer assignments. See [Campaign Packets by Location](docs/CAMPAIGN_LOCATIONS.md). |
| `npm run retail:tickets` | Turn a price list into US Letter shelf tickets with scannable internal SKUs. For a price or assortment revision, `npm run retail:reprints` prints just the cards that need replacing and lists old cards to pull. See [Retail Shelf Tickets](docs/RETAIL_TICKETS.md) and [Replacement Shelf Tickets](docs/RETAIL_REPRINTS.md). |
| `npm run studio:camera` | Prepare local camera JPEGs for studio work. Review eligible oriented, profiled or progressive photos and publish the approved sRGB PNGs. See [Local Camera Intake](docs/CAMERA_INTAKE.md). |
| `npm run web:delivery` | Prepare and review native-size photo files within byte caps, then deliver the accepted subset. [Web Delivery](docs/WEB_DELIVERY.md). |
| `npm run studio:working-files` | Prepare one to four selected feature cards as editable native working files on the qualified local runtime. [Editable Feature Projects](docs/FEATURE_PROJECTS.md). |
| `npm run studio:crops` | Mark the content to keep in each photo, prepare multiple aspect ratios, and choose the reviewed crops to deliver. [Protected Photo Crops](docs/PHOTO_CROPS.md). |
| `npm run studio:assets` · `npm run studio:proof` | Trim and pad transparent artwork, watermark photo sets or collect the original files a client approved. Clients can also mark areas to revise and return instructions for each. See [Studio Assets](docs/STUDIO_ASSETS.md), [Client Selects](docs/CLIENT_SELECTS.md) and [Client Retouch Requests](docs/CLIENT_RETOUCH.md). |
| `npm run graphics:prepare` and `npm run graphics:pack` | Export an approved folder, checked CSV batch or verified catalog run to named PNG sizes. See [bulk graphics](docs/BULK_GRAPHICS.md). |
| `npm run build` | Type-check (`tsc -b`) + production build to `dist/` |
| `npm run verify:quick` | The per-commit fast tier: app and scripts `typecheck`, cached `lint`, and `test:fast` (the unit tests attributed to your uncommitted changes). Run after each coherent change; it proves your change only |
| `npm run test:fast` | Run only the unit tests Vitest attributes to the uncommitted changes |
| `npm run clean` | Remove the six generated output directories and their supported `.artifacts/` locations; preserve dependencies and source files |
| `npm run verify` | Run every static gate plus the production build; test suites remain separate |
| `npm run gate` | Scoped landing proof: pin check, static checks, Vitest-related units plus mandatory guards, default and Ask/image-engine browser journeys, census and bundle; all independent failures are reported together. Unknown bases, infrastructure or broad changes fall back to all units. |
| `npm run pins` | Regenerate mechanical source, menu, chunk and automation pins; review each printed diff. `-- --check` reports drift without rewriting pins. |
| `npm run gate:full` | Complete release-tag proof, including released source hashes; nightly also runs the full corpus. Scoped runs retain native-entry admission tests. |
| `npm run verify:full` | Run static/build gates, full unit coverage, default and Ask/image-engine browser suites, then standalone privacy and bundle checks |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Type-check `src/` and `vite.config.ts` |
| `npm run typecheck:scripts` | Type-check `scripts/`, `tests/`, and the Playwright/Vitest configs |
| `npm run lint` | `eslint .` — the idiom gate (IMP56). Must be error-free |
| `npm run lint:fix` | `eslint . --fix` — autofixes quote style and `prefer-const` |
| `npm test` | Run the unit suite once |
| `npm run test:watch` | Vitest watch mode |
| `npm run test:coverage` | Run with a V8 coverage report |
| `npm run test:parallel` | Run the complete unit corpus with the qualified fresh source workers and exclusive process-boundary tests on a qualified runtime — used by `npm run gate:full` ([limits and qualification](./tests/runner/README.md)) |
| `npm run test:runner:qualify` | Check fresh worker isolation and native-load refusal for a candidate serial test runtime ([qualification guide](./tests/runner/README.md)) |
| `npm run test:e2e` | Run the Chromium canaries across desktop, narrow, and hosted profiles |
| `npm run test:e2e:agent-run` | Run the retained Ask browser project (`playwright.agent.config.ts`; all seven Playwright configs are tabulated in [docs/agents/e2e-discipline.md](./docs/agents/e2e-discipline.md)) |
| `npm run ui:census` | Tour the UI at five viewports and fail if a layout, contrast, naming or overlap count rose against the committed baseline ([method](./docs/agents/ui-census.md); `npm run ui:census:update` rewrites the baseline) |
| `npm run stats` | Print live feature counts from the registries (`-- --json` for JSON) |
| `npm run automation:check` | Validate the generated automation manifest contract |
| `npm run photos:judge` | Run the private local Chromium Ask diagnostic across real photographs (contact sheets, timings, cast/clipping flags; never keeps or uploads; [ADR 0113](docs/adr/0113-local-ask-photo-diagnostics.md), [ADR 0125](docs/adr/0125-on-device-already-satisfied-and-cast-diagnostics.md), [ADR 0128](docs/adr/0128-perceptual-clipping-diagnostics-and-mood-rolloff.md)) |
| `npx vite-node scripts/check-chunk-evaluation.ts` | Import every emitted production JS chunk in a fresh Chromium page (both cold and after entry) to catch module-evaluation failures ([scripts/check-chunk-evaluation.ts](scripts/check-chunk-evaluation.ts)) |
| `npm run automation:agent-companion` | Start the separately enabled local-development companion using the Keychain wrapper |
| `npm run automation:agent-eval-ladder` | Produce deterministic, provider-free R1–R5 local evidence; it does not run provider, browser, file, or native/visual-mutation work |
| `npx vite-node scripts/run-agent-ladder-mounted-evidence.ts` | Validate the separate provider-free transient unique-temp source/spec-bound artifact for its exact local browser scenario; output is only `{ "status", "digest" }`, never an artifact path |
| `~/.config/ai-keys/run.zsh npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=layer-opacity` | Run the one-dispatch, proposal-only layer-opacity transport canary |
| `~/.config/ai-keys/run.zsh npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=effect-disable` | Run the one-dispatch, proposal-only effect-disable transport canary |

Every script file is indexed with its alias in [scripts/README.md](./scripts/README.md). Three
aliases are exact duplicates kept on purpose (`AGENTS.md` makes npm scripts additive-only):
`automation:ai-edit` = `automation:openai-edit`, `automation:ai-smoke` = `automation:openai-smoke`,
and `automation:agent-gemini-browser-eval` = `test:e2e:agent-run:live`.

Run `npm run clean` after stopping builds, previews, and test or AI Treatment runs. The command
is exactly `node scripts/clean.mjs`: it removes `dist/`, `dist-agentic/`, `coverage/`,
`test-results/`, `playwright-report/`, and `ai-treatment-runs/`, plus the coverage, test-results,
playwright-report, ai-treatment-runs, and ui-census children of `.artifacts/`. Save any run evidence you
want to retain first. Missing directories are a no-op. The command accepts no path arguments,
uses this checkout's script location regardless of the calling directory, and preserves
`node_modules/`, source files, custom output destinations, and unrelated `.artifacts/` children.
A symlink at an owned leaf is unlinked; a symlinked `.artifacts/` parent is refused.

Coverage now writes to `.artifacts/coverage/`; Playwright diagnostics to `.artifacts/test-results/`
(with each suite's existing subdirectory), and its CI HTML report to `.artifacts/playwright-report/`.
The AI Treatment CLI defaults to `.artifacts/ai-treatment-runs/`; an explicit `--out-dir` still
selects a custom destination. Existing output and historical evidence are not migrated.
Builds continue to use `dist/`, with the agentic browser suite's isolated build in `dist-agentic/`.

A few scripts set environment variables with POSIX `VAR=1 cmd` syntax, which `cmd.exe` does not
understand. Each has an additive `:win` sibling using the Windows `set VAR=1&&` form —
`automation:planning-contracts:win`, `automation:ai-companion:win`, and
`automation:agent-companion:win`. The originals are unchanged; use whichever matches your shell.

### Feature stats

The headline numbers in this README are not hand-maintained — they are computed from the same
registries the app ships, and `npm run docs:check` (a CI step) fails the build if this file,
`index.html`, or the social card drifts from them:

```bash
$ npm run stats
Non-destructive operations     62
Operation categories           8
Blend modes                    61 (40 default, 21 legacy)
One-click look presets         24
Layer styles                   8
Layer-style presets            11
```

## Testing & quality

The scoped gate compares the merge base with `GATE_BASE` (default `origin/main`) through the
working tree, including dirty and untracked files. Vitest chooses related tests and the gate
adds fixed repository, build, provider, admission and GPU guards. The final line prints the
selected count and completed proof. Inspect group decisions with `npm run gate -- --plan`;
`--only <group>` is diagnostic. `--fail-fast` restores early exit, while the default reports all
independent failures. A failed build skips build consumers. `--check-jobs` checks whether the
machine is quiet; wait for foreign jobs before timing a run.

Run `npm run pins` before landing when the first check reports mechanical drift, then review its
diffs. Provider-schema snapshots encode behavior and must be reviewed separately. The released
source-byte assertion belongs to full/nightly proof; admission tests remain in every landing.
Owner-provided prior times were about 80 s static, 520–550 s units, 250 s default browser,
115–200 s Ask/engine, 103 s census and 1 s bundle. The final Node 24.20.0 scoped infrastructure gate passed in 1,100.39 s; observations are documented in the
[baseline playbook](docs/agents/verify-baseline.md). Ask and census overlap with two Ask workers after three passing trials; unit and default
browser remain serial.

Run `npm run verify:quick` after each coherent change and before committing, then the focused
suites that exercise it. The integration owner runs `npm run gate` once on the combined,
frozen tree. Use `npm run gate:full` for the complete release-tag proof; nightly also runs the
full corpus. `npm run verify:full` remains a separate static/build, coverage, browser, privacy
and bundle sequence that stops at its first failure. Artifact-specific, live-provider, Edge
Function and database checks remain separate and run when required by the changed boundary.

- `npm run typecheck` covers `src/` and `vite.config.ts`; `npm run typecheck:scripts` covers `scripts/`, `tests/`, and the Playwright/Vitest configs; `npm run verify` runs both plus every other static/build gate, while Vitest and Playwright remain separate runs.
- **1,497 Vitest files** (counted 2026-09-16 from the three `include` globs in `vitest.config.ts`; the
  assertion count is omitted rather than quoted stale) cover the pure-function core and integration
  contracts: color management
  (sRGB↔linear, ICC container inspection and bounded iCCP decode), source/display transforms, clipping/scopes,
  layered `.gimpshop`/OpenRaster/PSD interchange, archive/GPU preflight limits, multi-document state, recovery,
  raw texture checkpoints, touch gestures, export sizing, custom gradients, font catalogs, history bookmarks, and
  pinned samplers, in addition to the existing
  tone/auto-enhance math, the document/layer/selection models, the adjustment-op registry,
  command-history semantics, project serialization, flood-fill selection, gradient sampling,
  command-palette fuzzy matching, the **video-scope synthesis** (waveform/parade/vectorscope), the
  **Liquify displacement** math, the **frame-time statistics**, the **seam-carving** energy/DP/seam
  pipeline, the **PatchMatch** inpainting NNF, the **CLAHE** clip/CDF/tile pipeline, the **Poisson**
  harmonic solver, the **Dark Channel Prior** dehaze pipeline, the **Reinhard lαβ** colour transfer,
  the **bilateral** edge-preserving filter, the **pixel-sort** span logic, the **median-cut**
  quantizer, **Floyd–Steinberg** error diffusion, the **SLIC** superpixel clustering, and the
  **Bowyer–Watson Delaunay** triangulation. Coverage is enforced by measured per-area floors in
  `vitest.config.ts` — a core gate over `src/lib`, `src/state`, `src/model`, and the op registry/presets,
  plus a separate, deliberately lower gate for the more recently instrumented `src/ui`. Run
  `npm run test:coverage` for the current figures; a single headline percentage is no longer meaningful
  now that those two very different surfaces are measured together.
- **Playwright browser canaries** across desktop, narrow, and hosted Chromium profiles exercise intuitive entry flows,
  responsive workspaces, rendered project round-trip, multi-document pixel/history continuity and close confirmation,
  exact WebGL context restoration, lazy PSD layered import/export, the Projects hub and detail, culling at 320/375/480
  px, durable Jobs, cross-tab locking, hosted sign-in, the 11th-user upgrade boundary, lease-expiry recovery, and the
  Cloud-backup contract (explicit per-project opt-in for bounded metadata and snapshot archives;
  file handles and local analytics stay on-device). Failure artifacts retain the browser report
  and test results for diagnosis.
- **Edge Function tests** cover account deletion, Checkout idempotency and rate limits, exact-price drift,
  CORS, request parsing, Stripe signatures, and subscription normalization. CI separately runs pgTAP assertions
  and the local-only 20-client capacity race; those database gates require a running local Supabase stack and are not
  implied by a normal `npm test` run.
- **Registry-integrity tests** assert the parallel metadata tables stay in sync — every operation is
  reachable from a menu, and every preset references a real op with valid params — catching the
  "silently dropped from the UI / project file" class of bug at build time.
- **History tests** prove undo/redo GPU snapshots are released exactly when a command leaves history
  permanently (trim, redo-clear, clear) and never during ordinary undo/redo — guarding both leaks
  and use-after-free.
- **Adversarial audits** — the engine, serialization, state, and UI have been reviewed by multi-agent
  audits; findings (an unbounded GPU-texture leak, a flood-fill queue overflow, a `.gimpshop`
  layer-style allowlist that dropped three style types, command-palette a11y issues) are fixed and
  regression-tested.
- **CI** (`.github/workflows/ci.yml`) runs strict type-check, the unit corpus in eight shards, automation
  validation, hosted static checks, Edge Function verification, the PostgreSQL pgTAP suite, and a real
  20-client concurrency race proving the ten-seat cap on every push and PR — in parallel jobs sized for
  a verdict in about ten minutes, reported by the one required check, `build-and-test`. The browser
  proof of every landing is the Mac's `npm run gate`. **Nightly** (`.github/workflows/nightly.yml`)
  runs the two Playwright suites in parallel shards, the whole corpus under the coverage thresholds,
  the UI census, both emitted artifacts with their privacy inspections, feature stats, and the bundle
  budget — once a night and on demand (`workflow_dispatch`, one suite or all). **Deploy** (`.github/workflows/deploy.yml`) starts only after
  the full CI workflow—including the PostgreSQL job—passes for a push to `main`, checks out that exact SHA,
  advances the database and all Edge Functions, verifies the live CORS/webhook boundary, and only then publishes
  the inspected fail-closed hosted artifact; arbitrary dispatches and the legacy ungated GitHub Pages publisher
  are disabled.
- TypeScript runs in **strict** mode with no `any` in committed code.

## Project structure

The directory tree is maintained in one place, [AGENTS.md § Directory layout](./AGENTS.md#directory-layout),
and `npm run docs:check` fails when it drifts from the real `src/` tree, so it is the copy to trust.
In one breath: `src/engine` is WebGL2 and the op registry, `src/model` the document types, `src/state`
the Zustand store and history, `src/tools` the brush and selection algorithms, `src/lib` pure
modules grouped by subject (`color/`, `layer/`, `text/`, `automation/`, `export/`, `project/`, …),
`src/ui` the React surfaces, `scripts/` the gates and CLIs ([index](./scripts/README.md)),
`tests/e2e` the Playwright specs, `supabase/` the optional hosted control plane, and
`automation-agent-kit/` a generated artifact. The narrative map is [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

## Documentation

- [AGENTS.md](./AGENTS.md) — implementation contract: architecture rules, design tokens, guardrails.
- [PLAN.md](./PLAN.md) — the live plan and recent rounds. Earlier rounds are maintained historical
  records under [docs/plan/](./docs/plan/), indexed at the top of PLAN.md.
- [CLAUDE.md](./CLAUDE.md) — contributor read order, worktree practice, and verification route.
- [GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md) — authoritative math reference for the GIMP/GEGL ops.
- [.codex/README.md](./.codex/README.md) — index of every milestone spec by series, and how the `m`/`I`/`IMP`/`AX`/`DT` numbering schemes relate.

Everything under `docs/` is routed by [docs/README.md](./docs/README.md).

## Browser support

Requires WebGL2. Prefers RGBA16F intermediates when `EXT_color_buffer_float` is available and falls
back otherwise. Very large images are bounded by the GPU's max texture size; open, new-document,
scale, and place flows reject or warn rather than fail silently.

## License

[MIT](./LICENSE).
