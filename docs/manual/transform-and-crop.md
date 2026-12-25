# Transform, crop, and image operations

**Quick start:** use Move or Free Transform for a layer, Crop for the visible canvas, and Image Size only when you intend to resample the document.

This chapter covers everything that changes *where pixels are* rather than *what color they are*:
moving and nudging layers, Free Transform (scale, rotate, stretch, perspective), cropping the canvas,
Canvas Size, Image Size, Content-Aware Scale, whole-document flips and quarter turns, and the
per-layer fit / fill / crop / reset commands.

Everything described here is available in both the **Essentials** and **Pro** workspaces. The Move,
Free Transform, and Crop tools are all in the Essentials toolbar, and every menu command below lives
in the shared menu bar and Search Commands. Nothing in this chapter requires a hosted
build, an account, or a network connection.

---

## The one idea that explains the rest

A raster layer carries two separate geometries:

- **Source size** — the canonical pixel grid actually stored in the GPU texture.
- **Display geometry** — an offset, a display size, a rotation, and (optionally) a four-corner
  perspective quad, describing where that grid lands in the document.

Most geometry commands change only the display geometry. The stored pixels are untouched, so the
change costs nothing in quality and can be reversed exactly. A small number of commands resample or
discard stored pixels; those are called out explicitly below.

| Changes display geometry only (source pixels untouched) | Rewrites or discards stored pixels |
| --- | --- |
| Move / nudge, Free Transform (scale, rotate, skew, perspective), Reset Layer Transform, Fit Layer, Fill Layer, canvas Crop, Crop to Selection, Canvas Size | Image Size, Content-Aware Scale, Crop Layer to Canvas / Selection, Image ▸ Flip Image Horizontal / Vertical, Image ▸ Rotate Image 90° Right / Left, Flip Layer Horizontal / Vertical |

Both kinds go on the undo stack as a single named command. "Rewrites stored pixels" means the change
is undoable while it remains in history, not that it is un-undoable.

The optional perspective quad is defined in
[ADR 0012](../adr/0012-layer-quad-transform.md); the layer-model contract that admits it is in
`AGENTS.md`. Quads exist only on raster-family layers (which includes text layers). Group and
adjustment layers cannot carry one.

---

## Where the commands live

| Command | Menu path | Shortcut | Palette search |
| --- | --- | --- | --- |
| Move tool | — | `V` | `Move` |
| Free Transform tool | Edit ▸ Free Transform | `Cmd/Ctrl+T` | `free transform`, or `scale`, `rotate`, `skew`, `distort`, `warp` |
| Transform Again / on a Copy | Edit ▸ Transform Again / Transform Again on a Copy | `Alt+Cmd/Ctrl+T` / `Alt+Shift+Cmd/Ctrl+T` | `Transform Again` |
| Crop tool | — | `C` | `Crop`, or `trim`, `reframe`, `straighten`, `composition` |
| Image Size… | Image ▸ Image Size… | `Cmd/Ctrl+Alt+I` | `Image Size`, or `resize`, `resample`, `dimensions`, `shrink`, `enlarge` |
| Content-Aware Scale… | Image ▸ Content-Aware Scale… | — | `Content-Aware Scale` |
| Canvas Size… | Image ▸ Canvas Size… | `Cmd/Ctrl+Alt+C` | `Canvas Size`, or `resize`, `extend`, `border`, `padding` |
| Same in Another Size… | Image ▸ Same in Another Size… | — | `Same in Another Size`, or `banner`, `story`, `square`, `other size`, `resize for` |
| Flip Horizontal / Vertical (document) | Image ▸ Flip Image Horizontal / Flip Image Vertical | — | `Flip`, or `mirror`, `reflect` |
| Rotate 90° Right / Left / 180° (document) | Image ▸ Rotate Image 90° Right / 90° Left / 180° | — | `Rotate 90`, `Rotate 180`, or `turn`, `orientation` |
| Rotate Image by Angle… | Image ▸ Rotate Image by Angle… | — | `Rotate Image by Angle`, or `arbitrary`, `degrees`, `tilt` |
| Crop to Selection | Image ▸ Crop to Selection | — | `Crop to Selection`, or `frame`, `selected area` |
| Trim… | Image ▸ Trim… | — | `Trim`, or `autocrop`, `remove empty border` |
| Reveal All | Image ▸ Reveal All | — | `Reveal All`, or `uncrop` |
| Fit / Fill / Crop Layer, Reset Layer Transform, layer flips and quarter turns | Layer ▸ Transform ▸ … | — | `Fit Layer to Canvas`, `Fill Layer to Selection`, `Crop Layer to Canvas`, `Reset Layer Transform`, `Rotate Layer 90° Left` / `Right` (also found as `Rotate Layer 90° CCW` / `CW`), `Flip Layer Horizontal`, … |
| Center / Align / Snap layer | Layer ▸ Align & Snap ▸ … | — | `Center Layer in Canvas`, `Align Layer Left`, `Align Layer to Selection Bottom`, `Snap Layer to Canvas Top Left`, `Snap Layer to Selection Center Right`, … |

Search Commands is `Cmd/Ctrl+K` in both workspaces. Every entry above is also reachable from
there by its exact title, and the synonyms listed in the last column are curated aliases that resolve
to the same command.

Many of these commands also carry a stable semantic id used by the automation bridge — for example
`editor.image.image-size`, `editor.image.canvas-size`, `editor.image.content-aware-scale`,
`editor.image.crop-to-selection`, `editor.image.trim`, `editor.edit.free-transform`, `editor.layer.fit-layer-to-canvas`,
`editor.layer.crop-layer-to-selection`, `editor.layer.reset-layer-transform`. Commands classified
`destructive` or `external` require an explicit confirmation flag from an automation caller; in the
user interface they behave as described below.

---

## Moving a layer

**Tool:** Move (`V`).

Drag on the canvas to move the layer. The move is previewed live and committed on release as a single
history command labeled **Move layer** (or **Move group** when the target is a group).

