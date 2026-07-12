# Architecture

This guide explains how the project is organized and how a user action becomes rendered pixels. The binding contract remains [../AGENTS.md](../AGENTS.md); this file is a contributor map.

## Design Goals

GIMPshop Web is a single-page, offline-capable image editor. The app is designed around four constraints:

- The document model is non-destructive by default.
- Pixel compositing and filters run through WebGL2, not Canvas2D.
- Color operations must respect the linear/perceptual distinctions documented in [../GIMP_ALGORITHMS.md](../GIMP_ALGORITHMS.md).
- UI behavior should feel like a professional desktop editor while staying accessible through React, Tailwind, and Radix primitives.

## Main Data Types

The document model lives under src/model/.

- Document: canvas dimensions, DPI, ordered layer list, active layer, persistent ruler guides, selection mask metadata, and revision tracking.
- Layer: raster/group/adjustment layer metadata, visibility, lock state, opacity, blend mode, transform, mask state, effect stack, style stack, text content, and group parent/collapsed state.
- AdjustmentNode: a non-destructive operation with type, params, and enabled.
- Selection: document-wide mask data and bounds, with helpers for combine, feather, grow, shrink, invert, and border operations.
- HistogramData: histogram readback data used by panels and auto-enhance actions.

The model intentionally stores metadata and command state, not raw WebGL handles. GPU resources are owned by the engine/canvas layer and addressed by layer ids.

## State And Commands

src/state/editorStore.ts is the central Zustand store. It owns:

- The current Document.
- Tool options and active tool.
- Active edit target, workspace experience, panels, rulers, guide visibility/snapping, viewport, canvas size, effects-comparison view state, cursor position, colors, thumbnails, dirty state, custom presets, and recent-file metadata.
- A LayerResourceBridge supplied by the canvas implementation.

Every meaningful mutation should be a named history command. The command helpers in src/state/history.ts keep undo and redo reversible. For model-only changes, commands usually store before/after document snapshots or targeted inverse operations. For pixel changes, the bridge captures/restores affected GPU resources as needed.

Blend-mode exploration is deliberately outside that mutation path. `src/lib/layerBlendPreview.ts` validates a
document/layer/mode candidate and derives a shallow render-only `Document`; `CanvasView` keeps that metadata in a ref
and passes the derived document only to the on-screen compositor frame. Every distinct candidate receives a unique
safe negative revision (`-2`, `-3`, ...) so both the composite cache and isolated-group effect cache recompute, while
`-1` remains reserved for `Compositor.invalidate()`. The canonical Zustand document never changes until Select's
`onValueChange` calls `setLayerBlendMode`, so hover/focus cannot enter history, dirty state, recovery, serialization,
export, snapshots, scopes, handoff copy, or automation status. Closing the menu or changing the document/active layer
clears the ref and redraws the canonical positive revision. Adjustment layers are excluded because their compositor
path mixes the effected backdrop at opacity and does not apply raster/group blend math.

Before/After effects comparison is another render-only boundary, but it deliberately does not manufacture a second
`Document`. The session-only store fields describe whether the split or momentary Before peek is visible and retain a
normalized document-space divider position. They are absent from `Document`, history, local persistence, recovery,
and `.gimpshop` manifests. The compositor's internal `effects-bypassed` traversal skips adjustment layers, layer/group
adjustment stacks, and layer styles without calling the normal zero-effect executor path, so it cannot evict canonical
effect caches. Pixels, text, masks, selection clipping, visibility, opacity, transforms, hierarchy, and blend modes
remain identical on both sides; this is why the UI says **Before effects**, never **Original**.

The bypassed frame is presented once and copied from the drawing buffer into a canvas-sized RGBA8 screen texture.
The canonical full frame is then presented, and a small overlay shader restores the captured Before pixels only inside
the document and to the left of the split. Divider-only movement therefore re-presents instead of recompositing, while
the capture key follows render-document identity/revision, GPU content invalidations, viewport, drawing-buffer size,
DPR, and theme backdrop. Normal rendering releases the comparison texture. Public composite readback, save/export,
snapshots, Scopes, Navigator, automation, and handoff paths remain full/After-only.

