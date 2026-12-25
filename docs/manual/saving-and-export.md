# Saving, exporting, and delivery

Use **File ▸ Save** or **Cmd/Ctrl+S** to keep edits to a photo you opened from a project. For a
separate editable `.gimpshop` file, choose **Save a Copy as File…**. Use **Export…** for a flattened
delivery file, then open the delivered file in its destination when fidelity matters.

This chapter covers everything that turns work in the editor into a file: the native `.gimpshop`
project, the **Export Image** delivery workspace, every raster format the app can write, the
layered interchange formats, flattened snapshots, clipboard delivery, and project-level export from
the Library. It also states, for each path, what survives and what does not.

Project photo versions are saved in the Library on this device. Exports, **Save a Copy as File…**
and **Save Project As…** produce browser downloads. For a document opened outside a project,
**Save Project** can write back to an opened `.gimpshop` when the browser
provided a retained, writable File System Access handle and you grant write permission; without that
handle it also downloads a copy. A completed browser download request is not proof that a file
reached disk, so the app names the destination in its success message.

## Choosing a path

| You want | Use | Keeps layers? |
| --- | --- | --- |
| Keep editing a photo in its project | **File ▸ Save** (`Cmd/Ctrl+S`) | Yes, as a project version |
| Keep a separate editable document | **File ▸ Save a Copy as File…** for a project photo, or **File ▸ Save Project File** / **File ▸ Save Project As…** (or **File ▸ Save Project** on an opened `.gimpshop` file) | Yes |
| A finished image for the web, print, or a client | **File ▸ Export Image…** (`Shift+Cmd/Ctrl+E`) | No, flattened |
| Repeat your last export settings in one step | **File ▸ Quick Export** (`Shift+Cmd/Ctrl+'`) | No |
| The fastest possible flattened PNG | **File ▸ Quick Export PNG** | No |
| To hand layers to GIMP, Krita, MyPaint | **File ▸ Export Layered File ▸ Export OpenRaster (.ora)…** (Pro menu; Search Commands in Essentials) | Approximated |
| To hand layers to Photoshop | **File ▸ Export Layered File ▸ Export Photoshop (.psd)…** (Pro menu; Search Commands in Essentials) | Approximated |
| Shapes and text that stay sharp in a drawing program or on a web page | **File ▸ Export Layered File ▸ Export SVG (.svg)…** (Pro menu; Search Commands in Essentials) | Shapes and text |
| Exact appearance, editability not needed, but in `.ora` | **File ▸ Export Layered File ▸ Export OpenRaster — Flattened (.ora)…** | No — one raster layer |
| To paste into another app right now | **Search Commands (Cmd+K) → Copy to Clipboard** (PNG) | No |
| To move a whole Library project to another device | Project Hub ▸ project ▸ **Project options ▸ Back Up Project…** (`.gimpshoproj`) | Per document |

Most File-menu items are available in both the **Essentials** and **Pro** workspaces; **File ▸
Export Layered File** sits in the File menu in Pro and stays searchable in **Search Commands**
(`Cmd/Ctrl+K`) in Essentials.
Nothing else in this chapter is Pro-only except where explicitly labeled — that means the docked
**Project** panel and the docked **Automation** panel (recipes, runs, handoffs). **Window ▸ Ask…** opens Ask without changing workspace mode.

While the **Project Hub** is open, the File menu offers **New Project…** and **Import Folder…**, then its
library-relevant items (**New…**, **New from Photos…**, **Open…**, **Open Recent…**, **Open Folder in Tabs…**,
**Review Recovery Copies…**, **Prepare Image Sizes…**, and **Make Marketplace-Ready Images…**). Save, Quick Export, and Export Image are not offered
there — open a document first.

## Make marketplace-ready images from the open photo

1. Choose **File → Make Marketplace-Ready Images…**, or find it in **Search Commands**.
2. The dialog lists **This photo** and its dimensions. Choose the marketplaces and
   shadow setting, then **Make Marketplace-Ready**. The current pixels are captured when you run;
   the source document stays unchanged. You can also add files, a folder or project sources.
3. Inspect the results. Each says what did not pass in plain words, with the exact numbers under
   **Measurements**. **Open Result** opens the current photo's rendered PNG
   in a new document tab; when several marketplaces produced files, each button names its marketplace.
   This is a flattened image for further editing, not a layered copy of the source.
4. Use **Download** in the footer for passing images and **Download Report** for the report (JSON).
   When some images passed with warnings, **Include warnings** adds them to the download. Opening a result does not certify
   that a marketplace will accept it.

Already cut-out, untagged sRGB PNGs can run offline with **No shadow**. For an ordinary photo,
choose **Cut Out the Subject First**. The on-device model works best on people; if it misses,
the app tries a plain-background cutout locally. First use downloads about 26 MB. On-device
cutout supports up to **16,777,216 pixels** (shown as **16 MP**); use a smaller copy above that limit. Inspect the cutout preview
before running: the original stays unchanged.

If no clear subject is found, the dialog says **Could not find the subject on this photo**.
Choose **Try Cutout Again**, use **Magic Wand** or **Select → Color Range…** in the editor to
prepare your own cutout, or explicitly choose **Continue Without Background Removal**. That last
choice retains the background and labels the result **Kept background**; it is not a successful
white-background cutout. A kept-background download is labeled **With Background** and is
separate from passing marketplace outputs. Cancel if none of those results is suitable.

Rendered shadows require the optional local image worker; otherwise choose **No shadow**.
Unsupported inputs show their reason. If the source is no longer available, reopen the dialog
from the intended photo. If the tab limit is reached, close a tab before opening the result.
The checks do not verify text, props or packaging claims, and a passing result is not a guarantee
that a marketplace will accept it.

## Saving a project (`.gimpshop`)

### How do I save?

For a photo opened from a project, **File ▸ Save**, **Cmd/Ctrl+S**, and the status bar's **Save to**
action save an editable version of that photo. The status bar shows the project name when the
save finishes. The photo keeps its earlier versions. To see or restore one, return to the
project and open **Versions** from the photo's details. If the photo changed in another browser tab,
review the conflict and choose **Reload Latest** or **Save as New Version**.

When you close the photo's editor tab or return to the hub with unsaved edits, the editor offers
to save to the project. Closing the browser tab uses the browser's own leave prompt.

For a document opened outside a project, **File ▸ Save to Projects** (`Cmd/Ctrl+S`) saves an
editable project in the Library, while **File ▸ Save Project File** downloads a `.gimpshop` archive.
When you opened an existing `.gimpshop` file, **File ▸ Save Project** (`Cmd/Ctrl+S`) writes the
current document as a `.gimpshop` archive: if this tab
retains the writable handle for the `.gimpshop` it opened, Save requests permission and writes that
file in place; otherwise it downloads a copy. **File ▸ Save Project As…** always opens a small dialog
with a **File name** field, a preview line ("Downloads as …") shown only when the download name
differs from what you typed (an added extension, replaced characters, or a blank name), and one
note: *"This downloads a new file, and Save stops updating any file on this device that this document
was opened from."* Its action button is **Save**, or
**Save as Download** where the browser has no Save dialog. For a photo from a project the same dialog is
**Save a Copy as File**, and its button is **Save Copy** or **Save Copy as Download**.

