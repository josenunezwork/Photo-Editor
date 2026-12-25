# Canvas navigation and view

**Quick start:** use **View ▸ Fit on Screen** (`Cmd/Ctrl+0`) to regain orientation, then use rulers, guides, and the pixel grid only when they help the current edit.

This chapter covers everything about looking at your document rather than changing it: zooming,
panning, framing, rulers, guides, the pixel grid, the Before/After effects comparison, and canvas
annotations.

Almost everything here is a **view operation**. Moving the camera, toggling rulers, or opening the
effects comparison does not change your document, its revision, its dirty state, or its history. The
two exceptions are called out explicitly: **guides** and **annotations** are document data, they
create undoable history entries, and they are saved into `.gimpshop` projects.

Everything described in this chapter runs in your browser. Nothing on this page uploads anything.

---

## What is on screen

The canvas region stacks several independent surfaces. Knowing which is which explains a lot of the
behavior later in this chapter.

| Surface | What it is | Reaches exported pixels? |
| --- | --- | --- |
| The WebGL2 composite | Your actual document, composited on the GPU | Yes — this *is* the image |
| The overlay canvas | Marching ants, crop box, transform handles, brush ring, symmetry axes, guides, pixel grid | No |
| Ruler strips | The top and left rulers, drawn as panel chrome | No |
| Annotation pins | DOM buttons anchored to document coordinates | No |
| HUDs and readouts | Zoom bar, zoom readout, selection bar, comparison labels, notifications | No |

The pixel-output boundary in the code takes compositor bytes only. Exports, clipboard copies,
flattened images, snapshots, history thumbnails, and agent preview captures are all fed from that
boundary, so no overlay — annotations included — can leak into them.

The canvas workspace itself carries the accessible name **Canvas workspace**, and a **Skip to
canvas** link is the first focusable element on the page.

### Transparency and the canvas surround

The area *outside* the document is a solid theme-aware canvas surround: dark charcoal in Dark
theme and a neutral gray in Light theme. It is workspace chrome, not image content. The checkerboard
appears only inside the document where its pixels are transparent, so it remains a clear cue for
alpha instead of a competing backdrop around every image.

The renderer composites document alpha over that checkerboard in linear-light RGB and converts to
sRGB only for display. This keeps partially transparent edges and paint from looking darker than
their actual blend. Neither the surround nor the checkerboard is part of an export, copy, snapshot,
or history thumbnail.

---

## Zoom

### Every way to zoom

| Gesture or control | What it does |
| --- | --- |
| Mouse wheel over the canvas, or a trackpad pinch | Zooms continuously around the pointer. The document point under the cursor stays under the cursor. |
| Two-finger pinch (touch) | Zooms around the midpoint between the two fingers, panning with them. |
| **Cmd/Ctrl + +** | One zoom-in step, keeping the document point at the center of the canvas in place |
| **Cmd/Ctrl + -** | One zoom-out step, same anchoring |
| **View ▸ Zoom In** / **View ▸ Zoom Out** | The same steps from the menu |
| The zoom figure in the canvas zoom bar | Click it and type a percentage, then press **Enter** or leave the field; or drag it. The current canvas center stays in place. Double-click it to fit the photo |
| Zoom tool (**Z**), click | One zoom-in step around the click point |
| Zoom tool (**Z**), Alt-click | One zoom-out step around the click point |
| Zoom tool (**Z**), **Alt**-drag sideways | Zooms smoothly around the point you pressed |
| **Space** with **Cmd/Ctrl**-click, or with **Alt**-click | One step in or out around the click point, with any tool |
| Zoom tool (**Z**), drag | Frames the drawn area where it intersects the document, leaving the selection intact |
| Navigator zoom slider (Pro) | Log-scaled slider across the whole zoom range, keeping the canvas center in place |
| Navigator **–** / **+** / **100%** buttons (Pro) | Step out, step in, and jump to actual size |

Every step stops on the same even marks: 25, 33, 50, 67, 100, 150, 200, 300, 400% and so on, so a step in
and a step out cancel, and 100% is always one of the stops.

With Zoom active, drag with a mouse or pen to frame an area with a small margin.
Release to change the view or press **Escape** to cancel. Empty or wholly off-document areas keep
the current view. Changing tools, tabs or the camera,
losing pointer capture, or beginning a pinch retires the rectangle.

Hold **Alt** and drag sideways to zoom smoothly about the point you pressed: right for closer, left for
further out. It stops briefly on 100%, and **Escape** puts the view back.

