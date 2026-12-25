# Filters and photo actions

**Quick start:** choose an editable effect when you may revise it later; choose a photo action only when you intend to change source pixels. Check the active layer and selection before running either.

GIMPshop Web has two different things that people both call "filters", and they behave
differently enough that it is worth getting the distinction straight before you use either.

- **Non-destructive effects** (62 registered nodes). Sixty-one appear in the searchable **Add** list
  and the **Image** / **Filter** menus; **3D LUT** is the 62nd, and a new LUT asset is chosen with
  **Import 3D LUT…** at the top of the Add popover. These editable nodes render on the GPU every
  frame, never touch the layer's stored pixels, can be re-ordered, disabled, faded, or deleted at
  any time, and keep the area that was selected when you added them.
- **Photo actions** (25 of them). Twenty-three are one-shot CPU operations that read the whole
  active raster layer and bake one undoable pixel change; twelve of them change only the selected
  part when something is selected. **Content-Aware Fill** instead writes only
  inside a required selection, while **Extract palette from image** reads the composite and changes
  no pixels. Twenty-one parameterized actions open a dialog titled with its menu name; it shows
  the adjustable values, and the filter shows on the photo itself while you set it. Twenty-three
  actions live in the
  **Image** menu, **Content-Aware Fill** lives in the **Edit** menu, and **Extract palette from
  image** is a button in the Color panel. A closely related Edit-menu command, **Smooth Fill**, works the same way but is not one of the 25 automation-addressable photo actions.

Filter and photo-action execution — including importing and applying a 3D LUT — runs entirely in
your browser, with no server or model provider in the operation path. Standalone projects and hosted
projects without Cloud backup do not upload LUT bytes. If a signed-in hosted user explicitly enables
per-project Cloud backup, the complete saved `.gimpshop` snapshot includes its document-owned LUT
assets; that backup is separate from running the filter.

## Where each thing lives

| Surface | What it contains |
| --- | --- |
| **Filter ▸ All Filters…** | Every filter as a small picture of your own photo; see below. |
| **Filter** menu | The Blur, Sharpen, Noise, Pixel, Stylize, and Distort effect categories (37 operations), one submenu per category. The Pixel category holds a single operation, so **Pixelize** sits inline between the Noise and Stylize submenus. |
| **Image** menu | The four Auto corrections, then the **Tone** and **Color** submenus (25 operations), then the geometry commands, then the Image-menu photo actions under the **Repair & Detail** and **Artistic** submenus (**Dither (Floyd–Steinberg)** stays in Search Commands so **Filter ▸ Stylize ▸ Dither** is the one Dither menu row). **Match Color to Reference…** and **Match Color to Layer Below** sit in **Repair & Detail**, between **Dehaze…** and **Surface Blur…**. **Canny Edges…** and **Normal Map…** close the Pro menu as top-level rows (and stay in Search Commands in Essentials): they produce a map rather than a treatment. |
| **Edit** menu | **Find Specks…**, which looks for dust and small scratches; then **Content-Aware Fill** and **Smooth Fill** — the two selection-driven fills — followed by **Remove Red-eye**, a selection-required pixel correction. |
| Adjust → effect stack header → **Add** | **Import 3D LUT…** first, then a searchable list of the other 62 effects, with an extra button per search row to add that operation as an adjustment layer instead. |
| Color panel → saved colors → **Extract palette from image** | The palette-extraction photo action. |
| Search Commands (`Cmd/Ctrl+K`) | Every menu command above, by title or by curated search synonyms. |

The Filter menu's six category submenus and the Image menu's **Tone** and **Color** submenus are
generated from the operation registry after deliberately excluding 3D LUT, so their combined 61
labels match the searchable subset. **Import 3D LUT…** is the only UI path for choosing a new LUT
asset; saved or duplicated LUT nodes retain their existing document-owned reference. The photo
actions in the Image menu are a fixed hand-written list, grouped into **Repair & Detail** and
**Artistic** (with plain-English menu labels, and Search Commands keeps the algorithm names
searchable). Filter-menu items have no keyboard shortcuts; six **Image ▸ Tone / Color** adjustments
do (**Levels** `Cmd/Ctrl+L`, **Curves** `Cmd/Ctrl+M`, **Invert** `Cmd/Ctrl+I`, **Desaturate**
`Shift+Cmd/Ctrl+U`, **Hue-Saturation** `Cmd/Ctrl+U`, **Color Balance** `Cmd/Ctrl+B`), and the
palette is the fast path for the rest.

## See every filter on your photo

**Filter ▸ All Filters…** shows what each filter would do before you choose one.

1. Select the layer to change and choose **Filter ▸ All Filters…**.
2. Look through the pictures. They stand in the menus' groups, and the arrow keys move between them.
3. Press one. It does what its menu row does: a live effect is added to the layer, a photo action opens its settings.

It holds the **Filter** menu, **Repair & Detail** and **Artistic**. **Tone** and **Color** are not in it; **Add** in
**Adjust** shows those. The pictures are small and use example settings, so the result at full size can look finer. A
dimmed one says why it cannot be used on this layer.

## Smooth the skin in a portrait

**Filter ▸ Blur ▸ Smooth Skin** evens out blotches, redness and shine and keeps the pores. Red
cheeks, a red nose or chin move towards the skin's own tone. Freckles stay, and dark skin keeps its depth and warmth.

1. Select the photo layer and choose **Smooth Skin**. It finds the skin on this device and leaves out eyes, brows, lips and hair.
2. In **Adjust**, set **Smoothing** and **Spot size**. **Strength**, under **More settings**, fades the whole effect.
3. To treat only one part, or when it says *No skin found*, select the place first and choose **Smooth Skin** again.

It is one live adjustment, so you can change or delete it later. It does not take away single spots or wrinkles; use the
**Healing Brush** for those.

## Part 1 — Non-destructive effects

### Adding an effect

Any of these work:

- **Filter ▸ <category> ▸ …** or **Image ▸ Tone / Color ▸ …** picks the operation and appends
  it to the selected layer's effect stack. These items are disabled unless a layer is selected and
  it is not a group.
- **Adjust ▸ Add** opens a popover whose first control, **Import 3D LUT…**, opens a local file
  picker for a user-selected `.cube` LUT. Beneath it, a search field labeled *Search adjustments…* covers the other 62 operations. A counter to the right of the field shows
  `visible/total`. Type to filter by operation name, category, description text, parameter label, or
  curated keyword; `ArrowUp` / `ArrowDown` move the highlight and `Enter` adds the highlighted
  operation. Each search row also has a layers icon on its right: that adds the same operation as a
  new **adjustment layer** instead of attaching it to the current layer. If nothing matches you get
  *No matching operations* with a **Clear Search** button.
