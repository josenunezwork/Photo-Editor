# GIMPshop Web

GIMPshop Web is a browser-based, Photoshop/GIMP-class photo editor. It is built as a fully client-side Vite + React + TypeScript app with a WebGL2 compositor and a GEGL-inspired, non-destructive image pipeline.

The project goal is not a toy editor. The editor should feel like a polished professional tool: dark docked UI, fast canvas interaction, layers, selections, adjustment stacks, effects, export, project save/load, and image-processing math that follows GIMP / GEGL behavior where specified.

## Technical Highlights

- **WebGL2 compositor in linear light.** Layers composite in RGBA16F linear-light space with sRGB display conversion, ping-pong framebuffer passes, and 54 GIMP/GEGL-referenced blend modes (including the LCH and legacy families).
- **Non-destructive GEGL-style node graph.** 50 adjustment/filter operations across eight categories run as an editable per-layer effect stack; nothing is baked into pixels, and each effect has an Opacity (Fade) control.
- **Faithful image-processing math.** Tone, color, blend, and filter behavior follows the documented formulas in [GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md).
- **Bounded, leak-free GPU memory.** Undo/redo snapshots are tracked as history-owned GPU textures and released exactly when a command leaves history, with a memory cap that trims under pressure — no per-stroke leak.
- **Global command palette.** A Cmd/Ctrl+K fuzzy launcher searches and runs every menu command, adjustment, filter, and tool from one dialog, with curated synonyms (e.g. "resize"→Image Size, "grayscale"→Desaturate, "soften"→Gaussian Blur). The command list is generated from the same data-driven menus and tool registry, so it stays in sync automatically and inherits each action's shortcut hint and enabled/disabled state.
- **100% client-side.** No backend, server, or native dependencies; a complete editor that runs entirely in the browser, including a native `.gimpshop` project format (zip + manifest).
- **Tested and audited.** 700+ Vitest unit tests over the pure-function core, a multi-agent adversarial code audit, and TypeScript `strict` throughout.

## Current Status

The milestone plan in [PLAN.md](./PLAN.md) is the source of truth for progress. The core milestone set is complete through the robustness pass; the improvement phase added creative filters, presets, auto-enhance, layer effects, and text layers; and a hardening pass added a unit-test suite and fixed issues surfaced by an adversarial code audit (including an unbounded GPU-texture leak in the undo system and a flood-fill that could overflow its queue).

At a high level, the app currently includes:

- WebGL2 document rendering with linear-light (RGBA16F) compositing and sRGB display conversion.
- Raster, group, adjustment, and text layers, with masks, opacity, visibility, locking, grouping, ordering, and transforms.
- 54 GIMP/GEGL-referenced blend modes (Normal through the LCH and legacy families).
- **50 non-destructive operations** across eight categories (tone, color, blur, sharpen, noise, pixel, stylize, distort), each with a per-effect Opacity (Fade) control, plus per-layer effect stacks and adjustment layers.
- 8 Photoshop-parity layer styles (drop/inner shadow, outer/inner glow, bevel & emboss, stroke, color & gradient overlay) with 10 style presets.
- 20 one-click look presets and a histogram-driven auto-enhance suite (auto levels/color/contrast/white balance).
- Selections (marquee/lasso/wand), mask editing, brush/pencil/eraser, bucket, gradient, crop, move, transform, color picker, zoom, and hand tools.
- Open/place/paste, export to PNG/JPEG/WebP with scale, background/matte, and quality controls, copy-to-clipboard, and a native `.gimpshop` project format.
- Undo/redo command history with memory-bounded, leak-free GPU snapshots; history navigation; dirty tracking; recent-file metadata; and custom presets.
- A Cmd/Ctrl+K command palette with fuzzy search, keyboard navigation, and match highlighting over every menu command, adjustment, filter, and tool.

## Run Locally

Requirements:

- Node 20 or newer (declared in the `engines` field; Vite 6 requires Node 20+).
- npm is the package manager.

Commands:

~~~bash
npm install
npm run dev
npm run build
npm test
~~~

Useful scripts:

- npm run dev: start the Vite development server.
- npm run build: run tsc -b and produce a production Vite build.
- npm run typecheck: run TypeScript without emitting files.
- npm test: run the Vitest unit suite once.
- npm run test:watch: run Vitest in watch mode.
- npm run test:coverage: run the suite with a V8 coverage report.
- npm run preview: preview the production build locally.

