# Changelog

All notable, user-visible changes to GIMPshop Web are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project is pre-1.0 and does **not** yet follow Semantic Versioning; the
`version` field in `package.json` stays `0.0.0` until a first tagged release.
Production releases are cut by `.github/workflows/deploy.yml`, which stamps a
`release-YYYYMMDD-<sha>` git tag on each verified deploy (see `AGENTS.md`).

Add an entry under `[Unreleased]` for any change a user would notice — a new op
or tool, a workflow or shortcut change, a file-format change, or a fixed bug that
altered behavior. Internal refactors, tests, and docs-only changes don't need one.

## [Unreleased]

_Nothing yet._

## [0.0.0] — Initial shipped state

The first fully assembled build of the editor. Summarized from the milestone
history in `PLAN.md`; see that file for per-milestone acceptance detail.

### Added
- **WebGL2 engine & document model** — linear-light RGBA16F compositor (with an
  RGBA8 fallback), sRGB↔linear color management, GEGL-style non-destructive layer
  model (layers, groups, masks, per-layer effect stack), and a viewport with
  smooth pan/zoom.
- **Layers, masks & blend modes** — full Layers panel (add/delete/duplicate/reorder,
  opacity, visibility, lock, rename, groups, live thumbnails), layer masks, and the
  complete GIMP blend-mode set (54 modes across default-linear and legacy/perceptual
  families, including LCh), selectable per layer.
- **Adjustments & filters** — non-destructive GEGL-style node graph and adjustment
  layers covering the tone/color and spatial-filter op set (Brightness-Contrast,
  Levels, Curves, Exposure, Threshold, Invert, Desaturate, Posterize, Hue-Saturation,
  Color Balance, Gaussian Blur, Unsharp, Sharpen, Noise, Pixelize, and more —
  54 operations across 8 categories), with live-preview Properties panel widgets
  (interactive curves, level sliders over a histogram).
- **Paint & selection tools** — selection-mask model with replace/add/subtract/intersect;
  rectangle/ellipse marquee, freehand lasso, fuzzy-select/select-by-color; all/none/invert/
  feather/grow/shrink/border and marching-ants; brush/pencil/eraser (GIMP dab engine),
  bucket, gradient, color picker; move/nudge, crop, and transform, all undoable via the
  history stack.
- **File I/O** — open and export common raster formats plus the native `.gimpshop`
  project format (layers, masks, effect stacks, layer styles).
- **Optional hosted control plane** — build-time opt-in Supabase identity, ten-seat
  atomic admission, Stripe billing, and a fail-closed Cloudflare Pages release
  pipeline. The editor stays 100% client-side and offline by default; the control
  plane never receives editor pixels or project files.

### Notes
- Ships as an installable offline PWA. Deploys to Cloudflare Pages (see
  `docs/DEPLOYMENT.md`). The legacy GitHub Pages publisher is retired.

[Unreleased]: https://keepachangelog.com/en/1.1.0/