The shared Radix `Select` keeps live preview opt-in. A preview-enabled control associates explicit instructions with
its trigger, announces the focused candidate, keeps the canonical item checkmark intact, and renders a viewport-bounded
scroll region with Radix scroll controls for long lists. Combobox/listbox/option descendants are treated as global
shortcut boundaries by `isEditableTarget`, so Arrow navigation cannot also nudge the canvas layer. The top-level shell
uses shrinkable, overflow-contained grid rows; on very narrow screens the application-menu nav becomes a horizontal
scroll strip while the workspace and command controls remain fixed.

When adding a new mutating feature:

1. Add precise model types if needed.
2. Add a store action that validates the active document/layer state.
3. Push a named command with undo and redo behavior.
4. Invalidate effect caches or thumbnails when the result can affect rendering.
5. Mark the document dirty when the change affects saved output.

## Rendering Pipeline

The compositor and WebGL helpers live under src/engine/.

Important pieces:

- Compositor.ts: document rendering, layer traversal, blend/style/effect composition, selection and viewport handling.
- ResourceManager.ts: GPU resource ownership and bridge operations for layer textures, masks, selections, caches, and thumbnails.
- gl/: context, program, texture, framebuffer, FBO pool, and quad helpers.
- shaders/: shared GLSL helpers and blend shader code.
- ops/: operation definitions, shader wiring, executor logic, and presets.

The typical frame:

1. Ensure the active document has GPU resources for each visible drawable layer.
2. Traverse layers from bottom to top, respecting groups and visibility.
3. Render a layer source into an intermediate target.
4. Execute enabled AdjustmentNode passes, using cached outputs where possible.
5. Apply masks, selections, opacity, transforms, and layer styles.
6. Blend the result into the accumulator with the selected blend mode.
7. Final-blit the accumulator into the canvas with viewport pan/zoom and linear-to-sRGB conversion.

In effects-comparison mode, the same traversal first runs its internal bypass variant to refresh the retained Before
screen only when its capture key changes, then ends on the normal full variant so the compositor cache and every
downstream readback remain canonical.

The layer model uses straight alpha. Blend/composite code premultiplies only where the GIMP/GEGL math requires it.

Beyond rendering, the compositor also exposes:

- captureCompositeSample: a downscaled sRGB readback of the full composite (256-px long edge) used by
  the Scopes panel to build the waveform/parade/vectorscope each document revision.
- applyDisplacementWarp: the Liquify warp pass — it resamples a layer's pre-stroke backup through an
  RG32F displacement grid (texelFetch-based bilinear) straight into the live layer texture.
- getPerfStats / runBenchmark: rolling per-frame timing for the performance HUD and a
  gl.finish()-synchronized throughput benchmark. The frame-time math lives in src/lib/perfStats.ts.

## Effects And Filters

src/engine/ops/registry.ts declares all operation metadata: operation type, label, category, parameter specs, and defaults. The UI and menus consume the registry rather than hardcoding filter lists.

There are 54 operations across eight categories (registry.ts is the authoritative inventory):

- Tone (11): brightness-contrast, levels, curves, exposure, threshold, invert, linear invert, desaturate, posterize, solarize, clarity.
- Color (12): hue-saturation, color balance, vibrance, temperature, black & white, channel mixer, gradient map, photo filter, color fill, split toning, tritone, sepia.
- Blur (4): gaussian blur, box blur, motion blur, tilt-shift.
- Sharpen (3): unsharp mask, sharpen, high pass.
- Noise (3): RGB noise, HSV noise, film grain.
- Pixel (1): pixelize.
- Stylize (14): vignette, emboss, edge detect, glow, halftone, oil paint, scanlines, comic, sketch, dither, lens flare, light leak, clouds, glitch.
- Distort (6): twirl, ripple, pinch/bulge, polar coordinates, chromatic aberration, kaleidoscope.

