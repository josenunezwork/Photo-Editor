# Overview and first run

This chapter covers what GIMPshop Web is, where your files and pixels actually go, the two
workspaces and how to move between them, the parts of the application window, and what to do in
your first five minutes.

For an outcome-first route, start with [Common workflows](common-workflows.md).

## What GIMPshop Web is

GIMPshop Web is a layered photo editor that runs in a browser tab. It has raster, group,
adjustment, text, and vector layers; masks; selections; a non-destructive per-layer effect stack;
and a native project format (`.gimpshop`). Compositing happens on your GPU through WebGL2 in
linear-light space, not through canvas 2D filters.

The image-processing core deliberately ports GIMP / GEGL algorithms — blend modes, tone and color
operations, spatial filters, selections, and color management follow the documented formulas in
`GIMP_ALGORITHMS.md` rather than approximations.

Two things it is not:

- It is not a Photoshop-compatible application. PSD and OpenRaster are **interchange** paths with
  documented compatibility warnings, not a promise that every native feature or plug-in round-trips
  (`docs/CAPABILITY_MATRIX.md`, "Unsupported Or Not Promised").
- It is not a default cloud editor. Hosted builds have a narrow, explicit per-project Cloud backup
  exception; see the next section.

The **Help ▸ About GIMPshop Web** dialog shows the running version and build SHA, and describes the
app as a "Client-side, WebGL2 photo editor".

## Everything happens on your device

The default standalone build has no document-content upload path and no account or sign-in. Files
you open are read by the browser; pixels are processed on your GPU; projects you save are written
back to disk by a normal browser download or file picker. Your project library, recent files,
recovery checkpoints, undo history, on-device analytics, and file handles all live in browser
storage on this device and are never uploaded. The build blocks third-party connections, but it may
make same-origin requests for the app, assets, and updates; it is not accurate to describe it as
having no network activity at all.

**Offline and installable.** The default build ships a web manifest and a service worker, so a
supporting browser offers an **Install** action; installed, it launches in its own window and works
with no network connection. The app shell and nearly every code and asset chunk are cached on first
visit. Three on-demand payloads are deliberately fetched on first use rather than at install — the
local segmentation model and its LiteRT runtime (~54 MB, behind Local Region Treatment), the Agent Run
workspace's own `agent-lazy/` chunks ([ADR 0024](../adr/0024-keyless-agent-run-ships.md)), and any
future RAW decoder. The worker caches each on that first load, so they keep working offline
afterwards.

**The two exceptions, both explicit:**

- **Hosted builds only.** An optional commercial hosted build adds sign-in, an admission lease, and
  billing. That build deliberately removes the manifest and replaces the offline worker with a
  cache-clearing, self-unregistering kill switch, because it must maintain a current admission
  lease. A signed-in hosted user may opt an *individual* project into **Cloud backup**; it is off by
  default and absent from standalone builds. Analytics, recents, undo, recovery, and on-disk file
  handles are never uploaded in any build.
- **Local development only.** Connecting a remote model provider (Google Gemini) to Agent Run is a
  developer-only path that requires a local Vite `serve` companion; it is absent from the shipped
  build entirely. Agent Run itself ships in the built app and runs an on-device planner with no API
  key, no companion process, no account, and no network request.

## Your first five minutes

1. **Open the app.** You land on the **Project Hub**, a full-screen home rather than an empty
   canvas. A profile with no projects yet opens on **Start**; a profile that already has projects
   opens on **Projects**.
2. **Get an image on screen.** On **Start**, the three primary tiles are **New Canvas** (choose
   size, DPI, and fill), **Open File** (an image or `.gimpshop` project from disk), and the folder
   import tile. Below them sit compact actions including **Paste from clipboard**, **Open the
   sample document**, and **Quick canvas** (a ready-to-edit 1600 × 1000 transparent document).
   If you want to look around before committing your own photo, **Open the sample document** loads a
   layered demo with groups, a mask, live effects, layer styles, and editable text.
3. **Notice which workspace you are in.** Look at the top-right of the menu bar: a control reads
   **Essentials** or **Pro** (it compacts to a sparkle or sliders icon on narrower windows). A fresh
   browser profile starts in **Essentials**. Click it to switch; nothing about your document
   changes.
