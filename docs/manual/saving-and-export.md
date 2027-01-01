# Save and export

**Save** keeps your work so that you can go on later, with all layers and adjustments. **Export** makes a finished picture for a
website, a shop, a print or a friend. You usually do both.

| You want | Use |
| --- | --- |
| To go on working later | Save, ⌘S |
| A finished picture | **File ▸ Export Image…** (⇧⌘E), or click the small photo at the top right |
| The same export again, without the window | **File ▸ Quick Export** (⇧⌘') |
| Paper from your own printer or a print shop | **File ▸ Print…** (⌘P) — pick exact photo, paper, square or frame sizes, move the crop on the sheet, pack copies, open tabs or chosen project photos onto the fewest sheets, print contact sheets with names, preview glossy, matte or plain paper with optional print-only shadow lift, or save a PDF with 3 mm mirrored bleed and crop marks |
| A passport or visa photo | **File ▸ Make from Photos ▸ Passport or ID Photo…** Choose the country, drag the two lines to the chin and the top of the head, then save one photo or a sheet to print and cut |
| The picture in another program right now | ⌘C, or drag that small photo out of the window |
| Layers for Photoshop, GIMP or a drawing program | **File ▸ Export Layered File** |
| A short looping MP4 or GIF of your photo | **File ▸ Make from Photos ▸ Moving Picture…** — Soft wipe, Slow zoom, or Built up, layer by layer |
| A before-and-after film, sliding line, or still | **File ▸ Export Before and After…** — step-by-step film, sliding line, or split/side-by-side still |
| A film from 5 to 60 photos | **File ▸ Make from Photos ▸ Make a Film…**, or a project's **⋯** menu — a title, calm movement toward what matters in each photo, your own sound if you like, saved as MP4 or a short GIF |
| Many photos in another format, a smaller size or one PDF | **File ▸ Make from Photos ▸ Convert Photos…**, or on the start page drop them on **Drop here to convert or make smaller** (also under **⋯**) |

## Save

⌘S does the right thing for the photo you have open:

- **A photo from a project** gets a new version in that project. The older versions stay, see
  [Version history](project-hub.md#version-history).
- **A photo you just opened** goes into **Projects** on this computer.
- **A `.gates` file you opened**, or an older `.gimpshop` one, is written back to that file, under the name it has. Browsers other
  than Chrome and Edge cannot do that and download a new file instead.

To have a file to keep somewhere else or send on, choose **File ▸ More Saving ▸ Save Project File**, or **Save Project As…** for a name of
your own (**Save a Copy as File…** for a photo from a project). **File ▸ More Saving ▸ Save All** saves every open photo; when two or more have no project yet, it asks whether to keep them together in one project or save one each.

If your photo has 16 bits per color, as some TIFF and RAW files do, **Projects** and files both keep them. When there is no room
for that, **Projects** keeps 8 and the app says so: save it as a file then.

The bottom left corner says whether everything is saved. **File ▸ More Saving ▸ Revert to Saved** goes back to the last saved state; ⌘Z undoes
even that while the photo is open.

**What is in the file:** layers, masks, text, adjustments, styles, guides, notes and saved selections. Not in it: the list of
steps you can undo.

> Your work lives in this browser on this computer. Clearing the browser's data removes it. For work that matters, keep a project
> file too, or [back up the project](project-hub.md#portable-project-archives-gimpshoproj).

## Export a picture

![Export Image: the photo at the left as it will be saved, at the right the presets, the format, the size, and a button that names the size of the file](../screenshots/export.webp)

1. Press ⇧⌘E, or click the small photo at the top right.
2. Pick a preset: **Web**, **Shop** (a square with your photo in the middle), **Full size**, **Print**, **PNG** or **WebP**.
   The window opens on **Last used**: the settings this photo went out with last time, or the last export in its project if it is new.
   A photo with see-through areas opens on **PNG**, so they stay see-through, or on what you last chose for such a photo there.
3. Look at the picture at the left. **100%** shows what the smaller file does to fine detail; **Hold for Original** compares.
4. Press the large button at the bottom right. It names the format and the size of the file.

When AI painted a part of the picture, the file says so in the entry that Google and shops read, without your name or your words;
the same switch in Export, Export Photos, Export Layered File and Moving Picture (MP4) turns that off, and a marked file keeps its entry when opened again.

### Which format

| For | Take | Why |
| --- | --- | --- |
| Photos on a website or in a shop | **JPEG**, or **WebP** for smaller files | Small, and look the same. Some shops accept only JPEG |
| A cut-out on a see-through background, logos, screenshots | **PNG**, or **WebP** | JPEG cannot be see-through and fills it with a color |
| A print shop | **TIFF**, **PDF** or JPEG at full size | TIFF keeps every pixel, as one flat picture |
| Working on in 16 bits | **TIFF**, with 16-bit | Under **Other formats…** |

### Get it to the right size

- **Long edge** makes the longer side that many pixels. **Square** puts the photo in the middle of a square.
- **Largest file** is for sites that accept, say, no more than 500 KB: type the limit, and the quality goes just as low as it must.
- **Add a Second Size** writes a big and a small picture in one go.
- **Quality** asks for a look, not for a size: each photo gets as much as it needs, and red letters keep their color.
- **Compare Formats…** shows two formats side by side with their file sizes. Click the better one.
- **Print** lets you choose a paper size and says if the photo has enough pixels for it. **Crop to Fill the Paper** cuts the photo to the shape of the paper.

### More options

- **Privacy:** where a photo was taken and with which camera is always removed. Your name and copyright can be put in.
- **Source and Color:** export only the selection or only one layer.
- **Batch and File Limits:** several formats at once.
- **Saved Presets:** keep your own settings under a name.

To make a photo larger than it is, use **Image ▸ Image Size…** before you export, see
[Change the number of pixels](transform-and-crop.md#change-the-number-of-pixels).

### Color

Exported pictures are sRGB, the color space that every screen and shop expects; JPEG, PNG, WebP, TIFF and PDF files say so inside.
There is no CMYK export; print shops convert sRGB themselves.

## Copy instead of export

- ⌘C copies what you see, or only the part inside a selection. **Edit ▸ Copy & Paste More**, in Pro, copies it
  smaller.
- With layers chosen and no selection, ⌘V brings those layers back as layers, into the same photo or another open one.
  **Edit ▸ Copy & Paste More ▸ Copy Merged** copies one flat picture instead.
- Right-click a layer and choose **Copy Pixels** to copy that layer alone, see-through parts included.
- Drag the small photo at the top right to the desktop, a folder or an email, and it lands there as a finished file. It is
  there in Chrome, Edge and the Mac app. Other browsers have an arrow in its place, which opens Export Image.

## Files with layers

Choose **File ▸ Export Layered File** and one of these:

| Choose | For | What changes |
| --- | --- | --- |
| **Photoshop (.psd)** | Photoshop and many others | Layers, groups, masks and most layer styles stay. A layer you adjusted or turned is written the way it looks. Adjustment layers are left out. Text stays text, also in a box, underlined, struck out or in capitals, if its font has a name Photoshop knows; text on a curve, turned or scaled becomes a picture, and the export says why |
| **OpenRaster (.ora)** | GIMP, Krita | Layers, groups and opacity stay. Masks, styles and adjustments do not |
| **OpenRaster — Flattened (.ora)** | The exact look, in one layer | Everything is drawn into one picture |
| **SVG (.svg)** | Drawing programs, websites | Shapes and text stay sharp. Photos go in as pictures |

A list of what will change appears before the file is made.

## Many pictures

- **Exporting a project into the same folder again:** **Replace it** writes only over files an earlier export left there and
  nobody has changed since. Any other file stays, and the new photo goes beside it. The app shows you the names first.
  With **Changed or new since last export**, the app compares with the folder you pick. When that folder needs other photos
  than the ones you chose, for example because the last export went to another folder, it says so and asks which to export. If the folder does not have every photo
  of the project, it says how many and adds them when you tick that.
  If an earlier export left files in the folder that this export did not write, the app names them afterward and never deletes them.
- **Many photos in another format, a smaller size, renamed, or without location:** **File ▸ Make from Photos ▸ Convert Photos…** takes files from disk or your open photos and saves them into one folder or ZIP.
- **Every open photo with the same settings:** open **File ▸ Export Image…** and press **Export All … Photos** beside Export.
- **The same photo in several shapes,** such as a square, a story and a banner: **Image ▸ Same in Another Size…**, see
  [The same picture in other sizes](transform-and-crop.md#the-same-picture-in-other-sizes). While they are open, **Export
  All Sizes** in Export Image sends them in one press, each in the format and with the name it last had. After that,
  **File ▸ Quick Export** sends them all again.
- **Many photo files in exact sizes:** **File ▸ Make from Photos ▸ Prepare Image Sizes…** takes JPEG and PNG files and puts white around them where
  the shape differs, without cutting anything off. It makes copies, and **Prepare & Save to Folder…** writes each copy to a chosen folder as it is made.
- **All photos of a project:** **Export Photos…** in the project, see [Projects](project-hub.md#export).
- **A linked photo's own file, unchanged:** open its Photo details and press **Save Original File…**. Its place and camera details stay in it.
- **Thousands of files, or files from a price list:** [Batch tools](../BATCH_TOOLS.md).

## If something does not work

| What happens | Why |
| --- | --- |
| The file is nowhere | It went to the browser's downloads. Look for a blocked-download sign beside the address |
| The background is white, not see-through | JPEG cannot do that. Choose PNG or WebP |
| The file is too large for the website | Set **Largest file**, or a smaller **Long edge** |
| Colors look different elsewhere | The other program may ignore color profiles. The file itself is sRGB |
| "This export size is too large for this device" | Choose a smaller size |
| Saving fails because there is no room | Free space on the computer, or use **Save Project As…** to keep a file |
