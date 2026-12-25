# Documents, tabs, and file formats

**Quick start:** open or create a document, save the editable work as `.gimpshop`, and choose an export only after deciding what the recipient needs. Keep the source until an interchange import has been checked.

This chapter covers how a document begins, how several documents coexist in tabs, and every file
format GIMPshop Web can read or write. It is the reference for "which format keeps my layers?",
"why did that file refuse to open?", and "what exactly is inside a `.gimpshop`?".

Everything here works in both the Essentials and Pro workspaces and in every build, unless a
section says otherwise. Nothing in this chapter uploads anything: files are read by the browser,
processed on your GPU, and written back out as ordinary browser downloads.

## What a document is

A document is the unit the editor works on. It holds:

- a **name**, a pixel **width** and **height**, and a **dpi** (authoring density);
- **color settings** and, when the source file carried one, the **embedded ICC profile** bytes;
- **guides** and **annotations** (document-space pinned notes);
- an ordered **layer** list with groups, plus the **active layer**;
- the current **selection**;
- a **revision** counter that increases on every committed change.

Two hard size ceilings apply. A project dimension may not exceed **16,384 px** per side
(`MAX_PROJECT_DIMENSION`), and a document must additionally fit your device's WebGL2 maximum
texture size, which is usually the smaller of the two. Files that exceed the device limit are
refused rather than silently cropped; images that exceed it on open are downscaled to fit, with a
warning (see "Opening flat images").

## Starting a document

### New Canvas (Cmd/Ctrl+N)

**File ▸ New Canvas…** opens the **New Canvas** dialog. It contains:

- **Recent**, the last five sizes you made a canvas at, once there are any, kept on this device;
- eight presets (see below). Recent sizes and presets are drawn as pages in their own proportions, and fill in width,
  height and DPI;
- **Width** and **Height** fields, with a **Swap width and height** button and, when a document of
  another size is open, **Use Open Document’s Size**;
- **DPI**, accepting 1–1200;
- a **Fill** choice: **Transparent**, **White**, **Foreground**, **Background**;
- a **Create Canvas** button.

A line under the title sums up the size, DPI and fill.

Foreground and Background fills use the current color swatches at the moment you press Create.

### Canvas presets

The preset buttons set width, height and DPI — fill stays as you left it.

| Preset | Size | DPI |
| --- | --- | --- |
| Post | 1080 × 1350 | 72 |
| Square | 2048 × 2048 | 72 |
| Story | 1080 × 1920 | 72 |
| Banner | 1500 × 500 | 72 |
| HD | 1920 × 1080 | 72 |
| Postcard | 1800 × 1200 | 300 |
| Letter | 2550 × 3300 (US Letter) | 300 |
| A4 | 2480 × 3508 | 300 |

HD, Letter and Square also appear in the Project Hub's Start section, after **Quick Canvas**. **Letter** is
**8.5 × 11 in at 300 DPI**, creating a **2550 × 3300 px** transparent canvas. In both workspaces they are in **More ways to start ▸ Blank Canvas**.

### Quick Canvas and the new-tab button

Two paths skip the dialog and create a **1600 × 1000 px, 72 DPI, transparent** document
immediately:

- **Quick Canvas** in the Project Hub's Start section, the first canvas card under **More ways to start**
  (accessible name: "Create a quick 1600 by 1000 pixel transparent canvas").
- The **+** button at the right end of the document tab strip (named and tooltipped **New Canvas**).

### The Project Hub Start tiles

The Project Hub is the front door. Its **Start** section is the same in both workspaces:

- The **drop area** comes first. Drop photos on it, or anywhere in the window, or press **Choose
  Photos…**. Several photos or a folder become one project; one photo opens in the editor.
- **Import Folder…** sits beside it on browsers with a directory picker. It adds up to 5,000
  supported files from six folder levels to one project, without opening photo tabs.
- **Try a sample** offers one sample photo and one sample project of six photos.
  With no photo open, **Try a Sample** in Ask opens the same sample photo.
- **More ways to start** — one disclosure, closed by default and remembered on this device — holds
  **New Project…**, **New Canvas…**, **Paste Photo**, **Open Folder in Tabs…**, **Quick Canvas**, the
  canvas presets, **Make Marketplace-Ready Images…**, **Prepare Image Sizes…** and **Open Sample
  Document**. Without a directory picker, **Open Folder in Tabs…** becomes **Select Multiple Photos…**.

### Sample documents

**Try Sample** (in the Pro File menu; in **Search Commands (Cmd+K) → Try Sample** in Essentials) opens a layered demo with masks, effects, and editable pixels. The three
guided variants — **Editable type**, **Live stack**, **Handoff ready** — open the same sample and
focus the relevant panel (Adjust, Layers, Adjust respectively). They are no longer cards on Start; in the Pro File menu they are
titled **Try Sample: Editable Type**, **Try Sample: Live Stack**, and **Try Sample: Text as Code**
(the palette shows the same names; automation still registers the third as **Try Sample: Handoff**). The palette also understands intent phrases such as
`editable type demo`, `live stack mask`, and `handoff css sample`.

### Refusals when creating

- Too large: `A <width> × <height> px canvas is too large for this device. Each side can be up to
  <max> px.` where `<max>` is your device's maximum texture size.
- A document whose retained bytes would exceed the session budget is refused before any texture is
  allocated, with the byte-admission refusal message.

## Opening files

### The picker (Cmd/Ctrl+O)

**File ▸ Open…** uses the File System Access picker where the browser supports it, which captures a
re-grantable file handle so the same file can be reopened later without a fresh prompt. Elsewhere
it falls back to a hidden multi-file input. The input accepts:

```
.gimpshoproj, .gimpshop, .ora, .psd, .psb,
application/x-gimpshop-project, application/x-gimpshop,
image/openraster, image/vnd.adobe.photoshop,
image/png, image/jpeg, image/webp, image/*
```

### Open Folder in Tabs