**Tool options bar (Move):**

- **Auto-select** — `Off` / `Layer` / `Group`, under that visible label; assistive technology hears
  the group as **Move auto-select**.
  - `Off` — the drag always moves the currently active layer, regardless of what is under the pointer.
  - `Layer` — the topmost visible, unlocked raster layer under the pointer becomes active and moves.
  - `Group` — the same hit test, but the drag moves the hit layer's nearest enclosing group as a unit.

  With `Layer` or `Group`, a locked layer on top stops the press where you can clearly see it: nothing
  moves, and a message names the layer and says to unlock it (or its group) first. Where the locked layer
  is see-through or nearly so, such as the middle of a frame or the soft end of a shadow, the press goes to
  the layer under it. To drag a layer from under the visible part of a locked one, select it in the Layers
  panel first.
- **X / Y** numeric fields for where the layer's artwork starts: its words, shape or paint, not an empty
  document-sized frame. These are shared with the Free Transform tool, whose box fits the artwork too.
- **Align to** — `Canvas` / `Selection` / `Each other`, then six align buttons and two distribute
  buttons. With several layers selected they line up with each other unless you choose otherwise.
  Distribute leaves equal gaps: it needs three layers, or two across the canvas or a selection. A
  selected group moves as one piece, and each press is one Undo step.

A thin outline marks the selected layer, and a dashed one marks the layer a press would pick up. A
photo that fills the canvas is not outlined.

X, Y and the Free Transform **Angle** field keep a draft while you type. Bare **Enter** or leaving
the field settles one changed value; **Escape** discards it. Enter and Escape leave focus in the
field. Blank, incomplete and unchanged values create no History entry. Changing the target,
document or editing context retires the draft; begin again from the current value. Composition is
allowed to finish before the field restores a retired value. Angle remains unavailable for a
perspective quad; X and Y retain the native whole-quad translation behavior.

**Modifiers and keys:**

- **Shift+drag** constrains the move to the dominant axis (whichever of the horizontal or vertical
  travel is larger at that moment).
- **Alt/Option+drag** leaves the layer where it is and moves a copy: one Undo step, and **Esc** during the drag leaves
  no copy. A selection copies its pixels instead.
- **Cmd/Ctrl** during the drag bypasses all snapping. **Cmd/Ctrl+click** picks the layer under the pointer when
  **Auto-select** is off.
- **Cmd/Ctrl+drag** with a paint, fill or selection tool in hand moves the layer, and the tool comes back when you let go.
  On a Mac, add **Option** to move a copy.
- **Arrow keys** nudge by 1 px; **Shift+Arrow** nudges by 10 px. These are committed as
  **Nudge layer** / **Nudge group**. Arrow-key nudge works with Move and Free Transform, and it
  refuses on a locked layer or an adjustment layer.
- **Right-click** on the photo names what is under the pointer — the photo, a layer, text, a shape, a
  selection, a guide — and lists the commands that fit it, such as Free Transform, Duplicate, Select
  Subject, Copy, Paste and Ask About This Area…. When two or more visible raster layers are under the cursor, they follow under
  **Select Layer**, topmost first, so you can pick one directly. While Ask is open, a right-click
  marks the area for Ask instead. With a brush in hand the menu begins with its **Size**, **Hardness** and tips; in Free
  Transform it begins with the quarter turns and flips.
- **Double-click** with Move over a text layer starts inline text editing instead of a move.

**Lining up.** While you drag, the layer's edges and center snap to the edges and center of the canvas
and of the other visible layers within 6 screen pixels, and a line shows what it lines up with. A
label by the pointer gives the distance moved, and says **Centered** in the middle of the canvas.
Text and shapes line up by the words or the shape. Turning off **Snap to Guides** turns this off too.

**Even spaces.** A layer also snaps halfway between the two layers beside it, or as far from one layer as
that one is from the next. Matching bars mark the spaces that are equal.

**Guide snapping.** When **View ▸ Guides ▸ Guides** (`Cmd/Ctrl+;`) is on and **View ▸ Guides ▸ Snap to
Guides** is on, a raster layer's displayed edges and center snap to guides within 6 screen pixels.
Snapping honors the
rotated shape of a rotated layer. Hold **Cmd/Ctrl** to bypass it for one drag. If Shift has locked an
axis, the locked axis is never snapped.

**A layer with a perspective quad still moves.** Translating a warped layer translates all four
corners by the same amount, so Move, nudge, align, center, anchor, fit, and fill all reposition it as
expected. Only *resizing* is superseded by the quad.

---

## Free Transform: scale, rotate, stretch, perspective

**Tool:** Free Transform (`Cmd/Ctrl+T`, or Edit ▸ Free Transform).