Framing changes the camera only: it creates no selection or Undo entry. Keyboard zoom, pan,
Fit and typed-percentage controls remain available; arbitrary rectangular framing currently requires
a mouse or pen. Touch keeps the existing two-finger pinch behavior.

### Zoom limits

Zoom is clamped to **2% – 6400%** everywhere: the wheel, the steppers, the typed field, the pinch
gesture, and the Navigator slider all share the same floor and ceiling. A typed value outside that
range is clamped rather than rejected; a non-numeric entry is discarded and the previous zoom stays.

The Navigator's slider is deliberately logarithmic, so each doubling of zoom occupies the same
amount of slider travel. It stops on 100% as it passes.

The zoom field retains your typing until Enter or blur. Escape cancels it. It
rounds to a whole percentage. If you change zoom elsewhere
or switch documents while typing, the unfinished entry retires and the field shows the current
zoom. Leaving that field cannot overwrite the newer view. Panning alone keeps the entry available.
If you pan while typing, the entered percentage uses the new canvas center when you commit it.
The field and step controls need a measured, open canvas; they leave the view unchanged when that
geometry is unavailable. Fit, Actual Size and framing actions keep their own positioning behavior.

### Zoomed out below 100%

Below 100%, each screen pixel averages the document pixels beneath it, so fine lines and small
lettering stay clean instead of turning into moiré. At 100% and above, pixels are drawn as they are.

### The zoom bar

The zoom bar sits at the bottom-right corner of the canvas, beside the **Activity** launcher. The
notification bell joins them only while a notice waits behind it, and they all
step up together when an Ask strip takes the bottom of the canvas. Left to right the zoom bar
holds:

**Show the navigator** (a small map of the photo, in both workspaces) · **Zoom out** · the zoom percentage
field · **Zoom presets** · **Zoom in** · **Fit on screen** · **Actual size** ·
the Before/After compare button (once the photo has an effect) · **Guides**. Rulers and the pixel grid
are in the **View** menu. **Zoom out** and **Zoom in** go unavailable at 2% and 6400%.

**Zoom presets** opens a short list: **Fit**, **Fill** (the photo covers the whole canvas, with no margin),
**Selection**, and 25, 50, 100, 200 and 400%.

The zoom field's tooltip is *Type a zoom percentage, then press Enter*; its accessible name is
*Canvas zoom percentage*. **Escape** while editing the field abandons the edit and restores the
current zoom. **Fit on screen** reads **Fit** and **Actual size** reads **100%**, the same way the
Navigator's does. With no document open every control in the bar is disabled and the tooltips change
to sentences like *Open or create a document to zoom in*.

### The zoom readout

Wheel-zooming, stepping the zoom, typing a zoom, using the Zoom tool, or clicking **Actual size**
briefly shows a large percentage badge near the top-center of the canvas. It disappears on its own after about
0.7 seconds and is purely informational.

The view bar carries the live zoom permanently; the status bar shows it too, and a click there switches
between 100% and the whole photo.

---

## Pan

| Gesture | Notes |
| --- | --- |
| Hold **Space** and drag | Works from almost any tool. The cursor becomes a grab hand. |
| Middle-mouse drag | Same behavior, no keyboard needed |
| Hand tool (**H**) and drag | Dedicated tool; its status hint reads *Drag to pan; Space pans from most tools; double-click the Hand tool to fit.* |
| Two-finger touch drag | Pans while pinching |
| Navigator minimap: click or drag (Pro) | Recenters the view on the clicked document point at the current zoom; a click or drag into the empty margin beside the thumbnail recenters on the nearest document edge rather than panning off the document |
| Navigator minimap: arrow keys (Pro) | Pans 10% of the visible span per press; **Shift+arrow** moves 50%; **Home** recenters on the whole document |

Space-panning is suppressed while a text field has focus, so typing a space in a note or a goal never
yanks the canvas. With the pointer over the photo it works with Ask open too.

On a trackpad, two fingers slide the photo and a pinch zooms. A mouse wheel zooms.

---

## Fit and frame

| Command | Shortcut | What it frames |
| --- | --- | --- |
| **View ▸ Fit on Screen** | **Cmd/Ctrl+0** | The whole document, centered, with a 56 px margin on each side |
| **View ▸ Actual Size** | **Cmd/Ctrl+1** | 100% zoom, document centered in the viewport |
| **View ▸ Fit Selection** | — | The active selection's bounds, with a 32 px margin |
| **View ▸ Fit Active Layer** | — | The active layer's bounds, with a 32 px margin |