**File ▸ Open Folder in Tabs…** (command id `editor.file.open-folder`) uses the directory picker when
available, otherwise the multi-file picker. Directory scanning matches by name only, so it finds
`.gimpshoproj`, `.gimpshop`, `.ora`, `.psd`, `.psb`, and the image types listed under
[Opening flat images](#opening-flat-images). Every
match opens into its own tab, except `.gimpshoproj`, which is always routed to a Library project
import and opens no tab. If nothing matches you get `There is nothing in that folder the editor can open.`;
if the tab limit is reached partway through, the rest stay unopened with
`N files not opened. Up to 24 documents can stay open at once. Close some tabs, then open the rest.`

### Open Recent

**File ▸ Open Recent…** lists remembered files. When a re-grantable handle was captured, reopening
uses that exact handle after a permission re-check. The chosen row and search stay visible while
the attempt is pending or needs attention. **Try Again** retries that same handle;
**Choose Again…** lets you locate a file yourself when access is unavailable. When the file has been
moved or deleted, **Remove from List** takes it off this list, along with its thumbnail and saved
access. It never deletes the file itself.

The footer offers **Open…** once, for any file; **Clear Recent** appears beside it only when there
are remembered files to clear. With an empty list, focus starts on **Open…**.

A list of five or more files has a search field. **↓** moves from it into the rows, **↑** and **↓**
move between rows, and **Enter** in the field opens the first match. A shorter list has no search and
starts on the newest file.

The dialog closes after a confirmed document open. An unconfirmed open does not prove that a
portable Library project import failed; inspect the native result before retrying. Closing the
dialog retires its feedback, but an already admitted native open can still finish.

### Drag and drop

Drop files onto the Start screen or the canvas. On the Start screen, dropping or pasting a photo
always opens it as a visible document tab; on the canvas, the overlay tells you what will happen:
"Drop image to place as layer, project to open" when a document is open, "Drop image or project to
open" when none is.

- **One plain image, dropped or pasted on the Start screen** → opens as a visible document tab,
  even if other documents are already open.
- **One plain image, dropped or pasted onto an open canvas** → placed as a new layer above the
  active layer.
- **One project file** (`.gimpshop`, `.ora`, `.psd`, `.psb`) → always opened, never placed.
- **One `.gimpshoproj`** → dispatched before any document sniffing to a Library project import, so
  it is never opened as a document and never placed.
- **Several files** → each opens into its own tab, subject to the tab limit.
- **Nothing supported** → one file is named with its reason and what to do. Several share
  `None of these N files can be opened. The files are unchanged.` and the list of types that open.

### Place as Layer

**File ▸ Place as Layer…** inserts an image above the active layer, centered, in the current
document, with the transform frame on it; a dropped photo arrives the same way. **Enter** gives back the tool you had. It is disabled without a document. Layered formats (`.gimpshop`, `.ora`, `.psd`) are not
placed: `“<name>” has its own layers, so it can’t be placed as one. Your photo is unchanged.` The
notice’s **Open in a Tab** button opens that same file in its own tab.

A logo you use often can live in a [brand kit](project-hub.md#brand-kits): **File ▸ Brand Kits…**, then
**Place Logo**.

### Replace Contents

**File ▸ Replace Contents…** swaps the pixels behind the selected raster layer while keeping
everything that makes it *that* layer: its place in the photo, rotation, perspective
corners, mask, layer styles, adjustment nodes, blend mode, opacity, clipping, and place in the
stack. Use it to drop a new photo into a mockup you have already positioned and masked.

A new image of a different shape keeps its own proportions, centered where the old one was: it still
fills the photo if the old one did, and otherwise stays inside the old one's place. A layer with a mask
or a perspective, or one you stretched, keeps its exact box, so the new image takes that shape; the
mask is resampled to match rather than being discarded.

It is one undo step, and it refuses a locked layer, a text layer, or a shape layer — those two
redraw themselves from their own text or geometry, so replaced pixels would be overwritten by the
next edit.

You do **not** need this to transform without losing quality. Every raster layer already scales,
rotates, and warps non-destructively — the pixels are stored at their original size and the
transform is applied when the canvas is drawn — and adjustments and filters are likewise
non-destructive on every layer (see [Layers](layers.md#smart-objects)).

Placing also refuses while an edit is in flight (`Finish or cancel the active edit before placing an
image.`) and if the document changed during the decode (`The document changed while the image was
being placed. Try again.`).

## Document tabs

The tab strip sits above the canvas. Its parts, left to right: a **Projects** return button
(tooltip **Back to Projects**). For a photo in a project the button shows the project's name and opens
that project (**Back to “<project>”**); while the project holds only this photo under the same name, it
reads **Projects** and still opens that project (**Back to “<project>” in Projects**). Then come the tab
list, **Open Documents**, and the **+** new-tab button.

Each tab shows a dot and the document title. The dot turns accent-colored when that document has
unsaved changes. It tracks the exact opened or saved state: undoing back to that state clears the
unsaved mark, and redoing marks it unsaved again (including when older steps have been trimmed or
coalesced). A project photo saved only to a file keeps its mark until its project has the edits.
Hovering a tab shows its full name, the project it belongs to (with the photo's name there, when it
differs) and the file it was opened from.

Drag a tab along the strip to put it where you want it; a line shows where it will land, and **Esc** puts it back.
With a tab focused, **Shift+←** and **Shift+→** move it one place.

When tabs extend beyond the available width, previous/next controls or the mouse wheel reveal more of the row.
The active tab stays visible when another editor action selects it without taking keyboard focus
away from that action. Reduced-motion preferences apply to tab scrolling.

**Open Documents** lists full names, original tab positions, current/unsaved state and retained
memory. Search by name or choose **Unsaved only** to narrow the list. Filtering keeps each tab's
original position number. Selecting a result closes the list only after that tab becomes
active; a refused switch leaves the list available. The same list is available in the Hub.
Its **Review Recovery Copies** action also works when no document is open.

You can also open the finder through **Window → Open Documents…** or Search Commands, including
from the Hub or Zen. With search focused, **Up/Down** inspect results and **Enter** requests the
inspected document. Modified **Home/End** jump to the first or last result; bare Home/End still edit
the search text. Browsing never changes the active document. If the inspected tab disappears,
choose another result explicitly before Enter can activate it. Refused activation preserves the
query and filters, and closing or leaving the originating view retires delayed navigation.
If the finder's dialog cannot load, a dismissible notice leaves the editor available. It does not
reload the app or retry the navigation automatically.

### Reviewing tabs to close

In **Open Documents**, choose **Review Tabs to Close…**. Search full names or use **Unsaved only**,
then choose the tabs you intend to close. Nothing is selected automatically. Filtering leaves
chosen tabs in **Complete Chosen Set**, including tabs hidden by the filter.

Choose **Review Chosen Tabs**, inspect a target, then use **Close This Tab** for that target. Each
close requires its own gesture and passes through the ordinary native close decision. **Save and
Close** works on a tab in the background too: it switches to that tab, saves its file, then closes
it. A download alone does not prove a file was saved. Closing releases the tab's live editing
session and Undo history, so Undo cannot reopen it.

**Skip This Tab** leaves that tab open. **Done** or **Stop Review** ends future close gestures;
an already admitted Close or Save finishes normally. Results distinguish confirmed closure,
cleanup trouble, cancellation, refusal and an unconfirmed close. Uncertainty suspends further
closing from that review: inspect the editor's recovery guidance before proceeding. When the final
tab is confirmed closed, the results remain available in Project Hub until **Dismiss Results**.

Changed source or foreground context retires the review. **Review Remaining Tabs** requires
a fresh choice from the original visit's surviving roster and preserves earlier outcomes. New
tabs require a new visit. One visit retains at most 24 close attempts; dismiss it and reopen the
workflow to continue beyond that limit. The review loads on first use; a loading failure leaves
the editor available and never starts a close automatically.

### Limits

- **24 documents** open at once. At the limit the **+** button disables with the tooltip
  `Up to 24 documents can stay open at once. Save and close a tab before opening another.` **New Canvas…**, **Open…** and
  **Open Folder in Tabs…** say so before they open anything, and other open paths report the same sentence.
- There is no fixed memory limit per tab. The editor keeps tabs you are not looking at in storage on
  this device, so how many large documents fit depends on the device.

The retained-memory readout counts float16 RGBA layer source textures, RGBA8 masks, the float32 selection,
the compositor's effected-layer cache, and history's tracked GPU snapshots — not just visible
pixels.

### Switching, and why it is lossless

Click a tab, or use the keyboard inside the tab list: **Left/Right arrow** move between tabs,
**Home** and **End** jump to the first and last, **Delete** or **Backspace** closes the active tab.

**Window ▸ Next Photo** and **Window ▸ Previous Photo** go through the open photos in the order of the tabs and
start again at the end. In the Mac app their keys are **Ctrl+Tab** and **Ctrl+Shift+Tab**; quick presses count, and the
last photo is the one that stays. In a browser those keys belong to the browser's own tabs.

The strip announces when an operation is busy. After a switch or close started from the strip,
focus follows the document that actually remains active once the operation settles. A refused
switch or canceled close keeps the original active tab; moving focus elsewhere while waiting
preserves that choice. Retained-memory information remains a separate readout.

An interrupted strip action can retain its intended document and the native reason beside the tabs.
Retry starts a fresh action, including any new Close confirmation or Save decision. A completed
close with cleanup trouble is reported separately and cannot be repeated from that notice. Moving
to another document or starting another tab action retires the earlier recovery.

Each tab keeps its own complete session: document, layers, GPU pixels, undo and redo history,
viewport, active layer, selection, saved selections, and dirty state. Switching never round-trips
through PNG or `.gimpshop`, so source precision, hidden pixels, and the full undo timeline stay
live from tab to tab.

### Document Info

**File ▸ Document Info…** shows the open document's size, resolution, layers and color profile, the image file it was
opened from, and where it is saved. A document opened from a project photo also shows the camera and saved versions.

### Closing

In the Mac app **Cmd+W** (**File ▸ Close Photo** in the system menu bar) closes the photo and **Shift+Cmd+W** the
window; with no photo open Cmd+W closes the window.

Close with the tab's **×** (tooltip **Close Photo**, or **Close Photo (unsaved changes)** when
dirty), by middle-clicking the tab, or via **File ▸ Close Photo** — which is classed as a
*destructive* command because it discards the document with its layers and undo history.

Right-click a tab, or press **Shift+F10** on it, for **Close Photo**, **Close Others**, **Close to the
Right**, **Close Saved** and **Duplicate**, plus **Show in “&lt;project&gt;”** for a project photo. The rows that
close several tabs close them one at a time, each with its own question when it has unsaved changes;
**Cancel** on any of them leaves that tab and the rest open. **Duplicate** opens an unsaved copy in a new tab,
with its own History and no link to the original's file or project. **File ▸ Duplicate Document** does the same for
the open document. **Show in “&lt;project&gt;”** opens the project at that photo.

**File ▸ Close All Photos** closes every open photo. It asks about the unsaved ones first, one at a time, or takes **Save All and Close** for all of them; **Cancel** leaves that
photo and the rest open.

A dirty tab raises the **Close Photo** dialog: *“&lt;title&gt;” has unsaved changes. They will be
lost if you close without saving.* with **Cancel** and **Close Without Saving**. Clean tabs close immediately.

**Save and Close** appears only for a project opened from a file on this device through the File
System Access API; it is then the one primary, last, with **Close Without Saving · Cancel · Save and
Close** in the footer, and the dialog names the file it writes. In Firefox and Safari, and for any new canvas, imported image or recovered
tab, the dialog offers **Save a Copy** instead (**Close Without Saving · Cancel · Save a Copy**)
and says *Save a Copy downloads a file. This document stays open until you close it.* Choosing **Save a Copy** sends
the copy to browser downloads and returns to the close decision with your unsaved state and recovery
data intact until a confirmed on-disk write. A background tab whose opened file can be rechecked
also offers **Save and Close**: it switches to that tab, saves its file, then closes it.

Closing the last tab returns you to the Project Hub with an empty tab ready.

### When a tab operation is blocked

Tab operations fail closed rather than half-finishing. You may see:

- `Another photo is still opening.`
- `Your last change is still being worked out. Try again when it is done.`
- `The text you are typing on “<photo>” could not be finished. Go back to it, press Apply or Cancel, then try again.`
- `An edit on “<photo>” is still open. Finish or cancel it on the photo, then try again.`
- `You are still drawing on “<photo>”. Finish that first, then try again.`
- `The editor could not switch tabs. Your current work is still open. Try switching again.`
- `The editor could not confirm the tab closed. Check which tabs are open and save your work before
  trying again.`
- `The tab closed, but the editor could not finish freeing its memory. If the editor slows down, save
  your other work and reload.`

An unfinished effect adjustment directs you to the Adjust panel's recovery controls. Choose **Finish
Adjustment**, **Cancel Adjustment**, or, after a conflict, **Keep Current State**, then retry the tab
action. A close confirmation also rechecks the current editing state before replacing the document.

If opening a new tab fails, the previous document is restored and the half-created tab is removed.

## Document isolation

"Isolation" means two different things, both worth knowing.

**Tab isolation** is the ordinary case described above: one live session per tab, no shared state,
no serialization on switch.

**Automation document isolation** is a stricter, temporary lease. Some automation and review flows
open a *transient* document — for example to render a local preview — take an exclusive lease on it,
do the work, then restore your original document and tab before returning control. While a lease is
held, the editor chrome is made inert. The lease is fenced by exact document object, revision, and
tab identity, so a stale or foreign document can never be mistaken for the leased one; if a check
fails you get `Automation lost its leased document tab.` or an isolation-integrity error and the
work is abandoned rather than applied.

If safe restoration cannot be verified, the session enters terminal quarantine: a non-dismissible
**Automation Recovery Required** dialog blocks editing. There is no automatic recovery or retry;
**Reload GIMPshop Web…** opens a second confirmation, and **Stay Blocked** leaves the session
blocked. Reloading may discard unsaved browser-session work.

Transient documents also refuse to start while other work owns the canvas, with messages such as
`Finish or cancel the active text edit before opening a transient automation document.` and
`Wait for the current canvas operation before opening a transient automation document.`

## The native project format: `.gimpshop`

### Saving

**File ▸ Save** (Cmd/Ctrl+S) saves a photo opened from a project as a version in that project.
Choose **Save a Copy as File…** to download an editable `.gimpshop` copy of that photo.

You can press Save at any moment. A number typed in a field and words typed on the photo are taken over first.
A filter, a fill, a resize, or another photo still coming to the front is waited for: the status bar shows
**Saving…**, and the save runs by itself once the change is done.

For documents opened outside a Library project, use these file commands.

- **File ▸ Save to Projects** (Cmd/Ctrl+S) saves a standalone image into your local Projects library,
  while **File ▸ Save Project File** downloads a `.gimpshop` archive.
- When you opened an existing `.gimpshop` file, **File ▸ Save Project** (Cmd/Ctrl+S) writes the archive using the current project file name. It
  writes back to a retained writable `.gimpshop` handle when one exists and permission is granted;
  otherwise it downloads a copy.
- **File ▸ Save Project As…** opens the **Save Project As** dialog: a **File name** field with a
  preview (`Downloads as My Photo.gimpshop`, or `Blank names download as Untitled.gimpshop`) shown
  only when the download name differs from what you typed, the note *"This downloads a new file, and
  Save stops updating any file on this device that this document was opened from."*, and a
  **Save** button (**Save as Download** where the browser has no Save dialog; **Save Copy** for a photo from a project). While saving, the dialog shows progress and prevents duplicate
  submission or dismissal. Before delivery, refusal keeps the typed name and a retryable error.
  After delivery, the dialog closes and a notice names the file and where it went. When the result is
  uncertain, or the editor could not finish every step, the dialog stays open to say so until you
  choose **Done**; saving again requires reopening Save As. **Cancel** remains available before submission.

An unfinished effect adjustment blocks saving with guidance to **Adjust**. Finish or cancel the
adjustment, or choose **Keep Current State** if its context changed, then save again. Recovery does
not resume a refused save automatically; **Save Project As…** may be needed for a separate copy.

**Save Project As…** and saves without a writable opened-project handle produce a browser download.
An ordinary **Save Project** with a retained writable handle requests permission and writes that
opened `.gimpshop` in place. File names are sanitized: characters outside `a-z 0-9 . _ -` and space
become `_`, runs of whitespace collapse, an empty name becomes `Untitled`, and a single `.gimpshop`
suffix is applied.

An in-place success reports `Saved to <file> · on disk`; a download reports `Sent <file> to your
browser downloads — check that it arrived; the browser owns the copy.` The dirty dot clears only
when the captured document is still current. If
the tab changed while the archive was being built, the corresponding `Saved` or `Downloaded` toast
ends with `but the tab changed during save and remains unsaved.`

### What is inside

A `.gimpshop` is a ZIP archive with `format: "gimpshop-web"` and a numeric `version`. The writer
claims the lowest version that can carry the document honestly, so a plain document is written as
version 2 and a reader of any age can open it; a document that carries rich text runs is written as
version 3, paragraph typography or run decoration as version 4, and a layer with a non-default
**Blend If** as version 5. An image-task adjustment that uses its captured mask independently of
the current selection requires version 6. Older readers refuse that version instead of silently
changing the adjustment's appearance. Documents without that setting retain their previous
version choice. Version 2 makes exact Gradient Map ramp semantics explicit; the loader
still migrates version 1 archives locally, and an archive claiming a version above what this build
understands fails with a clear message rather than opening with silently dropped fields:

| Entry | Contents |
| --- | --- |
| `manifest.json` | Document metadata, viewport, and the full layer list |
| `layers/<id>.png` | One PNG per raster layer, at its source size |
| `masks/<id>.png` | One PNG per layer mask |
| `selection.png` | The active selection mask, when one exists |
| `selections/<id>.bin` | Each stored (named) selection, bounds-cropped 8-bit or RLE |
| `profiles/source.icc` | The embedded source ICC profile, when one exists |

The manifest carries document id, name, width, height, dpi, guides, annotations (omitted entirely
when there are none), active layer, revision, selection metadata, saved selections, color settings,
and the saved viewport (zoom and pan). Each layer entry carries everything the model holds: type,
visibility, lock, opacity, blend mode, offset, rotation, optional perspective quad, source and
composited size, mask flags, the non-destructive effect stack, layer styles, text content, vector
content, parent id, clipping flag, adjustment scope, collapse state, color label, and — for a
raster built from a user-supplied file — its source provenance record (original name, type, byte
size, and fingerprint), which is what the provenance inspector reads.

This is the only format that preserves the document as you are editing it. Use it whenever you need
layers, masks, effects, styles, text metadata, guides, and pinned canvas annotations to survive.

### Reopening

Opening a `.gimpshop` restores the document, the saved viewport, and the stored selections. Layer
ids are remapped on import, so a duplicate, or a newer version of the same file, can be open beside it without the
two colliding. A photo saved at Fit opens at Fit in the window you have now; any other zoom and pan comes back as saved. A file from an older version does not say whether it was at Fit, so its zoom and pan come back as saved too.

Reading is bounded, and a breach is an error, not a silent truncation: **512 MB** compressed
archive, **4,096** entries, **512 MB** per expanded entry, **1 GiB** total expanded, and a
**16 MB** manifest.

A file over one of the three size limits is not lost. **This File Is Too Large to Open** lists what a copy
would hold, and **Open a Copy** opens it as a new, unsaved document. Layers that fit open unchanged. When
they do not all fit, the largest are reduced to between a half and an eighth of their width and height, in
the same place on the canvas; one that still does not fit becomes an empty layer with “(left empty)” after
its name. Effects on a reduced layer are scaled with it; live text and shapes on one change size if edited.
The file itself is never written to. This works for `.gimpshop` and `.ora` files up to 4 GB, one
file at a time. Damaged files, files with too many entries, and small files that unpack to more than the
limits are still refused.

Structural problems fail the load with a named error:

- `This .gimpshop file is missing manifest.json.`
- `Unsupported .gimpshop project version.`
- `Project asset "<path>" is missing.`
- `Project layer "<name>" is missing its mask asset.`

- `Project manifest contains duplicate layer id "<id>".`
- `Document “<name>” is <W> × <H> px. This device supports up to <max> px per side. The original is
  unchanged. Try a smaller copy.`

Non-structural damage degrades instead of failing. A malformed effect, layer style, annotation, or
stored selection row is dropped individually — losing one adjustment or one parked selection is
treated as strictly better than losing the document. A malformed perspective quad or vector payload
is dropped whole rather than repaired, so the layer keeps its pixels and simply stops being
live-editable in that respect.

## OpenRaster (`.ora`)

OpenRaster is an **interchange** path, not a second native format. GIMPshop Web targets the
OpenRaster **0.0.6** baseline.

### Exporting

Under **File ▸ Export Layered File**:

- **Export OpenRaster (.ora)** — writes the editable layer stack, groups, blend modes,
  `mergedimage.png`, and a thumbnail (bounded to 256 × 256).
- **Export OpenRaster — Flattened (.ora)** — writes one full-canvas raster layer.

Both report their fidelity in the toast, for example `Exported photo.ora · Layer “Title” was
rasterized. · +3 more`, or plain `Exported photo.ora` when nothing was lost.

The baseline cannot carry several things the editor can, and each omission is an explicit warning
rather than a silent approximation:

- the document selection and guides are omitted;
- adjustment layers are omitted from the editable stack (their result is still in
  `mergedimage.png`);
- non-destructive effects, layer styles, and masks cannot be preserved as editable;
- layer rotation is dropped — only integer x/y offsets survive;
- editable text and vector layers are exported as raster pixels;
- non-integer resolutions are rounded to whole ppi;
- a layer with an invalid or cyclic group parent is exported at the root.

The flattened variant states its trade honestly: it preserves rendered canvas appearance and alpha,
canvas dimensions, document resolution, and baseline compatibility; it sacrifices editable layer and
group structure, editable text/adjustments/effects/styles/masks/transforms, hidden layer content,
and selections, guides, and editor-only metadata. Its toast says so: `Exported <file> · appearance
preserved in one raster layer; source editability was intentionally flattened`.

### Importing

Opening an `.ora` restores raster layers, group nesting, opacity, visibility, and blend modes
(including pass-through versus isolated stacks). **Masks are not imported** — the baseline has no
editable mask representation. Compatibility problems in the file are reported, not hidden:
non-first or compressed `mimetype` entries, a `mergedimage.png` whose size disagrees with the
declared canvas, oversized or wrongly profiled thumbnails, unreferenced data assets, unknown
elements, and a version other than the baseline all raise warnings that appear in the
`Opened <file> · …` toast.

Failures during load are named, for example `OpenRaster layer "<name>" is missing its raster asset.`

## Photoshop (`.psd`)

Also interchange. The capability matrix is explicit that full Adobe Photoshop compatibility is
**not promised**.

### Importing

Open a `.psd` or `.psb` like any other document. Decoding uses the `ag-psd` library.

| Area | Import | Export | Notes from the capability report |
| --- | --- | --- | --- |
| Raster layers | full | full | Straight-alpha RGB pixels, bounds, opacity, visibility, common blend modes |
| Groups | full | full | Nested order, visibility, opacity, collapse state, pass-through/isolation |
| Clipping | full | full | Same-parent clipping runs preserved; invalid runs normalized |
| Bitmap masks | partial | partial | Mask pixels and enabled state survive; feather, density, vector editability, independent mask transforms do not |
| Text | partial | partial | Supported character runs import editable with a raster preview; unsupported original semantics retain raster only, or reject import if no preview exists; a bounded plain point-text subset exports editable metadata |
| Layers scaled, turned or adjusted here | n/a | partial | Written the way they look, as finished pixels; their size, turn and adjustments can no longer be changed on their own in Photoshop |
| Adjustment layers | partial | none | Eligible non-clipped RGB8 composite Levels import editable; other adjustments use available raster previews or explicit omission warnings |
| Vector layers | partial | none | Raster previews import as ordinary raster layers |
| Smart objects | partial | none | Import with the Smart Object marker set and Photoshop's rendered preview as their pixels; the embedded PSB source is not read (see [Smart Objects](layers.md#smart-objects)) |
| Layer effects | partial | partial | Eight effects round-trip as editable Layer Styles (details below); everything else is reported, not silently approximated |
| Blend If | partial | partial | One channel selector round-trips; a file carrying a gray band *and* per-channel bands reports the extra bands as lossy |
| Color profiles and precision | partial | partial | Bitmap/Grayscale/RGB import into sRGB; 16/32-bit converts to 8-bit sRGB; embedded ICC bytes are not exposed by ag-psd |
| PSB (Large Document Format) | partial | none | Imports under the same size and memory limits as PSD; export always writes PSD |
| CMYK and unsupported color modes | partial | none | 8-bit CMYK imports as one flattened layer with approximate colors; 16-bit CMYK, Indexed, Multichannel, Duotone, and Lab are rejected with a clear error |

Import warnings you may see summarized in the `Opened <file> · …` toast include ignored linked or
embedded smart-object file references (no PSD path is ever dereferenced), flattened artboard
metadata, color-mode conversion, precision conversion, the assumed sRGB profile, omitted group
masks, secondary masks, non-editable vector masks, and — when no editable raster layers were
available — a single flattened composite layer.

Open **Recent notifications** and expand **Details** to read every PSD import warning
with its layer name. The list survives dismissal of the brief notification and
closing or switching documents during the session. **Clear notification history** removes it.

Editable Levels admission requires an RGB8 document, composite-channel controls,
identity individual RGB channels, Normal blending, full Fill and supported mask
and layer settings. Clipped Levels, pixel masks, advanced blending and unsupported
parameters receive explicit warnings. An admitted adjustment retains its source
order, parent, visibility and opacity, and can be edited in the Adjust panel. Native
project saves preserve it. PSD export reports the loss of native adjustment effects.
When only the document-wide flattened composite can be imported, its merged pixels
are retained and each omitted adjustment is identified in the warning details.

Text warnings distinguish editable layout approximation from unsupported text
retained only as rendered pixels. Unsupported text without a rendered preview
rejects the import and asks for a PSD re-saved with that preview.

**Layer effects** are rebuilt as ordinary, editable **Layer Styles** rather than discarded. Drop
shadow, inner shadow, outer glow, inner glow, bevel & emboss, stroke, color overlay, and gradient
overlay all come across, several instances of one effect come across as several styles, and they
arrive in Photoshop's own paint order — a layer with a stroke over a color overlay still stacks
that way here. Angles are converted, not copied: this editor and Photoshop measure shadow and bevel
angles differently, so a shadow that falls to the lower right in Photoshop falls to the lower right
here even though the number in the Angle field differs. Sizes and distances given in inches or
millimetres are resolved through the document's resolution. What does not come across is reported
in the import summary rather than approximated:

- **Effects on a group** are refused — layer styles render on raster layers only, so attaching them
  to a folder would look right in the Adjust panel and draw nothing on the canvas.
- **Satin** and **Pattern Overlay** have no counterpart here.
- **Per-effect blend modes.** Photoshop lets each effect carry its own; layer styles composite with a
  fixed operator, so an effect whose blend mode was changed can look different.
- **Contours, spread/choke, noise, jitter, technique, and bevel soften/altitude.**
- **Gradients** keep their first and last stop only, and only the linear style.
- **Strokes** filled with a gradient or pattern import as their solid color.
- **Colors stored as CMYK, HSB, Lab, or Grayscale** keep the style's default color: those carry
  ambiguous ranges in a PSD, and a wrong color is worse than a stated one.

Limits and refusals:

- Over the size ceiling: `This Photoshop file is larger than the 512 MB import limit. The original is
  unchanged. Open a smaller copy.`
- A file whose header or color mode cannot be read is refused with the reason.

### Exporting

**File ▸ Export Layered File ▸ Export Photoshop (.psd)** writes a PSD with layers, groups,
clipping, masks, and a rendered composite preview. Plain single-line point text using Arial,
Helvetica, Times New Roman, or Courier New at regular or bold weight can retain editable text
metadata alongside its raster preview. Italic is supported; tracking and decorations must be
absent. Rich text, text boxes, transformed text, and unsupported typography remain raster-only with an explicit warning. Font substitution
or redraw in another application can change layout. The source ICC profile is not written, and the active
selection is not represented. If the document has editable layers but no composite preview could be
produced, the export warns that some file browsers may show no thumbnail.

Layer Styles travel with the file: the same eight effects are written as real Photoshop Layer Style
entries, so a colleague opens the file and finds an editable drop shadow rather than a flattened
one, and a round trip out and back returns every parameter unchanged. Two things to know about that
direction. Export reproduces **what you saw here**, not what Photoshop would customarily author —
layer styles composite normally in this editor, so they are written with a Normal blend mode where
Photoshop's own default for a shadow is Multiply, and the difference is called out in the export
summary. And Photoshop keeps a single slot each for Outer Glow, Inner Glow, and Bevel & Emboss, so
if you stacked two of any of those only the first is written. A perspective warp is not preserved
either; the exported picture still looks right, the warp just stops being editable.

Output is bounded by a 512 MB file limit and a 1 GiB working-set limit.

## Portable project archives (`.gimpshoproj`)

`.gimpshoproj` is **not a document format**. It transfers a whole Library project — project
metadata, cull metadata, snapshot documents, and readable handle-source files. Opening one is
routed to a Library import before any document sniffing, so it can never be mistaken for a
`.gimpshop`. Import creates a fresh **Local** project and **opens no tabs**; you land in the Project
Hub's Projects section on the imported project, with an **Import Complete** summary.

It is a transfer path, not a guaranteed complete backup: unreadable or remote-only documents can be
skipped, and per-document version history is excluded by design. Bounds are 5,000
documents, 512 MiB per expanded entry, and 64 GiB in all.
See the Projects chapter for the full workflow.

## SVG drawings

Open, drop, place or paste an SVG, such as a shop's logo, and it comes in as one **shape layer**: scale it to any size and
it is drawn again, sharp. It is saved with the project, its colors and outlines can be edited like any shape's, and
**Rasterize** makes it pixels. Pasted SVG text works too. Opened on its own, its longest edge is at least 2000 pixels.

A drawing that shapes cannot hold (words that are not outlines, pictures inside, masks, filters, patterns) comes in as a
picture instead, at 2048 pixels or more, and a message says why. In the drawing program, turn words into outlines and save again to
keep it sharp.

An SVG with a script or a web page inside, or one that needs a file from outside, is refused, and so is one above 4 MB.
Nothing in an SVG is ever run or fetched.

**File ▸ Export Layered File ▸ Export SVG (.svg)** writes one: see [Saving and Export](saving-and-export.md#export-svg-svg).

## Opening flat images

The editor opens PNG, JPEG, WebP, GIF (first frame), BMP, AVIF, TIFF and HEIC/HEIF files. TIFF uses
the editor's own decoder; BigTIFF is not supported. HEIC photos need an internet connection the first
time, to fetch the decoder; the photo itself is decoded on this device. PDF, `.ai` and `.eps`
files do not open: export them as PNG first. SVG has [its own way in](#svg-drawings). Folder scans see names only, so they find the types above
plus the project formats.

On open the app:

- fits the image within what your device can hold, downscaling if needed and telling you:
  `Editing a smaller copy of “<name>” at 4096 × 2731 px so it fits on this device. The 6000 × 4000 px
  original is unchanged.`;
- extracts and retains any embedded ICC profile, and says so when a profile other than sRGB was converted:
  `This photo’s colors (<profile name>) were converted to sRGB for editing.`;
- reads the file's declared density (dpi) and keeps it as authored, even when the pixels were
  downscaled;
- says what was left out: `“<name>” is animated. Only its first frame was opened.` for an animated GIF,
  PNG, WebP or AVIF, and `This CMYK image has no color profile, so its colors were converted to RGB
  approximately.` for a CMYK JPEG or TIFF without one.

### Camera RAW

The editor opens camera RAW files in three formats: **DNG**, Nikon **NEF** and Sony **ARW**. The photo is developed on
this device: upright, with the white balance the camera recorded, white highlights and a fixed tone curve. The result
opens as an ordinary 8-bit photo; there are no RAW development controls, and the RAW file is never changed. The first
one needs an internet connection, to fetch the decoder.

- **DNG** covers mosaic, monochrome and linear files, uncompressed or with lossless compression. Lossy, JPEG XL and
  floating-point DNG files do not open.
- **NEF and ARW** open from cameras the decoder knows. They have been checked with a Nikon 1 J2 and a Sony A7S II; a
  model it does not know, and the small NEF size, are refused.
- **CR2, CR3, ORF, RW2, RAF, PEF** and other RAW formats do not open.

A RAW the editor does not read tells you: *“name” is a camera RAW file the editor can’t read yet. The file is unchanged.
Convert it to JPEG, PNG or TIFF, then open it.* The app never opens the small preview inside a RAW as if it were the photo.
A DNG named `.tif` is read as the RAW it is.

## Exporting flat images

### Quick Export and Quick Export PNG

**File ▸ Quick Export** (`Shift+Cmd/Ctrl+'`) repeats your last **Export Image** settings (or
opens **Export Image** when none are remembered or the remembered scope no longer applies). When the file is smaller than the photo, the notice gives its size.
The first export starts at the photo's own size; later ones start from your last settings.
**File ▸ Quick Export PNG** encodes the visible document composite as a lossless PNG at native size
and downloads it immediately. No dialog, no options.
If your last export wrote several sizes or formats, **Quick Export** writes all of its files again.

### Export Image (Shift+Cmd/Ctrl+E)

**File ▸ Export Image…** opens the **Export Image** dialog. In Search Commands the same
command also answers to the alias **Export As** (`editor.file.export-as`).

It opens on the preview, the presets, the file name, the format, quality with the file size where the format
has one, and the export size. **More options** unfolds the rest, described below, and the
choice is remembered; Pro also always shows the background, the bit depth and **Show preview on**. When a folded section holds an
active setting (a queued size, an extra format, a layer-only export and so on), one *“Also exporting: …”* line names it, and the export still uses it.

The live preview is on the left (**Show preview on** offers **Grid**, **White**
or **Black**) and the controls are on the right. On a viewport at least 768 px wide and 640 px tall the preview stays in view while the
settings column scrolls, so the picture you are judging does not leave the screen.

**What to export.** Under **More options**, in **Source and Color**; the Width and Height of every queued size are measured from it. **Document** (the visible composite), **Selection**, or **Layer**. If a
remembered scope no longer applies the dialog falls back and says so: *"Selection export was remembered, but
this document has no active selection. Using the whole image instead."* and the equivalent for Layer.

**Format.** PNG, JPEG, WebP, AVIF, TIFF, BMP, PDF. AVIF only appears when the browser can actually
encode it — the option is probed rather than assumed, because canvases silently fall back to PNG for
unsupported types. File extensions are canonical: JPEG writes `.jpg`, TIFF writes `.tif`, everything
else uses its own name.

WebP works in every browser. Safari cannot write one itself, so there the app fetches an encoder of its own the first
time a WebP is needed, and keeps it for use without a connection. If it cannot be fetched, Export says so and
offers **Try Again**, **Use PNG** and **Use JPEG**, and Quick Export offers **Save as PNG** or **Save as JPEG**.
WebP at 100% quality is lossless and never needs it.

**Background.** **Transparent** keeps transparency where the format supports it; **White** and **Black** fill transparent areas. JPEG and BMP always flatten.

**Bit depth.** **8-bit** or **16-bit**. 16-bit is TIFF-only, requires the float compositing pipeline
(the option is disabled otherwise, explaining "This device cannot export at 16-bit color. Choose 8-bit to export here."), and exports at the native document size only — it locks the size
queue to one entry, because the resampling path is 8-bit. File size is not measured for 16-bit
TIFF, since the live preview snapshot is 8-bit.

**Quality.** A percentage, used by the lossy encoders.

**Sizes.** Up to **8** queued sizes, each with its own scale, dimensions, and file
name suffix, exported in one run. The four quick-scale buttons add the common sizes; **Add Size**
queues the next free size in the ladder and selects it, so a full delivery set can be built without
leaving the dialog. Scale, Width and Height edit the selected size rather than creating one, with
Scale on its own row and Width and Height sharing the row beneath it.

**Author and copyright.** Optional **Author**, **Copyright**, and **Description** fields. PNG, JPEG, TIFF, and PDF carry entries; WebP, AVIF, and BMP do not. The dialog states the rule directly: *Location and camera details are always removed. Only the author and copyright below can be kept.* Switching to a format that cannot
carry metadata keeps your entries for later rather than discarding them.

**Saved presets.** Export settings can be stored and recalled by name.
The preset panel distinguishes stored setups from session-only ones and offers **Refresh Presets**
or **Retry Reading** without changing your export settings. Save and Delete use a fresh inventory;
changed targets require a new decision. Simultaneous writes in other windows can still conflict.

Export records the browser download request rather than confirming arrival on disk. A finished export stays open with **Done** and **Export Again**; the latest detached report can
be inspected on a later Export visit. See [Running the export](saving-and-export.md#running-the-export)
for live recovery controls and historical-report limits.

### What each output format carries

| Format | Alpha | Metadata | Notes |
| --- | --- | --- | --- |
| PNG | yes | yes | Lossless; density written as `pHYs` |
| JPEG | flattened | yes | Density written into JFIF; matte required |
| WebP | yes | no | |
| AVIF | yes | no | Only offered when the browser can encode it |
| TIFF | yes | yes | PackBits (lossless run-length) by default; 8-bit or 16-bit; density in tags 282/283/296 |
| BMP | flattened | no | 24-bit `BI_RGB`; alpha always flattened because BMP alpha handling is inconsistent across readers; density as pels-per-meter |
| PDF | yes | yes | One page; page size derives from the document dpi; translucent pixels get an 8-bit DeviceGray `/SMask`; `/ICCBased` when a profile is embedded, `/DeviceRGB` otherwise; no dates or device data inferred |

Encoded TIFF (tag 34675), PDF (`/ICCBased`), PNG (`iCCP`), JPEG (`APP2`), and WebP (`ICCP`) embed a
generated sRGB ICC v2.1 profile by default so every reader interprets the converted sRGB pixels
consistently. AVIF ships untagged. See [Saving, exporting, and delivery](saving-and-export.md#color-at-the-output-boundary).

The document's **dpi** is what fixes physical size. Scaling resamples the pixel grid without
touching the density, so a 2550 × 3300 px document at 300 dpi exported at 50% becomes
1275 × 1650 px on a 4.25 × 5.5 in page.

### What is never in exported pixels

Canvas annotations, guides, rulers, selection marching ants, cursors, and every other editor overlay
live in presentation layers and are never composited into output. This is a structural guarantee:
the pixel-output boundary is handed compositor readback only, with no overlay surface available to
rasterize. It applies equally to Save, Export, Quick Export, Copy Composite, Stamp Visible, Flatten,
Library snapshots, and recovery snapshots.

Canvas annotations are stored — in `.gimpshop` and in Library snapshots — as document-space
coordinates and text. They travel with the project, never with the picture.

### Clipboard output

**Search Commands (Cmd+K) → Copy to Clipboard** copies the composite as a native-size PNG, or only the
selected area when there is a selection. **Copy Pixels** in a layer's menu copies that layer alone. **Copy to Clipboard
at Scale** (same place) offers 75%, 50%, and 25% variants, each with its own command id. **Edit ▸ Paste
Photo** (Cmd/Ctrl+V) brings a clipboard image back in.

## Format chooser: which one do I want?

| Goal | Use |
| --- | --- |
| Keep working on this later, with everything intact | **Save Project** (`.gimpshop`) |
| Hand layers to GIMP, Krita, or MyPaint | **Export OpenRaster (.ora)** |
| Hand layers to Photoshop | **Export Photoshop (.psd)**, expecting the documented gaps |
| Hand over appearance only, as a valid `.ora` | **Export OpenRaster — Flattened** |
| Web image, transparency | PNG (or WebP) |
| Web image, photographic, small | JPEG or WebP |
| Print handoff | TIFF (16-bit where the device supports it), or PDF |
| Fastest possible flat file | **Quick Export PNG** |
| Move a whole project to another device | `.gimpshoproj` (Projects chapter) |

## Automatic session recovery

While you have unsaved changes, the editor writes a private recovery copy to browser storage a
couple of seconds after you pause editing. On the next load, when eligible recovery copies are waiting,
a one-line notice at the top of the Hub (above the Start drop area) tells you — "Unsaved work on 3
documents from an earlier session." — with **Review…** and **Not Now** (×). Nothing opens over the app, and the
notice never takes focus. **Review…** opens **Review Recovery Copies**; with exactly one
recovery copy the notice names it ("Unsaved work on “Tote bag” from 23 hr ago. Restore opens it in the editor; undo history starts empty."), offers **Review…** beside **Restore**
and **Not Now**, and **Restore** restores that one
directly, followed by the usual restore message. **Not Now** (its tooltip says nothing is deleted) hides the notice for this session and
keeps every recovery copy. If the list could not be read, the notice says so and offers
**Review…**, where **Try Again** lives. If the editor is on screen when the list is
read, the same line arrives as a notification. Open the review at any time from **File ▸ Review
Recovery Copies…** (in both the editor and Hub, or in Search Commands), **Open Documents**, or
the Project Hub rail's **Recovery Copies…** button, including while another document is open.

Each row names its saved document state and age. The footer is **Delete… · Not Now · Restore**, left to right;
**Not Now** closes the review like the header ×. The review says that a restore brings back visible
pixels, masks and the active selection; its **How it works** disclosure, below the list, states the rest: pixels are
8-bit, undo history and full float precision are not kept, and new tiled recovery copies also preserve
named selections while older recovery copies may omit them.
The complete named collection must fit native capacity when restored. Malformed or oversized
collections refuse restoration without deleting the recovery copy. It also restores viewport and
document metadata. Documents already open in a tab are not listed.

Check the documents you need and choose **Restore**, which then names how many it will
restore; with none checked it restores all offered recovery copies (**Restore All 3**). Fresh review
starts with none selected; Select All and Clear Selection help adjust the set when more than one
recovery copy is offered, and a single recovery copy needs no checking. **Delete…** with none checked
reviews every offered recovery copy. Deletion starts
only after the counted **Delete 3 Recovery Copies** button. Closing leaves undecided recovery copies stored; it does
not stop a Restore or confirmed deletion already started.

During restoration, each admitted row shows whether it is waiting, restoring, restored, skipped
because it is already open in a tab, unconfirmed, or not started. **Stop After This One** lets the active
native restore settle, then prevents later recovery copies from starting. An unexpected exception also
stops later work. Unconfirmed and unattempted choices remain selected in their original review order;
choose Restore again only when you want another attempt. Scalar results stay visible until
close or refresh. A result marked unconfirmed does not establish rollback or unchanged pixels.

A storage read failure is shown as unavailable or unconfirmed recovery information, rather than an
empty list. Use **Try Again** after a failure or **Refresh List** while idle;
**Try Again** sits beside the count above the list, **Refresh List** under **How it works**.
During refresh, previous rows remain visible as previous results and cannot be restored or deleted.
A failed refresh keeps that read-only context available.

A successful refresh preserves checked modern recovery copies only when their exact saved identities
are unchanged. Replaced, missing or legacy entries require another selection. A successful read
lists eligible recognized records; it does not validate every stored record or all recovery copy pixels.
Closing retires a pending read so its result cannot reopen the review.

Tiled restoration captures the selected record, manifests and tiles together before rebuilding the
document. A replaced modern recovery copy, incomplete resource set or invalid selected payload is
refused. It does not substitute newer pixels under the same tab key. Older tiled recovery copies without
a saved identity can establish a coherent current capture whose metadata matches the offer; they
cannot prove historical pixel identity that was never recorded. Unrelated malformed records do not
prevent a valid selected recovery copy from being restored.

To remove only unwanted recovery copies, check them and choose **Delete…**. Either scope shows the
names and supported subset before confirmation. Canceling an all-offered review
preserves your checked selection. Legacy archives and older tiled recovery copies without an exact
saved identity remain restorable, but this review cannot delete them. Restoration does not guarantee
their deletion. The result distinguishes deleted recovery copies, changed or
unavailable recovery copies, open-document protection and unconfirmed storage outcomes. A retry uses
the original saved identity; it cannot delete a newer autosave. Unselected recovery copies remain.
Deleting a modern recovery copy can leave a separate older recovery archive, which may appear in a
later review. This action deletes only the copy you reviewed, not the project or any other copy.

The review keeps an inline count of restored or confirmed-deleted recovery copies. Failed restore rows
stay checked; unconfirmed or skipped deletions retain their original identities for explicit retry.
Unchosen recovery copies remain available and are not counted as failed attempts. Restoring also reports that
Undo history is unavailable and float precision may have been reduced. A restored document is
usable even if deleting its older recovery copy later fails; the cleanup warning describes that
separate result. Recently handled identities stay suppressed during this editor session through
failed inventory reads. This cache keeps 24 record keys, so an older undeleted recovery copy can be
offered again after eviction; legacy recovery copy matching is best effort.

Automatic cleanup after restore uses the offered modern identity, including on retry. It cannot
delete a replacement autosave. Older offers without that identity skip automatic deletion, even
when restoration succeeds.

Recovery is a safety net, not a save. The number of copies is limited only by free browser storage.
It normally clears when you save that tab's project or close its tab, and it never leaves your device. If cleanup fails, the completed save or close still stands and a warning
explains that a recovery copy remains. Retry is offered only when the editor can identify that exact
recovery copy; older recovery copies without this identity stay stored and available to restore in the
recovery prompt. Live tab switching, by contrast, is lossless — the two mechanisms are not
interchangeable.

## Finding these commands

Press **Cmd/Ctrl+K** for Search Commands and search for the action rather than the menu:

- `new` → the New Canvas setup dialog
- `open` → Open…, `open folder` → Open Folder in Tabs…, `open recent` → Open Recent…
- `place` → Place as Layer…, `replace contents` → Replace Contents…
- `save project` → Save to Projects / Save Project, Save Project File, and Save Project As…
- `export image` or `export as` → the Export Image dialog
- `quick export` → Quick Export and Quick Export PNG
- `recovery` or `autosave` → Review Recovery Copies…
- `openraster` or `photoshop` → the Export Layered File formats
- `close photo` → Close Photo
- `duplicate document` → Duplicate Document
- `revert`, `restore original` → Revert to Saved
- `document info` → Document Info…
- `sample` → Try Sample and the three guided tours

## What can go wrong

**"“`<name>`” is not a kind of file the editor opens. The file is unchanged. …"** — The message ends with
the types that do open. A camera RAW the editor does not read ([Camera RAW](#camera-raw)), GIMP `.xcf` and pages (PDF, `.ai`) each get their own sentence instead.

**"“`<name>`” is empty (0 bytes), so there is nothing to open. …"** — Usually a download or copy that never
finished. Fetch the file again.

**"“`<name>`” is 30000 × 30000 px, which is too large for this browser to open. …"** — Save a smaller copy
in another application first.

**"“`<name>`” holds nothing the editor recognizes as an image, whatever its name says. …"** — The name ends like an image but the
contents are something else. A saved web page and a video are named as such.

**"“`<name>`” is damaged or only partly downloaded, so it could not be opened."** — The file is an image,
but it could not be decoded. The file is unchanged; try another copy.

**"“`<name>`” is too large to open, even in part. The file is unchanged."** — No layer fits, or the file breaks
a limit that a copy cannot get around.

**"“`<name>`” needs more graphics memory than this device has free. The file is unchanged. Close other photos, then open it again."** — The
copy was stopped rather than opened with blank layers.

**"This Photoshop file is larger than the 512 MB import limit. The original is unchanged. Open a smaller copy."** — A hard refusal. Save a smaller copy from Photoshop.

**"Document “`<name>`” is `<W>` × `<H>` px. This device supports up to `<max>` px per side. The original is unchanged. Try a smaller copy."** — The file is larger than this device can hold as a texture. It is refused rather than silently reduced. A different device with a larger
maximum texture size can open it.

**"This .gimpshop file is missing manifest.json." / "Unsupported .gimpshop project version." /
"Project asset `<path>` is missing."** — The archive is damaged or truncated. Structural errors stop
the load; they are never patched over.

**"Up to 24 documents can stay open at once. Save and close a tab before opening another." /
"N files not opened. Up to 24 documents can stay open at once…"** — The tab cap. Close something.

**"Another photo is still opening." / "An edit on “`<photo>`” is still open…" / "You are still
drawing on “`<photo>`”…"** — A tab operation waits for work in progress. Going to another photo finishes
open text and lasso traces by itself, and keeps an open crop box or Pen path for when you come back;
only a stroke or drag still held, or text that cannot be applied, stops it.

**"The new document was not created or opened."** — The open failed; the half-created tab is removed and your previous document is restored.

**"The tab closed, but the editor could not finish freeing its memory…"** — The close
succeeded; some GPU or storage cleanup did not. The tab is gone and the target document is live.

**"Requested a browser download for “`<file>`”, but the tab changed during save. Review the editor before saving again."** — The archive
downloaded, but the tab is no longer the document that was captured, so the save is not credited.
Save again from the document you meant.

**"This device cannot export at 16-bit color." / "16-bit TIFF exports use the photo's original size."** — Deep-color export fails closed instead of
quietly degrading to 8-bit or resampling.

**"`<FORMAT>` export does not carry copyright metadata."** — You asked a WebP, AVIF, or BMP export to
embed metadata. Switch to PNG, JPEG, TIFF, or PDF, or clear the fields.

**"Selection export was remembered, but this document has no active selection. Using the whole image
instead."** — A remembered export scope no longer applies; the dialog falls back and tells you.

**"Automation Recovery Required"** — A transient automation document could not be safely unwound.
Editing is blocked and there is no automatic retry; **Reload GIMPshop Web…** asks for a second
confirmation, and reloading may discard unsaved browser-session work.

**A download that does not appear on disk.** Every save and export is a browser download request.
The app can report that it issued one; it cannot prove your operating system wrote a file. Confirm
in your download folder before treating an export as delivered.

## Related reading

- `docs/manual/overview.md` — the Project Hub, workspaces, and where files live.
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary, including "Unsupported Or Not Promised".
- `docs/manual/project-hub.md` — Projects, versions, Library snapshots, and Cloud backup.
- `docs/adr/0011-raw-ingest-wasm.md` — the original RAW decision, amended by the camera RAW records after it.
- `docs/adr/0017-color-managed-output.md` — the color-managed output policy behind sRGB tagging and
  16-bit TIFF.
