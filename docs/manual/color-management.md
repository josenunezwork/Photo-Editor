# Color, profiles, and scopes

**Quick start:** inspect the imported document’s color information before correcting it, use the picker and scopes to make measured choices, and verify the exported RGB file in its destination when color matters.

This chapter covers everything to do with picking, storing, measuring, and
labeling color: the Color panel and its picker, foreground/background
swatches, palettes and harmony rows, selecting by color, what the document's
color settings actually are, how embedded ICC profiles are read and where they
travel, and the two measurement surfaces — the Scopes panel and the histogram.

Two boundaries up front, so you do not spend time looking for something that is
not there:

- **Soft proofing is not available.** There is no managed-display mode, no proof
  profile picker, and no simulated output preview. [ADR 0017](../adr/0017-color-managed-output.md)
  records "Managed display / soft-proofing" as future work, explicitly out of
  scope. Nothing in the app performs an ICC transform.
- **The working color space is not configurable.** Every document uses the same
  fixed contract (linear sRGB, 16-bit float, sRGB display). There is no Color
  Settings dialog to change it, and no CMYK or wide-gamut working space.

## Where the color surfaces live

| Surface | Essentials | Pro |
| --- | --- | --- |
| **Color** panel | Focus Dock tab, labeled **Color** | Dock panel titled **Color**, in the upper group with Layers and History |
| Foreground/background swatches | Toolbar | Toolbar |
| **Scopes** panel | Not shown | Dock panel titled **Scopes**, in the **Adjust and tools** group |
| **Histogram** | **Adjust ▸ Histogram**, or **Search Commands** → **Histogram** | Same |
| Color pipeline chip | Not shown | Status bar (wide windows only) |

**The Color panel in Essentials** shows the color field and hue slider, the
foreground/background pair with swap and reset, HEX, and swatches. RGB and HSV
fields, contrast, **Compare Captured Colors…**, saved picks, saved
colors, harmony, tints and shades, and recent colors sit in one **More**
disclosure; this browser remembers whether it is open. Closed, **More** names a
canvas pick and the saved-pick and saved-color counts beside it, and the entry status
line stays outside it. Inside **More**, an empty saved-picks, saved-colors or recent section
is one line. In Pro the panel shows every section as before.

**Scopes is a Pro-only panel.** In Essentials, **Window ▸ Panels ▸ Scopes in Pro**
(registered in Search Commands as **Open Scopes Panel in Pro Workspace**) switches to Pro
and reveals the panel. Nothing about the open document changes.

To open any of them in Pro: its glyph at the foot of the dock (in Essentials:
**Window ▸ Panels ▸ Color** / **Scopes in Pro**), or
**Window ▸ Go to Panel** for the same panels with focus moved into them. From
Search Commands (`Cmd/Ctrl+K`), search `focus color panel` (aliases include
`swatches`, `palette`, `colors`) or `focus scopes panel` (aliases include
`histogram`, `waveform`, `rgb parade`, `vectorscope`).

The Color dock header carries a badge counting the Palette colors — for example
`6 in palette`; with no palette or recent colors it is not drawn, and the tooltip still states
both counts (*6 palette colors and 3 recent colors*). The Channels header names
the channels in play, such as `Red`, while painting is restricted or a channel
is hidden, so a restriction left on shows even with the panel folded.

## Foreground and background colors

The defaults are black (foreground) and white (background).

**Shortcuts**

- `X` — swap foreground and background.
- `D` — restore the default colors.
- `I` — pick up the Color Picker tool.

**Setting a color**

The **FG** and **BG** buttons under the spectrum choose which of the two colors you
are editing. Every other color control in the panel — the spectrum, and the HEX /
RGB / HSV block above the swatches — edits whichever target is active. The heading above the HEX row reads
**Foreground** or **Background** so you always know.

- **Spectrum control.** The upper block is a saturation/value field over the
  current hue; the strip below it is the hue slider. Both take pointer drags and
  the keyboard. In the field, arrow keys move saturation (left/right) and value
  (up/down) in steps of 0.01, `Shift` makes the step 0.1, and `Home` / `End` jump
  saturation to 0 / 1. On the hue slider, arrows step 1°, `Shift` steps 10°, and
  `Home` / `End` jump to 0° / 359°.
- **HEX field.** Takes any CSS color: `#36C`, `#3366CC`, `rgb()`, `hsl()`, `lab()`, `oklch()` or a name
  such as `tomato`. A color outside sRGB is held at its edge. `Enter` applies, `Esc` reverts. A
  bad value turns the field red and shows *"Invalid foreground color. Try #3366CC, rgb(51 102 153) or tomato."*