Free Transform targets the **active raster layer** and requires it to be unlocked, or a group or
several selected layers as one (see [A group or several layers](#a-group-or-several-layers)). Text layers count
as raster layers here. With no eligible layer, the tool hint reads *"Select an unlocked pixel layer
to transform."*

A layer drawn smaller than its own pixels is drawn from an averaged copy, on screen and in the
export, so it shows no moiré; nothing is written to the layer. While you drag a handle to resize
or distort it, the canvas draws it plainly and averages it again when you let go.

With the tool active, the layer's four document-space corners are outlined, with:

- **4 corner handles** (squares),
- **4 edge-midpoint handles** (diamonds), left out on a side too short on screen to hold one; the whole side stretches either way,
- **4 rotate handles** (circles) sitting just outside the corners,
- a live **`W × H px`** measurement badge beside the box. During a drag it moves beside the pointer and gives the
  size with its percentage, the distance moved, or the angle.

The tool options bar has a **Scale** / **Distort** switch. **Scale** is the default.

Because the overlay is built from the layer's four corners rather than an axis-aligned rectangle, a
plain box, a rotated layer, and a perspective-warped layer all present the same handles.

### The gestures

| Gesture | Result | Committed history label |
| --- | --- | --- |
| Drag a **corner** handle with **Scale** on | Resizes the layer and keeps its proportions. The opposite corner stays put. | **Free transform** |
| Drag a **corner** handle with **Distort** on, or with `Cmd/Ctrl` held | Moves that one corner. The layer warps in perspective. | **Perspective transform** |
| Drag an **edge midpoint** | Stretches the layer in that direction. The opposite edge stays put. | **Free transform** |
| Drag a **rotate** handle, or drag anywhere **outside** the box | Rotates about the shape's center. | **Free transform** |
| Drag **inside** the layer | Moves it. | **Free transform** |
| Drag an **edge** with **Distort** on, or with `Cmd/Ctrl` held | Slides that side and leans the layer (skew). | **Free transform** |

**Modifiers:**

- **Shift** while rotating stops the layer at every 15°, counted from upright.
- **Alt** while rotating turns the layer about the opposite corner.
- **Shift** while dragging a corner in **Scale** frees the proportions.
- **Alt** while dragging a corner or edge resizes from the layer's center.
- **Shift** while moving keeps to one axis. In **Distort** it keeps a corner to one axis, and a side to its own line.
- **Arrow keys** nudge by 1 px and **Shift+Arrow** by 10 px. A run of nudges is one Undo step.

**Lining up.** Moving, sizing an upright layer and dragging a corner in **Distort** snap to the canvas, the other
visible layers and visible guides, with the same lines as the Move tool; moving snaps to even spaces too. Hold
`Cmd/Ctrl` during a drag to let go of the lines, or **Alt** while moving. Pressing `Cmd/Ctrl` before the drag starts
is Distort. **View ▸ Guides ▸ Snap to Guides** turns all of it off.

**Committing and canceling:**

- **Enter** commits the current transform. With no drag running it goes back to the tool you had before.
- **Esc** cancels and restores the exact pre-drag state.
- Releasing the pointer also commits. A drag that ends where it started commits nothing.

A drag starts after 3 screen pixels, so a click on a handle changes nothing. Text and shapes scaled in proportion are
drawn again at their new size and stay sharp, from a corner or from the **W**, **H** and **Scale** fields. A shape with
a mask, or one that would no longer fit its own layer, is stretched instead.

Every one of these edits is non-destructive: the stored pixels are never resampled, and the preview
you see while dragging is the real compositor output, not an approximation.

### Transform Again

**Edit ▸ Transform Again** (`Alt+Cmd/Ctrl+T`) repeats your last Free Transform on the selected layer or layers: the same
move, size and turn, about their own middle. **Transform Again on a Copy** (`Alt+Shift+Cmd/Ctrl+T`) leaves the layer and
gives the step to a copy, so pressing it again and again makes an even row or a fan.

1. Duplicate the layer, press `Cmd/Ctrl+T`, move or turn the copy, and press **Enter**.
2. Press `Alt+Shift+Cmd/Ctrl+T` once for each further copy.

Each press is one Undo step. A perspective cannot be repeated, and the step is forgotten when you reload the app.

### A group or several layers

Select a group, or two or more layers, and press `Cmd/Ctrl+T`. One frame surrounds everything that can
move, measured by the artwork and not by the empty layer around it.

- Corners, sides, the rotate handles and a drag inside the frame work as they do for one layer, with
  the same **Shift** and **Alt**. Every layer moves, scales or turns about the shared frame, so the
  spaces between layers scale too, and each layer keeps its own angle.
- Text and shapes stay editable. Text that is scaled evenly is set again at its new size when you let
  go, so it stays sharp. Text with a mask, a clipped layer or a perspective is stretched instead.
- A layer that is tilted inside the set and stretched in one direction leans, as it would on paper. It
  is stored as a perspective until the stretch is undone.
- Linked masks and layer styles follow. A group's own linked mask goes along; turning, scaling or
  flipping it rewrites the mask at its new place, and Undo restores the earlier mask exactly. Past the
  old canvas edge the mask goes on as it was at that edge, so turning a group and back hides nothing new.
- Locked and hidden layers stay where they are. The options bar says how many, for example
  `1 locked layer stays put`.
- One release is one Undo step, and **Esc** during a drag puts every layer back.
- A frame you turned stays turned while you keep working on the same layers, so a side still stretches
  along its own direction and **Angle** shows the turn. Changing one of the layers makes it upright again.
- **Distort** works on one layer only.

### Perspective specifics

Only a drag that leaves the layer's sides no longer square stores a perspective quad. Moving, turning and sizing keep a
plain position, size and angle. Once a layer carries a quad:

- The quad **supersedes** the layer's offset, display size, and rotation for rendering, hit testing,
  selection mapping, and paint targeting. The underlying offset/size/rotation values are still kept on
  the layer, so a layer that loses its quad — for example a malformed quad dropped when a file is
  opened — falls back to that retained transform instead of failing to render. No command clears the
  quad on its own, though: see the Reset paragraph below.
- Masks, layer styles, clipping runs, and selection clipping follow the warp automatically.
- With Free Transform, **Corners** in the tool options bar opens a numeric X and Y field for each
  corner. It appears while **Distort** is on or the layer already has a perspective.
- **Fit Layer** and **Fill Layer** will *reposition* a warped layer without resizing it, because the
  quad supersedes size. Use the corner handles to resize a warped layer, or Reset first.
- A drag that would fold the layer onto itself, flatten it to a line, or otherwise make the warp
  unsolvable is **refused rather than clamped**: the handle simply stops moving and the last valid
  shape stays on screen.

To clear a perspective, use **Layer ▸ Transform ▸ Reset Layer Transform**, the Adjust panel's **Reset layer transform** button, or **Reset layer transform** in the Layers-panel row context menu. All three clear the quad
*and* reset offset, rotation, and display size back to the source size.

---

## Numeric geometry

Two surfaces expose exact numbers.

**Tool options bar** — with Move or Free Transform selected you get **X** and **Y** fields; Free
Transform adds **Angle**, **W**, **H** and scale fields. With Move, a quiet label shows the one fact the fields
do not: the layer's size, for example `1600 × 1000 px`. Its tooltip keeps the whole sentence, for example
`Move · Raster layer · Sky · x 120, y 64 · 1600 × 1000 px`. When the target
cannot take numeric geometry, a pill says why instead, naming the layer's kind from the same type
ladder as the Layers panel and the status bar: `No active layer`, `Locked Raster layer · Sky`, or
`Group layer · numeric controls unavailable`.

With Free Transform the bar also has four buttons: rotate the layer 90° left or right, and flip it
horizontally or vertically. Each press is one undoable step.

For a group or several selected layers, Free Transform shows **X**, **Y**, **Angle**, **W** and **H** of
the shared frame with the same four buttons. The group pill above is what Move shows.
**Layer ▸ Transform** and the Layers-panel row menu turn and flip the whole set as well, about the middle
of its frame, so a flipped group keeps its place while its layers swap sides.

**Adjust ▸ Position & transform** (Focus Dock in Essentials, right dock in Pro). Its collapsed
summary shows `x, y · w×h`. Expanded, it offers:

- **X**, **Y**, **W**, **H**, **Angle** and **Scale** fields for the active layer. Drag a name to change
  its figure, or double-click it to reset; a name reads brighter while its figure is off the default.
  A group, or several selected layers, shows **X**, **Y**, **W**, **H** and **Angle** for the frame around them, with
  buttons to turn and flip them together. An adjustment layer shows one sentence here instead.
- A **nudge step** toggle (`1` / `10`) with four arrow buttons.
- Buttons to rotate 90° left or right, reset the transform, and flip horizontally or vertically.
- **Relative to** — **Canvas** or **Selection**. It sets what **Fit**, **Fill**, **Crop**,
  **Center**, the 3×3 **Anchor** pad and the alignment row work against.
- A **Developer handoff** section that shows the CSS, HTML, or HTML+CSS snippet for the layer's geometry
  before you copy it — the same output as **Layer ▸ Specialist Tools ▸ Copy as Code ▸ Copy Layer Position CSS / HTML /
  HTML and CSS** (Pro menu; Search Commands in Essentials).

Disabled controls explain themselves on hover: *"Select a layer first"*, *"Select a raster or text
layer first"*, *"Unlock the layer to move it"*, *"Make a selection first"*, *"Select a pixel layer
first"*, *"Use the Text fit controls for editable text"*.

---

## Center, align, and snap a layer

**Menu:** Layer ▸ Align & Snap. Also in the Adjust panel's
**Position & transform** section and the Layers-panel row context menu under **Align & Snap**.

- **Center Layer in Canvas** and **Center Layer in Selection** center an unlocked raster or text
  layer on both axes; the Text section's *Center text in canvas* does the same for editable type
  without rasterizing it.
- **Align Layer** commands snap the layer to a canvas edge or center line (left, horizontal center,
  right, top, vertical center, bottom); the matching **Align Layer to Selection** commands use the
  active selection bounds instead.
- **Snap Layer to Canvas** and **Snap Layer to Selection** place the layer on one of a 3×3 grid of
  anchors — top left, top center, top right, center left, center, center right, bottom left, bottom
  center, bottom right — in one undoable step. In the row context menu they are the **Snap to Canvas** and
  **Snap to Selection** submenus.

All of these move the layer's offset only; nothing is resampled or cropped. They go by
what you see of the layer: its words, shape or paint, turned as it is. The `…to Selection` variants
require an active selection.

---

## Fit, Fill, and Crop a layer to the canvas or a selection

**Menu:** Layer ▸ Transform. Also in the Adjust panel and in the Layers-panel row context menu.

| Command | What it does |
| --- | --- |
| **Fit Layer to Canvas** / **Fit Layer to Selection** | Scales the layer's display box by a single factor so it fits *inside* the target bounds, then centers it. Nothing is cropped. |
| **Fill Layer to Canvas** / **Fill Layer to Selection** | Scales by a single factor so the layer *covers* the target bounds, then centers it. Overhang stays in the layer, outside the canvas. |
| **Crop Layer to Canvas** / **Crop Layer to Selection** | Trims the layer's own stored pixels — and its mask — to the intersection of the layer and the target bounds. This is the one pair in this group that rewrites stored pixels. |

Fit, Fill, and Crop require an **unlocked pixel layer**, and editable text layers are excluded. The
two surfaces word the refusal differently. In the Adjust panel, Fit reports *"Use the Text fit controls
for editable text"* and Fill/Crop report *"Select a pixel layer first"*; a locked layer reports
*"Unlock the layer to fit it"* / *"fill it"* / *"crop it"*. In the Layer menu, Fit reports *"Use Fit
Text commands for editable text"*, Fill reports *"Use pixel layers for fill commands"*, Crop reports
*"Use pixel layers for crop commands"*, and a locked layer reports *"Unlock the active pixel layer
first"*. The `…to Selection` variants additionally require an active selection.

Fit/Fill/Crop use the target's bounding box, and — consistent with alignment — read the layer's raw
offset/size box rather than its rotated outline.

Crop is unavailable, and says why, when the layer is rotated, has perspective, lies wholly outside the
target, or is already inside it.

**Reset Layer Transform** returns the layer to offset `0,0`, rotation `0`, display size equal to
source size, and no perspective quad. It is a no-op when the layer is already in that state.

**Rotate Layer 90° Left / Right** (also found as **Rotate Layer 90° CCW / CW**) and **Flip Layer Horizontal / Vertical** are different from each other
in an important way:

- The layer **rotations** add ±90° to the layer's rotation *metadata*. They do not swap the layer's
  width and height, so a non-square layer will visibly stick out past its former box. Undo restores
  the previous angle.
- The layer **flips** mirror the artwork about its own middle, so paint, shapes and text stay where
  they are; **Image ▸ Flip Image Horizontal** and **Image ▸ Flip Image Vertical** mirror about the canvas. The layer's stored texture *and* its mask are
  mirrored on the GPU. Undo re-applies the same flip, which restores the original pixels exactly.

Both require an unlocked raster layer.

---

## Cropping the canvas with the Crop tool

**Tool:** Crop (`C`).

1. Picking Crop puts a frame round the whole photo, or as much of it as the chosen ratio allows. Nothing
   has changed yet, so nothing needs canceling. Pull a handle, or drag inside the frame to draw a box of
   your own. The area outside is dimmed, a rule-of-thirds grid is drawn
   inside, and a `W × H px` badge follows the box.
2. Refine it. Drag the box to move it; drag any of the eight edge/corner handles to resize it. Hold
   **Cmd/Ctrl** and drag to draw a new box from anywhere. The box
   is always clamped inside the document.
3. Apply.

**Tool options bar (Crop):** the ratios as shapes — `Free`, `Original`, `1:1`, `4:5`, `4:3`,
`3:2`, `16:9` and `Custom` — with a button that turns the ratio on its side, so `16:9` becomes `9:16`. Custom opens two fields for the sides of your own ratio. The bar carries no guide pill: the status bar's Hint states the gesture whole, a few pixels
below, and the bar used to echo it in fragments cut mid-word.

The strip's bottom line names the ratio the box is locked to.

**Overlay** chooses the lines drawn over the box: **Thirds**, **Grid**, **Diagonal**, **Golden ratio** or **None**. While the
photo turns, a finer grid is always drawn to level it against.

Picking another tool puts the open box away, so that tool never works under it; **Hand** and **Zoom** leave it up. Come
back to Crop and the box is there as you left it, unless the photo has changed.

**Straighten** in the crop strip turns the crop up to 45° either way. Dragging anywhere outside the box turns it by hand (**Shift** stops every 15°). Type the angle in its field, with sums such as `+1` or `*2` if you
like; the arrow keys step it by 0.1°, and a double-click on **Straighten** goes back to 0°. **Auto** levels the photo by a
horizon, a table edge or upright lines, on this device. When the lines do not settle it, Auto says so, leaves the angle
alone and offers **Draw Horizon**, the button beside it: draw along a line that should be level or upright, and the photo
turns when you let go. Under **More crop settings** (`…`), **Avoid empty corners** keeps the turned box inside the photo. The mask of a look or group is cut to the new frame where it
shows, even after you moved it, so Straighten works with masked looks and groups too.

Under **Frame**, **Reset the crop frame** goes back to the whole photo, straight, and **Start from selection**
puts the box around the active selection. Choosing another ratio reshapes the open box
where it is, and **Free** lets go of the ratio without changing the box.  Starting a
preview changes no document pixels or History; **Apply crop** remains the committing action.

### Crop presets from Ask or Search Commands

Type “crop to square” or “crop 16:9” in Ask or **Search Commands** (`Cmd/Ctrl+K`), then choose
the offered crop command. The available commands are **Crop: Square (1:1)**, **Crop: 4:3**,
**Crop: 4:5**, **Crop: 3:2**, **Crop: 16:9**, **Crop: 9:16** and **Crop: Original Ratio**.
They select Crop and start a centered frame fitted inside the current canvas, or reshape the open one. Adjust the frame
before choosing **Apply crop**; starting a preset changes no document pixels or History.
**Cancel crop** leaves the document as it was.

**Modifiers and keys:**

- With **Free**, **Shift** while drawing makes a square, and while dragging a handle keeps the box's
  shape. A chosen ratio always holds: Shift does not break it.
- **Alt** while drawing or dragging a handle works from the center outward.
- **Arrow keys** move the box by 1 px, **Shift+Arrow** by 10 px, clamped to the document.
- **Enter** on the Canvas, or a double-click inside the box, applies the crop. After typing a size or position, the first
  Enter shows the frame and the next one crops. **Esc** puts the starting frame back. Enter on a focused button keeps that button's action, including document navigation and captured-color controls.

**The floating crop bar.** A small bar floats over the canvas, clear of the photo's place, with **W** and **H**
number fields, **Straighten**, **Auto** and **More crop settings** (which holds **X** and **Y**), plus two buttons: **Apply** (tooltip *"Apply crop (Enter)"*) and **Cancel** (tooltip
*"Cancel crop (Esc)"*). While the frame is still the whole photo, Apply is dimmed and says
*Nothing to crop yet*. Typing into the fields updates the
live preview. Complete every field before applying: an unfinished value keeps the crop open
and explains what needs attention, including when Enter is pressed from another field. The last
valid preview remains visible while you finish typing.

Enter or Space on **Cancel crop** cancels; on **Apply crop**, it applies once. Finishing or canceling
from the bar returns keyboard focus to the Canvas workspace when that preview exits. A geometry
transaction can still report its own refusal or failure after the preview closes.

On a touch device both buttons grow to 44 px so a finger can finish a crop without a keyboard; under
a mouse they stay at their compact size. **Enter** and **Esc** are the only other ways out of a crop,
so on a tablet these two buttons are the whole exit.

**What applying a crop actually does** (history label **Crop**):

- The document width and height become the crop box, rounded to whole pixels.
- Every layer's offset shifts by the crop origin, so content keeps its position relative to the image.
- **Layer pixels are not discarded.** Content that falls outside the new canvas stays in its layer and
  reappears if you enlarge the canvas again or move the layer.

A crop, flip, rotation or new canvas size shows itself on the photo, so no message follows it; Undo takes it
back. Image Size can look unchanged at Fit, so it says *Scale image applied.* Every geometry command names
itself when it fails or cannot be undone.
- Guides are re-mapped into the new canvas.
- Selection coverage is cropped and shifted into the new canvas.

A crop box that exactly matches the current document is a no-op, preserving its selection.

---

## Crop to Selection

**Menu:** Image ▸ Crop to Selection. Requires an active selection.

This crops the canvas to the selection's **bounding box** — not to its shape. A confirmation dialog
titled **Crop to Selection** appears first, stating the before and after dimensions, that layer pixels
and masks stay intact (the masks of looks and groups are cut to the new canvas, and the dialog says so
when there are any), and that one Undo brings the canvas back. Layer positions, guides and selection
coverage shift into the cropped canvas. The confirm button is labeled **Crop to Selection**.

If the command is somehow invoked with no
selection, it reports **No active selection to crop.** and does nothing.

Crop to Selection is classified `destructive` in the command catalog and, like the Crop tool, goes
through the same commit path — layer pixels outside the new canvas are preserved, not deleted.

---

## Trim

**Menu:** Image ▸ Trim… Action button: **Trim**.

Trim removes the empty border around a photo. The dialog stands beside the photo, draws the frame that would be left on it, dims what
would go, and gives the new size as you change the settings.

- **Based on** decides what counts as empty: **Transparent pixels**, or anything that matches the
  **Top-left color** or the **Bottom-right color** of the photo. It opens on transparent pixels when the
  photo has a see-through border, otherwise on the top-left color.
- **Sides** chooses which of the four sides may move.
- **Tolerance** (0 to 100) is how far a pixel may be from the border color and still count as border.
  Raise it for a noisy or softly shaded backdrop.
- **Leave margin** keeps that many pixels of the border. It stops at the photo's edge; Trim never adds
  canvas.

When there is nothing to remove, or the whole photo matches, the dialog says so and **Trim** is
unavailable. On apply (history label **Trim**), the canvas changes at once. It is one Undo step, and
like Crop it changes the frame only: layer pixels outside the new canvas are preserved. The photo is
read on this device.

---

## Canvas Size

**Menu:** Image ▸ Canvas Size… Action button: **Resize Canvas**.

Canvas Size changes the document's frame without resampling anything.

Every numeric field in this chapter's dialogs takes its value when you press **Enter** or leave the
field, and the committed value is clamped into the field's own
minimum and maximum. The other figures and the result already follow while you type. **Escape** inside a field you are editing puts it back to its committed value
and leaves the dialog open; a second **Escape** closes the dialog.

- While the dialog is open the new edges are drawn on the photo, which stands clear of the dialog with room round it.
  Pull an edge or a corner and the figures follow; type a figure and the edges follow. While the anchor is **Center**,
  opposite edges move together. An edge the anchor holds has no grip once the opposite edge has moved. **Shift** keeps the proportions,
  an edge catches on the photo's own edge (**Alt** lets go), and **Escape** during a pull puts the edge back. The wheel
  still zooms the photo. Closing the dialog puts the view back.
- **Canvas size** sets the new **Width** and **Height**, from 1 px to 16,384 px, or this device's own limit when
  that is lower. A larger figure is set to the limit, and the dialog says so. The link button keeps the photo's
  proportions; it starts off.
- **Add margin** sets how much to add **Left and right** and **Top and bottom**. The two stay equal while
  the link button is on. An anchored edge gets no margin, so anchor **Bottom** adds space above and
  beside a product but not under it.
- **px**, **%** and **in** switch the unit: pixels, percent, or inches at the document's resolution. The dialog
  always opens in pixels. A percent size is of the current width or height; a percent margin is of the longer
  side, so equal percents give equal margins. In any unit a field also takes arithmetic (`+200`, `/2`) and a
  figure with its own unit (`50%`, `1200px`, `8 in`).
- **Shape** extends the shorter side to **Square**, **4:5** or **16:9**. It never crops, and it can follow a
  margin: add 200 px, then choose Square.
- **New space** can be chosen once the canvas grows: **Transparent**, **White**, **Background** (the Background
  color), or **Edge color**, the most typical color along the edges that grow, read on this device. A
  color goes on its own locked layer, **Canvas Fill**, under the photo, so see-through areas of the
  photo show it too. Growing the canvas again in the same color stretches that layer. Hide or delete it to take the color away later.
- A 3×3 **Anchor** pad (Top left, Top, Top right, Left, Center, Right, Bottom left, Bottom, Bottom
  right). The default is **Center**. The anchor decides where the existing content sits inside the new
  frame. The pad is one Tab stop; the arrow keys move the choice.
- Beside it, the new size and what each side gains or loses, for example `2000 × 1400 px` and
  `Adds 200 px on every side`. A size that cuts into the photo is marked with a warning, and the part that goes is
  dark on the photo.
- Under it, the uncompressed size in megabytes and the print size at the document's resolution. They appear
  only when the values would change the size.

On apply (history label **Canvas size**), the canvas changes at once. One Undo takes back the
size and the color together. Ordinary
layers keep their pixels and shift by the anchor offset; group and adjustment layers are re-fitted to
the new document size. Guides shift with the content. An active selection is dropped if its dimensions
no longer match the document.

Growing the canvas never resamples, so shrinking and re-growing is lossless as far as layer pixels are
concerned.

---

## Same in Another Size

**Menu:** Image ▸ Same in Another Size… Action button: **Make Size**.

Makes the open picture again as a square, a portrait, a story, a banner and more, or in a size of your own.
Choose one or several; each card shows how it will look. Every size opens as a tab of its own, named after the
picture and the size, unsaved and with its own History. The picture you started from does not change.

- **The ground** fills the new canvas: a plain or graded one is stretched, a photo covers it. For a photo,
  **Show All of It** keeps it whole and fills the room beside it with the color of its edges. A photo on its own
  with even edges starts that way.
- **Everything else** stays whole and keeps its proportions. A logo stays in its corner. Things that overlap, such
  as the words on a button, move as one. Parts that stood side by side stand one under another where that makes them
  clearly larger, and the other way round; otherwise they keep their place as one group.
- **Text and shapes** are drawn again at their new size, so they stay sharp and can be edited.
- Guides, notes and the selection do not come along.

In **Canvas Size**, a size that would cut the photo offers **Fit the Photo In…**, which opens this dialog at that size
with the whole photo in it.

The rules are simple on purpose: open the new tab and move what you want elsewhere.

---

## Image Size

**Menu:** Image ▸ Image Size… Action button: **Resize**.

Image Size is the explicit resampling boundary. It scales the whole document and **resamples every
raster layer's source texture and mask** to match. Shrinking averages every source pixel with the
filter **Export Image** uses, so fine lines and small lettering do not turn into moiré, and a
cut-out's edge takes no color from the hidden pixels beside it.

To make a photo 1200 px wide, press `Cmd/Ctrl+Alt+I`, type `1200`, and press **Enter**. Height follows.

- **Width**, **Height** and the **px / % / in / cm** units, as in Canvas Size.
- **Resolution**, in pixels per inch, from 1 to 9,999. In px and % it changes only how large the photo
  prints. In in and cm the paper size stays and the pixels follow, up to the largest photo this device allows.
- **Resample**, on by default. Off, no pixel changes: width, height and resolution become three ways to
  set one print size, px and % are not offered, and the action reads **Set Resolution**.
- **Smooth** or **Hard edges**. Smooth is the method above. Hard edges copies the nearest pixel, for
  pixel art and screenshots.
- **Keep proportions** — the link between the fields, on by default. With it on, editing one field updates the other from the
  photo's own ratio; turning it back on keeps the shape the fields show then.
- **New size** lists the size before and after, the scale, megapixels, the uncompressed size, and the
  print size, and follows the figure as you type it. A line below says what happens to detail.

On apply (history label **Scale image**) a toast reads *Scale image applied.* Layer offsets,
display sizes, and source sizes are all scaled; guides are scaled; the active selection is cleared.
Changing only the resolution is its own step, **Set resolution**, and moves nothing on the canvas.

Because this rewrites source pixels, repeated round trips lose detail. Prefer Free Transform (which is
metadata only) when you just need a layer to *appear* at a different size.

---

## Content-Aware Scale

**Menu:** Image ▸ Content-Aware Scale… Action button: **Scale**.

This is seam carving — a dual-gradient energy map plus a dynamic program that repeatedly removes or
inserts the lowest-energy connected seam — so a photo can be re-proportioned while its subject keeps
its shape and flat regions absorb the change. Either axis can grow or shrink.

- **Width**, **Height** and the **px / % / in / cm** units, as in Canvas Size.
- **Keep proportions** — **off** by default here, since the point of the command is usually to
  change the proportions.
- **New size**, as in Image Size. With more than one layer
  it is followed by *Combines all layers into one.*

Three things about this command are important and easy to be surprised by:

1. **It flattens the document.** The carved result replaces the entire layer stack with a single new
   raster layer named **Background**, at the requested size. Layers, groups, masks, effect stacks, and
   layer styles do not survive it. Undo restores them.
2. **It carves at a bounded working resolution.** If the composite's long edge exceeds 1000 px, it is
   downscaled to that cap, carved, then resampled to the exact requested dimensions. Small images stay
   pixel-exact; large ones are resampled.
3. **There is no protect/remove brush.** The carve runs on the image's own energy map only; there is
   no user interface for biasing regions.

While it runs, the canvas shows a busy indicator labeled **Content-Aware Scale**. On success the
toast reads `Content-Aware Scale resized the image to <W> × <H> px.` and the history entry is **Content-aware scale**.

---

## Whole-document flips and quarter turns

**Menu:** Image ▸ Flip Image Horizontal, Flip Image Vertical, Rotate Image 90° Right, Rotate Image 90° Left,
Rotate Image 180°. The same commands for one layer are in Layer ▸ Transform, as **Flip Layer Horizontal** and so on. No confirmation
dialog; each is a single undoable command with a matching history label.

If the renderer is unavailable — a lost WebGL2 context, or a compositor that never started — the
command refuses out loud with *"The editor isn’t ready for that change yet. Your photo is unchanged.
Try again in a moment."* rather than
appearing to do nothing.

- **Flip Horizontal / Flip Vertical** mirror every non-group layer's texture *and* mask on the GPU,
  mirror each layer's offset within the document, negate each layer's rotation, and mirror the guides.
  Document dimensions are unchanged.
- **Rotate 90° Right / Left** rotate every non-group layer's texture and mask, swap the document's width
  and height, swap each layer's source and display dimensions, re-place each layer's offset, and rotate
  the guides.

Undo re-applies the inverse operation, so both are exactly reversible.

### Rotate Image by Angle

**Menu:** Image ▸ Rotate Image by Angle… Action button: **Rotate**.

Turns the whole image by 0° to 180°, **Left** or **Right**, with the result drawn as you type or drag. The canvas grows
to hold the turned photo and the new corners are see-through. Photo layers are re-posed, not resampled, so turning back
loses nothing; exactly 90° and 180° move whole pixels. Masks on groups and adjustment layers are redrawn at the new
angle. Shadows and gradients turn with the photo. History label **Rotate Image**.

To level a photo and cut the corners off, use **Straighten** in the Crop tool. One layer turns with Free Transform or the
Adjust panel's angle field.

## Reveal All

**Menu:** Image ▸ Reveal All. Grows the canvas just enough to show all of every visible layer, including what a crop
left outside. Nothing is resampled, and hidden layers do not count. With nothing outside, it says *Nothing is outside the
canvas.* History label **Reveal All**.

**Flatten Image** is the other whole-document operation on this menu family; it bakes every visible
layer into one raster layer as a single undoable step and is described under
[Saving, exporting, and delivery](saving-and-export.md#flattened-snapshots).

---

## What travels with a geometry change

| | Crop / Crop to Selection / Trim | Canvas Size | Image Size | Content-Aware Scale | Document flip | Document rotate 90° |
| --- | --- | --- | --- | --- | --- | --- |
| Layer pixels | preserved (offsets shift) | preserved (offsets shift) | resampled | replaced by one flattened layer | mirrored | rotated |
| Layer masks | preserved | preserved | resampled | replaced | mirrored | rotated |
| Guides | re-mapped | shifted | scaled | scaled | mirrored | rotated |
| Active selection | cropped and shifted | dropped if it no longer fits | cleared | cleared | kept | kept |
| Canvas annotations | not re-mapped | not re-mapped | not re-mapped | not re-mapped | not re-mapped | not re-mapped |

**Canvas annotations** are notes pinned to document coordinates and are never rendered into exported
pixels. They are also not moved by the geometry commands above, so after a crop or a rotate an
annotation will still be at the same document coordinate — which may no longer be the same picture
content. Reposition affected notes by hand.

---

## Undo, history, and checking a past state

Every command in this chapter is a single entry in the History panel with the labels quoted above
(**Move layer**, **Nudge group**, **Free transform**, **Perspective transform**,
**Crop**, **Canvas size**, **Scale image**, **Content-aware scale**, **Flip horizontal**,
**Rotate 90° right**, **Crop layer to canvas**, **Reset layer transform**, and so on).

History rows carry composite thumbnails. Hovering a row previews that past state without changing
the document; leaving it restores the current canvas. Keyboard focus browses rows, while Enter or
Space previews and jumps to the selected state.

The **pixel provenance inspector** explains the stages that produced a single pixel: source sample,
each adjustment node, each layer style, the layer mask, opacity, and the blend with the backdrop. It
does **not** include a geometry stage, so it will not tell you which transform put a pixel where.

---

## What survives saving and interchange

- **`.gimpshop`** round-trips everything in this chapter, including the perspective quad, source size
  versus display size, rotation, and guides.
- **OpenRaster export** preserves integer x/y offsets only. A rotated layer produces the lossy warning
  *"Layer "…" has a …° transform; OpenRaster baseline only preserves integer x/y offsets."* A warped
  layer produces *"Layer "…" has a perspective transform; OpenRaster baseline only preserves integer
  x/y offsets, so mergedimage.png stays correct but the warp is no longer editable."*
- **PSD export** warns *"Non-destructive scale or rotation has no common raster-layer PSD
  representation; source pixels and position were exported without that transform."* and, for a warped
  layer, *"A non-destructive perspective transform has no raster-layer PSD representation; the
  flattened composite stays correct but the warp is no longer editable."*

In every lossy case the *flattened picture* still looks right. What is lost is the ability to keep
editing the transform in another application. Full Photoshop PSD compatibility is not promised.

No source format carries a perspective quad, so nothing imports one.

---

## Not available

These are stated so you do not go looking:

- **No destructive "bake perspective into pixels" command.** A quad stays editable metadata forever,
  or you Reset it.

- **No Distort for a group or several layers.** Move, scale, turn and flip them together; distort them
  one at a time.
- **No perspective, skew, or quad stored on group or adjustment layers.** A quad found on such a layer in a
  file is dropped and the layer renders by its retained offset/size/rotation.
- **No arbitrary-angle document rotation** outside the Crop tool's **Straighten**.
- **No protect/remove masking for Content-Aware Scale.**
- **Perspective editing requires the editor controls.** See [Ask](ask.md) for its supported draft operations.

---

## What can go wrong

**"The canvas is too large for this device. Your photo is unchanged. Choose up to *N* px per side."**
The requested width or height is larger than the maximum texture size this GPU reports. Nothing is
changed. Pick a smaller target; the limit is hardware, not a setting.

**"This change would grow the document to about *X*, above the *Y* in-session safety limit. Reduce the
target size, or remove layers, masks, or history first."**
Canvas Size, Image Size, and Content-Aware Scale each estimate the memory the result would retain
*before* allocating anything, and refuse if it would break the session budget. The refusal happens
before any GPU work, so the document is untouched. Shrinking is always admitted, so an over-budget
document can always be made smaller.

**"No active selection to crop."**
Crop to Selection was invoked with nothing selected.

**A corner handle stops following the pointer.**
The proposed shape would be degenerate — collinear, self-intersecting, or otherwise unsolvable. The
app refuses rather than clamping, and keeps the last valid shape. There is no message; back the
pointer off and the handle resumes.

**A second finger cancels an in-progress drag.**
On touch, putting a second finger down starts a pinch pan/zoom and cancels the active move or
transform drag, restoring the pre-drag state. Complete the drag before starting a two-finger gesture.

**Fit or Fill moved the layer but did not resize it.**
The layer has a perspective quad, which supersedes size. Resize it with the corner handles, or Reset
the transform first.

**Rotate Layer 90° made the layer overhang its box.**
The layer rotation commands change rotation metadata and do not swap the layer's width and height.
That is intended. Use Image ▸ Rotate 90° for a true document quarter turn, or Fit Layer afterwards.

**Content-Aware Scale removed my layers.**
It replaces the stack with one flattened **Background** layer by design. Undo restores the stack.

**Content-Aware Scale looks softer than expected on a large image.**
The carve runs at a working resolution capped at 1000 px on the long edge and is then resampled to the
exact target size.

**A menu item or Adjust button is grayed out.**
Hover it. The disabled reason is always specific. The Adjust panel's geometry controls say *"Select a
layer first"*, *"Select a raster or text layer first"*, *"Select a pixel layer first"*, *"Unlock the
layer to move it"* (or *fit it*, *fill it*, *crop it*), *"Make a selection first"*, *"Use the Text fit
controls for editable text"*. The Layer-menu equivalents are worded for the menu — for example
*"Select a raster or text layer before aligning it"*, *"Make a selection before aligning a layer to
it"*, *"Unlock the active pixel layer first"*, and *"Use Fit Text commands for editable text"* — so
expect the wording to differ between the two surfaces.

**A crop applied and nothing changed.**
A crop box identical to the current canvas commits nothing and preserves the active selection.