After submission, **Preparing File…** (**Preparing Copy…** for a project photo) appears and the dialog waits for the save outcome. Its controls
prevent duplicate submission and dismissal while saving. A refusal before delivery keeps your name
and explains how to retry. Once the file is sent, the dialog closes and a notice names the file and
where it went; an uncertain result stays in the dialog with one **Done** button. Check browser
downloads before saving again. An uncertain request says the download may have started; incomplete editor bookkeeping keeps
its reason visible and asks you to review the editor. Saving again requires a new Save As
visit. Before submission, **Cancel** closes without saving.

### Save every open photo

**File ▸ Save All** saves every open photo that has changes, each to where its own **Save** puts it, and comes back to the
photo you were on. The same button is in **Open Documents**. One notice says how many were saved and names each photo that
was not, with the reason; those stay open and unsaved. A photo that was removed from its project is left for you, because
saving it needs a choice.

**File ▸ Close All Photos** with several unsaved photos offers **Save All and Close**, one answer for all of them.

### When the file changed somewhere else

**Save Project** looks at the `.gimpshop` file before it writes. If another program, or a folder kept in step with
another computer, changed it since you opened or saved it, nothing is replaced, and a notice says so. Your work stays open.
Save again, or choose **File ▸ Save Project As…**, to put it in another file. The two versions are not merged.

### 16-bit photos

A 16-bit PNG that carries no color profile, and a 16-bit TIFF, open with their 16 bits per channel, and a `.gimpshop` file
keeps them: **Save Project**, **Save Project As…**, **Duplicate** and recovery copies hold every layer's own values beside
the 8-bit pixels. The file is about five times larger than the 8-bit one. An 8-bit photo is saved as before.

- Merging layers, Ask, some filters and saving to a project work in 8 bits. The editor says so when the photo opens, and
  again at a photo's first save to a project.
- A 16-bit PNG with a color profile, a floating-point (HDR) TIFF, a photo over about 67 megapixels, a photo opened
  smaller to fit the device, and an image placed as a layer still come in at 8 bits. The editor says so then.
- When the file would pass the 512 MB a project file may be, the largest layers are saved in 8 bits and a notice says how
  many. The open photo still has 16 bits and stays
  marked unsaved, so export a **16-bit TIFF** to keep them.
- If a layer's 16-bit values are damaged, or do not match the 8-bit pixels beside them, that layer opens in 8 bits and a
  notice says so.
- An editor from before 17 December 2026 cannot open a file that holds 16-bit layers and says so.

### How do I go back to the last saved version?

Choose **File ▸ Revert to Saved**, or type `revert` in **Search Commands**. A photo opened from a project goes back to the
version its project holds. Any other document goes back to the file you opened, or to that file as you last
saved it with **Save Project**. Copies sent to browser downloads do not count.

Reverting is one History step: while the photo stays open, **Undo** (`Cmd/Ctrl+Z`) brings back your edits and every
earlier step. As with any new edit, steps you had already undone can no longer be redone. A reverted photo counts as
saved, so closing it asks nothing, and the edits you reverted go with its History.

The command is dimmed when *There is no saved copy to go back to* (a new canvas, a sample or a recovered copy), when
*Nothing has changed since the last save*, and when *This photo changed in the project since you opened it*. If the file was changed, moved or deleted outside the
editor, or the photo is too large to keep both copies in memory, the command says so and changes nothing.

Without a writable opened-project handle, saving the same document twice produces two download
requests; your browser will normally add `(1)`, `(2)` to the second file name. Use **Save Project
As…** for a named download copy. That action deliberately detaches any existing in-place handle
from the new saved identity.

### Inspecting ordinary Save

For a standalone document, the status bar's save-state control opens **Project Save Details**.
It separates **Next Save**
(opened file or Downloads folder), **Last File Save**, and **Last Saved Version**.
Reading these details does not request permission or read a device file.

An attempt retains refusal, delivery and incomplete editor-bookkeeping evidence. A past receipt
does not certify later edits or saved-selection changes. A failed write or close may still have
changed the opened file; an uncertain download may already have reached the browser.

Review the file or downloads before acknowledging another save, then deliberately choose **Save Again** or **Save Project As…**. The footer is **Close · Save Project As… · Save**
(**Save Again** once an attempt exists), with the save as its one primary. Save As opens
its usual dialog. It can
stop ordinary Save from updating the original file even if a later editor step fails; review
**Next Save** afterward. Closing details does not cancel an admitted save. No retry or recovery
dialog opens automatically.

File names are sanitized: anything outside letters, digits, `.`, `_`, space, and `-` becomes `_`,
runs of whitespace collapse to a single space, an empty name becomes `Untitled`, and the
`.gimpshop` extension is enforced (a name that already ends in `.gimpshop`, even repeated, is not
doubled).

After an in-place save the app shows **Saved to <file name> · on disk**. After a download it shows
**Sent <file name> to your browser downloads — check that it arrived; the browser owns the copy.**
Either path marks the unchanged captured tab as saved and clears its automatic recovery snapshot. A
download has no completion signal, so the app cannot tell a saved file from one you canceled in the
browser's own Save dialog — which is why the notice asks you to check. If the tab changed during
encoding or save publication, feedback names the observed delivery and asks you to review the editor
before saving again. A delivery receipt does not turn an incomplete save into permission to close
the document; Save and Close retains its existing save-success requirements.

### What a `.gimpshop` file contains

The archive is a ZIP (deflate level 6) with a readable `manifest.json` plus binary assets:

- `manifest.json` — format `gimpshop-web`, version `2`, save timestamp, and the full document
  description: id, name, width, height, dpi, guides, **canvas annotations**, active layer, revision,
  the live selection's geometry, stored (named) selections, color settings, and the saved viewport.
- `layers/<id>.png` — one PNG per raster layer, at the layer's own source size.
- `masks/<id>.png` — one PNG per layer that has a mask.
- `selection.png` — the live selection's coverage, when one exists.
- `selections/<id>.bin` — the coverage bytes for each stored selection (up to 8 per document).
- `areas/<id>.bin` — the coverage bytes for each area an adjustment keeps.
- `profiles/source.icc` — the document's embedded source ICC profile, when the opened file had one.

Saving, replacing or deleting a named selection marks the document unsaved and adds an Undo entry.
Save binds that exact record list to the document it archives. Opening installs the complete decoded
set with the clean document; a capacity refusal preserves the existing session instead of dropping
some stored selections. Session recovery and Library snapshots do not carry these named records.

Every layer's complete record travels with it: type, blend mode, opacity, visibility, lock, color
label, offset and size, rotation, perspective quad, clipping, the non-destructive effect stack,
layer styles, text content, vector content, and adjustment-node parameters. This is the only format
in the app that round-trips all of that.

Annotations are stored as document metadata, not as pixels. The manifest omits the `annotations`
field entirely when a document has none, so annotation-free projects stay byte-comparable with
projects saved before annotations existed.

### What it does not contain

- **Undo history.** History never leaves the device in any file.
- **Anything about your Library** — ratings, flags, versions, or analytics.
- A flattened composite. (A `composite.png` entry exists in the format, but only the hosted cloud
  backup path writes it; a normal Save Project does not.)

### Automatic session recovery is not a save

While you have unsaved changes the editor keeps a private recovery copy in browser storage and
offers to restore it after a crash. Saving a project normally clears it. If cleanup fails, the save
still completes and a warning explains that the copy remains. Retry is available only for an
exactly identified copy; older copies stay stored for explicit handling in the recovery
prompt. It never uploads. Treat it as a safety net, not as a saved file.

## Quick Export and Quick Export PNG