- **RGB inputs** are 0–255. **HSV inputs** are 0–360 (H), 0–100 (S), 0–100 (V).

**The color picker**

Every color chip in the editor opens the same picker: the toolbar's two swatches, text, shape fill
and stroke, gradient stops, layer styles, effects and dialogs.

- The field sets saturation and brightness, the strip sets hue, and the value can be typed as
  **Hex**, **RGB**, **HSL** or **Lab** (D50, as Photoshop shows it). The Hex field also takes any CSS color.
- The two-part chip shows the color you started with beside the new one. Click the first half to go back.
- Below the value are your **Recent** colors, your saved **Palette** and the colors of the **Brand kits** on
  this device.
- `Enter` applies what you typed; pressed again it closes the picker. Clicking outside also keeps the color.
- `Esc` reverts a value you are typing, or else closes the picker and puts the old color back.
- One visit to the picker is one Undo step. A canceled one is none.

RGB and HSV fields keep the text you are editing. Blank, incomplete and composing input does not
preview a new color. Enter settles a valid value; Escape restores the edit's original color only
while it still owns that preview. A newer color choice is preserved. HSV also remembers your hue
at gray and your saturation at black: from black, H=240, S=100, V=100 builds blue. These hints are
local to the mounted panel and reset when another color source replaces the working color.
Spectrum changes use the same hints; canceling an owned spectrum edit restores its original intent.

**Buttons on the HEX row** (left to right): pipette, paste,
copy HEX, copy CSS token.

- The **pipette** picks a color from the photo, with a magnified view of the pixels under the pointer,
  straight into the active swatch. Where there is no photo to read, it samples any pixel on the screen
  instead, in browsers with the `EyeDropper` API (Chromium today); elsewhere the button is absent
  rather than broken. Dismissing it with `Esc` is not treated as an error.
- **Copy** puts the uppercase HEX on the clipboard. **Copy CSS token** puts a
  single custom property for that swatch. **Paste** takes the same colors as the HEX
  field, or the first color in a longer snippet.

The same actions exist as menu commands (Pro menu; Search Commands in Essentials):
**Edit ▸ Color Palette ▸ Copy Foreground CSS Token**,
**Edit ▸ Color Palette ▸ Copy Background CSS Token**, and
**Edit ▸ Color Palette ▸ Copy Color CSS Tokens** (both at once). Palette searches:
`css color tokens`, `copy foreground css token`.

## The Color Picker tool

Press `I` or choose the pipette in the toolbar. Click the canvas to sample, or
press and drag to watch the color change and release on the one you want.
`Esc` during a drag puts the old color back.

A loupe beside the pointer magnifies the pixels around it. The outlined pixels
are the ones a click averages. The ring shows the color you would pick (top)
over the one it replaces (bottom), with its HEX and RGB below. Over fully
see-through pixels it reads **Transparent** and a click picks nothing. Where an
average covers partly see-through pixels, each counts by its opacity.

**Options bar**

- **Sets** — **Foreground** / **Background**. The tooltip states the rule: click
  updates the chosen swatch and Alt-click updates the other one, with their live
  colors, the source and the sample area.
- **Sample** — **All layers** samples the visible merged composite; **This layer**
  samples only the active raster layer.
- **Area** — `Point` (one pixel), `3×3`, or `5×5` (averaged area).
- A layer-sample warning pill appears when **This layer** cannot be sampled.

Command-palette equivalents exist for every one of those settings, in the
**Tool Options** group: **Color Picker: Sample Foreground**, **Color Picker:
Sample Background**, **Color Picker: Source Merged**, **Color Picker: Source
Layer**, **Color Picker: Point Sample**, **Color Picker: 3×3 Average**, **Color
Picker: 5×5 Average**. Each one also selects the Color Picker tool. Search
`eyedropper`, `picker merged`, `sample background`, `active layer sample`, or
`5x5 average`. These settings are not on
any menu — the options bar and the palette are the only ways to reach them.

**After a sample**, a **Last pick** chip appears in the options bar with the
sampled swatch and target (its tooltip adds the source, sample size, and document
position), plus three actions: copy the HEX, save it to the palette, and send it to the opposite
swatch. The same three are on the **Edit ▸ Color Palette** submenu as
**Copy Last Picked Color**, **Save Last Picked Color**, and
**Send Last Pick to Opposite Swatch**, and in the
palette under `copy sampled hex`, `save picked color`, `send sample to background
swatch`.

In the Pro workspace on a very wide window, the status bar previews the *next*
pick before you have made one — labeled `Pick:`, for example `FG · All layers ·
3×3` — and after a pick switches to `Last pick:` with the sampled value, target,
source, sample size, and coordinates.

