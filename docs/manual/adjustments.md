# Non-destructive adjustments

**Quick start:** select the target layer, add an operation from **Image** or **Filter**, then tune and reorder it in the Adjust panel. Save a `.gimpshop` project to keep the stack editable.

Every adjustment and filter in GIMPshop Web is a node in an editable graph, not a change written into
pixels. This chapter explains that model, how to add and tune nodes, how to reorder and bypass them,
where adjustment layers differ from layer effects, and exactly which actions do bake pixels.

Nothing here is Pro-only. The Adjust panel is one of the four panels in the Essentials **Focus Dock**
(Layers, Adjust, History, Color) and is also present in the Pro dock. The Image, Layer, and Filter
menus and Search Commands are identical in both workspaces.

[![Pro Adjust panel with a newly added Brightness-Contrast node selected beside the layered sample](../screenshots/non-destructive-adjustment.jpg)](../screenshots/non-destructive-adjustment.jpg)

<sub>A real non-destructive edit through the Adjust panel at Brightness 0.1 and Contrast 0.1 · the capture scenario proves a pixel delta, native Undo and Redo, and exact pixel restoration · click for full resolution</sub>

---

## Lift shadows and recover highlights

Choose **Image → Tone → Shadows-Highlights** to add an editable tone effect to the selected
layer. Inspect the photo as you tune it in the Adjust panel:

| Control | What it does |
| --- | --- |
| **Shadows** | −1 to 1, starting at 0. Positive values lift dark areas; negative values deepen them. |
| **Highlights** | −1 to 1, starting at 0. Negative values bring bright areas down; positive values brighten them. |
| **Radius (0 = auto)** | 0 to 1500 px. Sets the neighborhood used to separate local tone from detail. At 0, it uses 5% of the shorter image side, so the default follows image size. |

Start with a small amount and compare both dark detail and bright edges. This redistributes the
tones already in the photo; it cannot recover detail lost to clipping. With both amounts at 0,
the effect leaves the pixels unchanged. Use the effect's normal strength, bypass and Undo
controls to compare or back out. To ask for a draft first, try “lift the shadows”, “recover the
highlights” or “hdr” in [Ask](ask.md); **Keep** is required there before a History change.

---

## Do the same to other photos

Correct one photo of a shoot, then give the others the same adjustments:

1. On the corrected photo choose **Edit → Copy Adjustments** (Shift+Cmd/Ctrl+C). It copies the adjustments you see
   on the photo, those on its adjustment layers included. To copy only one layer's, right-click the layer and
   choose **Adjustments → Copy Adjustments**.
2. For one photo, go to its tab and choose **Edit → Paste Adjustments…** (Shift+Cmd/Ctrl+V). For all open photos,
   choose **Paste Adjustments to Other Photos…**. The same commands are in the **⋯** menu of the Adjust panel.
3. The window shows each photo before and after. Untick a photo, or a kind of adjustment, to leave it out. A photo
   that cannot take the paste says why.

When the photo belongs to a project, the project's other photos can get its edit without being opened. Choose
**Edit → Give This Edit to…**, the same row in the **⋯** menu of the Adjust panel, or the button in the notice after Copy Adjustments. Tick the
photos and what they get, then press **Give**. Each photo is saved as a new version, so its earlier one stays, and one
Undo on the project page takes the edit back from all of them. A photo with unsaved changes in the editor is left out.
Photos you add to the project later are offered the same edit.

Crop, painting and masks stay with each photo. What depends on the first photo is listed by itself and starts
unticked: Auto Levels and a white balance picked from the photo, an adjustment of a selected area, a vignette with
a moved center. After a project is saved and opened again, the app no longer knows that Auto Levels or a white
balance was measured, and lists it with the others.

A pasted adjustment replaces one of the same kind that covers the whole layer. The paste is one step in each photo's
own History. **Undo All** in the notice takes it back everywhere, except in a photo you have changed since.

---

## The model: an editable stack per layer

Each layer owns an ordered list of **AdjustmentNode** entries (`src/model/AdjustmentNode.ts`). A node
carries four things:

| Field | Meaning |
| --- | --- |
| `type` | Which operation this is, from a closed set of 62 (`AdjustmentOpType`). |
| `params` | The operation's parameter values. |
| `enabled` | Whether the node participates in the render. |
| `opacity` | Effect strength 0..1 — the per-node **Fade**. Defaults to 1. |
| `area` | The part of the picture the operation changes. Left out when it covers the whole layer. |

When the compositor draws a layer it renders the layer source, then executes the **enabled** nodes in
list order, each inside its own area, then applies the layer mask, opacity, transform, layer styles, and blend mode.
Changing a parameter changes the node, and the frame is recomputed from the original source pixels.
The source texture is never overwritten.

Two consequences worth internalizing:

- **Order is meaningful.** The node at the top of the Adjust panel list runs first and feeds the next
  one. Moving a Gaussian Blur above or below a Levels node produces different results.
- **You can always go back to zero.** Deleting every node returns the layer to its untouched pixels,
  no matter how many parameter edits happened in between.

### What actually bakes pixels

Only a handful of actions turn live nodes into flat pixels, and each of them tells you so first:

- **Layer > Merge Down** — the confirmation says, in its own words, *"This bakes … live effect(s) …
  into pixels."* alongside any masks and layer styles being flattened.
- **Image > Flatten Image** — same pattern: *"This captures the current composite from N visible
  layers, including … live effect …, as pixels."*
- **Layer > Merge > Stamp Visible** — writes the current composite into a new raster layer.
- **Export** — **Quick Export**, **Quick Export PNG**, **Export Image…** (PNG, JPEG, WebP, AVIF where the browser
  supports it, TIFF, BMP, PDF), and **File ▸ Export Layered File** (PSD, OpenRaster) all write
  rendered pixels. The nodes remain in the open document. **Save Project As…** is *not* an export: it
  writes a `.gimpshop` project and keeps the nodes editable.

Both Merge Down and Flatten Image end their confirmation with *"This can be undone from History."*

The `.gimpshop` native project format is the only save path that keeps the nodes editable. See
[Saving and interchange](#saving-and-interchange).

### Not everything in the Image menu is a node

The **Image** menu mixes two different kinds of command. The four **Auto** commands at the top and the
**Tone** and **Color** submenus below them append editable nodes. A second block of destructive
filters, gathered into the **Repair & Detail** and **Artistic** submenus at the foot of the menu —
**Local Contrast…** (also found as **Adaptive Equalize (CLAHE)**), **Dehaze…**, **Match Color to Reference…**,
**Match Color to Layer Below**, **Surface Blur…**, **Denoise…** (also found as **Denoise (Non-Local Means)**),
**Even Out Lighting…** (also found as **Retinex (MSRCR)**), **Edge-Preserving Smooth…**, **Flatten Noise…**
(also found as **Total Variation Denoise**), **Remove Specks…** (also found as **Median Filter**), **Equalize**,
**Pixel Sort…**, **Reduce Colors…** (also found as **Quantize Colors**), **Cell Mosaic…** (also found as **Superpixel Mosaic**),
**Low Poly…**, **Ink Sketch…**, **Stipple…**, **Painterly…**, **CMYK Halftone…**, **Crosshatch Sketch…**,
and **Pixel Art…** (plus **Dither (Floyd–Steinberg)** in Search Commands, and **Canny Edges…** and
**Normal Map…**, which close the Pro menu as top-level rows because they produce a map rather than a treatment) — writes pixels
into the active unlocked raster layer. They are undoable from History, but they are not editable
afterwards. Twenty-one parameterized actions open a dialog titled with the action's name. The dialog
shows adjustable values and a preview of the History-entry label; it does not preview pixels on the
canvas. Fixed actions such as Equalize run without a parameter dialog.

---

## Where adjustments live: the Adjust panel

The selected operation's photographic controls come first. Opacity and TRC live under **More
settings**; shared range settings and Levels clipping have their own compact disclosures. These
choices are remembered on this device. With the default Pro split, selecting an adjustment gives
the Adjust panel a continuous viewport beside a compact Layers area; a split you resize yourself stays
in control.

Open the **Adjust** panel. Its main card is titled **Adjustments**, with a subtitle
showing the active layer's name and kind (`Raster layer`, `Adjustment layer`, `Group layer`,
`Text layer`, or the vector kind). The dock badge for the Adjust panel is the number of adjustments on
that layer (hidden at zero), and its tooltip spells out the count, for example *"Background · 3
adjustments and 1 layer style"*.

