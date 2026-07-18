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

### Added
- **Project Hub — PM-first landing** — the app now opens into a full-screen **Project
  Hub**, and the editor is a space you enter by opening a document and leave again with
  your open tabs preserved. A left rail (a segmented row on narrow screens) switches
  three sections: **Projects** (every project and document), **Recents** (thumbnail
  cards with one-click reopen and a folder-import row), and **Start** (New, Open,
  Import, quick canvas, paste, and the guided sample tours). Every boot lands on the
  hub; the landing section adapts — **Projects** when you already have projects, else
  **Start** so the fastest way to begin stays front and centre. A **Continue editing**
  strip shows a card per open tab for jumping straight back into the editor.
- **Return to the Project Hub, tabs preserved** — leave the editor for the hub in four
  ways, none of which closes or changes your open documents: the menu-bar **wordmark
  button** (*Open the Project Hub*), **Window ▸ Project Hub** or **Shift+Cmd+P**, the
  **Home button** on the document tab strip (*Back to the Project Hub*), or by closing
  the last open tab. Inside the hub, **Esc** backs out of a project detail view to the
  grid, or returns to the editor when a document is open.
- **Recents with one-click reopen** — recent cards show a thumbnail, name, kind, and
  relative time, and the recent list grew from 8 to 12 entries. On Chromium browsers
  a captured file handle reopens the exact file in one click (after a first-use
  permission confirm); Safari and Firefox reopen the picker pre-named for that entry
  (Pick again).
- **Multi-file open and folder import** — **Open File** now accepts multiple files at
  once, each opening in its own tab. New **File → Open Folder…**
  (`editor.file.open-folder`) imports every supported image in a folder — the native
  folder picker on Chromium, the multi-file picker as a fallback on Safari/Firefox.
  Drag-and-drop opens every dropped supported file. New **File → Close Document**
  (`editor.file.close-document`) closes the active document.
- **Projects (Pro)** — a dockable **Projects** panel for durable, named collections of
  documents. Add the current document as a durable local snapshot, reopen documents
  into tabs (snapshot- or file-handle-backed), rename/remove/delete, and **Export all
  documents** as one PNG per document. Also available as a **Project documents** batch
  source in the Automation panel and via the `gimpshop.run_project_batch` agent tool.
- **Projects section** — a full-content view of every project and every document,
  **free in both Essentials and Pro**, now the **Projects** section of the Project Hub.
  Reach it from the hub's navigation rail or the **Open in the Projects browser** button
  on a Pro Projects-panel row. Grid of project cards (cover thumbnail, color dot,
  document count, updated time) with a filter and **New Project**; a detail view per
  project with inline rename, an eight-swatch color tag, a **none** option, and delete.
- **Bulk ingest onto projects, no tabs** — drop a folder or files onto a project card, or use the project
  detail **Add files… / Add folder…** buttons and whole-pane drop target, to add every supported image to
  a project as a document **without opening an editor tab or touching the GPU compositor**. Ingest is
  CPU-only and sequential; on Chromium each file stores a cheap re-openable handle plus a small thumbnail
  (so hundreds of files scale), while Safari/Firefox drops and pickers fall back to durable per-layer
  snapshots. One aggregate **Added N · Skipped M** toast reports the batch. Folder picking is Chromium-only.
- **Lightroom-style culling and ratings** — each project document gains a star **rating** (1–5) and a
  **pick / reject** flag, shown as corner badges in the documents grid. A filter row (**All / Picks /
  Rejects / ★1–5**), a sort control (**Added / Rating / Title**), and batch actions (**Export picks**,
  **Remove rejects**) act on the filtered set. A full-viewport **Cull** overlay drives it keyboard-first:
  arrows/**Space** navigate, **1**–**5** rate then auto-advance, **0** clears the rating, **P**/**X** flag
  pick/reject then auto-advance, **U** clears the flag, **Esc** closes. Ratings and flags are editorial
  metadata that sync with Cloud backup.
- **Per-document version history** — **Save version** in the Pro **Projects** panel archives the active
  document's current head as a full on-device copy (up to five per document; the oldest is evicted). The
  documents grid shows **Versions (N)** with **Open a copy** (a non-destructive new tab) and **Restore**
  (the current head becomes a saved version). Version pixels are **stored on this device only** and are
  never uploaded, even for a Cloud-backed project.
- **Hub-wide search** — a search box in the Project Hub header searches every project name, note, and
  document title across your whole library, with grouped, highlighted results ranked name → document
  title → notes. Enter or click jumps to the project; a document hit briefly highlights its tile.
- **Portable single-file projects** — **Export project…** writes a portable **`.gimpshoproj`** archive
  containing the project's metadata (including ratings and flags), a full-fidelity `.gimpshop` archive per
  snapshot document, and the original bytes of file-backed documents. Opening or dropping a `.gimpshoproj`
  file imports it as a fresh **Local** project (names de-collided) and jumps the hub to it — never opening
  a tab. Placeholder ("on another device") documents and version history are excluded by design.
- **Hub organization** — the Projects grid gains a sort control (**Updated / Name / Created / Size**),
  color-tag filter chips (ANDed with the name filter), and a **Duplicate project** action on each card's
  menu that ref-shares documents (no pixel copy) and produces a Local-only copy.

### Changed
- **The Project Hub replaces the old Home dashboard and Projects overlay.** The former
  Home start choices moved into the hub's **Start** section, recents into **Recents**,
  and the standalone Projects overlay into the **Projects** section. The **Window ▸
  Projects…** command (`editor.window.projects-browser`) is renamed to **Window ▸
  Project Hub** (`editor.window.project-hub`) and gains the **Shift+Cmd+P** shortcut;
  the **Browse your projects** Home tile is retired.
- **Project notes & honest local analytics** — each project gains autosaved notes (capped
  at 10,000 characters) and an analytics strip: documents, total size on this device,
  total megapixels, layers, and a device-storage meter. Every figure is computed and
  stored locally from data the app already holds, and the analytics counters are never
  uploaded.
- **Cloud backup (hosted builds only)** — a signed-in hosted user can opt an individual
  project into **Cloud backup** and restore it on another device. It uploads the project's
  metadata (name, notes, color, per-document metadata + thumbnails) and one lossless
  `.gimpshop` archive per snapshot document (≤50 MiB each) to a private, owner-scoped
  Supabase Storage bucket; reconciliation is last-write-wins ("backup", not sync). States
  surface as **Local only**, **Backing up…**, **Backed up**, **Backup error — Retry**, and
  **Cloud copy replaced**. Deleting a backup is real deletion, deleting a hosted account
  removes all backed-up projects and files, and standalone builds render no Cloud backup UI
  at all. Documents backed by an on-disk file are never uploaded (they appear "on another
  device" remotely).
- Home & Library data — recents thumbnails, captured file handles, project metadata, and
  document snapshots — is stored in IndexedDB on your device. Nothing is uploaded except a
  project you personally opt into **Cloud backup** (hosted builds only), and even then only
  that project's metadata and snapshot documents are uploaded — never your recents,
  analytics counters, undo history, recovery data, or file handles.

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
