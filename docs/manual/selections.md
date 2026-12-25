# Selections and masks

**Quick start:** make the boundary with a selection tool, refine it with **Select**, inspect the marching ants, then apply the limited edit or store the selection in the project.

This chapter covers the selection mask: the four selection tools, the algebra that combines them,
the refinement commands (feather, grow, shrink, border), Color Range, Quick Mask, and the named
selections you can park and bring back. It is the reference to keep open while you cut something
out of a photograph.

Everything described here works in both the **Essentials** and **Pro** workspaces, in a local
development build and in a hosted or static build, with no sign-in and no network access. Two
presentation details differ by workspace and are called out where they apply: which tools sit
directly on the toolbar, and where the next steps for a selection stand. The retained editor selection controls work locally.

## What a selection actually is

A selection in GIMPshop Web is **one mask for the whole document**, not a per-layer object and not a
rectangle. Internally it is a `Float32Array` with one value per document pixel, clamped to the
inclusive range 0–1 (`src/model/Selection.ts`). That has consequences you will feel while working:

- **Coverage is fractional.** A pixel can be 37% selected. Feathered edges, antialiased marquee
  corners, and half-covered wand edges are all stored as real intermediate values, not as
  approximations of a hard outline.
- **A selection has bounds, and bounds can be empty.** The mask records the smallest rectangle that
  contains every non-zero pixel. When nothing is covered, that rectangle is `null`, and the app
  reports "No selection".
- **It is document-wide.** Switching the active layer does not change the selection. Selection
  values are read at document coordinates by every tool that respects them.
- **Every change is one History step.** Drawing a marquee, inverting, feathering, loading a stored
  selection, and painting a Quick Mask stroke each push exactly one undoable entry.