The card keeps the selected effect close to its controls:

1. **Header controls** — the stack bypass eye, the **Solo** button, and **Add**.
2. **Selected effect** — its name and stack position, followed immediately by its parameter editor
   so parameters come first. A direct **Reset to defaults** button sits on the toolbar for ordinary
   adjustments; management and settings-reuse actions (move up/down, duplicate, delete, **Full
   reset** for 3D LUTs, and **Reveal selected adjustment** when search hides its row) sit inside a
   compact **Adjustment actions** disclosure. **Back to adjustments** returns to its row or search.
3. **Solo help line** — appears while Solo is on and explains how to restore the full stack.
4. **Search and stack** — search the effects already installed on this layer. Rows keep their
   original stack positions, with a selection button and an eye for each effect. Each row can also reset or delete its own effect.
5. **Looks** — a collapsible disclosure of preset stacks.

Typing in **Search adjustments…** narrows the rows without changing the selected effect.
Use **Up/Down** to browse results and **Enter** to select one. If the search hides the selected
row, its editor remains available; **Reveal selected adjustment** inside **Adjustment actions** clears the
search (and takes no space when the row is already visible). Clear Search
before reordering. A layer with no effects shows one empty state.

An unavailable stored operation keeps its name and row. You can select, reorder, disable or delete
it; parameter editing, duplication and **Full reset** require an available operation.

Under the stack the Adjust panel also offers collapsible **Position & transform**, **Histogram**, and
(for raster layers) **Layer Styles** sections; a raster layer's **Source file** disclosure sits above
the Adjustments card, not below it. Layer Styles are a separate stack with their own
presets; they are not adjustment nodes.

### Reusing selected settings from an installed effect

Select the destination effect and choose **Use Settings From…** where available. The review finds
compatible installed effects of the same type in the current document, including other layers.
Source labels identify both layer and effect-stack positions. Search and paging show 11 possible
sources at a time; a separately chosen source stays available when it is off the current page.

Choose a source, then compare **Current**, **Source** and **Result** for each parameter. Changed
parameters start selected; clear any **Reuse** checkbox whose current value you want to keep.
**Apply Settings** changes only the chosen subset in the existing destination through one native
adjustment and one Undo edit. An unchanged result creates no adjustment or History step. This
comparison has no separate image preview.

The source, overall **effect opacity**, enabled state and unselected settings stay unchanged.
A parameter named Strength can still be transferred when selected; it is distinct from effect
opacity. Supported values are registered finite numbers, booleans, choices, opaque HEX colors and
short flat numeric arrays. Stored finite numbers beyond a slider's range remain exact. Missing,
malformed or unsupported settings are not filled with defaults. A transfer that would normalize
unselected fields or prune unrelated LUT assets is refused before the adjustment starts.

Applied, Unchanged, Refused and Unconfirmed outcomes stay available until **Close**. Source or
context changes retire the decision; close and reopen from the destination before applying again.
The review loads on first use. Loading does not apply settings, and failure leaves the ordinary
effect editor available. Finish composing search text before choosing or applying settings; if
the search exceeds its limit, shorten it or use text Undo before continuing.

---

## Two ways to apply an operation

### As a layer effect

The node is added to the active layer's own stack and travels with that layer — its transform, mask,
opacity, and blend mode all apply after it. This is the right choice when the correction belongs to
one layer's pixels.

Allowed on any non-group layer: raster layers, text layers, and vector/shape layers (all of which are
raster-family), and adjustment layers. On a group layer the Add popover adds the operation as an
adjustment layer instead.

### As an adjustment layer

The node is put on a new layer of its own, inserted above the active layer, named after the
operation. It re-processes whatever is composited beneath it.

With an active selection, the new layer gets a mask made from it, soft edges included, and the
selection is cleared, so the adjustment stays where you selected. One Undo removes the layer and
brings the selection back; **Select ▸ Reselect** (**Shift+Cmd/Ctrl+D**) brings it back and keeps the layer.

- **Layer ▸ New Adjustment Layer** offers **New Curves Adjustment Layer**, **New Levels
  Adjustment Layer**, **New Exposure Adjustment Layer**, **New Hue-Saturation Adjustment Layer**,
  and **New White Balance Adjustment Layer** directly.