4. **Try the command center.** Press **Cmd+K** (**Ctrl+K** on Windows/Linux). In Essentials the
   launcher is labeled **What do you want to do?** and accepts outcome phrasing — `brighten photo`,
   `remove selected object`, `add headline`, `export for web`. In Pro it is labeled **Search
   commands**. Either way it searches the same complete catalog of menu commands, adjustments,
   filters, presets, and tools; the launcher's tooltip states the live command count.
5. **Make one edit and undo it.** Any edit you make is one entry in **History** (**Cmd+Z** undoes,
   **Shift+Cmd+Z** redoes). Open the History panel and hover a row: the canvas shows that past state
   without committing anything. Move the pointer away and the live canvas returns.
6. **Save or export.** **File ▸ Save Project** (**Cmd+S**) writes the native `.gimpshop` archive
   with layers, masks, effects, styles, text, guides, and annotations intact. **File ▸ Export for
   Web…** opens the **Export for Web** workspace dialog, which encodes PNG, JPEG, WebP, TIFF, BMP,
   and PDF — plus AVIF where the browser can encode it. **File ▸ Quick Export PNG** is the one-step
   version.
7. **Get back to the hub.** Click the **GIMPshop Web** wordmark button at the far left of the menu
   bar (its accessible name is **Open the Project Hub**), or press **Cmd+Shift+P**. Your open tabs,
   pixels, layers, history, and view are all preserved.

## The Project Hub is the front door

The editor is a space you *enter* by opening a document and *leave* again. Every boot lands on the
hub — fresh profile, recovered session, or signed-in hosted build alike.

A left navigation rail (a segmented row on narrow screens) switches three sections:

- **Projects** — every project and every document in it, with inline rename, color tags, notes,
  device-local analytics, and per-document Open / Remove / Export.
- **Recents** — recent files as thumbnail cards with one-click reopen. The list keeps your twelve
  most-recent files.
- **Start** — the New / Open / Import tiles, guided sample tours, quick canvas, paste, and canvas
  presets described above.

A **Continue editing** strip appears above the active section whenever at least one document is
open, with one card per tab.

Four ways back to the hub. The first three preserve every open tab; the fourth is simply what
closing your last document does:

- the wordmark button at the far left of the menu bar (**Open the Project Hub**);
- **Window ▸ Project Hub**, or **Cmd+Shift+P**;
- the Home button at the left of the document tab strip (**Back to the Project Hub**);
- closing the last open tab.

While the hub is open, the editor chrome steps aside and the menu bar shows only **File** and
**Help**; **File** is trimmed to **New…**, **Open…**, **Open Recent…**, and **Open Folder…**. Every
other command stays registered — the command palette still finds and describes them — but it holds
them disabled with the reason "Continue editing before using this command", and the global keymap
yields too: only **Cmd+K**, **Cmd+N**, **Cmd+Shift+P**, and **?** / **F1** still fire from the hub.

## Essentials and Pro workspaces

There are two presentations of the same editor.

**Essentials** keeps Move, Transform, Marquee, Crop, Brush, Eraser, Bucket, Gradient, Text, Color
Picker, Zoom, and Hand directly on the toolbar; the rest stay in **More tools** with their normal
shortcuts. Its right dock is a compact **Focus Dock** with four tabs — Layers, Inspector, History,
Color — where only the selected panel is shown and it gets the full dock height. The status bar
carries a short **Hint** line, and a contextual action bar over the canvas offers the best live next
steps with a **More actions** button into the command center.

[![Essentials workspace with the Focus Dock and contextual next-action strip](../screenshots/essentials-workspace.jpg)](../screenshots/essentials-workspace.jpg)

<sub>Layered sample at 47% · editable text selected · Focus Dock and contextual actions stay beside the canvas · click for full resolution</sub>

**Pro** puts every tool on the toolbar and adds the Automation, Scopes, Navigator, and Project dock
panels, the full diagnostic status bar, and the top-bar editor-handoff control.

[![Pro workspace with the layer stack and selected-layer Inspector](../screenshots/pro-workspace.jpg)](../screenshots/pro-workspace.jpg)

