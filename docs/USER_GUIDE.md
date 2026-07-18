# User Guide

This guide describes the current editor surface from a working user point of view. It is intentionally practical: where to find things, which commands exist, and how common workflows fit together.

## Workspace Tour

### Essentials

[![Essentials workspace with the Focus Dock and contextual next-action strip](./screenshots/essentials-workspace.jpg)](./screenshots/essentials-workspace.jpg)

<sub>Layered sample · 47% · editable text selected · click for full resolution</sub>

Use Essentials when you want the canvas, core tools, four Focus Dock destinations, and the next useful actions
to stay in view without the full diagnostic surface.

### Pro

[![Pro workspace with the layer stack and selected-layer inspector](./screenshots/pro-workspace.jpg)](./screenshots/pro-workspace.jpg)

<sub>The same document with the expanded stack, history, and Inspector · click for full resolution</sub>

Use Pro when you want Layers and History visible beside the full Inspector, including typography, live effects,
automation, scopes, and navigator controls.

### Delivery preview

[![Export for Web preview cropped to the selected text layer](./screenshots/export-for-web.jpg)](./screenshots/export-for-web.jpg)

<sub>Layer-scope PNG · transparent 476 × 152 crop · click for full resolution</sub>

**File > Export for Web** opens the live export workspace. This example uses **Layer** scope, so the 1600 × 1000
document becomes a transparent 476 × 152 output cropped to the editable text layer.

## Essentials And Pro Workspaces

GIMPshop Web has two workspace experiences over the same editor:

- **Essentials** keeps Move, Transform, Marquee, Crop, Brush, Eraser, Bucket, Gradient, Text, Color Picker,
  Zoom, and Hand directly on the toolbar. Lasso, Magic Wand, Pencil, Clone, and Liquify remain available
  from **More tools** with their normal shortcuts. Its compact **Focus Dock** keeps Layers, Inspector,
  History, and Color visible as four tabs while giving the selected panel the full dock height; the
  status bar keeps a concise **Hint** line; a contextual action bar exposes the best live next steps over
  the canvas; and the empty canvas initially favors New Canvas and Open File.
- **Pro** places all tools directly on the toolbar and also shows the Automation, Scopes, and Navigator
  dock panels, the full diagnostic status bar, and the top-bar editor-handoff control.

This is a presentation and disclosure choice, not a permission or capability level. Both workspaces use
the same open document, layers, history, renderer, `.gimpshop` format, exports, shortcuts, menus, command
palette, command ids, and automation bridge. Switching workspace never changes pixels, clears history,
marks the document dirty, or converts a file. Controls that are not directly shown in Essentials remain
reachable through their shortcuts, menus, the command palette, or automation. Asking Essentials to show
or focus Scopes or Navigator switches to Pro and opens the requested panel.

Use the **Essentials** or **Pro** control in the top bar to switch immediately. Its current mode stays labeled
at normal desktop widths; on narrower workspaces it compacts to the same sparkle or sliders icon with an
explicit tooltip and accessible name. The same choices appear under View as **Use Essentials Workspace** and
**Use Pro Workspace**, and under Edit > Preferences in **Workspace experience**. The choice is saved locally
on this device and is not embedded in project files. A browser profile with confidently empty GIMPshop
storage starts in Essentials; an existing profile without a saved workspace choice starts in Pro so its
previously visible surface is preserved. Invalid or inaccessible browser storage also falls back to Pro.
At very narrow widths, the application-menu strip scrolls horizontally while the workspace and command-center
controls remain fixed and reachable; the canvas/panel grid itself stays contained to the viewport.

## Starting A Document

Use the File menu to:

- Create a new document with size, DPI, and fill options.
- Open an image file.
- Place another image as a layer in the current document.
- Try the bundled sample, including guided sample variants for editable type, live layer stacks, and text handoff.
- Save a native .gimpshop project.
- Export PNG, JPEG, or WebP.

Browser security means recent files can be remembered by name, but real file handles may need to be picked again.

These starting choices live in the Project Hub's **Start** section (see **The Project Hub** below). The three
primary tiles — **New Canvas / Open File / Import folder** — sit in a single balanced row (they stack to one
column on the narrowest widths and spread to three across from small screens up, so **Import folder** is never
left orphaned on its own line). Beneath them are compact Paste and guided-sample actions; the Essentials quick row's
sample action is labelled **Open the sample document** (its visible label, accessible name, and behavior all agree,
and the label wraps to two lines rather than truncating). **New Canvas** opens the full size, DPI, and fill setup;
**Quick canvas** creates the ready-to-edit 1600 × 1000 transparent default. Choose **More starting options** to reveal
canvas presets and the complete Sample tour strip. Pro shows the full start surface immediately. Each tour card opens
the layered sample and focuses the relevant panel: Editable type and Handoff open Inspector, while Live stack opens
Layers. The same guided paths are available from File > Try Sample: Editable Type, File > Try Sample: Live Stack,
File > Try Sample: Handoff, and from the command palette with intent phrases such as `editable type demo`,
`live stack mask`, or `handoff css sample`.

When you have **no projects yet**, Start also shows a one-line footer card — *"Projects keep your work organized on
this device"* — with a **Create a project** button that takes you to the **Projects** section, whose empty-state card
carries the full pitch and the create flow (so there is no duplicated copy and no second way to make a project).

## The Project Hub

GIMPshop Web opens into the **Project Hub** — a full-screen home for your projects, recent files, and
ways to start something new. The editor is a space you *enter* by opening a document and *leave* again;
your open tabs are preserved the whole time, so returning to the hub never closes or discards work.

**Landing.** Every boot lands on the hub — a fresh browser profile, a recovered session, and a signed-in
hosted build alike. The section you land on adapts to what you have: if you already have projects, the hub
opens on **Projects**; a profile with no projects yet opens on **Start** so the fastest way to begin is
front and centre. (On a first-run profile that means the layered sample stays one click away, exactly as
before.) If the previous session left unsaved tabs, the **Restore previous tabs?** prompt appears over the
hub; choosing to restore brings those tabs back **and** takes you straight into the editor, while dismissing
it keeps you on the hub.

**The three sections.** A left navigation rail (a segmented row on narrow screens) switches between:

- **Projects** — every project and every document inside it. This is the same full-content project view
  described under **Projects** below; it now lives here as a section of the hub rather than as a separate
  overlay.
- **Recents** — your recent files as thumbnail cards, described under **Recents** below.
- **Start** — how to begin: New, Open, and Import tiles, the guided sample tours, quick canvas, paste, and
  the canvas presets. This is where the old Home start choices moved.

A slim header above the sections keeps three quick actions in reach — **New** (opens the size/DPI/fill setup),
**Open** (an image or `.gimpshop` project from disk), and **Import** (every supported image in a folder). These
appear on **Projects** and **Recents**; they are hidden on **Start**, whose large tiles *are* those same actions,
so the choices are never doubled up. A library **search** box also lives in the header (see **Searching your
projects**); it appears only once your library has content — at least one project or recent — so a brand-new,
empty profile isn't shown a search box with nothing to search. Your current section is remembered while you move
in and out of the editor during a session.

**Continue editing.** Whenever you have at least one open document, a **Continue editing** strip appears
above the active section with one card per open tab (its title and a dirty dot). Click a card to jump to
that tab and return to the editor.

**Leaving and returning to the editor.** Opening or creating anything — a hub project document, a recent,
a quick canvas, the layered sample, a sample tour, a New Document, File ▸ Open, or a drag-and-drop — enters
the editor. You can return to the hub at any time in four ways, all of which preserve every open tab, its
pixels, layers, history, and view:

- Click the **wordmark button** at the far left of the menu bar (labelled **Open the Project Hub**).
- Choose **Window ▸ Project Hub**, or press **Shift+Cmd+P**.
- Click the **Home button** at the left of the document tab strip (**Back to the Project Hub**).
- Close the last open tab — with no document left, the hub returns automatically.

**Esc inside the hub.** If a project detail view is open, Esc returns to the project grid. Otherwise, if a
document is open, Esc returns you to the editor. On a fresh boot with no document open, Esc does nothing —
there is nowhere to return to, and the hub is where you start.

While the hub is open the editor chrome — toolbar, tool options, tab strip, status bar, and panels — steps
aside for the full-bleed hub; the menu bar stays as the one persistent global header. In hub mode the menu bar
shows only **File** and **Help** (the document-scoped menus would re-assert editor framing on the landing
surface), and the **File** menu itself is trimmed to its four library-relevant items — **New…**, **Open…**,
**Open Recent…**, and **Open Folder…**. Everything else (Save/Export, Quick Export, Export for Web, Place as
Layer, Close Document) simply isn't shown while the hub is up; every command stays registered, so the command
palette and keyboard shortcuts still reach them. Nothing about your open documents changes.