**File ▸ Quick Export** (`Shift+Cmd/Ctrl+'`) repeats your last **Export Image** settings, every size and format of it,
immediately without reopening the dialog (if no settings are remembered yet, or the remembered scope
no longer applies to this document, it opens **Export Image** instead). While encoding takes more
than half a second, a toast reads **Preparing export…** with a **Cancel** action.

**File ▸ Quick Export PNG** encodes the full visible document composite as a lossless PNG at native
size, using the document's name for the file, and downloads it immediately. There is no dialog, no
scope choice, no metadata, and no quality control. On success you get **Exported <file name>**.

Use Quick Export PNG when you want the pixels and nothing else. Use **Export Image** when you want to see and
measure what you are about to ship.

## Export Image — the delivery preview

`Shift+Cmd+E`, or **File ▸ Export Image…**, or Search Commands (`Cmd+K`) — search for
`export as`, which also matches keywords like *download, render, png, jpg, jpeg, webp, optimize,
quality, publish, share*. The palette also lists it under its automation alias **Export As**; its
command id is `editor.file.export-as`.

A queue of several sizes reports the file it is working on — *Exporting 3 of 8…* — and **Cancel** becomes **Stop** while it runs. After Stop, the button is disabled and shows **Stopping…** while the
current file finishes. Stop takes effect between files and cannot interrupt the current encode.
If that file finishes successfully, its download is requested. When targets remain, the dialog
stays open to report *Downloaded 3 of 8 files.* This count does not confirm that the
files reached disk. The header close button stays disabled until the run settles, so the batch
reports before it can be closed.

The dialog is titled **Export Image**. Nothing you do inside it modifies the document.

It opens on what an export needs: the preview, the **File name**, the presets, each with the pixels and the file size it
would give, the **Format** as cards that each show the size of their file, **Quality** with the **File size** beside it
when the format has one, and the export size as **Long edge** or **Square**, then **Cancel** and the export button. **More options**
unfolds the less-used settings described in the rest of this section — privacy and author, **Source and
Color**, **Batch and File Limits** and **Saved Presets** — and folds them again; the choice is
remembered on this device. **Compare Formats…** and **Largest file** are always there, and with a selection on the photo so is
the choice between the whole image, the selection and the layer. Pro also always shows the background, the bit depth and
**Show preview on**; in Essentials those come with **More options**. Below, the **full form** is the dialog
with **More options** open and the **simple form** is Essentials with it closed. A folded setting still
counts. When the dialog is hiding a setting that is active — Layer scope,
more than one size or edited size settings, extra formats, a white or black background,
16-bit, or metadata — one line beside **More options** names it, for example *“Also
exporting: 3 sizes · JPEG copies”*.

A second export never takes the name of the first. In another size it gets the size in its name
(`photo-2000x2000.jpg`); in the same size, a number (`photo-2.jpg`). Type a name to use your own.

When an export finishes cleanly, a completion line leads with where the file went, then the filename and
encoded size (for example, *Sent to your browser’s downloads: photo.jpg · 412 KB*; the desktop app
says *Saved to Downloads: photo.jpg · 412 KB*), paired with a **Details** button that lists what was exported. In the footer, **Export Again…**
brings the settings back unchanged and **Done** closes the dialog.

[![Delivery preview cropped to the selected text layer](../screenshots/export-for-web.jpg)](../screenshots/export-for-web.jpg)

<sub>Pro, so the full form · Layer-scope PNG · transparent 474 × 152 source capture · live preview and measured file size · click for full resolution</sub>

### The preview pane

The **Exporting** line names the captured photo and what is being exported; the simple form
shows it only when the source needs reviewing again. The left side shows
a preview from a real compositor snapshot of that source, re-rendered after a short debounce when
scope, format, background, quality, metadata or scale changes. A document edit, active-layer change or
replacement retires the old preview. Choose **Use Current Photo** to update the preview while
keeping export settings. This does not start an export. Metadata also stays with those settings
across source refreshes and later dialog visits; review it before the next download.

While the preview is encoding it shows **Rendering preview…** until encoding settles. If preview
generation fails, it shows **Preview unavailable** with the reason and offers **Try Again**. Where
the browser can display the selected encoded format, this is the encoded-output preview. TIFF and
PDF instead state that the preview uses source pixels, because presenting that source preview as
browser-decoded output would be misleading.

The view controls switch between the whole photo and 100%, and zoom in and out; drag the picture to move it. At
100% you can compare it with the original across a divider. Around the image:

- **Show preview on** (Pro, or the full form) — **Grid** (checkerboard), **White**, or **Black**. This changes
  only how you view the preview; it never changes the exported pixels. Use it to inspect edge halos
  and semi-transparent areas.
- **File size** (beside **Quality**) — the measured byte size of the file you are about to produce, encoded with the
  exact settings selected (including density and metadata, which both change file size). For a
  native-size PNG with no metadata the app reports the snapshot's own byte size directly.

The preview's header shows the output pixel dimensions.

Two cases do not show a measured size:

- For large outputs the size is marked `≈`: it is estimated from parts of the photo, and the final size may differ.
- For 16-bit TIFF: *"The file size is not shown for 16-bit TIFF because the preview works in 8-bit
  color."* Measuring an 8-bit snapshot and calling it a 16-bit estimate would be a lie, so the app
  declines.

When measurement fails for another reason, the original preview stays visible and the note says the export size could not be measured. **Try Again** requests a fresh capture
after a capture or measurement failure; it also retires an older pending preview so that result
cannot replace the retry.

Every selected file uses the same reviewed source and submitted settings. If the source changes
before a later file is captured, the already captured file may finish and request its download;
the selected uncaptured remainder is **Not requested**. Stop still acts between files. The retained run
details keep earlier requested filenames visible. **Remaining** requires the same valid source
review and settings; after **Use Current Photo**, review and start a new export.

### Comparing encodings

Choose **Compare Formats…**. Two pictures of the same place stand side by side, each with its
format, its quality and the size of its file. Zoom or drag one and the other follows. **Compare with** chooses the
format of the other picture, and the slider under a picture sets its quality.

Click a picture to export that one: its format and quality become the export's, and the export size, background and
everything else stay as set. **Done** or Escape goes back to the export settings.

For an output over 2,048 px on the long edge the pictures show the middle of the photo at its own pixels, and the sizes
are estimates, marked `≈`. TIFF, BMP and PDF cannot be compared.

### What to export

**What to export** is under **Source and Color** in the full form and determines how the Width and
Height of every queued size are measured. Three choices, with a plain-language explanation under
them:

- **Whole image** — *"The whole photo is exported, as you see it."*
- **Selection** — *"Only the selected area is exported. Its soft edges stay soft."* Disabled with *"Make a selection first."* when there is none.
- **Layer** — *"Only the selected layer is exported, with nothing behind it."* The active layer is
  composited alone, unclipped and reparented to the root, with the selection ignored; the result is
  cropped to its opaque bounds. Groups export with their descendants. Adjustment layers cannot be
  exported this way — the tooltip reads *"Adjustment layers need a backdrop and cannot be exported
  alone."*

If a remembered scope is no longer possible, the dialog falls back to Whole image and says so:
*"Selection export was remembered, but this document has no active selection. Using the
whole image instead."* (and the equivalent for Layer).

While a Layer or Selection capture is unavailable, Width and Height show **Unavailable** and
explain why. Scale remains editable, but export and preset saving wait for actual dimensions.
Changing scope or the document does not reuse dimensions from a different capture.

### Output

- **File name** — free text; the name it downloads as is shown once, in the footer beside the
  export button. The same sanitization as project names applies, and the extension always
  matches the chosen format. JPEG writes `.jpg`; TIFF writes `.tif`.
