# Overview and first run

**Quick start:** choose **New Canvas** or **Open File** in the Project Hub, make a small reversible edit, save a `.gimpshop` project, and export only when you need a delivery copy.

This chapter covers what GIMPshop Web is, where your files and pixels actually go, the two
workspaces and how to move between them, the parts of the application window, and what to do in
your first five minutes.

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
- It is not a cloud service. See the next section.

The **Help ▸ About GIMPshop Web** dialog shows the running version and build SHA, and describes the
app as a "Client-side, WebGL2 photo editor".

## Everything happens on your device

The default build has no server and no upload path. There is no account, no sign-in, and no
network request needed to edit an image. Files you open are read by the browser; pixels are
processed on your GPU; projects you save are written back to disk by a normal browser download or
file picker. Your project library, recent files, recovery checkpoints, undo history, on-device
analytics, and file handles all live in browser storage on this device and are never uploaded.

**Offline and installable.** The default build ships a web manifest and a service worker, so a
supporting browser offers an **Install** action; installed, it launches in its own window and works
with no network connection. The app shell and nearly every code and asset chunk are cached on first
visit. Three on-demand payloads are deliberately fetched on first use rather than at install — the
local segmentation model and its device-selected LiteRT runtime (~26 MB raw on first use, behind Local Region Treatment), the Agent Run
workspace's own `agent-lazy/` chunks ([ADR 0024](../adr/0024-keyless-agent-run-ships.md)), and any
future RAW decoder. The worker caches each on that first load, so they keep working offline
afterwards.

**The network exceptions are explicit:**

- **Hosted builds only.** An optional commercial hosted build adds sign-in, an admission lease, and
  billing. That build deliberately removes the manifest and replaces the offline worker with a
  cache-clearing, self-unregistering kill switch, because it must maintain a current admission
  lease. A signed-in hosted user may opt an *individual* project into **Cloud backup**; it is off by
  default and absent from standalone builds. Analytics, recents, undo, recovery, and on-disk file
  handles are never uploaded in any build.
- **Local development companion.** A local Vite `serve` session can connect Agent Run to Google
  Gemini through the Keychain-backed same-device companion. The companion path is absent from built
  artifacts. Agent Run itself still ships in built apps with an on-device planner that needs no API
  key, companion process, account, or network request.
- **Separate `agentic` artifact.** ADR 0046's opt-in build can offer direct OpenAI or Gemini browser
  sources after the operator stores their own key, selects that source, and arms the run. Storing a
  key alone authorizes nothing; exact-preview consent and per-edit review still apply. Standalone
  and hosted artifacts compile these browser transports out.

## Your first five minutes

1. **Open the app.** You land on the **Project Hub**, a full-screen home rather than an empty
   canvas. A profile with no projects yet opens on **Start**; a profile that already has projects
   opens on **Projects**.
2. **Get an image on screen.** On **Start**, drop a photo on the drop area or press its **Open
   File** button. Below it sit **New Canvas** (choose size, DPI, and fill), **Paste Image**, and
   **Open Sample Document**; folder import, **Quick Canvas** (a ready-to-edit 1600 × 1000
   transparent document) and the rest are under **More starting options**. If you want to look around before committing your own photo, **Open Sample Document**
   loads a layered demo with groups, a mask, live effects, layer styles, and editable text.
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
   bar (its accessible name is **GIMPshop Web, open the Project Hub** — it opens with the words
   printed on the button, so you can say them aloud to Voice Control; on the hub itself it names
   the page you are on, **GIMPshop Web, Project Hub**), or press **Cmd+Shift+P**.
   Your open tabs, pixels, layers, history, and view are all preserved.

[![Essentials workspace with the Focus Dock and contextual next-action strip](../screenshots/essentials-workspace.jpg)](../screenshots/essentials-workspace.jpg)

<sub>Layered sample at 47% · editable text selected · Focus Dock and contextual actions stay beside the canvas · click for full resolution</sub>

## The Project Hub is the front door

The editor is a space you *enter* by opening a document and *leave* again. Every boot lands on the
hub — fresh profile, recovered session, or signed-in hosted build alike.

A left navigation rail (a segmented row on narrow screens) switches four sections:

- **Projects** — every project and every document in it, with inline rename, color tags, notes,
  device-local analytics, and per-document Open / Remove / Export.
- **Recents** — recent files as thumbnail cards with one-click reopen. The list keeps your twelve
  most-recent files.
- **Start** — the drop area with **Open File**, then New Canvas, Paste Image and Open Sample
  Document; folder import, quick canvas, sample tours and canvas presets under **More starting
  options**.
- **Review** — a read-only **Waiting on You** projection that routes parked assignments and Jobs
  needing attention back to their existing decision surfaces. With nothing waiting it says
  **Nothing is waiting on you** and names what will appear there; deferred decisions and repair
  offers are not included yet.

A **Continue editing** strip appears above the active section whenever at least one document is
open, with one card per tab in a single horizontally scrollable row. Scroll or use Tab to reach
the remaining documents without pushing the active Home section down the page.