### Recents

Each recent card shows a thumbnail (when one was captured), the file name, its kind (Image, Project, or
Export), and how long ago you last touched it. The recent list keeps your twelve most-recent files.
Click a card to reopen that file:

- **Chromium browsers (Chrome, Edge, and other Chromium-based browsers)** capture a re-openable file
  handle when you first open a file, so a card can reopen the exact file in one click. The browser may
  ask you to confirm read access the first time you reopen it in a new session; approve it and the file
  opens losslessly.
- **Safari and Firefox** cannot persist file handles, so a recent card reopens the file picker pre-named
  for that entry — the familiar **Pick again** behavior. Nothing is disabled; the browser security model
  simply requires you to re-select the file.

Thumbnails and captured handles live in your browser's local storage on this device only. Recents and their
thumbnails, captured file handles, undo history, and crash-recovery data are never uploaded under any
circumstances, in any build. The one thing that can ever leave your device is a project you personally opt into
**Cloud backup** (hosted builds only) — described under **Projects** below — and even then only that
project's snapshot documents and metadata are uploaded, never your recents, analytics, undo, or file handles.

### Opening files and folders

- **Open File** accepts more than one file at once. Selecting several supported images opens each in its
  own tab (bounded by the live-tab limit described under **Document Tabs**).
- **Open Folder…** (also in the **File** menu, command id `editor.file.open-folder`) imports every
  supported image in a folder. On Chromium browsers this uses the native folder picker and descends into
  immediate sub-folders, bounded so a very large tree cannot flood the editor. On Safari and Firefox,
  where the folder picker is unavailable, **Open Folder…** falls back to the multi-file picker so you can
  select the images yourself.
- **Drag and drop** any supported files onto the window to open them; each dropped file opens in a tab,
  and on Chromium browsers the drop also captures a re-openable handle.

**Close Document** (File menu, command id `editor.file.close-document`) closes the active document. When
it is the last open document, the Project Hub returns.

### Projects

The **Projects** section of the hub is a full-content view of every project and every document inside it. It is
**free in both Essentials and Pro** — creating, renaming, deleting, notes, color tags, analytics, and opening
documents are all available without switching to Pro. (The Pro-only extras are the in-editing Projects dock panel,
batch export-all, and the automation project-batch tooling described further down.)

Reach it any of these ways:

- Choose **Projects** in the Project Hub's navigation rail (the hub itself opens from the wordmark button,
  **Window ▸ Project Hub**, **Shift+Cmd+P**, the tab-strip Home button, or by closing the last tab).
- The **Open in the Projects browser** button on a row of the Pro Projects dock panel opens the hub directly
  on that project inside the Projects section.

The Projects section is part of the hub, not an overlay over a document — your open tabs are always preserved.
Inside a project's detail view, press **Esc** to return to the project grid.

**The grid.** A toolbar sits directly above the grid — but only when the grid is actually showing **and**
you already have at least one project. It shows the project count, a **sort** control, the **color-tag filter
chips**, and **New Project**; it never appears over a project's detail view or over the empty state. Below it,
each project is a card with a cover thumbnail (the most-recently-added document that has one, or a folder glyph
when none do), the project name, its color dot, an "N documents" count, an "Updated <relative time>" line, and a
Cloud backup badge when applicable. If you have no projects yet, a centered card explains what projects are and
offers **Create your first project** (the toolbar stays hidden — the empty-state card carries the create action).
Click a card to open its detail view; **Back** returns to the grid.

To search projects, use the **hub header search** box (see **Searching your projects** below) — it is the single
search surface for the whole library and covers project names, notes, and document titles. The grid toolbar has
no separate filter box.

**Organizing the grid.** The toolbar's **sort** control orders the grid by **Updated** (the default), **Name**,
**Created**, or **Size** (on-device size). The **color-tag filter chips** show **only the colors actually in use**
across your projects (with **All** appearing once at least one tag is in use); picking a color narrows the grid to
projects with that tag — ANDed with whatever the header search matches — and **All** clears the color filter. On a
narrow window the header wraps gracefully: the count stays on one line, the color chips wrap first, and **New
Project** never truncates. Each card also carries a menu with **Duplicate project**: the copy shares its documents'
pixels rather than re-storing them (so it is cheap and instant) and is always **Local only** — a duplicate never
carries a cloud backup across, so it cannot double-count against a hosted project cap.

**Project detail.** The detail view leads with your documents and keeps the surrounding metadata compact, in this
order top to bottom:

- **Header** — **Back**, the project **Title** (click to rename inline), a compact row of **color chips** (pick one
  of eight swatches or **none**; the dot appears on the card and detail header), and **Delete** (removes the project
  and cascades its local snapshots; if the project is backed up, a checkbox **Also delete cloud backup** — on by
  default — lets you choose whether the cloud copy goes too).