- For one of the 61 menu/search operations, use **Search Commands** (`Cmd/Ctrl+K`) and search the
  operation name or a synonym. There is no 3D LUT palette command because choosing that asset
  requires the local picker. The palette knows a lot of aliases that the titles do not contain —
  `grayscale` finds **Black & White** and
  **Desaturate**, `soften` finds **Gaussian Blur**, `mosaic` finds **Pixelize**, `duotone` finds
  **Gradient Map**, `fisheye` finds **Lens Distortion**, `de-fringe` finds **Lens Correction**,
  `datamosh` finds **Glitch**.
- On a layer with an empty stack the Adjust panel offers three quick-start buttons —
  **Brightness-Contrast**, **Levels**, **Curves**.

### Tuning an effect

Select a row in the effect stack and the node editor appears below it, headed by the operation
label and its category, with a **Reset to defaults** button (circular-arrow icon) that returns every parameter *and* the strength to the registry defaults in one undoable step.

- **Strength**, under **More settings**, is a 0–100% value on every adjustment. It blends this one node's result back toward its input, so any filter can be dialled
  back without changing its parameters. Effect rows show a value below 100% in their meta line, in
  the form `Category · 60% · Hidden`.
- Every numeric parameter readout is a scrubby control: drag it horizontally to change the value,
  hold Shift for ×10 steps, hold Alt for ×0.1 steps, double-click to reset that one parameter, or
  focus it and use the arrow keys.
- Some operations have no editable parameters at all (**Invert**, **Linear Invert**). Their editor says *This adjustment has no settings.*

### Managing the stack

Effect rows can be selected, toggled (the eye), duplicated, deleted, moved up/down with their
buttons, or dragged to a new position. The stack header has:

- a bypass button whose tooltip names exactly what it will do — *Hide all 3 adjustments on
  Background* / *Show all 3 adjustments on Background* (with a partly hidden stack it names
  only the hidden ones, *Show 2 adjustments on Background*);
- a **Solo** button that temporarily isolates the selected node on the canvas without changing any
  eye state (press `Escape` or tap **Solo** again to restore);
- the **Add** popover described above.

### Effects and selections

An effect added while something is selected changes only that area, and keeps it: selecting
something else or choosing **Select ▸ None** afterwards leaves it as it is. A feathered selection
gives a feathered filter edge, and a partly selected pixel gets a partial amount of the effect.