<sub>The same document and active text layer in Pro · widened Stack & history group and selected-layer Inspector · click for full resolution</sub>

This is a disclosure choice, not a capability level. Both workspaces use the same document, layers,
history, renderer, `.gimpshop` format, exports, shortcuts, menus, command palette, command ids, and
automation bridge. Switching never changes pixels, clears history, marks the document dirty, or
converts a file.

**How to switch** — any of these:

- the **Essentials** / **Pro** control in the top bar (its accessible name reads
  "Switch to *X* workspace. Current workspace: *Y*.");
- **View ▸ Use Essentials Workspace** or **View ▸ Use Pro Workspace**;
- **Edit ▸ Preferences… ▸ Workspace experience**, which shows both cards with their descriptions —
  Essentials: "Focused tools, core panels, and guided workflows."; Pro: "Full tools, precision
  panels, and automation."

The choice is saved locally on this device and is not embedded in project files. A browser profile
with confidently empty GIMPshop storage starts in Essentials; an existing profile with no saved
choice starts in Pro so its previously visible surface is preserved. Invalid or unreadable browser
storage also falls back to Pro.

Asking Essentials to show or focus **Scopes** or **Navigator** switches to Pro first, then opens the
requested panel — those menu entries say so, for example **Open Scopes Panel in Pro Workspace**.

## The app shell, region by region

With the hub closed and a document open, the window is laid out top to bottom:

- **Menu bar** (top row; hidden only in Zen mode). From the left: the **GIMPshop Web** wordmark button,
  then File, Edit, Image, Layer, Select, Filter, View, Window, Help. At very narrow widths this
  strip scrolls horizontally. On the right: the **Agent Run** button, the hosted account button
  (hosted builds), the Essentials/Pro control, the editor-handoff button (Pro only), the command
  center launcher, and a document status chip reading the active document title and zoom.
- **Tool options bar** — the options for the current tool.
- **Toolbar** (left column) — the tools. In Essentials it ends with **More tools**.
- **Document tab strip** — the Home button (**Back to the Project Hub**), one tab per open
  document, and a new-tab button. Up to **8** documents stay open at once, each with its own GPU
  resources, history, viewport, active layer, and dirty state.
- **Canvas** — the document. Rulers, guides, the pixel grid, annotations, and the contextual action
  bar draw over it.
- **Right dock** — the Focus Dock (Essentials) or the panel accordion (Pro). Drag the divider to
  resize (240–420 px, default 288 px), double-click it to reset, or use arrow keys on the divider
  (Home and End jump to the minimum and maximum). Hiding the dock leaves a **Show panels** button in
  the top-right corner of the canvas area.
- **Status bar** — zoom, document name and dirty marker, save state, active tool, and the Hint line
  in Essentials; Pro adds the color pipeline, document size and DPI, stack composition, retained
  memory, layer and target readouts, cursor coordinates, and selection stats.

Two accessibility affordances worth knowing: a **Skip to canvas** link is the first focus stop on
the page, and the panel-dock and Agent-workspace resize handles are real keyboard controls.

**Narrow windows.** At or below 699 px the right dock becomes a temporary drawer opened by an
**Inspector** button on the canvas, closed with Escape or its close button.

**Zen mode.** Press **F** (or **View ▸ Zen Mode**) to hide the menu bar, tool options, toolbar,
panels, and status bar for a full-bleed canvas. A brief hint shows the way out; press **F** again,
press **Esc**, or click the exit button in the top-right corner.

**Theme.** **View ▸ Switch to Light Theme** / **Switch to Dark Theme** toggles directly.
**Edit ▸ Preferences… ▸ Appearance** offers **dark**, **light**, and **system**, plus an accent
color. The choice is saved locally and applied before the app paints, and the WebGL canvas backdrop
follows it.

## The Agent workspace

**Agent Run** is a bounded local automation surface: you state a goal, it proposes one validated
operation at a time, and you review each result. It is no longer a panel inside the Pro dock's
Automation accordion — it has its own full-height workspace.

Open it from the **Agent Run** button in the top bar (accessible name **Open Agent Run**), from
**Window ▸ Panels ▸ Agent Run…**, or from the command palette. Opening it **does not switch you to
the Pro workspace** and does not touch your panel visibility or dock layout; closing it hands the
right column straight back to whatever dock was there.

