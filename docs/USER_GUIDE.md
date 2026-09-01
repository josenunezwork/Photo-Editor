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

<sub>Layer-scope PNG · transparent 474 × 152 crop · click for full resolution</sub>

**File > Export for Web** opens the live export workspace. This example uses **Layer** scope, so the 1600 × 1000
document becomes a transparent 474 × 152 output cropped to the editable text layer. For TIFF output the workspace
also offers a **Bit depth** choice: 16-bit deep color is available when the editor runs on the float compositing
pipeline, and it exports at the native document size.

## Essentials And Pro Workspaces

GIMPshop Web has two workspace experiences over the same editor:

- **Essentials** keeps Move, Free Transform, Marquee, Crop, Brush, Eraser, Bucket Fill, Gradient, Text, Color Picker,
  Zoom, and Hand directly on the toolbar. Lasso, Magnetic Lasso, Magic Wand, Pencil, Clone, Healing Brush,
  Dodge / Burn, Sponge, Blur / Sharpen, Smudge, Liquify, Pen, and Shape remain available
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

## Quick local cutouts

For a fast starting selection, open **Select** and choose **Subject**, **Background**, or **Sky**. The review dialog labels the last candidate **Sky (Experimental)**. The local model runs in the browser and first shows a checkerboard-backed blue overlay; inspect it, then choose **Use Selection** to create the same editable selection used by every other tool. Nothing changes until that explicit choice, and Cancel or Escape discards the temporary result. Sky is an experimental local estimate, so refine its edges before relying on it.

With a reviewed Subject selection and an unlocked pixel layer active, choose **Remove Background…** in the review dialog. A distinct confirmation creates a reversible layer mask from the current selection—your original pixels remain intact and **Undo** removes the mask. If the canvas, document, layer, or selection changed while you were reviewing, the action safely asks you to generate a fresh candidate instead.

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

GIMPshop Web opens into the **Project Hub** — a full-screen home for your projects, recent files, review
items, and ways to start something new. The editor is a space you *enter* by opening a document and *leave* again;
your open tabs are preserved the whole time, so returning to the hub never closes or discards work.

**Landing.** Every boot lands on the hub — a fresh browser profile, a recovered session, and a signed-in
hosted build alike. The section you land on adapts to what you have: if you already have projects, the hub
opens on **Projects**; a profile with no projects yet opens on **Start** so the fastest way to begin is
front and centre. (On a first-run profile that means the layered sample stays one click away, exactly as
before.) If the previous session left unsaved tabs, the **Restore previous tabs?** prompt appears over the
hub; choosing to restore brings those tabs back **and** takes you straight into the editor, while dismissing
it keeps you on the hub.

**The four sections.** A left navigation rail (a segmented row on narrow screens) switches between:

- **Projects** — every project and every document inside it. This is the same full-content project view
  described under **Projects** below; it now lives here as a section of the hub rather than as a separate
  overlay.
- **Recents** — your recent files as thumbnail cards, described under **Recents** below.
- **Start** — how to begin: New, Open, and Import tiles, the guided sample tours, quick canvas, paste, and
  the canvas presets. This is where the old Home start choices moved.
- **Review** — a read-only **Waiting on You** inbox for Jobs that need attention and parked Agent Run
  assignments. Its actions route you to Jobs or Agent Run, where the decision still happens; deferred Agent
  Run decisions and repair offers are not included yet.

A slim header above the sections keeps three quick actions in reach — **New** (opens the size/DPI/fill setup),
**Open** (an image or `.gimpshop` project from disk), and **Import** (every supported image in a folder). These
appear on **Projects**, **Recents**, and **Review**; they are hidden on **Start**, whose large tiles *are* those same actions,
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

- Direct image open, place, and folder ingest currently support browser-decoded PNG, JPEG, and WebP.
  Camera RAW containers such as CR2, NEF, ARW, and DNG remain unsupported. A decoder was technically
  qualified, but it is not included in the app until its modified LibRaw binary has a
  distribution-cleared corresponding-source build. Direct **Open** or **Place as Layer…** cannot import
  these files; project file and folder controls reject or ignore them before ingest. The app does not
  silently open an embedded JPEG while claiming the RAW itself was decoded.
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
- **Standing Project Brief** — a device-only disclosure for an Objective, details to Keep, positively phrased
  Constraints, and visible Success Checks. Valid edits autosave; unsafe, over-cap, path-like, credential-like, or
  negatively phrased text stays visible for correction and is not saved or handed off. **Brief the Agent** copies
  the screened block into the ordinary visible Agent Run goal without starting a run. If Agent Run is busy or an
  older brief is already waiting, the draft enters its local FIFO inbox instead of replacing or overtaking it. The
  adjacent **Settled Decisions** ledger
  records up to 24 manual **Kept** or **Undone** notes, newest first; it does not learn preferences or re-rank work.
- **Notes** — a collapsible plain-text area at the bottom, autosaved about half a second after you stop typing and
  capped at 10,000 characters (a counter appears as you approach the cap). It starts **collapsed** on a project with
  no notes yet and **expanded** when the project already has notes, so an empty notes field never pushes the
  documents down.

The standing brief and decision ledger remain in this browser's Library storage. They enter Agent Run only through
the explicit **Brief the Agent** gesture as visible, editable, unsent goal text; that text leaves the device only
after you approve the run's exact preview under the ordinary Agent Run consent. Publishing or queueing the draft
starts nothing and grants no edit, file, network, project-batch, or provider authority. When the active document has
an exact session link to this project, the direct handoff reveals Agent Run; otherwise the Hub stays visible and asks
you to open a document from the project rather than guessing ownership by title. There is no automatic inheritance.

**Honest, local analytics.** Every number in the analytics strip is computed on your device from data the app
already stores — the project's document list, each snapshot's stored byte estimate, and the document revision
captured when each document was added. None of it is telemetry, nothing is aggregated on a server, and the
analytics counters are **never uploaded**, even for a project you have opted into Cloud backup.

### Adding files to a project

You can fill a project with a whole shoot at once, and doing so **never opens a document tab** — every file
lands as a project document, the editor stays where it is, and the GPU compositor is not touched. There are
three ways to add:

PNG, JPEG, and WebP are accepted; project pickers and folder scans do not admit camera RAW until a
distribution-cleared decoder ships.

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
current state as a point-in-time version you can return to later. The normal capture is **editable**: it retains
the raster-layer sources and declared masks as well as the rendered composite. If that capture cannot fit the
transient or durable Library budget but a rendered capture can, GIMPshop Web offers **Save Flattened Snapshot**;
it never downgrades automatically. Confirming that fallback saves one rendered layer, so the original layers,
masks, and effects are no longer separately editable in that snapshot.

Versions are **stored on this device only** — they are history-class data and are **never uploaded**, even for a
Cloud-backed project. Each document keeps **up to five** versions; saving a sixth evicts the oldest. If a snapshot
header or required editable tile is corrupt or missing, opening stops with an error instead of pretending the
document is editable or silently flattening it.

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

**Export project…** (in the project detail header) writes a bounded portable **`.gimpshoproj`** file you can move
between devices or browsers with no account and no cloud. It contains the project's metadata (name, notes, color
tag, timestamps, and per-document metadata **including each document's rating and flag**), a full-fidelity
`.gimpshop` archive for each readable snapshot document, and original bytes for readable File-backed documents.
The result dialog identifies every included and skipped document before you continue. Standing project briefs and
settled decisions are deliberately excluded from the portable archive.

This is a portable transfer, not an unconditional complete-backup guarantee. Remote-only and unreadable documents
are skipped with reasons; per-document **version history** stays local by design. Archive parsing and writing are
bounded to 512 project documents, 512 MiB compressed, 4,096 entries, 512 MiB per expanded entry, and 1 GiB total expanded data. If a
readable document would breach an archive limit, export fails rather than silently omitting it.

To import, open or drag-and-drop a `.gimpshoproj` file the same way you open an image. It is brought into the
Library as a **fresh Local project** (its name de-collided with a " (2)" suffix if one already matches), and
the hub jumps to the imported project — importing a project **never opens a document tab**. Because a local
project can include readable File-backed originals while Cloud backup cannot, a `.gimpshoproj` archive can cover
different material than Cloud backup. Neither is a strict superset: portable transfer can skip unreadable or
remote-only documents, while Cloud backup has its own snapshot-only and per-object limits.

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
undo history, crash-recovery data, standing project briefs, settled decisions, and file handles are never included
in Cloud backup. A brief can leave only as approved Agent Run goal text under the separate consent described above.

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
- **Add current document** — capture the document you are editing into the project. The capture stores an
  editable local snapshot of its layers and masks (plus a small thumbnail) when it fits the Library budget,
  so the project can reopen it even if the original file is gone. If only the rendered image fits, the app
  asks before saving an explicitly labelled flattened fallback.
- **Open** a project document in a new tab. Snapshot-backed documents reopen from their stored snapshot;
  file-handle-backed documents (Chromium) reopen the original file after a read-permission re-grant.
  Opening a document uses a live tab, so the 24-live-document limit applies — the panel tells you when
  the limit is reached so you can close a tab first.
- **Remove** a document from a project (deleting its stored snapshot; a linked original file stays on your
  device), **Rename** a project, or **Delete** a project.
- **Export all documents** — download every document in the project as its own PNG. Colliding names are
  de-duplicated with ` (2)`, ` (3)` suffixes, and a summary reports how many exported and how many could
  not be read.

Local projects do not have a fixed document-count quota, but they are still bounded by the Library metadata,
per-snapshot, aggregate storage, and browser quota checks; only 24 documents can be live at once, and portable
project archives accept at most 512 document entries. By default all project data — metadata, thumbnails, snapshots, and
any captured file handles — stays in this browser on this device and is never uploaded. The single exception is a
project you personally opt into **Cloud backup** in a hosted build (see **Cloud backup** above): that uploads the
project's metadata and its snapshot documents only. Captured file handles, analytics counters, recents, and
undo/recovery data are never uploaded even then.

### Agent Run

Use **Agent Run** for one active document when you want a bounded assisted loop,
not unattended automation. The default standalone/offline and hosted builds ship
the full workspace with the deterministic on-device **Local planner** available;
that source needs no account, API key, companion, or network request. A signed-in
hosted build can also offer **Gemini (hosted service)** when its owner has enabled
the service. The separate `agentic` artifact can offer **OpenAI (your API key)**
and **Gemini (your API key)** after you store a key locally, select that source,
arm the run, and approve its exact preview. Only that artifact's build-time CSP
permits the OpenAI and Google provider origins; the direct browser transports are
compiled out of standalone and hosted builds.

The same-device **Gemini (companion)** remains local-development-only. It uses the
fixed `gemini-3.6-flash` / `agentic-reasoning-v1` medium-thinking, Keychain-backed
route, so that path does not ask you to paste a key into the browser or terminal.
**Agent Run V2** is the visible product surface on the validated `agent-run-v1`
wire protocol. Start the companion with:

    ~/.config/ai-keys/run.zsh npm run automation:agent-companion

Enter one concrete outcome, choose **Prepare Exact Preview**, and inspect it before
running. With **Local planner**, the goal, preview, observations, and proposals stay
on this device. With a provider source, read the recipient-specific transfer
disclosure and check consent first. That disclosed transfer is the shown goal,
exact reviewed preview, privacy-safe document observation, bounded receipts, and—
only after an inspection—up to four recent pixel-derived numeric results. It never
includes a general editor-command list, raw reasoning, raw model output, file
paths, local IDs, or a credential.

A standard Interactive S run grants at most 20 UI turns, four mutations, and 12
visual observations. An approved plan shows its own exact allowance, still within
the protocol ceilings of 32 turns, eight mutations, and 24 visual observations;
the retained journal is capped at 48 entries. A provider turn may make one initial
request plus one same-turn correction, so the overall request ceiling is twice the
active turn grant. Each request is capped at 4,096 output tokens. **Stop** cancels
waiting and prevents new actions, but cannot
retract material already sent. **Clear Run** leaves any applied edit in place;
use normal **Undo** if you want to undo it.

**Add optional local reference descriptions.** After the primary preview action,
open **Local Reference Descriptions** to describe a prepared preview, a local
Library thumbnail, PNG/JPEG/WebP files you choose or drop, or the closed outcome
numbers from a finished run. Attachment pixels stay on this device; a separately
prepared active-document preview follows its existing image consent. The card shows a
plain-language summary and **Show Exact Goal Text** for the complete bounded
description. Nothing new enters the request until you choose **Add This
Description to My Goal**; that gesture appends the visible text without replacing
or truncating what you wrote. You can edit or delete it in the goal field like
any other text. Adding it invalidates an existing preview and consent, so prepare
and review a fresh exact preview before running.

The live ledger allows at most four references, 8 MiB of encoded source, and 8
MiB of full decoded RGBA accounting. A refusal keeps every earlier reference.
Library versions are not available; Library document choices use their stored
local thumbnail, which is at most 192 px on its longest edge. Finished outcomes
copy only closed assertion numbers from the earlier run—not its goal, receipt,
tool names, or pixels. At review, Agent Run says how many local references exist,
how many locally generated descriptions remain in the goal, that those goal
descriptions travel like text you type when a provider is selected, and that an
active-document preview has its own separate image consent.

**Project-scope handoff status.** Project Hub selections do not currently
transfer into Agent Run. The Agent-side project-scope pill and recipe-project
default exist behind an internal optional handoff that no current product
surface supplies, so neither is visible yet. Continue reviewing and choosing
targets in **Automate Project**; Agent Run does not carry, narrow, or queue a
batch target list.

If a local edit committed but the renderer is unavailable before its visual
check, choose **Prepare Recovery Preview** after the renderer returns. When the
run was not stopped, the recovered exact preview starts a new unchecked review:
you must check fresh consent before a later Gemini turn. If you pressed
**Stop**, or the run aborted, recovery is local-only and terminal. It can help
you inspect the committed edit or decide to use **Undo**, but it cannot resume
the run or send another Gemini request.

