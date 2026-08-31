<div align="center">

# GIMPshop Web

**A Photoshop/GIMP-class photo editor that runs entirely in your browser.**
WebGL2 compositor · non-destructive GEGL-style pipeline · layers, masks, selections · installable & offline.

[![Tests](https://img.shields.io/badge/tests-872_Vitest_files-22c55e)](#testing--quality)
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

## What it is

GIMPshop Web is **not** a toy filter demo. It is a real, layered image editor — built like a
desktop application but shipped as a static web app. The default build has no server or upload path:
open it, drop in an image, and every pixel is processed on your GPU. An optional hosted control plane
adds sign-in, admission, and billing; it receives project metadata and snapshot archives only when a
signed-in user explicitly enables Cloud backup for that individual project.

The image-processing core deliberately **ports GIMP / GEGL algorithms** — blend modes, tone and
color operations, spatial filters, selections, and color management all follow documented formulas
([GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md)) rather than ad-hoc canvas tricks.

| | |
|---|---|
| **61** non-destructive operations across 8 categories | **61** GIMP/GEGL blend modes (40 default-linear + 21 legacy) |
| **8** Photoshop-parity layer styles + **11** style presets | Text Type Styles + Text/HTML/CSS/SVG handoff preview |
| **24** live-preview look presets + histogram auto-enhance | Automation recipes + LLM/browser-agent command inbox |
| **100%** client-side · installable PWA · works offline | Native `.gimpshop` + layered OpenRaster/PSD interchange |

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

That is the project workflow, stated honestly. **Photoshop** delivers this only by pairing you with **Adobe Bridge**
or **Lightroom** — separate products, separate windows, a subscription. **GIMP** has no project
management at all. GIMPshop Web ships ingest, culling, versioning, search, and single-file portable
projects in the same 100%-client-side editor, free in both Essentials and Pro. (Cloud backup of a
project is the one optional, hosted-only, per-project opt-in; ratings and flags travel with it, while
version history stays local by design.)

## Product tour

### Pro workspace

[![GIMPshop Web Pro workspace showing the layer stack and selected-layer inspector](./docs/screenshots/pro-workspace.jpg)](./docs/screenshots/pro-workspace.jpg)

<sub>The same layered sample in Pro · expanded stack, history, and Inspector · click for full resolution</sub>

Pro opens the complete split dock on the same document: the layer stack and history stay visible alongside selected-layer
inspection, typography, effects, automation, scopes, and navigation.

### Export for Web

[![GIMPshop Web Export for Web dialog previewing a transparent active-layer export](./docs/screenshots/export-for-web.jpg)](./docs/screenshots/export-for-web.jpg)

<sub>Active-layer PNG · transparent 476 × 152 crop · responsive size queue · click for full resolution</sub>

The export workspace previews real compositor output, measures encoded size, supports document, selection, and
layer scopes, and queues responsive dimensions without changing the canvas.

## Why this is hard

Most "browser photo editors" are a `<canvas>` with a few `filter:` CSS calls. This one is closer to
the real thing, and the interesting engineering is underneath:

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
- **Essentials / Pro workspaces** — Essentials keeps the core tools, a four-destination Focus Dock, guided
  start choices, a contextual canvas action bar, a concise hint line, and an outcome-first command center in view; Pro
  discloses the complete toolbar, dense command palette, Automation, Scopes, Navigator, full diagnostics,
  a resizable split dock, and a progressively disclosed Inspector that becomes a narrow-screen drawer.
  Dark, Light, and System appearance modes update both semantic UI tokens and the WebGL backdrop. Fresh installs start
  in Essentials, while existing GIMPshop browser profiles migrate conservatively to Pro so established
  workflows do not lose visible controls.
- **True multi-document tabs** — up to 24 documents stay live with their own GPU resources, history, viewport,
  active layer, and dirty state. Imported ids are remapped to avoid cross-document collisions, while per-tab and
  aggregate retained-memory bounds prevent runaway sessions. Dirty tabs receive separate, atomic IndexedDB recovery
  checkpoints whose 256px source/mask/selection tiles rewrite only when their content fingerprints change. These
  restart checkpoints preserve 8-bit visible data but intentionally do not promise float precision or undo history.
  A separate exact raw WebGL checkpoint restores live texture precision and GPU-backed history after context loss only
  when its state signature still matches.
- **Project Hub** — the app opens into a full-screen **Project Hub**, and the editor is a space you enter by opening a
  document and leave again with your tabs preserved. A left rail switches three sections: **Projects** (every project
  and document), **Recents** (recent-file cards with thumbnails and one-click reopen), and **Start** (New, Open, Import,
  quick canvas, and the guided sample tours). Return to the hub from the menu-bar wordmark button, **Window ▸ Project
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
- **Automation recipes** — repeatable designer loops for social variants, product cleanup, thumbnails,
  watermark proofs, handoff exports, designer loop task packs, templated job parameters, variant queues, custom JSON imports,
  and agent-visible run reports. LLM/browser-agent workflows get the same runtime through a live
  `window.gimpshopAutomation` API, DOM event bridge, preflight status snapshots, one-command agent canvas-and-recipe runs, schema/tool manifest, agent playbook, visible bridge self-test,
  direct task-pack run commands, creative-brief planning, deterministic browser AI-edit mocks, a direct `gimpshop_apply_photo_action` tool for single-step edits like denoise/dehaze/equalize, and live `list` / `preview` / guarded `run` editor-command tools that expose menus, tools, tool options, and presets through stable semantic ids. Promise-returning edits are awaited and explicit no-op receipts stop a run before later exports. The toolkit also includes a local task-pack CLI for config-file customization, queue-level job sheets, portable agent handoff bundles, local agent-kit exports, a machine-readable agent capability map, API-safe function tool definitions, local LLM tool-call conversion, ready Agent Command JSON emission, and a schema-backed Agent Command inbox with machine-readable results for sandboxes that can only type into the page.
  `npm run automation:validate` gives LLM/operator loops an offline preflight for generated recipes, commands, job sheets, creative briefs, and the shipped manifest contract.
  Paste `automation-agent-kit/examples/openai-mock-edit-agent-command.json` into the Agent Command inbox for no-key deterministic browser proof. Live provider planning is available only through the external Node CLI with `--live --allow-remote-content`; the browser never accepts provider credentials or sends image context to a provider.
- **61 operations** — tone (curves/levels/exposure…), color (hue-sat/balance/temperature/split-tone/tritone/sepia…),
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
- **Command center / palette** — `Cmd/Ctrl+K` reaches the same fuzzy launcher over every menu command,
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

The expected small-production baseline is approximately **$25.83–$26.67/month** plus Stripe transaction
fees; paid transactional email raises that to roughly **$45.83–$46.67/month**. A vendor-free-tier pilot
can be $0, but is not the production recommendation. See [the cost model](./docs/HOSTED_COSTS.md) for
current assumptions and official sources.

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
  Canvas -. "pixels never sent" .-> ControlPlane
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
offline-capable assets. The optional hosted build adds only the narrow Supabase/Stripe identity,
admission, and billing control plane described above; pixels and project files stay local except for the
per-project **Cloud backup** a signed-in hosted user explicitly opts into.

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

### Optional local Agent Run

Agent Run is a separate, local-development-only tool for a bounded
inspect → act → inspect loop on the active document. It needs an existing
Keychain-backed Gemini setup; do not put a credential in a shell command or
browser configuration.

```bash
~/.config/ai-keys/run.zsh npm run automation:agent-companion
```

This starts a loopback Vite **serve** server with the normal local companion plus
the separately gated Agent Run route. The browser keeps document/history
authority; the companion uses the fixed `gemini-3.6-flash` /
`agentic-reasoning-v1` medium-thinking route for one validated proposal at a
time. **Agent Run V2** is the product surface on the validated `agent-run-v1`
wire protocol. Its 15 canonical local proposal names cover status,
numeric inspection, recipe validation/application, layer properties, adjustments,
layer transforms, exact same-run revert, canvas resize, portable looks, text,
non-destructive effect management, nonspatial selection algebra, layer-stack and
style actions, and checked local whole-raster flips. They are internal validated
protocol entries, not provider declarations. For each turn, Gemini receives a
bounded, deterministic goal-relevant subset of the closed provider-function
catalog together with review and terminal outcomes. A provider
`gimpshop.apply_photo_action` call is converted locally to
`gimpshop.apply_recipe`; `gimpshop.validate_recipe` and
`gimpshop.apply_recipe` remain local protocol entries. The provider gets no
generic browser, filesystem, or editor-command bridge. General
`window.gimpshopAutomation` commands remain a separate operator surface and are
not sent to or exposed by Agent Run. For discovery, read
[`automation-agent-kit/manifest/agent-run-capabilities.json`](automation-agent-kit/manifest/agent-run-capabilities.json):
it is a portable capability catalog, not a browser bridge or provider request
schema. Its current availability and authority metadata distinguish ordinary
`agent-run` operations with `agent-with-review` authority from the narrower
`checked-local` raster flip; reviewed-local and manual-only rows remain human-led.

Prepare and review the exact preview, which is bound to the same in-memory
document object as its ID and revision, then grant consent for a bounded segment of
up to 8 UI turns, 4 mutations, 5 visual observations, and 24 journal entries. The
five observations are the initial reviewed preview plus one fresh exact recapture
after each permitted mutation. The turn budget limits provider decisions; the
separate mutation budget limits local edits, so a read-only turn does not consume
an edit. Each UI turn can make at most two provider requests because one same-turn
format repair is allowed; a run therefore makes at most 16 requests. Every
provider request is capped at 4,096 output tokens.
Later turns may also resend up to 24 sanitized run-progress receipts and the four
most recent bounded numeric inspection results. Inspection samples at most 65,536
pixels locally and returns only a selected scope plus numeric luminance,
channel, clipping, contrast, noise, sharpness, or alpha-coverage measurements;
it never returns pixels, coordinates, labels, paths, or local IDs. Undo-history
counts, local IDs, names, pixels, provider prose, and raw errors stay out of
receipts and results.
The preview-bearing turn may retransmit those exact preview bytes once. There is
no automatic transport retry, and turns are deliberately paced for the local
one-second companion gate. Editing the goal, preparing a fresh visual preview,
stopping, or ending the run breaks the segment and needs fresh consent. Requests
are stateless with provider-side request storage disabled; GIMPshop Web does not
retain raw provider output, but cannot change Google project logging or account
terms.

Agent Run permits a typed whole-image photo action only for a document with
exactly one active, unlocked raster layer. A layered, grouped, adjustment, or
locked document is a capability gap for that action. The local runtime rechecks
the exact document object, resource, and layer after its yield; it verifies
readback, makes transactional backup/final state, proves rollback on failure,
and records a commit witness. An unverified pixel failure stops the agent.

Other closed mutations each make exactly one ordinary undo command after their
own document, revision, opaque-handle, semantic, and history witnesses pass.
They include registry-derived scalar-safe non-destructive effects (48 current
operations), nonspatial whole-document selection algebra, compatible layer-stack
metadata and built-in style presets, active-layer transforms, bounded canvas
resize, audited Vivid, Matte Fade, or Sepia looks, and exact bounded text.
`transform_layer` supports non-destructive active-layer rotation, alignment,
positioning, centering, fit, and fill geometry; it changes transform metadata
rather than raster pixels. Text
uses closed safe CSS font stacks plus explicit size, weight, stretch, tracking,
line-height, alignment, color, and italic choices where supported. They are not a
recipe language: the model cannot request files, exports, projects, queues,
arbitrary presets, scripts, Python, PSD tools, provider-selected masks, or
spatial selections. The current run can reverse only its immediately preceding,
checkpointed mutation, exactly once, through native Undo; a human or intervening
edit invalidates that option. Names, paths, IDs, and per-layer pixels remain local
except for explicit text the person asked to add.

An explicit whole-active-raster **Flip Horizontal** or **Flip Vertical** is a
separate checked-local action, not arbitrary transform authority. It requires no
active selection, an unlocked current raster layer, a live Canvas renderer, exact
source-and-mask snapshots, and one history command. Admission is capped at 64 MiB
per snapshot and 128 MiB retained for the command. Undo and redo restore the
current renderer from those snapshots byte-exactly; every successful flip pauses
for a fresh visual review. Destructive raster/pixel rotation, crop, merge, masks,
brush work, and other destructive edits remain outside Agent Run.

Natural explicit text requests use deterministic local placement; the person does
not need to phrase a position. For an explicitly named text color, the closed
aliases are white `#ffffff`, black `#000000`, red `#ff0000`, green `#008000`,
blue `#0000ff`, yellow `#ffff00`, cyan `#00ffff`, magenta `#ff00ff`, and
gray/grey `#808080`. Ambiguous, multiple, comparative, or unknown color wording
does not guess: Agent Run stops for user input.

Every explicitly requested supported text option—font size, closed named color,
left/center/right alignment, bold/regular, or italic/roman—must appear exactly
in the proposal. The local policy rejects an omission rather than silently
falling back. Placement is different: when no placement is requested, the local
default is deterministic. A requested non-default, custom, corner, or `x`/`y`
placement is not representable by this tool, so Agent Run requires user input
instead of defaulting it.

The V1 text path is one anchored closed command, optionally preceded by one
exact inspection before Add. Text containing ASCII or curly double quotation
marks is unavailable because those marks delimit the exact payload; use the
manual editor or resolve it with **Needs User Input**.

Inspection is read-only. After any confirmed mutation or exact revert, Agent Run
clears old read results, prepares a fresh exact local preview, pauses, and needs
new consent before another Gemini turn. Every mutation therefore needs later
exact visual evidence before completion. The final turn cannot start a mutation;
when it lacks required visual evidence, Agent Run makes a local-only final preview
instead of asking for unusable consent. A malformed or unavailable later provider
turn, observation failure, or other non-user-stop error after a receipt-confirmed
edit also prepares an exact local-only result preview before stopping, but only
while the same document object, ID, and revision remain current. **Stop** prevents
new local actions and discards late results, but cannot retract content already
sent to Google. If a recipe action committed but its renderer becomes unavailable
before confirmation, the run pauses without treating that edit as visually
verified or sending another provider turn; it never auto-undos the durable edit,
so restore the renderer, review the result, and use normal Undo if needed.
Reloading also interrupts the memory-only run.

Terminal outcomes and local-region capture failures provide an announced recovery
next step—for example, update the goal and prepare a new exact preview, use the
manual editor, or review the selected project/current document and retry capture.
If the same locally rejected proposal appears twice, Agent Run stops rather than
spending the remaining turns on it.

For a goal such as “remove all red logos or text from the background,” Agent Run
goes directly to human Local Region Treatment before the companion or consent.
It always captures the current editor state as a fresh Library snapshot, including
for an already linked document. That snapshot follows a chosen project's existing
Cloud backup setting: after capture, backup is attempted asynchronously and the
handoff does not claim that upload completed. A new review project stays local.
The exact reviewed goal remains visible up to 2,000
characters. Only a normalized goal of at most 512 characters can prefill the
optional Gemini region-suggestion query; longer goals are explained, never
truncated or sent as that query. Optional Gemini rectangles are individually
added as human drafts; the person chooses Content-Aware Fill, Opaque Cover, or
Regional Blur and approves the exact local result. Gemini never chooses the
treatment or executes it. At capture, the handoff stages the current edited goal
shown in the workspace, never a prior terminal run goal.

Static and hosted builds omit Agent Run even if local flags are present during
`vite build`, because the capability requires Vite `serve`. A dedicated Agent
Playwright CI canary covers the browser boundary. Narrow live companion evidence
also exists: a Keychain-backed isolated `gemini-3.6-flash` /
`agentic-reasoning-v1` run made two HTTP 200 turns—local numerical inspection,
then the exact non-destructive document Exposure adjustment (`exposure: 0.35`,
`blackLevel: 0.02`)—and advanced revision 1 → 2 with one Undo entry before a
fresh unchecked review. A separate authorized V3 text canary made one
provider-backed turn for `Add a text layer “Fresh” in white at font size 48.` On
its 1448 × 1086 document, it created canonical `#ffffff` text at deterministic
local `x=116`, `y=413`, advanced revision 1 → 2 and history 0 → 1, then paused
at a fresh unchecked review. Native Undo and Redo restored the exact respective
text states; the composite changed at 1,641 pixels and recorded no browser
errors. Redacted durable evidence is under
`ai-treatment-runs/agentic-harness-live/canary-20260729T-live-text-v3-policy/`
(report SHA-256 `04d111694288bc306feb4ef94e5092a9252d8a6ca06d4f64991e5d5a6b86f579`).
These narrow inspect → Exposure and text-path proofs do not establish broad text
quality, cost, availability, deployment, or spatial-removal behavior. See [Automation and LLM Tooling](./docs/AUTOMATION.md#bounded-local-agent-runs)
and [ADR 0004](./docs/adr/0004-agent-runs.md).

Reviewed Procedure V3 also provides a local **Procedure M** lane. Its default is
review after every mutation and at most four mutations. When an import requests
checked-local milestones and its compiled calls qualify, it can show a separate
human-approved schedule. That acknowledgement permits an exact preview but does
not run anything; the reviewed preview mints the one-use activation that running
consumes. That route permits no more than four checked-local mutations in a
milestone and no more than 16 in that procedure. It is in-tab only and has no
provider, **Jobs**, file, project-scale, or spatial-treatment authority; final
human review is still required. The default evidence-ladder CLI is deterministic
and provider-free R1–R5 only. Its mounted evidence is a separate provider-free
wrapper that validates a transient unique-temp source/spec-bound artifact and
emits only `{ "status", "digest" }`, never an artifact path. Live-provider
canaries remain separate commands; provider and deployment claims require
separate evidence.

### Useful scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server with HMR |
| `npm run build` | Type-check (`tsc -b`) + production build to `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `eslint .` — the idiom gate (IMP56). Must be error-free |
| `npm run lint:fix` | `eslint . --fix` — autofixes quote style and `prefer-const` |
| `npm test` | Run the unit suite once |
| `npm run test:watch` | Vitest watch mode |
| `npm run test:coverage` | Run with a V8 coverage report |
| `npm run test:e2e` | Run the Chromium canaries across desktop, narrow, and hosted profiles |
| `npm run test:e2e:agent-run` | Run the separate Agent Run browser project (`playwright.agent.config.ts`) |
| `npm run stats` | Print live feature counts from the registries (`-- --json` for JSON) |
| `npm run automation:check` | Validate the generated automation manifest contract |
| `npm run automation:agent-companion` | Start the separately enabled loopback Agent Run companion; run through the Keychain wrapper above |
| `npm run automation:agent-eval-ladder` | Produce deterministic, provider-free R1–R5 local evidence; it does not run provider, browser, file, or native/visual-mutation work |
| `npx vite-node scripts/run-agent-ladder-mounted-evidence.ts` | Validate the separate provider-free transient unique-temp source/spec-bound artifact for its exact local browser scenario; output is only `{ "status", "digest" }`, never an artifact path |
| `~/.config/ai-keys/run.zsh npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=layer-opacity` | Run the one-dispatch, proposal-only layer-opacity transport canary |
| `~/.config/ai-keys/run.zsh npm run automation:agent-invariant-gemini-canary -- --live --allow-remote-content --max-provider-dispatches=1 --scenario=effect-disable` | Run the one-dispatch, proposal-only effect-disable transport canary |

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
Non-destructive operations     61
Operation categories           8
Blend modes                    61 (40 default, 21 legacy)
One-click look presets         24
Layer styles                   8
Layer-style presets            11
```

## Testing & quality

- **872 Vitest files** (on-disk count, 2026-08-26; last full green run measured **871 files /
  11,131 passed, 1 file / 1 test skipped** at IMP61A, 2026-08-26 — the skip is the live-provider-gated
  `agent-run-live-score.test.ts`) cover the pure-function core and integration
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
  Cloud-backup privacy contract (no pixels, handles, or local analytics on the wire). Failure artifacts retain the
  browser report and test results for diagnosis.
- **67 Edge Function tests** cover account deletion, Checkout idempotency and rate limits, exact-price drift,
  CORS, request parsing, Stripe signatures, and subscription normalization. CI separately runs 147 pgTAP assertions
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
- **CI** (`.github/workflows/ci.yml`) runs strict type-check, coverage, automation validation, Playwright
  canaries, hosted static checks, Edge Function verification, the PostgreSQL pgTAP suite, a real 20-client
  concurrency race proving the ten-seat cap, feature stats,
  and a production build on every push and PR. **Deploy** (`.github/workflows/deploy.yml`) starts only after
  the full CI workflow—including the PostgreSQL job—passes for a push to `main`, checks out that exact SHA,
  advances the database and all Edge Functions, verifies the live CORS/webhook boundary, and only then publishes
  the inspected fail-closed hosted artifact; arbitrary dispatches and the legacy ungated GitHub Pages publisher
  are disabled.
- TypeScript runs in **strict** mode with no `any` in committed code.

## Project structure

```text
src/
  engine/      WebGL2 resources, compositor, shader programs, blend modes
    ops/       adjustment/filter definitions (registry), executors, presets
    shaders/   GLSL strings: blend + filter shader code
  model/       Document, Layer, Mask, Selection, AdjustmentNode, types
  state/       Zustand store + undo/redo command history
  tools/       brush dab engine, fuzzy selection, clone, gradient, liquify warp
  lib/         color, document stats, file IO, project format, keymap,
               command palette, geometry, seam carving, PatchMatch inpainting,
               and other pure-function modules
  ui/          app shell, canvas, panels, layout, themed Radix primitives
    hub/        the Project Hub landing surface (Projects/Recents/Start)
    hosted/     sign-in, admission, capacity paywall, account and billing UX
public/        PWA manifest, service worker, icons
scripts/       stats, automation validation, hosted-readiness checks,
               agent-kit/manifest generation, docs-link checker
automation-agent-kit/  agent playbook, prompts, schemas, examples, manifest
docs/          architecture + user guide
supabase/      migrations, pgTAP tests, Edge Functions, local function config
```

## Documentation

- [AGENTS.md](./AGENTS.md) — implementation contract: architecture rules, design tokens, guardrails.
- [PLAN.md](./PLAN.md) — milestone history, status, acceptance criteria, deferred work.
- [GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md) — authoritative math reference for the GIMP/GEGL ops.
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — contributor map of model, state, rendering, UI, file IO.
- [docs/USER_GUIDE.md](./docs/USER_GUIDE.md) — editor walkthrough, workflows, and shortcuts.
- [docs/manual/common-workflows.md](./docs/manual/common-workflows.md) — outcome-first routes through common editing, review, and export tasks.
- [docs/manual/README.md](./docs/manual/README.md) — current manual index, chapter catalog, caveats, and cross-links.
- [docs/agents/](./docs/agents/verify-baseline.md) — shared agent playbooks: [failure triage](./docs/agents/verify-baseline.md), [bundle audit](./docs/agents/bundle-audit.md), [e2e discipline](./docs/agents/e2e-discipline.md), [spec authoring](./docs/agents/spec-authoring.md), [GPU-op recipe](./docs/agents/gpu-op-recipe.md), [automation contracts](./docs/agents/automation-contracts.md).
- [docs/CAPABILITY_MATRIX.md](./docs/CAPABILITY_MATRIX.md) — current shipped, gated, unsupported, and proposed workflow boundaries.
- [docs/DATABASE_ARCHITECTURE.md](./docs/DATABASE_ARCHITECTURE.md) — hosted schema, admission invariants, RLS, and billing flow.
- [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) — deployment entry point: the free static-only track and a hand-off to the hosted runbook.
- [docs/HOSTED_DEPLOYMENT.md](./docs/HOSTED_DEPLOYMENT.md) — production deployment, security, operations, rollback, and acceptance tests.
- [docs/HOSTED_COSTS.md](./docs/HOSTED_COSTS.md) — dated vendor pricing, break-even assumptions, and scaling costs.
- [docs/adr/0001-hosted-control-plane-database.md](./docs/adr/0001-hosted-control-plane-database.md) — decision record: why Supabase Postgres for the hosted control plane (vs Firebase/Turso/PlanetScale/self-hosted).
- [docs/adr/0002-hosted-project-backup.md](./docs/adr/0002-hosted-project-backup.md) — decision record: opt-in per-project Cloud backup to Supabase (the amended upload guardrail, storage model, RLS, last-write-wins, and cascades).

## Browser support

Requires WebGL2. Prefers RGBA16F intermediates when `EXT_color_buffer_float` is available and falls
back otherwise. Very large images are bounded by the GPU's max texture size; open, new-document,
scale, and place flows reject or warn rather than fail silently.

## License

[MIT](./LICENSE).