- **`null` and "empty" are different states.** No selection at all (`null`) means tools are
  unrestricted. An *empty* selection — every pixel at 0 — means tools are clipped to nothing. See
  [What can go wrong](#what-can-go-wrong).

## Where the controls live

| Surface | What it gives you |
| --- | --- |
| **Select** menu | All, None, Reselect, Invert, Luminosity, Color Range…, Subject, Background, Sky…, Select Object… (agentic builds), Replace Background…, Transform Selection, Refine Edge…, Feather…, Grow…, Shrink…, Border…, Smooth…, Alpha to Selection, Toggle Quick Mask, Save Selection…, Load Selection…, Manage Saved Selections…, Delete Saved Selection… |
| Toolbar | Marquee (**M**), Lasso (**L**), Magnetic Lasso (**Shift+W**), Magic Wand (**W**), Quick Selection (**Q**) |
| Tool options bar | Combine mode, per-tool shape/mode/threshold/feather and feather controls |
| Status bar | The size of the selection; its tooltip has the rest |
| On-canvas selection bar (Pro) | The size and feather, then the steps for a selection: fill, mask, copy, crop, feather, modify, invert, deselect |
| Search Commands (**Cmd/Ctrl+K**) | Every Select-menu command by name — search `feather`, `grow`, `shrink`, `border`, `color range`, `quick mask`, `save selection`, `alpha to selection`, `crop to selection` |
| Layer menu | Turn layer bounds, text outlines, or vector paths into a selection (layer alpha lives in the Select menu) |

In **Essentials**, only the Marquee sits directly on the toolbar; Lasso, Magnetic Lasso, Magic
Wand, and Quick Selection live behind the **More tools** menu at the bottom of the toolbar (their keyboard shortcuts
still work). In **Pro**, all five are on the toolbar; Lasso shares its button with Magnetic Lasso, and
Magic Wand with Quick Selection, so hold the button to see the other. The selection bar is drawn at the
bottom of the canvas in Pro; in Essentials the next-steps strip offers the same kind of steps.

## Local Subject, Background, and Sky selection

The **Select** menu also offers **Subject**, **Background**, **Replace Background…**, and **Sky…**. Each opens a local review dialog: the bundled model runs on the current device, the source image never leaves the browser, and no selection or layer changes until you inspect the preview (**Replace Background…** live-previews choices on the canvas before **Keep**) and confirm (**Use Selection** for selection commands). Transparent pixels are previewed over a checkerboard so the boundary remains understandable even where the source has alpha.

The resulting mask is an ordinary document selection. You can refine it with the tools and commands in this chapter, and Undo removes its single History step. When the outline is doubtful, as with a white product on white, the review says so: look at the edge before you use it, or choose **Mend Cut-Out**. There **Add** and **Take Away** stop at the edge of the thing your stroke lies on; **F** turns that off. **Sky** is labeled **Sky (Experimental)** in the review dialog because it is a top-edge local estimate rather than a separate model class; inspect it especially carefully around buildings, water, and bright foreground objects. Cancel, Escape, a changed document, or a recreated canvas discards the temporary proposal without changing the selection.

After reviewing a **Subject** selection, **Remove Background…** is available as a separate confirmation. It creates the existing reversible **Add Mask from Selection** layer-mask History step on the current unlocked pixel layer; it does not delete source pixels. The second confirmation is intentionally invalidated if the document, selection, active layer, or canvas changes. Use **Undo** to remove the mask, or edit the mask normally in the Layers panel.

## The selection tools

All four selection tools share the **Selection mode** toggle and, except for the wand, share the
**Feather** field. Marquee, Lasso, and Magnetic Lasso always antialias their outline; only the
wand (**Smooth edge**) and Color Range (Smooth / Hard) expose an edge choice.

### Marquee — rectangles and ellipses (M)

1. Press **M** or choose Marquee from the toolbar.
2. Set **Rectangle** or **Ellipse** in the tool options.
3. Drag on the canvas. Release to commit.

Modifiers while dragging:

- **Shift** constrains to a square (or circle). It overrides the ratio preset.
- **Alt/Option** draws from the center instead of from the corner.
- **Space** moves the outline while you keep the button down; let go to carry on drawing. Lasso does the same.

Drag inside a finished selection to move its outline; the readout beside the pointer gives its new x and y.
One that reaches every edge, as after **Select All**, has no room to move, so the drag draws a new one.
To move the pixels in it, drag with the **Move** tool instead. **Option/Alt** moves a copy, the arrow keys move by 1 px
(**Shift**: 10 px), and Escape during the drag puts them back.

Ratio presets are **Free**, **Square**, **4:3**, **3:4**, **3:2**, **2:3**, **4:5**, **16:9**, and **9:16**. They only apply in
**Drag** style.

**Fixed size** style (the **Drag / Fixed size** toggle) replaces dragging with placement: set **Width** and
**Height** (1–16384 px each, default 200 × 200), then click to drop a rectangle of exactly that size,
clamped inside the canvas. You can keep dragging to reposition the same-size box before releasing.

You can start a marquee or a freehand lasso beside the photo to reach its very edge.
The rectangle is clamped to the document on release, and a box smaller than 1 × 1 px commits
nothing. History records `Marquee select`.

**Exact size…** in the Marquee options opens Exact Size Selection, which lets you enter document-space X, Y, Width and
Height for a rectangle or ellipse, with combine mode and feather. Current selection bounds can
seed a new shape; they do not reconstruct an irregular selection. Invalid or out-of-document
geometry stays visible for correction. Opening and canceling make no selection change.

Apply uses the same native selection operations and creates one History step. A changed document,
selection, editing session or departed review requires reopening. The action is document-wide,
including when the active layer is locked. If publication cannot be confirmed, inspect the canvas
and History before making another selection.

### Lasso — freehand and polygon (L)

The **Freehand / Polygon / Circle** toggle chooses the mode.

- **Freehand**: drag to trace an outline. Releasing closes it. Fewer than three points commits nothing.
- **Polygon**: click to place each corner. **Enter** closes the shape once it has three corners; a double-click on
  the canvas also closes it once at least three points exist. Hold **Shift** to snap the next edge to 45°.
  **Backspace** or **Undo** (**Cmd+Z** / **Ctrl+Z**) removes the last corner and **Redo** puts it back; an edit
  you made after that corner goes first; **Esc** abandons the in-progress polygon.
- **Circle**: draw a ring around an object; its edge is matched on this device and you review it before
  it becomes a selection.

Freehand and Polygon rasterize the resulting outline with an even-odd fill and 4× antialiasing, then apply the
**Feather** radius. History records `Lasso select` or `Polygon lasso select`.

### Magnetic Lasso — edge-following boundary (Shift+W)

The Magnetic Lasso is GIMP's Intelligent Scissors. Between two anchors it follows the strongest edge
rather than a straight line.

1. Press **Shift+W**.
2. Click to drop the first anchor.
3. Move the pointer. A live dotted segment previews the edge-following path.
4. Click to freeze that segment and drop the next anchor.
5. **Enter**, a double-click, or a click near the first anchor closes the boundary and commits it.
   **Enter** keeps the live segment up to the pointer.

Keys during the trace: **Backspace** or **Delete** removes the last anchor (and abandons the trace
when only one anchor is left); **Esc** abandons the whole trace.

Tool options:

- **Contrast** (0–100, default 50) — the edge-contrast weight. Raise it to make faint edges attract the
  path more strongly.
- **All layers / This layer** — whether edges are found in the visible merged composite (default) or in the
  active layer alone.

The dotted live segment is a preview only: nothing enters the selection or History until the
boundary closes. The path solver works in a window around the current anchor and pointer. If that
window would exceed 1,500,000 pixels — which happens when you move very far from the last anchor —
the preview turns into a dashed gray straight line for that span. Drop an anchor closer in and edge
snapping resumes. History records `Magnetic lasso select`.

### Magic Wand — select by color similarity (W)

Click a pixel; the wand selects pixels close enough to it.

Tool options:

| Control | Range / values | Default | Meaning |
| --- | --- | --- | --- |
| **Threshold** | 0–255 | 15 | How different a pixel may be from the clicked one and still be selected |
| **Select by** | Composite, Red, Green, Blue, Transparency, Hue, Saturation, Brightness | Composite | Which quantity is compared |
| **Touching / Everywhere** | — | Touching | Limit to pixels connected to the click point, or match everywhere in the sampled source |
| **Edges / Edges and corners** | — | Edges | Connectivity (the More caption reads **Touching by**), shown only in **Touching** mode; Edges and corners also treats diagonal neighbors as connected |
| **All layers / This layer** | — | This layer | Compare against the visible merged composite, or against the active layer only |
| **Smooth edge** (pressed or not) | — | Pressed | Antialias the matched edge; release it to keep the edge hard |
| **Feather** | 0–256 | 0 | Feather radius applied after matching |
| **Preview** (pressed or not) | — | Pressed | Show a provisional outline under the pointer |

`Composite` compares the largest of the red, green, and blue differences (a Chebyshev distance).
`H`, `S`, and `V` compare hue, saturation, or value; hue treats a gray pixel and a colored pixel as
maximally different rather than wrapping around an undefined hue.

With **Preview** on, hovering the canvas draws a lower-emphasis blue outline of what a click would
select, without touching the selection or History. The preview recomputes when you change
threshold, criterion, connectivity, sample source, edge, or feather. After hovering a seed, dragging
the **Threshold** readout keeps that seed's outline visible during the scrub and hides it on release until
the pointer returns to the canvas. **Esc** clears the preview; so does leaving the canvas or
switching tools.

History records `Magic wand select`.

### Quick Selection — paint over something to select it (Q)

Paint over the thing you want. The outline grows out from the brush to the edges of what is under it, live while
you drag, and settles on those edges at full size when you let go. It all runs on this device, with nothing to download.

- With a selection already there, a stroke adds to it. Hold **Alt/Option**, or choose **Subtract** in the options bar,
  to paint something out. Hold **Shift** to add while **Subtract** is chosen.
- **[** and **]** change the brush size, and so does **Size** in the options bar (5–1000 px, 60 to start). The size is
  this tool's own, so your paint brush keeps its size.
- **All layers / This layer** (All layers to start) chooses whose edges it follows.
- A larger brush reaches further past its ring. Over an even area it stops a little way beyond the ring, so paint
  on to take more.
- A crisp edge gets a crisp outline. A soft one, such as hair or a blurred background, keeps some of its softness.
- **Esc** drops the stroke. Each stroke is one History step, `Quick selection`.

## Selection algebra: New, Add, Subtract, Intersect

The **Selection mode** toggle in the tool options bar decides how a new shape combines with what is
already selected. The four buttons are labeled **New**, **Add**, **Subtract**, and **Intersect**.

| Mode | Internal name | Per-pixel rule | Tooltip |
| --- | --- | --- | --- |
| New | `replace` | new value | "Replace the current selection" |
| Add | `add` | `clamp01(current + new)` | "Add to the current selection, or hold Shift" |
| Subtract | `subtract` | `clamp01(current − new)` | "Take away from the current selection, or hold Alt/Option" |
| Intersect | `intersect` | `min(current, new)` | "Keep only the overlap, or hold Shift+Alt/Option" |

Because the arithmetic runs on fractional coverage, the modes behave sensibly on soft edges: adding
two 50% areas gives 100%, subtracting a 30% area from a 100% area leaves 70%, and intersecting takes
the lower of the two.

When there is no current selection, every mode behaves like **New** in the selection tools and in **Subject** and
**Background**.

The same four modes appear, with fuller labels, in three other places:

- The **Color Range** dialog's **Combine** row (**New / Add / Subtract / Intersect**).
- The **Load Selection** dialog's **Combine** row (**New / Add / Subtract / Intersect**).
- The Layer menu's to-selection commands, as separate items ("Add Text to Selection", "Subtract
  Layer Bounds from Selection", and so on).

The mode stays where you leave it until you change it. With a selection already on the photo, holding
**Shift** adds, **Alt/Option** subtracts and both together intersect, for that one drag or click. The mode is set
by the first click of a Polygon or Magnetic Lasso trace; keys pressed later in the trace do not change it.
The mode buttons and the pointer show the mode in force while the keys are down.

## Feather and antialiasing

Two different softenings are in play.

**Antialiasing** is edge coverage from geometry. Marquee and lasso shapes are sampled at four
sub-positions per pixel, so a diagonal or curved edge lands on partial coverage automatically. There
is no toggle for this. The wand and Color Range instead expose a smooth-or-hard edge choice (the wand's **Smooth edge** button), because their edge
comes from a color comparison rather than from geometry.

**Feather** is a Gaussian blur of the mask. The **Feather** field (0–256 px, default 0) applies it at the
moment a marquee, lasso, magnetic-lasso, or wand selection is committed. Internally the radius is
converted to a Gaussian sigma of `radius / 3.5`, and the blur is edge-locked: coverage is clamped at
the canvas border rather than fading into it, so a feathered selection that touches the edge of the
image stays solid there.

The feather radius is remembered on the selection itself. That is what the status bar and HUD report
as `feather N px`, and what a stored selection carries when you save it.

## The Select menu

### All, None, Reselect, Invert

| Command | Shortcut | Effect |
| --- | --- | --- |
| **Select ▸ All** | **Cmd/Ctrl+A** | Sets every pixel to fully selected. History: `Select all` |
| **Select ▸ None** | **Cmd/Ctrl+D** | Clears the selection entirely (back to unrestricted). History: `Select none` |
| **Select ▸ Reselect** | **Shift+Cmd/Ctrl+D** | Brings back the last selection you let go of, exactly as it was. History: `Reselect` |
| **Select ▸ Invert** | **Shift+Cmd/Ctrl+I** | Replaces each value with `1 − value`. History: `Invert selection` |

All four are disabled without an open document, and **Invert** is off while nothing is selected. **Reselect** is
on while nothing is selected and the last selection you dropped in this document still fits it; one is kept,
until you close or reload the app. The
shortcuts are ignored while a text field has focus.

Inverting a full **Select All** produces an *empty* selection. A plain click with Marquee or Lasso lets it go. See [What can go wrong](#what-can-go-wrong).

### Transform Selection

Puts a box around the outline so you can place it by hand. Only the selection changes, never the photo.

- Drag inside the box to move it, a handle to scale it, and outside the box to turn it.
- While scaling, **Shift** keeps the proportions and **Alt/Option** scales from the center. While turning, **Shift**
  holds to steps of 15°. While moving, **Shift** keeps to one axis.
- The arrow keys move the box 1 px, or 10 px with **Shift**. **Cmd/Ctrl+Z** closes the box,
  unless you edited the photo after you last changed it: then that edit goes first.
- **W**, **H** and **Angle** in the bar take typed numbers, in pixels and degrees. The box keeps its center.
- **Enter**, a double-click inside or **Apply** commits one History step, `Transform selection`. **Esc** or
  **Cancel** leaves the selection as it was, and so does changing tools.

Soft edges stay soft. Whatever lands outside the photo is cut off when you apply, and a box that is wholly off
the photo cannot be applied.

### Feather…, Grow…, Shrink…, Border…

These four open **Refine Selection**, a small nonmodal panel beside the canvas. Choose an adjustment
and a **Radius** (0–1024; the slider covers the first 100 px, and larger values are typed). The panel remembers each adjustment's radius during this visit. Editing
the radius does not change the selection. **View** shows the expected result on the canvas as **Marching Ants**,
**Overlay**, **On Black**, **On White** or **Black and White**. **Expected size and position** gives
its bounds. For example, Grow 8 px on a 240 × 180 px selection at
x 100, y 60 reads:

```
256 × 196 px at x 92, y 52
```

Feather and Border show the outer guide (`Outer guide 260 × 200 px at x 90, y 50`), and an
adjustment that changes nothing reads `Unchanged`.

Defaults are 12 px for Feather, 8 px for Grow, 8 px for Shrink, and 6 px for Border. Press **Apply to Selection**
to commit as one History step (`Feather selection`, `Grow selection`, `Shrink selection`,
`Border selection`). The panel stays open so you can inspect the result and apply another adjustment;
**Repeat** previews the same one again. **Done** closes the panel and keeps the edits; use Undo to reverse them. **Save Selection…** opens the existing naming
review for the current result. An empty selection cannot be saved.

Saving the selection, painting, renaming a layer or opening Ask leaves the panel as it is. If the
selection itself changes, by Undo or by another selection command, the panel says so and keeps its
settings; choose **Review Current Selection** to go on with the new one. An unconfirmed adjustment is never repeated automatically. If the optional panel
cannot load, **Use Compact Adjustment** opens the installed fallback with the same review controls.

All four are disabled unless a selection exists; from Search Commands the disabled reason reads
"Make a selection first". In the palette they are titled simply **Feather**, **Grow**, **Shrink**,
and **Border**.

What each one does to the mask:

- **Feather** — the same edge-locked Gaussian described above, and it records the radius as the
  selection's feather value.
- **Grow** — a separable maximum filter over a square of the given integer radius. Coverage spreads
  outward; area outside the canvas counts as unselected.
- **Shrink** — a separable minimum filter over the same square, but edge-locked: area outside the
  canvas counts as *selected*, so a selection that runs off the edge of the image is not eaten back
  from that edge.
- **Border** — grow minus shrink at the same radius, clamped to 0–1, then softened by the same
  edge-locked Gaussian at that radius. The result is a soft band roughly `2 × radius` wide
  straddling the old edge, and the band carries that radius as its feather value.

For hair or fur, open **Refine Edge** and press **Hair Brush**. Paint over the hair, from the part that is already
selected to just past the tips. The strands come out where you painted, and the rest of the edge stays as it is. `[` and `]`
change the size of the brush, which starts at a size that suits the photo. Option-paint (Alt on Windows) puts the edge back, and Undo takes back one stroke at a time.
**Apply to Selection** or Enter keeps the result.

The brush tells hair from background by their colors beside the paint, so it works best where the two differ. Where they
look alike, take the wrong part back with Option.

Grow, Shrink, and Border round the radius to a whole number of pixels. **Apply to Selection** needs a radius above 0; at 0 the panel says
*Enter a radius above 0 px.*

### Alpha to Selection

**Select ▸ Alpha to Selection** turns the active raster layer's alpha channel into the selection:
opaque pixels become fully selected, transparent pixels unselected, partially transparent pixels
partially selected. The layer's transform is respected, so a moved, scaled, or rotated layer
contributes its alpha at its document position.

It requires an active **raster** layer. Groups and adjustment layers have no stored alpha of their
own, so the item is disabled with "Select a pixel layer before selecting its alpha". Two runtime
refusals are reported as toasts rather than silence:

- "This layer has no opaque pixels to select."
- "Alpha to Selection is unavailable for this layer."

History records `Alpha to selection`.

**Mask to Selection** and **Luminosity** refuse an empty result rather than committing it. A fully
black layer mask, a layer with no light pixels, or a layer that falls entirely outside the canvas
each leave your current selection and your History untouched and say so:

- "This layer mask is fully black — there is nothing to select."
- "This layer has no light pixels to select."

Each also has its own unavailable sentence for a layer that cannot supply the source at all, rather
than the generic *unavailable* every grayed command used to share.

### Color Range…

**Select ▸ Color Range…** selects every matching pixel in the merged image, not just the region
around a click. Its palette title is **Color Range**; its command id is
`editor.select.color-range`.

It selects every pixel close to the reference color, across all visible layers, which the line under the
title names.

Click the photo to pick the reference color. For a surface with several shades, **Shift-click** to add another color
and **Alt/Option-click** to take one away, or use the plus and minus buttons beside **Reference**. Up to eight
colors can follow the first; each shows as a swatch, and a click on a swatch removes that color again. All of them
share the same **Threshold**.

| Field | Range / values | Seeded from |
| --- | --- | --- |
| **Reference** | a color swatch (`#rrggbb`) | the current foreground color |
| **Select by** | Composite, Red, Green, Blue, Transparency, Hue, Saturation, Brightness | the wand's **Select by** |
| **Combine** | New, Add, Subtract, Intersect | the current selection mode |
| **Threshold** | 0–255 (slider and field) | the wand's **Threshold** |
| **Feather** | 0–256 px (slider and field) | the tool options **Feather** |
| **Edge** | Smooth / Hard | the wand's **Smooth edge** |

Opening the dialog copies those current tool settings as starting values; changing them in the
dialog does not write back to the tool options.

With no document open, **Select Colors** is disabled and the line "Open a photo first" says why.

While the dialog is open the canvas previews the match as a blue outline, recomputed about 150 ms
after you stop changing a control. The preview is presentation only — `document.selection` and
History move exactly once, when you press **Select Colors**. If no pixels match, it says so and changes
nothing.

Color Range samples the merged composite once when the dialog opens and reuses those pixels for the
rest of the dialog session. If the document changes underneath (for example from another window or
an automation run), close and reopen the dialog to resample.

## Quick Mask

**Select ▸ Quick Mask** (**Shift+Q**) turns the selection into an image you paint instead of
an outline you drag. The menu item carries a checkmark while it is on. It needs an open document;
the shortcut does nothing in the Project Hub.

While Quick Mask is on:

- The **unselected** area is tinted red at 50% opacity. Alpha per pixel is `0.5 × (1 − coverage)`, so
  a feathered edge reads as a soft red ramp and a fully selected area is untinted. The pasteboard
  outside the canvas is never tinted.
- With Brush, Pencil or Eraser in hand, the color swatches in the options bar change the tint to yellow, green or blue, for a red subject. The choice is
  remembered, and a layer mask's Overlay view uses it too.
- Marching ants for the committed selection are not drawn — the tint replaces them. Wand and Color
  Range *previews* still draw their outlines.
- **Brush**, **Pencil**, and **Eraser** paint the selection mask instead of any layer:
  - White paints selection in and black paints it out. The swatches are pure white and black while Quick Mask is
    on, starting with white, and your painting colors come back when you leave. **Select** and **Remove** in the
    options bar, or **X**, switch between them. Lower **Opacity** or **Flow** paints partial coverage.
  - The eraser always removes coverage, whichever color is in front.
  - Brush size, hardness, opacity, flow, spacing, smoothing, and custom brush tips all apply.
  - The stroke is not clipped by the selection it is editing, and it works even when the active
    layer is locked, is a group, or does not exist.
  - Symmetry mirroring is not applied to Quick Mask strokes.
- Each completed stroke commits one History entry, `Quick mask paint`. A stroke that painted nothing
  commits nothing. A stroke that removes the last of the coverage clears the selection, exactly like
  **Select ▸ None**.
- The other pixel tools — Bucket, Gradient, Clone, Healing Brush, Dodge/Burn, Sponge, Blur/Sharpen,
  Smudge, and Liquify — refuse to act. The first refusal in each Quick Mask session shows the toast:
  "Quick mask is on: brush, pencil, and eraser paint the selection mask. Leave quick mask (Shift+Q)
  to use this tool."
- The Status Bar hint and the tool-rail tooltip say where the stroke lands for as long as the mode
  is on, not only on the first refusal. For **Brush**, **Pencil** and **Eraser** they read *Drag to
  paint the selection mask; Shift+Q leaves quick mask.* rather than describing a stroke onto pixels;
  for the nine paused tools they carry the refusal sentence above. Every other tool's hint is
  unchanged. The status bar also names Quick Mask on its left for as long as it is on.

Entering and leaving Quick Mask converts nothing and pushes no History entry: the selection already
*is* the mask you were painting, fractional coverage included. The mode is per session and is never
saved with the document.

Destructive pixel commands — **Delete**, foreground/background fill (**Alt+Backspace** /
**Cmd/Ctrl+Backspace**), **Cut Pixels** (**Cmd/Ctrl+X**), **Content-Aware Fill**, **Smooth Fill**,
**Remove Red-eye**, baked **Image** photo actions, and **Match Color** — are refused aloud while
Quick Mask is on so they cannot mutate layer pixels under the red overlay. To reshape the mask
itself use **Select ▸ Refine Edge…**, **Feather…**, **Grow…**, **Shrink…**, **Border…**, or **Smooth…**.

The tint raster is capped at 4,000,000 screen pixels and is nearest-sampled above that, so a very
large document cannot make the overlay allocate a document-resolution buffer.

## Saved selections

Three Select-menu commands manage a per-document parking lot of named selections. They open one
dialog in three modes.

### Save Selection…

Enter a **Name** and press **Save**. An empty name is auto-numbered `Selection 1`, `Selection 2`, and
so on, skipping names already taken. Saving under a name that already exists replaces that entry
rather than adding a duplicate.

The dialog says so before it happens. It lists what the document already has, with the count against
the eight-per-document cap; it names the slot a repeated name would replace and calls the action
**Replace** rather than **Save**; and it names the auto-number an empty field will take. Stored
selections are reversible document edits: Save, Replace, Rename and Delete each mark the document unsaved
and add one History entry. Undo restores the previous stored records. **Load**
opens with the keyboard on **Load Selection**, so Enter loads the selection shown; **Delete** opens on the
**Source** picker.

The item is disabled without a selection ("Make a selection before saving it").

Refusals are shown inside the dialog:

- "Only 8 selections can be stored per document. Delete one before saving another."
- A storage-limit refusal explains that live records and their retained Undo history share the
  session limit. Clear unneeded History or close photos before trying again.
- "Open or create a document before saving a selection."
- "Make a selection before saving it."

The dialog belongs to the document and stored-record list present when you opened it. If either
changes, reopen the dialog to review the current source. Refusal preserves the input; an unconfirmed
change asks you to inspect stored selections and History before trying again.

### Load Selection…

Pick a stored entry from **Source**, choose a **Combine** mode (**New**, **Add**, **Subtract**,
**Intersect**), optionally tick **Invert the stored selection first**, and choose **Load Selection**.
The dialog closes and the selection is on the photo. Loading is one Undo step; changing a chooser or
the Invert box does not preview or apply anything.
History records `Load saved selection`, `Add saved selection`, `Subtract saved selection`, or
`Intersect saved selection`, with `(inverted)` appended when the box is ticked.

You can go to another app and come back: the list is read again by itself and keeps your choices. If
the entry you chose is gone, the dialog says so and waits for you to choose another. If another photo is
open by then, **Show Saved Selections** lists that photo's entries. A refused load keeps the dialog open and says why. If the dialog cannot
load its picture view, **Use Simple Form** opens a plain form that loads and closes the same way.

**Source** lists each entry by name and size. **Details** adds the slot address: "Automation steps
address this as slot 3. Deleting an earlier stored selection renumbers the ones after it."

If nothing is stored yet the dialog says only: "No selections are stored for this document yet.
Make a selection, then use Select → Save Selection…." It shows no Source, Combine or Invert
controls and no Load Selection; **Close** is its one button.

Load refusals:

- "That stored selection no longer covers any pixels in this document."
- "That stored selection is no longer available."

### Manage Saved Selections…

Use **Select → Manage Saved Selections…** to rename or delete stored entries in one continuing
review. The inventory shows each slot, name and coverage summary. Rename changes only the name;
identity, slot, coverage and bounds stay intact, and Undo restores the prior name. An unchanged
normalized name creates no History entry. Empty or colliding names are refused.

**Review Delete…** shows the exact entry and warns that later entries move down one slot, including
slots addressed by older Automation and Agent Run requests. **Delete This Selection** removes it with one
Undo step; **Keep Selection** returns to the review. The active selection is unchanged. A confirmed
edit renews the review for the next action. If you go to another app and come back, the list is read
again by itself; a name you were typing stays, and the dialog says when the saved selections changed
meanwhile. When another photo is open by then, or a change could not be confirmed, **Show Saved
Selections** shows the current list first. **Done** closes management.

### Delete Saved Selection…

Pick an entry and press **Delete**. Undo restores the stored record; the current selection is
unaffected. The command keeps its existing destructive confirmation classification for automation.

### How storage works, and its limits

A live selection is 4 bytes per document pixel, which is far too large to keep several copies of. A
*stored* selection is therefore cropped to its bounds, quantized to 8 bits per pixel, and run-length
encoded when that is smaller than the raw bytes. Bounds, feather radius, and the document dimensions
survive exactly; only the 8-bit quantization is lossy.

| Limit | Value |
| --- | --- |
| Stored selections per document | 8 |
| Bytes per stored selection | 32 MiB |
| Bytes per document, all stored selections | 64 MiB |
| Retained document keys, including replay-owned keys | 24 |
| Session compressed allocations, including Undo/Redo | 256 MiB |
| Name length | 64 characters |

Loading places the stored rectangle back at its recorded origin and clips it to the current canvas
rather than rescaling it, so a stored selection still lines up after a canvas resize. A record that
lands entirely outside the current canvas reports the "no longer covers any pixels" message.

Stored selections are written into `.gimpshop` project archives alongside the document's own live
selection, so they survive save and reopen. An archive written before stored selections existed
loads with none, and an individual unusable row is dropped rather than failing the whole document.
Opening admits the complete decoded record set. If it cannot fit alongside current documents and
retained History, opening refuses instead of silently dropping capacity-exceeding records. Open
documents and records needed for Undo are protected from cache pruning. Permanently retiring
History releases its saved-selection reservations; ordinary Undo keeps them for Redo.

Save Project captures the exact stored-record list together with the document. New recovery
copies also preserve the complete named collection, including parked tabs. Older copies
may omit it. Invalid or over-capacity recovery records refuse restoration and keep the copy
available. Recovery counts each serialized coverage record against its limits, even when native
records share memory. Library tile snapshots still omit named selections; use a `.gimpshop` file
for a deliberate portable save.

## Building selections from layers

The Layer menu turns existing layer content into a selection. Layer bounds and text also have Add,
Subtract, and Intersect variants; vector paths and layer alpha ship the plain command only. Each is
one History step.

- **Layer ▸ Selection ▸ Layer Bounds to Selection** (plus **Add Layer Bounds to Selection**,
  **Subtract Layer Bounds from Selection**, **Intersect Layer Bounds with Selection**) — the
  selected non-group layer's document footprint as a rectangle.
- **Layer ▸ Specialist Tools ▸ Text ▸ Text to Selection** (Pro menu; Search Commands in Essentials — plus **Add Text to Selection**, **Subtract Text from
  Selection**, **Intersect Text with Selection**) — the rendered type's alpha. It works on locked
  layers.
- **Layer ▸ Specialist Tools ▸ Vector ▸ Vector Path to Selection** (Pro menu; Search Commands in Essentials) — a shape or path layer's rendered coverage. It
  replaces the selection; there is no Add, Subtract, or Intersect variant. It also works on locked
  layers.
- **Select ▸ Alpha to Selection** — described above.

The Subtract and Intersect variants require an existing selection; without one they are disabled
with a reason such as "Make a selection before intersecting layer bounds with it".

## Paste a picture into a selection

**Edit ▸ Paste Into Selection** (`Alt+Shift+Cmd/Ctrl+V`) puts a copied picture inside an area, such as a new view in a window.

1. Select the area.
2. Copy a picture, here or in another app, and choose **Paste Into Selection**.
3. Drag the picture with the Move tool. The area stays where it is, because the mask is not linked to the picture.

The picture arrives as a new layer with the selection as its mask, in one Undo step, and the selection is gone.

## What a selection affects

- **Painting.** Brush, pencil, eraser, and the retouch tools multiply their per-pixel coverage by
  the selection value at that document pixel, so a feathered selection produces a feathered stroke
  boundary. Paint and fill respect the active selection where the operation supports it.
- **Adjustments and filters.** One added while something is selected changes only that area and keeps
  it after the selection changes. See
  [An adjustment keeps the area it was made in](adjustments.md#an-adjustment-keeps-the-area-it-was-made-in).
- **Cut.** **Cmd/Ctrl+X** cuts the selected pixels of the active unlocked raster layer to the
  clipboard. With no selected pixels on that layer it reports "No selected pixels on the active
  layer."; with no suitable layer, "Select an unlocked pixel layer to cut pixels."
- **Content-Aware Fill** and **Smooth Fill** (Edit menu) both require an unlocked raster
  layer *and* a selection, and both need surrounding pixels outside the selection to sample from.
- **Image ▸ Crop to Selection** crops the canvas to the selection's bounding rectangle. It asks for
  confirmation first, naming the old and new sizes and stating that layer pixels and masks stay intact. Layer
  positions, guides and selection coverage shift into the cropped canvas. One Undo brings it back.
- **Layer ▸ Masks ▸ Reveal Selection** (or **Hide Selection**) turns the selection into a layer mask, which is the
  reversible way to hide part of a layer instead of deleting it.
- **Layer geometry commands** — Center Layer in Selection, Align Layer to Selection …, Snap Layer to
  Selection …, Fit Layer to Selection, Fill Layer to Selection, Crop Layer to Selection, Fit Text to
  Selection — use the selection bounds as their target rectangle.
- **View ▸ Fit Selection** frames the selection bounds in the viewport without changing the
  selection.

## Reading the current selection

The **status bar** shows the size, for example `240 × 180 px`. Its tooltip adds the origin, the feather
and the share of the canvas. That percentage is the bounding box's share of the canvas, not the
selected area's — for a wand pick or a lasso the two differ, and **Edit ▸ Share Details ▸ Copy Selection Status** reports the weighted coverage.

In Pro, the **on-canvas selection bar** appears whenever something is selected. It shows the size and any
feather beside these steps: **Fit selection in view**, **Content-Aware Fill**, a mask from the selection,
**Copy selected area**, crop, feather, the **Modify Selection** menu, **Invert selection**
(**Shift+Cmd/Ctrl+I**) and **Deselect** (**Cmd/Ctrl+D**).

**Edit ▸ Share Details ▸ Copy Selection Status**, or the
palette search `selection bounds handoff`, puts a plain-text block on the clipboard:

```
Selection: active
Canvas: 4000 × 3000 px
Bounds: x 100, y 60, 240 × 180 px
Feather: 4 px
Coverage: 38214 px weighted (0.3%)
```

"Weighted" coverage is the sum of the fractional values, so a half-selected region contributes half
its pixel count. On success the toast reads "Copied selection status"; with no selection, "Make a
selection before copying selection status".

The outline runs where coverage crosses one half. A selection that never reaches it, such as one light Quick Mask
stroke, is active with no outline, and the HUD says "less than half selected, so no outline".

The **marching ants** outline is extracted once per mask, viewport, and canvas-size change, then
animated. Above a fixed complexity budget the app switches to a faithful, visible-resolution raster
boundary (capped at 4,000,000 screen pixels) rather than drawing an unbounded path or misrepresenting
a scattered mask as its bounding rectangle. At zooms below 100% a screen pixel stays lit when any
selected document pixel falls under it, so a sparse selection does not silently collapse into a box.

In the **History** panel, selection steps carry the `Selection` kind filter — click it to show only
`Marquee select`, `Magic wand select`, `Invert selection`, `Feather selection`, and their siblings.
History rows also carry composite thumbnails: hovering a row, or focusing it from the keyboard,
scrubs that past state onto the canvas as a preview without committing anything, which is a quick way
to confirm which step introduced the selection you want back.

## Persistence

- The active selection and all stored selections are written into `.gimpshop` project archives and
  restored on open.
- Switching document tabs preserves each document's own selection along with its pixels, layers, and
  History.
- Quick Mask is a session-only view mode. It is never written to a project or restored on reload.
- Tool options (combine mode, feather radius, wand threshold, and the rest) are workspace state, not
  document state.
- Stored selections live in browser memory and in saved project files. Browser storage can still be
  cleared outside the app; see `docs/CAPABILITY_MATRIX.md` for the storage boundary.

## What automation may and may not do

This section describes a boundary, not a feature you need to use.

The older reviewed-run selection workflow is retired. Ask and the retained editor commands use their own checked boundaries; see [Ask](ask.md).

The same Color Range command is also reachable headlessly through `run-editor-command` with the full
`editor.select.color-range` parameter set. It commits through exactly the same maths as the dialog,
and refuses with a code when there is no document ("Color Range needs an open document.") or no rendered canvas ("Color Range needs a rendered document to
sample."). Unlike the dialog, a color that matches nothing gives an empty selection.

## What can go wrong

**"I inverted and now nothing paints."** Inverting a full **Select All** leaves an *empty* selection:
every pixel at 0, so edits change nothing. The note at the bottom of the canvas says so. Click the photo
with Marquee or Lasso, or press **Cmd/Ctrl+D** (**Select ▸ None**), to clear it.

**The Magic Wand does nothing when I click.** The wand needs an active, unlocked **raster** layer,
even in **Merged** mode. If the active layer is a group, an adjustment layer, or locked, the click is
ignored without a message. Select a raster layer and unlock it.

**"Color Range needs a rendered document to sample."** The dialog could not read a composite —
usually because there is no rendered canvas yet. Close the dialog, let the document draw, and try
again.

**“No pixels match. Raise Threshold or pick another color.”** Color Range matched nothing, so it
kept your selection and left the dialog open. Raise **Threshold**, pick another **Reference**, or change **Select by** — matching on `Composite` at a low
threshold is strict.

**A paint tool does nothing and shows a red canvas.** Quick Mask is on. The toast "Quick mask is on:
brush, pencil, and eraser paint the selection mask. Leave quick mask (Shift+Q) to use this tool."
appears once per Quick Mask session. Press **Shift+Q** to leave.

**"Only 8 selections can be stored per document. Delete one before saving another."** The parking lot
is deliberately small. Use **Select ▸ Delete Saved Selection…** to free a slot, or overwrite an
existing entry by saving under its exact name.

**"Stored selections and their Undo history would exceed the selection storage limits. Clear unneeded
History or close photos before trying again."** The encoded coverage exceeded 32 MiB for one entry, or
the document's stored selections would exceed 64 MiB in total. Shrink the selection, or delete a
stored one.

**"That stored selection no longer covers any pixels in this document."** The stored rectangle was
placed at its recorded origin and fell entirely outside the current canvas — usually after a crop or
canvas resize. The record is still there; it simply cannot be expressed in this canvas.

**"Alpha to Selection is unavailable for this layer." / "This layer has no opaque pixels to select."** The first means the compositor could not read the layer's tiles; the second means the
layer really is fully transparent. Neither changes the current selection.

**The magnetic path went straight instead of following the edge.** The solver window exceeded its
1,500,000-pixel budget, which happens when the pointer is very far from the last anchor. Drop an
anchor closer in; snapping resumes on the next segment.

**A marquee drag committed nothing.** The rectangle was smaller than 1 × 1 px after clamping to the
canvas. **Esc** also cancels a drag in progress.

**A lasso committed nothing.** Freehand and polygon both need at least three points.

## Quick reference

| Action | Shortcut |
| --- | --- |
| Marquee | **M** |
| Lasso | **L** |
| Magnetic Lasso | **Shift+W** |
| Magic Wand | **W** |
| Quick Selection | **Q** |
| Quick Selection brush size | **[** / **]** |
| Select all | **Cmd/Ctrl+A** |
| Deselect | **Cmd/Ctrl+D** |
| Bring back the last selection | **Shift+Cmd/Ctrl+D** |
| Invert selection | **Shift+Cmd/Ctrl+I** |
| Toggle Quick Mask | **Shift+Q** |
| Mask or pixel alpha to selection (without switching layer) | **Cmd/Ctrl-click** the mask or pixel thumbnail |
| Add / subtract / intersect mask or alpha selection | **Cmd/Ctrl+Shift / Cmd/Ctrl+Alt / Cmd/Ctrl+Shift+Alt-click** |
| Cut selected pixels | **Cmd/Ctrl+X** |
| Move selected pixels to a new layer | **Shift+Cmd/Ctrl+J** |
| Show or hide the selection outline | **Ctrl+H**, on a Mac too |
| Feather | **Shift+F6** |
| Refine Edge | **Alt+Cmd/Ctrl+R** |
| Close polygon lasso / magnetic lasso | **Enter** |
| Remove last magnetic-lasso anchor | **Backspace** or **Delete** |
| Cancel a marquee, lasso or magnetic lasso | **Esc** |
| Clear the wand's hover preview | **Esc** |
| Constrain marquee to a square | **Shift**-drag |
| Draw marquee from the center | **Alt/Option**-drag |
| Search Commands | **Cmd/Ctrl+K** |

**Help ▸ Keyboard Shortcuts** (**?**) lists these across its sections: **Select** holds Select all,
Select none, Reselect, Invert selection, Quick mask, and the mask thumbnail gestures; **Tools** holds
the four tool keys; **Edit** holds Cut pixels; **Canvas and Pointer** holds Enter and Esc; and
**Search Commands** holds Cmd/Ctrl+K. The Shift/Alt marquee modifiers and Backspace anchor-removal
keys live in this table.

## Related chapters

- `docs/manual/layers.md` — layer masks, mask edit targets, and how a selection becomes a reversible
  mask.
- `docs/manual/history-and-undo.md` — the History panel, kind filters, and thumbnail scrubbing.
- `docs/manual/documents-and-files.md` — what a `.gimpshop` archive stores, including selections.
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary for automation, storage, and gated
  features.