For an operator-only real browser check, use the command in
[Automation and LLM Tooling](AUTOMATION.md#opt-in-live-gemini-browser-evaluation).
It is separate from ordinary use of Agent Run. The current hardened check has
passed an active-layer opacity-to-42% case and a whole-raster horizontal-flip
case. Both are isolated, one-turn scenarios that must leave a native undoable
revision and a fresh unchecked review; the flip checks the exact 64 × 48
reviewed PNG, not a zoomed viewport screenshot. Do not treat the synthetic
evaluator, provider/protocol tests, external Gemini review, or these narrow
browser results as a general model or editing-quality guarantee.

Interactive Agent Run itself stays in the tab and is **Not saved to Jobs**. At an
eligible safe boundary, the workspace can save a local recovery checkpoint; a
manual checkpoint or **Park Run & Close** can write that checkpoint to Jobs, but
continuing it restores zero authority and requires a fresh exact preview and
consent. After a run, **Copy Run Receipt** or **Download Run
Receipt** creates a local handoff containing only the bounded model/profile and
budget labels, run state—including in-flight `active`—safe journal fields, and
numeric-inspection summaries. It reports proven mutations separately from
mutation-authority units consumed. It omits the goal, preview/image bytes, local
IDs, paths, provider output/IDs, reasoning, and credentials. It is not a durable
Job, a billing or provider record, proof that a download saved, or permission to
continue a run.

The validated local protocol has 18 canonical tool names: status; whole-image and
rectangle inspection; recipe validation/application; active-layer properties;
adjustments; non-destructive and whole-raster transforms; a same-run revert;
canvas resize; audited portable looks; text; scalar-safe non-destructive effects;
nonspatial selection algebra; compatible layer-stack/style actions; layer-mask
management; and a bounded export request for human review. Those names are not
provider declarations. Each provider turn receives the same fixed, goal-independent
17-function catalog, plus the separate plan declaration on an eligible first turn;
local parsers and policy still decide what can proceed. A provider
`gimpshop.apply_photo_action` call is converted locally to
`gimpshop.apply_recipe`; `gimpshop.validate_recipe` and
`gimpshop.apply_recipe` remain local protocol entries. The generated
[Agent Run capability catalog](../automation-agent-kit/manifest/agent-run-capabilities.json)
is the authoritative discovery aid; it is not a browser bridge or a provider
schema. Inspection is read-only and reports only selected numeric image
measurements. A mutation creates one normal undo step, then Agent Run pauses at a
new exact local preview. Review that preview and give new consent before it can
continue. If you edit the document yourself, change the goal, prepare another
preview, clear, or stop, pending authority and any same-run revert fail safely
rather than applying to the changed document.

The 53 current eligible effects come from the editor registry and accept only
scalar-safe parameters. Text supports closed safe CSS font stacks and explicitly
requested typography such as size, weight, stretch, tracking, line height,
alignment, color, and italic choice. Selection tools can refine an existing
whole-document selection, but cannot locate an object, color, logo, or text.
Layer-stack tools organize compatible layers and built-in style presets without
changing pixel content.

`transform_layer` supports non-destructive active-layer position, rotation,
alignment, centering, fit, and fill geometry. It changes transform metadata, not
raster pixels. **Flip Horizontal** and **Flip Vertical** are the only
checked-local raster pixel transforms. They apply to the whole active unlocked
raster layer, require no active selection, take exact source-and-mask snapshots
under fixed 64 MiB per-snapshot/128 MiB retained-memory caps, add one history
command, and restore Undo/Redo byte-exactly on the current renderer. Each flip
then requires a fresh visual review. Destructive raster/pixel rotation, crop,
merge, mask editing, painting, and other destructive work remain reviewed-local
or manual—not Agent Run actions.

The capability catalog records availability and authority separately. Current
**agent-run** rows with **agent-with-review** authority are ready in Agent Run when
their document and source requirements hold: the Local planner ships by default,
while companion, hosted, and direct-key sources appear only inside their separate
build and readiness gates. Every source still needs local checks, an exact review,
and fresh consent. **Checked-local** is the narrower current whole-raster-flip row
and adds renderer/snapshot proof. **Reviewed-local** means you choose the target
or source and approve the exact preview; **manual-only** means you complete the
action yourself. These labels describe authority, not a claim of Photoshop
equivalence.

If an action has already committed but the renderer becomes unavailable before
the result can be confirmed, Agent Run pauses rather than treating the edit as a
verified preview or sending another turn. It does not automatically undo the
committed edit. Restore the renderer, review the result, and use ordinary
**Undo** if you do not want to keep it; any later provider continuation needs a
fresh exact preview and consent.

Agent Run is not a Python, shell, or Photoshop/PSD-tool environment. It cannot
open files, choose a save or download destination, perform a browser download,
operate projects or queues, run **Jobs**, use generic browser automation, create
provider-selected masks/selections, or execute spatial edits. Its bounded export
tool can only request a local raster-export declaration for human review; it cannot
encode, mint authority, or prove that a file reached disk.
For “remove all red logos or text from the background” and other exact-region
requests, it goes to the human-owned **Local Region Treatment** workflow before a
Gemini request. You mark regions, choose Content-Aware Fill, Opaque Cover, or
Regional Blur, preview locally, and approve the exact result yourself. Optional
Gemini suggestions remain drafts only; they never invent/select coordinates or
masks, choose treatment, or execute it.

The **Reviewed Procedure** tab beside **Interactive Run** is for a human-authored or
otherwise reviewed `agent-procedure-v1` or `agent-procedure-v2` JSON procedure.
Paste the JSON or choose one `.json` file; the app dispatches on that exact
literal version and audits it locally without converting either format. Inspect
the audit, check the acknowledgement, and select **Prepare Local Preview**. The
workspace accepts no more than four mutations, regardless of either parser's
wider 32-step/16-mutation structural limit.

V1 shows normalized steps, canonical arguments, whether each step changes the
document, and whether an active-layer target will be rebound locally at
execution. V2 starts with only three tools: local status, bounded image
inspection, and role-targeted layer properties. It shows each symbolic role with
opaque `candidate-N` choices. Select every layer yourself and choose **Confirm
Role Bindings**; similar or duplicate layer names are only reviewer labels and
are never used to auto-match a role. Each role needs a distinct compatible,
unlocked candidate. The candidate token is not a layer ID or handle, and the
procedure, audit, checkpoint, and receipt retain the symbolic role rather than
local identity.

After reviewing the exact local preview, choose **Run Until Next Review**. A
committed mutation is a native local editor command: it must match the same
in-memory document object and advance its revision by exactly one. V2 also
requires the same local object epoch, private binding generation, and every
bound layer's identity/type/lock state to remain current. The closed local
operation keeps raw bindings and its transient handle private; the visible result
is identity-free. It can create a next capability only after it privately proves
a committed native edit, so a failed, cancelled, malformed, or no-op attempt
cannot continue the procedure. V2 pauses after one mutation at a fresh exact
local preview. Review it, then choose **Keep Result &
Continue Procedure** to create the required local witness for that exact
procedure, binding, revision, and next step. This checkpoint is proof of the
edit, not permission to run another mutation: every next V2 edit needs its own
preview and review. Use normal **Undo** or **Redo** to inspect or reverse the
edit. If the renderer or preview capture fails after a commit, choose **Prepare
Recovery Preview**; continuation stays blocked until the retained checkpoint can
be shown on the same document and revision. If a document edit, history action,
or layer replacement makes V2 stale, choose **Rebind Layer Roles**, select every
role again, confirm, and prepare a new preview; the app does not guess a
replacement layer.

This is local, in-tab work only: it is not saved to **Jobs** or the Library and
does not survive a reload. It sends no V2 procedure data to Gemini or the
companion and makes no provider request. It has no Python, shell, filesystem,
direct-store, PSD/import-export, project/batch, generic browser-automation, or
general scripting authority, and it cannot execute a spatial/photo treatment.
The Gemini and Reviewed Procedure tabs cannot run simultaneously. The import
rejects unknown, authority-bearing, spatial, and unsafe/context-dependent photo
actions rather than treating JSON as a script. Stop is cooperative; an edit that
already committed remains local and undoable. Document/revision/epoch drift, bad
review data, cancellation, and uncertain outcomes stop safely or require
attention. See [ADR 0005](adr/0005-reviewed-agent-procedures.md) for V1 and
[ADR 0006](adr/0006-reviewed-procedure-v2-symbolic-authority.md) for V2.

The provider-free mounted V2 browser suite independently passed 4/4 in 31.0
seconds. It covered rejected duplicate/locked/incompatible/forged bindings with
tab retention, checkpoint-reviewed exact mutations with Undo staleness, 720
CSS-pixel/CDP 200% keyboard/overflow/privacy behavior, and a genuine 360
CSS-pixel drawer pointer center-hit plus normal click. It asserted zero
companion/nonlocal requests and a clean console; typecheck was green. This local
browser proof is separate from all Gemini/live-provider evidence.

**Procedure V3** accepts only the literal `agent-procedure-v3` format. It first
compiles the closed, bounded inspection, assertion, conditional, and static
target-set iteration forms into a local audit. Bind every symbolic role to an
exact current layer, then follow the review policy shown by that audit.

The Procedure M default remains review after every mutation and admits at most
four mutations: choose **Prepare Exact Preview**, inspect it, then run until the
next review. This path has no schedule control. Only a V3 import that asks for
checked-local milestones and whose compiled calls qualify shows **Approve
Procedure M Schedule**. That separate approval permits preparation of an exact
preview; it does not itself run anything. The reviewed preview mints a one-use
local activation for that exact source, binding, checkpoint, cursor, document,
revision, epoch, generation, and preview. Running consumes it, so prepare and
review a fresh exact preview before a later milestone.

The qualifying milestone path allows at most 16 mutations in one procedure and
at most four checked-local mutations in one approved milestone span. Each
mutation is checkpointed. At the milestone boundary, after a trailing read or
postcondition, or when a document, History, checkpoint, or publication witness
becomes stale, the workspace stops for exact local review. Keep or revert the
settled result as the workspace directs; if a settlement is uncertain, use its
recovery preview or native **Revert** path rather than treating the result as
accepted. Final human review is always required.

Procedure M is local, in-tab work only and is not saved across a reload. It does
not contact Gemini or the companion, create **Jobs** or Library records, export
files, run browser automation, access files/shell/Python, execute project-scale
work, or choose/execute spatial or regional treatment. The approved schedule is
not a provider plan or reusable authority for a changed import, binding,
document, revision, checkpoint, or preview. See [ADR 0007](adr/0007-adaptive-project-analysis-and-procedure-v3-foundation.md)
and [ADR 0008](adr/0008-graduated-agent-authority.md).

### Local Review Tools For Agent Work

These tools help you review local work; they do not enable or select a provider route on their own, and none sends pixels to a provider on its own.

**Make a local segmentation candidate.** In **Local Region Treatment**, first choose **Load Source Locally**. In **Local Segmentation Mask**, choose a candidate type, choose **Generate Candidate**, review its overlay, then choose **Use This Mask** only if it is appropriate. The bundled same-origin LiteRT model runs in your browser. It sends no source pixels, model inputs, logits, candidate, or mask to a provider. If it cannot make a useful candidate, continue with the manual rectangle workflow.

For **Background**, choose **Regional Blur** before accepting the candidate. Only that accepted Background handle can enter Regional Blur V4: it retains the reviewed subject mask and applies its complement only for that blur. It cannot choose Content-Aware Fill or Opaque Cover and it never becomes a reusable general selection. The V4 receipt records the stored-subject/applied-complement provenance without mask bytes. Regional Blur remains cosmetic, not secure redaction. Any changed source, treatment, or document state means make and review a new candidate.

The local model is about 16.4 MB. The shipped LiteRT set contains compat and default runtime pairs; the browser selects one, so a device's first use transfers roughly 26 MB raw for the selected loader/runtime plus model, while the full static set—including both JavaScript loaders and the notice—is 35,621,077 bytes (about 35.6 MB). The browser may download/cache those same-origin assets on first use, subject to its own storage and cache policy. This is local inference rather than a provider image request; it is not a promise that a candidate will be accurate for your image. Model source, SHA-256, and license attribution are in [`src/assets/models/README.md`](../src/assets/models/README.md).

**Compare opacity before changing a layer.** **Compare Local Opacity Candidates** currently renders two to six disposable thumbnails for the active layer's opacity only. Choose one, then choose **Apply Selected**. A suggested order, when shown, is only advice. Applying runs one new reversible, revision-checked active-layer-opacity command; closing/discarding the comparison changes nothing.

**Prepare output or an embedded document copy.** In **Output Review**, declare the export settings and one to eight files, choose **Prepare Local Export Review**, approve the local encoding, inspect every prepared artifact, then choose **Request Browser Download** once for that bounded set. The one-use approval is tied to the current document state. Your browser chooses the destination, and GIMPshop Web cannot confirm the files were persisted; do not expect an uncertain browser request to retry automatically. To combine work from tabs, use **Place Embedded Document Copy**: choose the source tab, review the local source preview and target, then place it. This embeds a reversible copy in the target; it does not retain a path, handle, or live link to the source tab.

**Reuse a reviewed Procedure V3 source.** The **Procedure Skill Library** can save a local, versioned procedure source and declared scalar parameters. Loading a version creates a fresh source for the ordinary binding, preview, and review process—it does not run it. A completed, human-accepted skill run records a privacy-safe outcome example with that immutable skill version's lineage; incomplete, uncertain, reverted, or unaccepted runs do not. Exporting source is a handoff, not an execution grant. Deleting a local version also removes its derived local outcome examples.

**Reuse a saved skill from Full Project.** With a typed goal, **Full Project Request** can rank up to three verified local skills. Select one yourself before requesting parameter advice. The companion receives the goal and an anonymous structural summary of bounded scalar slots—not the skill source/name, roles, image, preview, document identity, binding, consent, or authority. Review the suggested scalar assignments, then choose **Load for Fresh Reviewed Procedure**. That one-use handoff starts from fresh V3 admission; bind roles, acknowledge a qualifying schedule if present, and prepare/review a new exact preview before anything can run.

**Understand saved Agent Run state.** At an eligible safe boundary, Agent Run automatically saves a compare-and-swap-protected local recovery checkpoint; **Save Checkpoint to Jobs** is an optional manual save, and closing the workspace over a live run offers **Park Run & Close**, which writes the same checkpoint first and refuses to close if it cannot. Reloading or closing the tab over a live run prompts first, independent of the document's saved state. An explicit resume restores zero authority; when the run was parked with its goal text retained on this device, that exact sentence is drafted back into the goal box — as a draft only, with a fresh exact preview and fresh consent still required before any edit. After reload, Agent Run rechecks the current document and directs you to the required recovery phase—reopen the source, rebind roles when applicable, or prepare/review a fresh exact preview. If an effect may have settled unclearly, recovery is quarantined for review rather than replayed. The conversation view similarly shows only reviewable local facts, never provider prose or hidden reasoning; an interrupted/restored conversation requires a fresh review segment.

**Use outcome memory and the trust dial cautiously.** Optional Local Outcome Memory stores opt-in, typed outcome classifications rather than your goal text, pixels, names, paths, or provider output. Choosing **Keep Result** records an Agent Run example only for a closed, human-accepted, proven-settled result. It is an advisory local ranking aid. A small, redacted classification-only projection can be offered to the provider only when a separate provider workflow and consent apply; it neither sends image data nor changes authority. The Session Review Trust Dial does not grant trust: **Review Every Change** is the normal setting; **Review At Milestones** needs a locally compiled Procedure M schedule and still limits unchecked spans to four checked-local mutations; **Review Destructive Only** is unavailable. Changing the setting clears pending previews, consent, and unused approvals.

**Browse capability boundaries.** The Capability Gallery puts capabilities in **Available Now**, **Needs Your Input**, or **Not Yet Automated**. Use it to start a bounded goal or open a human-owned local handoff. It is descriptive: a card cannot select a region, a file destination, a source tab, or run an unavailable capability.

For a minimal valid import, replace only the reviewed title or use the exact
local operation below:

    {
      "version": "agent-procedure-v1",
      "title": "Clear Current Selection",
      "steps": [
        {
          "id": "clear-selection",
          "title": "Clear Current Selection",
          "tool": "gimpshop.manage_selection",
          "args": { "operation": "clear" }
        }
      ]
    }

For a minimal V2 import, use a symbolic role rather than a layer name, ID, or
handle. After import, select an eligible `candidate-N` choice for “Artwork” and
confirm the binding before previewing:

    {
      "version": "agent-procedure-v2",
      "title": "Set Artwork Opacity",
      "roles": [
        { "key": "artwork", "label": "Artwork", "accepts": ["raster"] }
      ],
      "steps": [
        {
          "id": "set-opacity",
          "title": "Set Artwork Opacity",
          "tool": "gimpshop.set_layer_properties",
          "args": { "opacityBps": 4200 },
          "target": { "kind": "layer-role", "role": "artwork" }
        }
      ]
    }

### Project batch automation (Pro workspace)

**Pro** here is a workspace presentation, not a paid tier. In Pro, open **AI & Automation** from a saved project's
workflow. Its first screen offers **AI Treatment**, **Full Project Request** (planning only), **Mark Regions
Locally**, and a reusable recipe, and it says that nothing is edited or queued from that screen. The reusable-recipe
lane shows the exact sources, recipe, variables, and reviewed steps before you queue anything; review does not open or
materialize a source. Queueing stores an immutable local job and returns a **Job Receipt**. It does not mean that the
recipe has already edited a document or downloaded an export.

#### Start AI Treatment With A Batch Treatment Scope

In a development build, **Start Batch Treatment** is the primary AI Treatment workflow. Use it to define a bounded treatment from a one-time local view of images already in the current Library project. It does not watch a folder, open original files, start a job, or contact Gemini. Enter a concrete goal, then use the local match rules—flag, rating, orientation, source kind, title literal, and maximum—to make the exact proposed set visible for review. Select one previewable matched image as the **Test Photo** before you confirm.

The local matcher downloads on its first successful use and is then available offline from the browser's runtime cache. If you are offline before opening it once, GIMPshop Web keeps AI Treatment open and offers **Try Batch Treatment Again** or **Back to AI Treatment**. That failed load freezes no scope, contacts no provider, and changes no document or job.

Matching can inspect a project with more than 1,000 images, but the exact frozen selection and later queued batch can contain no more than 1,000 targets. If more than 1,000 images match, narrow the rules or set **Maximum matches** to 1,000 or fewer. The selected-photo review shows 25 targets at a time and can search the selected set by local title; the current Test Photo remains named above the page. Confirming freezes both the exact selected set and its Test Photo. The ordinary target controls cannot then change that set. Choose **Edit Scope** to return to local matching; review and confirm a new scope to freeze it again.

After freeze, AI Treatment shows **Photos to Process** and **Test Photo** in 50-row pages rather than mounting the entire project. Each list announces its visible range and page, and the current Test Photo remains summarized. This keeps treatment-goal typing responsive on the largest admitted scope without changing the frozen targets or approval boundary.

**Match Priority** is only a membership aid when **Maximum matches** is set. For example, choose **Highest rating first** and a maximum of 20 to select the top 20 matching images; after confirmation, the resulting batch still processes in the current project order. The matching screen is local metadata work and makes zero provider requests.

The confirmed Test Photo has two deliberately separate later uses: its bounded preview, together with the separately reviewed goal, can be the sole Gemini planning content only after you inspect it and give separate consent, while its local source is used for the disposable local canary. The remaining selected images are not sent for that planning step. After you approve the reviewed canary, a durable **Jobs** record handles rollout one target at a time and requests fixed new PNG downloads. Originals stay unchanged. Confirm the browser download saved if that matters—neither a receipt nor a download request proves operating-system persistence.

In a local development build, **Gemini Rule Helper** is an optional way to interpret one short metadata-matching sentence. Review the exact normalized sentence shown in the helper, check its consent box, then choose **Interpret Local Rule**. One interpretation attempt can make up to two bounded remote requests if one correction is needed. The helper sends only the sentence you reviewed—no project membership, image, thumbnail, title, path, or other project metadata is attached automatically.

If Gemini returns a supported metadata interpretation, GIMPshop Web strictly revalidates the proposed local rule and shows every predicate, ordering choice, and maximum. Choose **Replace Local Match Rules** to apply it; until then, it changes nothing. Visual or subject-matter criteria stop for human review, unsupported criteria create no rule, and a failed or canceled attempt never auto-selects photos, starts a treatment, or retries. **Current Local Rules** always summarizes the form currently in use; choose **Reset All Local Rules** to return to an unrestricted local match and choose the Test Photo again.

The helper is development-only and its mounted browser proof uses a mocked same-origin companion response. Separately, one fixed sentence-only live metadata-landscape canary was accepted in one provider dispatch with the expected criteria result. Two earlier live attempts failed closed with an invalid DTO. The accepted canary sent no image, project, or document content; it proves only that exact metadata-interpretation route, not general Gemini quality, availability, cost, or deployment behavior.

Batch Treatment Scope accepts a thumbnail only when it is a bounded local PNG, JPEG, or WebP data URL. A URL-looking value stored in imported or damaged Library metadata is treated as unavailable rather than loaded by the browser.

Behind an unchanged local-companion AI Treatment review, `ProjectMissionScopeV1` can travel with the durable local **Jobs** plan as Batch Treatment Scope provenance. It records the exact local criteria, a correlation-only fingerprint, the selected project-order IDs/count, and the previewable Test Photo. It is retained only when that exact target order remains unchanged and the Test Photo is the sole approved canary. The plan attachments, reviewed recipe, source witnesses, and canary evidence—not this scope—remain the authority to run work.

For example, if you review 20 matching photos and choose the third as the Test Photo, the scope is retained only while the final rollout still contains those same 20 photos in project order and the third photo remains the approved canary. Changing the rollout set, using a project teaching image, choosing another Test Photo, importing a plan, or using a Project Intent handoff omits this optional provenance instead of carrying an outdated correlation.

The scope is checked before permission, after the current project reload, and inside the local canary session. After a job is stored, it does not re-run matching to choose targets: the frozen plan attachments and reviewed recipe do that work. Each time you open **Jobs**, it reads one fresh local Library snapshot from IndexedDB solely to revalidate the scope for display. While that read is pending, it shows **Batch Treatment Scope · Checking…**. When the snapshot is available, the redacted summary is current as of that Jobs opening: it shows the selected count, rule types, and representative position, while its correlation markers remain stored locally but hidden. It redacts title-rule text and hides document IDs, names, paths, and the criteria fingerprint. For a scope-bearing job, **Technical Details** also hides the Dedupe Key, Plan Fingerprint, and unverified planner fingerprint; its visible name omits any legacy short plan marker. Newly queued scope-bearing jobs store a marker-free human recipe name. Existing Technical Details remain unchanged for older and non-scope jobs. A failed snapshot read, missing project, version drift, or criteria drift shows generic **Batch Treatment Scope · Unavailable** with no stale details. This display-only check never changes the frozen attachments, reviewed recipe, or other execution authority. Older jobs that never stored a scope show nothing.

Scope provenance is persisted only in this device’s local `gimpshop-automation-jobs` IndexedDB plan. It is not sent to the local companion, Gemini, another provider, hosted/upload services, logs, the clipboard, CSV, a Planning Receipt, or the terminal Jobs report. A title-rule literal is retained only inside that local IndexedDB plan. It is not an approval, permission, execution instruction, or export record. The existing Jobs plan schema (`schemaVersion: 1`), IndexedDB version (3), and 256 KiB (262,144-byte) plan limit remain unchanged; reduce the reviewed target set if a scope-bearing plan is too large to queue. Production operators must roll out a reader for this optional field before enabling a writer; this local work has not deployed it.

Use **Jobs** for the durable local ledger: target progress, source-permission outcomes, skips, export metadata, and a
copyable/downloadable final report. Jobs retain metadata only — never source pixels, output bytes, raw provider
responses, or credentials. Snapshot sources that are available can run; File sources may need permission at run
time; missing/revoked sources are skipped with a reason. A status such as **0 ready · 5 need permission** means the
browser needs local read access to those five on-device File sources when the explicit test or batch starts. It is
not Gemini consent and does not grant a provider access to the originals. A report names processed, skipped, and exported counts,
but downloaded output bytes are not retained. Running and queued work stays in FIFO order. After work has completed
at least one target, Jobs can show an observed serial rate and estimated remaining time; these use attempt time,
exclude queue/pause time, and are estimates rather than a performance promise.

If a queued job has a local not-before floor, **Jobs** shows **Starts no earlier than…** and keeps the job queued until that time. Choose **Start Now** to clear the floor; this makes the job eligible when the local runner next checks, not guaranteed to start immediately. Keep a GIMPshop Web tab open for local Jobs execution. Closing the tab stops it, and a background-throttled tab or sleeping device can resume checks later than the displayed floor. Scheduling never supplies consent: work that needs permission or review remains parked for you.

If local Jobs health needs attention, one shared precedence applies: fatal history, unconfirmed mutation, runner unavailable, runner retrying, then stale snapshot. The launcher shows exactly one matching badge and accessible state. In **Jobs**, grouped fixed guidance appears before the privacy boundary without echoing raw infrastructure errors, and the footer does not claim the runner is ready while health is degraded. Your existing controls and job authority do not change.

When a job has safe **Model Activity**, use **Copy Model Activity** inside that section to copy four deterministic lines: planner, bounded observed activity (or an unavailable notice), frozen recipe, and replay/safety. Receipt-backed planner/route text comes only from a validated local planning receipt. Imported, legacy, rejected, and no-receipt records instead use fixed unverified/unavailable text without echoing unverified provider/model labels or activity. The local descriptive copy leaves out goals, prompts, tool arguments, raw output, response IDs, project/target/job IDs, fingerprints, pixels, and credentials. It cannot change job authority, status, or controls. Success and failure use fixed recovery feedback; on failure, open **Model Activity** and select its safe summary instead.

Browser execution requires Web Locks for cross-tab coordination. If the API is unavailable, project automation is
unavailable rather than running with weaker coordination. A batch runs one target at a time and checkpoints each
completed target. Choose **Pause After Current Target** to let the active target finish at a safe checkpoint; a safe
paused batch resumes only its remaining targets. The durable Resume change is written only after this tab successfully
acquires that Web Lock. If this tab cannot obtain the required Web Lock, its eligible
**Resume** control is disabled with an explanation that applies only to this tab; another tab may have different
runner availability. After a successful **Resume**, Jobs announces the durable returned state and moves focus to that
same job in its new section. **Cancel** also stops cooperatively at a checkpoint and does not
revoke downloads already requested or completed. If a target was dispatched but cannot be classified with certainty,
or a run fails or is interrupted, the job will not replay automatically—review the project and start a new batch.
If all targets already completed and only final report recording was interrupted, Jobs can finish that report from
its durable ledger without reopening a source or rerunning a target.

After a successful queue, the confirmation shows **Current Batch Treatment**, a read-only reflection of the durable
Jobs record with status and target counts. It cannot pause, resume, cancel, recover, or change the run. **View Jobs**
is the primary next action because **Jobs** owns those controls, progress, recovery, and the final report; **Plan
Another Treatment** remains available as the secondary action to start a fresh local review.

The same validated project-batch contract is available to agents through `gimpshop.run_project_batch`,
`window.gimpshopAutomation.runProjectBatch`, the DOM bridge, and the visible Agent Command inbox. The project must
already exist in this browser Library, and an idempotency key is only for retrying the identical request.

#### Adaptive Batch Treatment

Choose **Adaptive Batch Treatment…** from the reusable-recipe plan when you
need the separate, provider-free local opacity workflow. This is a deliberately
narrow writer, not a general project automation mode: select up to 1,000 eligible
targets, choose one **Disposable canary source**, then choose **Configure Local
Envelope** and **Inspect Test Photo Locally**. The workspace measures only the
active layer's opacity and proposes exactly one locally resolved opacity value in
the 1–9,999 basis-point range. It does not send the source, target list, raw
goal, or image to Gemini or another provider.

Review the proposed value, choose **Run Disposable Test**, and inspect the
before/after previews. That transient test has no export and restores its source
tab. Only after its native revision and postcondition are shown should you choose
**Approve & Queue**. The queued local job applies one validated opacity mutation
per target in an isolated transient document. It writes the resolved decision to
the durable ledger before that mutation, verifies the postcondition, then requests
one transparent 1× PNG download with the `-adaptive` suffix. **Jobs** records
progress, decision/verification receipts, and export metadata; it does not retain
source or output bytes. Originals and Library records remain unchanged. A browser
download request is not confirmation that the operating system saved the file.

This path cannot run an arbitrary recipe or alter another layer property, effect,
visibility, mask, region, or spatial treatment. It grants no provider, shell,
filesystem, project-file, or broad project-scale authority. If the local writer,
its exact reviewed envelope, or its execution coordination is unavailable, it
fails closed instead of substituting another batch operation. Its mounted R4
coverage is local evidence for the exact two-target opacity-and-export contract,
not evidence of provider quality, deployment, cost, or hosted execution.

#### AI Treatment

For a project-wide visual treatment, open **AI & Automation** and choose **AI Treatment**, which opens on **Describe the Outcome**. It needs no Before/After pair; choose optional **Match a Before & After** only when you want to teach compatible whole-image color/tone from an Original and Desired Result. In the compose screen, choose **Photos to Process**, then one **Test Photo** with a saved local preview. The selected **Planning Quality** stays collapsed until you choose to change it. **Next Step** only moves focus to the named field or recovery card—it does not prepare, send, test, approve, or queue work. If no selected photo has a saved local preview, use **Return to Project** to reopen and re-add it; a missing or malformed route status requires **Recheck Connection**. You may ask for an ambitious result, but the editor can execute only a short audited recipe: optional resize, safe photo actions, at most one approved look, fixed text, and one new PNG export. It does not copy a reference subject or composition, alter originals, or gain selection, masking, or arbitrary-editor authority.

The first screen states how many photos are selected. Exact-source browser read access may prompt only when you explicitly run the disposable local test/canary or an approved batch; it may not prompt again if access is already granted. That read permission stays local. Google receives only the exact low-resolution previews that you separately display, review, and consent to, plus the displayed goal, bounded planning instructions/tool schema, and selected route. Full originals, other project images, local paths, and project identities do not go to Google.

##### Local Region Treatment

Choose **Mark Regions Locally** when the work needs an exact region, such as removing background text or covering sensitive text. From **Project Hub**, open the saved project, choose **AI & Automation**, then choose **Mark Regions Locally** on the first screen before any provider planning. It is also available from **Choose a Regional Treatment** when a localized request cannot become an AI Treatment plan. No Before/After examples are needed. The lane is labeled **Local Only** and **No Provider Upload**: its manual treatment sends no image, region, mask, result, or goal to Gemini or another provider.

In a development build, a separately gated **Optional Region Suggestions** helper may appear when the local Gemini companion is ready and `GIMPSHOP_REGION_SUGGESTIONS=1`. It is optional; manual cleanup stays local even when it is available. To enable it with the configured Keychain-backed credential wrapper, run:

    ~/.config/ai-keys/run.zsh env GIMPSHOP_REGION_SUGGESTIONS=1 npm run automation:ai-companion

Opening that server sends nothing. The helper visibly checks local availability first. If it is unavailable, mark regions locally or choose **Check Again**. That user-triggered check sends only a local status request—no image, query, consent, treatment, region, execution, or **Jobs** action—and never retries automatically. It preserves your lane-owned query; when availability recovers focus returns to the query, while an unavailable result keeps focus on **Check Again**. For one suggestion attempt, describe what to remove, choose **Prepare Suggestion Preview**, inspect the displayed PNG, then grant the separate consent. The only user content sent to Google is that exact displayed PNG, with each edge at most 512 px, and the exact query. Provider content does not include a Before/After pair, the full-resolution source or result, local file names or paths, project IDs, source hashes, or Library history. The browser never receives the API key; the local companion authenticates separately. Consent is used when the request begins. Its concise checkbox label is backed by the adjacent full disclosure of the exact PNG/query transfer, privacy terms, charges, and sensitive-imagery warning. One 45-second deadline covers the full request, including response reading. **Cancel Request** stops local waiting; cancellation, timeout, busy state, rate limit, unavailability, or an unusable response cannot retract content that may already have been sent and does not retry automatically or reveal raw provider output. A recognized post-dispatch HTTP failure keeps this same fixed recovery while the attempt remains conservatively **sent or may have been sent**; only the exact busy/rate-limit no-dispatch response proves the provider was not contacted. Continue local marking, or prepare a fresh preview and grant fresh consent for another optional request. Static and production builds do not include this helper.

If the goal you reviewed is a strict recognized local treatment and is already-normalized, visible text of 1–512 characters, its text can appear in the editable **What should be located?** field. Treat it as a locator hint only. It does not choose **Content-Aware Fill**, **Opaque Cover**, or **Regional Blur**; mark a region; prepare an image; grant consent; contact a provider; approve; execute; or create **Jobs**. Generic, unsafe, invalid, and unrecognized goals leave the field blank. After **Next Photo**, the editable query may remain, but the preview, request binding, consent, and suggestion artifact are reset. Review the fresh exact low-resolution PNG and query, then grant new explicit consent before any optional request.

The helper can report no match or ambiguity, or propose up to four rectangles. Proposals are visible only on the exact PNG that was sent. **Proposal Review** shows numbered overlays and the current proposal’s exact normalized X, Y, Width, Height, and Area values. Area is Width × Height in normalized percentage space, not a confidence score or a selected-pixel count. Use **Add as Draft**, **Dismiss**, or **Review Next** one at a time. These review choices are memory-only: they do not persist or retry a provider, and only **Add as Draft** creates one ordinary editable local region. Deleting that draft reopens its proposal so you can add it again. There is no bulk acceptance. Suggestions cannot choose a treatment or color, create a mask, preview or execute a treatment, approve or download a result, transfer to another image, create **Jobs**, or authorize batch work. You still choose the treatment, edit the regions, create the local full-resolution preview, approve the exact result, and request the download.

After a successful suggestion artifact, **Copy Request Receipt** and **Download Request Receipt** create the fixed `gimpshop-region-suggestion-request-receipt.json` correlation handoff. This receipt is unverified: although the UI required fresh consent and displayed the exact preview and query, it does not attest consent, companion origin, provider execution, or its requested model. Its preview, query, provider-ID digests, and timestamp can correlate and are not secrets. It omits raw query and image bytes, coordinates, labels, project/source IDs, paths, credentials, provider output, reasoning, treatment, approval, and **Jobs** authority. Copying or downloading is only a browser request, not proof of persistence. This is local contract and test coverage, not proof of live Gemini quality, availability, cost, or deployment behavior.

The `A1`–`F6` planning grid is deliberately not a selection tool. It is a reduced, model-only view of one representative target, so its coordinates cannot safely select full-resolution pixels or be copied to other images with different crops, orientations, layouts, or sources. This is why a strict recognized localized request can show **Choose a Regional Treatment** rather than run a broad batch action. In that state, **Mark Regions Locally** is the primary exact-region path; **Use a Whole-Image Recipe Instead** is the alternate whole-image path. A generic capability gap instead shows **Use a Compatible Treatment** and is not treated as a coordinate request.

When **Describe the Outcome** recognizes a high-confidence supported local goal, it can show a fixed advisory badge for **Content-Aware Fill**, **Opaque Cover**, **Regional Blur**, or no recommendation for a mixed, ambiguous, or unsupported request. The strict local classifier may only recommend; it does not select a treatment. It is local advice, not authorization: it does not repeat or store your request, change it, consume consent, open a provider connection, or change a later provider payload. Unsupported and ambiguous wording fails closed with no recommendation. You can still revise the request or choose any treatment yourself.

Work through the selected targets one at a time. Choose **Load Source Locally**, then explicitly choose **Content-Aware Fill — reconstruct nearby texture**, **Opaque Cover — paint solid black**, or **Regional Blur — soften a marked area**. None starts selected: this is a human decision, not a model decision. Mark up to eight rectangles by drawing on the exact local preview or by entering X, Y, Width, and Height. The combined marked area cannot exceed 50% of the Source. While coordinate text is being edited, it is not a reviewed region: the edit revokes any earlier result and **Preview Local Result** remains disabled until every coordinate is valid and committed with Enter or focus loss. Choose **Preview Local Result** to create a canonical full-resolution alpha8 mask and apply the selected treatment in a disposable local document. Content-Aware Fill reconstructs nearby texture. Opaque Cover makes selected output pixels exact black at full opacity. Regional Blur accepts sources of at most 12,582,912 pixels and applies a fixed sigma 8, normalized 53-tap separable Gaussian in linear premultiplied space with clamp edges. The chooser names that fixed limit before Preview; Content-Aware Fill and Opaque Cover use a larger shared mask limit, so an over-limit Source can try one of those or use a smaller copy. It is cosmetic only, **not** secure redaction: details may remain recognizable or recoverable, so use Opaque Cover for sensitive information. For Regional Blur, the app decodes the exact pre-treatment and final full-resolution composite PNGs and compares every RGBA8 channel outside the canonical alpha8 mask. These are Blob-only captures decoded one at a time, without unused full-resolution Base64 copies. Only that verified final Blob can become the reviewed, approved, and downloaded PNG. A changed project revision, target, or local source immediately withdraws approval, download, saved-confirmation, and draft-reuse actions. Review the **Source**, **Mask**, and **Result** panels. This preview creates one new flattened PNG and changes neither the original file, its Library snapshot or project document, history, provider state, nor **Jobs**. If the editor cannot prepare the exact Source at full resolution, including when GPU limits would downscale its document, it stops safely without creating a preview or copy; use a device with sufficient graphics capability rather than relying on a lower-resolution result.

Choose **Revise Regions** to discard the preview, **Skip Target** when no copy should be made, or **Approve Result** only after inspecting the exact PNG. The approval and local execution receipt bind the target, exact local source, full-resolution mask, chosen operation, reviewed PNG digest, and the operation's exact +1 editor-revision witness. The PNG is revision-bound, so a later composite cannot silently replace the reviewed result. **Download Approved Copy** then requests a browser download of that same PNG; it does not prove that the browser or operating system persisted the file. Keep the review open until you confirm it saved. Then select **Confirmed Saved — Next Photo**: the app announces the next target and resets its treatment and regions. On the final target, select **Confirmed Saved — Finish**; focus moves to the polite completion status. After loading a new exact source, the lane can offer **Last Approved Region Draft** with dashed prior rectangles. They are in-memory percentage-position drafts, not semantic localization. **Reuse as Drafts** copies fresh editable rectangles only; it never reuses a mask, treatment, preview, approval, download, receipt, provider authority, or **Jobs** authority. Pick a treatment and complete a fresh local review for the new photo.

**Download Review Receipt** is a separate JSON browser download for the approved result. Content-Aware Fill produces the V1 receipt; Opaque Cover produces the V2 receipt; Regional Blur produces the V3 structural receipt with the fixed filename `regional-blur.spatial-treatment-receipt.json`. V3 records render precision, sRGB PNG encoding, and the verification basis `pre-post-full-resolution-composite-png-decoded-rgba8-v1`: decoded full-resolution composite PNG RGBA8 samples outside mask pixels matched before and after treatment. This is not a comparison of compressed PNG file bytes and does not claim selected pixels changed. All receipts contain the target display title where their schema permits it, project/document identifiers and materialized-layer label; the handle witness or snapshot source binding; mask dimensions, byte length, digest, bounds, selected-pixel count, and coverage; operation and binding fingerprints; approval time and reviewed-result digest; and execution revisions, bounds, output digest, and time. They contain no source pixels, result PNG bytes, mask bytes, local paths, prompts, provider output, credentials, or hidden reasoning. If a partial local mutation fails, no result is reviewable until byte-exact original readback confirms rollback. The receipt download is also only a browser request, not confirmed persistence.

Every target needs its own treatment choice, marks, and approval. This is guided local review, not a durable **Jobs** workflow or unattended batch: it does not reuse a mask across targets. **Skip Target** and **Close Local Treatment** confirm before they discard current unapproved regions and results; already requested downloads are unchanged. Closing does not create a resumable job. Reopen the lane, reload the source, and make a fresh review to recover.

If local read permission is denied, choose **Load Source Locally** again or **Skip this photo**. If the source is unavailable, relink or re-add it before retrying; if it changes during review, a region is empty or too broad, full-resolution preparation fails, or the local preview cannot finish, no approved PNG is created. Correct the regions or source, then make a new preview; an earlier preview cannot approve a changed source. In the rare event an isolated automation cannot prove it restored the editor safely, **Automation Recovery Required** enters terminal quarantine in a non-dismissible dialog with keyboard-contained controls that remain usable at narrow widths and high zoom, and blocks editing without automatic retry. **Reload GIMPshop Web…** opens a second confirmation: choose **Stay Blocked** to keep the session open but blocked, or confirm reload knowing it may discard unsaved work and does not recover the automation.

In **Describe the Outcome**, **Cleanup Request Starters** makes each editable local starter visible before you add it: **Result** is “Apply the supported Dehaze and Denoise actions for a cleaner whole-image result.”, **Constraints** is “Use only supported whole-image photo actions; do not add a look, resize, or text layer.”, and **Order** is “First apply Dehaze, then Denoise, then export the PNG copy.” Use **Add This Result**, **Add These Constraints**, or **Add This Order** only after reviewing that exact sentence. These actions only update the draft: they do not send anything, prepare a preview, run a canary, edit the project, or queue **Jobs**. A changed draft revokes one-attempt consent and follows the normal material-goal reset while preserving already-prepared exact preview bytes. The app does not add an exact duplicate or truncate a fragment that would exceed the request limit. Review the exact preview again and grant fresh consent before planning.

To teach a treatment from this project, choose two different previewable project thumbnails—one **Original** and one **Desired Result**—or upload one or both examples. Project teaching images are held out automatically: they are not rollout targets, cannot become the **Planning Preview + Canary**, and never enter the approved job. The status line reports `N project teaching images · M rollout targets`; with two project teaching images, that is normally two fewer rollout targets. An uploaded example does not remove any project image from rollout. If the teaching choices leave zero rollout targets, planning is unavailable until you choose different teaching images or add another runnable project image.

Choose one remaining rollout item as **Planning Preview + Canary**. Only that low-resolution gridded item, the displayed goal, and any voluntarily supplied example pixels can leave the device after you confirm one-attempt consent; the rest of the batch stays local for planning. **Send to Gemini & Review Plan** makes one consented planning attempt. A valid response stops at **Treatment Plan Ready**: review the current plan, eligible **Planning Receipt**, and **Plan Changes** when a prior plan is available. This action does not run a canary, change the editor, or create a **Jobs** entry. Choose **Run 1 Disposable Local Canary** separately to produce review evidence. That action is local: it does not contact Gemini, approve the plan, queue the rollout, or persist a project change. Review **Original → Desired Result** separately from **Canary Before → Canary Result**, inspect the ordered step audit, then choose **Approve & Queue N Targets**. Approval requires fresh canary evidence bound to the exact current plan and queues a durable local job, not a direct provider edit: the one approved plan and canary are reused locally across the selected batch, with no provider call for each target. The completed report states the actual export and skip counts.

For a local-companion plan, **Treatment Plan Ready** also presents **Review Decision**: “Does this plan match the requested result, constraints, and step order?” Choose **Revise Request** if it does not. Beside the request, the app restores the draft and exact previews with: “Draft restored. Update the request, then review the exact previews and confirm fresh consent before sending again.” Its visible boundary says: “Revise Request stayed local. It sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs.” It revokes the current plan, canary, and approval authority, keeps only a local comparison baseline, and requires fresh one-attempt consent before sending again. Until a new attempt, the previous audit is collapsed as **Previous Attempt Activity** with: “This plan was discarded. Nothing ran locally.” A later valid plan can show **Plan Changes** against that baseline. Imported plans instead use the existing replacement/import controls.

Before **Send to Gemini & Review Plan**, review **Gemini Request Preflight**. It shows the route you selected—not an automatic recommendation—with its exact configured model, thinking level, provider-round ceiling, and maximum per-provider-round output-token cap. It also summarizes the exact prepared image roles and count, the **Planning Preview + Canary** target, the local rollout count, and the boundary of a separate local canary before approval and one local render/export attempt per selected target afterward. Each attempt produces one new flattened PNG only when it succeeds; it can skip or fail, and originals remain unchanged. Use its preview jump to return to the exact gridded images and their transfer state. The preflight itself is local: it does not contact Gemini, consume consent, or guarantee provider cost, timing, image quality, or that a plan will be accepted.

**Check Connection** and **Recheck Connection** only refresh local readiness: they do not contact a provider or discard your goal, chosen target, prepared preview, or consent. If a preview is missing, the item can still be batch-eligible but cannot be the Planning Preview + Canary until local preview bytes are available. Planning activity shows only safe stage, round, elapsed time, and “up to”/“max” ceilings—not hidden reasoning or raw provider output. In **Jobs**, **Mark Reviewed** clears a Needs Attention acknowledgement without changing the job’s status, warnings, reports, target-results CSV, receipts, or artifacts; the record remains in **History**. **Review Project** appears only while its project exists.

In AI Treatment plan-ready and canary review, **Import Another Gemini Plan** lets you bring in another valid plan for local **Plan Changes** review. It compares safe counts and labels only; it never approves or runs work. A valid reimport always starts a fresh review and revokes earlier canary evidence, even when the plan is identical, so you must complete a fresh disposable canary before any later approval.

For an eligible local-companion treatment plan, **Planning Receipt** is available to copy or download as soon as the plan is ready and again during canary review, before approval. After you queue that reviewed plan, **Jobs** also offers the same receipt. It is labelled **Unverified Reported Planner** and is a local correlation handoff, not a billing record, provider attestation, or permission to queue, retry, or run work. It includes only the reported route/model/role and safe planning activity; actual usage, goals, prompts, images, provider output, credentials, and project/job/target identity are not included. Imported and legacy plans do not have this receipt.

##### Full Project Request

Choose **Full Project Request** when you want to describe a broad outcome for the project but do not want the app to run anything yet. Type the goal, keep or change the selected targets in project order, choose one selected thumbnail as the **Representative Planning Preview**, and use **Show What Gemini Sees**. This makes one exact painted `A1`–`F6` grid preview on your device; it does not contact Google. Small Library previews are enlarged locally before grid painting so every cell is at least 48 px—160 × 100 becomes 461 × 288 while retaining the full frame. This makes the overlay more readable but cannot restore absent image detail. If the required 288 px short edge cannot fit the image budget or max edge, preview preparation stops safely. In a local development build with a ready companion, Google receives only the typed goal, that displayed preview, selected-target count, the frozen compact index of all 19 safe capabilities, and bounded tool schemas. The same-device loopback companion additionally receives the project identity/version plus representative and ordered-target identity/version witnesses only to validate and compile the plan locally; it does not forward those witnesses to Google. Names, filenames, paths, handles, every other image, Library history, and credentials stay local.

For 13 or more selected targets with previewable local thumbnails, the preview
becomes **Adaptive Project Analysis**. The selected representative stays pinned
first while GIMPshop Web deterministically samples at most 72 thumbnails in
project order and paints one or two low-resolution contact sheets. Before any
request, review the included, selected, and omitted counts, the exact sheets,
and the fact that the sheets can reveal relationships between images. The local
roster maps opaque positions such as `S1-A1` to titles for your review only; no
title, ID, path, EXIF, file handle, original, non-sampled thumbnail, or whole
project is sent. This is a current-selection overview, not a watched folder or
an all-project scan.

The overview provider call receives the displayed goal, visible sample count,
exact displayed contact sheets, and a strict read-only visual-analysis schema.
It does not receive the selected-target count, capability index, or Project
Intent planning schema. Gemini may accept the overview or request one to six
opaque positions for closer review. When it accepts the overview, a newly
constructed planning responder in that same consented HTTP attempt receives the
same overview sheets again with the selected-target count, capability index, and
bounded planning schema. A request for details instead ends that attempt.
GIMPshop Web creates and shows only the exact bounded local thumbnail derivatives
for the requested positions; it does not read an original, ask for file
permission, or automatically send a second request. Grant fresh consent to
start a new stateless **reviewed-details** request, which includes the displayed
overview sheets and those displayed detail derivatives. Canceling cannot retract
sent material. This stays a Project Intent planning workflow: it does not edit,
start a canary, approve work, or create **Jobs**. Any later **Review in AI
Treatment** handoff begins its own unverified review and still needs a fresh
local canary and explicit approval.

Immediately before the one-attempt consent, both the initial Full Project Request and **Revise With Gemini** show the same remote-data disclosure in the visible and accessible reading order: unpaid-quota content may be used to improve Google products, provider charges may apply, and sensitive imagery must not be sent on unpaid quota. Reviewing that disclosure or preparing the grid is local only: it does not contact Google, create **Jobs**, or change the Library.

The frozen disclosure shown in the workspace is the instruction the route uses. Its exact system instruction is `Use only the published Project Intent tools. Do not return prose with a tool call.` The shared instruction finishes with `User goal:` and the trimmed goal displayed above; the transport adds only its `Edit instruction:` prefix and generic grid context. It includes all 19 safe capability summaries/classifications, compact required/optional/enum hints, a direct `batchRecipe` example with available look IDs, and the actual round-one gateway schemas. The example is deliberately neutral and structure-only: it must not cause its operation, values, text, preset, or loop to be copied unless your goal independently calls for them. The compact disclosure fails safely if the complete 16 KiB disclosure would be exceeded; it never truncates a contract halfway through. The lazy `gimpshop_describe_tool` result only describes one capability; it grants no execution authority. `batchRecipe` is the recipe object itself, every recipe step needs `type`, and the terminal proposal has only `batchRecipe`, `oneOffActions`, and `capabilityGaps`—never `projectId`, `targetId`, `idempotencyKey`, `confirmed`, or `allowUi` wrappers.

The local companion defaults to **Fast** through GenerateContent: `gemini-3.5-flash-lite`, minimal thinking, `AUTO` tool choice, a 2,048-token output budget, and no more than three rounds. When the companion reports it as available, you can instead select **Detailed**: `gemini-3.6-flash`, medium thinking, `AUTO`, an 8,192-token output budget, and no more than six rounds. Your selection is a hard budget: there is no fallback or automatic escalation. It can ask once for the exact schema of one capability, otherwise it submits a bounded proposal. If its first response is prose with no function call, the selected route may use a remaining round for a fixed submit-only instruction; the app does not replay the provider’s prose. Otherwise, one structurally safe invalid one-off proposal or direct batch recipe may receive exactly one validation-only correction if a round remains. The app checks the full error set first: unsafe, unknown, oversized, authority-bearing, secret-bearing, binary-like, or mixed-error input is rejected rather than corrected. The direct replayable recipe has no parameter tokens, permits at most 64 steps and 16 tags, and requires one exact form for every step; the full technical forms and all 25 advertised photo-action IDs are in [Automation and LLM Tooling](AUTOMATION.md#full-project-request-planning-only). The direct submit schema and its lazy described schema accept only the 22 batch-safe photo actions. In Project Intent V1, Content-Aware Fill, Match Color To Below, and Extract Palette must be `capabilityGaps`: V1 has no durable per-target selection or compatible-layer evidence, and Extract Palette changes shared workspace swatches. The compiler and imported-plan parser enforce this rather than treating those three as a reviewable batch. Every requested outcome must be assigned to the replayable batch, a one-off action, or a capability gap. The result is a **Project Intent Plan** with four review lanes: **Replayable Batch**, **One-Time Review**, **Planning-Only Capabilities**, and **Capability Gaps**. Nothing is edited, no canary is run, no **Jobs** entry is queued, and no bridge or editor command is called. Use **Download Plan JSON** to save the locally validated proposal or **Import Plan JSON** to review it again. A future execution workflow would need its own current-state, schema, consent, and canary review.

If the replayable batch fits the AI Treatment v3 intersection, choose **Prepare Local Handoff**, then **Review in AI Treatment**. At that action, the app revalidates the handoff against the current project and opens a fresh, unverified AI Treatment review. It converts only the compatible replayable recipe, exact ordered targets, and exact representative. Its provenance is neutral local conversion, not a model result. One-time proposals, planning-only proposals, and capability gaps remain in Project Intent; the destination shows category counts only, not their arguments or prose. The one-time and planning-only counts are pairwise checked against the canonical handoff and current source plan, so mixed lanes remain correctly identified. No provider consent, planning activity, canary evidence, approval, **Jobs**, editor mutation, or Library mutation authority transfers. Run a fresh disposable local canary and explicitly approve it before any later rollout.

**Copy AI Treatment Handoff** and **Download AI Treatment Handoff** still produce the fixed `gimpshop-project-intent-treatment-handoff.json` file. It serializes the complete exact source plan, including plan/project/target IDs, recipe metadata, fixed text and operator notes, one-time-action arguments, capability-gap prose, and any paths already present in the plan. The visible lane counts are not a privacy-safe projection of that file. It excludes reviewer annotations and remains review material only—not a provider request or proof, consent reuse, canary evidence, approval, **Jobs** request, or execution authority.

Use **Reviewer Annotations** to mark each review item **Unreviewed**, **Agree**, **Disagree**, or **Defer**, with an optional local note of up to 256 UTF-8 bytes. An unsafe note is rejected with fixed recovery guidance instead of being silently changed. These annotations are advisory: they do not change the plan or approve, authorize, canary, queue, or execute anything. **Copy Review Summary** and **Download Review Summary** create a local privacy-safe Markdown handoff with its source recorded as a **local companion proposal** or **imported plan**, plus safe labels, counts, decisions, validated user notes, and a correlation-only plan fingerprint. A local companion proposal was created through the same-device companion, which may make a separately consented remote Gemini request; that source is not verification, approval, provider authentication, or proof that the proposal was entirely local. The summary excludes model prose, project/target identifiers, tool arguments, capability-gap text, and operator-note content.

If you import a second valid Project Intent Plan while reviewing one, **Plan Comparison** stages it locally and keeps the current plan, annotations, and prepared handoff intact. It shows safe aggregate target and lane changes plus allowlisted replayable step changes; it is never provider input, approval, or execution authority. For an identical candidate, choose **Dismiss Comparison**. For a changed candidate, choose **Keep Current Plan** to dismiss it or **Replace Current Plan** to revalidate the candidate and project at that moment; if it remains current, it replaces the plan, starts fresh **Unreviewed** annotations, and clears the old handoff, review feedback, and local model activity. Nothing is sent, queued, or run by either comparison action.

For either an identical or changed current comparison, **Copy Comparison Summary** or **Download Comparison Summary** creates the fixed local Markdown file `gimpshop-project-plan-comparison.md`. It includes only the two source labels plus safe aggregate target, lane, snapshot/metadata, private-review-reference-change, and allowlisted replayable-step-change signals. It leaves out outcomes/prompts, IDs and fingerprints, recipe/model/capability-gap/annotation prose, images, and paths. Before copying or starting the download, the app revalidates the opaque exact comparison against the current plans and project; stale state fails safely and leaves the current plan unchanged. The summary is descriptive only: it does not replace a plan, contact a provider, create or authorize a canary, queue **Jobs**, approve work, or grant execution authority.

For a changed comparison, select **Review Candidate Plan** to inspect the candidate before choosing **Replace Current Plan**. The modal is clearly labeled **Local Review**, **Unverified Proposal**, and **Current Plan Unchanged**. It identifies a **Local Companion Proposal** or **Imported Plan**, then displays requested outcome (or the imported-plan fallback), scope totals, allowlisted replayable steps, and a correlation-only fingerprint. The source does not establish verified plan truth, provider authentication, approval, or authority to run work.

The exact candidate JSON is not placed in the browser DOM until you choose **Show Exact Candidate JSON**. Read the warning before revealing it: this local payload may include identifiers, model-authored text, arguments, capability-gap prose, and paths already present in the candidate. Once revealed, **Copy Candidate JSON** revalidates the exact current comparison and writes its canonical candidate bytes to the local clipboard. “Copied locally” means the browser clipboard-write promise resolved; it does not promise operating-system clipboard persistence. Fixed success or failure feedback is protected from stale asynchronous completion. If the comparison is stale or the clipboard write fails, the current baseline and local review remain unchanged. **Download Candidate JSON** continues to save the fixed local file `gimpshop-project-intent-candidate.json`. Revealing, copying, closing, or downloading does not replace the current plan, clear annotations/handoff/review feedback/activity, consume consent, contact the local companion or Google, create **Jobs**, run a canary, approve work, or change the editor or Library. The app revalidates the comparison when you open, copy, or download; if it is stale, it closes or fails safely and keeps the current plan. This is local deterministic/browser behavior only—not evidence of a live provider or deployment.

In a development build, choose **Revise With Gemini** from a current Project Intent Plan to prepare one revised proposal without replacing the current plan. The task-first screen puts the focused, visible revision textarea first and briefly explains that the retained baseline is stored locally, unverified, and not approved. It is the current stored comparison object only—not verified plan truth, provider authentication, approval, or execution authority. Its source is **Local Companion Proposal** when created through the same-device companion, which may make a separately consented remote Gemini request, or **Imported Plan** when you supplied it; the former may seed its retained request, while an imported plan begins with an empty revision goal. Next make a fresh representative preview and confirm fresh one-attempt consent. Google receives only the disclosed revision text, gridded representative image, selected-target count, capability index, and bounded schemas. The same-device loopback companion additionally receives the project identity/version plus representative and ordered-target identity/version witnesses only to validate and compile the revision locally; it does not forward those witnesses to Google. The retained plan and its review artifacts, project/document titles, filenames, paths, and other images do not leave the device.

The revised result is staged in the same **Plan Comparison**. **Dismiss Comparison** for an identical result or **Keep Current Plan** for a changed result preserves the exact baseline. **Replace Current Plan** revalidates the project and both plans at that moment; only then does it begin fresh **Unreviewed** annotations and clear the old local handoff, review-summary feedback, and Model Activity. Canceling, failure, and late or stale results leave the baseline in place; a changed project invalidates it. **Start Over** asks for confirmation before clearing the local plan and review/handoff state, but does not change any project document. This revision path cannot run work, authorize a canary, create **Jobs**, or reuse consent, canary evidence, or approval. Static and production builds omit Gemini revision. No live provider revision is claimed as tested here.

The plan is tied to the current project, ordered target set, target revisions, and representative. Editing the goal, changing the representative or its thumbnail, importing a plan, or starting over cancels and fences active planning, clears consent, and prevents a late result from being used. Changing the target selection keeps the prepared representative grid but changes the provider-visible selected-target count, so it invalidates the plan, clears one-attempt consent, and requires fresh consent before another request. Once a request begins, the app records that content was sent or may have been sent. During active planning, the dialog blocks its X button, Escape, outside dismissal, footer **Close**, and **Back**; use **Cancel Planning** as the explicit recovery path. **Cancel Planning** cannot retract content already sent to Google; confirm again for a new attempt. Normal dismissal resumes when planning is idle. **Check Connection** and **Recheck Connection** are provider-free local readiness checks. Failed or canceled safe-stage activity stays visible in **Model Activity**, but raw provider output and reasoning are never shown. Static and production builds cannot make this request; they can import/review a Project Intent Plan and use the same local review exports when the plan is compatible, but cannot dispatch it.

**Model Activity** shows only the reported route/model, bounded stage/round, and a sanitized validated receipt; imported and legacy plans omit that receipt. It never shows hidden reasoning, raw prompts/responses, image bytes/names, or credentials. The local companion is development-only and does not enable provider storage, caching, Files API, or stateful interactions. The following live Gemini results are prior operator-observed local diagnostics; durable receipts are not shipped in this repository and they were not reverified in this current run. Two current-schema-at-the-time GenerateContent canaries used `gemini-3.5-flash-lite`/minimal/`AUTO` and an actual 461 × 288 `A1`–`F6` PNG grid. A safe denoise request returned HTTP 200 in one round with a locally valid denoise-plus-export batch, zero gaps, and zero one-offs. A separate request for Content-Aware Fill, Extract Palette, and Match Color To Below—explicitly asking for gaps and no substitutes—returned HTTP 200 in one round with exactly three gaps, no one-offs, and no replayable photo action. Neither touched the bridge, editor, canary, or **Jobs**. One earlier broad standardization diagnostic validated in one round with `denoise`, `cool-cinema`, fixed text, and a capability gap; a dissimilar anti-anchoring diagnostic selected `bw-film` and did not select denoise, a cinematic look, or text. These are narrow historical contract observations—not a model-quality or price benchmark. A visible UI proof needed one safe correction and completed in two rounds. There were no **Run**, **Queue**, **Approve**, or **Canary** controls and no execution, bridge, or **Jobs** mutation. `AUTO` remains because two experimental `required`/`ANY` diagnostics instead yielded invalid plans after correction. Broad quality, availability, quota, pricing, deployment, and Interactions behavior remain unverified.

Treatment v3 uses one fixed order: optional resize, safe photo actions, optional exact audited Vivid/Matte Fade/Sepia look, fixed text, then a fixed PNG export. Text in v3 requires the leading resize; a v2 no-resize text plan works only for same-size snapshot-backed selections. Handle-backed or mixed-size text targets need resize. Text positions must be exact in-bounds integers, and intentional nonblank whitespace is preserved. Handle-backed sources are rechecked with a local SHA-256 exact-byte witness before use; older metadata-only handle jobs fail closed. Snapshot behavior is unchanged. Slow work and the post-encode download are lease-fenced, but a stopped/interrupted job is never replayed automatically—review it and start a new job.

## Document Tabs

The tab strip above the canvas keeps every open document one click away. Each tab shows the document title and a small
dot that turns to the accent color when that document has unsaved changes. Click a tab to switch to it; the **+** control
at the right end opens a fresh ready-to-edit 1600 × 1000 transparent document in its own tab.

Up to 24 documents can stay open at once. When you reach that limit the **+** control disables and explains that the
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
restart it can restore each dirty tab's **8-bit** raster layer sources, masks, selection, viewport, and document metadata, but it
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

In Pro, the Automation panel includes deterministic AI-edit mock controls. From Essentials, switch with the top-bar
workspace control, View > Use Pro Workspace, or Edit > Preferences to expose the panel. The underlying automation
bridge and command catalog remain available in both workspaces; Essentials only removes the large panel from the dock.

Use Mock Run to route the typed instruction to a supported editor action, Mock Smoke to verify the local browser bridge,
or Mock Image to open a tiny embedded PNG and verify the local source-image import path. These controls never make a
provider request, accept a provider credential, or send your canvas, source image, or project files to a provider. The
separate `agentic` artifact can store a user-supplied OpenAI or Gemini key for an explicitly armed **Agent Run** source;
standalone and hosted builds compile those direct browser transports out, and the hosted Agent Run service keeps its
provider credential off the browser. None of those routes changes the mock controls. The resulting report is evidence
of deterministic local instruction routing and editor mutation, not a live model response.

Browser agents can call `window.gimpshopAutomation.runOpenAiMockEdit(...)`, paste
`automation-agent-kit/examples/openai-mock-edit-agent-command.json`, or run a visible `run-openai-mock-edit` Agent
Command for no-key local proof. Legacy live browser commands are rejected.

For live provider planning through the `automation:ai-edit`, `automation:ai-smoke`, or
`automation:ai-treatment-run` command-generation workflows, use the external Node CLI described in
[Automation and LLM Tooling](AUTOMATION.md#llm-use). It defaults to Gemini and requires `GEMINI_API_KEY` (or the
`GOOGLE_API_KEY` alias); missing Gemini credentials fail closed. Use `--provider openai` to choose OpenAI explicitly,
which then requires `OPENAI_API_KEY`. Every live run also requires `--live` and
`--allow-remote-content`; that explicit command sends the instruction and any optional image context to the selected
provider, then writes validated Agent Command JSON for you to review before running it in the editor. Each live
`automation:ai-edit`, `automation:ai-smoke`, or `automation:ai-treatment-run` planning attempt has one 60-second
whole-attempt deadline; it aborts stalled transport/body reads, while mock mode is unchanged. If a reusable
`automation:ai-edit` queue job ID is rerun, its old `agent-command.json` is removed before the new attempt, so a
failed rerun does not leave an executable handoff from the prior attempt.

For an at-a-glance statement of what is shipped, gated, unsupported, and proposed, see the
[Capability Matrix](CAPABILITY_MATRIX.md).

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

The canvas renders through WebGL2 with a solid theme-aware viewport surround and linear-to-sRGB
display conversion. The checkerboard appears only beneath transparent document pixels; their alpha
is blended with the checkerboard in linear light before display conversion, so soft transparent
edges retain their intended brightness. The surround and checkerboard are viewing aids and never
export with the document.

## Layers

The Layers panel manages the document stack. Layers are composited bottom to top.

Layer controls include:

- Add, duplicate, delete, reorder, group, ungroup, lock, hide/show, and rename.
- Opacity and blend mode.
- Layer masks.
- Adjustment layers.
- Text layers.
- Layer styles such as shadows, glows, strokes, color overlays, and gradient overlays.

The layer list supports a real multi-selection alongside the active layer. Click a row to select only that layer,
Shift-click to select the visible range from the stable anchor, and Cmd-click on macOS or Ctrl-click on other
platforms to add or remove one row. With a row focused, Shift+Up/Down Arrow extends or contracts the range, while
Cmd/Ctrl+Space toggles that row. The active row remains part of the set and carries the stronger accent/focus marker;
every selected row exposes `aria-selected` inside the Layers multi-select treegrid, whose grid cells keep row actions
such as visibility, target, rename, and mask controls independently accessible. If filtering or a collapsed group
hides the active row, one visible row remains the keyboard tab stop without changing the active layer or selection.
Starting a drag on a selected row moves the normalized selected block. Starting on an unselected row first makes it
the sole selection. Row and context actions name the selected-layer count whenever they will apply to a batch.

Every set-aware action below is one History command for the whole user action. Undo and Redo restore the exact
document, active layer, and layer selection together. Before a batch acts, invalid or duplicate IDs are removed in
document order. Structural actions treat a selected ancestor group as the owner of its selected descendants, so a
subtree is never moved, duplicated, grouped, or deleted twice. Absolute property changes—visibility, lock, opacity,
and blend mode—apply once to every explicitly selected layer, including selected children and clipping dependents, so
the active layer always remains inside the control's write set. Structural actions preserve only the explicitly
selected members of a clipping run as one ordered block; they never pull an unselected dependent into the action.
Each duplicated root is inserted after its own source subtree and complete clipping run; roots from separate runs are
not collapsed behind one global anchor. Every structural result passes through the normal parent/clipping repair.

| Layer command | Multi-selection behavior |
|---|---|
| Delete Selected Layers (panel or explicit plural command) | Set-aware; deletes the normalized roots and group descendants in one confirmed History step |
| Duplicate Selected Layers (panel, Cmd/Ctrl+J, or explicit plural command) | Set-aware; duplicates each normalized root once at its own source anchor and maps the selection to the copies |
| Show/Hide Selected Layers | Set-aware; assigns the initiating row's requested visibility to the normalized property set |
| Lock/Unlock Selected Layers | Set-aware; assigns the initiating row's requested lock state to the normalized property set |
| Group Selected Layers (panel, Cmd/Ctrl+G, or explicit plural command) | Set-aware; moves the normalized roots under one new group at the active root's parent and selects that group; noncontiguous or mixed-parent roots therefore move together deliberately |
| Layer-row drag/reorder | Set-aware; moves the normalized roots as one ordered block and keeps the exact selection |
| Opacity | Set-aware for direct edits and scrub/slider gestures; a mixed set reads Mixed until editing normalizes it, every preview covers the fixed target set, and the commit is one History step |
| Blend mode | Set-aware and all-or-nothing; adjustment layers make a mixed batch ineligible, and Pass-through requires only groups |
| Rename, Merge Down, Ungroup | Single-target; Rename keeps the exact set, Merge Down maps selected participants to the merged result, and Ungroup drops the removed group while both preserve unrelated selected layers and include the replacement active layer |
| Move Up/Down/Top/Bottom | Single-target; moves only the active layer |
| Clipping, adjustment scope, masks, effects/styles, text, rasterize, transform/crop/align/snap/flip/rotate, color label, collapse/expand, layer handoff | Single-target; operates only on the active layer or explicitly named row |
| Show Only This Layer | Single-target visibility isolation; Show All Layers remains document-wide |

The stable singular editor-command IDs—Delete Layer, Duplicate Layer…, Show/Hide Layer, Lock/Unlock Layer, and
Group Layer—remain active-layer-only so saved recipes keep their original meaning. The additive plural commands above
are the automation-visible batch surface; panel controls use the current selection directly.

Because the current canvas blend-preview seam can truthfully preview only one layer, hover/keyboard blend preview is
available for a singleton selection and disabled for a multi-selection. Applying a compatible mode to multiple layers
remains one exact, undoable command.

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
compositing. Groups with opacity, masks, enabled effects or styles, transforms, or Blend If are isolated until those aggregate
modifiers can be applied to pass-through output; hover the layer row metadata to see which modifier is isolating the
group. Use Layer > Set Group Pass-through or Layer > Set Group Normal to
switch the selected group quickly; right-click a group in the Layers panel for the same switches. The same commands are searchable from Cmd+K with phrases such as `passthrough group`
or `isolated group mode`. Adjustment layers apply non-destructive effects in the stack. Text
layers store editable text metadata and rasterize into a texture for compositing.
### Photoshop layer effects on import

Opening a PSD now rebuilds its layer effects as ordinary, editable **Layer Styles** rather than
discarding them. Drop shadow, inner shadow, outer glow, inner glow, bevel & emboss, stroke, colour
overlay, and gradient overlay all come across, and several instances of one effect come across as
several styles. They arrive in Photoshop's own paint order, so a layer with a stroke over a colour
overlay still stacks that way here.

Angles are converted, not copied. This editor and Photoshop measure shadow and bevel angles
differently — and differently from each other — so a shadow that falls to the lower right in
Photoshop falls to the lower right here, even though the number in the Angle field is not the same
number Photoshop showed. Sizes and distances given in inches or millimetres are resolved through the
document's resolution.

What does not come across is reported in the import summary rather than approximated:

- **Effects on a group** are refused. Layer styles render on raster layers only, so attaching them
  to a folder would look right in the Inspector and draw nothing on the canvas.
- **Satin** and **Pattern Overlay** have no counterpart here.
- **Per-effect blend modes.** Photoshop lets each effect carry its own; layer styles composite with a
  fixed operator, so an effect whose blend mode was changed can look different.
- **Contours, spread/choke, noise, jitter, technique, and bevel soften/altitude.**
- **Gradients** keep their first and last stop only, and only the linear style.
- **Strokes** filled with a gradient or pattern import as their solid colour.
- **Colours stored as CMYK, HSB, Lab, or Grayscale** keep the style's default colour: those carry
  ambiguous ranges in a PSD, and a wrong colour is worse than a stated one.

Writing a PSD back out now carries the styles with it: the same eight effects are written as real
Photoshop Layer Style entries, so a colleague opens the file and finds an editable drop shadow rather
than a flattened one. A round trip out and back returns every parameter unchanged.

Two things to know about that direction. Export reproduces **what you saw here**, not what Photoshop
would customarily author — layer styles composite normally in this editor, so they are written with a
Normal blend mode where Photoshop's own default for a shadow is Multiply, and the difference is
called out in the export summary. And Photoshop keeps a single slot for Outer Glow, Inner Glow, and
Bevel & Emboss, so if you stacked two of any of those only the first is written.

### Smart Objects

**Layer ▸ Smart Object ▸ Convert to Smart Object** protects a raster layer's pixels. Once marked,
brush, pencil, eraser, bucket, gradient, clone, heal, dodge/burn, sponge, blur/sharpen, smudge, and
liquify all refuse the layer and tell you why. **Rasterize Smart Object** removes the marker when you
do want to paint. Both are single undo steps, and neither touches a pixel.

Everything non-destructive stays available and unchanged: transform, warp, adjustments and filters,
masks, layer styles, opacity, blend mode, and Blend If. The layer's **mask** is still paintable —
only the layer's own pixels are protected.

This is deliberately narrower than Photoshop's Smart Objects, and the reason is worth knowing: the
things most people convert a layer *for* are already true of every layer here. Scaling, rotating, and
warping never resample the stored pixels, and adjustments are already live, editable nodes. So a
Smart Object in this editor is the **contract** — a promise that the placed pixels stay the placed
pixels — rather than a wrapper you need in order to work non-destructively.

**Edit Contents** opens the Smart Object's pixels as their own document tab, where you get the whole
editor — layers, adjustments, every tool. **Commit Contents** flattens that tab back into the Smart
Object and closes it, as a single undo step on the parent document. The contents must still be the
same size when you commit; resize them back first if you changed the canvas.

Two limits worth knowing. The contents are the layer's own pixels, so the layers you add while
editing are flattened on commit rather than kept — reopening Edit Contents gives you the committed
result, not the stack you built. And a PSD's smart objects import with the marker set and
Photoshop's rendered preview as their pixels; their embedded source is stored as a PSB, which this
editor does not read. See [ADR 0045](adr/0045-smart-objects.md).

### Replace Contents

**File ▸ Replace Contents…** swaps the pixels behind the selected raster layer while keeping
everything that makes it *that* layer: its displayed size and position, rotation, perspective
corners, mask, layer styles, adjustment nodes, blend mode, opacity, clipping, and place in the
stack. Use it to drop a new photo into a mockup you have already positioned and masked.

The replacement is dropped into the existing box, so a new image of a different shape is displayed
at the size the layer already had. If the layer has a mask and the new image is a different size,
the mask is resampled to match rather than being discarded.

It is one undo step, and it refuses a locked layer, a text layer, or a shape layer — those two
re-draw themselves from their own text or geometry, so replaced pixels would be overwritten by the
next edit.

Note that you do **not** need this to transform without losing quality. Every raster layer in this
editor already scales, rotates, and warps non-destructively: the layer's pixels are stored at their
original size and the transform is applied when the canvas is drawn, so scaling a layer down and
back up costs nothing. Adjustments and filters are likewise already non-destructive on every layer.

### Channels

**Window ▸ Panels ▸ Channels** (Pro workspace) does the two things a retoucher reaches the Channels
panel for: looking at one channel, and painting into one channel.

Click a channel row and the canvas shows that channel as greyscale — the raw component, so a pure
red area reads as white under Red and black under Green. The same click makes it the **paint
target**: brush, pencil, eraser, and fill strokes then write only that channel and leave the others
exactly as they were.

The eyeball column is separate from the row selection, exactly as it is in Photoshop. Turn the RGB
row's eye back on and the canvas returns to full colour while your stroke still writes only the
channel you selected — which is how you paint a channel while watching the result.

The **Alpha** row shows the document's composite transparency as greyscale. It is there to look at:
selecting it does not re-aim the brush, because transparency is edited with the eraser and with
masks rather than by painting a channel.

Two boundaries worth knowing. The channel view is strictly a **view** — exports, copied pixels,
layer thumbnails, the Histogram, Scopes, the Navigator, and anything a clone or heal stroke samples
all keep the real composite, so you can work in a single channel without any of them lying to you.
And a stroke on a **layer mask** or in **Quick Mask** is never restricted: those already have a
single channel, so there is nothing to restrict.

Spot channels, channel duplication, and saving a channel as a selection are not implemented —
**Select ▸ Save Selection** already covers stored selections.

### Blend If

**Inspector > Blend If** hides parts of a layer by tone instead of by mask — Photoshop's Blending Options control, in
the panel rather than a modal. It is the fast way to drop a sky in, knock a black background out of scanned line art,
or keep a texture out of the highlights.

Two bands, each with four stops in 0-255 display values:

- **This Layer** tests the layer's own pixels. Raising its black stops hides the layer's shadows.
- **Underlying Layer** tests everything composited beneath. Raising its black stops keeps the layer off dark backdrops.

Each band has a **Black** row and a **White** row, and each row is a `from`/`to` pair. Leave the pair equal for a hard
cut. Drag the halves apart and the cut becomes a linear ramp between them, which is what keeps an edge from looking
stair-stepped — the same thing Alt-dragging a stop does in Photoshop, except both halves are always visible and both
are reachable from the keyboard. The accent bracket on the track marks the fully-opaque span between the inner stops.

The **channel** menu chooses what is tested: Gray, or a single Red, Green, or Blue channel. Gray uses Rec.709 luma on
display values, which is exactly what the Histogram panel plots, so a stop tests the tone you can already see there.
Photoshop's own Gray weights differ slightly, so a saturated colour can fall on the other side of a stop there.

Blend If changes coverage, never colour, so it composes with layer opacity, masks, and clipping exactly like opacity
does, and every blend mode honours it. Dragging a stop is one undo step for the whole drag. **Reset Blend If** returns
both bands to fully open, which is identical to the layer never having carried the property.

Layer styles are not attenuated by Blend If — a drop shadow stays put when the layer's own pixels are cut. On a
clipping-mask base, the This Layer band tests the flattened clipping run rather than the base's own pixels.

Blend If round-trips through PSD. Photoshop can store a gray band *and* a band per channel and multiplies them all;
this editor carries one selector, so a file using more than one reports the extra bands as lossy on import rather than
rendering only part of what the file asked for. A project that uses Blend If is written as format version 5, so keep a
copy if you need to open it in an older build.

Layer rows summarize important stack state such as opacity, blend mode, masks, live effects, layer styles, and color
labels so styled or filtered layers are recognizable while scanning the stack. Group rows also show their direct child
count, and their metadata tooltip repeats that count alongside compositing behavior, which helps collapsed stacks stay legible. Right-click a mergeable raster,
adjustment, or text layer and choose Merge Down to open the same guarded rasterization summary used by the Layer menu
and Cmd+E shortcut; unavailable rows, Layer menu entries, and command-palette results explain whether a group, missing
lower layer, or lower group is blocking it. Use Layer > Stamp Visible, or Stamp Visible from a layer-row context menu,
to create a new raster layer from the current visible composite while keeping every source layer, live effect, mask,
style, and hidden layer intact.

**Photographic merges.** Select 2–8 visible raster layers, then use Layer > Merge Selected as HDR (Exposure Fusion) to
combine an exposure bracket into one well-exposed frame, or Layer > Focus Stack Selected Layers to combine a focus
bracket into one frame that is sharp throughout. Each reads its inputs exactly as they render — offsets, rotations,
masks, and live effects included — and writes one new raster layer above the topmost input; the source layers are never
changed or reordered, and a single Undo removes the result and restores the selection. Both assume the inputs are
already aligned: they do not register, scale-correct, or de-ghost a hand-held bracket. The menu entries explain the 2–8
bound whenever the current selection does not meet it, and a very large document with many inputs is refused with a
memory estimate rather than being attempted.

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

Text layers include Type Styles in the Inspector and in the Text tool options bar. Built-in styles cover headline, poster, editorial, caption, annotation, and mono-label treatments, and custom Type Styles save the selected text layer's typography locally for reuse. The Inspector Type Styles row is searchable by style name and typography traits such as Display, italic, center, Track 1, size, line height, and color. Type Style buttons also summarize the typography they apply, including font family, size, weight, alignment, line height, tracking, and color. Size, line height, alignment, and tracking remain editable after creation. Alignment includes Justify, which spreads each line to both edges of the box by widening its word spaces; it needs a fixed text box to have a measure to fill, and the last line of a paragraph stays ragged. The Inspector text section also carries Space before, Space after, Indent, and Baseline distances in pixels — a negative Indent hangs the first line, and paragraph spacing opens real vertical space between the '\n'-separated paragraphs instead of requiring typed blank lines — plus Underline, Strikethrough, and a Caps choice of As typed, All caps, or Small caps. Caps changes only what is painted; the stored text keeps its own case, so it can be turned back off without retyping. Choosing a Type Style before clicking the canvas makes the new text layer start with that typography. The Inspector text section includes quick actions for center, fit to canvas, fit to width, text-to-selection, and rasterize. Its Handoff preview shows literal content for Text format or the generated class name for CSS/HTML/SVG formats before copying. The header can also copy plain text content, matching HTML, CSS, a combined HTML+CSS snippet, or SVG text. The same Copy Text Content, Copy Text CSS, Copy Text HTML, Copy Text HTML and CSS, and Copy Text SVG commands are available from the Layer menu, command palette, and text-layer context menu in the Layers panel. Use Layer > Center Text in Canvas, or Center text in canvas from the Layers panel context menu, to center rendered editable type without rasterizing it; horizontal and vertical variants are also available from the Layer menu. Use Layer > Fit Text to Canvas, or Fit text to canvas from the Layers panel context menu, to scale editable type into the document bounds while keeping it editable. Layer > Fit Text to Canvas Width scales only to the document width. Layer > Fit Text to Selection and Layer > Fit Text to Selection Width do the same against the active selection when one exists. Layer > Center Layer in Canvas and Center Layer in Selection center an unlocked raster or text layer on both axes; Layer > Align Layer commands snap it to canvas edges or centers, and the matching Align Layer to Selection commands snap it to the active selection bounds. Layer > Snap Layer to Canvas and Layer > Snap Layer to Selection commands place the layer on a 3x3 anchor such as top left, center, or bottom right in one undoable step. Layer > Fit Layer to Canvas and Layer > Fit Layer to Selection resample an unlocked pixel layer and its mask proportionally into the canvas or active selection while leaving editable text to the text-fit commands. Layer > Fill Layer to Canvas and Layer > Fill Layer to Selection cover those targets and crop the layer as needed. Layer > Crop Layer to Canvas and Layer > Crop Layer to Selection trim pixel layers and masks to the overlapping target bounds without scaling. Layer > Rotate Layer 90° CW and Layer > Rotate Layer 90° CCW apply undoable quarter-turn rotation deltas; Layer > Flip Layer Horizontal and Layer > Flip Layer Vertical mirror the selected raster or text layer's pixels and mask without flipping the whole document; Layer > Reset Layer Transform restores an unlocked raster or text layer to x 0, y 0, and rotation 0 in one undoable step. The Inspector's Layer Position section exposes the same X/Y, degrees rotation, nudge, fit, fill, crop, anchor, quick 90-degree rotate, flip, reset, center, and align controls beside the selected layer's live geometry, with 1 px and 10 px nudge steps; its Handoff preview exports CSS, HTML, or HTML+CSS snippets for that layer's geometry. The same Copy Layer Position CSS, Copy Layer Position HTML, and Copy Layer Position HTML and CSS actions are available from the Layer menu, command palette, and layer-row context menu. Use Layer > Layer Bounds to Selection, or Layer bounds to selection from the Layers panel context menu, to turn the selected non-group layer's document footprint into an active rectangular selection. The Layer menu and layer-row context menu also include add, subtract, and intersect variants for combining layer bounds with the current selection. Use Layer > Text to Selection, or Text to selection from the Layers panel context menu, to turn rendered type alpha into an active selection for masks, fills, and effects. The Layer menu and text-layer context menu also include add, subtract, and intersect variants for combining editable type with the current selection. Use Layer > Rasterize Text Layer, or Rasterize text from the Layers panel context menu, when you want to keep the rendered pixels but stop treating the layer as editable type.

## Adjustments And Filters

The Inspector edits the selected layer's effect stack. Its dock badge summarizes the selected layer's live
effects and layer styles. Effects are non-destructive AdjustmentNode entries, so changing a parameter re-renders the
layer without baking the result into pixels.

There are **61** operations across eight categories: Tone (11), Color (14), Blur (5), Sharpen (3), Noise (4),
Pixel (1), Stylize (14), and Distort (9). Use the registry-driven Filter and Image menus to browse the current
operation labels and parameters; the count can be regenerated with `npm run stats`.

Each effect has an Effect Opacity (Fade) control that blends its result with the preceding input in that layer's effect stack, so any filter can be dialed back. The Filter and Image menus are registry-driven, so newly registered operations appear automatically.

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
- **Magnetic lasso (Intelligent Scissors)** on **Shift+W**. Click to drop an anchor; the boundary between
  anchors follows the strongest edge instead of a straight line. **Backspace** removes the last anchor,
  **Enter** or a click on the first anchor closes the boundary, and **Esc** cancels it. Tool Options add
  **Edge contrast** (raise it to make faint edges attract the path) and a **Merged / Layer** edge source,
  and share the combine-mode and feather controls with the other selection tools. The dotted live segment is
  a preview only: nothing enters the selection or History until the boundary closes. If you move very far
  from the last anchor, the preview turns into a dashed grey straight line — drop an anchor closer in and
  edge snapping resumes.
- Wand/fuzzy select. With **Preview** enabled in Tool Options (the default), moving the pointer over
  the canvas shows a lower-emphasis marching-ants preview of the current tolerance without changing
  the selection or History. The preview follows **Contiguous**, diagonal connectivity, **Sample
  merged**, antialiasing, and feather settings; changing those controls recomputes the same hovered
  point. After hovering a seed, dragging the **Threshold** readout temporarily shows that seed's live
  outline during the scrub, then hides it on release until the pointer returns to the canvas. Turn
  Preview off when the live outline is distracting. It also clears when the pointer leaves the
  canvas, the tool changes, or you press Escape.
- Select all, none, invert, feather, grow, shrink, and border.
- **Select ▸ Color Range…** selects every matching pixel in the merged image, not just the region you
  clicked. Choose the reference color, what to compare (composite, a single channel, alpha, or hue,
  saturation, value), the threshold, feather, edge smoothing, and how it combines with the current
  selection. The canvas previews the match live while the dialog is open; **Select** commits it as one
  undoable step.

Selections can replace, add, subtract, or intersect. Paint/fill and adjustment/filter clipping respect the active selection where the operation supports it.

Layer masks can be added from white, black, or the current selection. Mask edit targets allow painting into the mask instead of directly into layer pixels.

### Quick Mask

**Select ▸ Toggle Quick Mask** (**Shift+Q**) shows the selection as an image you can paint instead of
an outline you drag. While it is on, the unselected area is tinted red at 50% opacity (a feathered
edge reads as a soft red ramp), marching ants pause, and the **Brush**, **Pencil**, and **Eraser**
paint the selection mask itself: white paints selection in, black paints it out, grays select
partially, and the eraser always removes selection regardless of the foreground color. Brush size,
hardness, opacity, flow, and custom brush tips all apply; symmetry painting is off while quick mask
is active. Each stroke is one undoable step, and entering or leaving quick mask converts nothing —
the selection you painted is exactly the selection you keep, including fractional feathered coverage.
The other paint and fill tools (bucket, gradient, clone, heal, dodge/burn, sponge, blur/sharpen,
smudge, liquify) pause while quick mask is on, and Filter-menu operations keep targeting the layer,
not the mask — use Select ▸ Feather, Grow, Shrink, or Border to shape the mask itself.

## Painting And Filling

Paint tools operate on the active raster layer or mask edit target.

- Brush and pencil support size, hardness, opacity, flow, spacing, and paint blend mode options.
- Brush and Eraser can use image tips from the **Brush Tips** picker in Tool Options. Choose one of four
  deterministic starter tips or **Import Tip…** to add a grayscale PNG to the local library (up to 24 custom
  tips). Black supplies full coverage, white is transparent, and PNG alpha also limits coverage. Images larger
  than 512 px are downscaled; images over 4096 px on either edge are rejected. Set a fixed angle or choose
  **Follow** to rotate the tip with the stroke direction. Brush and Eraser remember separate tip choices for the
  current session. Hardness applies only to **Round (default)** because image tips define their own edges.
  Custom tips stay in this browser's local storage: they are not embedded in `.gimpshop` projects, included in
  exports, or exposed to automation. Delete a custom tip from the picker to remove its locally stored image.
- Brush, Pencil, and Eraser offer **Off**, **Vertical**, **Horizontal**, **Both Axes**, and **Radial**
  symmetry. Radial repeats the stroke through **2–16** segments around the document center; choose
  **Rotations** for one copy per segment or **Mirrored** for a reflected mandala. The default radial
  setup is six rotations, the guide updates with the controls, and one drag remains one History step.
- Eraser removes alpha.
- Bucket fill uses threshold and sample settings.
- Gradient supports shape, color mode, working color space, dithering, and reverse direction.
- Clone stamp paints sampled pixels (Alt-click to set the source).
- Healing Brush paints sampled texture while blending it into the destination tone (Alt-click to set the source).
- Dodge / Burn lightens or darkens Shadows, Midtones, or Highlights with GIMP's exposure curves. Sponge
  saturates or desaturates in perceptual HSL. Both preserve alpha, honor the current selection, and keep
  overlapping dabs in one stroke non-compounding.
- Blur / Sharpen paints GIMP's normalized 3×3 Convolve matrices from the pristine stroke-start pixels, so
  repeated passes within one drag do not recursively filter the result.
- Smudge carries a persistent pixel pickup buffer along the stroke. It is intentionally iterative, uses no
  paint-color flow or no-erasing option in this version, and retains full-layer snapshots for Undo.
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

## Vector Layers

The Shape and Pen tools create **vector layers** — normal raster layers that carry an editable geometry
sidecar. The pixels are re-rendered from the geometry every time you change it, so what you see and what
the document stores can never disagree. Because the layer type is unchanged, a vector layer composites,
masks, clips, takes adjustments and layer styles, and warps through the perspective transform exactly like
any other layer.

Drawing shapes:

- Pick the **Shape** tool (Shift+P) and choose Rect, Ellipse, Line, or Polygon in the options bar; Polygon
  adds a **Sides** slider for 3–12 sides.
- Drag on the canvas to create the layer. **Shift** constrains to a square or circle and **Alt** draws from
  the centre, the same as the Marquee.
- New shapes are **fill-only** by default. Fill takes the current **foreground** swatch; turning **Stroke**
  on takes the current **background** swatch and shows a **Width** slider. The FG/BG chip in the options bar
  shows exactly which colors the next shape will use. A Line is always stroked, because an open path has no
  interior to fill.

Drawing paths:

- Pick the **Pen** tool (P). Click to drop a corner anchor; click and drag to pull symmetric handles and
  make a smooth anchor. The anchors, handle arms, and the pending segment are drawn on the canvas as you go.
- Click the first anchor again (within about 4 px) to close the subpath and commit it.
- **Enter** commits an open path, **Backspace** removes the last anchor, and **Escape** cancels the whole
  path — the same keys the Magnetic Lasso uses. Switching tools or documents also abandons an unfinished path.
- An open path is always stroked so the committed layer is visible.
- With the Pen selected over an existing shape or path layer, that layer's outline and anchors are drawn for
  orientation. To edit them, switch to **Direct Selection (A)**: click an anchor or handle to select it, drag
  to move it (a handle drag mirrors the opposite handle; **Alt** breaks the tangent), and nudge the selected
  anchor with the **Arrows** (Shift for 10 px — a run of presses is one History entry). **Esc** abandons a
  drag with no History entry. The Inspector's vector section reflects the selection and adds **Convert
  anchor** and **Delete anchor**; delete refuses to take an open subpath below 2 anchors or a closed one
  below 3.

Editing and converting:

- The Inspector shows a **Shape layer** or **Path layer** section with the shape and anchor counts, fill and
  stroke toggles, colour swatches, and stroke width. These controls edit the layer's first shape.
- **Layer ▸ Vector ▸ Vector Path to Selection** turns the layer's rendered coverage into a live selection.
  It works on locked layers, like Text to Selection.
- **Layer ▸ Vector ▸ Rasterize Vector Layer** drops the geometry and keeps the pixels. It is reversible —
  Undo restores the editable geometry. Locked layers refuse it.
- Both commands are also on the Layers panel context menu and in the Inspector's vector section, and each is
  a single History step.

## Transform, Crop, And Image Operations

Available transform/image operations include:

- Move and arrow-key style nudge workflows.
- Free transform for active layer edits. With the Free Transform tool active, the selected raster or text layer
  shows eight handles plus four rotate arcs. Drag a **corner** to warp the layer in perspective; drag an
  **edge midpoint** to skew it (the edge slides along its own direction, so the opposite edge stays put);
  drag outside a corner, or on a rotate arc, to rotate, holding Shift to snap to 15° steps. Dragging inside
  the box scales it, and once a perspective is active, dragging inside moves the whole warped layer. The
  edit is non-destructive — the pixels are untouched — and previews live while you drag. Press Enter to
  commit, Esc to cancel. A drag that would fold the layer onto itself is refused: the handle simply stops.
  While a perspective is active, the Inspector's Layer Position section shows a **Perspective active** row;
  its Reset button, Layer ▸ Reset Layer Transform, and the layer-row context menu all clear the perspective
  along with position, rotation, and scale. Perspective survives `.gimpshop` save/open, but PSD and
  OpenRaster export warn that it cannot be preserved — the exported picture still looks right, the warp just
  stops being editable there.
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
- CMYK Halftone (Image menu): a print *look* rendered in RGB, not a colour separation — four
  rotated process-colour dot screens composite to an authentic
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

**Canvas annotations.** Choose **View > Add Annotation** (or search `add annotation` in the command palette), then
click a point on the image and type the review note. The pin stays at that document coordinate while you pan, zoom,
or resize the window; it remains a constant, usable screen size. Click or focus a pin to edit it, drag to move it,
use arrow keys to nudge it (Shift+arrow moves 10 px), and press Delete or Backspace to remove it. **View >
Show/Hide Annotations** hides every pin without changing the document or its history. Annotations save in native
`.gimpshop` projects for review and handoff, but they are never image content: they do not appear in exports, copied
composites, flattened images, snapshots, history thumbnails, or Agent Run previews.

**Pixel provenance.** Choose **View > Inspect Pixel Provenance…**, then click one image pixel. The read-only dialog
shows the actual GPU-rendered source, adjustment, layer-style, mask, opacity, and blend checkpoints that produced the
final color—no document change, history entry, or export is created. Rows retain pipeline order, while a ΔE contribution
bar and headline identify the largest evaluated change. Consecutive changes below ΔE 1.00 are grouped as “no visible
change”; activate that row with Enter or Space to expand the exact intermediate values. Every swatch includes HEX,
RGBA8, and (when the browser supports float readback) RGBA16 numeric values. Rows marked **Full-resolution value** use
the actual full-size renderer because a spatial or structural operation cannot truthfully be isolated to one texel. If a
very long stack reaches the displayed stage cap, omitted rows are not ranked.

**Appearance (theme and accent).** Edit > Preferences has an Appearance section to switch between the Dark and Light
themes and to pick an accent color (eight curated presets plus a custom color picker). View > Switch to Light/Dark
Theme toggles the theme directly. Your choice is saved locally and applied before the app paints, so there is no flash
on reload; the solid canvas surround follows the theme too. Accent color identifies selection, focus, and state;
primary actions retain a stable contrast-safe blue fill and destructive actions a contrast-safe red fill, regardless
of the accent you choose. Clear field and segmented-control boundaries stay distinct from panel dividers.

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

**Visual history scrubber.** History rows show a small composite thumbnail when that retained state can be read from
the renderer; an unavailable renderer or a state that has not yet been rendered shows a quiet placeholder instead of
blocking the panel. Hover a row to show its cached composite over the canvas, or Tab to the row for the same preview
with a keyboard. Leave the row or move focus away to restore the live canvas. This is strictly a view-only inspection:
scrubbing does not change the document revision, save state, undo/redo stacks, recovery data, or project content.
History thumbnails use a bounded local cache whose retained bytes are included in the History Memory stat; closing the
panel or changing documents cancels pending thumbnail work.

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
- Cmd+J: duplicate the selected layers (or the active layer when it is the only selection).
- Cmd+G: group the selected layers (or the active layer when it is the only selection).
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
- Cmd+T: Free Transform.
- M: Marquee, repeated press cycles shape.
- L: Lasso.
- Shift+W: Magnetic Lasso.
- W: Wand.
- C: Crop.
- B: Brush.
- N: Pencil.
- E: Eraser.
- G: Gradient.
- Shift+G: Bucket Fill.
- S: Clone.
- J: Healing Brush.
- O: Dodge / Burn.
- Shift+O: Sponge.
- U: Smudge.
- Shift+U: Blur / Sharpen.
- Shift+L: Liquify.
- T: Text.
- P: Pen.
- A: Direct Selection, to edit path anchors.
- Shift+P: Shape.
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

Use Save Project for the native .gimpshop format. It is a zip-based project package with a JSON manifest plus layer, mask, and selection assets. Use this format when you need to preserve layers, masks, effects, styles, text metadata, ruler guides, and pinned canvas annotations.

Use Export for flattened output formats:

- PNG for lossless transparency.
- JPEG for smaller photographic output with a matte.
- WebP for modern compressed output.
- TIFF for print handoff — 8-bit, or 16-bit deep color on devices with the float compositing
  pipeline. Both embed the generated sRGB profile and follow the
  [color-managed output policy](adr/0017-color-managed-output.md); 16-bit exports at the
  native document size.

Use Quick Export PNG when you want the fastest flattened PNG output.

**Clipboard image scale.** File > Copy to Clipboard and Edit > Copy Composite keep their existing
native-size action and add a **Copy at Scale** submenu for 75%, 50%, or 25% PNG copies. Edit > Cut Pixels
offers the same scales for the clipboard image while erasing the exact original-resolution selection from
the active raster layer. Cmd+C and Cmd+X continue to use native size.

Save, Export, Quick Export, Copy Composite, Stamp Visible, Flatten, and recovery snapshots always use the canonical
**After** result. The temporary Before-effects side and divider are never written into a project or flattened output.
Canvas annotations, guides, selection ants, cursors, and other editor overlays are also never written into those
pixels.

**Automatic session recovery.** While a tab has unsaved changes, the editor schedules a private crash-recovery
checkpoint 2.5 seconds after editing pauses. It stores structured document metadata plus RGBA8 layer, mask, and
selection tiles in local IndexedDB storage, bounded to 24 records, 256 MiB per record, and
512 MiB in aggregate. If a tab crashes or is closed by accident, the next time you open the editor it offers to
**Restore** your previous tabs or **Discard** them. Saving a project clears that tab's checkpoint; recovery data stays
on this device and is never uploaded. This is a safety net, not a replacement for Save Project — export or save your
work to keep it permanently.