**Fit Selection** and **Fit Active Layer** move the camera only. They are distinct from
**Layer ▸ Transform ▸ Fit Layer to Canvas** / **Fit Layer to Selection** and
**Layer ▸ Specialist Tools ▸ Text ▸ Fit Text to Canvas** / **Fit Text to Selection** /
**Fit Text to Canvas Width** / **Fit Text to Selection Width**, which resample or rescale actual content.

When a command cannot run it stays visible and explains itself:

- *Open or create a document first*
- *Make a selection before fitting the view to it*
- *Select a non-group layer before fitting the view to it*

Three more routes to the same framing:

- In the Pro workspace, the **selection bar** at the bottom of the canvas has a **Fit selection in view**
  button. In Essentials, **Zoom to Selection** is under **More** in the next-steps strip.
- The Navigator panel has **Fit Selection** and **Fit Layer** buttons for the same two targets.
- **Fit layer in view** in a Layers-panel row's context menu frames that layer.

In Search Commands, searches such as `zoom to selection`, `fit layer bounds`, or `viewport
coverage` reach the same commands.

Opening or creating a document fits it to the window automatically. If the canvas has not been
measured yet — for example the window is still laying out — the fit is deferred until it has been,
rather than landing on an arbitrary zoom.

One exception: a native `.gimpshop` project stores its viewport, so opening one restores the zoom and
pan it was saved with instead of fitting. A photo that was at Fit when it was saved is fitted to the window
you have now. Press **Cmd/Ctrl+0** if you would rather start framed.

Each open document tab keeps its own viewport, so switching tabs returns you to the zoom and pan you
left behind. A photo you left at Fit is fitted again to the canvas you return to.

---

## The Navigator panel (Pro workspace only)

The Navigator is one of three **Pro-only** panels (with Scopes and Project). It lives in the Pro
right dock under **Adjust and tools** and is **collapsed by default**.

- **Pro:** the **Navigator** glyph at the foot of the dock, or **Window ▸ Go to Panel ▸ Go to Navigator
  Panel** to move focus to it.
- **Essentials:** the same menu entries read **Window ▸ Panels ▸ Navigator in Pro** and **Window ▸ Go to Panel ▸ Go to
  Navigator in Pro** (registered in Search Commands as **Open Navigator Panel in Pro Workspace**
  and **Go to Navigator Panel in Pro Workspace**). Choosing either switches the workspace to Pro first, then
  reveals the panel. There is no Navigator in the Essentials Focus Dock.
- Search Commands: search `minimap panel` or `focus navigator panel`.

The dock header badge shows the current visible-coverage percentage whenever a document is open,
and — like Scopes — the panel reads back from the GPU only while it is expanded, so a collapsed
Navigator costs nothing per frame.

The panel contains, top to bottom:

1. A minimap of the composite, up to 240 px wide and sized to the dock, with a blue rectangle
   marking the visible region. It is focusable and keyboard-operable (arrows, **Shift+arrow**,
   **Home**). **Escape** during a drag puts the view back.
2. One line saying how much of the photo is on screen: `812 × 540 px of 1600 × 1000 px`, or
   `Whole photo · 1600 × 1000 px`. It is plain text, not a live region, because it is rewritten on
   every pan and zoom frame; the full sentence, with the visible range and coverage, is the
   minimap's accessible name.
3. The log-scaled **Canvas zoom** slider between zoom out and zoom in.
4. Zoom percentage, **Fit on screen** and **100%**.
5. **Fit Selection** and **Fit Layer**.
6. **Remember View**, which becomes **Return to View**, **Replace** and **Forget View** once a
   view is remembered.

With no photo open the panel reads *A small map of the photo appears here. Drag it to move around.*

**Remember View** keeps one zoom and document-coordinate destination while you explore. After
using Fit, Actual Size, panning or another framing control, **Return to View** puts that point at
the center of the current canvas at the remembered zoom. Resizing the canvas preserves the intended
center. **Replace remembered view** deliberately replaces the destination; **Forget View** clears it.

This memory lasts only for the current Navigator visit. Collapsing or leaving Navigator, entering
the Hub or Zen view, changing documents, replacing the document or changing its dimensions retires
it. Ordinary edits at the same dimensions may keep the coordinates; they do not preserve the image
content at those coordinates. Remembering and returning do not add a History state or save a view
preset. Return waits for a measured canvas and reports when the destination cannot be restored.