- Any of the 62 operations in the searchable list can become an adjustment layer from the Adjust panel's
  Add popover — press the layer-stack icon on a picture (tooltip *"Add {Operation} as
  adjustment layer"*), or press **Shift+Enter** with the row active. The 62nd registry node, **3D
  LUT**, is imported onto the selected non-group layer through a separate button and has no search
  row or Shift+Enter path for creating a new adjustment layer.
- If the active layer is a group, choosing an operation from the Add popover creates an adjustment
  layer instead of failing.

Adjustment layers always use **Normal** blending. The Layers panel blend-mode control is disabled for
them, with the tooltip *"Adjustment layers use Normal blending. Use layer or effect opacity to
control intensity."* Layer opacity scales the whole mix; per-node Fade scales one node inside it.

An adjustment layer can hold more than one node — select it and keep adding.

### Choosing the reach of an adjustment layer

**Layer > Adjustment Scope** shows three mutually exclusive options when an adjustment layer is
active:

| Scope | Effect | Disabled when |
| --- | --- | --- |
| **Backdrop** | Processes the composited backdrop below it. This is the default. | It is already the current scope. |
| **Parent Group** | Affects only content inside its parent group; it cannot leak below the group. | *"Move the adjustment into a group first"* |
| **Clipping Base** | Affects only the sibling clipping run anchored below it. | *"Place the adjustment above a raster layer or group first"* |

The current scope is checkmarked, and re-choosing it is disabled with the reason *"Current scope"*.
The Layers panel row summarizes it too: an adjustment row reads `Adjustment · Parent group` or
`Adjustment · Clipping base · …` — the row drops `100%` and `Normal` while they are the
defaults, and the row tooltip still ends with the full
`Adjustment layer: Adjustment · Parent group · 100% · Normal.` text. Its accessible description
ends with one of
*"It affects the composited backdrop below it."*, *"It affects only content in its parent group."*, or
*"It affects only the sibling clipping run anchored below it."*

An adjustment layer can never be the *base* of a clipping run. It consumes an input rather than
contributing its own alpha, so the run must terminate at a raster layer or a group.

---

## Adding an operation

### From the Adjust panel

Press **Add** in the Adjustments header. The popover opens with focus in a search box
labeled *Search adjustments* (placeholder *"Search adjustments…"*); **Import 3D LUT…** sits at the
bottom, after the results. Below the search box the adjustments are small pictures
of your photo wearing each one; rest on one to see it on the photo itself. The list deliberately excludes 3D LUT,
so a counter to the right shows visible-over-total out of 61, e.g. `12/61`; an **×** clears the query
(*Clear Search*).

Keyboard flow inside the popover:

| Key | Action |
| --- | --- |
| Type | Filters by label, category, description, parameter labels, and hidden keywords. |
| `ArrowDown` / `ArrowUp` | Move the active operation across all visible categories. |
| `Enter` | Add the active operation to the current layer. |
| `Shift+Enter` | Add the active operation as a new adjustment layer. |
| `Esc` | Close the popover. |

Each row shows the operation label and a one-line description. If nothing matches, the popover shows
an empty state with a button that clears the search.

When the stack is empty, the card shows *"Start with one of these"* and three quick-start buttons:
**Brightness-Contrast**, **Levels**, **Curves**.

### Importing a 3D LUT

**Import 3D LUT…** opens a local browser file picker for a user-selected Iridas `.cube` file. The
picker accepts a file from 1 byte through 2 MiB, and the closed parser requires `LUT_3D_SIZE` from 2
through 32. With a non-group layer selected, a successful import appends one 3D LUT node as the
undoable `Import 3D LUT` command, listed with the layer's effects. The node is not present in the
61-row search or the **Image** / **Filter** menus.

The node applies its document-owned LUT asset in the linear working space and leaves alpha
unchanged. It has the same Adjustment/filter opacity (Fade), ordering, duplicate, toggle, Solo, and
delete controls as other available nodes. The generic node editor renders **LUT Asset** and **LUT
Digest** reference rows, but their listed choices are empty sentinels rather than replacement LUTs;
**Import 3D LUT…** is the supported asset chooser. Choosing an empty sentinel clears that reference
and can remove the grade and an otherwise unreferenced asset; undo restores the prior document state.
Native `.gimpshop` projects carry the LUT asset with the document. Standalone and non-opted-in hosted
projects do not upload it; an explicitly enabled per-project Cloud backup carries the complete
snapshot archive, including the LUT bytes. If the asset is missing or corrupt on load, the node is
visibly disabled and says to import the LUT again to create a new reversible effect; the renderer
does not guess a replacement grade.

### From the menus

Both menus are generated from the operation registry after excluding 3D LUT, so they match the 61
searchable entries.

- **Image** menu, below the four Auto corrections: the **Tone** and **Color** submenus.
- **Filter** menu: **Blur**, **Sharpen**, **Noise**, **Pixel** (inline as **Pixelize**), **Stylize**, and **Distort**, with a
  separator between each category group. (**CRT Scanlines** is also found as Scanlines (CRT) in Search Commands.)

Menu items add to the *active layer*. They are disabled when there is no active layer or the active
layer is a group.

### From Search Commands

Press **Cmd+K** (**Ctrl+K** on Windows/Linux). Every Image and Filter menu leaf — including the ones
that now sit inside a submenu — is a palette command, grouped under `Image` and `Filter`
respectively — search for the exact operation label (`Gaussian Blur`, `Selective Color`,
`Polar Coordinates`). Look presets appear as
`Apply {Name} Look` under the group **Look Presets**, and match on the preset name, its node count,
and the types and categories of the nodes inside it. The palette's starter chip **Effects** seeds the
query `effect preset`. There is no 3D LUT palette command: choosing the local asset remains a human
file-picker action through **Import 3D LUT…**.

### Where the new node lands

A newly added node is appended to the **end** of the stack (it runs last) and becomes the selected
node. The whole addition is a single history command labeled `Add {Operation}` — or
`Add {Operation} adjustment layer`. The imported-LUT exception is labeled `Import 3D LUT`.

---

## The operation catalog

There are **62** registered operations in eight categories. The searchable Add list and the menus
show 61 because 3D LUT uses the separate local-import path above. The counts and labels below come
from the registry (`src/engine/ops/registry.ts`); `npm run stats` regenerates the registry total.

Descriptions reproduce `src/lib/shell/adjustmentSearch.ts` verbatim. For the 61 searchable operations, this is the
text rendered under the Add row; 3D LUT has metadata there but no rendered search row. Ranges are the
slider bounds; defaults are what a fresh node starts with. Operations marked with a seed spawn with a
random seed so two instances do not look identical.

The ranges below are the stored values. The panel shows a share (0..1 or −1..1) as a percentage, so 0.5 reads 50%, and
you can type `50` or `50%`.

### Tone (12)

| Operation | Description | Parameters |
| --- | --- | --- |
| Brightness-Contrast | Quickly rebalance overall lightness and punch with two familiar tone controls. | Brightness (−1..1, default 0); Contrast (−1..1, default 0) |
| Levels | Set black, white, gamma, and output points against the image histogram. | TRC (Perceptual / Linear, default Perceptual); Levels (per-channel widget) |
| Curves | Shape tonal response with editable points per value, RGB, or alpha channel. | TRC (Perceptual / Linear, default Perceptual); Curves (per-channel widget) |
| Shadows-Highlights | Lift dark areas or recover bright areas with a local luminance mask. | Shadows (−1..1, default 0); Highlights (−1..1, default 0); Radius (0..1500 px, default 0 = automatic 5% of the shorter image side) |
| Exposure | Adjust scene exposure in stops while keeping black-level control close at hand. | Black level (−0.25..0.95, default 0); Exposure (−8..8 stops, default 0) |
| Threshold | Convert tones into hard black and white using low and high cutoff points. | Low (0..1, default 0.5); High (0..1, default 1) |
| Invert | Invert colors in perceptual space for a classic photographic negative. | none |
| Linear Invert | Invert colors in linear light for physically consistent value reversal. | none |
| Desaturate | Remove color using GIMP-style luminance, luma, lightness, average, or value modes. | Mode (Luminance / Luma / Lightness / Average / Value, default Luminance) |
| Posterize | Reduce tonal levels for banded graphic color and poster-style looks. | Levels (1..64, default 8) |
| Solarize | Partially invert tones above a threshold for darkroom-style solarization. | Threshold (0..1, default 0.5) |
| Clarity | Increase or soften local midtone contrast for texture and presence. | Amount (−1..1, default 0.3); Radius (1..100, default 40) |

### Color (14 registered; 13 searchable)

| Operation | Description | Parameters |
| --- | --- | --- |
| Hue-Saturation | Tune hue, saturation, and lightness globally or by individual color range. | Hue ranges, Saturation ranges, Lightness ranges (7 bands each, −1..1, default 0); Overlap (0..1, default 0) |
| Color Balance | Push shadows, midtones, and highlights along cyan-red, magenta-green, and yellow-blue axes. | Cyan / Red, Magenta / Green, Yellow / Blue (3 bands each, −1..1, default 0); Preserve luminosity (default on) |
| Selective Color | Shift CMYK ink balance within individual color and tonal ranges, Photoshop-style. | Cyan, Magenta, Yellow, Black (9 ranges each, −1..1, default 0); Method (Relative / Absolute, default Relative) |
| Vibrance | Boost muted colors while protecting already saturated areas. | Vibrance (−1..1, default 0); Saturation (−1..1, default 0) |
| White Balance | Warm, cool, or tint the image for white-balance correction. Until December 2026 it was called Color Temperature; search finds it by both names. | Temperature (−1..1, default 0); Tint (−1..1, default 0); **Pick neutral point on photo** white-balance eyedropper (applies Temperature and Tint in one History entry) |
| Black & White | Build a monochrome mix from individual color-channel contributions. | Reds 0.4, Yellows 0.6, Greens 0.4, Cyans 0.6, Blues 0.2, Magentas 0.8 (each −2..3) |
| Channel Mixer | Remap RGB channels into each output channel, with optional monochrome output. | Nine `Out ← In` weights (−2..2; identity by default); Monochrome (default off) |
| Gradient Map | Map shadows and highlights through custom colors for duotone grading. | 2–32 ordered stops (color, position, opacity). Stop opacity multiplies the source alpha. |
| 3D LUT | Apply a locally imported 3D color lookup table non-destructively in the linear working space. | Document-owned LUT Asset and LUT Digest references from the local `.cube` import; use Adjustment/filter opacity (Fade) for strength. |
| Tritone | Map shadows, midtones, and highlights through three ink colors for a tritone print look. | Shadows (#241a33); Midtones (#9c5f86); Highlights (#f4dbaa); Amount (0..1, default 1) |
| Sepia | Apply a classic warm sepia monochrome tone with adjustable strength. | Amount (0..1, default 1) |
| Photo Filter | Apply a color filter with density while optionally preserving luminosity. | Color (#ec8a00); Density (0..1, default 0.25); Preserve luminosity (default on) |
| Color Fill | Overlay a solid color at adjustable opacity as a live fill effect. | Color (#3b82f6); Opacity (0..1, default 0.5) |
| Split Toning | Tint shadows and highlights separately with balance and amount controls. | Shadows (#1f3a5f); Highlights (#f0c060); Balance (−1..1, default 0); Amount (0..1, default 0.4) |

### Reusing colors in effect parameters

Beside a color setting, **Edit…** opens a color dialog while the color picker still works.
Enter three- or six-digit HEX, or choose the Foreground, Background, a saved color, Last pick
or a saved pick. These choices copy colors without sampling the image or changing your
working palette, and they stay fixed while the dialog is open.

Compare the original and new swatches, use **Restore Original**, then **Apply** or **Cancel**.
A changed color applies as one edit with one Undo step; applying the same color does nothing. If
the document or effect changes while the dialog is open, close it and open it again from
the Adjust panel. If a change cannot be confirmed, check the effect and History before trying again.
Imported colors that are not solid six-digit HEX stay as they are and cannot be edited here.

### Editing a Gradient Map ramp

With a Gradient Map selected, choose **Edit Ramp…** to compare the original and new ramp.
Choose a stop, edit its position, opacity or color, and add or remove stops within the 2–32 limit.
Add Stop copies the chosen stop's color and opacity at the position you specify. Stops at the same
position keep their order.

Nothing changes until Apply. Applying an unchanged ramp does nothing; a changed ramp applies as one
edit with one Undo step. The quick controls still work. If the document or effect changes while the
dialog is open, close it and open it again from the Adjust panel. Canceling leaves the effect as it was;
if the ramp was not applied or the change cannot be confirmed, check the effect and History before
trying again.

### Blur (5)

| Operation | Description | Parameters |
| --- | --- | --- |
| Gaussian Blur | Soften detail with a smooth Gaussian radius on X and Y axes. | Horizontal radius, Vertical radius (0..300, default 1.5) |
| Box Blur | Apply a fast rectangular blur with independent horizontal and vertical radius. | Horizontal radius, Vertical radius (0..50, default 4) |
| Motion Blur | Smear detail along an angle to suggest camera movement or speed. | Distance (0..100 px, default 20); Angle (−180..180°, default 0) |
| Radial Blur | Blur around a center point with spin or zoom for rotation or dolly motion. | Mode (Spin / Zoom, default Spin); Amount (0..100, default 20); Center X, Center Y (0..1, default 0.5) |
| Tilt-Shift | Blur outside a focus band for miniature and depth-of-field looks. | Blur (0..40, default 14); Focus center (0..1, default 0.5); Focus width (0.02..1, default 0.22); Orientation (Horizontal / Vertical) |
| Smooth Skin | Even out blotches, redness and shine on skin and keep the pores. | Smoothing (0..1, default 0.5); Spot size (2..200 px, set from the face it finds) |

### Sharpen (3)

| Operation | Description | Parameters |
| --- | --- | --- |
| Unsharp Mask | Sharpen edges with radius, amount, and threshold controls. | Radius (0..40, default 3); Amount (0..10, default 0.5); Threshold (0..1, default 0) |
| Sharpen | Apply direct detail sharpening with radius, strength, and threshold. | Radius (0.24..4, default 0.75); Strength (0..3, default 0.6); Threshold (0..1, default 0) |
| High Pass | Isolate high-frequency detail for sharpening and texture workflows. | Radius (1..50, default 10) |

### Noise (4)

| Operation | Description | Parameters |
| --- | --- | --- |
| RGB Noise | Add channel-specific RGB noise with seed and distribution controls. | Red, Green, Blue (0..1, default 0.2); Alpha (0..1, default 0); Gaussian (on); Independent channels (on); Correlated (off); Linear light (on); Seed (0..10000) |
| HSV Noise | Perturb hue, saturation, and value for colorful texture and variation. | Dulling (1..8, default 2); Hue (0..180, default 3); Saturation (0..1, default 0.04); Value (0..1, default 0.04); Seed (0..10000) |
| Spread | Randomly displace each pixel within a radius to scatter and roughen detail. | Amount X, Amount Y (0..50 px, default 5); hidden seed |
| Film Grain | Layer realistic grain with size, intensity, and monochrome controls. | Intensity (0..1, default 0.15); Size (0.5..5, default 1); Monochrome (on); hidden seed |

### Pixel (1)

| Operation | Description | Parameters |
| --- | --- | --- |
| Pixelize | Block pixels into configurable mosaic cells with offset and aspect controls. | Size X, Size Y (1..96, default 16); Offset X, Offset Y (−96..96, default 0); Ratio X, Ratio Y (0.01..1, default 1) |

### Stylize (14)

| Operation | Description | Parameters |
| --- | --- | --- |
| Vignette | Darken or lighten image edges with midpoint, roundness, and feather controls. | Amount (−1..1, default −0.5); Midpoint (0..1, default 0.5); Roundness (0..1, default 0.5); Feather (0.01..1, default 0.4) |
| Emboss | Convert luminance into raised relief using azimuth, elevation, and depth. | Light angle (0..360°, default 135); Light height (0..90°, default 45); Depth (1..10, default 2) |
| Edge Detect | Find high-contrast contours and turn them into an outline-style layer. | Strength (0.1..6, default 1.5) |
| Glow | Bloom bright areas with soft radius, strength, and threshold controls. | Radius (1..50, default 8); Strength (0..2, default 0.7); Threshold (0..1, default 0.4) |
| Halftone | Translate tones into angled print-style dots with adjustable dot size. | Dot size (2..30 px, default 8); Angle (0..180°, default 45) |
| Oil Paint | Smooth pixels into painterly strokes with a controllable sampling radius. | Radius (1..16, default 4) |
| CRT Scanlines | Add CRT-style horizontal lines with RGB shift and intensity controls. | Intensity (0..1, default 0.4); Line size (1..6 px, default 2); RGB shift (0..6 px, default 1.5) |
| Comic | Flatten the brightness into levels, keep each color, and draw dark outlines. A Comic in an older project keeps its older look, which leveled red, green and blue apart. | Levels (2..8, default 4); Edge (0..4, default 2) |
| Sketch | Turn luminance detail into a pencil-like drawn line treatment. | Strength (0.2..5, default 2) |
| Dither | Reduce tones into patterned steps for retro ordered-dither output. | Levels (2..8, default 3) |
| Lens Flare | Place a colored flare highlight with position, intensity, and size. | Position X (default 0.7); Position Y (default 0.3); Intensity (0..2, default 1); Size (0.2..2.5, default 1); Color (#fff0cc) |
| Light Leak | Wash the frame with an angled analog color leak. | Angle (0..360°, default 45); Intensity (0..2, default 1); Coverage (0.1..1, default 0.5); Color (#ff7a3c) |
| Clouds | Generate layered cloud texture between two colors with scale and detail. | Scale (1..40, default 8); Detail (1..8, default 6); Amount (0..1, default 1); Low color (#10131c); High color (#e8eefc); hidden seed |
| Glitch | Break the image into digital blocks with RGB shift and displacement. | Amount (0..1, default 0.5); Block size (2..80, default 24); RGB shift (0..40, default 8); hidden seed |

### Distort (9)

| Operation | Description | Parameters |
| --- | --- | --- |
| Twirl | Spin pixels around the center with controllable angle and radius. | Angle (−720..720°, default 180); Radius (0.05..1, default 0.6) |
| Ripple | Wave pixels horizontally, vertically, or both with amplitude and wavelength. The picture is mirrored at its frame, so no edge stays empty. | Amplitude (0..50 px, default 10); Wavelength (4..200 px, default 40); Orientation (Horizontal / Vertical / Both) |
| Waves | Ripple pixels outward in concentric rings from a center point. The picture is mirrored at its frame, so no edge stays empty. | Amplitude (0..50 px, default 10); Wavelength (4..200 px, default 40); Phase (0..1, default 0); Center X, Center Y (0..1, default 0.5) |
| Pinch / Bulge | Pull pixels inward or push them outward for pinch and bulge distortion. | Amount (−1..1, default 0.5); Radius (0.05..1, default 0.6) |
| Lens Distortion | Correct or add barrel and pincushion lens curvature with main, edge, and zoom controls. | Main, Edge, Zoom (−1..1, default 0) |
| Lens Correction | Fix barrel or pincushion curvature, vignette fall-off, and color fringing from a real lens profile. | Curvature, Edge curvature, Zoom, X shift, Y shift, Brighten (−100..100, default 0); Red Fringe, Blue Fringe (−10..10, default 0) |
| Polar Coordinates | Convert rectangular coordinates to polar space or unwrap polar imagery back. | Mode (Rectangular → Polar / Polar → Rectangular) |
| Chromatic Aberration | Offset RGB channels for lens fringe, glitch, and dispersion looks. | Amount (0..30 px, default 6); Mode (Radial / Linear); Angle (−180..180°, default 0) |
| Kaleidoscope | Mirror the image into repeated radial segments for symmetrical patterns. | Segments (3..24, default 6); Angle (−180..180°, default 0) |

**Lens Distortion vs Lens Correction.** They are deliberately separate operations. Lens Distortion is
the creative version with normalized −1..1 controls. Lens Correction is a faithful port of GEGL's
`lens-distortion` (GIMP_ALGORITHMS.md §7.1/7.2): GEGL's own −100..100 ranges, a movable optical center
(X/Y Shift), vignette correction (Brighten), and per-channel chromatic-aberration correction.

---

## Editing parameters

Select a node row to open its editor above the stack. The selected-effect toolbar shows the
operation label, category and stack position, with **Reset to defaults**, and **Reset strength** and **Full reset** under **Adjustment actions**. Finish an active adjustment before switching effects or changing the stack.

### Finishing or recovering an adjustment

Slider, scrub, Levels and Curves gestures hold one adjustment until their normal completion. The
Adjust panel keeps an **Adjustment in Progress** card available above the selected editor, with
**Finish Adjustment** and **Cancel Adjustment**. Finish records the owned change in History;
Cancel restores the earlier image only while that same adjustment still owns it. The controls
remain reachable when selection changes or the selected effect is no longer shown.

If another edit or document context changes during a gesture, the card becomes **Adjustment Needs
a Decision**. **Keep Current State** preserves the current image and releases that unresolved
gesture. Review History before undoing earlier edits; **Save Project As…** may be needed to save a
separate copy. This decision does not reconstruct old History or silently retry a gesture. Saving
or changing tabs waits for an explicit decision, then requires a new user attempt.

### Editing all nine Channel Mixer values

Select a Channel Mixer and choose **Edit Channel Mix…**. All nine mix values stay visible with
original and new values and a total for each output row. Monochrome uses the Red output row for
all three channels; the Green and Blue rows are kept for when Monochrome is off. Row totals add up
the values; they do not change them or predict brightness. **Reset Output Row** puts that row back
to its plain mix, while **Restore Original** puts back the values you opened with. Nothing changes
until you choose **Apply Channel Mix**, and canceling changes nothing.

**Apply Channel Mix** applies the changed values and Monochrome as one Undo step. Applying an
unchanged mix adds nothing. An original value outside the usual range, such as an Auto White
Balance gain of 2.5, stays as it is when you leave it alone; new values go from −2 to 2. Values are
used exactly as typed. Strength and on/off stay as they are.

After Apply, the dialog shows the result until you close it; open it again for another change. If
the change cannot be confirmed, check the effect and History, and if an adjustment is still open,
choose **Finish Adjustment**, **Cancel Adjustment** or **Keep Current State**. The dialog does not
undo or retry by itself; use Edit › Undo or Redo as usual.

### Control types

| Control | Behavior |
| --- | --- |
| Slider / angle | A slider, a numeric field, and a scrubby readout; angles also have a dial that catches at right angles. The field takes sums such as `20+5`, and a double-click on the slider resets it. The numeric field keeps what you type until you leave it or press **Enter**, so a whole value is one undo entry; **Esc** puts the committed value back, and clearing the field leaves the parameter where it was. |
| Choice | A dropdown, e.g. TRC, Desaturate Mode, Radial Blur Mode. |
| Checkbox | A labeled toggle, e.g. Preserve luminosity, Monochrome. |
| Color | A color swatch plus the uppercase hex value. |
| Curve | The Curves editor (below). |
| Levels | The Levels editor (below). |

Every numeric readout is a scrubby control: drag left/right to change the value (hold **Shift** for
×10 coarse steps, **Alt** for ×0.1 fine steps), double-click to reset that one parameter to its
default, or focus it and use the arrow keys.

Three color adjustments group their controls by the selected range:

- **Hue-Saturation** — Master, Red, Yellow, Green, Cyan, Blue, Magenta.
- **Color Balance** — Shadows, Midtones, Highlights.
- **Selective Color** — Reds, Yellows, Greens, Cyans, Blues, Magentas, Whites, Neutrals, Blacks.

Choose **Color Range** or **Tonal range**, then edit the three related parameters (four for Selective
Color). Each numeric field names its parameter and range. Changing the range changes which controls
are shown and creates no History entry. Active numeric or scrub edits must settle before the range
changes; unfinished composition keeps its current fields.

**All ranges** keeps the effect-wide controls visible: Hue-Saturation's Overlap, Color Balance's
Preserve Luminosity, and Selective Color's Method. Parameter edits continue to preview live and use
ordinary Undo. Other array parameters keep their existing band-by-band controls.

If an operation has no parameters (Invert, Linear Invert), the editor reads *"This adjustment has no settings."*

### The Curves editor

A **Channel** dropdown selects Value, Red, Green, or Blue. Below it a 256×178 graph draws the curve
over the layer histogram with a dashed identity diagonal.

- **Click** the graph to add a control point; close to the line, the point lands on the line. **Add point** adds one in the widest gap.
- Drag a point off the graph, double-click it or press Delete to remove it. A point about to be removed fades. Double-click an end point to put it back in its corner.
- The selected point is filled, with guides to its input and output. Over the graph, the readout beside the buttons shows input → output.
- **Drag** a point to move it, in whole levels and never past its neighbours. The document updates live and commits when you release. Keyboard focus exposes each point as a button: Arrow keys move it 1 level, Shift+Arrow moves it 10 levels, and Delete removes a non-endpoint point.
- The point's Input and Output number fields read and accept 0–255 (shown to one decimal); the stored curve keeps its 0–1 scale. Up and Down step them by 1, with Shift by 10. An end point's input is fixed.
- Numeric point fields retain the text you are editing. Complete finite values preview live;
  clearing the field does not move the point to zero. **Cmd/Ctrl+Z** inside the field remains text
  Undo. Enter or blur finishes a valid edit; blank or invalid completion cancels its owned preview.
  Escape cancels the exact gesture.
- Holding an arrow on a point forms one gesture, including repeated key presses. Releasing the
  movement keys or leaving the point finishes it as one History step; Escape cancels it. A refused
  settlement keeps its recovery visible before another point or channel is selected.
- **Reset channel** restores the identity curve for the current channel only.
- The readout on the right shows how many points the current channel has. A channel that has been changed reads **edited** in the Channel list.

Each channel supports at most 64 normalized points, including its required domain endpoints.
An edit that would need an extra endpoint beyond this limit keeps the valid curve and explains
that an interior point must be removed first. The curve calculations and endpoint rules are unchanged.

The math matches GIMP 2.10/3.0 (GIMP_ALGORITHMS.md §2.1): each channel's control points are baked to
a **256-sample LUT** using piecewise cubic Bézier with inner control points at thirds, and the shader
does a linear interpolation lookup. Each color channel is mapped through its own channel curve and
**then** the value curve (`out = value(channel(in))`). Alpha uses only the alpha curve and never the
value curve.

The Channel dropdown also exposes Alpha. Alpha uses its own curve; it does not show the RGB
histogram behind it.

### The Levels editor

The **Channel** dropdown selects Value, Red, Green, Blue, or Alpha. The pre-Levels input histogram
sits directly above the input black, Gamma and input white number fields, with shaded clip bands
outside the input range and draggable, keyboard-steppable black, gamma, and white triangular markers,
followed by output black and output white. Each field is paired with a slider in the same compact group. Exact fields show the complete
number on a 0–255 scale (shown to one decimal), and one arrow key press on a slider is one level.
Double-click a handle, a slider or a name to reset it.

**Auto** sets input black and white of the chosen channel from the tones entering this Levels. It keeps
Gamma and the output range, and is one Undo step.

Typing stays local until Enter or focus moves away; Escape cancels the typed entry. A slider drag
or number scrub uses the native live adjustment draft and creates one Undo entry when it finishes.
Input and output endpoint fields take 0–255 in black-to-white order; typed values are bounded
by the other endpoint. Typing never rewrites the stored value unless you change the number. Gamma ranges from 0.1 to 10, default 1. The **Reset input range** and **Reset output range** icon buttons (one click, disabled at the
default) reset that endpoint pair through the same native edit path.

**Clipping** contains **Clip input** and **Clip output**, both on by default. Its open or closed
state is remembered. **Edit Levels Numbers** in Effect actions now focuses the inline input black field,
so the photograph and histogram stay beside exact entry; there is no separate settings dialog.

For raster-layer effects, the graph samples that layer after its effects. For adjustment layers,
Levels and Curves label their graph **Whole picture after adjustments** and sample the document composite
at a maximum edge of 192 px. They retain that readout during a live drag and refresh it when the
edit settles. Alpha has no histogram here.

The gamma slider follows GIMP: the exponent applied is the **reciprocal** of the number you set, so
gamma > 1 brightens midtones (GIMP_ALGORITHMS.md §2.2). Alpha controls transparent and opaque
endpoints independently of Value.

### TRC: Perceptual vs Linear

Under **More settings**, Levels and Curves each carry a **TRC** choice — **Perceptual** (default) or **Linear**. Perceptual
operates on sRGB-encoded values, matching GIMP's default `R'G'B'A float` domain; Linear operates in
linear light. The same control points produce visibly different midtones in the two domains.

The same distinction is baked into two separate operations elsewhere: **Invert** is the perceptual
(gamma) invert that GIMP's Colors ▸ Invert performs, and **Linear Invert** is `1 − linear`.

### Effect opacity (Fade)

Every node has its own strength control under **More settings**, shown as **Strength** (accessible
name *Effect strength*) with a slider and one
percentage you can drag or type. While the section is closed, its heading shows a strength below 100%. It mixes the node's *input* with the node's *output*, so 0%
is a no-op and 100% is the operation at full strength. This is the Photoshop "Fade" idea applied
per node, and it works for every operation in the catalog — any filter can be dialled back without
touching its parameters.

Dragging the slider stages preview values without pushing history; releasing commits a single
`Change effect opacity` command. Parameter drags behave the same way and commit one
History command naming both the effect and the control that changed (for example,
`Gaussian Blur: Horizontal radius`). If the editing context changes before settlement, the Adjust panel's
recovery card preserves the current image and asks for a decision instead of merging unrelated edits
into that gesture's Undo.

### Reset

Double-clicking the **Strength** label under **More settings** returns effect strength to 100%,
keeping every parameter and LUT reference.

**Reset to defaults** (the toolbar reset icon on ordinary adjustments, or **Full reset** inside
**Adjustment actions** on a 3D LUT) returns **every parameter and the effect strength** to the
operation's defaults, as one undoable step labeled `Reset {Operation}`. If the node is already at
defaults, the button is unavailable and says so. On a 3D LUT node, those defaults are empty asset references: **Full
reset** removes the imported grade from that node and restores strength to 100%. Undo the reset to
restore the same reference, or use **Import 3D LUT…** to create a new LUT node.

---

## Ordering, toggling, and bypassing

Each row shows its original stack position, operation label and a meta line of category,
strength when it is below 100%, and **Hidden** when it is off. Select the row to open its controls above the stack. The row's eye
bypasses only that effect and keeps its parameters. The selected editor has the same eye
beside its name, so the adjustment remains controllable when search hides its row. Changing it keeps your search and parameter
editor in place. While Solo is active, the selected effect can remain visible even when disabled
in the stored stack; exit Solo to judge the full stack.

| Selected-effect control | Effect |
| --- | --- |
| Eye *(Hide / Show)* | Hides or shows the selected adjustment; its settings remain available. |
| Reset to defaults *(toolbar or the row; **Full reset** inside **Adjustment actions** for 3D LUTs)* | Restores operation defaults, including clearing a LUT reference. |
| Move Up *(Adjustment actions)* | Moves the adjustment one position earlier; unavailable for the first adjustment. |
| Move Down *(Adjustment actions)* | Moves it one position later; unavailable for the last adjustment. |
| Duplicate *(Adjustment actions)* | Inserts a copy immediately after the adjustment, with the same parameters and seed. |
| Delete *(Adjustment actions or the row)* | Deletes the adjustment. Selection follows the next adjustment, then the previous one; deleting the last returns to Add. |
| Select This Area *(Adjustment actions)* | Selects the part of the picture the adjustment changes. |
| Use Current Selection *(Adjustment actions)* | Moves the adjustment to what is selected now. |
| Cover Whole Layer *(Adjustment actions)* | Takes the area away, so the adjustment changes the whole layer. |
| Double-click **Strength** label *(More settings)* | Restores 100% strength while retaining parameters and LUT references. |

Rows are also **draggable**. A thin accent line shows an eligible drop position in the original
stack. A completed move creates one `Reorder adjustments` History command; a refused or uncertain move
reports its outcome without automatically retrying. Changing the layer, selection, search or
Adjust panel view ends that drag, even if you return to the same view. Search disables both
drag and arrow reordering so the visible subset cannot conceal where an effect moves.

After a completed stack action, a contextual **Undo** stays beside the result status line while that
exact action is still the current History step and no adjustment is pending; when no undoable
action is available, the control takes no space. The regular History panel remains the place to
review and undo older actions.

### Bypassing the whole stack

The eye button in the Adjustments header toggles every node on the layer at once. Its
tooltip counts what will change: *"Hide all 3 adjustments on Background"*, *"Show all 3
adjustments on Background"*, or, when some are already off, *"Show 1 adjustment on Background"*. With no
adjustments it is disabled and reads *"No adjustments to hide on Background"*. The commands are labeled
`Hide adjustments` and `Show adjustments`.

### Solo one node

Select a node and press **Solo** in the header. Solo temporarily bypasses the layer's other enabled
nodes so you can judge one in isolation. It does not bypass other layers, layer styles, masks,
transforms, opacity, or blending, and it never enters history, dirty state, exports, or automation
output.

- An available disabled node can still be auditioned — Solo enables it for the preview while its
  eye stays visibly off, so the stored stack state remains honest. A disabled loaded LUT with a
  missing or corrupt asset cannot start Solo from the Adjust panel; import the LUT again to create a new
  effect.
- Solo is latched: keep it on while tuning parameters and the isolated result rebases live.
- Tap **Solo** again or press **Escape** to restore the full stack. Selecting another node or layer,
  replacing the document, resetting the workspace, or starting a look or blend-mode audition also
  restores it.
- With Before/After open, Before still bypasses every effect and After shows the soloed node; the
  first Escape exits Solo and the second exits the comparison.
- Solo never adds history, changes save state, enters a project, or affects canonical export,
  snapshot, recovery, Scopes, Navigator, handoff, or automation output.

Solo refuses in these cases, each with its own message: *"Select an adjustment to preview it
alone"*, *"{Operation} is already the only adjustment showing on {Layer}"*, and,
for a stack loaded from a damaged project, *"Two adjustments on this layer share an ID, so
neither can be soloed"* or *"This adjustment is not available in this
version, so it cannot be soloed"*. For a disabled loaded LUT with an unavailable asset, it explains
*"This LUT file is missing or damaged · import the LUT again to add it as a new adjustment"*.

### Compare against no effects at all

Press **Y**, use the split-view button in the canvas controls, or choose **View ▸ Before and
After**. The left side is labeled **Before** and the right side **After**. Drag the
divider, or focus it and use Arrow keys (1%), Shift+Arrow (10%), or Home/End. Hold **`\`** for a
momentary full-canvas Before peek, or hold **`Shift+\`** to peek without the selected adjustment. Escape leaves comparison.

For a photo you opened from an image file, **Before** is that photo as it was opened. For any other document it is the
same document without its effects, adjustment layers and layer styles. See
[What "Before" means here](canvas-and-view.md#what-before-means-here). **`Shift+\`** always leaves out one adjustment only.

---

## Looks: preset stacks

Expand the **Looks** disclosure inside the Adjustments card. It holds **24** built-in
presets, each of which appends a configured stack of real, editable nodes:

Vivid, Dramatic, Warm Sunset, Cool Cinematic, Vintage, Matte Fade, Portra Soft, B&W Film, Sepia,
Dreamy Glow, Cross Process, Teal & Orange, Bleach Bypass, Clarity Pop, Pencil Sketch, Comic Book,
Oil Painting, Lomo, Tilt-Shift Mini, Cinematic Flare, Retro Dither, Vintage Sepia, Cyanotype,
Risograph.

- **Audition.** Hover a look with a mouse or pen to preview it after a short delay, or move through the looks
  with the arrow keys for an immediate preview. **Strength** sets how strongly the next look lands. Move away, blur the button, or press **Escape** to restore the
  exact pre-preview appearance. Touch does not hover, so a tap applies directly.
- **Apply.** Click, **Enter**, or **Space** applies the exact previewed stack as one history command
  labeled `Apply {Name}` — including stable procedural seeds, so grain and noise do not jump when the
  preview becomes editable. One undo removes the whole look. Successful native publication is
  announced with the added-node count and contextual Undo. If application cannot be confirmed,
  inspect the effect stack before applying again.
- **Search.** The **Search looks…** box matches preset names, node counts (`3 nodes`), nested
  operation types, and categories, so `Portra`, `grain`, `Stylize`, or `3 nodes` all narrow the row.
  A counter shows visible-over-total.
- **Save your own.** **Save Look…** reads the active layer's effects. Choose the effects to save,
  in their current order; a row says when its effect is off or faded, and excluded effects say
  why. A LUT that needs a file on this device and unavailable effects are not saved. All effects
  that can be saved start chosen, with the default name `{Layer name} Look`. Choosing does not
  change the layer. If the layer changes, choose **Refresh** to see its current effects,
  with all of them chosen again. Leaving the layer ends the dialog.
- **Save outcome.** If the look was not saved, your choices are kept for **Retry Save**, which will
  not make a second copy. If the save could not be confirmed, the look may already be saved;
  Refresh after that starts a new save. Successful saving shows the actual name
  and closes the dialog onto the new look, clearing the Looks search, without previewing or applying anything.
- **Manage.** A saved look's **⋯** menu can favorite, rename, duplicate or delete it. Deleting shows *Delete Custom
  Look* with the body *Delete “{Name}”? Photos you used it on stay as they are.* and the button
  **Delete Look**. If the Look was not deleted, the confirmation stays open for retry or
  Cancel. If the delete could not be confirmed, check the list before trying again. Deleting a saved Look leaves
  already-applied document effects intact.

Custom looks are stored in this browser's local storage on this device. They are not part of the
document and are not written into `.gimpshop` files.

Look presets are also palette commands: search `Apply Portra Soft Look` or just `Portra`. A preset
that contains no operation this build recognizes is disabled with the reason *"{Name} cannot be
previewed or applied: it has no effects this version can use"*.

---

## Automatic corrections

The **Image** menu's four Auto commands read the active layer's histogram and append a *configured,
still-editable* node rather than baking a correction:

| Command | Node it appends |
| --- | --- |
| Auto Levels | A **Levels** node with one black and one white point, so grays stay gray. Colored light is taken out when the photo shows a gray to go by; otherwise only the tone changes. |
| Auto Color | The same, and a photo that is still dark afterwards is lifted. |
| Auto Contrast | A **Levels** node with a value-channel stretch. |
| Auto White Balance | A **Channel Mixer** node with corrected R/G/B gains. |

Each is one history command named after the menu item. Open the resulting node and adjust it like any
other. Because they need a layer histogram, they only do something when the active layer is a raster
layer with sampled pixels — see [What can go wrong](#what-can-go-wrong).

---

## How adjustments interact with the rest of the document

### An adjustment keeps the area it was made in

Add an adjustment while something is selected and it changes only that area, soft edges included. Add
it with nothing selected, or with everything selected, and it changes the whole layer. That holds for
every way of adding one: the Adjustments panel, the menus, looks, the Auto commands, **Repeat Last
Filter**, a 3D LUT, **Match Color** and Ask.

Selecting something else afterwards, or deselecting, never changes a finished adjustment. Neither does
changing its settings. The selection stays active after you add, so several adjustments can share it.
An adjustment with an area says **Selected area** in the list, and its **Adjustment actions** menu has
**Select This Area**, **Use Current Selection** and **Cover Whole Layer**. Each is one Undo step.

- The area moves with the picture when you move, align, turn, straighten, mirror, resize or crop it. An adjustment layer's
  area goes along when you transform the layer together with a photo, as a group or as several selected
  layers. Move the adjustment layer by itself and its area stays where it is.
- It is saved in the `.gimpshop` file. Builds from before areas existed cannot open a file that has
  one, or one saved with a selection still active over a whole-layer adjustment.
- An older file saved with an active selection gives that selection to its adjustments, so it opens
  looking as it did and stays that way after you deselect.
- If an area in a file cannot be read, the adjustment is kept but switched off, and the app says so.
  Choose a new area in its menu to turn it back on.
- A saved look has no area of its own. Applied while something is selected, it takes that area.
- The areas of one document can take up to 256 MB of memory together. That is about seven detailed soft
  areas over a 36-megapixel photo; hard-edged ones take far less. Past that, adding inside another
  selection is refused with a message.

### Masks

For a **raster layer**, the effect stack runs first and the layer mask is applied to the result, so a
mask does limit where that layer's own effects appear. Group layers behave the same way.

For an **adjustment layer**, the mask limits where the adjusted picture replaces the one below.
**Clipping Base** and **Parent Group** scope limit its reach too.

### Group layers

The Adjust panel and both menus refuse to add a node directly to a group layer. Group stacks that arrive
from an imported project still render — the compositor applies a group's effects to the composed
group result — and their rows still appear in the Adjust panel, where you can toggle, reorder, fade, and
delete them.

### The Adjust panel histogram

The **Histogram** disclosure and the graphs inside the Curves and Levels editors show the active
**raster** layer's tones **after** its effect stack has run, sampled at up to a 192 px long edge into
256 bins. The strip can isolate a channel (RGB, R, G, B) and switch between **Lin** and **Log** scale
(*"Log scale — reveals detail hidden under tall spikes"*). Point at the graph to
read the tone under the pointer and the share of the layer that has it. For an adjustment or group layer
there is no layer histogram and the graph shows *No sample*.

The Pro-only **Scopes** panel builds its waveform, parade, and vectorscope from the full document
composite instead. Waveform and parade carry a 0–100 brightness scale; where more pixels share a tone, the
trace is brighter.

### Pixel Provenance Inspector

**View > Inspect Pixel Provenance** arms a one-shot tool: a toast says *"Click the image to inspect
its pixel provenance."*, and your click opens a report titled **Pixel Provenance Inspector** for that
single pixel. It walks the pipeline that produced the final color, one checkpoint per stage —
`source`, `adjustment`, `style`, `mask`, `opacity`, `blend` — showing each stage's color, the
parameters in play, and its perceptual contribution as a ΔE76 distance from the previous checkpoint.
Consecutive stages that move the color less than ΔE 1 are collapsed so the visible contributors stand
out, and the report names the largest single contributor.

This is the fastest way to answer "which node actually did that?" on a deep stack. Two bounds: the
inspection evaluates at most **64** checkpoints and reports how many were omitted, and spatial or
warp-domain nodes are sampled from the native full-resolution render rather than an isolated point.

### History

Every action in this chapter is a single, named history command. Recognizable labels:

`Add {Operation}` · `Add {Operation} adjustment layer` · `Import 3D LUT` · `Apply {Look}` · `Auto Levels` ·
`Auto Color` · `Auto Contrast` · `Auto White Balance` · `Hide {Operation}` · `Show {Operation}` · `Duplicate {Operation}` ·
`Hide adjustments` · `Show adjustments` · `Delete {Operation}` · `Reorder adjustments` ·
`Change effect parameter` · `Change effect opacity` · `Reset {Operation}`

History rows carry composite thumbnails. Hovering a row — or moving keyboard focus to it — scrubs that
past state onto the canvas without committing anything; leaving the row restores the current state.
Clicking jumps. This makes it practical to find the exact parameter drag you want to return to before
you commit to undoing anything.

### Canvas annotations

Notes pinned to document coordinates (**View > Add Annotation**) are a separate non-destructive
surface: they live in document space and are never composited into pixels — the renderer has no
knowledge of them, so they cannot appear in an export.

---

## Performance notes

Each operation is classified by how far it reaches, and the incremental-compositing planner uses that
to avoid full recomposites (`src/engine/ops/opSpatialClass.ts`, ADR 0016):

- **Pointwise** — reads only its own texel. Every tone and color operation except **Clarity** (which
  is spatial), plus position-dependent but texel-local ones: Vignette, Halftone, Film Grain, Dither,
  Lens Flare, Light Leak, Clouds, RGB Noise, HSV Noise.
- **Spatial** — a bounded neighborhood, with the reach derived from the node's own parameters:
  Gaussian Blur, Box Blur, Motion Blur, Unsharp Mask, Sharpen, High Pass, Clarity, Glow, Tilt-Shift,
  Emboss, Edge Detect, Comic, Sketch, Oil Paint, Spread, Pixelize, Ripple, Waves, Chromatic
  Aberration, Scanlines.
- **Unbounded** — warp-domain or image-proportional, which forces a full recomposite: Radial Blur,
  Twirl, Pinch / Bulge, Lens Distortion, Lens Correction, Polar Coordinates, Kaleidoscope, Glitch.

Practical implications: a big-radius blur or any unbounded node on a large layer costs more per edit
than a Curves node; the effected-layer cache is capped at **256 MiB** of retained GPU memory, so very
large documents with many effected layers will re-render rather than stay cached; and
float intermediates (`EXT_color_buffer_float`) fall back to RGBA8 when the device lacks them, which
can show banding on aggressive tone moves.

---

## Saving and interchange

PSD import can reconstruct eligible non-clipped Levels layers as native editable
adjustments. This subset requires RGB8, composite-channel controls with identity
individual RGB channels, Normal blending, full Fill and supported layer settings.
Masks must be absent or implicit full-white masks with zero bounds and supported
metadata. The imported node uses perceptual Levels and covers the whole layer.
Edit its controls in the Adjust panel and save a native project to retain editability.
Clipped Levels and unsupported variants produce layer-specific warnings. A
composite-only fallback retains the merged image and records omitted adjustments.

| Format | Adjustment nodes |
| --- | --- |
| `.gimpshop` (Save Project) | Preserved, editable, with parameters, enabled state, and per-node opacity. Document-owned 3D LUT payloads are carried as bounded local archive assets. |
| `.gimpshoproj` portable project | Transfers snapshot documents, which are themselves `.gimpshop` archives. Unreadable or remote-only documents can be skipped. |
| PSD export | Not editable. An adjusted layer is written the way it looks, as finished pixels, and the export warns that its adjustments can no longer be changed in Photoshop. Adjustments on a group are left out, with a warning. |
| OpenRaster export | **Not** preserved. Warning: *"Layer "{Name}" has N non-destructive effect(s) that OpenRaster baseline cannot preserve as editable effects."* |
| PNG / JPEG / WebP / AVIF / TIFF / BMP / PDF export | Rendered pixels only. |

The PSD export row above is about this chapter's **AdjustmentNode** effects, not the separate Layer
Styles stack. On PSD **import**, eight supported Photoshop effects — drop shadow, inner shadow,
outer/inner glow, bevel, stroke, color overlay, and gradient overlay — are reconstructed on raster
layers as editable Layer Styles. Effects on groups are refused; Satin and Pattern Overlay are
dropped; and unsupported blend modes, color spaces, units, measurements, parameters, or excessive
effect counts produce granular per-layer loss records. PSD export writes the same eight Layer Style
types as real Photoshop effects, while recording losses such as Normal-blend normalization, extra
single-slot effects, and omitted disabled styles. The brief open/export notification
summarizes warning counts. PSD import records also expose every layer-specific warning
through **Recent notifications → Details** for the session. **Clear History** removes
those records. The full format limits are documented in `docs/CAPABILITY_MATRIX.md`.

When loading a `.gimpshop` project, a malformed node is skipped rather than aborting the whole load —
losing one adjustment is preferable to losing the document. A node whose `type` this build does not
recognize is kept in the stack rather than dropped, and Solo refuses it with *"This adjustment
is not available in this version, so it cannot be soloed"*.

---

## Automation boundary

Ask can prepare supported adjustment drafts for review. A draft enters the document only after **Keep**, and native Undo reverses the change. File-dependent and unsupported effects remain available through the editor where their own controls permit them. See [Ask](ask.md) and the [capability matrix](../CAPABILITY_MATRIX.md).

## What can go wrong

**"WebGL2 is required for GIMPshop Web." / "This browser could not start the photo display."** The compositor could not start, so no effects render. GIMPshop Web
requires WebGL2; there is no CPU fallback for the effect pipeline.

**"The photo display was interrupted. Your saved files are unchanged. Waiting for the browser to
restore the display…"** The GPU dropped the context. The app then reports *"The display is back.
Checking whether the editor can resume with all your edits…"* If exact recovery is not possible you
get a longer message ending *"Reload to check for a recovery copy. Restored tabs start with no Undo
history."* Your node graph is
document state and survives; the pixel precision and undo stack may not. An initialization failure
keeps the red frame and leads with **Reload**; the context-lost and context-restored messages are
waits, shown with a spinner and no danger frame.

**An Auto command appears to do nothing.** Auto Levels, Auto Color, Auto Contrast, and Auto White
Balance need a layer histogram. The menu enables them for any non-group layer, but the histogram is
only sampled for raster layers with pixels — on an adjustment layer, or a layer with no samples, the
command exits without adding a node or a history entry. Select the raster layer you want to correct
first, or add the Levels node manually.

**Add makes a new layer when a group is selected.** Groups hold no adjustments of their own, so the
operation arrives as an adjustment layer above the group.

**Your adjustment covers only part of the layer.** Something was selected when you added it; the list
says **Selected area**. Choose **Cover Whole Layer** in its **Adjustment actions** menu.

**"This adjustment has no settings."** Expected for Invert and Linear Invert. Use the node's
effect opacity to fade them.

**A 3D LUT did not import.** The picker reports the exact admission or parser error: empty or
over-2-MiB text, a 1D LUT, an unsupported directive, an invalid `LUT_3D_SIZE`, malformed samples, or
an invalid input domain is rejected without adding a node. If the document changed while parsing, the app says *"The document changed during import. The LUT was not added. Choose the file again."*

**A loaded 3D LUT node is disabled.** Its document-owned asset is missing or corrupt. The renderer
uses an identity pass rather than guessing another grade, and the Adjust panel directs you to import
the LUT again to create a new reversible effect.

**Solo is grayed out.** The button explains why: no node selected, the node is already the only active
one, duplicate effect ids in a loaded stack, an unsupported effect type, or a disabled
loaded LUT with a missing or corrupt asset. For a missing or corrupt LUT asset, import the LUT again
to create a new effect before using Solo preview.

**A look preset chip is grayed out.** Either the active layer is a group (*"Select a raster or
adjustment layer to apply {Name}"*) or the preset's nodes are all unrecognized by this build.

**Pixel provenance is unavailable.** The inspector reports *"The photo display is unavailable right
now, so this pixel can’t be inspected. Try again in a moment."* if the compositor is not running, and
*"This pixel could not be inspected. Your photo is unchanged. Try another point."* if the inspection itself fails. On a very deep document the report will also say how many
of the 64 checkpoints were omitted.

**A merge quietly flattened your work.** It did not do it quietly — the confirmation named the exact
counts before you agreed. Undo from History; the merge is a single reversible command.

---

## Quick reference

| Action | Where |
| --- | --- |
| Add one of the 61 searchable operations to the active layer | Adjust **Add**, or the **Image** / **Filter** menus, or Cmd+K |
| Import a local 3D LUT node | Adjust **Add** → **Import 3D LUT…** with a non-group layer selected |
| Add a searchable operation as an adjustment layer | The layer-stack button in the Add popover, or **Shift+Enter** |
| New adjustment layer | **Layer ▸ New Adjustment Layer** (Curves, Levels, Exposure, Hue-Saturation, White Balance) |
| Direct Tone / Color shortcuts | **Cmd/Ctrl+L** (Levels), **Cmd/Ctrl+M** (Curves), **Cmd/Ctrl+U** (Hue-Saturation), **Cmd/Ctrl+B** (Color Balance), **Cmd/Ctrl+I** (Invert), **Shift+Cmd/Ctrl+U** (Desaturate) |
| Change an adjustment layer's reach | **Layer ▸ Adjustment Scope** → Backdrop / Parent Group / Clipping Base |
| Fade one node | Node editor → **More settings** → **Strength** |
| Reset one node | Selected-effect toolbar → **Reset to defaults** (or **Adjustment actions** → **Full reset** for a 3D LUT) |
| Reset only effect strength | Node editor → **More settings** → double-click **Strength** |
| Bypass one node | The eye on its row |
| Bypass every node on the layer | The eye in the Adjustments header |
| Reorder | Selected-effect up/down arrows, or drag the row; clear search first |
| Isolate one node | **Solo** in the header; **Esc** restores |
| Compare with all effects off | **Y** (**View ▸ Before and After**), or hold **`\`** to peek; hold **`Shift+\`** to peek without the selected adjustment |
| One-click looks | Adjust → **Looks**, or Cmd+K → `Apply {Name} Look` |
| Save the current portable, non-LUT nodes as a look | Adjust → Looks → **Save Look…** |
| Histogram-driven corrections | **Image > Auto Levels / Auto Color / Auto Contrast / Auto White Balance** |
| Explain one pixel | **View > Inspect Pixel Provenance** |
| Undo / Redo | **Cmd+Z** / **Shift+Cmd+Z** |
| Search Commands | **Cmd+K** (**Ctrl+K** on Windows/Linux) |

---

## See also

- `GIMP_ALGORITHMS.md` — the authoritative formulas behind Curves (§2.1), Levels (§2.2),
  Brightness-Contrast (§2.3), Exposure (§2.4), Threshold (§2.5), Invert (§2.6), Desaturate (§2.7),
  Posterize (§2.8), Hue-Saturation and Color Balance (§3), the spatial filters (§4), and Lens
  Correction (§7).
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary for automation, hosted-only features, and
  what is not promised.
- `docs/adr/0038-local-3d-lut-assets.md` — the local picker, asset, archive, rendering, and automation
  boundaries for the 3D LUT node.
- `docs/ARCHITECTURE.md` — the compositor frame, transient-preview revisions, and the clipping/scope
  invariants.
