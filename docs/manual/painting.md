# Painting, filling, and retouching

**Quick start:** select an unlocked pixel layer or mask, choose the tool, check Tool Options, and make a short test stroke before working across the image.

This chapter covers every tool that writes pixels with a pointer gesture: Brush, Pencil, Eraser,
Bucket Fill, Gradient, Clone, Healing Brush, Dodge / Burn, Sponge, Blur / Sharpen, Smudge, and
Liquify. It also covers the Tool Options bar those tools share, the brush-tip library, symmetry
painting, and the two selection-scoped repair commands (Content-Aware Fill and Smooth Fill).

Everything described here runs in the browser on your own machine. No paint tool uploads anything,
no paint tool is behind a hosted build, a sign-in, or a Pro-only gate, and no paint tool is available
to automation — the agent capability boundary explicitly excludes brushes and other arbitrary
destructive actions. The only workspace difference is where the tool buttons live in the toolbar
(see *Finding the tools*).

---

## What a paint tool needs before it will do anything

Every paint gesture writes to exactly one **drawable**: either the active raster layer's pixels, or
that layer's mask when a mask edit target is active. The rules are:

- The active layer must be a **raster** layer and it must be **unlocked**. A group layer, an
  adjustment layer, or no layer at all means nothing happens on pointer-down. A locked layer is named,
  with a button that unlocks it.
- If the active layer has a mask and you have selected the mask as the edit target, Brush, Pencil,
  Eraser, Bucket Fill, and Gradient write into the **mask** instead of the pixels.
- **Clone, Healing Brush, Dodge / Burn, Sponge, Blur / Sharpen, Smudge, and Liquify only write layer
  pixels.** They refuse while a mask edit target is active.
- If a selection is active, brush coverage, bucket coverage, and gradient alpha are all multiplied by
  the selection value, so feathered selection edges produce feathered paint edges.
- A stroke or fill that falls wholly outside the selection changes nothing. The app says that the
  selection limits painting and offers **Deselect**. It says so once, then again only after some paint has
  landed or the selection has changed. **Mask from Selection** leaves the selection active, so painting
  the rest of the new mask needs **Deselect** first.
- Brush, Pencil, Eraser, Dodge / Burn, Sponge, Blur / Sharpen, Smudge and Gradient drags may start beside
  the photo or beside a smaller layer: they work from where they enter it. A stroke that never reaches the
  layer changes nothing and adds no Undo step. A layer with a perspective shape must be pressed on directly.
  Bucket Fill, Clone, Healing Brush and Liquify ignore a press beside the photo.