## Testing & Quality

- **700+ unit tests** (Vitest) cover the pure-function core: color management (sRGB↔linear, HSV), tone/auto-enhance math, the document/layer/selection models, the adjustment-op registry, command-history semantics, project serialization, flood-fill selection, gradient sampling, and command-palette fuzzy matching/ranking/synonyms. Run them with `npm test`.
- **Registry-integrity tests** assert the parallel metadata tables stay in sync — e.g. every operation is reachable from a menu category, and every preset references a real op with valid params — which catches the "silently dropped from the UI / project file" class of bug at build time.
- **History tests** prove undo/redo snapshots are released exactly when a command leaves history permanently (trim, redo-clear, clear) and never during ordinary undo/redo, guarding against both leaks and use-after-free.
- TypeScript runs in `strict` mode with no `any` in committed code; `npm run build` (tsc + Vite) must be clean.
- Image-processing math follows [GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md); behavior changes are verified in-browser against it.

## Important Docs

- [AGENTS.md](./AGENTS.md): binding implementation contract, architecture rules, design tokens, and guardrails.
- [PLAN.md](./PLAN.md): milestone history, current status, acceptance criteria, and known deferred work.
- [GIMP_ALGORITHMS.md](./GIMP_ALGORITHMS.md): authoritative math reference for GIMP/GEGL-compatible operations.
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md): contributor map of the document model, rendering pipeline, state, UI, and file IO.
- [docs/USER_GUIDE.md](./docs/USER_GUIDE.md): practical walkthrough of the editor surface, common workflows, and shortcuts.
- [CLAUDE.md](./CLAUDE.md): local Claude/Codex collaboration notes.

Read AGENTS.md before changing code. If an implementation must deviate from that contract, update the relevant authoritative doc in the same change.

## Repository Map

~~~text
src/
  engine/            WebGL2 resources, compositor, shader programs, filter execution
    gl/              low-level GL helpers
    ops/             adjustment/filter definitions, executors, presets
    shaders/         shared shader strings and blend/filter shader code
  lib/               color, document stats, file IO, image decode/export, project format, keymap
  model/             Document, Layer, Selection, AdjustmentNode, Histogram, shared types
  state/             Zustand editor store and undo/redo command history
  theme/             design tokens
  tools/             brush, gradient, fuzzy selection, and other tool algorithms
  ui/                React app shell, canvas, panels, layout, and primitives
samples/             built-in sample images for smoke testing
docs/                contributor and user documentation
~~~

## Architecture Snapshot

The app keeps document data in TypeScript model objects and GPU-side resources in the canvas/resource layer. Mutations go through the Zustand editor store, which records reversible commands into the history stack. The canvas bridge owns WebGL resources and exposes a narrow set of operations back to state for creating layers, writing pixels, reading histograms, flipping/rotating resources, and invalidating cached filter output.

Rendering is bottom-to-top:

1. Resolve a layer source texture.
2. Apply the layer's non-destructive effect stack with ping-pong framebuffer passes.
3. Modulate with mask and opacity.
4. Apply layer styles where supported.
5. Blend into the accumulator using the selected GIMP-style blend mode family.
6. Convert from linear working color to sRGB for display in the final blit.

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for details.

## Development Rules

- Keep TypeScript strict and avoid any in committed code.
- Keep compositing and filters on WebGL2. Canvas2D is only acceptable for incidental UI or source generation such as text rasterization, not the layer compositor.
- Keep adjustments non-destructive unless the operation is inherently destructive, such as paint strokes, crop, flatten, or committed transforms.
- Match GIMP_ALGORITHMS.md for color, blend, tone, and filter math when it defines the behavior.
- Preserve the dark pro UI tokens in src/theme/tokens.css.
- Verify milestones with npm run build and, when behavior or UI changes, a local browser smoke test through npm run dev.

## Browser Notes

The editor requires WebGL2. It prefers RGBA16F intermediates when EXT_color_buffer_float is available and falls back when needed. Very large images are bounded by the browser and GPU max texture size; opening, new-document, scale, and place flows reject or warn rather than silently failing.

## License

[MIT](./LICENSE).

