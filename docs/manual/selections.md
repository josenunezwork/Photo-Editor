# Selections

A selection says which part of the photo you mean. While one is there, painting, filters, fills and deleting reach only
the part inside it. A moving dashed line shows where it is. To hide part of a layer for good, turn the selection into a
[mask](layers.md#masks); to keep it for later, [save it](#saved-selections).

## Pick the quickest way

| You want | Use |
| --- | --- |
| The person, animal or product | **Subject**, in the settings of every selection tool, or **Select ▸ Subject** |
| Everything around it | **Background**, beside it |
| The sky | **Select ▸ Sky…** |
| A thing you can brush over | **Quick Selection**, `Q` |
| A plain, even background or one flat color | **Magic Wand**, `W` |
| One color all over the photo | **Select ▸ Color Range…** |
| A box, a circle or an exact size | **Marquee**, `M` |
| A shape with straight sides, or one you draw by hand | **Lasso**, `L` |
| A clear edge that you follow with the pointer | **Magnetic Lasso**, `⇧W` |
| Something to paint, with soft parts | [Quick Mask](#paint-a-selection-quick-mask), `⇧Q` |

It is normal to mix them: start with **Subject**, then add what it missed with another tool.

## Subject, background and sky

These run on your computer; nothing is sent anywhere. The first time takes a moment longer. On a busy background, it may
offer a one-time 176 MB download for a stronger on-device finder; nothing downloads unless you press **Download**.

1. Press **Subject**. A selection appears around the main thing. The shadow it throws on the table is left out
   where the app can tell the two apart.
2. If the app is unsure of the edge it says so and opens **Mend Cut-Out**. Paint with **Add** over what is missing and with
   **Take Away** over what does not belong. **Follow Edges** makes the brush stop at edges. **Choose Parts** lets you click
   whole pieces in or out. Press **Keep Selection** when it is right.
3. Use the bar on the photo: **Cut Out** hides the rest behind a mask, so nothing is lost.

Here **Subject** finds the shoe, and **Cut Out** in the bar takes the background away:

![The Select menu opens, Subject puts an outline around a red shoe, and after Cut Out the shoe stands alone](../screenshots/selections-cut-out.webp)

**Select ▸ Sky…** finds the sky with its clouds, down to trees, roofs and hair, and says so when a photo has none. Raise
**Strictness** when too much is taken. Some versions of the app also have **Select Object…**, which marks a thing you click
or draw a box around. It needs an extra model that has to be set up first; **Quick Selection** works without.

Subject works best on one clear thing against a different background. In front of a plain wall or sky, loose hair keeps its single strands. On glass, thin wires, or hair of the same color as
what is behind it, finish by hand.

## The bar on the photo

A bar with the next steps appears as soon as something is selected. Rest on a button to read its name.

- **Cut Out** hides everything else behind a mask. If the layer has a mask already, **Mend by Brush** is there instead.
- **Content-Aware Fill** takes away what is inside and fills the hole from around it.
- **Layer via Copy** (⌘J) puts a copy on its own layer; beside it are copy and **Crop to Selection**.
- **Feather** and **Modify** change the edge. **Invert** and **Deselect** stand at the end.

Essentials has a shorter bar, with **Ask About This Area…** to say in words what should happen there.

## Add, take away, start again

The four small squares at the left of a tool’s settings say what the next drag does: start new, add, take away, or keep
only where both overlap. Faster with keys: hold **⇧** to add, **⌥** to take away, both for the overlap. Quick Selection adds
by itself; hold **⌥** to take away.

| To | Press |
| --- | --- |
| Select everything | ⌘A |
| Select nothing | ⌘D |
| Bring the last one back | ⇧⌘D |
| Swap inside and outside | ⇧⌘I |
| Move only the outline | Drag inside it with a selection tool, or use the arrow keys. Move with `V` moves the picture instead |

## The tools

**Marquee.** Drag a box, or an ellipse. While dragging, ⇧ keeps it square, ⌥ draws from the middle and the space bar moves
it. **Size** offers fixed shapes such as **Square** or **4:3**. **Exact size…**, under **More**, asks for the numbers.

**Lasso.** *Freehand*: drag around the thing; with **Steady** on, a rough loop settles onto clear edges nearby when you let go, and Undo first gives back the line you drew. *Polygon*: click the corners; ⇧ keeps lines at 45°, Backspace takes the last
corner back, Enter or a double-click closes. *Circle*: draw a rough ring around a thing and the app finds its edge.

**Magnetic Lasso.** Click on the edge, move along it and click now and then; the line sticks to the edge. Enter closes it.
Raise **Contrast** when the edge is faint.

**Magic Wand.** Click a color. **Threshold** says how different a pixel may be: raise it when too little is taken.
**Touching** takes only what is joined to the place you clicked, **Everywhere** the whole photo. **All layers** looks at what
you see, **This layer** only at the chosen layer. While you point, a dashed line shows what a click would take.

**Quick Selection.** Click a thing to select the whole of it, **⇧**-click to add another, or paint over it; the selection grows to its edges. When an object sits on or inside another, clicking the same place a second time selects the larger whole. `[` and `]` change the brush size.

**Feather**, in the settings of most tools, makes the edge soft from the start. Leave it at 0 for products.

**Color Range…** takes a color from the whole photo. Click the color in the photo; ⇧-click adds a second shade and
⌥-click takes one out. Then set **Threshold** until the outline goes round what you want, and press **Select Colors**.
**Luminosity** (⌥⌘2) selects by brightness: light parts fully, dark parts hardly.

## Make the edge better

With something selected, **Select ▸ Refine Edge…** (⌥⌘R) opens the **Refine Selection** panel over the photo (before that, **Refine Selection** is gray):

![The Hair Brush beside a woman's curls: what is not selected lies under red, and the Refine Selection panel stands at the left](../screenshots/selections-refine-edge.webp)

| Choice | What it does |
| --- | --- |
| **Refine Edge** | Follows fine detail along the edge. **Hair Brush**: paint over hair or fur, from the selected part to just past the tips. **Mark Area** keeps it to one place |
| **Feather** | Softens the edge evenly |
| **Grow**, **Shrink** | Moves the edge out or in. Shrink by 1 or 2 when a rim of the old background shows |
| **Smooth** | Takes out jagged corners and specks |
| **Border** | Keeps only a band along the edge |

**View** shows the result as a dashed line, under red, on black, on white, or in black and white. Black shows light rims
best, and white dark ones. **Apply** keeps it, and **Cancel** or Escape closes the panel. **Select ▸ Transform Selection**
scales and turns the outline without touching the photo: drag the handles and press Enter.

## Paint a selection: Quick Mask

Press **⇧Q**. What is *not* selected turns red. Now paint with the Brush: white selects, black takes away, **X** swaps them,
and a brush with low opacity selects partly. A red subject? Change the red to yellow, green or blue in the tool's settings.
Press **⇧Q** again to go back to the dashed line.

Only Brush, Pencil and Eraser work here. If a tool will not paint and the photo is red, Quick Mask is still on.

## Saved selections

**Select ▸ Saved Selections ▸ Save Selection…** keeps up to 8 per photo under a name, and they go into the project file.
**Load Selection…** brings one back, on its own or added to, taken from or crossed with what is selected now.
**Manage Saved Selections…** renames and deletes them.
They go along when you turn, flip, crop, straighten or resize the photo, by hand, with Make Shop-Ready or with Ask. One that
lies wholly outside after a crop is empty then, and so are all of them after Content-Aware Scale: a message says so, the list
shows “Empty”, and Undo brings them back.

## From layers, and into them

- **Select ▸ Alpha to Selection** selects what a layer covers. ⌘-click on a layer's small picture does the same.
- **Layer ▸ Masks** selects the box around a layer (**Layer Bounds to Selection**). For a text or a shape, the **Adjust** panel has a button that
  turns its outline into a selection.
- **Edit ▸ Copy & Paste More ▸ Paste Into Selection** (⌥⇧⌘V) puts a copied picture inside the selection, for example a view into a window.
  Drag it with Move; the window stays where it is.
- **Select ▸ Replace Background…** puts a color, transparency, or another photo behind the subject. With **Photo…**, choose an open photo or a file from your computer, drag and size it behind the subject, and turn light, softness, grain, or shadow off with one click.

## If something does not work

| What happens | Why |
| --- | --- |
| Nothing can be painted | A selection is somewhere else, or everything was inverted away. Press ⌘D |
| No dashed line, but the bar is there | Less than half of every pixel is selected, for example after a very soft brush in Quick Mask |
| The Magic Wand asks for a pixel layer | It looks at one layer only, and a group or an adjustment has no pixels. Choose the photo, or **All layers** |
| *No pixels match* in Color Range | Raise **Threshold**, or pick the color again |
| The Magnetic Lasso runs straight | The last click is too far away. Click more often |
| An edited spot has a hard border | The selection had a hard edge. Undo, feather by 2 to 5 px, and do it again |