**Copy Navigator view summary** (also **View ▸ Copy Navigator View Summary**) writes a plain-text
block to the clipboard: document name and size, canvas viewport size, zoom, visible size, coverage,
visible range, visible origin, and viewport pan. On success it reports *Copied Navigator view
summary.*; if the clipboard write fails it reports *Could not copy Navigator view summary.*

---

## Rulers

**View ▸ Rulers** (**Cmd/Ctrl+R**) toggles a 24 px top ruler and a 28 px left
ruler. Rulers are off until you turn them on.

- Rulers are measured in **image pixels** from the document origin. There is no unit setting.
- Tick spacing adapts to zoom: the major step is chosen so labeled ticks stay at least 72 screen
  pixels apart, with four minor subdivisions between them. A label prints as a whole number whenever
  the value is a whole number, or is 100 or above; any other value is shown to at most two decimals
  (`0.25`), with trailing zeros trimmed.
- A hairline on each ruler follows the pointer while it is over the photo.
- Ticks use the label ink, softened, in the dark and light themes, and sit on whole screen pixels.
- Over a ruler the pointer becomes the resize arrow of the guide it gives. While the photo has no guides, a
  note says *Drag down to add a guide* or *Drag right to add a guide*.
- Rulers draw only while a document is open. **Cmd/Ctrl+R** still toggles the preference with no
  document.

**Cmd/Ctrl+R** is intercepted by the app, so it does not reload the page while the editor has
keyboard focus.

---

## Guides

Guides are document data. Each one stores an orientation and a position in image pixels, and every
change to them is an undoable history entry.

### Creating a guide

| Route | How |
| --- | --- |
| Drag from a ruler | Drag down from the top ruler for a **horizontal** guide, or right from the left ruler for a **vertical** guide. Rulers must be visible; if guides are hidden, the pull shows them again. |
| **View ▸ Guides ▸ New Guide…** | A dialog with **Vertical**, **Horizontal** and **Grid**. One guide takes an **X position** / **Y position** in pixels or as a share (`50%`), with a line reading e.g. `Vertical at x = 800 px`. The guides show on the photo as you type. **Grid** takes columns, rows, a margin and a gutter, and **Add Guides** adds them all as one History step. |

The **New Guide** dialog stays open and explains a rejection rather than closing:

- *Guide position must fall inside the canvas.*
- *A guide already exists at that position.*
- *The guide could not be added.*
- *Those guides are already on the canvas.*

A successful add closes the dialog and draws the guide. If guides were hidden, they are shown again so the new
one can be seen.

### Moving, nudging, and deleting

- With the **Move** tool active, drag a guide to reposition it. Guides are only grabbable with the
  Move tool; every other tool passes the pointer straight through to the canvas.
- The grab zone is 6 screen pixels either side of the line.
- A guide moves from where you caught it, and lands on a whole pixel. A click alone never moves it.
- **Double-click** a guide with the Move tool to open **Guides** on its position, ready to type a new one. `+10` or `*2` counts
  from where the guide is.
- A label beside the pointer shows the position, or what letting go would do. Dragging a guide **outside the
  document bounds**, or back onto its ruler, reads *Release to delete* and deletes it.
- Focus a guide (Tab, or click it with the Move tool) and use the arrow keys: **←/→** for a vertical
  guide, **↑/↓** for a horizontal one. Plain arrows move 1 px; **Shift+arrow** moves 10 px. A nudge
  that would leave the canvas is ignored.
- A focused guide — and one you are dragging, or the draft under the pointer while you pull one
  from a ruler — draws at double width, so you can see which guide the arrow
  keys are about to move. The invisible strip you are focused on shows the same focus ring as every
  other control.
- **Delete** or **Backspace** removes a focused guide. **Escape** clears the guide selection.
- **View ▸ Guides ▸ Clear Guides** removes every guide as one undoable step. It is disabled with *Add a guide
  before clearing guides* when there are none.

Each guide announces itself as, for example, *Vertical guide at 800 pixels. Use the Move tool to drag
it, Left and Right arrows to nudge, Shift for 10 pixels, or Delete to remove.* A permanent
screen-reader instruction attached to the canvas repeats the whole gesture set.

Nudging a guide announces only its new position — *Vertical guide at 800 pixels.* The keys a guide
answers to are read once, when you first reach it.

### Inspecting existing guides

Choose **Guides** (the ruler icon) at the end of the zoom bar to inspect existing guides, including hidden,
offscreen and overlapping ones. Filter by orientation and choose a row to review its coordinate.
Choosing a row leaves the canvas and document unchanged.