- **Documents grid** — the first thing below the header. One tile per document with its thumbnail, title,
  dimensions, layer count, a source badge, and when it was last opened. A badge appears only for the notable
  provenances — **File** and **On another device**; snapshot documents carry no badge. A tile's rating stars stay
  hidden until you hover or focus the tile (unrated documents don't clutter the grid), while a document that already
  carries a rating or a pick/reject flag shows it as a corner badge. Each tile has **Open** (which also bumps the
  open counters), **Remove** (confirmed; a snapshot's stored bytes are deleted with it), and **Export**. When a
  document is active in the editor, **Add current document** captures it into the project.
- **Metadata & analytics strip** — one compact strip: Created, Updated, Last opened, Times opened, plus Documents,
  Total size on this device, Total megapixels, Layers, and a device-storage meter (shown only where the browser
  exposes `navigator.storage.estimate()`, styled like the History panel's memory meter).
- **Notes** — a collapsible plain-text area at the bottom, autosaved about half a second after you stop typing and
  capped at 10,000 characters (a counter appears as you approach the cap). It starts **collapsed** on a project with
  no notes yet and **expanded** when the project already has notes, so an empty notes field never pushes the
  documents down.

**Honest, local analytics.** Every number in the analytics strip is computed on your device from data the app
already stores — the project's document list, each snapshot's stored byte estimate, and the document revision
captured when each document was added. None of it is telemetry, nothing is aggregated on a server, and the
analytics counters are **never uploaded**, even for a project you have opted into Cloud backup.

### Adding files to a project

You can fill a project with a whole shoot at once, and doing so **never opens a document tab** — every file
lands as a project document, the editor stays where it is, and the GPU compositor is not touched. There are
three ways to add:

- **Add files…** (project detail header) opens the file picker; select one or many supported images.
- **Add folder…** (project detail header) adds every supported image in a folder. Like **Open Folder…**,
  this uses the native folder picker only on **Chromium browsers**; on Safari and Firefox, which have no
  folder picker, the button is disabled with a tooltip and you use **Add files…** or drag-and-drop instead.
- **Drag and drop** files — or a whole folder on Chromium — onto a project card in the grid, or anywhere on
  a project's detail pane. The drop zone highlights while you hover.

Ingest runs one file at a time and reports the whole batch in a single **Added N · Skipped M** toast; a file
that cannot be read is skipped, never aborting the rest. On Chromium, a dropped or picked file is stored as a
lightweight **File** reference (a re-openable handle plus a small thumbnail), so adding hundreds of photos
does not copy their pixels onto the device. Where no handle is available — Safari/Firefox drops and pickers,
or importing a portable archive — the file is stored as a durable **Snapshot** instead, preserving real
per-layer pixels for layered `.gimpshop`, OpenRaster, and PSD documents.

### Culling and ratings

Every project document can carry a **star rating** (1–5) and a **pick** or **reject** flag — the same
editorial pass a photographer makes before editing. In the documents grid a rated or flagged document shows
its stars and pick/reject badge in the corner; hover or focus a tile to reveal its star row and click the stars
or the flag badge to set them directly.

**Filter and sort.** Above the grid, a filter row switches the visible set between **All**, **Picks**,
**Rejects**, and **★1**–**★5**, and a sort control orders documents by **Added**, **Rating**, or **Title**.
The filter also drives two batch actions over exactly what is shown: **Export picks** (with the Picks filter
on) downloads the filtered documents as one PNG each, and **Remove rejects** deletes the reject-flagged
documents after a confirmation.

**Cull mode.** The **Cull** button opens a full-screen **lightbox** — an opaque, edge-to-edge review surface
that fully replaces the workspace (it is not a translucent overlay you can see the editor through) for a fast,
keyboard-first pass over the project one document at a time. It is laid out in three rows:

- A slim **control bar** across the top: a **Close** button, the project title with a **"N of M"** position
  counter, the current document's rating/flag readout, click-to-set rating stars and pick/reject controls, and a
  compact key legend (**← → navigate · Space next · 1–5 rate · P pick · X reject · Esc close**).
- A large **letterboxed preview** in the middle — the document centered and fit against a neutral canvas
  backdrop. Snapshot-backed documents load their stored preview (with the next couple prefetched); a File-backed
  document shows its thumbnail and a **Load full preview** button (re-granting read permission); a document that
  lives on another device shows its thumbnail and an **On another device** note — the lightbox never fabricates a
  preview it does not have.
- A **filmstrip** of thumbnails along the bottom that scrolls horizontally and marks the current document; it is
  a keyboard-navigable list you can arrow through, and each thumbnail takes a visible focus ring.

Closing the lightbox (the **Close** button or **Esc**) returns focus to the **Cull** button you opened it from.
The keys:

| Key | Action |
|---|---|
| **←** / **→** | Previous / next document |
| **Space** | Next document |
| **1**–**5** | Set that star rating, then advance to the next document |
| **0** | Clear the rating (stay on this document) |
| **P** | Flag as **pick**, then advance |
| **X** | Flag as **reject**, then advance |
| **U** | Clear the flag (stay on this document) |
| **Esc** | Close cull mode |

Rating and setting a flag **auto-advance** so you can keep judging without reaching for the mouse; clearing a
rating or flag deliberately stays put so you can re-judge. Ratings and flags are editorial metadata: like
notes and color tags they **do** travel with a project's Cloud backup.

### Version history

While a project document is open in the editor, **Save version** (in the Pro **Projects** panel) archives its
current state as a point-in-time version you can return to later. Versions are **stored on this device only** —
they are history-class data and are **never uploaded**, even for a Cloud-backed project. Each document keeps
**up to five** versions; saving a sixth evicts the oldest.

On the document's tile in the project detail view, a **Versions (N)** control opens a popover listing each
saved version by age and size, with two actions:

- **Open a copy** — opens that version in a new tab as an independent document, leaving the project's current
  document untouched.
- **Restore** — makes that version the document's current head; the head it replaces is kept as a saved
  version, so a restore is reversible and never discards work. A confirmation spells this out before it runs.

### Searching your projects

The Project Hub header has a **search** box — the single search surface for your whole library (the Projects
grid has no separate filter box of its own). It appears once your library has any content, is available from
every section, and searches across your whole library at once — **project names**, **notes**, and **document
titles** — and shows grouped, ranked
results as you type (project-name matches first, then document titles, then notes, with the matched text
highlighted and a short snippet around a note match). Press **Enter** or click a result to jump to it:
a project result opens that project, and a document result opens its project and briefly highlights the
document's tile. Search is entirely in-memory and is not saved between sessions.

### Portable project archives

**Export project…** (in the project detail header) writes the whole project to a single portable
**`.gimpshoproj`** file — a genuine one-file backup you can move between devices or browsers with no account
and no cloud. The archive contains the project's metadata (name, notes, color tag, timestamps, and per-document
metadata **including each document's rating and flag**), a full-fidelity `.gimpshop` archive for every snapshot
document, and the original file bytes for File-backed documents. Two things are deliberately **excluded**:
documents that live only on another device (their bytes are not present to pack) — these are reported in the
export summary — and per-document **version history**, which stays local by design.

To import, open or drag-and-drop a `.gimpshoproj` file the same way you open an image. It is brought into the
Library as a **fresh Local project** (its name de-collided with a " (2)" suffix if one already matches), and
the hub jumps to the imported project — importing a project **never opens a document tab**. Because a local
project has none of the cloud caps, a `.gimpshoproj` archive is a strict superset of a Cloud backup.

### Cloud backup (hosted builds only)

**Cloud backup** lets a signed-in user of a hosted deployment back a project up to the cloud and restore it on
another device. It appears **only in hosted builds**; the standard offline build shows no Cloud backup controls at
all and loads no cloud code. It is not tier-gated — any signed-in hosted user can use it, in either Essentials or
Pro. The word is deliberately "backup", not "sync": conflicts resolve last-write-wins, so the honest promise is a
restorable copy, not live multi-device merging.

Enable it from a project's detail view. Once enabled, the card and detail view show a state badge:

- **Local only** — never backed up (the default).
- **Backing up…** — an upload is in progress, with count progress such as "Backing up 2 of 5…".
- **Backed up · <relative time>** — the last backup succeeded.
- **Backup error — Retry** — the last attempt failed; press Retry.
- **Cloud copy replaced** — an informational, dismissible notice that your newer local copy overwrote a cloud copy
  that had advanced on another device (a last-write-wins outcome).

Backups happen when you press **Back up now**, when you first enable backup, and automatically a few seconds after
you change a backup-enabled project. Opening the hub's Projects section, signing in, and the header **Refresh**
button pull the latest cloud state; remote-only projects (backed up from another device, not yet on this one)
appear as grayed **In cloud** cards with **Download** and **Delete from cloud** actions.

**What uploads, per opted-in project:** the project's metadata (name, notes, color tag, timestamps, and each
document's metadata including its small thumbnail), and one lossless `.gimpshop` archive per **snapshot** document
(layers, masks, ICC, and selection intact, plus a flattened composite). Each document archive is capped at **50
MiB**; a document larger than that is skipped with a visible notice rather than uploaded.

**What never uploads:** documents backed by an on-disk **File** handle — those are your own files and stay on the
device that holds them; remotely they appear flagged "on another device", and the detail view hints that
snapshotting such a document will include it in the backup. Your analytics counters, sync bookkeeping, recents,
undo history, crash-recovery data, and file handles never leave the device under any circumstances.

**Delete semantics.** Deleting a backed-up project locally offers the **Also delete cloud backup** checkbox above;
leave it unchecked to keep an **In cloud** card you can download later. **Delete from cloud** on a remote card is a
real deletion — the metadata row and its stored document archives are removed. A cloud deletion never destroys
your local data: if the cloud copy disappears, the local project simply flips to **Cloud backup removed** and keeps
everything. Deleting your hosted account removes all of your backed-up projects and their stored files.

### Projects (Pro)

**Pro** adds a dockable **Projects** panel for durable, named collections of documents. Projects are a
Pro workspace surface — switch to Pro from the top-bar mode control, the View menu, or Preferences to see
the panel. Like Scopes and Navigator, this is a presentation choice: Essentials and Pro remain a free,
local device preference and no feature is paywalled.

From the Projects panel you can:

- **New Project** — create a named, empty project. A project is a persistent list of document references,
  saved on this device.
- **Add current document** — capture the document you are editing into the project. The capture stores a
  durable snapshot of the flattened document (plus a small thumbnail) so the project can reopen it later
  even if the original file is gone.
- **Open** a project document in a new tab. Snapshot-backed documents reopen from their stored snapshot;
  file-handle-backed documents (Chromium) reopen the original file after a read-permission re-grant.
  Opening a document uses a live tab, so the eight-live-document limit applies — the panel tells you when
  the limit is reached so you can close a tab first.
- **Remove** a document from a project (deleting its stored snapshot; a linked original file stays on your
  device), **Rename** a project, or **Delete** a project.
- **Export all documents** — download every document in the project as its own PNG. Colliding names are
  de-duplicated with ` (2)`, ` (3)` suffixes, and a summary reports how many exported and how many could
  not be read.

Projects are unbounded and durable; only the eight-live-document residency limit and conservative
per-snapshot / aggregate storage budgets apply. By default all project data — metadata, thumbnails, snapshots, and
any captured file handles — stays in this browser on this device and is never uploaded. The single exception is a
project you personally opt into **Cloud backup** in a hosted build (see **Cloud backup** above): that uploads the
project's metadata and its snapshot documents only. Captured file handles, analytics counters, recents, and
undo/recovery data are never uploaded even then.

### Project batch automation (Pro)

The Automation panel can run a recipe across a whole project. Choose **Project documents** as the batch
source, pick a project, and the recipe runs over that project's documents through the same batch path used
for other sources. Documents that can no longer be read (a revoked handle or an evicted snapshot) are
reported as skips rather than aborting the run. The same capability is available to agents through the
`gimpshop.run_project_batch` tool.

## Document Tabs

The tab strip above the canvas keeps every open document one click away. Each tab shows the document title and a small
dot that turns to the accent color when that document has unsaved changes. Click a tab to switch to it; the **+** control
at the right end opens a fresh ready-to-edit 1600 × 1000 transparent document in its own tab.

Up to eight documents can stay open at once. When you reach that limit the **+** control disables and explains that the
document tab limit is reached — save and close a tab before opening another. Each tab keeps its own live session, so
switching tabs preserves that document's pixels, layers, history (undo and redo), viewport, active layer, selection, and
dirty state independently. Switching never serializes through PNG or `.gimpshop`, so source precision, hidden pixels, and
the full undo timeline stay live from tab to tab.

Close a tab with its **×** button or a middle-click on the tab. If the tab has unsaved changes, a dirty-dot close
confirmation asks whether to close and discard those changes before anything is lost; clean tabs close immediately.
Hovering a tab shows its live-session memory (for example, `12.3 MB live session`). Live sessions are bounded by a
conservative safety budget — about 512 MiB per tab and 1 GiB across all open tabs — so a very heavy document may ask you
to save and close another before it can open or switch.

Live tab switching and the automatic crash-recovery snapshot are two different things. Switching between open tabs is
lossless. The crash-recovery snapshot (see **Automatic session recovery** below) is a deliberately lossy safety net: on
restart it can restore each dirty tab's visible **8-bit** raster data, masks, selection, and document metadata, but it
does not restore undo history and may reduce float precision. Treat it as a backup for a crash, not as a substitute for
Save Project.

## Command Center And Command Palette

In Essentials, the top-bar launcher asks **What do you want to do?**. Click it or press `Cmd/Ctrl+K` to open the
outcome-first command center. With a document open and the search box empty, **Suggested next** shows at most three
actions that are enabled for the current document. The suggestions adapt without running anything in advance:

- A newly created blank canvas starts with Add Text Layer, Place as Layer, and Brush. Tool selection, workspace changes,
  zoom, guides, selections, layer organization, and saving keep these creative starting points in place. Submitting
  text, completing image placement, adding a filled layer, or painting pixels advances to normal guidance; undoing
  that first authored content restores the launchpad, and redo advances it again.
- An editable raster can offer Auto Contrast, a polished look, and editable text.
- A selection on an unlocked raster prioritizes Content-Aware Fill, a reversible mask, and Crop to Selection.
- A locked layer starts with Unlock Layer; editable text starts with **Edit Text** in Inspector before fit, center, and
  web-handoff actions; an adjustment layer points back to the live Inspector panel.
- A document with unsaved edits can reserve the third suggestion for Save Project. If a preferred action is missing
  or unavailable, the command center skips it and fills the space with another enabled, safe action.

Each card names the real command, explains why it is useful now, and shows its command group or shortcut. Choosing a
card follows the normal command path, closes the command center, and adds the action to the shared recent-command
history. Use Tab and
Shift+Tab to move through cards, or start typing to switch immediately to the full searchable command list.

The same suggestions appear in Essentials' **Suggested canvas actions** bar above the status bar, so the likely next
step is available without opening the command center. The first action and its reason remain visible on narrow screens;
wider layouts add the other two. **More** opens the complete command center, and **Hide** collapses the surface to a small **next
actions** pill that can be reopened at any time during the session. The bar updates as the active layer, selection,
lock state, or save state changes. It gets out of the way in Pro, Zen mode, the command center, and while Crop or
Transform owns the canvas. On a fresh blank canvas, selecting Brush leaves the launchpad visible until the first
effective stroke, while submitting a text layer or completing image placement advances it immediately. Running an action uses the same canonical command behavior and recent-command history as
its menu, shortcut, command-center, or automation counterpart.

Essentials also replaces editor-category starter searches with counted outcome chips: **Enhance**, **Remove object**,
**Crop**, **Add text**, **Export**, and **Handoff**. Natural searches such as `brighten photo`,
`remove selected object`, `add headline`, `crop photo`, and `export for web` find the corresponding live commands and
retain their current enabled or unavailable state. Remove-object searches also surface Lasso when a selection must be
made first. Before a document is open, the calm **Start here** home offers Open, New, and Try Sample instead of the
full command browser; type any query to search all commands.

Pro keeps the denser command-palette home with Handoff, Text, Layers, Panels, View, Color, Effects, and Benchmark
starter searches. Favorites, Recents, fuzzy matching, alias explanations, group filters, disabled reasons, and the
underlying command ids are shared between both workspaces; Essentials keeps Favorites and Recents out of its calm
contextual home while still using them for ranking and the Pro command browser.

## AI Edit And Automation

In Pro, the Automation panel includes an AI Edit block for OpenAI-backed image edits. From Essentials, switch with the
top-bar workspace control, View > Use Pro Workspace, or Edit > Preferences to expose the panel. The underlying
automation bridge and command catalog remain available in both workspaces; Essentials only removes the large panel
from the dock. Paste an OpenAI API key for the current browser session, choose a model, write an instruction,
optionally choose a PNG/JPEG/WebP source image, and run the edit. The key stays in `sessionStorage`; there is no
backend. Source images are opened through the same image-import path as File > Open before the harness sends the
instruction and visible canvas snapshot to OpenAI.

AI Edit writes a compact run summary plus a Markdown report that records the model, mock/live verification state,
snapshot label, source image name, response ids, tool calls, and mutation proofs. Use Mock Run to send the current
typed instruction through the no-key browser harness and deterministic instruction router. Use Mock Smoke to verify
the local browser bridge without a provider key, or Mock Image to open a tiny embedded PNG and prove the source-image
edit path without a provider key. Use Live Smoke after pasting a key to prove the real OpenAI Responses API path.
Agents can run the OpenAI preflight command first; its readiness object includes capabilities and a recommended next
action, so a missing key stays visibly different from a verified live provider run.
Browser agents can call `window.gimpshopAutomation.runOpenAiMockEdit(...)`, paste
`automation-agent-kit/examples/openai-mock-edit-agent-command.json`, or run another visible
`run-openai-mock-edit` Agent Command for arbitrary no-key proof, then call
`window.gimpshopAutomation.runOpenAiEdit(...)` or run a visible `run-openai-edit` payload for live provider edits.

## Canvas Navigation

Use the center canvas to inspect and edit the document.

- Mouse wheel zooms around the pointer.
- Space-drag or middle-drag pans.
- Cmd+0 fits the document to the viewport.
- Cmd+1 returns to 100 percent.
- The Navigator panel includes a log-scaled zoom slider spanning 2 to 6400 percent for fast, precise zoom.
- Long-running CPU filters (seam carve, content-aware fill, dehaze, equalize, and similar) show a busy indicator on the canvas while they work.
- The status bar shows zoom, dimensions, cursor position, document memory, selection footprint, and active tool context.
- Empty workspaces mute document-only tools and replace the options strip with a short start hint, so disabled editing chrome does not compete with onboarding.
- Success and informational notices clear after a readable interval. Errors stay until dismissed, and the notification bell in the lower-right of the canvas — stacked just above the zoom/view bar so the two never overlap at any width — reopens recent notices and any available retry action.
- If the rendering engine hits a fatal error, a centered message explains it and offers a **Reload** button to restart the app.
- The on-canvas selection HUD also includes that footprint percentage beside bounds and feather radius.
- The same HUD has Fit and Copy actions for selection navigation and selection-status handoff without opening a menu.

The canvas renders through WebGL2 with a dark viewport backdrop and linear-to-sRGB display conversion.

## Layers

The Layers panel manages the document stack. Layers are composited bottom to top.

Layer controls include:

- Add, duplicate, delete, reorder, group, ungroup, lock, hide/show, and rename.
- Opacity and blend mode.
- Layer masks.
- Adjustment layers.
- Text layers.
- Layer styles such as shadows, glows, strokes, color overlays, and gradient overlays.

For a raster or group layer, open the blend-mode menu and hover a mode or move with the Up and Down Arrow keys to
preview the result directly on the canvas. The trigger, checkmark, layer metadata, history, save state, and project
data continue to show the applied mode while the menu footer says which mode is only being previewed. Click a mode or
press Enter or Space to apply it as one undoable **Change blend mode** command. Press Escape or dismiss the menu to
restore the applied result without creating history or marking the document dirty. Adjustment layers use fixed Normal
blending because their effect and layer opacity controls already mix the adjusted backdrop into the stack. The full
Default and Legacy list stays bounded to the available viewport; scroll it or use keyboard navigation to reach every
mode without pushing the editor wider or taller than the window.

Raster layers hold pixels. Group layers organize layers. New groups default to Pass-through compositing, so child
blend modes interact with the visible layers beneath the group just like a desktop editor's default group mode. Change
the group blend mode to Normal or another blend mode when you want the group to render as its own isolated stack before
compositing. Groups with opacity, masks, enabled effects or styles, or transforms are isolated until those aggregate
modifiers can be applied to pass-through output; hover the layer row metadata to see which modifier is isolating the
group. Use Layer > Set Group Pass-through or Layer > Set Group Normal to
switch the selected group quickly; right-click a group in the Layers panel for the same switches. The same commands are searchable from Cmd+K with phrases such as `passthrough group`
or `isolated group mode`. Adjustment layers apply non-destructive effects in the stack. Text
layers store editable text metadata and rasterize into a texture for compositing.
Layer rows summarize important stack state such as opacity, blend mode, masks, live effects, layer styles, and color
labels so styled or filtered layers are recognizable while scanning the stack. Group rows also show their direct child
count, and their metadata tooltip repeats that count alongside compositing behavior, which helps collapsed stacks stay legible. Right-click a mergeable raster,
adjustment, or text layer and choose Merge Down to open the same guarded rasterization summary used by the Layer menu
and Cmd+E shortcut; unavailable rows, Layer menu entries, and command-palette results explain whether a group, missing
lower layer, or lower group is blocking it. Use Layer > Stamp Visible, or Stamp Visible from a layer-row context menu,
to create a new raster layer from the current visible composite while keeping every source layer, live effect, mask,
style, and hidden layer intact.
Layer > Collapse All Groups and Layer > Expand All Groups, also available from layer-row context menus, fold or reveal
every group in the stack without changing visibility or compositing.
The layer search field matches those metadata chips too, including terms like 4 children, 2 styles, styles off,
isolated, blend modes, masks, labels, and text-layer content. The clear-filters button beside the label swatches clears
both the search text and the active color-label filter. Label swatch tooltips include how many layers currently use
each label, and the search result count tooltip explains when extra ancestor or child rows are shown as context.
The compact stack readout below search shows visible, hidden, group, and text-layer counts, with a tooltip that also
summarizes locked, collapsed-group, and adjustment-layer counts.
The Layers dock badge keeps the total layer count visible and reports the visible/hidden split in its tooltip.
The Copy button beside layer search exports the document name, canvas size, stack counts, active layer, and visible
layer rows for handoff notes, including collapsed-group counts and expanded/collapsed state on group rows. When layer search or a label filter is active, it copies the filtered rows and marks
that scope in the copied text. Layer > Copy Layer Stack Summary and command-palette searches such as layer stack
handoff or copy layer hierarchy copy the full current stack view.
The bottom status bar's document structure readout also reports group and collapsed-group counts.
When a group layer is active, the Layer section of the status bar includes that group's direct child count too.

Text layers include Type Styles in the Inspector and in the Text tool options bar. Built-in styles cover headline, poster, editorial, caption, annotation, and mono-label treatments, and custom Type Styles save the selected text layer's typography locally for reuse. The Inspector Type Styles row is searchable by style name and typography traits such as Display, italic, center, Track 1, size, line height, and color. Type Style buttons also summarize the typography they apply, including font family, size, weight, alignment, line height, tracking, and color. Size, line height, alignment, and tracking remain editable after creation. Choosing a Type Style before clicking the canvas makes the new text layer start with that typography. The Inspector text section includes quick actions for center, fit to canvas, fit to width, text-to-selection, and rasterize. Its Handoff preview shows literal content for Text format or the generated class name for CSS/HTML/SVG formats before copying. The header can also copy plain text content, matching HTML, CSS, a combined HTML+CSS snippet, or SVG text. The same Copy Text Content, Copy Text CSS, Copy Text HTML, Copy Text HTML and CSS, and Copy Text SVG commands are available from the Layer menu, command palette, and text-layer context menu in the Layers panel. Use Layer > Center Text in Canvas, or Center text in canvas from the Layers panel context menu, to center rendered editable type without rasterizing it; horizontal and vertical variants are also available from the Layer menu. Use Layer > Fit Text to Canvas, or Fit text to canvas from the Layers panel context menu, to scale editable type into the document bounds while keeping it editable. Layer > Fit Text to Canvas Width scales only to the document width. Layer > Fit Text to Selection and Layer > Fit Text to Selection Width do the same against the active selection when one exists. Layer > Center Layer in Canvas and Center Layer in Selection center an unlocked raster or text layer on both axes; Layer > Align Layer commands snap it to canvas edges or centers, and the matching Align Layer to Selection commands snap it to the active selection bounds. Layer > Snap Layer to Canvas and Layer > Snap Layer to Selection commands place the layer on a 3x3 anchor such as top left, center, or bottom right in one undoable step. Layer > Fit Layer to Canvas and Layer > Fit Layer to Selection resample an unlocked pixel layer and its mask proportionally into the canvas or active selection while leaving editable text to the text-fit commands. Layer > Fill Layer to Canvas and Layer > Fill Layer to Selection cover those targets and crop the layer as needed. Layer > Crop Layer to Canvas and Layer > Crop Layer to Selection trim pixel layers and masks to the overlapping target bounds without scaling. Layer > Rotate Layer 90° CW and Layer > Rotate Layer 90° CCW apply undoable quarter-turn rotation deltas; Layer > Flip Layer Horizontal and Layer > Flip Layer Vertical mirror the selected raster or text layer's pixels and mask without flipping the whole document; Layer > Reset Layer Transform restores an unlocked raster or text layer to x 0, y 0, and rotation 0 in one undoable step. The Inspector's Layer Position section exposes the same X/Y, degrees rotation, nudge, fit, fill, crop, anchor, quick 90-degree rotate, flip, reset, center, and align controls beside the selected layer's live geometry, with 1 px and 10 px nudge steps; its Handoff preview exports CSS, HTML, or HTML+CSS snippets for that layer's geometry. The same Copy Layer Position CSS, Copy Layer Position HTML, and Copy Layer Position HTML and CSS actions are available from the Layer menu, command palette, and layer-row context menu. Use Layer > Layer Bounds to Selection, or Layer bounds to selection from the Layers panel context menu, to turn the selected non-group layer's document footprint into an active rectangular selection. The Layer menu and layer-row context menu also include add, subtract, and intersect variants for combining layer bounds with the current selection. Use Layer > Text to Selection, or Text to selection from the Layers panel context menu, to turn rendered type alpha into an active selection for masks, fills, and effects. The Layer menu and text-layer context menu also include add, subtract, and intersect variants for combining editable type with the current selection. Use Layer > Rasterize Text Layer, or Rasterize text from the Layers panel context menu, when you want to keep the rendered pixels but stop treating the layer as editable type.

## Adjustments And Filters

The Inspector edits the selected layer's effect stack. Its dock badge summarizes the selected layer's live
effects and layer styles. Effects are non-destructive AdjustmentNode entries, so changing a parameter re-renders the
layer without baking the result into pixels.

There are 54 operations across eight categories:

- Tone (11): Brightness-Contrast, Levels, Curves, Exposure, Threshold, Invert, Linear Invert, Desaturate, Posterize, Solarize, Clarity.
- Color (12): Hue-Saturation, Color Balance, Vibrance, Color Temperature, Black & White, Channel Mixer, Gradient Map, Tritone, Sepia, Photo Filter, Color Fill, Split Toning.
- Blur (4): Gaussian Blur, Box Blur, Motion Blur, Tilt-Shift.
- Sharpen (3): Unsharp Mask, Sharpen, High Pass.
- Noise (3): RGB Noise, HSV Noise, Film Grain.
- Pixel (1): Pixelize.
- Stylize (14): Vignette, Emboss, Edge Detect, Glow, Halftone, Oil Paint, Scanlines (CRT), Comic, Sketch, Dither, Lens Flare, Light Leak, Clouds, Glitch.
- Distort (6): Twirl, Ripple, Pinch/Bulge, Polar Coordinates, Chromatic Aberration, Kaleidoscope.

Each effect has an Effect Opacity (Fade) control that blends its result with the layer beneath it, so any filter can be dialed back. The Filter and Image menus are registry-driven, so newly registered operations appear automatically.

**Compare effects.** Use the split-view button in the canvas controls, choose **View > Show Before/After Effects**,
or press `Y` to judge the current composite against the same document with its live adjustment nodes and layer styles
bypassed. The left side is labeled **Before effects** and the right side **After**. Drag the divider, focus it and use
Arrow keys for one-percent steps, hold Shift for ten-percent steps, or press Home/End to move to an edge. Hold `\` at
any time for a full-canvas Before-effects peek; releasing the key restores the exact prior After or split view. Escape
leaves comparison.

“Before effects” is intentionally precise rather than claiming to be the imported original: paint, fill, crop,
liquify, text, masks, transforms, visibility, opacity, and blend-mode decisions remain on both sides. Only enabled live
effect stacks, adjustment layers, and layer styles are bypassed. Comparing, peeking, and moving the divider are view
operations—they do not change the document revision, dirty state, history, recovery data, or project format.

**Solo an effect.** Select an effect row, then use the visible **Solo** button in the effect-stack header to hear and
see that node by itself. Solo temporarily bypasses the other enabled nodes on the selected layer; it does not bypass
other layers, layer styles, masks, transforms, opacity, or blending. A disabled target can still be auditioned—Solo
temporarily enables it while its eye remains visibly off, so the document's canonical stack state stays honest.

Solo is a latched inspection mode: keep it on while tuning Effect Opacity or any parameter and the isolated result
rebases live on every edit. Tap Solo again or press `Escape` to restore the full stack. Selecting another effect or
layer, replacing the document, resetting the workspace, or starting a look/blend audition also restores it. When
Before/After is open, Before still bypasses all effects and After shows the soloed node; the first Escape exits Solo
and a second Escape exits comparison. Solo itself never adds history, changes save state, enters a project, or affects
canonical export, snapshot, recovery, Scopes, Navigator, handoff, or automation output.

Every numeric parameter readout is a scrubby control: drag it left/right to change the value (hold Shift for ×10 coarse steps, Alt for ×0.1 fine steps), double-click to reset to the parameter default, or focus it and use the arrow keys. The Layers-panel opacity value works the same way.

Each effect node's header has a Reset button that returns every parameter (and its Effect Opacity) to the operation's defaults in one undoable step. The Inspector histogram can isolate a single channel (RGB, R, G, or B) and switch between linear and log scale so detail hidden beneath tall spikes stays readable.

## Presets And Auto Enhance

The Inspector includes 24 one-click look presets that append editable effect stacks: Vivid, Dramatic, Warm Sunset, Cool Cinematic, Vintage, Matte Fade, Portra Soft, B&W Film, Sepia, Dreamy Glow, Cross Process, Teal & Orange, Bleach Bypass, Clarity Pop, Pencil Sketch, Comic Book, Oil Painting, Lomo, Tilt-Shift Mini, Cinematic Flare, Retro Dither, Vintage Sepia, Cyanotype, and Risograph.

**Audition before applying.** Hover a built-in or saved look with a mouse or pen to preview it after a short delay, or
focus its button from the keyboard for an immediate preview. The highlighted chip and canvas HUD name the look and its
editable-node count. Move away, blur the button, or press `Escape` to restore the exact pre-preview appearance; touch
does not hover, so a tap applies directly. Click, `Enter`, or `Space` applies the exact previewed stack as one history
command, including stable procedural seeds, so grain and noise do not jump when the preview becomes editable. One undo
removes the whole look. Audition never changes save state, project data, recovery, exports, Scopes, Navigator, handoff,
or automation output. With Before/After open, Before continues to bypass effects while After includes the audition.

Preset buttons describe how many editable adjustment nodes they append. The effect-stack bypass button also names how
many nodes it will bypass or re-enable. Custom presets can save the active layer's current effect stack and persist
locally. The look preset search box can find presets by name, node count, nested adjustment type, or category, so queries
like Portra, grain, Stylize, or 3 nodes narrow the chip row quickly. Applying a preset creates real effect nodes that
remain editable. Layer Styles preset buttons use the same count-aware tooltip pattern for editable layer-style stacks.
The save-preset buttons also say how many adjustment nodes or Layer Styles will be saved.
Layer Styles stack toggles likewise name how many style effects they bypass or re-enable.
The built-in Layer Styles presets include Gold Foil for editable metallic title/card treatments, and the FX preset
search can find presets by names, style counts, and nested style types such as bevel, shadow, or outer-glow.
The command palette also exposes look presets, layer FX presets, and Type Styles as runnable commands, so searches like
Portra Soft Look, grain, Gold Foil FX, bevel, Poster Type Style, or Display can apply the right preset without visiting
the chip row first. Hidden keyword matching is token-aware, so precise multi-word searches avoid unrelated scattered
matches while still recognizing curated phrases such as css handoff or isolated group mode. Active searches show a
compact best-match strip with the top command, match source, runnable count, and count-prioritized group chips for
scoping the current results. When the palette first opens, recent command chips provide quick reruns with shortcut or
group hints plus a Clear control for resetting that local history, and counted starter chips seed common searches such
as Handoff, Text, Layers, Panels, View, Color, Effects, and Benchmark. Color Picker setup is searchable too: phrases such as sample background, picker merged,
active layer sample, and 5x5 average switch the picker target, source, or sample footprint directly; after sampling,
copy sampled hex, save picked color, and send sample to background swatch surface the Last pick actions. Edit > Copy
Editor Handoff Pack, the clipboard-list button in the top bar, Shift+Cmd+H, or searches such as editor handoff pack
or review workspace document, copies workspace, document, Navigator, layer stack, active layer, selection, and history context
in one report with a section index at the top. If the browser blocks clipboard access, the generated pack opens in a read-only fallback dialog with
Save Text, Copy Again, and selectable text. Edit > Copy Document Status, or
searches such as doc stats handoff, copies the active document's name, save state, size, zoom,
layer structure, and memory estimate for bug reports or project handoff notes. Edit > Copy Active Layer Status, or
searches such as active layer status, copies the selected layer's type, state, geometry, opacity/blend mode, and stack
details. Edit > Copy Selection Status, or searches such as selection bounds handoff, copies the active selection's
canvas size, bounds, feather radius, and weighted coverage.

The Image menu includes histogram-driven one-click corrections:

- Auto Levels.
- Auto Color.
- Auto Contrast.
- Auto White Balance.

These commands append editable Levels or Channel Mixer nodes rather than baking a correction into pixels.

## Selections And Masks

Selection tools edit a document-wide selection mask. Supported selection workflows include:

- Rectangular and elliptical marquee.
- Freehand and polygon lasso.
- Wand/fuzzy select.
- Select all, none, invert, feather, grow, shrink, and border.

Selections can replace, add, subtract, or intersect. Paint/fill and adjustment/filter clipping respect the active selection where the operation supports it.

Layer masks can be added from white, black, or the current selection. Mask edit targets allow painting into the mask instead of directly into layer pixels.

## Painting And Filling

Paint tools operate on the active raster layer or mask edit target.

- Brush and pencil support size, hardness, opacity, flow, spacing, and paint blend mode options.
- Eraser removes alpha.
- Bucket fill uses threshold and sample settings.
- Gradient supports shape, color mode, working color space, dithering, and reverse direction.
- Clone stamp paints sampled pixels (Alt-click to set the source).
- Liquify warps the active raster layer with Push, Grow, Shrink, and Twirl modes plus size and
  force controls (Shift+L); the whole drag is a single undo step.
- Color picker samples colors for foreground/background workflows; the options bar shows Click and Alt-click swatch
  targets with the live foreground/background colors, while the status bar previews the next target swatch before the
  first pick. After sampling, the options bar keeps a Last pick chip with the sampled swatch, target, source, sample
  size, document position, plus copy, save, and send-to-opposite-swatch buttons for the sampled HEX value. The same
  Last pick actions are also available from the Edit menu and command palette after a sample exists. Merged/layer
  source and sample-size controls stay beside the picker target controls, and Layer sampling shows a warning when no
  active raster layer is available or the active raster layer is locked. Use the warning's Use Merged action to return
  to merged-composite sampling immediately.
- The Color panel's Saved section has an Extract palette from image button that median-cut quantizes the current
  composite into eight representative swatches, saved (and persisted) alongside your other saved colors.

Brush size shortcuts:

- [: smaller brush.
- ]: larger brush.
- Shift+[: softer brush.
- Shift+]: harder brush.

Color shortcuts:

- X: swap foreground/background colors.
- D: restore default colors.

The Color panel shows the live foreground/background contrast ratio. Its copy action exports the foreground/background
pair, ratio, and rating for handoff notes. In browsers that support the native EyeDropper API (Chromium), a pipette
button beside the active HEX row samples any pixel on the screen straight into the active foreground/background color. The same copy path is available from Edit > Copy Contrast Summary and
command-palette searches such as copy wcag contrast or ratio handoff. The code action beside it copies CSS variables
and a sample class for the same pair; the active HEX row's code action copies the current foreground/background as a
single CSS custom property, and its paste action accepts copied HEX or CSS-token snippets. Edit > Copy Color CSS Tokens,
Edit > Copy Foreground CSS Token, Edit > Copy Background CSS Token, and command-palette searches such as css color
tokens expose the same handoff path. The save action stores both foreground and background in Saved colors; Edit > Save
Contrast Pair and searches such as save wcag pair use the same palette path. The Saved palette can copy either a HEX
list or numbered CSS variables such as --gimpshop-palette-01 for design-token handoff, and its paste action accepts
copied HEX lists or CSS color-token snippets. Edit > Paste Saved Palette, Edit > Copy Saved Palette,
Edit > Copy Saved Palette CSS Tokens, Edit > Sort Saved Palette by Hue, and searches such as paste palette css,
copy saved hex, saved palette css, or sort saved hue expose the same saved-palette actions. Harmony and Tints & Shades
rows can also copy their colors as numbered CSS tokens before saving them. Recent colors add Edit > Copy Recent Colors,
Edit > Copy Recent Colors CSS Tokens, Edit > Save Recent Colors to Palette, and Edit > Clear Recent Colors, with
searches such as recent css tokens or save recent palette; the Recent header count shows how many session colors are
available out of the 12-color history cap, and the Color dock badge shows saved/recent palette counts at a glance.
Its readable-foreground action
chooses black or white for the foreground, whichever gives stronger contrast against the current background. Edit > Set
Readable Foreground and Edit > Set Readable Background can fix either side of the pair, and command-palette searches
such as wcag contrast fix, readable text color, and readable background color route to the matching action.

## Transform, Crop, And Image Operations

Available transform/image operations include:

- Move and arrow-key style nudge workflows.
- Free transform for active layer edits.
- Crop and crop-to-selection.
- Canvas size and image size dialogs.
- Content-Aware Scale (Image menu): seam-carving resize that preserves the subject while flat areas
  absorb the size change. Open the dialog, set the target width/height (toggle aspect-lock as needed),
  and apply; either axis may grow or shrink. The result is committed as one undoable command.
- Content-Aware Fill (Edit menu): make a selection over the area to remove, then run the command; the
  selection is filled with texture synthesized from the surrounding pixels (PatchMatch). It needs an
  unlocked raster layer plus an active selection that leaves some surrounding pixels to sample from.
- Adaptive Equalize / CLAHE (Image menu): one-click contrast-limited adaptive histogram equalization
  on the active raster layer. It lifts local contrast in flat or hazy images without shifting colour,
  and is undoable like any other edit.
- Smooth Fill / Poisson (Edit menu): select an area, then run the command to reconstruct it as a
  smooth gradient that matches the surrounding pixels. Where Content-Aware Fill copies texture, Smooth
  Fill produces a clean membrane — best for scratches, wires, or objects on a smooth background. It
  needs an unlocked raster layer plus a selection that leaves surrounding pixels as the boundary.
- Dehaze (Image menu): one-click Dark Channel Prior haze removal on the active raster layer. It
  recovers contrast and colour from flat or hazy photos and is undoable like any other edit.
- Match Color to Layer Below (Image menu): re-grades the active raster layer so its colour
  distribution matches the nearest raster layer beneath it (Reinhard lαβ transfer). Useful for making
  a pasted element sit in the same colour world as the background. It needs a raster layer below.
- Surface Blur (Image menu): a bilateral (edge-preserving) blur on the active raster layer. It smooths
  noise and fine texture while keeping strong edges sharp — good for skin smoothing and denoise.
- Pixel Sort (Image menu): a glitch-art effect that sorts horizontal spans of mid-tone pixels by
  brightness, producing melting luminance streaks. Applies to the active raster layer and is undoable.
- Quantize Colors (Image menu): reduces the active raster layer to a 16-colour adaptive palette using
  median-cut (the algorithm GIF encoders use), for a posterized/retro look. Undoable.
- Dither (Floyd–Steinberg) (Image menu): reduces the active raster layer to an adaptive palette with
  error-diffusion dithering, so gradients become a fine stipple rather than hard bands. Undoable.
- Superpixel Mosaic (Image menu): segments the active raster layer into SLIC superpixels and fills each
  region with its average colour, producing an abstract stained-glass look. Undoable.
- Low Poly (Image menu): renders the active raster layer as faceted low-poly art by Delaunay-
  triangulating scattered feature points and flat-filling each triangle. Undoable.
- Ink Sketch / XDoG (Image menu): an extended difference-of-Gaussians stylizer that renders the active
  raster layer as hand-drawn ink/charcoal line art (smooth gradients stay clean, edges become ink). Undoable.
- Denoise / Non-Local Means (Image menu): patch-similarity denoising (integral-image accelerated) that
  cleans noise while preserving texture and edges. Undoable.
- Retinex / MSRCR (Image menu): multi-scale Retinex with colour restoration lifts shadow detail and
  neutralises colour casts on the active raster layer. Undoable.
- Edge-Preserving Smooth / Anisotropic (Image menu): Perona–Malik anisotropic diffusion smooths flat
  regions while keeping edges crisp. Undoable.
- Stipple (Image menu): weighted Voronoi / Lloyd-relaxed stippling renders the active raster layer as
  evenly spaced pen-and-ink dots, denser in darker areas. Undoable.
- Painterly / Anisotropic Kuwahara (Image menu): a structure-following Kuwahara filter gives an organic
  oil-paint look whose brush regions bend around contours. Undoable.
- CMYK Halftone (Image menu): four rotated process-colour dot screens composite to an authentic
  offset-print / comic rosette. Undoable.
- Canny Edges (Image menu): the textbook edge detector (Gaussian → Sobel → non-maximum suppression →
  hysteresis) renders crisp, connected, single-pixel contours. Undoable.
- Normal Map (Image menu): treats luminance as a height field and packs Sobel slopes into a tangent-space
  normal map for bump/relief lighting. Undoable.
- Total Variation Denoise (Image menu): the ROF variational denoiser (Chambolle projection) removes noise
  while keeping edges sharp, flattening regions for a clean near-cartoon finish. Undoable.
- Crosshatch Sketch (Image menu): tonal pen-and-ink crosshatching builds shade from the density of
  overlaid hatch line sets at classic engraving angles. Undoable.
- Median Filter (Image menu): the classic order-statistic rank filter deletes salt-and-pepper / impulse
  noise (dust, hot pixels) while preserving edges. Undoable.
- Pixel Art (Image menu): box-downscales the active raster layer to a small grid, reduces it to an adaptive
  palette (median-cut), and nearest-neighbour upscales it for a crisp retro low-resolution look. Undoable.
- Equalize (Image menu): global per-channel histogram equalization remaps tones through the CDF to maximise
  contrast (the standard GIMP/Photoshop Equalize, distinct from the local CLAHE). Undoable.
- Flip horizontal/vertical.
- Rotate 90 degrees clockwise/counter-clockwise where enabled.
- Flatten image.

Destructive operations should appear in history so they can be undone.

## Workspace And Panels

The Essentials right dock is a keyboard-accessible **Focus Dock** with four always-visible destinations: Layers,
Inspector, History, and Color. Click a tab or focus one and use the arrow keys
to switch; only the selected panel is visible, and it gets an independent scroll area for the full remaining dock
height. Panel searches and drafts stay mounted while switching tabs. Pro retains the traditional vertical accordion
and adds Automation, Scopes, and Navigator after the four core panels.

Drag the divider beside the dock to resize it, double-click the divider to reset its width, or use arrow keys on the
divider for keyboard resizing. Dock visibility and width are shared between workspaces. The selected Essentials tab
and Pro's collapsed/expanded accordion state persist independently, so switching workspaces restores the exact panel
context used in each without touching the document. Automation starts collapsed and persists with the rest of the Pro
panel layout.

In Essentials, Window > Open/Focus Layers, Inspector, History, or Color selects that Focus Dock tab and restores the dock
if it was hidden. Collapse All Panels and Expand All Panels remain registered for command compatibility but explain
that one focused panel always stays open. In Pro, those bulk commands collapse or expand the store-backed accordion,
and Window > Focus commands expand one panel while collapsing the other visible panels. Option-clicking a Pro panel
header performs the same focus gesture. Choosing a Scopes or Navigator show/focus command while Essentials is active
first switches to Pro, then reveals the requested panel.

Window > Copy Workspace Summary exports the current experience, dock visibility and width, the selected Focus Dock
panel in Essentials or expanded/collapsed/focused accordion state in Pro, reset drift, rulers, guides, pixel grid, and
performance HUD state. Window > Reset Workspace restores Layers as the Essentials Focus Dock destination without
rewriting the preserved Pro accordion; in Pro it restores all accordion defaults, including collapsed Scopes and
Navigator. Neither reset changes the Essentials/Pro choice, document, layers, or history. Searches such as
`focused panel handoff` or `reset drift handoff` surface the workspace summary.

**Ruler guides and snapping.** Drag from the top ruler to create a horizontal guide or from the left ruler to create
a vertical guide. With the Move tool active, drag an existing guide to reposition it; drag it outside the document to
remove it. A focused guide can be nudged with the arrow keys, by 10 px with Shift+arrow, or removed with Delete or
Backspace. View > New Guide opens an exact X/Y position dialog and keeps the dialog open with clear feedback for
duplicate or out-of-bounds positions. View > Show/Hide Guides toggles the overlay
(`Cmd+;`), and View > Clear Guides removes all guides as one undoable action. Layer edges and centers snap to guides
within six screen pixels while moving (using the displayed bounds for rotated layers); hold Alt during the drag to bypass snapping. Guides are saved in `.gimpshop`
projects and follow image scale, content-aware scale, crop, canvas resize, flip, and 90-degree rotation operations.

**Appearance (theme and accent).** Edit > Preferences has an Appearance section to switch between the Dark and Light
themes and to pick an accent color (eight curated presets plus a custom color picker). View > Switch to Light/Dark
Theme toggles the theme directly. Your choice is saved locally and applied before the app paints, so there is no flash
on reload; the canvas backdrop follows the theme too.

**Zen mode.** Press F (or use View > Zen Mode) to hide all chrome — menu bar, tool options, toolbar, panels, and
status bar — for a full-bleed, distraction-free canvas. A brief hint shows how to leave; press F again, press Esc, or
click the exit button in the top-right corner to restore the workspace.

History search matches both command labels and command kinds. Use the counted quick filters for Transform, Layer,
Selection, Mask, Brush, Fill, Adjust, and File to narrow long edit timelines without typing; Clear resets the active
search and kind filter together. The Memory stat includes a retained-history usage bar and percent-of-limit tooltip,
and the History dock badge repeats that percentage in its tooltip so large snapshot-heavy edits show their undo budget pressure at a glance. The Copy action exports the current undo/redo counts, retained history memory with the same percent-of-limit readout, next
undo/redo targets, source document name, and semantic timeline rows for bug reports or project handoff notes. When search or a kind filter
is active, the panel Copy action exports the visible filtered rows and marks the scope in the copied text. The full
timeline copy path is available from Edit > Copy History Summary and command-palette searches such as
`history handoff` or `undo timeline`.

## Shortcuts

General:

- Cmd+K: open the Essentials command center or Pro command palette to run a suggested action or fuzzy-search any menu command, adjustment, filter, preset, or tool.
- Shift+Cmd+P: leave the editor for the Project Hub (open tabs are preserved). Also **Window ▸ Project Hub**.
- ? or F1: open the searchable keyboard-shortcuts cheat-sheet from anywhere. It now includes **Project Hub**
  and **Cull Mode** sections alongside the editor shortcuts.
- Shift while dragging with the Move tool constrains movement to a single axis.

While the **Project Hub** is open the document/editor shortcuts are suspended so hub typing and navigation stay
predictable; only the always-safe global keys still fire — **Cmd+K**, **Cmd+N**, **Shift+Cmd+P**, and **?** / **F1**.
The editor shortcuts below apply once you are back in the editor with a document open.

In search results, tap or click a row's star to pin it, use the footer **Pin** control for the active result, or press Option+S; pinned commands appear in the Pro palette's Favorites row.

File and edit:

- Cmd+N: new document.
- Cmd+O: open.
- Cmd+S: save project.
- Shift+Cmd+E: export.
- Cmd+X: cut pixels.
- Cmd+C: copy composite.
- Cmd+V: paste or place image.
- Shift+Cmd+H: copy editor handoff pack.
- Cmd+Z: undo.
- Shift+Cmd+Z: redo.
- Ctrl+Y: redo alternate.

Selection:

- Cmd+A: select all.
- Cmd+D: select none.
- Shift+Cmd+I: invert selection.

Layer:

- Shift+Cmd+N: new layer.
- Cmd+J: duplicate layer.
- Cmd+G: group layer.
- Cmd+E: merge down.
- 1 through 9 set the active layer's opacity to 10-90 percent; 0 sets 100 percent.

View:

- Cmd+0: fit to window.
- Cmd+1: actual size.
- Cmd++: zoom in.
- Cmd+-: zoom out.
- Cmd+R: show or hide rulers.
- Cmd+;: show or hide guides.
- Cmd+': show or hide pixel grid.
- Y: toggle the Before/After effects split.
- Hold `\`: peek at the full Before-effects view; release to restore.
- F: toggle zen (distraction-free) mode; Esc exits it.

Tools:

- V: Move.
- Cmd+T: Transform.
- M: Marquee, repeated press cycles shape.
- L: Lasso.
- W: Wand.
- C: Crop.
- B: Brush.
- N: Pencil.
- E: Eraser.
- G: Gradient.
- Shift+G: Bucket.
- S: Clone.
- Shift+L: Liquify.
- T: Text.
- I: Color picker.
- Z: Zoom.
- H: Hand.

Shortcuts intentionally do not fire while typing in text fields, number inputs, selects, or editable text areas.

## Scopes And Performance

The Scopes panel is disclosed in the Pro right dock and reads the composited image live. Selecting its show/focus
command while Essentials is active switches to Pro and reveals it. Its dock badge shows that three live scopes are
available when a document is open:

- Waveform: luminance per image column, for exposure and contrast.
- RGB Parade: red, green, and blue waveforms side by side, for color casts and white balance.
- Vectorscope: chroma plotted as hue (angle) and saturation (radius), with primary/secondary targets.

The panel starts collapsed and only samples the GPU while it is open. When a scope is drawn, the readout below it
shows the composite sample size and rendered scope resolution used for that view, and the copy action exports the
same scope sample summary for handoff notes. Command-palette searches such as vectorscope panel focus the Scopes
panel.

The Navigator panel shows a minimap of the composite with a rectangle marking the visible area, and its dock badge
shows the current visible-coverage percentage when a document is open.
Click or drag inside it to recenter the view — useful when zoomed in on a large document. It also
includes zoom out, zoom in, Fit, 100%, Fit Selection, Fit Layer, and compact document/visible-span
readouts, including visible coverage percentage, so navigation work can stay in the dock. Its Copy action exports the
document name, document size, canvas viewport, zoom, visible document range, visible coverage, and pan for handoff notes. View > Copy Navigator View Summary,
View > Fit Selection, View > Fit Active Layer,
command-palette searches such as zoom to selection, fit layer bounds, or viewport coverage, and Fit layer in view from
the Layers panel context menu use the same target-fit behavior. Like Scopes, it samples the GPU only
while open. Command-palette searches such as minimap panel focus the Navigator panel. The status-bar zoom tooltip
also includes the same visible coverage percentage when a document is open.

Scopes, Navigator, composite snapshots, and copied handoff data continue to inspect the canonical **After** composite
while the on-canvas effects comparison is active.

View ▸ Show Performance HUD opens an opt-in overlay with live frame timing, document size, layer
count, and estimated memory. Its Run benchmark button measures true sustained composite throughput
(a `gl.finish()`-synchronized loop) and reports average milliseconds per frame, implied FPS, measured frame count,
and total benchmark duration. Command-palette searches such as `run benchmark` or `fps overlay` open the HUD. After a
benchmark runs, the copy action exports the same result block for review notes.

## Saving And Exporting

Use Save Project for the native .gimpshop format. It is a zip-based project package with a JSON manifest plus layer, mask, and selection assets. Use this format when you need to preserve layers, masks, effects, styles, text metadata, and ruler guides.

Use Export for flattened output formats:

- PNG for lossless transparency.
- JPEG for smaller photographic output with a matte.
- WebP for modern compressed output.

Use Quick Export PNG when you want the fastest flattened PNG output.

Save, Export, Quick Export, Copy Composite, Stamp Visible, Flatten, and recovery snapshots always use the canonical
**After** result. The temporary Before-effects side and divider are never written into a project or flattened output.

**Automatic session recovery.** While you have unsaved changes, the editor autosaves a private snapshot of the whole
project to your browser's local storage a couple of seconds after you pause editing. If a tab crashes or is closed by
accident, the next time you open the editor it offers to Restore your previous session (or Discard it). Saving a
project clears the recovery snapshot; it is never uploaded anywhere and stays on your device. This is a safety net, not
a replacement for Save Project — export or save your work to keep it permanently.