- **Format** — **PNG**, **JPEG**, **WebP**, **AVIF**, **TIFF**, **BMP**, **PDF**. AVIF appears only
  if the browser actually encodes it: the app encodes a 1×1 test image and inspects the result,
  because browsers silently fall back to PNG for MIME types they do not support. If a remembered
  AVIF choice is unsupported, the format resets to PNG.
- **Background** (full form) — **Transparent** (keep transparency), **White** or **Black** (fill
  transparent areas). JPEG and BMP always flatten, so only White and Black apply when they are
  exported alone, and a remembered transparent choice becomes white.
- **Quality** — a 1–100 slider (default 92). Hidden for PNG, TIFF, BMP, and for PDF when the background is transparent, because those paths are lossless; an extra lossy format exposes it too.
- **Bit depth** (full form) — TIFF only: **8-bit** or **16-bit**. See below.

The summary line above the preview restates the encoding as, for example, `PNG lossless`,
`TIFF lossless`, `BMP lossless`, `PDF lossless`, `PDF JPEG 92%`, `JPEG 92%`, `WebP 80%`, `AVIF 60%`.

When a lossy format uses a white background, **Use PNG for Exact White** switches to a lossless PNG
so the white background stays white. **Use Lossless WebP** sets WebP quality to 100% and
keeps transparency when Transparent is selected.

### Exporting square project photos

In a project's **Export Photos…** dialog, choose **Square…** under **Size** and enter a side
length in pixels. The export centers the whole photo and pads the remaining space using the
chosen background. Photos smaller than the square stay at their original scale. Long-edge
sizes still cap the largest dimension and preserve the photo's aspect ratio.

### Several formats at once

With PNG, JPEG or WebP as the main format, tick extra formats under **Also save as** (in **Batch and File Limits**) to
export several encodings of the selected sizes together. **Files to Export** lists the exact names,
dimensions, effective background, quality and metadata inclusion. The complete set must
contain at most eight files; reduce sizes or formats if it exceeds that limit. Files are never
dropped automatically. Order follows the full size queue, with the primary format first at each size.

The preview and measured size describe the primary format only. Choosing companions performs no
encoding or download. One quality value applies to lossy files. Transparent remains available for a set
with transparent formats: JPEG uses white for that choice, while PNG and WebP keep transparency.
Each planned file states whether it carries authored metadata. Other primary formats retain their
single-format workflow.

New dialog visits and ordinary primary-format changes clear companions. Applying a delivery preset
restores its recorded companions; older presets use only their primary format. During a run,
the format choices stay fixed; per-file settings remain in Export details for recovery.

### 16-bit TIFF (deep color)

**Bit depth ▸ 16-bit** is offered only when the device's WebGL2 provides the float compositing
pipeline. Where it does not, the option is disabled with the reason *"This device cannot export at 16-bit color. Choose 8-bit to export here."* It is never silently downgraded to an
8-bit file wearing a 16-bit label.

Choosing it changes three things:

- The size queue locks to one native-size file: *"16-bit TIFF exports one full-size file and keeps your 8-bit sizes for presets."* The resampler is an 8-bit canvas, and one pass through
  it would destroy the deliverable.
- File size is not measured (above).
- The 16-bit choice is deliberately **not** stored in export presets and resets to 8-bit every time
  you open the dialog.

The preset area shows the **8-bit sizes saved with this preset** and their suffixes. Saving a preset uses that
queue, while the current deep TIFF export remains one native-size file. If the retained queue is
invalid, switch to 8-bit to repair it before saving the preset. Applying a preset uses 8-bit output.

Per [ADR 0017](../adr/0017-color-managed-output.md), the working pipeline is float16, so a 16-bit
container captures everything the pipeline holds — roughly 11–12 effective bits after sRGB
encoding. It is strictly better than 8-bit and immune to 8-bit readback quantization. It is not
sixteen independent bits of scene information, and the app does not claim it is.

### Print

**Print** writes a full-size JPEG with 300 ppi in it, and its tile says how large that is on paper, in centimetres and
inches. **Paper** then fits the picture to a paper (4 × 6 in to A3): a photo with more pixels than the paper needs is
made smaller, one with fewer keeps its pixels, and the line below says when it will look soft and up to what size it is
sharp. The paper size is written into JPEG, PNG, TIFF, BMP and PDF files; WebP and AVIF cannot hold it.

### A second size

**Add a Second Size** under the size writes the same picture once more, smaller, in the same export. Each size is a row
with its pixels and its file name, for example `photo-2000px.jpg` and `photo-1200px.jpg`; press a row to change that size, or
its × to leave it out. **Last used** and **Quick Export** repeat all of them.

When every layer is hidden, Export says the file will be empty, and **Quick Export** opens **Export Image** instead.

### Largest file

Type a number beside **Largest file**, in KB or MB (1 KB is 1,000 bytes, as in Finder), when a website or a shop accepts
nothing bigger. Quality then goes to the highest that fits, starting from the one you had and never above it, and follows
when you change the size or the format. The line beside the field says the result, for example *Fits at 68% quality*. Leave
the field empty for any size.

Move **Quality** yourself and it stays where you put it. If the file is then over your limit the line says **Too large** and
offers **Fit Quality**. When even 10% is too large, choose a smaller size. PNG and the other exact formats have no quality to
lower: choose JPEG or WebP, or a smaller size. With several sizes selected, the largest of them decides the quality.

With several formats, the line names the one it speaks of, or the one that is too large.

Every file, 16-bit TIFF included, is checked again before the browser is asked to download it. One over the limit is left out
and named, with its size; the others are still exported. Delivery presets and **Last used** keep the limit.
**Quick Export** does not change the quality: when a file is over the limit it says so, writes the others and offers **Open Export**.

### The responsive size queue

You can prepare up to **8** output sizes and choose which ones to export in one action.

Each row has an inclusion checkbox independent of the row used for preview and size editing.
**Include All** selects every prepared size. New visits, width-set replacements and added rows begin
included. Delivery presets restore each size's inclusion; older presets include all saved sizes.
The footer shows selected and queued counts; **Export N Files** uses the selected subset. With none selected, export stays unavailable and explains what to choose.
Unchecking a size keeps its settings and suffix. Full-queue filename resolution happens before
selection, so exporting one row from a larger queue preserves the reviewed suffix and order.

- **Scale %**, **Width**, and **Height** edit the currently selected queue row; width and height stay
  linked to the selected export scope, and editing one recomputes the scale. **Scale %** keeps a
  full-width row of its own and **Width** and **Height** share the row beneath it, so a four-digit
  document dimension is fully readable rather than clipped.
- These fields keep a draft while you type. **Enter** or leaving the field commits the value;
  **Escape** restores the previous value. Clearing a field temporarily keeps the current queue and
  preview intact. Pressing Enter in a size field commits that field without starting an export.
- Scale is clamped to 1%–800%.
- Quick-add buttons offer **50%**, **100%**, **200%**, **300%**. Each disables itself once its scale
  is queued, so **Add Size** beside the counter is how you fill the remaining slots: it queues the
  next free size in the ladder and selects it, ready for the Scale, Width and Height fields. Its
  tooltip says why it is unavailable — *The export queue is full* at eight sizes, *16-bit TIFF locks
  the size queue* in deep color.
- Each row shows its pixel dimensions, its scale, and its resolved file name, plus an editable
  **suffix** field (up to 32 characters). With more than one size, a blank suffix falls back to a
  suggested one — `-0.5x`, `-1x`, `-2x`, `-3x`.