Four ways back to the hub. The first three preserve every open tab; the fourth is simply what
closing your last document does:

- the wordmark button at the far left of the menu bar (**GIMPshop Web, open the Project Hub**,
  which reads **GIMPshop Web, Project Hub** once you are there);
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

The empty canvas in Essentials initially favours **New Canvas** and **Open File**.

**Pro** puts every tool on the toolbar and adds the Automation, Scopes, Navigator, and Project dock
panels, the full diagnostic status bar, and the top-bar editor-handoff control. Use it when you want
Layers and History visible beside the full Inspector — typography, live effects, automation,
scopes, and navigator controls all in view at once.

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
  strip scrolls horizontally while the workspace and command-center controls stay fixed and
  reachable, and the canvas/panel grid itself stays contained to the viewport. When the row is too
  narrow to show every menu name, arrows appear on either side of it — **Show earlier menus** and
  **Show later menus** page the row, and each greys out when there is nothing further that way. A
  long menu is bounded by the space below its trigger and scrolls, rather than running past the
  bottom of the window. On the right: the **Ask** button (accessible name **Open Ask**), the hosted
  account button
  (hosted builds), the Essentials/Pro control, the editor-handoff button (Pro only), the command
  center launcher. The document's name is on its tab and its zoom in the view bar, so the top bar
  does not repeat them.
- **Tool options bar** — the options for the current tool. When the row does not fit, previous
  and next controls scroll through the available options. Switching tools returns the row to its
  beginning; keyboard focus can also reach every option.
- **Toolbar** (left column) — the tools. In Essentials it ends with **More tools**; in Pro, when one
  column is too tall for the window, the rail becomes two columns, and only if those still do not
  fit do scroll controls appear above and below it.
- **Document tab strip** — the Home button (**Back to the Project Hub**), one tab per open
  document, and a new-tab button. Up to **24** documents stay open at once, each with its own GPU
  resources, history, viewport, active layer, and dirty state.
- **Canvas** — the document. Rulers, guides, the pixel grid, annotations, and the contextual action
  bar draw over it.
- **Right dock** — the Focus Dock (Essentials) or the panel accordion (Pro). Drag the divider to
  resize (240–420 px, default 288 px), double-click it to reset, or use arrow keys on the divider
  (Home and End jump to the minimum and maximum). Hiding the dock leaves a **Show panels** button in
  the top-right corner of the canvas area, clear of the document tab strip. Dock visibility and
  width are shared between the two workspaces; the selected Essentials tab and Pro's
  collapsed/expanded accordion state persist independently, so switching workspaces restores the
  exact panel context each one had. In Essentials the selected panel gets its own scroll area for
  the full dock height, and panel
  searches and drafts stay mounted while you switch tabs; **Window ▸ Open/Focus Layers, Inspector,
  History, or Color** selects that tab and restores the dock if it was hidden. In Pro the accordion
  lists Automation (collapsed by default), Scopes, and Navigator after the four core panels;
  **Window ▸ Focus** commands expand one panel while collapsing the other visible ones, and
  Option-clicking a panel header does the same — including the **Automation** header, which
  previously ignored the gesture. Panel headers stay pinned while you scroll their body. Focus
  commands also move keyboard focus to the editor panel header (or selected Essentials tab), and
  open a closed drawer on narrow screens.
  **Focus Automation Panel** retains its separate Agent workspace route.
  **Collapse All Panels** and **Expand All Panels**
  fold or open the whole Pro accordion; in Essentials they stay registered for command
  compatibility but explain that one focused panel always stays open.
- **Status bar** — the save state (with the unsaved marker) and the Hint line in Essentials. It
  does not repeat the zoom, the document name or the active tool: the view bar, the document tab
  and the toolbar hold those. Pro adds the color pipeline, document size and DPI, stack composition,
  retained memory, layer and target readouts, cursor coordinates, and selection stats. It is a single
  row, so the Pro fields arrive in priority order as the window widens rather than competing for the
  same strip: the save state always; the layer readout at 768 px;
  the **Hint** at 1024 px, where it holds a 380 px slot of its own so a whole sentence fits; target
  and color pipeline at 1440 px, so neither crowds the Hint at 1280 px — the paint target is still
  stated in the Layers panel and inside the tool hint at narrower windows; selection, document size
  and DPI at 1536 px; stack composition and `Mem` at 1760 px; and the geometry and cursor readouts —
  the two the canvas, rulers, and Inspector already answer — at 1920 px. Nothing is dropped for good, and any readout the bar has to shorten
  still carries its full text in its tooltip and its accessible name.

The **Next** strip responds to the newest edit and avoids suggesting that same edit again.
Hover or keyboard-focus a previewable suggestion to see it on the photo without writing History;
leave it to restore the photo, or choose the suggestion to apply it. Its **Ask** slot opens Ask
and disappears while Ask is already open. The strip steps aside for a draft or reply over the
photo. When space is tight it drops whole suggestions instead of cutting their labels.

