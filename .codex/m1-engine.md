MILESTONE M1 — WebGL2 engine core, color management, document model, viewport, image open.

FIRST re-read `AGENTS.md` (stack, color/pipeline philosophy, directory layout, guardrails). M0
(scaffold + UI shell + zustand store + primitives) is already in place — BUILD ON IT, do not rewrite
the UI. This milestone makes the canvas real: load an image and display it correctly, with pan/zoom.

## Pre-step (M0 regression to fix first)
The dev console floods with React warnings: *"Function components cannot be given refs … Did you
mean to use React.forwardRef()?"* (50×), originating from `ui/primitives` components used as Radix
`asChild` triggers (IconButton, and any other primitive passed as a Tooltip/Dropdown/Select trigger).
Fix by wrapping those primitives in `React.forwardRef` and forwarding `ref` + spreading props onto the
underlying DOM element, so Radix `asChild` anchoring works and the console is clean. Verify zero such
warnings remain after your changes (the app must boot with NO console errors/warnings).

## Architecture (follow precisely — M2–M5 depend on these contracts)

### Color model (GEGL-faithful)
- Layer pixel data is stored in **linear-light RGBA, float (RGBA16F)** textures. Straight (NON-pre-
  multiplied) alpha in the stored texture.
- On image import (sRGB 8-bit), upload to a temp sRGB8 texture, then run a conversion pass
  sRGB→linear into the layer's RGBA16F texture (use the exact IEC 61966-2-1 piecewise transfer).
- The compositor works entirely in **linear**; the final present pass does **linear→sRGB** to the
  8-bit default framebuffer.
- Provide GLSL helpers `vec3 srgb_to_linear(vec3)` / `vec3 linear_to_srgb(vec3)` in a shared
  `engine/shaders/common.ts` and use them everywhere. Feature-detect float color-render support
  (`EXT_color_buffer_float`); if absent, fall back to RGBA8 layer/accumulator textures and log a warning.

### engine/gl/ — low-level wrappers (typed, minimal, reusable)
- `context.ts` — `createGL(canvas)`: WebGL2 with `{alpha:true, premultipliedAlpha:false, antialias:false,
  preserveDrawingBuffer:false, depth:false, stencil:false}`. Detect & store capabilities
  (colorBufferFloat, maxTextureSize). Export a `GLCaps` type and the chosen internal formats
  (`RGBA16F` or `RGBA8`).
- `program.ts` — `Program` class: compile vertex+fragment, link, cache uniform/attrib locations,
  helpers `use()`, `setUniform(name, value)` (handle float/vec2/vec3/vec4/int/mat3/sampler), throws
  with the shader info log on error.
- `texture.ts` — `Texture` class: wraps a GL texture (target 2D). ctor(gl, {width,height,internalFormat,
  filter,wrap}); `uploadImage(source)`, `uploadPixels(data,format,type)`, `resize(w,h)`, `bind(unit)`,
  `destroy()`. Default filter NEAREST for exact 1:1, but support LINEAR for viewport scaling.
- `framebuffer.ts` — `Framebuffer` class wrapping a color texture as a render target; `bind()`,
  `setSize(w,h)`, validity check, `destroy()`.
- `fboPool.ts` — `FboPool`: `acquire(w,h)` returns a Framebuffer (matching or new), `release(fb)`.
  Used for ping-pong intermediates. Keyed by size; reuse aggressively. `dispose()`.
- `quad.ts` — fullscreen draw helper: a single VAO (a big triangle or unit quad) + `drawFullscreen(program)`.
  Vertex shader passes through clip pos and a 0..1 `vUv`.

### engine/shaders/common.ts
Export reusable GLSL string fragments: the fullscreen vertex shader, srgb<->linear helpers,
a checkerboard function `vec3 checker(vec2 fragPx, float size)`, and small utils. Keep shaders as
tagged/plain template strings in `.ts` files under `engine/shaders/`.

### engine/Compositor.ts
- `class Compositor` owns the GL context, the FboPool, a `ResourceManager` (see below), and the cached
  programs (a "copy/convert" program, a "composite Normal-over" program, a "present" program).
- `composite(doc): Framebuffer` — allocate a linear RGBA16F accumulator sized to the document; clear to
  transparent; iterate layers **bottom→top**; for each visible layer: bind its texture, draw onto the
  accumulator with **source-over (Normal)** modulated by `opacity` and (if present) its mask texture.
  Return the accumulator. (M2 replaces the single Normal program with the full blend-mode set; keep the
  per-layer draw isolated in a method `drawLayer(acc, layer)` so M2 can extend it cleanly.)