To see or change the area later, use **Select This Area**, **Use Current Selection** and **Cover
Whole Layer** in the effect's **Adjustment actions** menu. See
[An adjustment keeps the area it was made in](adjustments.md#an-adjustment-keeps-the-area-it-was-made-in).

### The 63-operation catalog

For the 61 searchable operations, descriptions below are the text the app itself shows under each
entry in the **Add** popover. The 3D LUT sentence is its `adjustmentSearch.ts` metadata; the popover exposes
that node through **Import 3D LUT…** rather than a search row. Parameter names are the labels in the
node editor; the value in parentheses is the default.

#### Tone (12) — Image ▸ Tone

| Operation | What it does | Parameters |
| --- | --- | --- |
| Brightness-Contrast | Quickly rebalance overall lightness and punch with two familiar tone controls. | Brightness (0), Contrast (0), each −1…1 |
| Levels | Set black, white, gamma, and output points against the image histogram. | TRC (Perceptual / Linear), per-channel Levels for Value, Red, Green, Blue, Alpha |
| Curves | Shape tonal response with editable points per value, RGB, or alpha channel. | TRC (Perceptual / Linear), per-channel Curves for Value, Red, Green, Blue, Alpha |
| Shadows-Highlights | Lift dark areas or recover bright areas with a local luminance mask. | Shadows (0), Highlights (0), Radius (0 px = automatic 5% of the shorter image side) |
| Exposure | Adjust scene exposure in stops while keeping black-level control close at hand. | Black level (0, −0.25…0.95), Exposure (0, −8…8 stops) |
| Threshold | Convert tones into hard black and white using low and high cutoff points. | Low (0.5), High (1) |
| Invert | Invert colors in perceptual space for a classic photographic negative. | none |
| Linear Invert | Invert colors in linear light for physically consistent value reversal. | none |
| Desaturate | Remove color using GIMP-style luminance, luma, lightness, average, or value modes. | Mode (Luminance / Luma / Lightness / Average / Value) |
| Posterize | Reduce tonal levels for banded graphic color and poster-style looks. | Levels (8, 1…64) |
| Solarize | Partially invert tones above a threshold for darkroom-style solarization. | Threshold (0.5) |
| Clarity | Increase or soften local midtone contrast for texture and presence. | Amount (0.3, −1…1), Radius (40, 1…100) |

#### Color (14 registered) — Image ▸ Color (13) + 3D LUT import (1)

| Operation | What it does | Parameters |
| --- | --- | --- |
| Hue-Saturation | Tune hue, saturation, and lightness globally or by individual color range. | Hue / Saturation / Lightness for Master, Red, Yellow, Green, Cyan, Blue, Magenta; Overlap (0) |
| Color Balance | Push shadows, midtones, and highlights along cyan-red, magenta-green, and yellow-blue axes. | Cyan/Red, Magenta/Green, Yellow/Blue (three tonal bands each), Preserve luminosity (on) |
| Selective Color | Shift CMYK ink balance within individual color and tonal ranges, Photoshop-style. | Cyan, Magenta, Yellow, Black across Reds, Yellows, Greens, Cyans, Blues, Magentas, Whites, Neutrals, Blacks; Method (Relative / Absolute) |
| Vibrance | Boost muted colors while protecting already saturated areas. | Vibrance (0), Saturation (0) |
| White Balance | Warm, cool, or tint the image for white-balance correction. (Formerly Color Temperature; both names find it.) | Temperature (0), Tint (0) |
| Black & White | Build a monochrome mix from individual color-channel contributions. | Reds (0.4), Yellows (0.6), Greens (0.4), Cyans (0.6), Blues (0.2), Magentas (0.8) |
| Channel Mixer | Remap RGB channels into each output channel, with optional monochrome output. | A 3×3 grid of Red/Green/Blue ← Red/Green/Blue, Monochrome (off) |
| Gradient Map | Map shadows and highlights through custom colors for duotone grading. | Gradient ramp with 2–32 ordered color, position, and opacity stops; the initial ramp runs #1b1b3a → #f3d9a4. Stop opacity multiplies source alpha; the node's Fade control is the overall input/output mix. |
| 3D LUT | Apply a locally imported 3D color lookup table non-destructively in the linear working space. | Local Iridas `.cube` asset (`LUT_3D_SIZE` 2…32; picker limit 1 byte–2 MiB). Use the node's Fade control for overall strength. |
| Tritone | Map shadows, midtones, and highlights through three ink colors for a tritone print look. | Shadows (#241a33), Midtones (#9c5f86), Highlights (#f4dbaa), Amount (1) |
| Sepia | Apply a classic warm sepia monochrome tone with adjustable strength. | Amount (1) |
| Photo Filter | Apply a color filter with density while optionally preserving luminosity. | Color (#ec8a00), Density (0.25), Preserve luminosity (on) |
| Color Fill | Overlay a solid color at adjustable opacity as a live fill effect. | Color (#3b82f6), Opacity (0.5) |
| Split Toning | Tint shadows and highlights separately with balance and amount controls. | Shadows (#1f3a5f), Highlights (#f0c060), Balance (0), Amount (0.4) |

**3D LUT is the one manually imported catalog entry.** Select a non-group layer, open **Adjust ▸
Add**, press **Import 3D LUT…**, and choose a local `.cube` file. The strict parser accepts 3D Iridas
LUTs with `LUT_3D_SIZE` 2…32 and rejects 1D LUTs. A successful import appends one undoable 3D LUT
node; it does not appear in the **Image** / **Filter** menus or the 61-row search, and there is no
search-row shortcut for creating it as a new adjustment layer. The node samples the LUT in the linear
working space, leaves alpha unchanged, and uses the normal Fade control. The generic editor renders
LUT Asset and LUT Digest reference rows, but their listed choices are empty sentinels rather than
replacement LUTs; **Import 3D LUT…** is the supported asset chooser. Choosing an empty sentinel or
pressing **Reset to defaults** clears the affected reference, removes the grade from that node, and
can prune an otherwise unreferenced LUT asset; Reset also restores Fade to 100%. Undo restores the
reference, or import again to create a new LUT node. Native `.gimpshop` projects carry the
document-owned LUT asset. If that asset is missing or corrupt on load, the node is visibly disabled
instead of guessing a replacement; import the LUT again to create a new reversible effect.

#### Blur (6) — Filter ▸ Blur

| Operation | What it does | Parameters |
| --- | --- | --- |
| Gaussian Blur | Soften detail with a smooth Gaussian radius on X and Y axes. | Horizontal radius (1.5), Vertical radius (1.5), each 0…300 |
| Box Blur | Apply a fast rectangular blur with independent horizontal and vertical radius. | Horizontal radius (4), Vertical radius (4), each 0…50 |
| Motion Blur | Smear detail along an angle to suggest camera movement or speed. | Distance (20 px), Angle (0°) |
| Radial Blur | Blur around a center point with spin or zoom for rotation or dolly motion. | Mode (Spin / Zoom), Amount (20), Center X (0.5), Center Y (0.5) |
| Tilt-Shift | Blur outside a focus band for miniature and depth-of-field looks. | Blur (14), Focus center (0.5), Focus width (0.22), Orientation (Horizontal / Vertical) |
| Smooth Skin | Even out blotches, redness and shine on skin and keep the pores. It finds the skin on this device (not eyes, brows, lips or hair), or uses your selection. Repeat finds the skin of the next photo anew; Looks, copied adjustments and recordings leave it out. | Smoothing (50 %), Spot size (from the face, 2…200 px) |

#### Sharpen (3) — Filter ▸ Sharpen

| Operation | What it does | Parameters |
| --- | --- | --- |
| Unsharp Mask | Sharpen edges with radius, amount, and threshold controls. | Radius (3, 0…40), Amount (0.5, 0…10), Threshold (0) |
| Sharpen | Apply direct detail sharpening with radius, strength, and threshold. | Radius (0.75, 0.24…4), Strength (0.6, 0…3), Threshold (0) |
| High Pass | Isolate high-frequency detail for sharpening and texture workflows. | Radius (10, 1…50) |

**Sharpen** and **Clarity** change lightness only and stay within the range of the neighboring
pixels, so they draw no colored outlines or glowing edges, and highlights and shadows roll off
instead of clipping. Clarity leaves strong edges alone and adds texture and local contrast. Print and
graphics get less punch than before. A node made before this change, a built-in look and a saved
recipe keep the earlier rendering; replace the node to get the new one. **Unsharp Mask** stays GIMP's
per-channel filter.

#### Noise (4) — Filter ▸ Noise

| Operation | What it does | Parameters |
| --- | --- | --- |
| RGB Noise | Add channel-specific RGB noise with seed and distribution controls. | Red / Green / Blue (0.2 each), Alpha (0), Gaussian (on), Independent channels (on), Correlated (off), Linear light (on), Seed |
| HSV Noise | Perturb hue, saturation, and value for colorful texture and variation. | Dulling (2), Hue (3), Saturation (0.04), Value (0.04), Seed |
| Spread | Randomly displace each pixel within a radius to scatter and roughen detail. | Amount X (5 px), Amount Y (5 px) |
| Film Grain | Layer realistic grain with size, intensity, and monochrome controls. | Intensity (0.15), Size (1), Monochrome (on) |

**Film Grain** used to repeat its pattern every few pixels, which showed as faint vertical lines. A newly
added Film Grain does not. Grain already stored in a document, look or recipe keeps its older pattern.

Procedural operations — **Film Grain**, **Clouds**, **Glitch**, **Spread**, and anything that
exposes a Seed parameter — get a fresh random seed each time you add a new instance, so two grain
nodes do not produce identical patterns. Look presets pin their seeds instead, so a preview and its
applied result match exactly.

#### Pixel (1) — Filter menu, inline as **Pixelize**

| Operation | What it does | Parameters |
| --- | --- | --- |
| Pixelize | Block pixels into configurable mosaic cells with offset and aspect controls. | Size X / Size Y (16 each), Offset X / Offset Y (0), Ratio X / Ratio Y (1) |

#### Stylize (14) — Filter ▸ Stylize

| Operation | What it does | Parameters |
| --- | --- | --- |
| Vignette | Darken or lighten image edges with midpoint, roundness, and feather controls. | Amount (−0.5), Midpoint (0.5), Roundness (0.5), Feather (0.4) |
| Emboss | Convert luminance into raised relief using azimuth, elevation, and depth. | Light angle (135°), Light height (45°), Depth (2) |
| Edge Detect | Find high-contrast contours and turn them into an outline-style layer. | Strength (1.5, 0.1…6) |
| Glow | Bloom bright areas with soft radius, strength, and threshold controls. | Radius (8), Strength (0.7), Threshold (0.4) |
| Halftone | Translate tones into angled print-style dots with adjustable dot size. | Dot size (8 px), Angle (45°) |
| Oil Paint | Smooth pixels into painterly strokes with a controllable sampling radius. | Radius (4, 1…16) |
| CRT Scanlines *(also found as Scanlines (CRT))* | Add CRT-style horizontal lines with RGB shift and intensity controls. | Intensity (0.4), Line size (2 px), RGB shift (1.5 px) |
| Comic | Flatten the brightness into levels, keep each color, and draw dark outlines. | Levels (4, 2…8), Edge (2) |
| Sketch | Turn luminance detail into a pencil-like drawn line treatment. | Strength (2, 0.2…5) |
| Dither | Reduce tones into patterned steps for retro ordered-dither output. | Levels (3, 2…8) |
| Lens Flare | Place a colored flare highlight with position, intensity, and size. | Position X (0.7), Position Y (0.3), Intensity (1), Size (1), Color (#fff0cc) |
| Light Leak | Wash the frame with an angled analog color leak. | Angle (45°), Intensity (1), Coverage (0.5), Color (#ff7a3c) |
| Clouds | Generate layered cloud texture between two colors with scale and detail. | Scale (8), Detail (6), Amount (1), Low color (#10131c), High color (#e8eefc) |
| Glitch | Break the image into digital blocks with RGB shift and displacement. | Amount (0.5), Block size (24), RGB shift (8) |

#### Distort (9) — Filter ▸ Distort

| Operation | What it does | Parameters |
| --- | --- | --- |
| Twirl | Spin pixels around the center with controllable angle and radius. | Angle (180°, −720…720), Radius (0.6) |
| Ripple | Wave pixels horizontally, vertically, or both with amplitude and wavelength. A photo is mirrored at its frame, so no edge stays empty. | Amplitude (10 px), Wavelength (40 px), Orientation (Horizontal / Vertical / Both) |
| Waves | Ripple pixels outward in concentric rings from a center point. A photo is mirrored at its frame, so no edge stays empty. | Amplitude (10 px), Wavelength (40 px), Phase (0), Center X (0.5), Center Y (0.5) |
| Pinch / Bulge | Pull pixels inward or push them outward for pinch and bulge distortion. | Amount (0.5, −1…1), Radius (0.6) |
| Lens Distortion | Correct or add barrel and pincushion lens curvature with main, edge, and zoom controls. | Curvature (0), Edge curvature (0), Zoom (0), each −1…1 |
| Lens Correction | Fix barrel or pincushion curvature, vignette fall-off, and color fringing from a real lens profile. | Curvature, Edge curvature, Zoom, X shift, Y shift, Brighten (each −100…100), Red fringe, Blue fringe (each −10…10) |
| Polar Coordinates | Convert rectangular coordinates to polar space or unwrap polar imagery back. | Mode (Rectangular → Polar / Polar → Rectangular) |
| Chromatic Aberration | Offset RGB channels for lens fringe, glitch, and dispersion looks. | Amount (6 px), Mode (Radial / Linear), Angle (0°, Linear only) |
| Kaleidoscope | Mirror the image into repeated radial segments for symmetrical patterns. | Segments (6, 3…24), Angle (0°) |

**Lens Distortion vs Lens Correction.** They are deliberately different operations. *Lens
Distortion* is the creative one with three normalized −1…1 knobs. *Lens Correction* is the faithful
GEGL port: pixel-space remap, a movable optical center (X / Y shift), vignette correction (Brighten),
and per-channel chromatic-aberration correction (Red fringe / Blue fringe), using GEGL's own ranges.

## Part 2 — Photo actions

### What a photo action does

A photo action reads the active raster layer back from the GPU, runs a pure CPU algorithm on those
pixels, and writes the result back as **one** history command named after the action. Twenty-three
of the 25 read the whole layer; **Content-Aware Fill** — and the closely related **Smooth Fill**,
which is not one of the 25 — process only the selected region, and **Extract palette
from image** reads the composite and writes no pixels at all.

Practical consequences:

- **It bakes pixels.** Unlike an effect node, the result is stored in the layer. `Cmd/Ctrl+Z` is
  the only way back. **Match Color to Layer Below** is the exception: it adds an adjustment, so the photo's
  pixels stay as they were.
- **Twelve photo actions stay inside an ordinary active selection.** **Surface Blur**, **Denoise**,
  **Edge-Preserving Smooth**, **Flatten Noise**, **Remove Specks**, **Cell Mosaic**, **Low Poly**,
  **Ink Sketch**, **Painterly**, **CMYK Halftone**, **Crosshatch Sketch** and **Normal Map** read the
  whole layer but change only the selected pixels, blended by the selection's soft edge, in the
  preview too. The others work from the whole photo (a histogram, a palette, haze or dot density
  measured across it, or whole rows for **Pixel Sort**), so they process the whole active layer and
  their dialog says so whenever something is selected. Recipes, project batches and automation always run a
  photo action on the whole layer. **Content-Aware Fill** goes further: it *requires* a selection and
  operates only inside it. The related **Smooth Fill** and **Remove Red-eye** Edit
  commands also require a selection, but neither is one of the 25 photo actions. **Extract palette
  from image** reads the composite and writes no pixels.
- **It needs an unlocked raster layer.** Photo-action menu items are disabled when the selected
  layer is a group, an adjustment layer, or is locked, and on a text, shape or smart object layer, whose
  pixels are redrawn from its source; the row says why. The Filter menu works on all of these. Among the photo
  actions, **Match Color to Layer Below** works on those too and requires a photo layer below it in the same
  parent, **Content-Aware Fill** additionally requires a selection, and **Extract palette** only
  requires an open document. The separate **Smooth Fill** and **Remove Red-eye** commands require an
  unlocked raster layer and a selection.
- **21 of them now have a dialog.** Choosing one opens a small parameter dialog with the filter's
  own controls, seeded with the shipped defaults (or what you last applied this session), a
  **Reset** button, presets shown as pictures of your photo where the filter has them, and a **Before** button (click to compare, hold to peek).
  The dialog stands beside the photo, which shows the result as you set it; where the photo cannot show it, the
  preview is in the dialog. Clicking the photo keeps the dialog open: **Escape**, **Cancel** or **×** closes it. `Enter` applies, from a slider too. Applying at the defaults produces exactly the result
  it always did. **Equalize**, **Content-Aware Fill** and **Match Color to Layer Below** run without
  a parameter dialog. Color-panel **Extract palette** has a separate palette review. The separate
  **Smooth Fill** and **Remove Red-eye** Edit commands also run with fixed behavior.
- **Filter ▸ Repeat (`Cmd/Ctrl+F`) runs the last one again** on the current layer, with the same settings and
  without the dialog. The last few filters are listed under it.
- **The History entry names what you changed.** At defaults it reads `Denoise`;
  move a value and it reads `Denoise (Strength 48)`, listing up to three changed
  parameters and then `+N more`. A photo action bakes pixels, so this is the only record of what
  was decided.
- **It runs off the main thread, and you can cancel it.** A centered spinner appears over the
  canvas reading the action's name followed by an ellipsis — for example
  `Denoise…` — with a **Cancel** button beside it. The pixel computation happens on
  a background thread, so the tab keeps responding while it runs: the spinner animates, the window
  scrolls, and Cancel takes effect immediately rather than after the work finishes. Canceling
  leaves the layer exactly as it was and adds nothing to History. Long-running actions are still
  bounded by a working-resolution cap; see *Working-resolution caps* below.

### Cleanup and correction

The **Image ▸ Repair & Detail** menu uses plain labels; the algorithm names in parentheses remain
searchable in **Search Commands** (`Cmd/Ctrl+K`).

| Menu item | Algorithm | Default settings |
| --- | --- | --- |
| Image ▸ Repair & Detail ▸ Local Contrast… *(also found as Adaptive Equalize (CLAHE))* | Contrast-Limited Adaptive Histogram Equalization (Zuiderveld 1994), applied to luma so hue and saturation do not shift | contrast limit 2.5, 8 × 8 tiles |
| Image ▸ Repair & Detail ▸ Equalize | Global per-channel histogram equalization via the cumulative histogram; transparent pixels are excluded and left untouched | none |
| Image ▸ Repair & Detail ▸ Dehaze… | Dark Channel Prior haze removal (He, Sun & Tang 2009) | patch radius 7, haze retention 0.95, smoothing radius 12 |
| Image ▸ Repair & Detail ▸ Even Out Lighting… *(also found as Retinex (MSRCR))* | Reads the light on the photo as a smooth surface over its brightness and takes most of it out, so shaded parts and dark corners come up to the lit ones. Colors, white and black stay; a dark thing on a lighter ground stays dark | Strength 46, Color 125 (the photo's own), Contrast 1 |
| Image ▸ Repair & Detail ▸ Denoise… *(also found as Denoise (Non-Local Means))* | Patch-similarity denoising (Buades et al. 2005) on the full-size pixels. Its strength follows the noise measured in the photo, and color noise is cleaned harder than lightness, so a photo without noise hardly changes | patch radius 2, search radius 5, Strength 32 (as much as was measured) |
| Image ▸ Repair & Detail ▸ Flatten Noise… *(also found as Total Variation Denoise)* | ROF variational denoising via Chambolle's projection; flattens noise while keeping edges, giving a faintly cartoon finish | strength 14, 40 passes |
| Image ▸ Repair & Detail ▸ Remove Specks… *(also found as Median Filter)* | Classic order-statistic rank filter; removes salt-and-pepper / impulse noise and dust that averaging denoisers smear | radius 1 (3 × 3 window) |
| Image ▸ Repair & Detail ▸ Surface Blur… | Bilateral filter (Tomasi & Manduchi 1998); smooths texture and noise while keeping strong edges crisp | spatial radius 4, range sigma 30 |
| Image ▸ Repair & Detail ▸ Edge-Preserving Smooth… *(also found as Edge-Preserving Smooth (Anisotropic))* | Perona–Malik anisotropic diffusion; diffusion stops at edges | edge threshold 20, step size 0.2, 15 passes |

### Stylize and artistic

| Menu item | Algorithm | Default settings |
| --- | --- | --- |
| Image ▸ Artistic ▸ Painterly… *(also found as Painterly (Anisotropic Kuwahara))* | Anisotropic Kuwahara (Kyprianidis et al. 2009): elliptical, structure-tensor-oriented sectors, so brush strokes bend around contours | radius 6, tensor radius 2, anisotropy 2 |
| Image ▸ Artistic ▸ Ink Sketch… *(also found as Ink Sketch (XDoG))* | eXtended difference-of-Gaussians with a soft `tanh` threshold; hand-drawn ink / charcoal line art | sigma 1.2, k 1.6, sharpen 18, epsilon 0.5, phi 12 |
| Image ▸ Artistic ▸ Crosshatch Sketch… | Tonal pen-and-ink crosshatching; darkness is built from the density of overlaid hatch sets at engraving angles | spacing 5 px, line width 1.2 px |
| Image ▸ Artistic ▸ Stipple… *(also found as Stipple (Weighted Voronoi))* | Black dots on white "paper", up to some 200,000 of them, close where the photo is dark. Error diffusion places them, and the passes spread them evenly | density 12%, 3 passes, dot size 1 px for each 1000 px of the photo |
| Image ▸ Artistic ▸ CMYK Halftone… | Four process-ink dot screens at the classic offset angles (C 15°, M 75°, Y 0°, K 45°), composited subtractively on white. **A look, not a separation** — the result is RGB and the app has no CMYK output. | cell size 6 px |
| Image ▸ Artistic ▸ Low Poly… | Bowyer–Watson Delaunay triangulation of points that lie close where there is detail and far apart on plain walls, and that follow outlines; each triangle takes the mean color of its middle | cell size 31 on large photos, jitter 50%, 1 edge point, seed 1 |
| Image ▸ Artistic ▸ Cell Mosaic… *(also found as Superpixel Mosaic)* | SLIC superpixels (Achanta et al. 2012) recolored by region average — a stained-glass abstraction | cell size 28 px, compactness 12, 10 passes |
| Image ▸ Artistic ▸ Pixel Sort… | Glitch-art luminance-span sorting; mid-tones melt into streaks while bright/dark structure anchors | horizontal, luma band 60–200, ascending |
| Image ▸ Artistic ▸ Pixel Art… | Box-downscale to a small grid, median-cut adaptive palette, nearest-neighbor upscale | 128-cell long edge, 24 colors |
| Image ▸ Artistic ▸ Reduce Colors… *(also found as Quantize Colors)* | Median-cut adaptive-palette quantization (Heckbert 1982 — the GIF algorithm), full resolution | 16 colors |
| Search Commands: Dither (Floyd–Steinberg) | Error-diffusion dithering (7/3/5/1 ÷16 kernel) onto a median-cut adaptive palette (palette-only; **Filter ▸ Stylize ▸ Dither** is the menu Dither row) | 16 colors |

### Analysis and technical

| Menu item | Algorithm | Default settings |
| --- | --- | --- |
| Image ▸ Canny Edges… *(Pro menu; palette in Essentials)* | Canny (1986): Gaussian smoothing → Sobel → non-maximum suppression → double-threshold hysteresis. White edges on black. | sigma 1.2, high percentile 0.7, low ratio 0.4 |
| Image ▸ Normal Map… *(Pro menu; palette in Essentials)* | Treats luminance as a height field, packs Sobel slopes into a tangent-space normal map for real-time bump/relief lighting | strength 2 |

### Selection- and layer-dependent actions

| Command | What it needs | Algorithm |
| --- | --- | --- |
| Edit ▸ Find Specks… (also in the Healing Brush options) | An unlocked raster layer; a selection limits where it looks | Rings each speck, bit of lint, hair, and short thin scratch on a calm surface. In a scan that is dusty all over it also rings larger dust, and dust on grass or gravel where it plainly stands out. The slider goes from few to many, a click leaves one out, and **Clean** fills the rest with Content-Aware Fill as one undoable step. Pixels outside the rings stay as they are. Areas full of marks, such as print or stitching, are left alone, and so are stars, lamps, and freckles. |
| Edit ▸ Fill… (**Shift+Backspace**) | A layer or its mask; a selection limits it | Fills with the foreground or background color, black, white, 50% gray, a color of your own or what is around the selection, and shows it on the photo first. |
| Edit ▸ Fill & Retouch ▸ Content-Aware Fill | An unlocked raster layer **and** a selection | On an empty layer above the photo it reads the picture below and leaves the photo as it is. Coarse-to-fine PatchMatch (Barnes et al. 2009): structure is found on a small copy, then real full-size pixels are copied and evened out at the edge. It looks at the selection plus a margin of 0.8 × its longest edge, from 64 to 768 px, seed 1. |
| Edit ▸ Smooth Fill | An unlocked raster layer **and** a selection | Harmonic / Laplace fill at full size — the smoothest surface matching the surrounding boundary — with the grain of the photo around it. Best for scratches, wires, and small objects on smooth or gradient backgrounds, where a texture-copy fill would look busy. |
| Edit ▸ Remove Red-eye | An unlocked raster layer **and** a small selection around the eye | Reduces only red-dominant pixels inside the selected source region, weighted by exact selection coverage so feathered edges stay smooth. It commits one undoable `Red-eye removal` command; no detector chooses a face, eye, or region. |
| Image ▸ Repair & Detail ▸ Match Color to Reference… | An unlocked raster layer and a reference photo or open tab | Puts a cut-out, or a photo smaller than the canvas, in the light of the chosen photo: as bright and as warm, with its own color kept. A photo that fills the canvas takes on the colors of the chosen one. The result is an adjustment: change its strength or remove it in **Adjust**. |
| Image ▸ Repair & Detail ▸ Match Color to Layer Below | An unlocked raster layer with a raster sibling below it in the same group | Does the same in one press, with the nearest photo below. If that is a cut-out too, the photo under both counts. Only the visible part of a layer counts. Confirms with `Matched color to <layer name>`. |
| Color panel ▸ **Extract palette from image** | An open document | Median-cut captures up to 8 colors from the flattened composite. Review the selected subset, resulting Saved order and displaced colors, then choose **Add Selected Colors**. Cancel writes nothing. It does not change document pixels. |

`Extract palette from image` is the icon button in the Color panel's saved-color row; its tooltip
reads *Extract image colors to review before adding them to Saved*.

### Working-resolution caps

Five photo actions are expensive per pixel and would otherwise run for minutes on a large layer, so
they run at a bounded working resolution and are resampled back to the layer's exact dimensions.
Below the cap, the result is byte-identical to the unbounded path — small and medium layers are
untouched.

| Action | Working long-edge cap |
| --- | --- |
| Flatten Noise | 1024 px |
| Painterly | 1200 px |
| Surface Blur | 1600 px |
| Cell Mosaic | 2048 px |
| Edge-Preserving Smooth | 2048 px |

Two things follow from this, and both are deliberate:

- **The alpha channel is not eroded.** The runner copies your layer's original alpha back over the
  resampled result byte-exactly, so a soft-edged layer keeps its soft edge.
- **The effect gets coarser on very large layers.** The fixed radii are in *working* pixels, so a
  6 px Kuwahara radius at a 1200 px working edge covers proportionally more of a 6000 px layer than
  6 px would. This is the price of a bounded runtime, not a bug.

Every other photo action runs at full resolution.

**The dialog's 100% view.** A photo fitted to the window is shown smaller, where shrinking has already hidden
fine noise and detail. **Denoise**, **Remove Specks**, **Surface Blur**, **Edge-Preserving Smooth**,
**Flatten Noise**, **Ink Sketch** and **Normal Map** therefore also show a small area at 100%: the
photo's own pixels, filtered exactly as **Apply Filter** writes them. It opens on the most detailed
part. Click or drag on the photo to choose another, or use the arrow keys (hold
`Shift` for bigger steps). **Before** switches both views. **Flatten Noise** cannot show an area that
holds clear pixels. The other photo actions depend on the whole photo, so they have no 100% view.

**Denoise** runs at full resolution too. Fine lightness noise on strong texture, such as leather or
weave, is kept rather than risk the texture. A saved recipe's Denoise step keeps its earlier result,
made on a 1024 px copy. **Even Out Lighting**, **Stipple** and **Low Poly** steps in a recipe, and commands that name
their settings, keep their earlier results too (Retinex, 6,000 dots at most, one grid over the whole photo).

## Choosing between similar-sounding entries

Several names appear in both halves of the catalog. They are different implementations.

| If you want… | Effect node (live, editable) | Photo action (baked, fixed) |
| --- | --- | --- |
| A painterly look | **Filter ▸ Stylize ▸ Oil Paint** — axis-aligned Kuwahara, Radius 1–16 | **Image ▸ Artistic ▸ Painterly…** — oriented elliptical sectors that follow contours |
| Print dots | **Filter ▸ Stylize ▸ Halftone** — single-channel angled dots, dot size and angle | **Image ▸ Artistic ▸ CMYK Halftone…** — four rotated process-ink screens with rosette |
| Dithering | **Filter ▸ Stylize ▸ Dither** — ordered dither into 2–8 levels | **Dither (Floyd–Steinberg)** (Search Commands) — error diffusion onto a 16-color adaptive palette |
| Edge outlines | **Filter ▸ Stylize ▸ Edge Detect** — Sobel-magnitude strength knob | **Image ▸ Canny Edges…** — thinned, connected, hysteresis-linked single-pixel contours |
| Blocky pixels | **Filter ▸ Pixelize** — blocks, keeps the full color range | **Image ▸ Artistic ▸ Pixel Art…** — coarse grid *and* a 24-color palette; **Image ▸ Artistic ▸ Reduce Colors…** — palette only, full resolution |
| Contrast lift | (**Image ▸ Auto Levels** / **Auto Contrast**, which append an editable Levels node) | **Image ▸ Repair & Detail ▸ Equalize** — global CDF remap; **Image ▸ Repair & Detail ▸ Local Contrast…** — per-tile, contrast-limited |
| Noise reduction | **Filter ▸ Blur ▸ Gaussian Blur** / **Box Blur** — smooth everything | **Surface Blur…** (edge-aware, fast), **Edge-Preserving Smooth…** (Perona–Malik), **Denoise…** (patch similarity, best on texture), **Flatten Noise…** (flattens toward cartoon), **Remove Specks…** (impulse noise only) |
| Sharpening | **Unsharp Mask**, **Sharpen**, **High Pass**, **Clarity** (local midtone contrast) | — |

## Looks and one-click corrections

Two adjacent surfaces append ordinary nodes from the 62-operation searchable set:

- The Adjust panel's look presets append configured stacks of editable effect nodes as a single
  undoable command. Hover or keyboard-focus a preset to audition it on the canvas first; `Escape`
  or moving away restores the exact pre-preview appearance. You can also save the active layer's
  portable nodes as a custom look preset, stored locally on this device. 3D LUT nodes are omitted
  because their binary assets are document-owned; a LUT-only stack produces no saved look.
- **Image ▸ Auto Levels / Auto Color / Auto Contrast / Auto White Balance** are histogram-driven
  corrections that append editable Levels or Channel Mixer nodes rather than baking anything.

Because both produce ordinary effect nodes, everything in Part 1 — fading, reordering, solo,
per-node reset — applies to them too.

## Seeing what a filter did

- **Before/After effects.** Press `Y`, use the split-view button in the canvas controls, or choose
  **View ▸ Before and After**. The left side is labeled **Before** and the right
  **After**. Hold `\` for a full-canvas Before peek, or hold `Shift+\` to peek without the
  selected adjustment. This bypasses live effect stacks,
  adjustment layers, and layer styles only — baked photo actions are on *both* sides, because they
  are pixels now.
- **Solo.** Isolates one node on the selected layer, which is the fastest way to answer "which of
  these six nodes is causing that halo?".
- **History thumbnails.** History rows carry composite thumbnails; hovering a row, or focusing it
  from the keyboard, scrubs that past state onto the canvas without committing anything. This is the
  practical way to compare "before dehaze" against "after dehaze" when the action is already baked.
- **View ▸ Inspect Pixel Provenance** walks one pixel through every stage that produced it — the
  source sample, each adjustment node by name (disabled ones are marked), each layer style, the
  layer mask, opacity, and the final blend — with the perceptual difference each stage contributed.
  Use it when a filter's effect is real but not visible where you expected.
- **View ▸ Add Annotation** pins a note to document coordinates. Annotations are never rendered into
  exported pixels, so they are safe to leave on a file while you decide about a treatment.

## Repeating filters across many images

The 25 photo actions are the unit of repeatable image work in this app. Recipes reference them by
id, not by menu label.

`adaptive-equalize`, `anisotropic-smooth`, `canny-edges`, `content-aware-fill`, `crosshatch`,
`dehaze`, `dither`, `denoise`, `equalize`, `extract-palette`, `halftone`, `ink-sketch`, `low-poly`,
`match-color-to-below`, `median-denoise`, `normal-map`, `oil-paint`, `pixel-art`, `pixel-sort`,
`quantize-colors`, `retinex`, `stipple`, `surface-blur`, `superpixel-mosaic`,
`total-variation-denoise`.

- A recipe step has the shape `{ "type": "apply-photo-action", "action": "denoise" }`. An unknown id
  is rejected by validation.
- Two of the five built-in recipes use them: **Product Cleanup White BG** runs `adaptive-equalize`
  then `denoise`, and **Thumbnail Cover System** runs `oil-paint` after its look preset.
- The automation bridge exposes `gimpshop.apply_photo_action` for one-step requests, taking a single
  `action` id.
- The reusable-recipe lane is opened from a saved Library project in the Project Hub through
  **Project options ▸ Apply Recorded Steps…**, which queues a durable local run to **Activity** (and the
  editor's Pro dock has the **Automation** panel for recipe JSON and the Agent Command inbox).
  Choosing Essentials or Pro changes what the editor discloses, not what is possible:
  Essentials reaches the same filter and photo-action commands through menus, shortcuts, and the
  palette.

**Three actions are excluded from provider-planned work.** `content-aware-fill`, `extract-palette`,
and `match-color-to-below` depend on your selection, your workspace swatches, or another layer, so
they cannot be honestly described as a whole-image edit. They are rejected by AI Treatment plan
validation with the message *cannot use `<label>`: it depends on workspace, selection, or another
layer*, and a provider tool call or provider-supplied recipe naming one is refused outright —
*Provider tool calls cannot execute `<action>` without reviewed local spatial authority.*  The remaining 22 are
the provider-safe set. You can still run all 25 yourself from the menus and the Color panel, and all
25 remain valid in a recipe you author locally.

**Ask.** Ask prepares supported drafts for review; it does not expose the former reviewed-run workspace. See [Ask](ask.md) for its current capabilities.

## What can go wrong

These are the app's real messages and what they mean.

**Before the action starts**

- *Select a pixel layer to denoise.* (and the equivalent wording for each action —
  *…to equalize*, *…to dehaze*, *…to blur*, *…to sort*, *…to quantize*, *…to dither*, *…to abstract*,
  *…for low poly*, *…to ink*, *…for Retinex*, *…to smooth*, *…to stipple*, *…to paint*,
  *…to halftone*, *…for edge detection*, *…for the normal map*, *…to sketch*, *…to filter*,
  *…for pixel art*). The selected layer is missing or is not a raster layer. A locked one is named
  instead, with a button that unlocks it.
- *No photo layer below to match color from.* **Match Color to Layer Below** found no photo
  underneath the active layer inside the same group.
- *Already matched to `<layer name>`.* The layer has this adjustment already; a second one would darken it twice.
- *Open an image to extract a palette.* No document is open.
- *Make a selection to use Content-Aware Fill.* / *Make a selection to use Smooth Fill.* The fill
  commands need a selection. (Their no-layer wording is shared: *Select an unlocked pixel layer to
  fill.*)
- *This LUT is empty or larger than 2 MiB. Your photo is unchanged. Choose another LUT.* / *1D LUTs are not supported.* The local picker or
  strict `.cube` parser rejected the chosen file before a node was added. Other malformed directives,
  sample counts, cube sizes, and input domains report their own exact parser error.
- *The document changed during import. The LUT was not added. Choose the file again.* Import finished after
  the selected document, revision, or layer changed, so the parsed asset was not attached.
- *Select an unlocked pixel layer and make a selection around the eye first.* **Remove Red-eye**
  needs both. *Red-eye removal needs a small selection around the eye, on the photo layer itself.* means
  the selection covers none of the layer or over one million of its pixels. *No red-eye pixels were found in the selection.* means no pixel met the local
  red-dominance test, so nothing changed.
- *The selection does not overlap the active layer.* / *No selected pixels on the active layer.*
  The selection is outside the layer's bounds, or every selected pixel is fully transparent.
- *Selection is too small for this fill.* / *This fill needs surrounding pixels to sample from.*
  PatchMatch has no usable source texture around the hole. Enlarge the surrounding known area, or
  use **Smooth Fill** instead.
- *This image has no opaque pixels to sample.* The composite is fully transparent, so there is no
  palette to extract.

**During the action**

- *The photo changed before this edit could start, so it was not applied. Try again.* / *…before this
  edit could finish…* You switched documents, layers, or edited while the operation was queued behind its
  two-frame yield. Nothing was changed. Run it again.
- *This layer could not be read. Your photo is unchanged. Try again.* The GPU readback failed. Nothing
  was changed.

**After the action**

- *This edit could not be applied. Your photo is unchanged. Try again.* The algorithm returned a
  buffer whose size does not match the layer, so it was discarded, or the transaction failed and the
  layer's original pixels were restored byte-exactly before the message appeared.
- *Could not confirm this edit. Check the photo and History before trying again.* The edit could not be proved to have produced exactly one correctly-fenced
  history state.

The transaction behind every photo action is deliberately strict: it snapshots the layer, uploads
the result, **reads it back and compares it to what was expected**, snapshots again, and only then
publishes one history command. If any step fails it rolls back and verifies the rollback. If it
cannot verify the rollback, or if the failure happens after history already took ownership, it
raises a hard integrity error rather than leaving a half-written layer and claiming success. A
photo action never reports success it has not proven.

Two more things worth knowing:

- **Success toasts are specific.** Each action confirms with its own wording — `Dehaze applied`,
  `Denoise applied`, `Lighting evened out`, `Painterly applied`,
  `Local contrast applied`, `Histogram equalization applied`, `Colors reduced`,
  `Content-aware fill applied`, and so on. If you did not see a toast, the action did not run.
- **The spinner is not a stalled tab.** The busy overlay is `aria-live="polite"` and announces the
  running action's name, and its **Cancel** button stops the work rather than waiting for it. The
  reading and writing of the layer's pixels still happen on the main thread, so a very large
  document can produce a brief pause at the start and at the end of the action; the computation in
  between does not block. The five capped actions are bounded on top of that, and the uncapped ones
  are linear in pixel count.

## Boundaries

Stated plainly, so you are not surprised:

- **21 photo actions are parameterized; four are not.** **Content-Aware Fill**, **Match Color to
  Layer Below**, **Extract palette**, and **Equalize** run with fixed settings; Equalize has nothing
  to tune. **Smooth Fill** is a separate Edit-menu command, not one of the 25 photo actions. Once
  applied, a photo action has no settings left to change, so to dial a result back,
  duplicate the layer first and use layer opacity, or use the equivalent effect node where one
  exists. **Match Color to Layer Below** needs neither: it stays in **Adjust** with its own opacity.
- **Parameter ranges are a work budget, not a taste budget.** A parameter that multiplies the
  inner loop can make an action take minutes even though the working-resolution cap bounds the
  *size* of the image. The tab stays usable and Cancel still works — the computation is on a
  background thread — but a filter you have to cancel is not a filter you can use. So the ranges
  are chosen such that the most expensive legal combination stays within roughly twice the
  default's cost. That is why **Denoise** stops at **Search radius** 6, and why **Remove
  Specks** — which has no resolution cap and therefore runs at full size — stops at **Radius** 2. For
  heavier impulse removal, run it twice: two undoable steps rather than one long wait.
- Eleven of the 23 whole-layer photo actions **ignore the active selection**; the twelve listed
  under *What a photo action does* stay inside it, and **Content-Aware Fill** requires one.
  **Smooth Fill** and **Remove Red-eye** are separate selection-bound Edit commands. To confine one
  of the eleven to a region, run it on a duplicate layer and mask that layer.
- An effect node keeps the area that was selected when it was added. Deselecting does not change it.
- **Regional blur used for privacy is cosmetic, not redaction.** The local region treatment lane's
  Regional Blur is explicitly documented as not secure redaction — details may remain recognizable
  or recoverable. Use Opaque Cover for sensitive information.
- There is **no generated-image filter**. Image generation and image-to-image editing are not
  offered in the product UI or the editor. Applying every effect and photo action in this chapter
  runs locally and makes no network request; an explicitly enabled hosted Cloud backup can separately
  carry a saved project's 3D LUT asset as part of its `.gimpshop` snapshot. (The separate AI
  Treatment planning flow can send a
  low-resolution preview you have separately reviewed and consented to; that is a planning surface,
  not a filter.)
- **Automatic repair of arbitrary damaged pixel data** is not a promised capability. Content-Aware
  Fill and Smooth Fill are bounded, region-scoped tools that you point at a selection.