Each node also carries an optional `opacity` (Fade) that mixes its output with its input in linear light.

Adding an operation usually means:

1. Add the AdjustmentOpType union member in src/model/AdjustmentNode.ts.
2. Add an OP_DEFINITIONS entry with typed params and safe defaults.
3. Wire the shader/pass implementation in the op executor.
4. Make sure alpha, color space, selection clipping, and FBO release behavior match existing patterns.
5. Verify that Properties, Filter/Image menus, presets, serialization, and project load paths continue to work.

## File IO

File and project IO lives under src/lib/.

- image/open.ts: decode browser images and produce source pixels.
- export/encode.ts: WebGL readback and PNG/JPEG/WebP encoding.
- project/gimpshop.ts: native .gimpshop zip format with manifest and image assets.
- recent.ts: local recent-file metadata. Browser security still requires re-picking real files.

Project save/load should preserve document dimensions, layer metadata, masks, selection, ruler guides, effect stacks, layer styles, text layers, and pixel assets. Unknown or missing assets should fail gracefully with a user-facing error instead of corrupting the document.

## UI Layout

The React UI lives under src/ui/.

- layout/: menu bar, toolbar, tool options, dock panels, status bar, and app shell.
- canvas/: WebGL canvas host, pointer handling, overlays, rulers and draggable guides, dialogs, drag/drop, paste, export, project bridge, and canvas actions context.
- panels/: layers, properties, history, color, scopes, and navigator panels.
- primitives/: themed Radix wrappers for dialog, dropdown, select, slider, tooltips, panel, separators, number input, and icon buttons.

UI text should be compact and tool-like. Use lucide icons for icon buttons where possible, keep controls keyboard reachable, and preserve the CSS-token theme in src/theme/tokens.css.

### Workspace experience disclosure

`src/lib/experienceMode.ts` defines the `essentials | pro` presentation preference. It is deliberately
outside the Document model: changing it must not create a history command, mark a document dirty, alter
pixels, change file compatibility, or grant/revoke any capability. `main.tsx` resolves the saved choice
and applies `data-experience` to the root before React renders; `editorStore.ts` exposes the current value
and small set/toggle actions. The choice is stored in localStorage as `gimpshop:experienceMode`.

Startup resolution is conservative:

- A valid explicit value wins.
- Confidently empty GIMPshop storage starts in Essentials and persists that choice.
- Existing `gimpshop:` or `gimpshop.` state without a mode key migrates to Pro, preserving the previously
  visible full editor surface.
- Malformed, unreadable, unenumerable, or unwritable storage falls back to Pro.

Disclosure is implemented at the UI edges. Toolbar keeps a focused direct-tool set plus a More-tools menu
in Essentials. PanelDock renders a Radix tab-based Focus Dock for Layers, Adjust/Properties, History, and
Color, force-mounting the four panel bodies so local search/draft state survives tab changes while CSS hides
inactive content. Expensive visibility-dependent work remains gated: the hidden Adjust panel retains its local
drafts but does not schedule GPU histogram readback until selected. Each active body owns the remaining height
through an independent ScrollArea. Pro keeps
the vertical accordion and additionally renders Automation, Scopes, and Navigator. StatusBar swaps between
contextual guidance and full diagnostics; CanvasView progressively reveals empty-document presets and sample
tours; MenuBar owns the top-bar switch, View commands, Preferences cards, and the live contextual-action portal.

Panel visibility and width remain shared workspace chrome. `activeEssentialPanel` is persisted separately
from the Pro `collapsedPanels` map in the version-tolerant panel-dock preference payload. Essentials focus,
toggle, bulk-collapse, and reset actions never rewrite the Pro accordion snapshot; Pro accordion actions do
not replace the selected Essentials tab. Window commands keep stable semantic ids in both experiences, and
workspace summaries/reset drift report the mode-appropriate model instead of deriving a fictitious accordion
state for Essentials.