The workspace has three stacked regions and a drawer:

- **Ask** — what you are asking for, and how it will be reviewed.
- **Watch** — what the agent is doing right now.
- **Decide** — what it produced, and what you do about it.
- **Ledger** — a collapsible full-width drawer for past runs and receipts, toggled by the **Ledger**
  button in the workspace header ("Show past runs and receipts" / "Hide the run ledger"). It stays
  closed until you ask for it and remembers that choice.

The canvas stays visible beside it on purpose: the agent's work is on the image. On windows wider
than about 900 px the workspace is a resizable column (380–640 px, default 460 px, with its own
drag/double-click/arrow-key handle). At or below 899 px it presents as a full-height sheet over the
canvas, which closes on Escape from its own chrome. Close it with the **Close the Agent workspace**
button.

**Agent repair.** An agent edit that states an expected measurement and misses it can be undone and
attempted again: the result card offers **Undo & Try Again** beside **Keep Reviewing** and shows how
far short the measurement fell. Undoing an attempt returns the edit allowance it used, so a
re-attempt costs a turn rather than one of the run's four edits, and it still prepares a fresh
preview for your consent. Nothing is undone without your click unless you had already deferred
review to a milestone. Every attempt, including the undone ones, stays in the receipt and journal.
See [ADR 0026](../adr/0026-repair-attempts-refund-on-proven-revert.md).

## Three ways to inspect without changing pixels

None of these three surfaces changes exported pixels. Two of them — the history scrubber and the
provenance inspector — are strictly read-only: they create no history entry and never mark the
document dirty. Annotations are the exception: they leave pixels alone but they *are* document
content, so placing, moving, editing, or deleting one is an ordinary undoable edit.

- **Visual history scrubber.** History rows carry a small composite thumbnail of that state. Hover a
  row — or Tab to it for the same result from the keyboard — to show that past composite over the
  canvas; leaving the row or moving focus restores the live canvas. Scrubbing does not change the
  document revision, save state, undo/redo stacks, recovery data, or project content. A renderer
  that cannot produce a thumbnail shows a quiet placeholder rather than blocking the panel;
  thumbnail bytes count toward the History **Memory** stat.
- **Canvas annotations.** **View ▸ Add Annotation** (or search `add annotation` in the command
  palette), then click a point on the image and type the note. The app prompts with "Click the image
  to place an annotation." The pin is anchored to a *document* coordinate, so it holds position
  through pan, zoom, and window resize while staying a constant screen size. Click a pin — or focus
  it and press Enter or Space — to edit it, drag to move it, arrow-key to nudge (Shift+arrow moves
  10 px), Delete or Backspace to remove it. Each of those is a document change with its own history
  entry (**Add annotation**, **Move annotation**, **Edit annotation**, **Delete annotation**) and it
  marks the document dirty; **Cmd+Z** takes it back. **View ▸ Show/Hide Annotations** hides every
  pin, and that toggle is a pure view preference. Annotations save inside `.gimpshop` projects, but
  they are never image content: they do not appear in exports, copied composites, flattened images,
  snapshots, history thumbnails, or Agent Run previews.
- **Pixel provenance.** **View ▸ Inspect Pixel Provenance…**, then click one pixel. The read-only
  **Pixel Provenance Inspector** lists the actual GPU-rendered source, adjustment, layer-style,
  mask, opacity, and blend checkpoints that produced that final color, in pipeline order. A ΔE
  contribution bar ranks them and names the largest evaluated change; consecutive changes below
  ΔE 1.00 collapse into a "no visible change" row you can expand with Enter or Space. Each swatch
  carries HEX, RGBA8, and — where the browser supports float readback — RGBA16 values. Rows marked
  **Full-resolution value** were sampled from the full-size render because a spatial or structural
  operation cannot be honestly isolated to one texel. Very long stacks stop at a displayed stage cap
  (64 checkpoints), and the omitted rows are not ranked.

## Shortcuts worth knowing on day one

`Cmd` is `Ctrl` on Windows and Linux; the app relabels these automatically.