- With exactly one size, no suffix is suggested or added: a blank suffix leaves your plain file
  name, and a suffix you type is still appended. Deleting a row back down to one size clears that
  row's suffix.
- The counter reads `n/8`. At least one size always remains.

Two queue rules are enforced before you can export: *"Two sizes use the same scale. Give each a different one."* and *"Two files would have the same name. Give each size a different suffix."* These rules apply to the
complete queue, including excluded sizes. An impossible target size
reports the underlying limit instead (see "What can go wrong"). Invalid rows remain visible and
editable, including duplicate scales or names. Removing or editing one row keeps the other rows
and their suffixes intact; a duplicate is not silently folded into another row.

Scaling happens through a high-quality smoothed canvas resample of the exported pixels. Scaling does
**not** change the document's authoring density: a 2550×3300 px document at 300 dpi exported at 50%
becomes 1275×1650 px on a 4.25×5.5 in page.

### Preparing several pixel widths

Choose **Prepare Widths…** to enter 1–8 whole widths separated by commas or new lines, then **Check Widths**. Review the requested width, resulting dimensions, scale and filename for every output. Proposed suffixes
such as `-320w` identify each width. The review keeps your order and reports duplicate or unattainable
sizes instead of silently substituting them.

**Replace Size List** replaces the current sizes and custom suffixes together after showing what
will be displaced. Cancel keeps the queue unchanged. This prepares settings only; export remains a
separate action. Existing export presets continue to store relative scales, so their pixel sizes
can change with the source. Native-size 16-bit TIFF keeps its existing size restriction.

### Metadata

**Privacy** chooses between **Include author and copyright** and **Leave them out**. The collapsible
**Author and copyright** section offers exactly three fields: **Author** (up to 256 characters),
**Copyright** (512), and **Description** (2,048). PNG, JPEG, TIFF, and PDF carry entries; WebP, AVIF,
and BMP do not. The dialog states the boundary:

> Location and camera details are always removed. Only the author and copyright below can be kept.

Points worth knowing:

- Entries apply to **eligible selected files**; PNG/JPEG companions can carry them when WebP is primary.
- If no selected format can carry metadata, the header summary says so and the entries stay
  available if you switch formats. Nothing is silently dropped; nothing is silently written either.
- The header summary reads, for example, "2 fields set · Included in PNG", "1 field retained · Not
  included in BMP", "Available for TIFF", or "Not included in WebP".
- **Clear Fields** empties all three fields; the status line confirms *"Metadata cleared."*
- Metadata resets when you switch to a different document.
- Where it is written: PNG gets `iTXt` chunks; JPEG and TIFF get a compact XMP packet (Dublin Core
  `creator` / `rights` / `description`); PDF gets `/Author`, `/Subject`, and `/Copyright` in its
  information dictionary.
- Beyond the per-field character limits there are UTF-8 byte limits (1,024 / 2,048 / 8,192, and
  11,264 total). Text with unpaired surrogates or control characters is rejected rather than
  mangled.

### Saved presets

**Saved preset** stores a named setup — export scope, main and extra formats, background, quality, preview backdrop, the whole size queue with its inclusion choices, and the maximum
file size — in this browser, up to 12 presets, names up to 40 characters.
Type a name in **Name this setup** and press **Save** (or Enter). If that name already exists,
review the proposed settings and choose **Replace Preset** or **Cancel**. Changing the proposed preset
settings retires that replacement review. At capacity, delete a preset or choose an existing name;
saving a new name never silently evicts another preset.

Applying one reports its name and explains when its stored scope falls back to Whole image. The
trash button deletes the selected preset. Editing an applied setup marks it **Modified** until
you save it again or apply another preset. File names, metadata and bit depth are excluded;
applying a preset uses 8-bit output. Older presets use their complete saved queue, primary format
only, and unlimited file size. A preset with unsupported or invalid delivery settings is refused
without changing the current setup. Authored transparency remains available to PNG/WebP companions
when JPEG is primary; JPEG itself uses white. Presets retain relative scales, so output dimensions
follow the document and selected scope when applied.

If browser storage is unavailable, feedback says the preset is saved for this session. This does
not promise it will survive closing the browser.

**Refresh Presets** rereads the inventory; **Retry Reading** appears when storage could not be
confirmed. Both preserve your current export settings, queue and session-only setups. Stored and
session-only entries are labeled separately. If they share a name, choose which to apply and
review any replacement before saving. Unreadable or unsupported stored contents are preserved.

Save, Replace and Delete reread storage before writing, retaining unrelated presets found by that
read. A changed replacement or deletion target requires a fresh choice. Simultaneous writes from
another window can still race with this read/write sequence. Export remains available while
preset storage is unavailable, and refresh never retries a write for you.

### Running the export

The footer says where the files go before you press — *Goes to your browser’s downloads · 2 of 3
files*, or *Saves to Downloads · …* in the desktop app — and the action button names what it makes: **Export JPEG, 412 KB** for one file, **Export N Files** for several.
With one file, the footer names it. Invalid rows still count toward
the draft queue, and export stays unavailable until they are repaired. While encoding, the button
reads **Exporting…** and the dialog cannot be closed.

**Export details** shows the settings, metadata, file names and planned dimensions chosen when the
run started. Each file separately captures the current scoped image; these details do not freeze
the document pixels. Controls remain editable under **Next export settings**, so those changes
apply to a later run without altering the current file list or settings.

Files run one at a time. **Sent to Downloads** means the browser was asked to download that file,
not that it reached disk. An encoding or source-admission failure before browser handoff remains
**Not requested**. A failure inside that handoff is **Download request unconfirmed**. If the request
returned successfully but editor notifications failed, the requested receipt remains visible with
that warning. A stopped run marks its untouched remainder **Not requested**.

For an uncertain file, check browser downloads and choose **Retry This File** or **Continue Without
This File**. The choice prepares the remaining list; it does not start a download. Then use
**Export Remaining** to request the selected outstanding files. Already requested and explicitly
omitted files are excluded. Omission remains visible and does not claim delivery. Earlier uncertainty
also remains visible after a later attempt because a duplicate may have been requested.

Remaining uses the originally included, unfinished files while the exact reviewed source generation,
settings, delivery formats and file inclusion still match. Changing only quality or the maximum
size can offer **Export the Rest with New Settings**, with the proposed changes shown for each unfinished
file. Requested and omitted files keep their historical settings and outcomes. Unconfirmed requests
must be explicitly omitted before revised continuation; restore unchanged settings to retry them.
Changing the source, file plan, inclusion or other settings still requires **Restart Selected**.
It uses the current subset, settings and a valid reviewed source, and warns that previously
requested files may download again. Excluded queue sizes never appear as failed or unrequested
files in that run's receipts. Single-file, first-file and final-file failures retain recovery choices.

A finished export **stays open** with **Done** and **Export Again**. **Done** returns
to editing with the latest report retained. **Export Again** (**Set Up a New Export** after an
export that did not finish) ends the live recovery plan,
keeps the current settings as a fresh draft and returns to configuration. That gesture starts no
encoding or download. A later export can request previously requested or uncertain files again,
so check browser downloads first. Warnings, omissions and earlier uncertainty remain inspectable.
If export cannot start, the footer explains the refusal and the dialog stays open.

### Inspecting the last export

**Last Export** retains one detached report for the latest settled plan, including continuations.
It survives closing and reopening Export while the Export workspace remains loaded. It is replaced
by the next settled plan, removed by **Clear Last Export**, or lost when that workspace unloads;
nothing is written to browser storage.