The shared command and automation surfaces must not be filtered by workspace experience. Menu commands,
shortcuts, command-palette entries, semantic command ids, and `AutomationBridge` stay registered and mounted
in both modes. A command that targets a Pro-only Scopes or Navigator panel may switch to Pro before revealing
it, but that is navigation, not authorization. Automation status reports `experienceMode` for operator
context. Native `.gimpshop` serialization does not include the preference.

### Contextual command center

`src/lib/contextualCommands.ts` is the pure policy layer behind Essentials' zero-query command-center home. It accepts
a deliberately small editor snapshot—document presence and dirtiness, selection presence, and normalized active-layer
type/lock state—plus the canonical live `PaletteCommand[]`. Policy candidates are identified only by stable semantic
command id. The resolver keeps the original enabled command objects, attaches concise rationale text, skips missing or
disabled candidates, deduplicates ids, and returns at most three suggestions without executing or mutating anything.

The policy branches by useful editing state: an editable raster receives non-destructive enhancement/look/type ideas;
an editable raster selection receives removal, masking, and crop actions; a locked layer receives unlock/copy/new-layer
escape routes; text receives layout and handoff actions; and an adjustment layer points to its live Adjust controls.
Without a document, a separate starter branch returns Open, New, and Try Sample so Essentials never falls through to
the dense zero-query command list. Dirty documents reserve the third preferred slot for Save Project. Enabled document-level actions such as Add Text,
Export As, Quick Export PNG, and Fit on Screen fill gaps when stronger contextual candidates are unavailable.

`MenuBar.tsx` already owns the authoritative command array and the required store context, so it normalizes editable
text to the resolver's `text` kind and computes suggestions only for Essentials. `CommandPalette.tsx` renders those
live commands as a scrollable **Suggested next** card grid when the query is empty. Cards stay outside the combobox
listbox, carry their rationale in the accessible name, and run through the existing `runCommand` path so dialog
teardown, recent-command persistence, and command behavior remain identical. While the home is visible, the input
omits listbox `aria-controls`/`aria-activedescendant`; typing restores the normal ranked result list immediately. The
result list keeps its accessible label and selected state on each `role="option"` itself, contains no nested controls,
and exposes row-aligned pointer/touch pin controls in a sibling column plus an active-option control in the footer.

`src/lib/contextualActionBar.ts` derives presentation metadata and one deterministic visibility decision from that
same suggestion array. The bar is eligible only for an Essentials document with suggestions, outside Zen mode,
the command center, Crop, and Transform. `ContextualActionBar.tsx` never registers or clones a command: it preserves
the resolver's canonical command objects and caps the surface at three items. MenuBar's tested execution adapter
records the same recent-command id before synchronously invoking `command.run()`. Synchronous invocation preserves
browser user activation for clipboard-backed actions. `AppShell.tsx` owns a pointer-transparent portal target over
the grid so the bar can account for toolbar and dock width without moving or shrinking the WebGL canvas. At narrow
widths only the primary action, More, and disclosure control remain visible, with enough bottom clearance for the
wrapped canvas zoom HUD. CanvasView moves the Essentials selection HUD to the upper-left while retaining its Pro
bottom-left location, preventing the two overlays from competing. Stable positional keys preserve focus when a
command changes the suggestion in its slot; the disclosure controls transfer focus to their replacement, and closing
the command center returns focus to the visible top-bar launcher (or the canvas in Zen mode).

`src/lib/commandPalette.ts` also owns mode-specific launcher copy and counted starter queries. Essentials uses outcome
language (Enhance, Remove object, Crop, Add text, Export, Handoff), while Pro retains the existing editor-taxonomy
chips. `src/lib/commandAliases.ts` maps matching natural phrases such as `brighten photo`, `remove selected object`,
`add headline`, and `export for web` onto the same canonical commands. Suggestions and starter chips are views over
the registry, not new commands, so command count, semantic ids, automation exposure, and Pro behavior do not drift.