| Action | Shortcut |
| --- | --- |
| Command center / palette | `Cmd+K` |
| Keyboard shortcuts help | `?` |
| Project Hub | `Cmd+Shift+P` |
| New document | `Cmd+N` |
| Open | `Cmd+O` |
| Save project | `Cmd+S` |
| Export for Web | `Shift+Cmd+E` |
| Undo / Redo | `Cmd+Z` / `Shift+Cmd+Z` |
| Fit on screen / Actual size | `Cmd+0` / `Cmd+1` |
| Zoom in / out | `Cmd++` / `Cmd+-` |
| Show/hide rulers | `Cmd+R` |
| Show/hide guides | `Cmd+;` |
| Zen mode | `F` |

**Help ▸ Keyboard Shortcuts** (`?`) lists the full set, including the single-letter tool keys
(`V` Move, `B` Brush, `M` Marquee, `T` Text, `Z` Zoom, `H` Hand, and so on).

## What can go wrong

**Your browser has no WebGL2.** The engine requires it and reports `WebGL2 is required for GIMPshop
Web.` There is no software fallback. Where WebGL2 exists but `EXT_color_buffer_float` does not, the
engine detects that and falls back from RGBA16F to RGBA8 intermediates automatically — you keep
editing, with less headroom against banding.

**The editor stops rendering.** A render error is caught by a top-level boundary that shows
**Something went wrong**: "The editor hit an unexpected error and stopped rendering. Your work in
the current tab may be unsaved. You can copy the diagnostic details for a bug report, then reload."
It offers **Copy diagnostic details** and **Reload**. The diagnostics are local; nothing is sent.

**The previous session ended with unsaved tabs.** On the next boot a **Restore previous tabs?**
prompt appears over the hub. It states plainly that "Recovery checkpoints preserve visible 8-bit
pixels, masks, and selection, but not undo history or full float precision," and offers **Discard**
or **Restore All Tabs**. Choose Restore first if the work might matter: in the current build,
**Discard**, Escape, the close button, and clicking outside the dialog all delete the listed
checkpoints. Restoring takes you into the editor.

**A new version is available.** In the offline build, a banner reads "A new version of GIMPshop Web
is available." with a **Reload** button. Nothing is applied until you click it.

**Automation is holding the editor.** While an isolated automation variant runs, a status strip
reads "Automation is running an isolated variant. Editing is temporarily unavailable." and editing
shortcuts are blocked until it finishes.

**Automation could not prove it restored the session.** If safe restoration cannot be verified, a
non-dismissible **Automation Recovery Required** dialog appears: "GIMPshop Web could not verify that
the automation restored safely. Editing remains blocked to protect this session." The only action is
**Reload GIMPshop Web…**, which opens a second confirmation offering **Stay Blocked** or **Reload
GIMPshop Web**. There is no automatic recovery or retry, and reloading may discard unsaved
browser-session work without recovering the automation.

**You try to open a ninth document.** Opening is refused with "Up to 8 documents can stay open at
once. Save and close a tab before opening another." Separate per-tab and whole-session retained-byte
limits produce their own explanations naming the measured size and the limit.

**Nothing is open yet.** The status bar reads **No document** — "Open, paste, or create a document
to start editing." Menu commands that need a document, a layer, or a selection are disabled with a
stated reason ("Open or create a document first", "Select a layer first", "Make a selection first")
rather than silently doing nothing.

**Very large images.** Documents are bounded by the GPU's maximum texture size. Open, new-document,
scale, and place flows reject or warn rather than fail silently.

**Browser storage is cleared.** The project library, recents, recovery checkpoints, and version
history live in browser storage on this device. If the browser clears site data or storage is
disabled, that content is gone; survival is explicitly not promised. Use **Save Project**,
**Export project…**, or a `.gimpshoproj` archive for anything you need to keep.

## Where to go next

- `docs/USER_GUIDE.md` — the full editor walkthrough this manual is being split out of.
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary of what is shipped, what is gated, and
  what is not promised. Read this before relying on any automation or agent workflow.
- `README.md` — repository map, run commands, and the hosted-build description.
- `docs/ARCHITECTURE.md` — contributor map of the model, state, rendering, UI, and file IO.