Choose **Show Last Export…** to load the **File details** on demand. The report shows
captured source metadata, submitted scope and per-file settings, planned dimensions and names,
native returned names where available, latest statuses, omissions and earlier uncertainty. It
describes a plan, not a complete attempt history or a frozen batch of pixels. A requested download
records browser handoff; an unconfirmed request may already have downloaded a file. Neither proves
disk arrival or correspondence to the photo currently open.

Detailed retention is limited to **8 files and 65,536 UTF-16 units** of copied metadata. When details
cannot be retained, the latest counts and an explicit unavailable-details explanation replace the
older report; the app does not substitute old details. If the detail surface fails to load, the
summary remains and **Try Showing Details Again…** retries presentation only.

Historical review offers no retry or export action. **Export Remaining** and uncertainty decisions
belong only to the original live export visit; reopening or inspecting a report cannot restore
them. Clearing a report does not cancel browser requests. Keeping Export open after success also
keeps its existing live preview resources until dismissal or normal retirement; the small report
limit does not bound those preview resources.

## What each format preserves and loses

All raster export paths write the flattened, visible composite of the selected scope. Layers, masks,
effects, text, and vector geometry are rasterized. None of these formats can be reopened as an
editable project.

| Format | Alpha | Compression | Metadata | Embedded profile | Density |
| --- | --- | --- | --- | --- | --- |
| PNG | Yes | Lossless | Yes (`iTXt`) | Yes — sRGB by default | `pHYs` |
| JPEG | No — always flattened onto the matte | Lossy (quality) | Yes (XMP) | Yes — sRGB by default | JFIF |
| WebP | Yes | Lossy below 100%, lossless at 100% | No | Yes — sRGB by default | No |
| AVIF | Yes | Lossy (quality) | No | No | No |
| TIFF 8-bit | Yes (unassociated) | Lossless (PackBits) | Yes (XMP + values) | Yes — sRGB | `XResolution` / `YResolution` |
| TIFF 16-bit | Yes (unassociated) | Lossless (PackBits) | Yes | Yes — sRGB | Yes |
| BMP | No — 24-bit, always flattened | Uncompressed | No | No | pels-per-meter |
| PDF | Yes, when the matte is transparent | Lossless (Flate) or JPEG | Yes (info dictionary) | Yes — sRGB | Page size |

Format notes:

- **PNG** preserves alpha and is used for Quick Export, clipboard copies, and internal snapshots.
- **JPEG** at 90% quality or higher keeps full chroma (4:4:4) in JPEG export files. This keeps
  fine colored edges sharper and can make files larger.
- **WebP** at 100% uses lossless encoding. It preserves the export's straight RGBA values.
- **TIFF** and **BMP** are written by the app's own encoders, because browsers cannot encode them
  from a canvas (they silently fall back to PNG). TIFF is a single-strip, little-endian baseline
  revision 6.0 file that round-trips through common readers. BMP is 24-bit `BI_RGB`, bottom-up, and
  therefore always opaque — alpha handling is inconsistent across BMP readers, so the app flattens
  onto your chosen matte rather than gamble.
- **PDF** is a single-page PDF 1.7 written by the app. With a transparent matte it embeds lossless
  RGB plus an 8-bit grayscale soft mask for translucency; with an opaque matte it embeds a JPEG at
  your quality setting, byte-for-byte, without re-encoding. Page geometry comes from the document's
  density: 2550×3300 px at 300 dpi is an 8.5×11 in page; at the 72 dpi default one pixel is one
  point. Where the browser provides `CompressionStream`, streams are Flate-compressed; where it does
  not, valid uncompressed streams are written instead.
- Because browsers silently substitute PNG for MIME types they cannot encode, the app never trusts a
  requested MIME type. The AVIF support probe encodes a 1×1 image and inspects the *returned* blob's
  type — a fallback announces itself as `image/png`. Where a wrong file would be dangerous the check
  is stricter still, matching the declared MIME type *and* the container signature: the JPEG that a
  PDF export embeds, and every agent-reviewed export before it may be downloaded.

### Color at the output boundary

The output boundary is sRGB. An embedded source profile from the file you opened was already applied
once, by the browser, at decode time; after that the profile describes pixels that no longer exist
in that space. So:

- Encoded TIFF, PDF, PNG, JPEG, and WebP embed a generated sRGB ICC v2.1 profile by default.
  The profile contains no timestamp, machine identity, or data derived from your image.
- The **source** profile is never embedded in a raster export. It is retained as provenance and
  round-tripped only by `.gimpshop`.
- Untagged documents are treated as sRGB and export exactly like sRGB documents.
- No conversion into another color space happens at export. There is no CMM, no soft-proofing, and
  no CMYK output.
- AVIF ships untagged. A full-size project PNG with an Automatic background can also keep
  its original bytes when the source PNG has no profile or other ancillary metadata.

### Resolution and density

The document's dpi reaches every writer that can express it: PDF page geometry, TIFF tags 282/283/296,
BMP `biXPelsPerMeter`, PNG `pHYs`, and the JPEG JFIF header. Accepted densities run from 1 to 30,000
dpi; anything outside that (or non-finite) falls back to 72 dpi. Non-integer densities are written as
exact rationals to four decimal places. Because density and pixel scale are independent, exporting at
50% halves the pixels and halves the printed size while keeping the same dpi.

## Layered interchange

These live under **File ▸ Export Layered File**. They are interchange paths with documented
compatibility warnings — not a promise of full round-trip fidelity, and explicitly not "full Adobe
Photoshop PSD compatibility" (`docs/CAPABILITY_MATRIX.md`).

Each menu action opens **Layered Export** with its format selected. Choose OpenRaster, flattened
OpenRaster, or Photoshop, enter a file name, and choose **Prepare Export**; the Format menu's
tooltip says what each format keeps. Changing a setting does not prepare a file. The footer shows
only the step you can take: **Cancel · Prepare Export** while you set up, then **Discard Export ·
Change Export Settings · Download Export** once a file is prepared, and only **Done** after the
download request. The two steps stay separate on purpose: review the captured document and
revision, resolved file name, dimensions, file size, format fidelity and complete warning list
before choosing **Download Export**.

The prepared file stays fixed if you edit the document afterward. **Change Export Settings**
discards that file and waits for preparation to release it before unlocking the settings. Your
entered name stays available when you change formats; review the resolved name after the next
explicit **Prepare Export**, which captures the current document. **Discard Export** closes
without requesting a download. Closing during preparation cancels delivery and lets preparation
release its document controls. The review holds at most one prepared file, limited to **512 MiB**
in each format.

Once a file is prepared, choose **Keep Report as Reference** before changing settings to retain one
historical metadata report. **Replace Reference** replaces it explicitly and **Clear Reference**,
shown while a reference is kept, removes it. It stays
available through another preparation or a preparation failure, and clears when this dialog visit
ends. **Current Prepared File** and **Reference Report** each show their own captured source,
revision, format, size, fidelity and warnings. They may describe different document states; equal
dimensions or fewer warnings do not establish equivalent output. Only the current file can be
downloaded. The reference contains no prepared file or image pixels.

A reference accepts up to 256 warnings and 65,536 UTF-16 code units across its retained text.
Larger reports remain complete in the current review; retaining them is refused and an existing
reference stays available. This metadata limit does not bound encoding memory.

A completed download action means **Download requested**. Check browser downloads to confirm the
file arrived. An unconfirmed request also asks you to check downloads before preparing another
export, so retrying does not silently produce duplicate files. Format warnings remain available in
full in the review and, after a request, in **Recent notifications**.