## Tooling And Interaction

Tools are selected in store as ToolId and exposed by the toolbar, keymap, and canvas pointer handling. Algorithmic helpers live under src/tools/.

Global shortcuts are defined in src/lib/keymap.ts. The keymap avoids triggering commands while focus is inside an editable input, textarea, select, or contenteditable element.

### CPU image algorithms (readback → process → write-back)

Some operations are inherently CPU algorithms rather than GPU shader passes. They follow a shared
pattern: read the layer/composite back to an sRGB byte buffer (Compositor.readLayerPixelsSrgb /
readCompositePixelsSrgb), process on the CPU in a pure module, then write the result back via
Compositor.uploadPixelsToLayer and commit a single undoable resource command.

- **Seam carving** (`src/lib/seamCarving.ts`) powers Content-Aware Scale: dual-gradient energy → a
  cumulative-cost dynamic program → min-seam backtrack → batched seam removal / averaged seam
  insertion (height via transpose), plus a bilinear resampler. `contentAwareScale()` in CanvasView
  carves a bounded-resolution copy, resamples to the exact requested size, and commits a
  dimension-changing document command (like crop/scale).
- **PatchMatch inpainting** (`src/lib/patchMatch.ts`) powers Content-Aware Fill: a seeded PRNG, an
  integral-image source-validity test, and the NNF init/propagate/random-search/vote EM loop.
  `contentAwareFill()` builds a hole mask from the active selection, fills a bounded region, writes
  only the hole pixels back, and commits a same-dimension resource command (like Cut Pixels).

A larger family of from-scratch algorithms run as whole-layer pixel ops through the shared
`runWholeLayerPixelOp` helper (readback → pure function → upload → one undoable resource command),
each a deterministic, unit-tested module in `src/lib/`: **CLAHE** (`clahe.ts`), **Poisson/harmonic
fill** (`poisson.ts`), **Dark Channel Prior dehaze** (`dehaze.ts`), **Reinhard lαβ match-color**
(`matchColor.ts`), **bilateral** (`bilateral.ts`), **pixel sort** (`pixelSort.ts`), **median-cut**
(`medianCut.ts`), **Floyd–Steinberg dither** (`floydSteinberg.ts`), **SLIC superpixels** (`slic.ts`),
**Bowyer–Watson Delaunay low-poly** (`lowPoly.ts`), **XDoG ink** (`xdog.ts`), **Non-Local Means**
(`nlm.ts`, integral-image accelerated), **MSRCR Retinex** (`retinex.ts`, 3×-box fast Gaussian),
**Perona–Malik anisotropic diffusion** (`anisotropic.ts`, conductance LUT), **weighted Voronoi /
Lloyd stippling** (`stipple.ts`), **anisotropic Kuwahara** (`kuwahara.ts`, structure tensor),
**rotated-screen CMYK halftone** (`halftoneCmyk.ts`), **Canny** (`canny.ts`, NMS + hysteresis),
**Sobel height-to-normal** (`normalMap.ts`), **ROF total-variation denoise** (`totalVariation.ts`,
Chambolle dual projection), and **tonal crosshatch** (`crosshatch.ts`).

All pure cores are deterministic and unit-tested (`*.test.ts` next to them).

When adding a tool:

1. Extend ToolId and default tool options.
2. Add toolbar/menu/keymap affordances.
3. Implement pointer behavior in the canvas path.
4. Route destructive pixel writes through bridge methods and history commands.
5. Respect active layer lock state, masks, selections, and active edit target.

## Verification Checklist

Before handing off a documentation-adjacent code change, run:

~~~bash
npm run build
npm run typecheck
~~~

For rendering, filter, import/export, or UI work, also run npm run dev and smoke-test in the browser:

- Open the sample.
- Add or duplicate a layer.
- Apply an effect and edit its params.
- Try undo/redo.
- Export PNG or save/reopen a .gimpshop project.
- Confirm the console is clean.