- `present(acc, viewport, canvasSize)` — final pass to the default framebuffer: draw a checkerboard
  background (screen-space, ~8px cells, two greys ~#3a3a3a/#2e2e2e in sRGB), then the composited image
  transformed by the viewport (zoom + pan, mapping image space to screen), converting linear→sRGB.
  Use NEAREST when zoom ≥ 1 (crisp pixels) and LINEAR when zoom < 1 (smooth minification).
- `render(doc, viewport, canvasSize)` = composite then present. Cheap to call every rAF; only re-composite
  when the document is dirty (track a `revision` counter on the doc/store; cache the accumulator otherwise).

### engine/ResourceManager.ts
- Maps `layerId -> { texture: Texture, mask?: Texture }`. The model holds plain data (no GL handles);
  GPU resources live here, created/destroyed alongside layers. Methods: `createLayerTexture(layerId,
  width,height)`, `getTexture(layerId)`, `setMask(...)`, `dispose(layerId)`, `disposeAll()`.

### model/ (plain, serializable-friendly data; NO GL handles here)
- `types.ts` — `BlendMode` (string union incl. at least: normal, multiply, screen, overlay, darken,
  lighten, color-dodge, color-burn, hard-light, soft-light, difference, exclusion, hue, saturation,
  color, luminosity, addition, subtract, grain-extract, grain-merge, divide — M2 fills in the math;
  define the enum now), `LayerType` ('raster'|'group'|'adjustment').
- `Layer.ts` — interface/class: `id, name, type, visible, locked, opacity (0..1), blendMode,
  offset:{x,y}, size:{w,h}, hasMask, maskEnabled, effects: AdjustmentNode[] (empty in M1), parentId,
  collapsed`. Factory `createRasterLayer(...)`.
- `AdjustmentNode.ts` — `{ id, type: string, params: Record<string,number|number[]>, enabled }`
  (definitions land in M3; just the type now).
- `Document.ts` — `id, name, width, height, dpi, layers: Layer[] (z-order bottom→top), activeLayerId,
  selection (null = all selected for now), revision:number`. Helpers: add/remove/reorder layer,
  `bumpRevision()`, find active layer.
- `Selection.ts` — placeholder type now (mask texture single-channel); M4 implements editing. Treat
  null selection as "all".

### state/ (extend the existing zustand store; don't fork it)
- Add to the editor store: `document: Document | null`, `viewport: { zoom, panX, panY }`, `activeLayerId`,
  and actions: `setDocument`, `newDocument(width,height,fill)`, `setViewport`, `zoomTo`, `zoomAtPoint`,
  `fitToWindow`, `actualSize`, `setActiveLayer`. Keep large pixel data OUT of the store (only metadata).
  Bump `document.revision` on any change that affects pixels so the engine re-composites.
- A thin bridge so `CanvasView` gets the live document + viewport and the Compositor re-renders on change.

### lib/ image IO
- `lib/image/open.ts` — `openImageFile(file: File): Promise<{bitmap, width, height}>` using
  `createImageBitmap` (fallback to `<img>`+canvas). `decodeToDocument(file)` builds a Document with one
  raster layer, uploads via ResourceManager (sRGB8→linear16F), sets active, returns it.
- `lib/image/sample.ts` — `createSampleDocument()`: generate a visually rich procedural image in an
  offscreen canvas (e.g., a smooth multi-hue gradient + a soft vignette + a few translucent shapes) so
  the app can show an impressive picture with no binary asset. ~1600×1000.

### ui wiring
- `CanvasView.tsx` — replace the M0 placeholder: mount a `<canvas>`, instantiate the Compositor, use a
  `ResizeObserver` (account for `devicePixelRatio`) to size the drawing buffer, and a rAF loop that
  renders when dirty. Pointer handling:
  - **Pan**: hold Space + drag, OR middle-mouse drag, OR Hand tool drag. Update `panX/panY`.
  - **Zoom**: mouse wheel zooms about the cursor (`zoomAtPoint`); Ctrl/Cmd+0 = fit, Ctrl/Cmd+1 = 100%.
    Clamp zoom (e.g. 0.02–64). Show a temporary zoom readout.
  - Track cursor position in image coordinates and push to the status bar (x,y).
  - When no document: keep the M0 empty-state (Open / New / drag-drop). Implement **drag-and-drop** of an
    image file onto the canvas to open it, and **paste** (Ctrl/Cmd+V) of an image from clipboard.
- Wire **File ▸ Open** (file picker), **File ▸ New** (simple dialog: width/height/fill = transparent or
  white; reuse the themed Dialog primitive), and an empty-state **"Try a sample"** button → `createSampleDocument`.
- Update StatusBar to show real zoom %, document `WxH`, cursor x,y. Update the active-layer wiring so the
  LayersPanel reflects the real document's layers (read-only rendering is fine for M1; full editing is M2)
  — at minimum show the actual layer(s) of the open document with a live thumbnail if easy, else a swatch.

## Acceptance / verify
- `npm run build` passes (tsc strict + vite) with **zero** errors. `npm run dev` boots.
- Opening a PNG/JPG (via File▸Open, drag-drop, or paste) shows it **color-correct** (no gamma washout),
  centered and fit to the view.
- Pan (space-drag/middle/Hand) and wheel-zoom-about-cursor are smooth; Fit and 100% work; checkerboard
  shows through transparent areas; status bar shows live zoom/size/cursor.
- No WebGL console errors; handles canvas resize and high-DPI without blurriness or distortion.
- "Try a sample" loads the procedural image.

In your final message: list new/changed files, confirm the build result and dev URL, describe how color
management and the viewport transform are implemented, and note anything deferred to M2.

## Guardrails
- No backend. No canvas2d compositing (canvas2d only allowed inside `createSampleDocument`/decode helpers).
- Keep the M0 UI/store intact and extend it. Keep model free of GL handles (handles live in ResourceManager).
- Keep `drawLayer` isolated so M2 can add the blend-mode set without restructuring the compositor.
- Maintain TypeScript strict; no `any` in committed code.