### Export OpenRaster (.ora)

Writes an OpenRaster 0.0.6 archive: an uncompressed `mimetype` first entry, `stack.xml` describing
the layer tree, one PNG per layer under `data/`, a full-canvas `mergedimage.png`, and a
`Thumbnails/thumbnail.png` within 256×256. Group nesting, per-layer opacity, visibility, and integer
x/y offsets are preserved. Blend modes are mapped to their SVG compositing equivalents where an
exact one exists (including Erase → `svg:dst-out`).

It warns, per layer or per document, about everything the baseline cannot hold, including:

- Non-destructive effects and layer styles (*"cannot preserve as editable effects"*).
- Masks (*"OpenRaster baseline has no editable mask representation"*).
- Rotation, perspective, and non-destructive scale (only integer offsets survive; `mergedimage.png`
  stays correct).
- Clipping to the layer below, and adjustment scope.
- Adjustment layers, which are omitted from the editable stack — the rendered result still appears in
  `mergedimage.png`.
- Text and vector layers, exported as raster pixels.
- Document selection and guides, which have no baseline representation.
- Blend modes with no faithful equivalent (Merge, Split, Anti-erase, and the LCh/Luminance family),
  exported as `svg:src-over`; Addition maps to `svg:plus` with an "approximation" warning.
- A dpi that had to be rounded to a whole number.

### Export OpenRaster — Flattened (.ora)

An appearance-first archive. The merged composite becomes the single layer *"<name> (Flattened
appearance)"* and is reused byte-for-byte as `mergedimage.png`. It carries one deliberate warning —
*"This appearance-first OpenRaster export intentionally replaces the editable document
structure with one full-canvas raster layer."* — plus, only when the document's dpi is not a whole
number, the same rounding warning the layered path emits. The review explains that the appearance
is preserved in one raster layer and editable source structure is intentionally flattened.
The default file name is `<document name>-flattened.ora`.

Choose this when a receiving app renders your layered `.ora` differently than you intend and the
appearance matters more than the structure.

### Export Photoshop (.psd)

Writes an 8-bit RGB PSD with the layer tree, per-layer masks, opacity, visibility, blend modes,
group structure, the document's guides, resolution, and a flattened composite preview so file
browsers show a thumbnail.

Documented losses include: adjustment layers (omitted — not representable in the common PSD subset),
non-destructive effects (not written as Photoshop adjustments), unsupported text typography and vector shapes
(exported as their raster source only). Plain single-line point text in Arial, Helvetica,
Times New Roman, or Courier New at regular/bold weight, including italic without tracking or
decorations, retains editable metadata and its raster preview; cross-application redraw may change
layout. Other losses include non-destructive scale/rotation and perspective (source pixels
and position are written without the transform), the document selection, and the source ICC profile
(*"The source ICC profile cannot be written in PSD exports and was omitted."*). Blend modes with no faithful PSD equivalent
export as Normal, with a warning naming the mode.

Enabled drop/inner shadows, outer/inner glows, bevel, stroke, color overlay and gradient overlay
are written as Photoshop layer effects. Their blend modes are written as Normal to match this
editor’s compositing, with a warning about Photoshop’s different defaults. Extra outer-glow,
inner-glow and bevel instances are omitted with a warning; disabled styles are also omitted.
Review the actual warning list for the prepared file.

PSD export is memory-bounded before it starts. A document estimated to need more than 1 GB of
memory is refused up front with a message that names the estimate, the limit, and the
remedy: *"Use a smaller canvas or fewer layers, then try again."* A finished file
above 512 MB is likewise refused rather than handed over.

### Export SVG (.svg)

Shape and text layers are written as shapes and text: arrows, gradients, dashed and inside or outside strokes, turned and
see-through layers, and groups. Pixel layers go in as pictures. **Only the selected layers** writes just those, cut to what
they show.

What SVG cannot say is drawn into a picture, so the file looks the same, and the report names it before you download: layers with
masks, styles, adjustments, perspective or clipping, and blend modes together with everything below them. It also names the fonts
another computer needs, and see-through layers, whose tone shifts because other programs mix colors differently.

**Copy as SVG**, in a shape layer's row menu under **Copy as Code**, puts the same shapes on the clipboard, without
masks, styles, adjustments or pixel layers.

## Flattened snapshots

"Flatten" appears in four distinct places; they are not interchangeable.

- **Image ▸ Flatten Image** and **Layer ▸ Merge ▸ Stamp Visible** flatten *inside* the document, as undoable
  history commands. They read the same canonical composite the exporters read.
- **Export OpenRaster — Flattened** (above) flattens into a file.
- **Save Flattened** is the project fallback. When you save a photo to a project and an editable
  capture would exceed this device's memory or storage budget, the app offers a confirmation dialog
  titled **Save Flattened Version?** whose body reads: *"This saves the photo as one layer. Its
  layers, masks, and effects won't stay separately editable in this version."* The confirm button is
  **Save Flattened**. Nothing degrades silently: an editable request that cannot fit waits for your
  decision.

## Clipboard delivery

- **Search Commands (Cmd+K) → Copy to Clipboard** and **Edit ▸ Copy Composite** (`Cmd+C`) put the full visible composite
  on the system clipboard as a PNG at native size. With a selection, only the visible pixels inside it are
  copied.
- **Copy Pixels** in a layer's menu in Layers copies that layer alone, with its transparency.
- **Copy to Clipboard at Scale** and **Copy Composite at Scale** offer **75%**, **50%**, and **25%**
  submenus.
- **Edit ▸ Cut Pixels** (`Cmd+X`) copies the selected pixels of the active raster layer as a PNG and
  erases them at full original resolution, in one undoable command. It has the same scale submenu.
- The keyboard shortcuts `Cmd+C` and `Cmd+X` always use native size; a scaled copy is only ever a
  menu choice.
- Confirmation reads *"Copied image to clipboard."* or *"Copied image to clipboard at 50%."*; the cut
  paths report *"Cut pixels to clipboard."* / *"Cut pixels to clipboard at 50%."* instead.

Clipboard image support depends on the browser. Where it is missing, the app says so directly:
*"This browser cannot write to the clipboard. Try copying in a browser that supports clipboard access."*

## Project-level delivery (Library)

These live in the **Project Hub** (`Cmd+Shift+P`), inside a project's detail view.

- **Export shown** / **Export picks** — downloads every document in the current filtered set as its
  own file, one per document. There is no ZIP, by design. A stored snapshot is re-encoded as PNG;
  a linked file keeps its original bytes and the final suffix from its resolved filename when that
  suffix contains 1–16 ASCII letters or digits. An absent or unsafe suffix becomes `.bin`; this
  naming rule does not inspect or convert the format. Titles become safe filename stems (path and
  reserved characters, whitespace, and hyphens collapse to `_`), with ` (2)`, ` (3)` ordinals for
  collisions within the batch. The summary reports how many download requests succeeded and how
  many could not be requested; it does not confirm that the files reached disk. When a request
  fails, the summary also names the first failed document using a short title and explains known
  read-permission or unavailable-pixel refusals. Other failures ask you to check the document and
  browser downloads before trying again. Long titles are shortened in the middle; the full title
  remains in Library, and identical titles can still refer to different documents.
- **Export this document** (the download icon on a document tile) — exports one document. A linked
  file exports its original bytes; a stored snapshot is rebuilt and encoded as PNG. If the pixels are
  gone: *"This photo’s saved copy is no longer on this device. Nothing else in the project changed. Add the original file
  to the project again."*