**Layer sampling warnings.** With **This layer** selected and no pixel layer
active, the options bar shows **No pixel layer selected** with a **Use All
layers** button that switches the source immediately. A locked layer can be
sampled: a lock stops edits, not reading.

## Saved picks

The Color panel's **Saved picks** section keeps static measurement points (in
Essentials it is inside **More**). The panel states the contract itself:
*"Saved picks stay as picked, even if the image changes."* They are references,
not live samplers. With nothing picked or saved yet, the section
is one line: *"Use the Color Picker on the canvas, then save the pick here."*

- Sample with the Color Picker, then press **Save the last pick** (the pin
  button in the section header) to store it. The **Last pick** card below it
  shows the same details.
- Each stored row shows the swatch, an editable name, the HEX, the document
  coordinates, the source (Merged image, or `Layer: <name>`), the sample size,
  and the image name when it is known. The review dialog also names the target swatch
  and the revision it was captured at.
- **Update from the last pick** (the refresh icon) replaces a saved pick with
  the current last-pick value; it is disabled until you have picked something.
  **Delete saved pick** removes one row; **Clear all saved picks** removes all of
  them behind a confirmation ("Remove all N saved picks? This does not change
  the canvas or current colors.").
- **Copy HEX** copies the captured color from the last pick or a saved pick. **Save to
  Palette…** reviews that exact color before adding it to Saved. These actions do not resample
  the image or change foreground/background colors.
- Up to **24** saved picks are kept, and they persist in this browser's local
  storage.

## Comparing captured colors

**Compare Captured Colors** opens two roles for explicitly chosen Last pick or saved picks.
Each choice copies its color and source context. Later picks, saved-pick edits and document changes
do not change those choices; use the replacement controls to choose again.

The preview and ratio compare the captured opaque HEX colors as text and background. They do
not resample the image or account for transparency. Swap the roles, clear either choice or
copy the comparison. Separate foreground/background actions reuse one color through the ordinary
working-color controls. An unconfirmed action asks you to inspect the current swatch.

The panel loads when opened and may need a connection on cold first use. Clipboard completion
does not reopen it or move focus after dismissal.

## Contrast readout

Below the palettes, the Color panel shows the live
contrast ratio between the current foreground and background.

- The ratio is computed from WCAG relative luminance. Ratings: **AAA** at 7:1 or
  better, **AA** at 4.5:1 or better, otherwise **Low**. Ratios of 10 or more are
  shown as whole numbers, below that to one decimal.
- One button sets a readable foreground; the … menu beside it copies the contrast
  summary (the foreground/background pair, the ratio, and its rating, for handoff
  notes), copies CSS variables plus a sample class for the pair, or reviews both
  colors for the Saved palette. The readable-foreground action picks whichever of `#000000` or
  `#FFFFFF` has the higher ratio against the current background.
- Menu equivalents, all under the **Color Palette** submenu (Pro menu; Search Commands in Essentials):
  **Edit ▸ Color Palette ▸ Copy Contrast Summary**,
  **Edit ▸ Color Palette ▸ Copy Color CSS Tokens**,
  **Edit ▸ Color Palette ▸ Save Contrast Pair**,
  **Edit ▸ Color Palette ▸ Set Readable Foreground**, and
  **Edit ▸ Color Palette ▸ Set Readable Background**. Palette searches: `wcag contrast fix`,
  `copy wcag contrast`, `ratio handoff`, `save wcag pair`, `readable text color`,
  `readable background color`.

This is an accessibility measurement of the two swatches. It says nothing about
the pixels in the document.

## Palettes

The Color panel has five swatch sections. Clicking any swatch applies it to the
current edit target (foreground or background). With text or shapes selected and the foreground as the target, it colors
them too, in one Undo step; you can also drop a swatch on a text or a shape on the photo. The tooltip says which it will do.

**Swatches** — sixteen fixed starter colors. Not editable. When this device has **Brand Kits**, their
colors sit just below.

**Palette** — your persistent palette, capped at **24** colors and stored in this
browser's local storage. The header badge reads `N/24`; when it is full, the
tooltip warns *"Saved palette full. Saving a new color removes the oldest saved
color."* The panel provides **Undo Palette Change** for the most recent palette mutation,
including a full-palette eviction; it restores the exact prior palette for this workspace session.
Header actions:

- **Extract palette from image** — captures up to **eight** representative swatches from the
  current composite and opens a review. All start selected; choose a subset and inspect the exact
  resulting Saved order and displaced colors before **Add Selected Colors**. Cancel writes nothing.
  The capture identifies its source document and revision. Later image edits do not change those
  captured colors. If Saved changes, **Recalculate** admits the new palette while preserving the
  selected subset. Adding makes one palette change with the existing palette Undo. Disabled with
  no document open.
- **Paste HEX/CSS palette from clipboard** — accepts a HEX list or CSS color
  tokens; reviews the first 24 recognized unique colors in their incoming order.
- **Clear**, **Copy** (HEX list), **Copy CSS tokens** (numbered `:root`
  variables in the form `--gimpshop-palette-01`), **Sort by hue** ("by hue, then
  neutrals light to dark"), and **Save active color**.
- The field under the swatches names the saved color in use. The name shows wherever the Palette does.
- Hovering a saved swatch reveals a small ✕ to remove that one color.
- Drag a saved swatch onto another to put it there, or press `Shift` with an arrow key while it has focus.

**Review before adding.** In the Color panel, Paste, Save Contrast Pair, Save Recent Colors,
Harmony, Tints & Shades and captured sample saves open **Review Saved Palette**. The dialog shows
the captured colors, the resulting palette in its final order, and existing colors that Apply will
remove. Incoming colors take priority, duplicates share one slot, and the result remains capped at
24 colors. **Apply Palette** makes one palette change; **Cancel** leaves it as it is.

Paste opens a reading state immediately. Cancel retires that request. If Saved changes while the
clipboard is being read, use **Paste Again**. If Saved changes after colors are ready, the captured
colors remain available: **Recalculate** refreshes the proposed result before Apply. An unconfirmed
outcome asks you to inspect Saved before trying again; it does not automatically retry. **Undo
Palette Change** can restore only the previous palette during this session. These review controls
belong to the Color panel; the menu actions listed below retain their existing direct behavior.

On a touch device the saved palette shows four larger swatches per row instead of
eight, and each one's Remove badge is a full-size target that is always visible
rather than appearing on hover. With a mouse or trackpad the palette is
unchanged.

**Trying a color** — resting on any swatch, with the pointer or the keyboard, shows it on the
foreground or background square and names it ("Navy"); moving away puts the square back. Nothing is
taken, and nothing joins Recent, until you click.

**Harmony** and **Tints & Shades** share one row; the two small buttons in its header switch between
them.

**Harmony** — five swatches derived from the active color by hue rotation:
**Complement** (180°), **Analog -30**, **Analog +30**, **Triad +120**, **Triad
+240**. Saturation and value are preserved. The **+** saves all five to the palette;
the … menu copies them as HEX or as CSS tokens.

**Tints & Shades** — six swatches mixing the active color toward white or
black: **Tint 75**, **Tint 50**, **Tint 25**, **Shade 20**, **Shade 45**, **Shade
70**. Same header actions.

**Recent** — the last **12** colors whose application has settled on either swatch, newest first;
the section header counts how many of the 12 slots are in use. A canceled spectrum
gesture restores its starting color and adds no recent entry.
Recent colors are kept in this browser's local storage, so they are still there next time, and
every color picker in the editor shows and adds to the same list. The **+** saves them all into the palette;
the … menu copies them as HEX or CSS tokens, or clears them.

Menu equivalents live on the **Edit ▸ Color Palette** submenu (Pro menu; Search Commands in Essentials): **Paste Saved
Palette**, **Copy Saved Palette**, **Copy Saved Palette CSS Tokens**, **Sort Saved Palette by Hue**,
**Copy Recent Colors**, **Copy Recent Colors CSS Tokens**, **Save Recent Colors
to Palette**, **Clear Recent Colors**. Palette searches: `paste palette css`,
`saved palette css`, `sort saved hue`, `recent css tokens`.

## Selecting by color: Select ▸ Color Range

**Select ▸ Color Range…** opens a dialog described as *"Selects every pixel
close to the reference color, across all visible layers."* It is global:
matching pixels are selected wherever they are. It stands beside the photo, which stays sharp. Click or drag on
the photo, or in the dialog's preview, to choose the reference color. **Shift**-click adds a color and **Alt/Option**-click
takes one away, for a surface with several shades.

Controls:

- **Reference** — a color input plus its HEX readout.
- **Select by** — **Composite**, **Red**, **Green**, **Blue**, **Alpha**,
  **Hue**, **Saturation**, or **Value**.
- **Combine** — **New**, **Add**, **Subtract**, **Intersect**.
- **Threshold** — 0 to 255, a slider plus a number field.
- **Feather** — 0 to 256 px, a slider plus a number field.
- **Edge** — **Smooth** (antialiased) or **Hard**.

The canvas previews the match live while the dialog is open. **Select Colors** commits
it as one undoable step. The command is disabled with no document open
("Open or create a document first").

## The document's color settings

Every document is created with one fixed contract, and there is no UI to change
it:

| Setting | Value |
| --- | --- |
| Working space | linear sRGB |
| Working precision | 16-bit float |
| Display space | sRGB |
| Import conversion | browser-managed sRGB (embedded profile) or assumed sRGB |
| Rendering intent | relative colorimetric |
| Black point compensation | on |

Compositing and filtering happen in linear-light RGB on RGBA16F textures, with a
linear→sRGB conversion for display. Transparent document pixels are also composited over the
on-document checkerboard in linear light before that final conversion, so semi-transparent edges
keep their intended brightness. When the device's WebGL2 lacks
`EXT_color_buffer_float`, the engine falls back to RGBA8 intermediates.

Rendering intent and black-point compensation are fixed document settings, not editable controls.
The browser performs the import conversion before GIMPshop Web receives the pixels; the app retains
the embedded profile bytes and name as metadata but does not apply a second ICC transform.

**Where you can read this.** The **Pro** status bar shows a color pipeline chip
on wide windows (1280 px and up). Essentials does not show it, and with no
document open the status bar drops to its "No document" form and the chip
disappears entirely:

- `RGB/Linear F16` — the float pipeline is active.
- `RGB/Linear U8` — the 8-bit fallback is active. The tooltip substitutes
  "8-bit GPU fallback" for "16-bit float".
- `RGB/Linear` — render precision not yet determined. The tooltip substitutes
  "render precision initializing" for "16-bit float".

Its tooltip spells out the full summary, in the form
`Linear sRGB · 16-bit float · sRGB IEC61966-2.1` (or `… · <profile name>
embedded`), followed by: *"an embedded document-source profile is
browser-converted to sRGB on import and retained in native project metadata;
placed-layer originals are not retained"*.

Two source-profile names appear when nothing was embedded:

- **sRGB IEC61966-2.1** — the file declared sRGB (for example a PNG `sRGB`
  chunk).
- **Unmanaged RGB (treated as sRGB)** — the file declared nothing.

## Embedded ICC profiles

**What is read on import.** Opening a PNG, JPEG, or WebP inspects the container
for a profile before decoding:

- PNG — the `iCCP` chunk (zlib-compressed), and the `sRGB` chunk as a plain
  declaration.
- JPEG — `APP2` segments marked `ICC_PROFILE`, reassembled in sequence order.
- WebP — the `ICCP` chunk.

Profiles are capped at **16 MiB**. A profile that declares or expands beyond that
is rejected. A malformed profile is not fatal: profile inspection is wrapped so
that "a malformed ancillary profile must not make an otherwise decodable image
impossible to open" — the image opens as unmanaged instead.

When a valid profile is found, the app reads its description, color space
(usually `RGB`), profile connection space, version, byte length, and a short
fingerprint, and shows them as the document's source profile.

**What happens to the pixels.** The conversion is one-way and happens once, at
decode time, in the browser: `createImageBitmap` applies the embedded profile,
and the result is drawn into an explicitly sRGB surface before the WebGL upload.
For a profile other than sRGB, the import notice states it plainly (an sRGB
photo opens without a notice, because nothing visible changed). This includes ordinary
sRGB files: the profile still appears in document color information, without interrupting
you with a conversion notice. For a different embedded profile, the notice reads:

> This photo’s colors (`<profile name>`) were converted to sRGB for editing.

After that point the profile bytes are **provenance about pixels that no longer
live in that space**. They are not used to render, convert, or proof anything.

**Where the profile travels.**

| Path | Behavior |
| --- | --- |
| `.gimpshop` project | Round-trips. The bytes are stored as the archive asset `profiles/source.icc` and the summary lives in the manifest's color settings. |
| PSD export | Omitted, with the warning *"The source ICC profile cannot be written in PSD exports and was omitted."* |
| OpenRaster | No profile handling. |
| Encoded raster exports | The writer uses sRGB for the converted pixels. |
| Project Export Photos | With **Full size (native dimensions)** and **Automatic** background, a structurally plain source PNG can be copied byte for byte. A PNG with profile, text, EXIF, or other ancillary metadata is re-encoded in sRGB without carrying those source fields. |

**What encoded exports carry.** The raster writers use a generated sRGB profile for converted pixels.

- **TIFF** embeds a generated sRGB ICC v2.1 profile as tag 34675. **PDF** embeds
  the same profile as `/ICCBased`. The profile is assembled in code from D50-
  adapted sRGB primaries, the Bradford adaptation matrix, and a 1024-entry curve
  sampled from the exact sRGB transfer function — it is byte-identical on every
  run, with no timestamp or machine identity in it.
- **PNG, JPEG, and WebP** embed an sRGB profile by default. The export settings can omit the profile.

The editor and project batch export resample and blend mattes in linear light. Export reductions
use a bounded Lanczos filter. The batch long-edge setting caps the largest dimension for saved
composites and linked files. **Square…** centers the photo in the chosen square. Both batch
settings keep smaller photos at their original scale.

**16-bit TIFF.** In **File ▸ Export Image…** (Pro, or **More options** in Essentials), choosing TIFF reveals a **Bit depth** control (8-bit default; the choice is dialog-local and resets to 8-bit
each time). 16-bit requires the float compositing pipeline; on an RGBA8 fallback
device the option is disabled with the reason *"This device cannot export at 16-bit color. Choose 8-bit to
export here."* It is TIFF-only,
exports at the native document size (the size queue is locked: *"16-bit TIFF exports one full-size file and keeps your 8-bit sizes for
presets."*),
and no encoded-size estimate is shown because the live preview snapshot is 8-bit.
The honest description of the depth: the pipeline is float16, so a 16-bit
container captures roughly 11–12 effective bits after sRGB encoding — better than
8 bits, not 16 independent bits of scene information.

## The Scopes panel (Pro)

Four instruments computed live from the composite. Pick one with the toggle at
the top of the panel. Under the first three, **Shadows lost** and **Highlights lost** say how much of the photo has gone
pure black or pure white; point at a graph to read the value there.

- **Histogram** — how much of the photo sits at each brightness. The panel opens on it.
- **Waveform** — brightness from left to right across the photo. X is the image column, Y is signal
  level with bright at the top and black at the bottom, like a hardware waveform
  monitor. Graticule lines are drawn at 0 / 25 / 50 / 75 / 100.
- **Parade** — red, green and blue side by side. Three side-by-side waveforms, one per channel;
  a channel sitting consistently higher or lower than its neighbors in a tonal
  band is the cast.
- **Vector** — the vectorscope. Hue is the direction, saturation the distance from the center. The center is neutral; the graticule
  draws saturation rings at 0.5 and 0.75 of the radius, a center cross, and
  target marks for red, magenta, blue, cyan, green, and yellow at their standard
  chroma angles. Plotted points are tinted with their own source color.

The last three accumulate density additively, so overlapping samples build a glow.

**What is sampled.** The composite is read back downscaled to a maximum edge of
**256 px**, then the scope is drawn to fill the panel.
Scopes recompute once per animation frame when the document revision changes, so
a slider drag produces one readback per frame rather than one per value.

With no photo open the panel reads *"Brightness and color graphs of the photo
appear here."*

Scopes always inspect the canonical **After** composite. Turning on the
Before/After effects comparison, a look audition, or an effect solo does not
change what the scopes measure.

The panel starts collapsed in the Pro accordion and reads back from the GPU
only while it is open, so leaving it closed costs nothing per frame. The
Navigator panel follows the same rule.

## The Channels panel (Pro)

The Channels panel, opened from its glyph at the foot of the dock (in Essentials: **Window ▸ Panels ▸ Channels in Pro**) does the two things a retoucher reaches a Channels
panel for: looking at one channel, and painting into one channel.

Click a channel row and the canvas shows that channel as grayscale — the raw
component, so a pure red area reads as white under Red and black under Green.
The same click makes it the **paint target**: Brush, Pencil, Eraser, and fill
strokes then write only that channel and leave the others exactly as they were
(see [Painting](painting.md#painting-into-one-channel)).

The eyeball column is separate from the row selection, exactly as it is in
Photoshop. Turn the RGB row's eye back on and the canvas returns to full color
while your stroke still writes only the channel you selected — which is how you
paint a channel while watching the result.

The **Alpha** row shows the document's composite transparency as grayscale. It
is there to look at: selecting it does not re-aim the brush, because
transparency is edited with the eraser and with masks rather than by painting a
channel.

The selection button on a row makes a selection from that channel: strong where it is light, weak where it is dark. On the RGB
row it goes by brightness, and on **Alpha** it selects what is not see-through.

The restriction reaches six tools — **Brush**, **Pencil**, **Eraser**, **Bucket
Fill**, **Dodge / Burn** and **Sponge** — the ones that write through the paint
coverage pass, which is where the channel write mask lives. Six others do not:
**Gradient**, **Clone**, **Healing Brush**, **Blur / Sharpen**, **Smudge** and
**Liquify** write every color channel whatever is targeted here. While a
restriction is on, a line under the rows says what painting changes and its info
button lists both halves, read from the tool registry rather than from a
list someone has to remember to update.

Two boundaries worth knowing. The channel view is strictly a **view** — exports,
copied pixels, layer thumbnails, the Histogram, Scopes, the Navigator, and
anything a clone or heal stroke samples all keep the real composite, so you can
work in a single channel without any of them lying to you. And a stroke on a
**layer mask** or in **Quick Mask** is never restricted: those already have a
single channel, so there is nothing to restrict.

From the keyboard the five rows are one Tab stop: **↑** and **↓** change channel, **←** goes to the eye, **→**
goes back to the row, and **Home** and **End** go to the first and last channel. **Enter** or **Space** presses
the one in focus.

With no photo open the panel reads *Red, green, blue and transparency appear
here, to view or paint one at a time.* — in place of five controls that cannot
be used, and nothing inside it takes a Tab stop.

Spot channels, channel duplication, and saving a channel as a selection are not
implemented — **Select ▸ Save Selection** already covers stored selections.

## The histogram

Choose **Adjust ▸ Histogram**, or type **Histogram** in **Search Commands** and
press Enter to open and focus the readout. Its summary line shows the
sample count (for example `31,104 samples`) or **Tone readout** when there is
nothing to sample. The same graph is drawn inside the **Levels** and **Curves**
effect widgets, behind the controls.

**What it measures.** The histogram is built from the **active raster layer after
its effect stack**, not from the composite. It is sampled at a maximum edge of
192 px, binned into **256** bins per channel, and **fully transparent pixels are
skipped** — an alpha of 0 contributes nothing. Luminance uses Rec. 709 weights
(0.2126 / 0.7152 / 0.0722).

Because it is layer-scoped and raster-only, selecting a group, adjustment, or
text layer leaves it empty.

**Controls**

- **Histogram channel** — `RGB`, `R`, `G`, `B`. `RGB` overlays all three channel
  areas with the luminance line on top; a single channel is shown solo in its own
  color.
- **Histogram scale** — `Lin` ("Linear scale") or `Log` ("Log scale — reveals
  detail hidden under tall spikes").

**Levels** additionally offers a channel select (Value, Red, Green, Blue, Alpha), a pre-Levels
input histogram with shaded clip bands and draggable black, gamma, and white triangular markers,
Input and Output black/white pairs (0–255), Gamma (0.1–10), and **Clip input** / **Clip
output** checkboxes. **Curves** offers the same five channels (hiding the RGB histogram on Alpha), a draggable
control-point graph (double-click to add a point), a **Reset channel** button,
and a live point count. **White Balance** (formerly Color Temperature) also provides a **Pick neutral point on photo**
white-balance eyedropper. Graph guides, the neutral/value curve, and red, green, and blue channel
marks use theme-aware graph colors, so their meaning remains distinct on both the dark and light
workspace surfaces.

**Histogram-driven corrections** on the Image menu:

- **Auto Levels** — per-channel contrast stretch (red, green, blue independently).
- **Auto Color** — the same stretch plus a per-channel gamma that neutralizes the
  midtone.
- **Auto Contrast** — a stretch of the luminance channel only.
- **Auto White Balance** — finds what is gray in the photo (a wall, a plate, paper) and sets channel gains that turn it
  gray, clamped to 0.4–2.5. Under a strong yellow lamp some of the warmth stays; with no gray to go by, nothing changes.

The first three clip 0.4% of the samples off each end before measuring; Auto
White Balance does not clip at all. All four **append an editable Levels or Channel Mixer node** to the layer's effect stack
rather than baking anything into pixels. You can retune or delete them
afterwards. Palette searches: `auto color`, `auto contrast`, `enhance automatic
correct white balance cast`.

## The pixel provenance inspector

**View ▸ Inspect Pixel Provenance** answers "why is *this* pixel this color?".
Choose it, then click the image; the toast reads *"Click the image to inspect its
pixel provenance."*

The dialog is titled **Pixel provenance**. Each row shows this pixel's color after one step, top to
bottom in the order they apply.

- A summary block names the coordinate, the largest contributor (for example
  *Curves on “Grade” moved this pixel most (ΔE 6.12).*), and the final color.
- One closed section per contributing layer, headed with the layer name and its step count; opened, it shows a `Mask N% · Opacity N% · <blend mode>` line and
  the layer's table. Columns are **Step**, **Change**, and **Result**.
- Steps cover the layer source, each adjustment, layer styles, the mask,
  opacity, and the blend. Each row says *Measured at this pixel* or *Measured at full size*, lists that step's parameters,
  and marks a bypassed node **Off**.
- **Change** is CIE76 ΔE from the previous checkpoint. Runs of consecutive
  stages that all fall below ΔE 1.00 collapse into one row reading
  *"N steps, no visible change (ΔE below 1.00)"*, which expands on click.
- **Result** shows the hex, `RGBA8 (r, g, b, a)`, and — when the deep readback is
  available on this device — `RGBA16 (…)` as well.
- At most **64** stages are evaluated. If the cap is hit, a notice states how
  many of the planned stages were evaluated and that the omitted ones were not
  ranked.

## What can go wrong

**"Brightness and color graphs of the photo appear here."**
The Scopes panel has nothing to sample. Open or create a document.

**The Histogram graph is empty.**
The histogram is built from the active *raster* layer. A group, adjustment, or
text layer produces no sample, and neither does a raster layer with no GPU
texture yet. Select a pixel layer.

**Auto Levels / Auto Color / Auto Contrast / Auto White Balance appear to do
nothing.**
Those commands are enabled for any non-group layer, but they need a histogram
with samples. On a text or adjustment layer, or a fully transparent raster layer,
they return without adding a node and without an error. Select a raster layer
that has pixels.

**"Color Range needs an open document." / "Color Range needs a rendered document
to sample."**
There is no document, or no rendered composite to read. Open a document and let
it render.

**“No pixels match. Raise Threshold or pick another color.”**
Color Range found nothing and left your selection as it was. Raise **Threshold** or pick a reference color closer to what is actually in the
image.

**"No pixel layer selected" on the Color Picker.**
The picker is set to sample **This layer** but the active layer has no pixels of
its own. Press **Use All layers**, or select a pixel layer.

**"Could not pick a screen color."**
The screen eyedropper failed. Dismissing it with `Esc` is *not* reported as an
error — this message means the API call itself failed. The pipette button is
absent entirely in browsers without the `EyeDropper` API.

**"This image has no opaque pixels to sample."**
Extract palette from image found nothing to quantize; the composite is fully
transparent.

**"Open an image to extract a palette."**
No document is open, or the compositor is unavailable.

**Clipboard failures.** Copy and paste actions report a specific cause where they
have one: *"No color found in the clipboard. Copy a HEX or CSS color such as #ff8000 or rgb(255, 128, 0)."*, *"The
palette has no HEX colors. Choose or add a color and try again."*, *"That isn’t a HEX color. Use one like #1a2b3c."*, or
*"This browser cannot write to the clipboard. Try copying in a browser that supports clipboard access."* If the
browser reports the document is not focused, the message adds *"Click inside the
editor and try again."*

**"Invalid foreground color. Try #3366CC, rgb(51 102 153) or tomato."**
The HEX field rejects anything else. `Esc` reverts to the current color.

**The status bar reads `RGB/Linear U8`.**
This device's WebGL2 has no `EXT_color_buffer_float`, so compositing is running
on 8-bit intermediates. Gradients may band, and 16-bit TIFF export is disabled
with a stated reason rather than silently degraded.

**"The photo display is unavailable right now, so this pixel can’t be inspected. Try again in a moment." /
"The renderer has not produced a composite for this document." /
"Choose a pixel inside the document canvas."**
Pixel provenance refusals. The first two mean the WebGL context is gone or has
not drawn yet; the third means you clicked outside the canvas bounds.

**Opening a project fails with "Project declares an embedded source profile but
does not retain its ICC bytes."**
The `.gimpshop` archive is internally inconsistent — the manifest claims an
embedded profile but the `profiles/source.icc` asset is missing (or the reverse).
The project refuses to open rather than silently losing the provenance. A profile
over 16 MiB is rejected the same way.

## Quick reference

| Action | Where |
| --- | --- |
| Swap foreground / background | `X` |
| Restore default colors | `D` |
| Color Picker tool | `I` |
| Sample into the opposite swatch | Alt-click with the Color Picker |
| Open the Color panel | **Color** glyph at the foot of the dock (Essentials: the **Color** tab); palette `focus color panel` |
| Open Scopes (Pro) | **Scopes** glyph at the foot of the dock (Essentials: **Window ▸ Panels ▸ Scopes in Pro**); palette `focus scopes panel` |
| Read the color pipeline | Pro status bar chip (`RGB/Linear F16` / `U8`) |
| Select every matching pixel | **Select ▸ Color Range…** |
| Histogram corrections | **Image ▸ Auto Levels**, **Auto Color**, **Auto Contrast**, **Auto White Balance** |
| Build a palette from the image | Color panel ▸ Saved ▸ **Extract palette from image** |
| Contrast handoff | **Edit ▸ Color Palette ▸ Copy Contrast Summary**, **Edit ▸ Color Palette ▸ Copy Color CSS Tokens** |
| Explain one pixel | **View ▸ Inspect Pixel Provenance** |
| Deep-color output | **File ▸ Export Image…** ▸ TIFF ▸ **Bit depth** ▸ 16-bit |