After a command adds an effect or a multi-effect look to one layer, a small on-photo pill offers
**Less**, **More** and **Undo**. Less and More adjust the added effects together in 20% steps,
from 20% to their original strength. Clicking the effect name opens it in the Inspector. Undo
removes that addition and its pill adjustments while they remain the newest edits. Navigation
keeps the pill available; another edit, a draft, Escape or an editing gesture retires it.

At 1440 px and wider, Ask can sit between the canvas and panel dock when the canvas can keep
at least 640 px of width. Its shared-row width starts at 360 px and is separately resizable.
At smaller widths or after widening a column too far, Ask uses its existing replacement layout.

Two accessibility affordances worth knowing: a **Skip to canvas** link is the first focus stop on
the page, and the panel-dock and Agent-workspace resize handles are real keyboard controls.

**Narrow windows.** At or below 699 px the right dock becomes a temporary drawer opened by an
**Inspector** button on the canvas, closed with Escape or its close button.

**Zen mode.** Press **F** (or **View ▸ Zen Mode**) to hide the menu bar, tool options, toolbar,
panels, and status bar for a full-bleed canvas. A brief hint shows the way out; press **F** again,
press **Esc**, or click the exit button in the top-right corner.

**Theme.** **View ▸ Switch to Light Theme** / **Switch to Dark Theme** toggles directly.
**Edit ▸ Preferences… ▸ Appearance** offers **dark**, **light**, and **system**, plus an accent
color. The choice is saved locally and applied before the app paints, and the solid WebGL canvas
surround follows it. The accent is for selection, focus, and state; stable blue and red action
fills keep primary and destructive button labels readable in every accent choice. Transparency is
shown by a checkerboard only inside the document, not across the surrounding workspace.

## The Agent workspace

**Agent Run** is a bounded local automation surface: you state a goal, it proposes one validated
operation at a time, and you review each result. It is no longer a panel inside the Pro dock's
Automation accordion — it has its own full-height workspace.

Open **Ask** from the **Ask** button in the top bar (accessible name **Open Ask**), from
**Window ▸ Panels ▸ Ask…**, or from the command palette — Ask itself has its own chapter,
[Ask](ask.md); this specialized workspace is reached from
Ask through **More Options ▸ End Ask & Open Agent Run**. Opening it **does not switch you to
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
Web.` There is no software fallback. The panel names the two things that can help — turning on
hardware acceleration in your browser settings, or opening GIMPshop Web in a browser that supports
WebGL2 — and offers **Reload** as a secondary action for the case where you have just changed one of
them. Where WebGL2 exists but `EXT_color_buffer_float` does not, the
engine detects that and falls back from RGBA16F to RGBA8 intermediates automatically — you keep
editing, with less headroom against banding.

**The editor stops rendering.** A render error is caught by a top-level boundary that shows
**Something went wrong**: "The editor hit an unexpected error and stopped rendering. GIMPshop Web
keeps a crash-recovery checkpoint for each edited tab, and reloading offers to restore it — a tab
whose status bar read Not protected has none. A restored tab uses 8-bit pixels and starts with empty
undo history. Copy the diagnostic details for a bug report, then reload."
It offers **Copy diagnostic details** and **Reload**. The diagnostics are local; nothing is sent.

**The previous session ended with unsaved tabs.** On the next boot a one-line notice at the top of
the Hub says "Unsaved work from an earlier session" with the number of documents (or the one
document's name and age), and offers **Restore** and **Dismiss**; nothing opens over the app.
**Restore** opens **Review Recovery Checkpoints** — or, for a single checkpoint, restores it directly.
**Dismiss** hides the notice for this session and keeps the checkpoints; the Hub's **Review Recovery
Checkpoints** button still offers them. A checkpoint list that could not be read is stated in the same
notice. The review says that visible pixels, masks and selection
come back; **About recovery** adds that they are 8-bit and that Undo history and full float precision
do not survive. **Restore** restores the checked checkpoints, or every offered one when none is
checked, and its label says which; **Delete…** follows the same rule and opens a review before
**Delete Reviewed Checkpoints** confirms. **Not Now** closes it like the header ×. Older records without an exact saved identity stay available to
restore but cannot be deleted here.
Failed chosen rows stay checked; unchosen rows remain available. You can reopen it from **Open Documents**
or the Hub even with a document open. Closing leaves undecided checkpoints stored and does not stop
a Restore or confirmed Delete already started.
While restoring, **Stop After Current** lets the active checkpoint finish and leaves the remaining
choices unattempted. Per-checkpoint results distinguish those choices from unconfirmed restores.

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

**You try to open a 25th document.** Opening is refused with "Up to 24 documents can stay open at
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

- `docs/manual/README.md` — the manual index: every chapter, the "Start here" path, and the routing
  table for "where is that?".
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary of what is shipped, what is gated, and
  what is not promised. Read this before relying on any automation or agent workflow.
- `README.md` — repository map, run commands, and the hosted-build description.
- `docs/ARCHITECTURE.md` — contributor map of the model, state, rendering, UI, and file IO.