Enter an exact position and choose **Move Guide**, or **Delete…** and then **Delete Guide**. Each changed
guide is its own Undo step. **Locate** changes the view at the current zoom; hidden guides
have a separate **Show Guides** action. It does not move the guide itself.

If the document or editing context changes, the review retains its draft without allowing a stale
edit. **Review Current Guides** starts a new review. The existing canvas and menu controls remain
available if the optional guide workspace cannot load.

### Snapping

**View ▸ Guides ▸ Snap to Guides** controls snapping; it is on by default.

- A **dragged guide** snaps to the canvas edges and center, and to the edges and center of every visible raster
  layer. The label names what it caught, such as *x 800 px · Canvas center*.
- Snapping also applies while **moving a raster layer**. The layer's **left/top edge, center, and
  right/bottom edge** are all snap targets, and the nearest guide within **6 screen pixels** wins.
- For a rotated layer the *displayed* axis-aligned bounds are snapped, while the translation is
  applied in the layer's own unrotated space.
- A snap shows itself: the guide thickens, and the stretch beside the layer lights up and fades. With reduced
  motion the mark holds still while the snap lasts, without fading.
- A snapped layer stays on whole pixels, so an odd-sized layer's center can sit half a pixel from the guide.
- Hold **Cmd/Ctrl** during the drag to turn off snapping. For a guide, hold **Alt**.
- Snapping requires guides to be visible: hiding guides also disables their pull.
- **Shift** during a move locks the drag to the dominant axis; the locked axis is not snapped.

### Visibility and persistence

**View ▸ Guides ▸ Guides** (**Cmd/Ctrl+;**) hides the overlay without deleting
anything, and also stops layers snapping to them while hidden.

Guides are stored in `.gimpshop` projects and are re-mapped by document geometry changes: image
scale, content-aware scale, crop, canvas resize, flip, and 90° rotation all transform guide
positions, and guides that fall outside the new bounds are dropped.

---

## The pixel grid

