# Open photos and files

How to get photos in, which files open, how the tabs work, and how unsaved work comes back after a crash. For getting work
out again, see [Save and export](saving-and-export.md).

## Open a photo

- **Drop it** anywhere on the start page. One photo opens in the editor; several together, or a folder, become a
  [project](project-hub.md).
- **File ▸ Open…** (⌘O), or **Choose Photos…** on the start page. Each photo gets a tab of its own.
- **Paste** a picture you copied somewhere else, with ⌘V.
- **File ▸ Open Recent…** lists what you worked on, newest first.
- **File ▸ Open Folder in Tabs…** opens everything in a folder.

Your original file is never changed. You work on a copy in the app until you save or export.

**While a photo is open,** a picture you drop or paste becomes a new layer in it. Hold ⌥ while you drop it, and it opens in
a tab of its own. Project files and several pictures at once, dropped or pasted, always open as tabs. You can open or drop another photo while
one is still loading; each one opens in order.

## Which files open

| File | What happens |
| --- | --- |
| JPEG, PNG, WebP, AVIF, TIFF, BMP, HEIC | Open as a photo |
| GIF, or another moving picture | Only its first picture opens |
| DNG, NEF, ARW | [Camera RAW](#camera-raw) |
| SVG | Opens as a shape that stays sharp at any size. A drawing with parts that shapes cannot hold comes in as a picture, and a message says why |
| PSD, PSB | [Photoshop files](#photoshop-files) |
| ORA | Layers from GIMP or Krita. If the opened layers look different from the file’s finished picture, a message offers to open that picture in a tab of its own |
| `.gates`, or `.gimpshop` from an earlier version | A project file of this app, with everything still changeable |
| `.gatesproject`, or `.gimpshoproj` from an earlier version | A whole project with all its photos. It goes to **Projects** |

PDF, Illustrator, EPS and GIMP's own XCF files do not open. Save them as PNG, or XCF as ORA, in the program that made them.

**A very large photo** opens smaller if your computer's graphics cannot hold it. A message says so and gives both sizes.

**A JPEG that was cut short**, as by a broken copy or download, still opens on its own. The part that is missing is one flat color, and
a message says so. In a project or another batch such a file is refused, because nobody looks at each photo there.

**Colors.** A photo with another color profile, such as Adobe RGB or Display P3, is converted to sRGB when it opens. See
[Color](color-management.md#color-profiles).

### Camera RAW

DNG files, Nikon NEF and Sony ARW open. The photo is developed on your computer with the white balance of the camera, and opens
as an ordinary photo to edit. There are no separate RAW settings, and the RAW file stays as it is. For other cameras, and for a file
the app refuses, save a JPEG or TIFF in the camera maker's program first. The first RAW needs the internet once, to load
what is needed for reading it; HEIC photos do too.

### Photoshop files

Layers, groups, masks, clipping, blend modes and the common layer styles come in and can be changed. Text stays text if it is simple.
Some things come in as a picture of what they looked like, among them Smart Objects, shapes and color fills. Of the adjustment
layers, Levels, Curves, Invert, Posterize and Channel Mixer stay adjustments you can change; the others are left out. See-through
layers get a **Legacy** blend mode, which mixes colors as Photoshop does. The message after opening lists what was changed. Colors
above 8 bits become 8 bits. Files in CMYK, Lab, Duotone or Indexed color open as RGB. If the
layers of a file look different here than the finished picture it was saved with, it opens as that picture; press **Open with Layers**
in the message to get the layers in a tab of their own. At 16 bits, CMYK and Lab can’t be read. Files
with dozens of large layers open too, up to 512 MB. If a file needs more memory than there is, the app says so and leaves your open
photos as they are.

The Mac app opens and saves larger Photoshop files than a browser if the Mac has 16 GB of memory or more: up to 1 GB with 16 GB, up to 2 GB
with 32 GB. Focus stacks and the other merges of several photos also take larger photos there.

## Start with an empty canvas

**File ▸ New Canvas…** (⌘N) has sizes for posts, stories, banners, postcards, Letter and A4, or type your own. Choose what it is
filled with; **Transparent** leaves it see-through.

**File ▸ Make from Photos ▸ New from a Design…** starts from a ready-made card, invitation, menu, sale sign, poster or social story across six groups, each in two or three sizes. Photos you have open start in its frames with their edits; click **Reset** to return to the samples, or choose and drop other photos to replace them. Double-click words to edit them, and swap all its colors at once from the canvas bar or the Color panel (including a set pulled from your photo). Every part stays a live layer.

**File ▸ Make from Photos ▸ Photo Collage…** puts two to twenty photos into one picture. Pick one of the layouts drawn with your photos and a shape
(square, 4:5, 9:16, 3:2 or a paper size), drag one photo onto another to swap them or drag inside one to move what shows, and set the gap, the margin, round corners and the ground
color. Each photo stays its own layer in its own frame, so you can replace or move it later. Swapping a photo into a larger frame or enlarging the collage reads its file again at the larger size when the file is still there. The photos that are open are in it already, with their edits; click a small picture to leave one out.

**File ▸ Make from Photos ▸ Photo Mosaic…** builds one large picture out of thirty or more photos from a project or a folder, with square, 3:2 or hexagon tiles, tile clicking to swap any photo, and print export up to 20,000 pixels or as an A2 or A1 PDF.

**File ▸ Make from Photos ▸ New Calendar…** turns 12 or 13 photos into a wall calendar, desk tent or single-page year poster for any year and starting month, kept as one live-layer project whose design can be changed across all pages and exported as pictures or a print-shop PDF with bleed and crop marks.

**File ▸ Make from Photos ▸ Panorama…** joins two to eight overlapping photos, taken from one spot, into one wide picture, automatically choosing a flattening that keeps straight walls, shelves and horizons straight without stretching the ends. After joining, crop the ragged border or fill it on this device, and if a plain or blurred end photo could not be lined up automatically, place it by hand beside its neighbor. In a project, choose the photos first and find it under **More**.

Once you have added photos or dates in any of these windows, pressing Escape or clicking outside asks before closing so work is not lost; **Cancel** still closes at once.

To play without a photo of your own, open the **Sample photo** on the start page. Pro has more under **File ▸ Samples**.

## Put one photo into another

**File ▸ Place as Layer…** adds a picture as a layer with handles for size and place. Press Enter when it fits. **Cut out
subject** in the **Layers** panel hides the background it came with.

**File ▸ Replace Contents…** puts another photo into a layer that is already in place. Position, turn, mask, styles and
adjustments stay. That is the quick way to use one finished layout for many products.

## Tabs

- Every open photo has a tab. A small coral mark means it has changes that are not saved.
- Drag tabs to change their order. **Right-click** one to close others, or to make a copy.
- **File ▸ Close Photo** or the **×** closes one. The app asks first if something is not saved.
- Up to 24 photos can be open. The list button at the right of the tabs shows them all, and can show only the unsaved ones.
- Each tab has its own zoom, selection and history, and keeps them while you work in another.

**File ▸ Photo & Brand ▸ Document Info…** shows size, print resolution, color profile and the file it came from.

## If the browser or computer crashes

While a photo has unsaved changes, the app keeps a copy of it on your computer, renewed a few seconds after you pause. After a
crash, the start page says that there is unsaved work: **Restore** opens it, **Review…** shows all of it. You find the same
list later under **File ▸ More Saving ▸ Review Recovery Copies…**.

You get layers, masks and adjustments back, but not the list of steps. It is a safety net and no replacement for saving: if you
clear the browser's data, these copies are gone too.

What you save as your own (looks, recipes, text and layer styles, export presets, colors, talks with Ask) is on the disk at
once and is still there after a crash. If the disk is full, the app tells you.

## If something does not work

| What happens | Why |
| --- | --- |
| A photo landed inside the open one | It was dropped on the photo. ⌘Z, then drop it again with ⌥ held |
| "Not a kind of file the editor opens" | See the table above. The message names what does open |
| "Damaged or only partly downloaded" | Copy or download the file again |
| "Up to 24 documents can stay open at once" | Close some tabs first |
| A tab does not change | A stroke, a text or a crop is not finished. Press Enter or Esc on the photo |
| **Open Recent** cannot find a file | It was moved, or the browser wants permission again. **Choose Again…** lets you point to it |