- **Export Selected** — exports the captured chosen set, including selected documents hidden by a
  filter, in the current sort order. It uses the same individual-file format, permission and naming
  rules as Export Shown. Results describe browser requests; inspect unconfirmed targets and browser
  downloads before retrying. Selection does not change the scope of Export Project.
- **Back Up Project…** — writes a portable `.gimpshoproj`: one ZIP holding a manifest plus, per
  document, either a full-fidelity `.gimpshop` archive (for snapshot documents) or the original file
  bytes verbatim (for linked files). It carries project metadata, your culling decisions (ratings
  and flags), product groups and details, the Instructions for Ask, saved decisions and the settings of saved looks; a
  dialog lists all of it first. See
  [Portable project archives](project-hub.md#portable-project-archives-gimpshoproj). It deliberately excludes per-document version history, on-device analytics, and
  placeholder documents whose bytes live on another device. Limits: 5,000 documents,
  512 MiB per expanded entry, 64 GiB in all.
- When some documents could not be included, the export stops for review rather than downloading
  silently. **Partial Backup** offers **Download** after reviewing the captured exclusions;
  **Backup Has No Photos** explains how to recover sources before exporting again. Very large
  metadata can exceed the detail limit, which is disclosed instead of showing a partial list as
  complete. **View Backup Details** retains one receipt during this Project Detail visit. It
  separates included sources, exclusions and browser-request status. Closing releases prepared
  bytes; **Back Up Again…** makes a fresh backup, and eligible projects can **Recover Sources…**.
  A browser-request error may follow an actual request, so inspect downloads before retrying.
  Archives read stored sources sequentially and exclude saved versions, Undo and live unsaved edits.

The docked **Project** panel offers the same **Export all photos** batch, and that panel is
**Pro-workspace only** — in Essentials the menu entry reads *"Project in Pro"* (and *"Open Project Panel in Pro Workspace"* in Search Commands).

**Cloud backup** is hosted-build only, per-project, off by default, and absent from standalone
builds. It is backup, not sync; file-handle sources and all recovery, history, and analytics data
stay local.

## Automation and exports

Ask does not save or export the current photo. Choose an export command yourself. Project batch runs can request browser downloads of new PNG copies; a run receipt does not prove the browser saved a file.

## What is never written into exported pixels

The app maintains a single pixel-output boundary shared by export, flatten, clipboard copy, history
thumbnails, agent previews, and Library snapshots. That boundary receives compositor readback only —
there is no presentation surface available to rasterize. Consequently the following are **never** in
an exported, flattened, copied, or snapshotted image:

- **Canvas annotations.** They are pinned to document coordinates and stored as `.gimpshop` metadata;
  they are not pixels and are not written into OpenRaster or PSD exports either.
- Rulers, guides, the pixel grid, selection marching ants, tool cursors, and every other overlay.
- The temporary **Before** side and divider of the on-canvas effects comparison. Save, Export, Quick
  Export, Copy Composite, Stamp Visible, Flatten, and recovery snapshots always use the canonical
  **After** result.
- History scrubbing. Hovering or keyboard-focusing a history row previews that past state on the
  canvas without committing anything; exports always use the committed document.

## What can go wrong

**"Open or create a document to configure export dimensions"** — The Export dialog has no document.
Open or create a document to enable **Export Image**.

**"Two sizes use the same scale. Give each a different one."** / **"Two files would have the
same name. Give each size a different suffix."** — Two rows collide. Change a scale, or give one row a distinct suffix. The export
button stays disabled until the queue is valid.

**"This export size is too large for this device. Choose a smaller size."** — The
requested output is too large. Individual sides are capped at 32,767 px and the buffer at 512 MB
(1 GB for 16-bit). Reduce the scale.

**"Preview unavailable"** — The preview panel shows this heading with a specific cause underneath:
*"The export tools are still loading. Your photo is unchanged. Try again in a moment."*, or *"The compositor did not
return an export preview."* Close and reopen the dialog; if the WebGL
context was lost, the canvas must recover first.

**"Make a selection before exporting the selection."** / **"Select a layer before exporting the
active layer."** / **"Adjustment layers need a backdrop and cannot be exported as standalone
pixels."** — Scope preconditions. The dialog normally prevents these by disabling the scope button
and falling back to Whole image with a visible notice.

**"This device cannot export at 16-bit color. Your photo is unchanged. Choose 8-bit to export here."** — Deep
color is genuinely unavailable on this device. Export 8-bit TIFF instead. The app will not fake it.

**"16-bit TIFF exports use the photo's original size."** — A scaled 16-bit export was requested.
The dialog normally locks the queue to prevent this.

**"The browser could not encode the image."** / **"The browser could not encode the PDF image as
JPEG."** / **"Unable to encode image: 2D canvas context is unavailable."** — The browser's own
encoder failed. Try a different format (PNG and the app's own TIFF/BMP/PDF writers take different
paths), or free memory and retry.

**"The selected export format cannot embed copyright metadata."** / **"<FORMAT> export does not carry
copyright metadata."** — Metadata was supplied for a format that cannot hold it. Switch formats or
clear the fields; the dialog normally disables the fields first.

**"Export metadata exceeds the supported byte limit."** / **"…contains unsupported control
characters."** / **"…contains invalid Unicode."** — Shorten the field, or remove control characters
and unpaired surrogates.

**"The export could not finish. Your photo is unchanged and no download was requested. Review the
settings and try again."** — The export failed before a file was made. The dialog stays open so nothing is lost.

**"Unable to read pixels for layer "<name>"."** / **"Unable to read mask for layer "<name>"."** — The
project file was not made because the GPU readback did not return; recovering the WebGL context and retrying is the remedy.

**"Requested a browser download for “<file name>”, but the tab changed during save. Review the editor
before saving again."** — The archive was
produced and downloaded, but the document changed while it was being written, so the tab is not
marked saved. The downloaded file is still valid for the revision it captured; save again to mark
the current state.

**"The layered file could not be prepared. No download was requested. Review the document and try
again."** — The OpenRaster or Photoshop writer refused. Specific causes it can report include a merged readback
that did not arrive and merged dimensions that do not match the canvas. A PSD that needs more than 1 GB of memory, or
that would be larger than 512 MB, says so instead.

**“The canvas is not ready for export. Check the canvas before trying again.”** — A layered interchange
export was refused before it started because the canvas renderer was unavailable. Check the current
canvas status before trying OpenRaster, Photoshop, or Flattened OpenRaster again.

**"This browser cannot write to the clipboard. Try copying in a browser that supports clipboard access."** / **"The photo could not be
copied…"** — Check the browser's clipboard permission, or use an export instead.

**"The export could not finish…"** (projects) — A project or document export could not complete. For batch runs the
summary line reports how many documents succeeded and how many could not be exported; for archives,
the **Partial Backup** dialog names skipped photos and reasons when the complete details fit.
If the metadata exceeds its retention limit, it preserves captured totals and request status and
explicitly reports that full details are unavailable.

**A download that never appears.** The app can only *request* a download. Browser settings,
pop-up/download blocking, or a full disk can prevent the file from being written, and the app cannot
detect that. If a file matters, confirm it exists before closing the document — especially for batch
and agent-requested exports, where the app is deliberate that a download request is not proof of
persistence.

**Browser storage cleared.** Export presets, recent files, Library projects, and recovery snapshots
live in browser storage on this device. If the browser clears site data, they go with it. Exported
and saved files, already downloaded, are unaffected.
