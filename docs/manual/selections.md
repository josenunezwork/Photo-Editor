# Selections and masks

**Quick start:** make the boundary with a selection tool, refine it with **Select**, inspect the marching ants, then apply the limited edit or store the selection in the project.

This chapter covers the selection mask: the four selection tools, the algebra that combines them,
the refinement commands (feather, grow, shrink, border), Color Range, Quick Mask, and the named
selections you can park and bring back. It is the reference to keep open while you cut something
out of a photograph.

Everything described here works in both the **Essentials** and **Pro** workspaces, in a local
development build and in a hosted or static build, with no sign-in and no network access. Two
presentation details differ by workspace and are called out where they apply: which tools sit
directly on the toolbar, and where the on-canvas selection HUD is drawn. Nothing in this chapter is
gated behind a developer flag except the Agent Run boundary described in
[What automation may and may not do](#what-automation-may-and-may-not-do).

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
| **Select** menu | All, None, Invert, Luminosity, Color Range…, Subject, Background, Sky, Feather…, Grow…, Shrink…, Border…, Alpha to Selection, Toggle Quick Mask, Save Selection…, Load Selection…, Manage Saved Selections…, Delete Saved Selection… |
| Toolbar | Marquee (**M**), Lasso (**L**), Magnetic Lasso (**Shift+W**), Magic Wand (**W**) |
| Tool options bar | Combine mode, per-tool shape/mode/threshold/feather controls, and a guide pill summarising the current settings |
| Status bar | `Selection:` followed by bounds size, the bounding box's share of the canvas, and feather radius |
| On-canvas selection HUD | The same summary plus **Fit selection in view**, **Deselect**, **Invert selection**, and **Copy selection status** buttons |
| Command palette (**Cmd/Ctrl+K**) | Every Select-menu command by name — search `feather`, `grow`, `shrink`, `border`, `color range`, `quick mask`, `save selection`, `alpha to selection`, `crop to selection` |
| Layer menu | Turn layer bounds, text outlines, or vector paths into a selection (layer alpha lives in the Select menu) |

In **Essentials**, only the Marquee sits directly on the toolbar; Lasso, Magnetic Lasso, and Magic
Wand live behind the **More tools** menu at the bottom of the toolbar (their keyboard shortcuts
still work). In **Pro**, all four are on the toolbar. The selection HUD is drawn at the top-left of
the canvas in Essentials and at the bottom-left in Pro.

## Local Subject, Background, and Sky selection

The **Select** menu also offers **Subject**, **Background**, and **Sky**. Each opens a local review dialog: the bundled model runs on the current device, the source image never leaves the browser, and no selection changes until you inspect the blue overlay and choose **Use Selection**. Transparent pixels are previewed over a checkerboard so the boundary remains understandable even where the source has alpha.

The resulting mask is an ordinary document selection. You can refine it with the tools and commands in this chapter, and Undo removes its single History step. **Sky** is labelled **Sky (Experimental)** in the review dialog because it is a top-edge local estimate rather than a separate model class; inspect it especially carefully around buildings, water, and bright foreground objects. Cancel, Escape, a changed document, or a recreated canvas discards the temporary candidate without changing the selection.

After reviewing a **Subject** candidate, **Remove Background…** is available as a separate confirmation. It creates the existing reversible **Add Mask from Selection** layer-mask History step on the current unlocked pixel layer; it does not delete source pixels. The second confirmation is intentionally invalidated if the document, selection, active layer, canvas backing store, or revision changes. Use **Undo** to remove the mask, or edit the mask normally in the Layers panel.

## The selection tools

All four selection tools share the **Selection mode** toggle and, except for the wand, share the
**Fea** (feather) field. Marquee, Lasso, and Magnetic Lasso always antialias their outline; only the
wand and Color Range expose a Smooth/Hard choice.

### Marquee — rectangles and ellipses (M)

1. Press **M** or choose Marquee from the toolbar.
2. Set **Rect** or **Ellipse** in the tool options.
3. Drag on the canvas. Release to commit.

Modifiers while dragging:

- **Shift** constrains to a square (or circle). It overrides the **Ratio** preset.
- **Alt/Option** draws from the centre instead of from the corner.

**Ratio** presets are **Free**, **Square**, **4:3**, **3:2**, and **16:9**. They only apply in
**Normal** style.

**Fixed** style (the **Normal / Fixed** toggle) replaces dragging with placement: set **W** and
**H** (1–16384 px each, default 200 × 200), then click to drop a rectangle of exactly that size,
clamped inside the canvas. You can keep dragging to reposition the same-size box before releasing.

The rectangle is clamped to the document on release, and a box smaller than 1 × 1 px commits
nothing. History records `Marquee select`.

**Create Shape Selection…** in the Marquee options lets you enter document-space X, Y, Width and
Height for a rectangle or ellipse, with combine mode and feather. Current selection bounds can
seed a new shape; they do not reconstruct an irregular selection. Invalid or out-of-document
geometry stays visible for correction. Opening and cancelling make no selection change.

Apply uses the same native selection operations and creates one History step. A changed document,
selection, editing session or departed review requires reopening. The action is document-wide,
including when the active layer is locked. If publication cannot be confirmed, inspect the canvas
and History before making another selection.

### Lasso — freehand and polygon (L)

The **Free / Poly** toggle chooses the mode.

- **Free**: drag to trace an outline. Releasing closes it. Fewer than three points commits nothing.
- **Poly**: click to place each corner. **Enter** closes the shape and commits it; a double-click on
  the canvas also closes it once at least three points exist. **Esc** abandons the in-progress
  polygon.

Both modes rasterize the resulting polygon with an even-odd fill and 4× antialiasing, then apply the
**Fea** radius. History records `Lasso select` or `Polygon lasso select`.

### Magnetic Lasso — edge-following boundary (Shift+W)

The Magnetic Lasso is GIMP's Intelligent Scissors. Between two anchors it follows the strongest edge
rather than a straight line.

1. Press **Shift+W**.
2. Click to drop the first anchor.
3. Move the pointer. A live dotted segment previews the edge-following path.
4. Click to freeze that segment and drop the next anchor.
5. **Enter**, a double-click, or a click near the first anchor closes the boundary and commits it.

Keys during the trace: **Backspace** or **Delete** removes the last anchor (and abandons the trace
when only one anchor is left); **Esc** abandons the whole trace.

Tool options:

- **Edge** (0–100, default 50) — the edge-contrast weight. Raise it to make faint edges attract the
  path more strongly.
- **Merged / Layer** — whether edges are found in the visible merged composite (default) or in the
  active layer alone.

The dotted live segment is a preview only: nothing enters the selection or History until the
boundary closes. The path solver works in a window around the current anchor and pointer. If that
window would exceed 1,500,000 pixels — which happens when you move very far from the last anchor —
the preview turns into a dashed grey straight line for that span. Drop an anchor closer in and edge
snapping resumes. History records `Magnetic lasso select`.

### Magic Wand — select by colour similarity (W)

Click a pixel; the wand selects pixels close enough to it.

Tool options:

| Control | Range / values | Default | Meaning |
| --- | --- | --- | --- |
| **Thr** (threshold) | 0–255 | 15 | How different a pixel may be from the clicked one and still be selected |
| **Select by** | Composite, R, G, B, A, H, S, V | Composite | Which quantity is compared |
| **Contig / All** | — | Contig | Limit to pixels connected to the click point, or match everywhere in the sampled source |
| **4-way / 8-way** | — | 4-way | Connectivity, shown only in **Contig** mode; 8-way also treats diagonal neighbours as connected |
| **Merged / Layer** | — | Layer | Compare against the visible merged composite, or against the active layer only |
| **Smooth / Hard** | — | Smooth | Antialias the matched edge, or keep it hard |
| **Fea** | 0–256 | 0 | Feather radius applied after matching |
| **Preview / Hidden** | — | Preview | Show a provisional outline under the pointer |

`Composite` compares the largest of the red, green, and blue differences (a Chebyshev distance).
`H`, `S`, and `V` compare hue, saturation, or value; hue treats a grey pixel and a coloured pixel as
maximally different rather than wrapping around an undefined hue.

With **Preview** on, hovering the canvas draws a lower-emphasis blue outline of what a click would
select, without touching the selection or History. The preview recomputes when you change
threshold, criterion, connectivity, sample source, edge, or feather. After hovering a seed, dragging
the **Thr** readout keeps that seed's outline visible during the scrub and hides it on release until
the pointer returns to the canvas. **Esc** clears the preview; so does leaving the canvas or
switching tools.

History records `Fuzzy select`.

## Selection algebra: New, Add, Sub, Int

The **Selection mode** toggle in the tool options bar decides how a new shape combines with what is
already selected. The four buttons are labelled **New**, **Add**, **Sub**, and **Int**.

| Mode | Internal name | Per-pixel rule | Tooltip |
| --- | --- | --- | --- |
| New | `replace` | new value | "Start a new selection and replace the current selection mask." |
| Add | `add` | `clamp01(current + new)` | "Add the new shape to the current selection mask." |
| Sub | `subtract` | `clamp01(current − new)` | "Remove the new shape from the current selection mask." |
| Int | `intersect` | `min(current, new)` | "Keep only the overlap between the new shape and current selection mask." |

Because the arithmetic runs on fractional coverage, the modes behave sensibly on soft edges: adding
two 50% areas gives 100%, subtracting a 30% area from a 100% area leaves 70%, and intersecting takes
the lower of the two.

When there is no current selection, **Add** and **Int** behave like **New**, and **Sub** produces an
empty selection.

The same four modes appear, with fuller labels, in three other places:

- The **Color Range** dialog's **Combine** row (**New / Add / Subtract / Intersect**).
- The **Load Selection** dialog's **Combine** row (**Replace / Add / Subtract / Intersect**).
- The Layer menu's to-selection commands, as separate items ("Add Text to Selection", "Subtract
  Layer Bounds from Selection", and so on).

The mode is a tool option, not a modifier key: it stays where you leave it until you change it.

## Feather and antialiasing

Two different softenings are in play.

**Antialiasing** is edge coverage from geometry. Marquee and lasso shapes are sampled at four
sub-positions per pixel, so a diagonal or curved edge lands on partial coverage automatically. There
is no toggle for this. The wand and Color Range instead expose **Smooth / Hard**, because their edge
comes from a colour comparison rather than from geometry.

**Feather** is a Gaussian blur of the mask. The **Fea** field (0–256 px, default 0) applies it at the
moment a marquee, lasso, magnetic-lasso, or wand selection is committed. Internally the radius is
converted to a Gaussian sigma of `radius / 3.5`, and the blur is edge-locked: coverage is clamped at
the canvas border rather than fading into it, so a feathered selection that touches the edge of the
image stays solid there.

The feather radius is remembered on the selection itself. That is what the status bar and HUD report
as `feather N px`, and what a stored selection carries when you save it.

## The Select menu

### All, None, Invert

| Command | Shortcut | Effect |
| --- | --- | --- |
| **Select ▸ All** | **Cmd/Ctrl+A** | Sets every pixel to fully selected. History: `Select all` |
| **Select ▸ None** | **Cmd/Ctrl+D** | Clears the selection entirely (back to unrestricted). History: `Select none` |
| **Select ▸ Invert** | **Shift+Cmd/Ctrl+I** | Replaces each value with `1 − value`. History: `Invert selection` |

All three are disabled without an open document. The shortcuts are ignored while a text field has
focus.

Invert is a literal per-pixel inversion, with no special case for the empty state. Inverting when
nothing is selected produces an *empty* selection, not a full one; inverting a full **Select All**
produces an empty selection too. See [What can go wrong](#what-can-go-wrong).

### Feather…, Grow…, Shrink…, Border…

These four open **Refine Selection**, a small nonmodal panel beside the canvas. Choose an adjustment
and a **Radius** (0–1024). The panel remembers each adjustment's radius during this visit. Editing
the radius does not change the selection. The result guide (*Estimated result bounds, not a coverage
preview*) states only the result before you apply — the reviewed selection, the adjustment and the
radius are each shown once in their own places. For example, Grow 8 px on a 240 × 180 px selection at
x 100, y 60 reads:

```
256 × 196 px at x 92, y 52
```

Feather and Border show the outer guide (`Outer guide 260 × 200 px at x 90, y 50`), and an
adjustment that changes nothing reads `Unchanged`.

Defaults are 12 px for Feather, 8 px for Grow, 8 px for Shrink, and 6 px for Border. Press **Apply**
to commit as one History step (`Feather selection`, `Grow selection`, `Shrink selection`,
`Border selection`). The panel stays open so you can inspect the result and apply another adjustment.
**Done** keeps the edits; use Undo to reverse them. **Save Selection…** opens the existing naming
review for the current result. An empty selection cannot be saved.

If another edit, preview, document change or History operation interrupts the review, its settings
stay visible but applying is unavailable. Finish the other work and choose **Review Current Selection**
before continuing. An unconfirmed adjustment is never repeated automatically. If the optional panel
cannot load, **Use Compact Adjustment** opens the installed fallback with the same review controls.

All four are disabled unless a selection exists; from the command palette the disabled reason reads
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

Grow, Shrink, and Border round the radius to a whole number of pixels. A radius of 0 leaves Feather,
Grow, and Shrink unchanged — but **Border at radius 0 empties the selection**, because grow and
shrink are then both the original mask and their difference is zero everywhere. The result guide
shows **Empty selection** for Border at radius 0. Undo from History to restore the prior selection.

### Alpha to Selection

**Select ▸ Alpha to Selection** turns the active raster layer's alpha channel into the selection:
opaque pixels become fully selected, transparent pixels unselected, partially transparent pixels
partially selected. The layer's transform is respected, so a moved, scaled, or rotated layer
contributes its alpha at its document position.

It requires an active **raster** layer. Groups and adjustment layers have no stored alpha of their
own, so the item is disabled with "Select a pixel layer before selecting its alpha". Two runtime
refusals are reported as toasts rather than silence:

- "The active layer has no opaque pixels to select."
- "Alpha to Selection is unavailable for this layer."

History records `Alpha to selection`.

**Mask to Selection** and **Luminosity** refuse an empty result rather than committing it. A fully
black layer mask, a layer with no light pixels, or a layer that falls entirely outside the canvas
each leave your current selection and your History untouched and say so:

- "This layer mask is fully black — there is nothing to select."
- "This layer has no light pixels to select."

Each also has its own unavailable sentence for a layer that cannot supply the source at all, rather
than the generic *unavailable* every greyed command used to share.

### Color Range…

**Select ▸ Color Range…** selects every matching pixel in the merged image, not just the region
around a click. Its palette title is **Color Range**; its command id is
`editor.select.color-range`.

The dialog's description reads: "Selects every pixel in the merged image within the threshold of the
reference color."

| Field | Range / values | Seeded from |
| --- | --- | --- |
| **Reference** | a colour swatch (`#rrggbb`) | the current foreground colour |
| **Select by** | Composite, Red, Green, Blue, Alpha, Hue, Saturation, Value | the wand's **Select by** |
| **Combine** | New, Add, Subtract, Intersect | the current selection mode |
| **Threshold** | 0–255 | the wand's **Thr** |
| **Feather** | 0–256 | the tool options **Fea** |
| **Edge** | Smooth / Hard | the wand's **Smooth / Hard** |

Opening the dialog copies those current tool settings as starting values; changing them in the
dialog does not write back to the tool options.

A **Color range result guide** line under the controls restates the settings and the live match
footprint, for example:

```
New · Composite ≤ 32 · Smooth · Feather 4 px · Matches 1280 × 720 px at x 0, y 0
```

It reads `Nothing matches yet` when the current settings match no pixels, and `No document` when
there is no document.

While the dialog is open the canvas previews the match as a blue outline, recomputed about 150 ms
after you stop changing a control. The preview is presentation only — `document.selection` and
History move exactly once, when you press **Select**.

Color Range samples the merged composite once when the dialog opens and reuses those pixels for the
rest of the dialog session. If the document changes underneath (for example from another window or
an automation run), close and reopen the dialog to resample.

## Quick Mask

**Select ▸ Toggle Quick Mask** (**Shift+Q**) turns the selection into an image you paint instead of
an outline you drag. The menu item carries a checkmark while it is on. It needs an open document;
the shortcut does nothing in the Project Hub.

While Quick Mask is on:

- The **unselected** area is tinted red at 50% opacity. Alpha per pixel is `0.5 × (1 − coverage)`, so
  a feathered edge reads as a soft red ramp and a fully selected area is untinted. The pasteboard
  outside the canvas is never tinted.
- Marching ants for the committed selection are not drawn — the tint replaces them. Wand and Color
  Range *previews* still draw their outlines.
- **Brush**, **Pencil**, and **Eraser** paint the selection mask instead of any layer:
  - White paints selection in, black paints it out, mid-greys paint partial coverage. The value used
    is the sRGB luma of the current foreground colour.
  - The eraser always removes coverage, whatever the foreground colour is.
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
  unchanged. Below 1440 px this is the only persistent naming of Quick Mask on screen, because the
  status bar's `Target:` field is dropped at that width and the tint has already replaced the
  marching ants.

Entering and leaving Quick Mask converts nothing and pushes no History entry: the selection already
*is* the mask you were painting, fractional coverage included. The mode is per session and is never
saved with the document.

Filter and Image menu operations continue to target the layer while Quick Mask is on, not the mask.
To reshape the mask itself use Select ▸ Feather, Grow, Shrink, or Border.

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
and add one History entry. Undo restores the previous stored records. **Load** and **Delete**
open with the keyboard on the **Source** picker, the control those modes exist to use.

The item is disabled without a selection ("Make a selection before saving it").

Refusals are shown inside the dialog:

- "Only 8 selections can be stored per document. Delete one before saving another."
- A storage-limit refusal explains that live records and their retained Undo history share the
  session limit. Clear unneeded History or close documents before trying again.
- "Open or create a document before saving a selection."
- "Make a selection before saving it."

The dialog belongs to the document and stored-record list present when you opened it. If either
changes, reopen the dialog to review the current source. Refusal preserves the input; an unconfirmed
change asks you to inspect stored selections and History before trying again.

### Load Selection…

Pick a stored entry from **Source**, choose a **Combine** mode (**Replace**, **Add**, **Subtract**,
**Intersect**), optionally tick **Invert the stored selection before combining**, and choose
**Apply to Selection**. The review keeps your choices so you can combine another stored selection
without reopening the menu. It shows the resulting bounds or empty selection; **Done** keeps the
applied changes. Each confirmed Apply is a separate native Undo step. Changing a chooser or the
Invert box does not preview or apply anything.
History records `Load saved selection`, `Add saved selection`, `Subtract saved selection`, or
`Intersect saved selection`, with `(inverted)` appended when the box is ticked.

Another edit, changed source or departure ends the current decision. Read the retained outcome
and explicitly review the current source before applying again. A refused or unconfirmed action
is never retried automatically. If the optional continuing review cannot load, **Open Compact Load**
opens the original one-action form, whose **Load** button applies and closes.

Each entry is listed in **Source** as `Slot 3 · Sky — 1280 × 460 · RLE · 7 KB`, and one line below
it adds only the slot address: "Automation and Agent Run goals address this as slot 3. Deleting an
earlier stored selection renumbers the ones after it." The dialog's one intro sentence reads "Each
Apply is its own Undo step, and Done keeps the changes."; the footer puts **Done** first and **Apply
to Selection** last.

If nothing is stored yet the dialog says only: "No selections are stored for this document yet.
Make a selection, then use Select → Save Selection…." It shows no Source, Combine or Invert
controls and no Apply; **Done** is its one button.

Load refusals:

- "That stored selection no longer covers any pixels in this document."
- "That stored selection is no longer available."

### Manage Saved Selections…

Use **Select → Manage Saved Selections…** to rename or delete stored entries in one continuing
review. The inventory shows each slot, name and coverage summary. Rename changes only the name;
identity, slot, coverage and bounds stay intact, and Undo restores the prior name. An unchanged
normalized name creates no History entry. Empty or colliding names are refused.

**Review Delete…** shows the exact entry and warns that later entries move down one slot, including
slots addressed by Automation and Agent Run requests. **Delete This Selection** removes it with one
Undo step; **Keep Selection** returns to the review. The active selection is unchanged. A confirmed
edit renews the review for the next action. Foreign changes or an uncertain result require explicit
**Review Current Source**; the last result remains visible. **Done** closes management.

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

Save Project captures the exact stored-record list together with the document. New tiled crash
checkpoints also preserve the complete named collection, including parked tabs. Older checkpoints
may omit it. Invalid or over-capacity recovery records refuse restoration and keep the checkpoint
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
- **Layer ▸ Text ▸ Text to Selection** (plus **Add Text to Selection**, **Subtract Text from
  Selection**, **Intersect Text with Selection**) — the rendered type's alpha. It works on locked
  layers.
- **Layer ▸ Vector ▸ Vector Path to Selection** — a shape or path layer's rendered coverage. It
  replaces the selection; there is no Add, Subtract, or Intersect variant. It also works on locked
  layers.
- **Select ▸ Alpha to Selection** — described above.

The Subtract and Intersect variants require an existing selection; without one they are disabled
with a reason such as "Make a selection before intersecting layer bounds with it".

## What a selection affects

- **Painting.** Brush, pencil, eraser, and the retouch tools multiply their per-pixel coverage by
  the selection value at that document pixel, so a feathered selection produces a feathered stroke
  boundary. Paint, fill, and adjustment or filter clipping respect the active selection where the
  operation supports it.
- **Cut.** **Cmd/Ctrl+X** cuts the selected pixels of the active unlocked raster layer to the
  clipboard. With no selected pixels on that layer it reports "No selected pixels on the active
  layer."; with no suitable layer, "Select an unlocked raster layer to cut pixels."
- **Content-Aware Fill** and **Smooth Fill (Poisson)** (Edit menu) both require an unlocked raster
  layer *and* a selection, and both need surrounding pixels outside the selection to sample from.
- **Image ▸ Crop to Selection** crops the canvas to the selection's bounding rectangle. It asks for
  confirmation first, naming the old and new sizes and stating that it "resets layer offsets to the
  new canvas origin, and clears the active selection. This can be undone from History."
- **Layer ▸ Masks ▸ Add Mask from Selection** turns the selection into a layer mask, which is the
  reversible way to hide part of a layer instead of deleting it.
- **Layer geometry commands** — Center Layer in Selection, Align Layer to Selection …, Snap Layer to
  Selection …, Fit Layer to Selection, Fill Layer to Selection, Crop Layer to Selection, Fit Text to
  Selection — use the selection bounds as their target rectangle.
- **View ▸ Fit Selection** frames the selection bounds in the viewport without changing the
  selection.

## Reading the current selection

The **status bar** shows `Selection:` followed by, for example, `240 × 180 px · box 3.2% of canvas ·
feather 4 px`, or `No selection`. The percentage is the bounding box's share of the canvas, not the
selected area's — for a wand pick or a lasso the two differ, and **Copy Selection Status** on the
canvas HUD reports the weighted coverage. Its tooltip adds the origin: "Selection bounds x 100,
y 60 - 240 × 180 px - bounding box covers 3.2% of the canvas - feather 4 px".

The **on-canvas selection HUD** appears whenever the selection has bounds, and repeats that summary
beside four buttons:

- **Fit selection in view**
- **Deselect** (tooltip shows **Cmd/Ctrl+D**)
- **Invert selection** (tooltip shows **Shift+Cmd/Ctrl+I**)
- **Copy selection status**

**Copy selection status** — also **Edit ▸ Handoff & Status ▸ Copy Selection Status**, or the
palette search `selection bounds handoff` — puts a plain-text block on the clipboard:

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

The **marching ants** outline is extracted once per mask, viewport, and canvas-size change, then
animated. Above a fixed complexity budget the app switches to a faithful, visible-resolution raster
boundary (capped at 4,000,000 screen pixels) rather than drawing an unbounded path or misrepresenting
a scattered mask as its bounding rectangle. At zooms below 100% a screen pixel stays lit when any
selected document pixel falls under it, so a sparse selection does not silently collapse into a box.

In the **History** panel, selection steps carry the `Selection` kind filter — click it to show only
`Marquee select`, `Fuzzy select`, `Invert selection`, `Feather selection`, and their siblings.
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

**Agent Run** — which ships in every build, opt-*out* rather than opt-in; the Gemini companion needs
a local Vite `serve`, while the separate `agentic` artifact may offer explicitly selected BYO-key
sources — includes a closed, non-spatial
selection vocabulary: `select-all`, `clear`, `invert`, `feather`, `grow`, `shrink`, `border`,
`load-saved-selection`, `color-range`, and `selection-from-geometry`.

The limits that matter to you as an operator:

- **No coordinates cross the boundary.** The agent cannot author a region, a rectangle, a mask, or a
  pixel sample. It can only re-run algebra on a selection a person made.
- **Stored selections are addressed by ordinal slot**, never by name — a name is text you wrote, and
  it does not travel provider-ward. Deleting an earlier stored selection renumbers the ones after
  it, which is why the Load dialog prints the slot number.
- **Color Range through the agent** may reference only the foreground colour, the background colour,
  or the last picked colour. No RGB value, sample, or count crosses the boundary, and a missing
  last-picked value refuses before any pixels are read.
- **Geometry sources** are restricted to the observed active layer's bounds or its text outline; a
  text-outline request refuses unless the active layer is text.
- Recognised *spatial* requests are routed to the human **Local Region Treatment** lane instead: no
  provider-selected coordinates, mask, treatment, approval, or execution.

The same Color Range command is also reachable headlessly through `run-editor-command` with the full
`editor.select.color-range` parameter set. It commits through exactly the same maths as the dialog,
and refuses with a code when there is no document ("Color Range needs an open document."), no
rendered canvas ("Color Range needs a rendered document to sample."), or no match ("Color Range
matched no pixels at that reference color and tolerance.").

## What can go wrong

**"I inverted and now nothing paints."** Invert is a literal `1 − value` with no empty-state special
case. Inverting when nothing is selected, or inverting a full **Select All**, leaves an *empty*
selection: every pixel at 0. The status bar reads "No selection" because the bounds are empty, but
paint strokes are still being multiplied by zero, so nothing appears. Press **Cmd/Ctrl+D**
(**Select ▸ None**) to clear the mask completely and restore unrestricted editing.

**The Magic Wand does nothing when I click.** The wand needs an active, unlocked **raster** layer,
even in **Merged** mode. If the active layer is a group, an adjustment layer, or locked, the click is
ignored without a message. Select a raster layer and unlock it.

**"Color Range needs a rendered document to sample."** The dialog could not read a composite —
usually because there is no rendered canvas yet. Close the dialog, let the document draw, and try
again.

**Color Range matched nothing.** The result guide reads `Nothing matches yet` and pressing **Select**
with the headless command reports "Color Range matched no pixels at that reference color and
tolerance." Raise the **Threshold**, or change **Select by** — matching on `Composite` at a low
threshold is strict.

**A paint tool does nothing and shows a red canvas.** Quick Mask is on. The toast "Quick mask is on:
brush, pencil, and eraser paint the selection mask. Leave quick mask (Shift+Q) to use this tool."
appears once per Quick Mask session. Press **Shift+Q** to leave.

**"Only 8 selections can be stored per document. Delete one before saving another."** The parking lot
is deliberately small. Use **Select ▸ Delete Saved Selection…** to free a slot, or overwrite an
existing entry by saving under its exact name.

**"This selection is too large to store."** The encoded coverage exceeded 32 MiB for one entry, or
the document's stored selections would exceed 64 MiB in total. Shrink the selection, or delete a
stored one.

**"That stored selection no longer covers any pixels in this document."** The stored rectangle was
placed at its recorded origin and fell entirely outside the current canvas — usually after a crop or
canvas resize. The record is still there; it simply cannot be expressed in this canvas.

**"Alpha to Selection is unavailable for this layer." / "The active layer has no opaque pixels to
select."** The first means the compositor could not read the layer's tiles; the second means the
layer really is fully transparent. Neither changes the current selection.

**The magnetic path went straight instead of following the edge.** The solver window exceeded its
1,500,000-pixel budget, which happens when the pointer is very far from the last anchor. Drop an
anchor closer in; snapping resumes on the next segment.

**A marquee drag committed nothing.** The rectangle was smaller than 1 × 1 px after clamping to the
canvas. Note also that **Esc** does not cancel a marquee drag (it cancels lasso, magnetic lasso,
crop, and transform); drag back to a zero-area box instead, or undo after release.

**A lasso committed nothing.** Freehand and polygon both need at least three points.

## Quick reference

| Action | Shortcut |
| --- | --- |
| Marquee | **M** |
| Lasso | **L** |
| Magnetic Lasso | **Shift+W** |
| Magic Wand | **W** |
| Select all | **Cmd/Ctrl+A** |
| Deselect | **Cmd/Ctrl+D** |
| Invert selection | **Shift+Cmd/Ctrl+I** |
| Toggle Quick Mask | **Shift+Q** |
| Cut selected pixels | **Cmd/Ctrl+X** |
| Close polygon lasso / magnetic lasso | **Enter** |
| Remove last magnetic-lasso anchor | **Backspace** or **Delete** |
| Cancel lasso or magnetic lasso | **Esc** |
| Clear the wand's hover preview | **Esc** |
| Constrain marquee to a square | **Shift**-drag |
| Draw marquee from the centre | **Alt/Option**-drag |
| Command palette | **Cmd/Ctrl+K** |

**Help ▸ Keyboard Shortcuts** (**?**) covers part of this list: its **Select** section holds Select
all, Deselect, Invert selection, and Toggle quick mask, its **Tools** section holds the four tool
keys, Cut pixels sits under **Edit**, and the command palette under **General**. The canvas gesture
keys — Enter, Backspace, Esc, and the Shift/Alt marquee modifiers — are not listed there; this table
is their reference.

## Related chapters

- `docs/manual/layers.md` — layer masks, mask edit targets, and how a selection becomes a reversible
  mask.
- `docs/manual/history-and-undo.md` — the History panel, kind filters, and thumbnail scrubbing.
- `docs/manual/documents-and-files.md` — what a `.gimpshop` archive stores, including selections.
- `docs/CAPABILITY_MATRIX.md` — the authoritative boundary for automation, storage, and gated
  features.