- A layer converted with **Layer ▸ Specialist Tools ▸ Smart Object ▸ Convert to Smart Object** (Pro menu; Search Commands in Essentials) refuses every one of
  these tools — Brush, Pencil, Eraser, Bucket Fill, Gradient, Clone, Healing Brush, Dodge / Burn,
  Sponge, Blur / Sharpen, Smudge, and Liquify — and the hint says why. Its **mask** stays paintable;
  **Rasterize Smart Object** lifts the protection (see [Layers](layers.md#smart-objects)).

### Connecting straight strokes

With Brush, Pencil, Eraser, Clone, Healing Brush, Dodge / Burn, Sponge, Blur / Sharpen or Smudge, finish a normal mouse or pen stroke to establish an endpoint.
Hold **Shift** and point to preview a connection, then **Shift-click** to paint
the segment. Each confirmed segment supplies the next endpoint and uses the current brush tip,
spacing, pressure, symmetry, selection, channel and mask settings through the normal paint path.
Lines in the same see-through paint join like one stroke, with no darker spot where they meet.
The line preview is only a guide; the native stroke produces the pixels and its Undo step.

Panning and zooming preserve an eligible endpoint. Space-pan hides the guide. Changing the editing
context, showing a comparison, leaving the document or switching away from the browser retires the
connection; make a fresh normal stroke before connecting again. A refused or known unchanged stroke
does not advance the endpoint. Either end may fall beside the photo; on a layer with a perspective
shape both must fall on the layer.

This gesture uses a mouse or pen. Touch and Quick Mask keep their existing painting behavior.
Arbitrary segment placement has no keyboard-only equivalent. The local implementation has been
source-reviewed; runtime, pressure, native Undo and assistive-technology acceptance remain pending
for the current improvement round.

### Keeping a stroke level or upright

Hold **Shift** while dragging with Brush, Pencil, Eraser, Clone, Healing Brush, Dodge / Burn, Sponge,
Blur / Sharpen or Smudge, or while painting in Quick Mask, to keep the stroke
horizontal or vertical, whichever way it first travels. Let go of Shift to paint freely again. If the last
stroke left an endpoint, pressing with Shift already held draws a connecting line instead, so press first
and then hold Shift.

### Painting into one channel

In the Pro workspace, selecting a channel row in the **Channels** panel makes that channel
the paint target: Brush, Pencil, Eraser, Bucket Fill, Dodge / Burn and Sponge then write only that
channel and leave the others exactly as they were, whether or not the canvas is showing the
single-channel grayscale view. Gradient, Clone, Healing Brush, Blur / Sharpen, Smudge and Liquify are
not restricted by the paint target and write every color channel.
Strokes on a layer mask or in Quick Mask are never restricted, because those already have a single
channel. See [The Channels panel](color-management.md#the-channels-panel-pro).

A refused paint gesture is silent — there is no error toast. The reason is always visible in two
places instead: the tool button's tooltip and the Status Bar hint. For Brush, Pencil, and Eraser the
wording is **"Select an unlocked pixel layer to paint."**; for Dodge / Burn, Sponge, Blur / Sharpen,
and Smudge it is **"Select an unlocked pixel layer to use this brush."**; Clone says **"Select an
unlocked pixel layer to clone."**, Healing Brush **"Select an unlocked pixel layer to heal."**, and
Liquify **"Select an unlocked pixel layer to liquify."** When the tool *is* usable, the same hint
tells you the gesture (the hint says Option instead of Alt on a Mac), for example **"Alt-click or Set source first, then drag to
paint pixels."**

### While Quick Mask is on

**Select ▸ Quick Mask** (**Shift+Q**) reroutes painting. Brush, Pencil, and Eraser paint the
selection mask itself, and every other raster-writing tool — Bucket Fill, Gradient, Clone, Healing
Brush, Dodge / Burn, Sponge, Blur / Sharpen, Smudge, and Liquify — refuses before touching anything.
The first time you try one, you get a single toast per Quick Mask session:

> Quick mask is on: brush, pencil, and eraser paint the selection mask. Leave quick mask (Shift+Q) to
> use this tool.

Quick Mask painting bypasses the layer entirely: it needs no unlocked raster layer, does not clip
itself against the current selection, and commits one undoable **Quick mask paint** step per stroke.
Symmetry painting is not applied to Quick Mask strokes.

---

## Finding the tools

| Tool | Shortcut | Toolbar name |
| --- | --- | --- |
| Brush | `B` | Brush |
| Pencil | `N` | Pencil |
| Eraser | `E` | Eraser |
| Bucket Fill | `Shift+G` | Bucket Fill |
| Gradient | `G` | Gradient |
| Clone | `S` | Clone |
| Healing Brush | `J` | Healing Brush |
| Dodge / Burn | `O` | Dodge / Burn |
| Sponge | `Shift+O` | Sponge |
| Blur / Sharpen | `Shift+U` | Blur / Sharpen |
| Smudge | `U` | Smudge |
| Liquify | `Shift+L` | Liquify |
| Color Picker | `I` | Color Picker |

These single-key shortcuts are ignored while the focus is in a text field, so typing a layer name or
a brush-tip name never switches tools.

**Workspace placement.** In the **Pro** workspace the toolbar holds all 27 tools in one column, and
related tools share a button: Move with Free Transform, Lasso with Magnetic Lasso, Magic Wand with Quick
Selection, Brush with Pencil, Bucket Fill with Gradient, Clone with Healing Brush, Dodge / Burn with
Sponge, Blur / Sharpen with Smudge, and Pen with Direct Selection. Hold such a button for a moment, or
press the **Right arrow** key on it, to choose the other tool; the button then shows the one you used
last. Each tool keeps its own shortcut. Hairlines part the families. When the window is too short for
the column, a chevron appears above and below the tool list, each disabled once you reach
that end, with the cut edge faded; the rail can also be scrolled directly. In
**Essentials** the toolbar shows a shorter set — Move, Free Transform, Marquee, Crop, Brush, Eraser,
Bucket Fill, Gradient, Text, Color Picker, Zoom, Hand — and the rest live behind the **More tools**
(`…`) button at the bottom of the palette, each with its icon and key under Select, Paint, Retouch and Draw: Lasso, Magnetic Lasso, Magic Wand, Quick Selection, Pencil, Clone, Healing
Brush, Dodge / Burn, Sponge, Blur / Sharpen, Smudge, Liquify, Pen, Direct Selection, Shape. Every
Essentials tool (including Zoom, Hand, and **More tools**) fits without rail scrolling at
1280 × 720, with the same 36 px mouse targets. Nothing
is removed in Essentials, and every keyboard shortcut above still works there. When one of those
tools is active in Essentials, the `…` button reads **"More tools, <tool name> selected"**; with no
specialist tool selected its tooltip counts what is behind it — **"15 more tools, including Lasso,
Quick Selection, Pencil, Clone, and Liquify."**

**Search Commands.** `Cmd+K` (`Ctrl+K` on Windows/Linux) lists every tool under the **Tools** group
with its shortcut. Search by name (`brush`, `smudge`, `liquify`) or by a synonym: `paint draw stroke`
finds Brush, `flood paint fill bucket` finds Bucket Fill, `blend ramp fade` finds Gradient,
`stamp heal retouch duplicate` finds Clone, and `spot repair blemish fix seamless` finds the Healing
Brush. `remove selected object`, `inpaint`, and `cleanup unwanted content` all find **Content-Aware
Fill**.

---

## The Tool Options bar

The Tool Options bar sits directly under the menu bar and rebuilds itself for the active tool. Its
left end always shows the tool's name; the shortcut is in the tool button's tooltip. After it come the
values that matter most, then the mode, then the rest. With no document open the whole bar is disabled and shows only the dimmed tool name; the
status bar says how to open, paste or create a document.

Two control shapes recur, with whole-word labels (options you
rarely change wait in **More** and join the bar once changed; when space is tight more of them move
there, and a dot on **More** says a changed one is inside):

- **Sliders** (labeled `Size`, `Hardness`, `Opacity`, `Flow`, `Smoothing`, `Exposure`, `Rate`, `Strength`,
  `Angle`, `Width`, `Sides`) have a drag track plus a numeric readout on the right. The readout is
  also a scrub handle.
- **Compact numbers** (labeled `Threshold`, `Spacing`, `Feather`, `Segments`, `W`, `H`, `Size`, `Line`, `Track`) pair a
  scrub grip with a click-to-type field. A field also takes a sum, such as `20+5`. Typed values are clamped to the control's range.

Every scrub handle behaves the same way: drag horizontally to change the value, hold **Shift** while
dragging for coarse steps (×10) or **Alt** for fine steps (×0.1), **double-click** to reset to that
control's default, and use the arrow keys when it has keyboard focus.

Tool options are **not** undo-tracked, so changing a slider never appears in History.

In **Pro**, the color-depth button in the status bar opens **About this photo**, which shows the current
recipe, for example:

```
Size 48 px · Hardness 80% · Opacity 100% · Flow 100% · Spacing 10%
```

It is prefixed with the tool's status label
(`Brush`, `Pencil`, `Eraser`, `Clone`, `Heal`, `Dodge / Burn`, `Sponge`, `Blur / Sharpen`, `Smudge`).

### Where a control is replaced by a fixed-behavior pill

Some tools do not honor a control, and rather than show a dead slider the bar shows a small pill
naming the fixed behavior:

| Pill | Shown for | Tooltip |
| --- | --- | --- |
| **Hard edge** | Pencil (replaces Hardness) | Pencil always paints with a hard edge; hardness is locked at 100%. |
| **Hardness: From the tip** | Brush or Eraser with an image tip selected (replaces Hardness) | Image tips have their own edge; Hardness applies to the round tip only. |
| **Set source** | Clone Stamp or Healing Brush | Arms the next canvas press to set the source point; releases itself once that press lands. |

### Defaults

Tool options start from these values in every new session. **They are not persisted** — reloading the
page returns every control below to its default. (Custom brush *tips* are the exception; see
*Brush tips*.)

| Control | Default | Range |
| --- | --- | --- |
| Size (`brush-size`) | 48 px | 1–1000, on the slider and on `[` / `]` alike |
| Hardness | 80% | 0–100 |
| Opacity (brush) | 100% | 0–100 |
| Flow | 100% | 0–100 |
| Spacing | 10% | 1–200 |
| Smoothing | 0 | 0–100 |
| Brush tip / Eraser tip | Round | — |
| Tip angle | 0° | 0–360 |
| Tip rotation | Fixed angle | Fixed angle / Follows stroke |
| Symmetry | Off | Off / Vertical / Horizontal / Both Axes / Radial |
| Radial segments (**Segments**) | 6 | 2–16 |
| Radial style | Rotations | Rotations / Mirrored |
| Mode (paint blend mode) | Normal | Normal / Multiply / Screen / Overlay / Soft Light / Color / Luminosity |
| Clone source alignment | Same spot | Same spot / Aligned |
| Clone sample | This layer | This layer / All layers |
| Dodge / Burn mode, range, exposure | Dodge, Midtones, 50 | — / — / 0–100 |
| Sponge mode, rate | Saturate, 50 | — / 0–100 |
| Blur / Sharpen mode, rate | Blur, 50 | — / 0–100 |
| Smudge rate | 50 | 0–100 |
| Liquify mode, size, strength | Push, 120 px, 50 | — / 10–512 / 1–100 |
| Bucket **Threshold** | 15 | 0–255 |
| Bucket Fill by | Composite | Composite, Red, Green, Blue, Transparency, Hue, Saturation, Brightness |
| Bucket scope / connectivity | Touching, Edges | — |
| Bucket sample source | This layer | This layer / All layers |
| Bucket edge | Smooth (antialiased) | Smooth edge, pressed or not |
| Opacity (fill, Bucket and Gradient) | 100% | 0–100 |
| Gradient shape | Linear | Linear / Radial / Conical / Reflected |
| Gradient color | Foreground to background | Foreground to background / Foreground to transparent / Custom colors |
| Gradient blend space | sRGB | sRGB / Linear light |
| Gradient **Reverse** / **Dither** | Off / On | — |

---

## Brush and Pencil

Select the Brush (`B`) or Pencil (`N`), pick a foreground color, and drag on the canvas. Each drag is
one History step — **Brush stroke** or **Pencil stroke**. Paint, a bucket fill or a gradient that went to a
layer mask is named for it: **Brush stroke on mask**.

**The controls, and what each one actually does:**

- **Size** — dab diameter in pixels. Tooltip: *Brush width in pixels ([ and ], or Ctrl+Alt-drag on the photo).*
- **Hardness** — edge falloff for the procedural round tip. Tooltip: *How crisp the edge is (Shift+[ and
  Shift+]).* At 100% the dab is a near-step edge; lower values widen the
  falloff bell. Pencil ignores this entirely and binarizes its dab mask, which is why the Pencil shows
  the **Hard edge** pill instead of the slider. An image brush tip also replaces this slider, with the
  **From the tip** in its place.
- **Opacity** — the ceiling applied once to the whole finished stroke. Tooltip: *Caps how opaque each stroke can get.*
- **Flow** — how quickly coverage builds while you drag. Tooltip: *How quickly the stroke builds up as you
  drag.* One dab lays down the Flow value, a single pass a little more, and going back and forth
  over the same spot without lifting keeps building toward Opacity, never past it. At 35%,
  one pass reaches about 41%, three about 56% and ten about 84%. At the default 100% the first pass is
  already full.
- **Spacing** — distance between dabs, as a percentage of brush size. Tooltip: *Gap between dabs, as a
  share of brush size; higher leaves a dotted line.* Low values give a continuous
  line; high values give a dotted trail.
- **Smoothing** — a stabilizer. Tooltip: *Steadies a shaky hand; higher values
  trail further behind the pointer.* At 0 the stroke follows your raw pointer path exactly. Above 0
  a smoothed cursor trails behind the pointer and the dabs follow the smoothed path, which curves between
  the pointer's reports so a quick circle stays round; at pointer-up the
  smoothed cursor is snapped to the true release point so the stroke always reaches where you let go.
  Hold the pointer still and the paint catches up with it; a thin line shows how far behind it is.
- **Mode** — paint blend mode, offered for Brush and Pencil only. The choices are **Normal**,
  **Multiply**, **Screen**, **Overlay**, **Soft Light**, **Color** (gives the paint's hue and
  saturation and keeps the photo's light and shade) and **Luminosity** (the other way around). The last four
  compute as the layer blend modes of the same name do. (This is a *tool* blend mode; the far larger set of layer blend modes
  lives in the Layers panel and is a separate feature.)

**Pressure.** For Brush, Pencil and Eraser, **Pen pressure** in the options bar chooses what a pen's pressure
changes: **Size & flow** (the default), **Size only**, **Flow only** or **Off**. The affected values are
multiplied by the reported pressure, clamped to the 0.05–1 range. A mouse paints at full pressure; a pen that
reports zero makes the faintest mark. The
on-canvas brush ring draws the displayed **Size** value, so a pressure-sensitive stylus paints
inside the ring. Healing uses a fixed footprint without pressure scaling.

**The brush ring.** Every tool that lays down a dab — Brush, Pencil, Eraser, Clone, Healing Brush,
Dodge / Burn, Sponge, Blur / Sharpen and Smudge — plus Liquify, which has its own size, draws a ring
at the pointer showing the brush footprint at the current zoom. The ring is red for the Eraser, blue
for Clone and the Healing Brush, and near-white for every other tool that draws it. When you change
the size or hardness it fills for a moment with the brush's softness and shows the new value. A `+` or
`−` beside it says which way Dodge / Burn, Sponge, Blur / Sharpen and Quick Selection will work.
**Caps Lock** swaps the ring for a fine crosshair. When hardness is
between 1 and 99 a second dashed inner ring shows where the falloff begins; at 0 or 100, and for the
Pencil and Liquify, only the outer ring is drawn. Healing Brush caps its Size control and ring
at the same 192 px diameter.

---

## Brush tips

Brush and Eraser can stamp an **image tip** instead of the procedural round dab. Open the picker from
the Tool Options bar: its button is a stroke of the tip in hand in the present color, and its accessible name
says which tip that is, **Brush tip: Rough Round**. It opens on the tip in use, which carries a tick; the arrow keys
move through the list and Enter picks. A pick closes the list, so the next press on the photo paints. Each row shows one
dab at the size it lands on the photo at the present zoom, the name, and a stroke in the present color at the current
Hardness and Spacing; a very dark color is shown on a light ground. The heading gives the brush size, and once you
import a tip a line below the list shows how many slots are used, for example `3 of 24 imported`.

The four tips you picked last stand first. The rest of the list is:

1. **Round** — the procedural tip. This is the only tip that honors the **Hardness** slider.
2. Four built-in starter tips, generated deterministically: **Rough Round**, **Chalk**,
   **Soft Splatter**, and **Bristle Fan**.
3. Your imported tips, each with a delete button.

### Importing a tip

Choose **Import Tip…** and pick a **PNG**. Non-PNG files are rejected with *"Choose a PNG image for
the brush tip."*

How the image becomes coverage: the tip is read as a GIMP-style grayscale mask, so **black is full
coverage and white is empty**, and the PNG's own alpha channel further limits coverage. Anything
larger than **512 px** on its long edge is downscaled to fit; anything larger than **4096 px** on
either edge is rejected with *"Brush tip images must be 4096 × 4096 pixels or smaller."* The library
holds at most **24** custom tips, and the imported name is taken from the filename (without `.png`),
trimmed to 80 characters. The new tip joins the list and becomes active.

### Angle and rotation

When any tip other than Round is selected, two extra controls appear:

- **Angle** (0–360) — *Turn the tip.*
- **Fixed angle / Follows stroke** — *Keep the tip at the angle you set* or *Turn the tip to follow the
  stroke.*

Brush and Eraser remember **separate** tip, angle, and rotation choices, so you can paint with a
chalk tip and erase with a splatter tip without re-picking.

### Where custom tips live

Custom tips are stored in this browser's local storage under `gimpshop.brushTips.v1`, as PNG data
URLs. They are **not** written into `.gimpshop` project files, **not** included in exports, **not**
uploaded anywhere, and **not** shared between browsers or devices. Deleting a tip removes its stored
image: the picker's trash button opens a **Delete Custom Brush Tip** dialog whose body reads *"Delete
the custom brush tip “<name>”? This removes its locally stored image."*, confirmed with **Delete Tip**.
If the deleted tip was the active Brush or Eraser tip, that tool falls back to Round.

Image tips apply to the **Brush and Eraser only**. Clone, Healing Brush, Dodge / Burn, Sponge,
Blur / Sharpen, and Smudge always use the procedural round dab.

---

## Symmetry painting

The **Symmetry** control appears for Brush, Pencil, and Eraser. Its modes are **Off**, **Vertical**,
**Horizontal**, **Both Axes**, and **Radial**. Mirror lines pass through the **document center**, not
the layer center, so a layer that has been moved or rotated still mirrors about the canvas.

- **Vertical** mirrors left ↔ right; **Horizontal** mirrors top ↔ bottom; **Both Axes** gives a
  four-way kaleidoscope.
- **Radial** adds a **Segments** field (2–16 rotational copies, default 6) and a **Rotations / Mirrored**
  toggle. *Rotations* paints one copy per segment; *Mirrored* reflects each segment as well, which is
  the classic mandala arrangement.

While one of these tools is active the canvas draws dashed blue guides for the current mode — one line
for Vertical or Horizontal, a cross for Both Axes, and a fan of spokes for Radial (twice as many
spokes when Mirrored is on, with the reflected spokes drawn fainter and with a tighter dash).

A fainter brush ring shows where each copy will paint. An image tip is reflected or turned with its
copy, so a slanted or lopsided tip mirrors too.

Every mirrored copy shares the primary stroke's coverage buffer, so a symmetric drag is still **one**
History step and the mirrors keep the primary stroke's dab spacing exactly. Symmetry is not applied by
Dodge / Burn or Sponge even though they share the brush machinery, and it is not applied to Quick Mask
strokes.

---

## Eraser

The Eraser (`E`) uses the same Size, Hardness, Opacity, Flow, Spacing, Smoothing, tip, and symmetry
machinery as the Brush, with two differences:

- It **subtracts alpha** from the drawable instead of applying a paint blend mode, so the
  **Mode** selector does not appear. The foreground color is irrelevant.
- It has its own tip slot (`eraserTipId`), angle, and rotation setting, independent of the Brush.

A stroke commits as **Erase stroke**. If a stroke turns out to have changed nothing — for example
erasing already-transparent pixels — nothing is added to History at all.

Erasing into a **mask** works too, when a mask edit target is active.

---

## Bucket Fill

Bucket Fill (`Shift+G`) is a click, not a drag. It fills with the **foreground color** at the current **Opacity**. When the target is a mask, the fill value is the foreground color's
luminance, so a white foreground reveals and a black foreground hides.

Tool hint: *"Click to fill similar pixels with the foreground color."*

Before you click, an outline under the pointer shows the area a click would fill, already cut to the
selection. Drag the threshold to see that area grow or shrink. On large photos the outline is a close
estimate; the fill itself is exact. There is no outline while painting a mask.

**Options:**

- **Threshold** (0–255) — *How far a color may differ from the one you click; higher fills
  more.*
- **Fill by** — the comparison criterion: **Composite**, **Red**, **Green**, **Blue**, **Transparency**,
  **Hue**, **Saturation**, or **Brightness**. Composite compares the largest per-channel difference.
- **Touching / Everywhere** — *Only matching pixels connected to where you click*, or *Every
  matching pixel, connected or not*.
- **Edges / Edges and corners** (shown only when Touching is on) — *Fill only pixels connected horizontally or vertically*, or *Also fill diagonally touching matching pixels*.
- **All layers / This layer** — *Match against everything you see*, or
  *Match against the active layer only*.
- **Smooth edge** — a pressed button: *Smooth the jagged steps along the fill edge*; release it to keep
  the fill edge hard. Antialiasing produces partial coverage in a narrow band immediately
  past the threshold; it has no effect when the threshold is 0.
- **Opacity** — *How opaque the fill is.*

**The outline under the pointer.** As the pointer moves over the photo, an outline shows the area a click
would fill with the current options. There is none while painting a mask from its own pixels, or at 0% opacity.
Clicking a spot the layer does not reach says so instead of doing nothing.

**Interaction with selections.** The matched region is multiplied by the current selection, so a
bucket click can never paint outside the selection.

**Filling a whole selection.** There is no Edit ▸ Fill menu item, though keyboard shortcuts fill
directly: **Alt+Backspace** fills the selection (or active raster layer) with the foreground color
and **Cmd/Ctrl+Backspace** fills with the background color. With Bucket Fill, you can also set
**Fill by** to `Composite`, switch the scope to **Everywhere**, and raise **Threshold** to `255` — every
pixel then matches, and the selection provides the boundary.

A fill commits as **Bucket fill**. If the click matches nothing, or fill opacity is 0, nothing is
written and nothing enters History.

---

## Gradient

Gradient (`G`) is a drag: press where the ramp should start, release where it should end. Tool hint:
*"Drag from where it should start to where it should end, then adjust its handles; Shift
snaps to 45°."* The gradient paints as you drag, and a small readout shows the line's length and angle.
Holding **Shift** turns the line to the nearest 45° step at the same length. Escape during the drag puts
the pixels back and leaves History as it was.

**Editing it on the canvas.** After the drag the line stays on the canvas. Drag either end to move the
gradient, or click an end to change its color. With **Custom colors** the stops sit beside the line: drag one
to slide it, pull it well away from the line to remove it, click it to change its color, or click the line to add
one. The arrow keys move a focused handle (hold Shift for ten times the step), and Delete removes a focused
stop. Changing the shape, colors, opacity or any other option redraws the same gradient. All of this stays
**one** History step, named for its shape (**Linear gradient**, **Radial gradient**, **Conical gradient** or
**Reflected gradient**), so one Undo removes it. Enter, Escape, a plain click, another edit or another tool
puts the handles away and keeps the gradient.

- **Gradient shape** — **Linear**, **Radial**, **Conical**, or **Reflected**. Linear projects onto the
  drag axis; Radial uses distance from the start point; Conical sweeps the angle around the start
  point; Reflected mirrors the linear ramp about the start point.
- **Gradient color** — **Foreground to background**, **Foreground to transparent**, or
  **Custom colors**.
- **Gradient blend space** — **sRGB** (*Blend evenly to the eye*) or
  **Linear light** (*Blend the way light mixes, with brighter middles*). The default
  is sRGB.
- **Reverse** — *Swap the start and end colors.*
- **Dither** — *Add subtle noise to reduce visible banding in smooth gradients.* It is on by default.
- **Opacity** — the same fill-opacity slider the Bucket uses.

### The custom ramp editor

Choose **Custom colors** and a swatch button appears showing the ramp and its stop count (`3 stops`).
Clicking it opens the **Custom gradient** editor:

- Four presets — **Sunset**, **Ocean**, **Spectrum**, **Soft fade** — replace the whole ramp.
- Drag a handle under the ramp to move its stop. With a handle focused, the arrow keys step 1%, `Shift`
  makes that 10%, and `Delete` removes the stop.
- Each stop row has a color well, a position (0–100%), an opacity (0–100%), and a delete button. **A gradient needs at least 2 stops**, so the delete buttons disable at two.
- **Add stop** puts a stop in the middle of the widest gap, in the color the ramp already
  shows there, so nothing changes until you edit it. Clicking the ramp adds one right there.
- The circular-arrow button at the top right (**Reset custom gradient**) restores the default
  three-stop ramp.

Stops are sorted by position automatically, and positions and opacities are clamped to 0–1.

Gradient alpha is multiplied by the selection, so a gradient inside a feathered selection fades at the
selection edge. If the resulting pixels are entirely transparent — or fill opacity is 0 — nothing is
committed.

---

## Clone

Clone (`S`) copies pixels from one place to another.

1. Set the source point, by **Alt-click** (**Option-click** on a Mac) on the canvas or by pressing **Set source** in Tool
   Options and then pressing the canvas once. A cross marks that point and Tool Options reads
   **Source set**.
2. Drag anywhere to paint the sampled pixels in.

**Set source** is the route for a device with no Alt key. It is a toggle: pressing it arms the next
canvas press to set the source instead of painting, and it disarms itself once that press lands, so
the following drag paints as usual. Both routes set the same point and reset the aligned offset the
same way.

If you drag before setting a source, the tool refuses with **"Set the clone source first — Alt-click
the canvas or press “Set source” in Tool Options."**

**Options:**

- **Set source** — *The next canvas press sets the source*. The pointer route to step 1.

- **Same spot / Aligned** — *Every stroke copies from the source you set*, or *The source follows the
  brush from one stroke to the next*. Changing the source point with
  Alt-click always resets the aligned offset.
- **This layer / All layers** — *Sample the active layer only*, or *Sample
  everything you see*.
- **New layer** — adds an empty **Retouch** layer and switches to **All layers**, so the photo below
  stays untouched. Undo removes the layer. The Healing Brush has the same button.
- Size, Hardness, Opacity, Flow, Spacing, and Smoothing behave as they do for the Brush. Opacity is
  applied to the clone result. Image brush tips and symmetry are not available.

**The source preview.** While the pointer is over a valid destination and the resolved source is
inside its buffer, the brush ring is drawn again at the sample point with the cross in its middle, joined
to your cursor by a dashed leader line. This is where the next dab will read from, and it follows the
stroke. When the source is out of view, an arrow at the edge of the canvas points towards it.

A stroke commits as **Clone stroke**.

---

## Healing Brush

Healing Brush (`J`) repairs continuously as you drag, with overlapping dabs spaced at 20% of the
brush diameter. Alt-click to set an explicit source, then drag the target.
The source follows the stroke at the offset you chose and stays available for the next stroke.
**Set source** in Tool Options arms the same source gesture for a pointer with no Alt key.

Choose **Spot Healing** to automatically search surrounding texture for each dab at brush
sizes up to 384 px. Where nothing nearby fits a large spot, the photo stays as it is and a notice says *Nothing nearby fits
here. Try Clone or Content-Aware Fill.* A stroke along a scratch that crosses print or an edge takes the scratch off as one
piece when you let go. Choose **Sampled** for an explicit source; Alt-click or Set source switches
to this mode, where **Same spot / Aligned** works as it does for Clone. Every source footprint and its
Poisson boundary must be opaque. The sample-source control chooses **This layer** or **All layers**;
All layers still reads the active layer for the destination tone.

Clone copies the source verbatim. Heal keeps the source's **texture** (its gradients) while blending
its **tone** into the surrounding destination pixels through a harmonic correction membrane.
The membrane uses signed linear-light corrections while source texture stays at full resolution.
Use similar surrounding tone; hard edges may need a different source or Clone.

The Size control, status chip and cursor all show the actual repair diameter, up to 384 px, or 192 px with **Sampled**.
The ring need not be larger than the mark: a click that covers a good part of a small spot repairs all of it, a little past the ring if need be. Opacity applies to every dab. Spot Healing keeps a firm core with a feathered edge so the mark is fully replaced, and has no Hardness slider; spacing is fixed for continuous overlap.

One completed stroke commits one **Healing brush** History entry. Undo restores the exact original
tiles, including overlapping dabs. A canceled stroke restores its tiles without writing History.
The tool refuses a dab when there is no room for its brush or its source at an edge.

Healing works on a layer that is straightened, turned, resized, flipped or distorted. The brush stays round on screen, and
the repair is made on the layer's own pixels, so nothing else in the photo is resampled.

In Ask, “remove the spot”, “remove this blemish” and “clean up the dust” arm Spot Healing. Click the spot to apply one repair; Ask returns with Undo beside the receipt.

Because heal corrections are clamped in the ±127 range per channel, it is designed for repairing a
blemish against similar surrounding tone. Sampling across a hard tonal boundary will not produce a
clean result — use Clone, or move the source.

---

## Smudge

Smudge (`U`) drags color along the stroke using a persistent pickup buffer, the way a finger drags wet
paint. Each dab mixes the buffer's current contents with the canvas underneath at the **Rate** you set (*How far each stroke drags color*), writes the mix back to the
canvas, and updates the buffer.

- **Rate** (0–100, default 50) is the only tool-specific control.
- Size, Hardness, and Spacing apply. **Opacity and Flow do not** — hence the **Drags color** pill.
  Smudge is deliberately iterative: overlapping passes keep pulling color further.
- Up to Spacing 25% the drag is continuous, so a speck becomes one streak. A wider Spacing leaves separate dabs.
- Smudge works on layer pixels only (not masks), and does not use image brush tips or symmetry.
- There is no paint-color flow and no GIMP-style *no-erasing* option in this version.
- Each stroke retains a full-layer snapshot for Undo, which is why long smudge strokes on a large
  layer are one of the usual causes of history-budget trimming.

A stroke commits as **Smudge stroke**.

---

## Blur / Sharpen

Blur / Sharpen (`Shift+U`) paints GIMP's normalized 3×3 Convolve matrices.

- **Blur / Sharpen** toggle — *Soften detail* / *Bring out detail*.
- **Rate** (0–100, default 50) — *How much each stroke blurs or sharpens.* Higher rate means a
  more aggressive matrix.

The filter is always recomputed from the **pristine stroke-start pixels**, so passing over the same
area repeatedly within one drag does not recursively re-filter the already-filtered result. Release
and start a new stroke to compound the effect.

Stroke coverage (which **Flow**, Size, Hardness, and Spacing control) is the mix amount between the
original and the filtered pixel, and **Opacity** caps it. Hold **Alt** (**Option** on a Mac) as you
press to sharpen with Blur, or blur with Sharpen, for that stroke.

A stroke commits as **Blur stroke** or **Sharpen stroke**. Layer pixels only.

---

## Dodge / Burn and Sponge

Both tools apply a tonal transform through brush coverage rather than painting a color, and both work
on layer pixels only.

**Dodge / Burn** (`O`):

- **Dodge / Burn** — *Lighten* / *Darken*.
- **Shadows / Midtones / Highlights** — *Mostly the dark / middle / bright tones*.
  Each range uses its own GIMP exposure curve, so Midtones is a gamma-style adjustment while Shadows
  and Highlights are affine.
- **Exposure** (0–100, default 50) — *How much each stroke lightens or darkens.*

Commits as **Dodge stroke** or **Burn stroke**.

**Sponge** (`Shift+O`):

- **Saturate / Desaturate** — *Add color* / *Remove color*.
- **Rate** (0–100, default 50) — *How much each stroke changes the color.*

Commits as **Sponge stroke**.

Both tools honor Size, Hardness, Opacity, Flow, Spacing, and Smoothing, both respect the current
selection, both preserve alpha (they change tone or saturation, never transparency), and both force
symmetry off for their strokes even if the Symmetry control was left on for the Brush. Because they
run through the same one-stroke coverage ceiling as the Brush, overlapping dabs inside one drag do
not compound.

---

## Liquify

Liquify (`Shift+L`) warps the active raster layer. Tool hint: *"Drag to warp, Esc cancels;
Alt reverses Grow, Shrink and Twirl; [/] changes size."*

- **Push** — pushes pixels along the drag.
- **Grow** — swells pixels out from the brush center. Hold Alt (Option on a Mac) as you press to shrink.
- **Shrink** — pinches pixels in to the brush center. Hold Alt to grow.
- **Twirl** — turns pixels counterclockwise. Hold Alt to turn clockwise.
- Hold the button to keep growing, shrinking or turning, also with the pointer still. One hold is one undo step.
- **Size** (10–512, default 120) — *Diameter of the liquify brush, in pixels.*
- **Strength** (1–100, default 50) — *How strongly each pass warps the pixels.*

Liquify accumulates a displacement field on a coarse grid (capped at 512 on the long edge) that the
GPU samples back at full resolution, so the cost does not grow with document size. It uses its own
Size — the Brush's Size slider does not affect it — and it draws the brush ring with no inner falloff
ring. Small arrows on the ring show which way a press moves pixels: out for Grow, in for Shrink, round
for Twirl. Holding Alt turns them.

**The whole drag is one undo step**, recorded as **Liquify**. Esc during a drag puts the pixels back.

---

## Repairing a selected region instead of painting it

Two commands under **Edit** repair a region defined by the current selection rather than by a stroke.
Both need an unlocked raster layer and an active selection.

**Edit ▸ Content-Aware Fill** synthesizes replacement content from surrounding texture (PatchMatch
inpainting). Use it to remove an object: select it, run the command, and the hole is filled from
nearby texture. Success toast: *Content-aware fill applied*. It commits as **Content-aware fill**.

**Edit ▸ Smooth Fill** solves a smooth (harmonic) surface across the hole from its boundary
values. Use it for gradients, skies, and other areas with no texture to reproduce. Success toast:
*Smooth fill applied*. It commits as **Smooth fill**.

Both work at full size, match the light, color and grain around the selection, and blend a feathered
edge by its own strength. A large selection on a large photo takes a few seconds; the canvas shows
progress, and **Cancel** or Escape stops it with nothing changed. Both leave every pixel outside the
selection untouched, and both preserve the layer's alpha.

Their refusals are explicit:

- *Select an unlocked pixel layer to fill.*
- *Make a selection to use Content-Aware Fill.* / *Make a selection to use Smooth Fill.*
- *The selection does not overlap the active layer.*
- *No selected pixels on the active layer.*
- *The selected area is transparent, so there is nothing to fill.*
- *Selection is too small for this fill.*
- *This fill needs surrounding pixels to sample from.* (The selection covers the entire sampling
  region — leave some surrounding image for the fill to read.)

---

## Painting into a mask

With a layer mask selected as the edit target, Brush, Pencil, Eraser, Bucket Fill, and Gradient write
the mask instead of the pixels.

For Brush, Pencil, and Bucket Fill the mask is single-channel, so the foreground color contributes its
**luminance**: white paints the mask in, black paints it out, mid grays give partial coverage. Pick
a gray in the swatch or the Color panel as you would any color; a color becomes its gray. The
Eraser removes mask coverage regardless of the foreground color. **Hide** and **Reveal** in the options
bar pick the color for you, and **X** swaps them. An inverted mask works the same way: white
always reveals and black always hides, as its thumbnail shows. A Gradient placed on a mask is
composited through the compositor's dedicated mask path rather than as color.

Clone, Healing Brush, Dodge / Burn, Sponge, Blur / Sharpen, Smudge, and Liquify refuse while a mask
edit target is active.

To paint the **selection** rather than a mask, use Quick Mask (`Shift+Q`) — see *While Quick Mask is
on* above, and the Selections chapter for the full workflow.

---

## Keyboard shortcuts

| Action | Key |
| --- | --- |
| Smaller brush | `[` |
| Larger brush | `]` |
| Softer brush (hardness −5) | `Shift+[` |
| Harder brush (hardness +5) | `Shift+]` |
| Swap foreground / background colors | `X` |
| Restore default colors | `D` |
| Temporary Eyedropper (Brush, Pencil, Bucket Fill, Gradient; outside Quick Mask) | `Alt/Option+click` |
| Set active paint or fill tool opacity (10%–90%, 100%) | `1–9`, `0` |
| Fill selection or layer with foreground / background color | `Alt+Backspace` / `Cmd/Ctrl+Backspace` |
| Undo / Redo | `Cmd+Z` / `Shift+Cmd+Z` |
| Toggle Quick Mask | `Shift+Q` |
| Search Commands | `Cmd+K` |

Holding **Alt** (**Option** on a Mac) while **Brush**, **Pencil**, **Bucket Fill**, or **Gradient**
is active temporarily previews the Eyedropper cursor and color loupe; a click, or a drag and
release, samples the foreground color without switching tools, mutating pixels, or writing History. (Clone and Healing
Brush keep **Alt/Option-click** for setting their source.)

`[` and `]` step by 1 px below 10 px, by 2 px from 10 px, by 5 px from 30 px, by 10 px from 100 px, by 20 px from 200 px and by 50 px from 500 px,
clamped to 1–1000 px — the same range the **Size** slider in the options bar covers.

`Shift+[` and `Shift+]` move hardness by 5 and clamp to 0–100.

All of these are suppressed while focus is inside a text field.

---

## Seeing what a stroke did

**History.** Every completed gesture is one row in the History panel with a plain label: *Brush
stroke*, *Pencil stroke*, *Erase stroke*, *Dodge stroke*, *Burn stroke*, *Sponge stroke*, *Blur
stroke*, *Sharpen stroke*, *Smudge stroke*, *Clone stroke*, *Healing brush*, *Bucket fill*,
*Linear gradient*, *Liquify*, *Quick mask paint*, *Content-aware fill*, *Smooth fill*. History rows now
carry composite thumbnails: **hovering a row, or moving keyboard focus to it, scrubs that past state
onto the canvas without committing anything**, and moving away restores the current state. Clicking
the row is what actually jumps there.

A gesture that changed no pixels is not recorded at all — an eraser pass over transparent pixels, a
bucket click that matched nothing, or any gesture run with **Opacity** at 0 all leave History untouched.
A click without dragging is *not* one of these: pointer-down stamps a full dab, so a single click
commits an ordinary stroke step.

**Pixel provenance.** **View ▸ Inspect Pixel Provenance** then a click on the canvas explains every
stage that produced that one pixel, per layer, with each stage's color value and its perceptual
contribution (ΔE). Stroke work shows up in the layer's first row, **Source sample** — paint, erase,
clone, heal, smudge, blur/sharpen, bucket, gradient, and liquify are all destructive writes into the
layer's stored pixels, so the inspector reports the result, not the individual dabs. The rows after it
are the non-destructive stages (adjustments, layer styles, mask, opacity, blend).

**Annotations.** **View ▸ Add Annotation** pins a note to a document coordinate — useful for marking
retouching still to do. Annotations are never rendered into pixels and never exported; **View ▸
Annotations** toggles them off screen without deleting them.

---

## What can go wrong

**Nothing happens when I drag.** The active layer is not an unlocked raster layer, or a mask edit
target is active for a tool that only writes pixels, or the pointer is outside the document. Read the
tool tooltip or the Status Bar hint — it names the exact precondition, e.g. *"Select an unlocked
raster layer to paint."*

**"Quick mask is on: brush, pencil, and eraser paint the selection mask. Leave quick mask (Shift+Q) to
use this tool."** A raster-writing tool was used while Quick Mask was active. The gesture is refused
before anything is written. This toast is shown once per Quick Mask session and re-arms when you leave
and re-enter.

**"Set the clone source first — Alt-click the canvas or press “Set source” in Tool
Options."** No clone source is set yet.

**"Nothing to copy there on this layer."** The source sits on see-through pixels, as on a new empty
layer. **Use All layers** copies from everything you see instead.

**“<name>” is a text layer…** (or *a shape layer*). The layer redraws its pixels from its text or shape, so
paint on it would not last. With Brush, Pencil, Bucket, Gradient, Clone and Healing the notice offers **New
Layer**, above it and ready to paint; Clone and Healing then sample **All layers**. With the tools that only
change existing pixels it offers **Rasterize**.

**"This tool works on the layer’s pixels, and its mask is selected."** Clone, Healing, Dodge / Burn, Sponge,
Blur / Sharpen, Smudge and Liquify cannot change a mask. **Edit Pixels** switches to the layer's pixels.

**"The selected layer is hidden…"** **Show Layer** turns its eye back on when that is all that hides it.

**“<name>” is a Smart Object, so its pixels are protected…** A pixel tool was aimed at a layer whose pixels are re-rendered from its embedded
source. This and the text and shape sentence are shown once for a layer, and again when you select a
different layer or open a different document.

**"Clone source is outside the document." / "Clone source is outside the active layer."** The source
point resolves outside the buffer you are sampling. Set a new source inside the sampled area, or
switch the sample between **This layer** and **All layers**.

**"Brush tip library is full. Delete a custom tip before importing another."** You are at the 24-tip
limit.

**"Could not save the brush tip. Local storage may be full or disabled."** The tip decoded fine but
could not be persisted — browser storage is full, or site data is blocked. **"Could not delete the
brush tip from local storage."** is the same problem on the way out.

**"Choose a PNG image for the brush tip."** The file is not a PNG.

**"Brush tip images must be 4096 × 4096 pixels or smaller."** The source image is too large. Downscale
it before importing.

**"The brush tip could not be imported." / "The saved brush tip could not open." / "This browser could
not decode the brush tip image."** The PNG could not be decoded on this device. Your current brush
stays selected. Choose a valid PNG and try again.

**"This edit is too large to keep earlier undo history — only this step can be undone."** A single
gesture retained more than the session's history budget allows, so earlier steps were released. The
edit itself is intact. Very large documents, whole-layer gestures, and long liquify or smudge strokes
are the usual causes.

**"An older undo snapshot could not be fully released. Your latest edit is still saved."** Cleanup of
an older history snapshot failed. The current edit is unaffected.

**A stroke disappears mid-drag.** If the browser or OS issues a pointer cancel — a system gesture
taking over, the tab losing the pointer — the in-progress stroke is rolled back to its pre-stroke
state and nothing is written to History. Pressing Escape does not cancel a paint stroke; release the
pointer and use **Undo** instead.

**Content-Aware Fill invents a wrong shape.** It copies texture from around the selection and does not
know what the objects are, so a hole where several things meet can come back with odd shapes. Select
closer to the object, fill in smaller pieces, or follow with a Clone or Healing Brush pass.

**My brush settings reset after a reload.** Tool options are session state and are not persisted.
Custom brush tips *are* persisted, in this browser's local storage only.

---

## Boundaries

- **No paint tool is Pro-only, hosted-only, or local-development-only.** Everything in this chapter is
  in every build. Essentials only relocates the specialist tools into the **More tools** menu.
- **No paint tool uploads anything.** Strokes, brush tips, and history stay on the device.
- **Automation cannot paint.** Brushes and other arbitrary destructive actions are outside the agent
  authority boundary; the agent surfaces cover inspection, properties, adjustments, transforms, and a
  narrow set of checked operations, and any spatial request is routed to a human. See
  `docs/CAPABILITY_MATRIX.md`.
- **Custom brush tips are not portable.** They are excluded from `.gimpshop` projects, from exports,
  and from portable project archives, and they do not follow you to another browser or device.
- **The paint blend mode set is deliberately small.** Brush and Pencil offer seven:
  Normal, Multiply, Screen, Overlay, Soft Light, Color and Luminosity. The full GIMP blend-mode set applies to *layers*, not to the paint tool.
- **Some GIMP paint features are absent.** There is no airbrush mode, no anti-erase mode on the
  Eraser (Anti-erase exists only as a *layer* blend mode), and no line-art bucket fill. The Gradient
  offers the four shapes, three color modes, two blend spaces, reverse, and dither listed above —
  there is no repeat, offset, or shapeburst control.