**View ▸ Pixel Grid** (**Cmd/Ctrl+'**) draws a one-pixel lattice over the
document, a light and a dark line side by side so it shows on any photo. It is **off** by default.

Turning it on from further out says *Pixel grid is on. Zoom to 800% or closer to see it.*
The grid is enabled by the toggle but only *drawn* at **800% zoom or higher**, and it becomes more
prominent at 1600% and above. Turning it on at 100% is not a bug — there is simply nothing to draw
at that zoom.

The grid is clipped to the document rectangle and to the visible viewport, so it never extends over
the canvas backdrop.

---

## Before/After effects comparison

See what your edits did to the photo, side by side or with one held key.

### Turning it on

| Route | Notes |
| --- | --- |
| **Y** | Toggles the split comparison |
| **View ▸ Before and After** | Checkable menu toggle. In Search Commands, search `before and after`. |
| The split-view button in the canvas zoom bar | Same toggle |
| Hold **\\** | Momentary full-canvas *Before* peek; releasing restores the exact prior view |
| **Escape** | Leaves the comparison |

### What "Before" means here

For a photo you opened from an image file, **Before** is that photo **as it was opened**, without any of your edits:
painting, healing, text and layers too. It is laid through every crop, turn and resize since, so both sides line up. To
compare with a later moment, right-click a step in **History** and choose **Show as Before**.

A project file, a project photo with saved edits, a new canvas and a file that can no longer be read have no opened photo
to show. There Before is the document without its live effects, and the status text says so:

> Before leaves out \<n effects · n styles\>. Pixel edits, masks, transforms, opacity,
> visibility, and blending remain visible.

In that case only enabled, actually-contributing **effect nodes, adjustment layers, and layer styles** are
bypassed. Paint, fill, crop, liquify, text, masks, transforms, layer visibility, opacity, and blend
modes are present on both sides.

The eligibility count ignores nodes that could not contribute anyway: disabled nodes, zero-opacity
nodes, unknown operation types, layers inside hidden or zero-opacity groups, and empty groups.

### Driving the divider

The divider is a real slider control (`role="slider"`), with the title *Drag to compare. Arrow keys
move 1%; Shift moves 10%; double-click resets.*

| Input | Result |
| --- | --- |
| Drag | Moves the split |
| **←/↓** and **→/↑** | ±1% |
| **Shift** + those | ±10% |
| **Home** / **End** | Jump to 0% / 100% |
| Double-click | Resets to a 50/50 split |
| **Escape** | Exits the comparison entirely |

Its value text is spoken as, for example, *50% Before, 50% After*.

The left side is labeled **Before** and the right **After**, but each label appears only if
its side is wide enough (roughly 72 px), so pushing the divider to an edge
hides the label on the squeezed side rather than overlapping it. During a `\` peek the label reads
**Before**; during a `Shift+\` peek it also names the adjustment left out, as in *Before · without Levels*.

The status bar mirrors the state as **Before 50% · After**, or as **Before** during a peek.

### Boundaries

- The comparison is **view-only**. It does not change the document revision, dirty state, history,
  recovery data, or project format, and it never appears in exports. Scopes, the Navigator,
  composite snapshots, and copied handoff data all keep inspecting the canonical **After**
  composite while the comparison is on.
- With an effect **Solo** active, Before still bypasses every effect and After shows the soloed
  node; the first Escape exits Solo and the second exits the comparison.
- Moving the divider re-presents cached Before pixels rather than recompositing, so scrubbing is
  cheap; the cached capture is keyed to the document revision, viewport, and canvas size, so an edit
  invalidates it correctly.
- The entry is disabled when there is nothing to compare: *Open or create a document before comparing
  effects*, *Nothing has changed since the photo was opened*, or *Add or enable an effect, layer style, or adjustment
  layer to compare*. Once the
  comparison is on, the exit is never disabled, even if the last eligible effect is removed while it
  is open — in that case the control's description becomes *Return to the current After view.*
- Releasing the peek also happens automatically if the window loses focus or the tab is hidden, so a
  held `\` cannot get stuck.
- Escape ordering, when several inspection modes are stacked: **effect Solo** first, then the
  **Before/After comparison**, then **Mask View**, then **Zen mode**.
- Opening or creating a document turns the comparison off and re-centers the split at 50%.

---

## Canvas annotations

Annotations are pinned review notes. Each one stores an `id`, a position in **image pixels**, its
text, and a creation timestamp. The model comment states the intent plainly: *A document-space pinned
note. Coordinates are image pixels, never screen space.*

### Placing a note

1. Choose **View ▸ Add Annotation**. In Search Commands (**Cmd/Ctrl+K**), search
   `add annotation`.
2. A notice appears: *Click the image to place an annotation.* The cursor becomes a crosshair.
3. Click a point **inside the image**. The pin is created and its editor opens focused.
4. Type the note. Text is saved as you type.

**Escape** cancels placement mode before you click. Clicking outside the document bounds does not
create a note — the click falls through to whatever the active tool would normally do. Switching
documents also cancels an armed placement.

The menu item is disabled with *Open or create a document first* when nothing
is open.

### Working with an existing note

| Action | How |
| --- | --- |
| Open / edit | Click the pin, or focus it and press **Enter** or **Space** |
| Move | Drag the pin, or use arrow keys (1 px) / **Shift+arrow** (10 px) — always in *image* pixels, whatever the zoom |
| Close the editor | The **×** button (*Close annotation editor*), or **Escape** from the pin or the text area |
| Delete | The **Delete** button in the editor, or **Delete** / **Backspace** on a focused pin |

The note body is a resizable text area labeled *Annotation text* with the placeholder *Add a note
for review*. Each pin's accessible name is *Annotation: \<text\>. Press Enter to edit, arrow keys to
move, or Delete to remove.* — an untitled note reads *Empty note*.

Pin geometry does not scale with zoom: the pin stays a constant, comfortably sized target (at least
44 × 44 CSS pixels) while its anchor tracks the document. The overlay wrapper is transparent to
pointer events, so empty canvas between pins still paints, selects, and drags normally.

### Visibility

**View ▸ Annotations** hides every pin without touching the document or
its history. It is disabled with *Open or create a document first* when nothing
is open. Annotations are shown by default.

### What annotations do and do not touch

- They are **document data**: adding, moving, editing, and deleting each create a history entry
  (**Add annotation**, **Move annotation**, **Edit annotation**, **Delete annotation**). Consecutive
  keystrokes in one note, and one continuous drag, coalesce into a single undo step.
- They are saved in native `.gimpshop` projects, as an optional additive field. A project with no
  notes omits the field entirely, and a malformed note row is dropped on load instead of making the
  archive unreadable.
- They are included in the crash-recovery copy.
- They **never become pixels**. Exports, clipboard copies, flattened images, Library snapshots,
  history thumbnails, and Ask draft captures are all produced from compositor bytes, and the
  annotation overlay is not an input to that boundary.
- Placement and visibility are **operator-only** commands. They are deliberately absent from the
  agent-facing command catalog, so no automation can place, move, read, or hide a note; they remain
  in your own **Cmd/Ctrl+K** palette.

---

## Other things that appear over the canvas

**History scrubbing.** Hovering or keyboard-focusing a row in the History panel paints that past
state over the canvas as a preview image, announced as *Previewing history step: \<label\>. Release
or move focus away to restore the current canvas.* Nothing is committed; moving away restores the
live canvas. Clicking the row is what actually jumps. See the History chapter.

**Pixel provenance.** **View ▸ Inspect Pixel Provenance** arms a one-shot click (*Click the image to
inspect its pixel provenance.*) and opens a read-only dialog explaining every stage that produced
that pixel. **Escape** cancels the armed click. It has its own chapter; like annotations, it is an
operator-only command.

**Zen mode.** **F** (or **View ▸ Zen Mode**) collapses the menu bar, tool options, toolbar, tab
strip, panels, and status bar, leaving a full-bleed canvas. A hint appears briefly — *Zen mode. Press F
or Esc to exit.* — and an **Exit Zen Mode** button sits at the top-right. **F** or **Escape** leaves.

**Two Up.** With two or more documents open, **View ▸ Two Up** (**Shift+Y**) puts two of them side by
side. Click the other photo, or its name, to edit it: both photos keep their side, zoom and place, and
that first click only changes over, it never paints. You edit one at a time; the other shows as you last left
it. Drag it or use the arrow keys to pan, scroll to zoom, or use its own **Fit** and **100%**. **Sync zoom
and pan** links the two views, so moving one moves the other at the same percentage. With more than two
documents open, the arrow beside its name chooses another. Drag the divider to resize the halves, or
double-click it for equal ones. Choose **View ▸ Two Up** again (**Single** in Search Commands), press
**Shift+Y**, or press the close button to go back to one.

**Copying a layer to another photo.** Drag it from **Layers**, or with the Move tool from the photo, onto
the other photo in Two Up or onto another document's tab. Rest on a tab and it opens, so you can choose the
place. A copy lands where you drop it, with its mask, styles and adjustments, as one step in that photo's
History; the photo it came from does not change. Text stays text.

**Panels and the performance HUD.** **Window ▸ All Panels** collapses or restores the dock; **View ▸
Performance HUD** (Pro menu; Search Commands in Essentials) adds a frame-timing readout. Both are checkable view toggles.

**The renderer error card.** If the rendering engine hits a fatal error, a centered alert explains it
and offers **Reload**. The render loop halts rather than looping on a broken context.

---

## View state, persistence, and reset

| State | Persists across a reload? |
| --- | --- |
| Rulers and pixel grid | Yes — saved locally on this device (defaults: rulers off, pixel grid off) |
| Guides visibility, guide snapping, annotations visibility, Performance HUD, Zen mode | No — they return to their defaults (guides/annotations/snapping on, Performance HUD/Zen off) |
| Two Up, its width, and its zoom and pan | No — off, equal halves |
| Before/After comparison and its split | No — off, split 50% |
| Zoom and pan | Per open tab, yes; across a reload, no — an image reopened as a flat file is fitted to the window |
| Panel dock width, collapsed panels, active Essentials panel, workspace choice, theme | Yes |
| Guides, annotations, and the viewport | Yes, in the saved `.gimpshop` project |

**Window ▸ Copy Workspace Summary** copies a text block that includes `Rulers:`, `Guides:`,
`Guide snapping:`, `Effects comparison:`, `Pixel grid:`, and `Performance HUD:` lines alongside the
dock state — the current experience (Essentials or Pro), dock visibility and width, the selected
Focus Dock panel in Essentials or the expanded/collapsed/focused accordion state in Pro, and any
drift from the reset defaults — useful when handing a setup to someone else. Palette searches such
as `focused panel handoff` or `reset drift handoff` reach it.

**Window ▸ Reset Workspace** asks first, and the confirmation names exactly what it will do, e.g.
*Reset workspace layout? This will hide rulers, enable guide snapping, hide the pixel grid, and turn
off the Before/After effects comparison. The current document, layers, and history stay unchanged.*
It does not change the Essentials/Pro choice, and it does not touch your guides or annotations.

**Edit ▸ Share Details ▸ Copy Document Status** (search `doc stats handoff`) includes a `Zoom:`
line with the current percentage.

---

## What can go wrong

**"I turned on the pixel grid and nothing happened."** The grid only draws at **800%** zoom or
higher, and a note says so when you turn it on from further out.

**"I can't drag a guide out of the ruler."** Start on a ruler strip, not the *px* corner, and let go over
the photo. Letting go on the ruler adds nothing.

**"I can't grab an existing guide."** Guides accept the pointer only while the **Move** tool is
active. With any other tool the click goes to the canvas.

**"My guide disappeared."** Dragging a guide outside the document bounds deletes it — that is the
documented removal gesture. **Cmd/Ctrl+Z** brings it back (**Move guide** / **Delete guide** are
history entries). Guides can also be dropped by a geometry change: crop, canvas resize, scale, flip,
and 90° rotation re-map guides and discard any that no longer fall inside the new bounds.

**"The New Guide dialog won't close."** It refuses and stays open on *Guide position must fall inside
the canvas.* or *A guide already exists at that position.* Adjust the value or cancel.

**"I placed an annotation and can't see it."** Two causes. Either **View ▸ Annotations** is off
— placement still works and still writes to history while pins are hidden — or the note's anchor is
outside the visible canvas. A pin whose anchor projects outside the viewport is hidden deliberately,
rather than being parked at the edge as a detached marker. Zoom out or **Fit on Screen** to bring it
back.

**"My annotation is in the wrong place after I cropped."** Guides are re-mapped by crop, canvas
resize, image scale, flip, and 90° rotation. Annotations are not part of those re-maps — a note keeps
the coordinate it was placed at. Coordinates are clamped into the image when a note is placed, moved,
or loaded from a project file, but not when the document's geometry changes underneath it.

**"Before and After is grayed out."** The disabled reason says which case you are in: *Open or create
a document to compare effects*, or *Add or enable an effect, layer style, or adjustment layer
to compare*. A document with only paint, crops, and transforms has nothing for the comparison to
bypass.

**"The comparison divider is gone."** If you pan or zoom so the split falls outside the visible
document, the divider parks itself at the edge of the Before region and its tooltip changes to *The
divider is outside the visible document. Use Arrow keys or drag this edge handle to bring it back.*
Its accessible name gains *, outside the visible document*.

**"The `\` peek got stuck."** It cannot: the peek is released on key-up, on window blur, and when the
tab is hidden.

**"Zoom won't go any further."** 2% and 6400% are hard clamps shared by every zoom route.

**"Keyboard shortcuts stopped working."** They are suppressed inside text fields and rich editors,
inside the Ask surface, and — apart from a small allowlist — while the **Project Hub** is
open. Click the canvas first.

**"Copy Navigator view summary failed."** The clipboard write is a browser operation and can be
refused; the app reports *Could not copy Navigator view summary.* and changes nothing.

**"The canvas went blank and there is a Reload button."** The WebGL2 renderer reported a fatal
error. The message is shown verbatim in a centered alert with a **Reload** button; rendering stays
halted until you reload rather than retrying into a broken context.

**"Nothing on the canvas responds during a long operation."** Long CPU filters and document
operations — Content-Aware Scale's seam carving, Content-Aware Fill, Dehaze, Equalize, and similar —
show a centered busy indicator; pointer sessions in progress are abandoned safely rather than
half-applied.

---

## Shortcut reference

These are the entries the in-app cheat sheet (**?** or **F1**) lists under **View**, plus the two
navigation tools. On Windows and Linux, **Cmd** reads as **Ctrl**.

| Action | Shortcut |
| --- | --- |
| Fit on screen | **Cmd+0** |
| Actual size | **Cmd+1** |
| Zoom in | **Cmd++** |
| Zoom out | **Cmd+-** |
| Show or hide rulers | **Cmd+R** |
| Show or hide guides | **Cmd+;** |
| Show or hide pixel grid | **Cmd+'** |
| Compare Before and After | **Y** |
| Hold to see Before; with a mask targeted, show its overlay | **\\** |
| Hold to see Before for the selected adjustment only | **Shift+\\** |
| Two Up: another open document beside this one | **Shift+Y** |
| Zen mode (distraction-free) | **F** |
| Zoom tool | **Z** |
| Hand tool | **H** |
| Search Commands | **Cmd+K** |
| Keyboard shortcuts cheat sheet | **?** or **F1** |

Guide and annotation editing keys (arrow nudge, **Shift+arrow** for 10 px, **Delete** to remove) are
described in their sections above; they apply to whichever guide or pin currently has focus.
