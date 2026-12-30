# Layers

A layer is a sheet that lies over your photo. What you put on a sheet of its own can be moved, faded, hidden or thrown
away later, and the photo below stays as it was. The **Layers** panel lists the sheets, the topmost first.

## Work above the photo

1. Open a photo. It is one layer.
2. Press **New layer**, the first of the small buttons at the foot of the panel, and paint or retouch there. Clone and
   Healing Brush have **All layers** in their settings, so they can take from the photo and leave the repair on the new
   sheet.
3. Press **New adjustment layer** in the same row and choose one, such as **Curves**. It changes everything below it, and
   you can open it again at any time.
4. Press the eye of a layer to see the photo without it.

## What a row shows

![The Layers panel: a group with its mask, a text layer at 60%, a Curves layer and the photo with a padlock](../screenshots/layers-panel.webp)

| Part | What it does |
| --- | --- |
| Eye | Shows or hides the layer. ⌥-click shows only this one. Press and drag along the eyes to change several |
| Small picture | Click it to work on the layer itself. Double-click it for the layer’s styles, or for the words of a text layer |
| Second small picture | The layer’s mask, if it has one. Click it to paint on the mask |
| Name | Click to choose the layer, double-click to rename it. Tab goes on to the name of the next one |
| Small line under the name | Only what is unusual: opacity, blend mode, a mask, adjustments, styles |
| Padlock | The layer is locked. Click it to unlock |

Right-click a row for everything that can be done with it.

**Several at once.** ⇧-click takes all rows up to that one, ⌘-click adds or removes one, and ⌥⌘A takes every layer.
Opacity, blend mode, eye, lock, label, moving, duplicating and deleting then act on all of them. On the photo, a drag
from any of them moves them all, and a click on one chooses that one alone.

## Kinds of layers

| Kind | How to get one |
| --- | --- |
| Pixels | **New layer**, or drop a photo on the open one. **Layer ▸ Add to Photo ▸ Add from Another Photo…** takes only what you click in it and fits its light to your photo |
| Adjustment | **New adjustment layer** at the foot of the panel, or **Layer ▸ Add to Photo** |
| Text | The Text tool, or **Layer ▸ Add Text Layer…** ([Text and shapes](text-and-vector.md)) |
| Shape or path | The Shape and Pen tools |
| Badge | **Layer ▸ Add to Photo ▸ Add Badge…**: a price, a discount or a "New" |
| QR code or barcode | **Layer ▸ Add to Photo ▸ Add QR Code…** |
| Frame | **Layer ▸ Add to Photo** (Rectangle, Rounded, or Circle Frame): a shape that a photo fills. Drop a photo on it; double-click to move the photo inside |
| Group | The folder button: a new empty group, or a group of the chosen layers |

⌘J puts a copy of the selected area on its own layer, or copies the whole layer when nothing is selected. ⇧⌘J cuts the
area out of the photo and onto its own layer.

## Order and groups

- Drag a row up or down. The line shows where it will land. Hold ⌥ to leave the layer there and drop a copy.
- ⌘] and ⌘[ move a layer up and down, with ⇧ to the top and the bottom.
- ⌘G puts the chosen layers in a group and ⇧⌘G takes the group apart. Drag a row onto the middle of a group to put it
  inside.
- The small arrow folds a group. ⌥-click it to fold or open all of them.

A new group is **Pass-through**: its layers mix with the photo as if there were no group, and lowering the group's
opacity or adding a mask fades or limits that result over what lies below. Choose **Normal** for the group and its
layers mix only with each other; a group with a style or adjustment of its own also works that way.

## Opacity and blend modes

The slider at the top of the panel fades the chosen layer. With a layer tool in your hand, the keys 1 to 9 set 10% to 90%
and 0 sets 100%; two quick digits make 45%.

The list beside it is the blend mode: how the layer mixes with what lies below. Rest on a mode, or walk through the list
with the arrow keys, and the photo shows it. Click to keep it; **Esc** leaves everything as it was. ⇧+ and ⇧− go through
the modes without opening the list.

| You want | Try |
| --- | --- |
| Shadows, or black lines on white paper, on top of a photo | **Multiply** |
| Light, sparks or a flare on black | **Screen** |
| More contrast, or a texture | **Overlay**, **Soft Light** |
| New color, same light and shade | **Color** |
| New light and shade, same color | **Luminosity / Value** |

**Legacy**, at the end of the list, holds the older versions that some imported files need.

You can also reach **Set Layer Opacity**, **Set Layer Blend Mode**, **Place Layer** and **Turn Layer** from **Search Commands** and automations.

## Masks

A mask hides part of a layer without deleting it. White shows, black hides, gray is in between.

Here a **Black & White** layer gets a mask, and black paint on the mask brings back the yellow of the cushion:

![A layer has turned a photo black and white; a brush paints on the layer's mask, and a cushion gets its yellow back](../screenshots/layers-mask.webp)

1. Choose the layer.
2. Press the mask button at the foot of the panel and choose **Reveal All**. If part of the photo is selected, **Reveal
   Selection** keeps only that part visible. **Hide All**, or a ⌥-click on the button, starts with everything hidden.
3. Paint with the Brush: black hides, white brings back. **X** swaps the two colors.
4. Click the layer’s small picture when you want to paint on the photo again. **Paint goes to the mask** or **Paint goes
   to the pixels**, under the list, says where you are.

| To | Do this |
| --- | --- |
| See the mask alone | ⌥-click it |
| See the hidden parts in red | Press `\` while the mask is chosen |
| Turn it off and on | ⇧-click it |
| Turn it into a selection | ⌘-click it |
| Copy it to another layer | ⌥-drag it there |
| Soften it, thin it or turn it around | Click **Paint goes to the mask** for **Mask feather**, **Mask density** and **Invert Mask** |
| Move it without the layer | Click the link between the two small pictures, then drag with the Move tool |
| Make it permanent, or drop it | Right-click it: **Apply Layer Mask** or **Delete Layer Mask** |

## Clip a layer to the one below

A clipped layer shows only where the layer below it has something: a photo inside letters, or shading on one cut-out.
⌥-click the line between two rows, or press ⌥⌘G. The same again lets it go.

An adjustment layer has a choice of its own, **Adjustment Scope** in its right-click menu: everything below, only its
group, or only the layer it is clipped to.

## Put a layer behind something in the photo

Words behind a person’s head, or a product in front of a new sign:

![A running shoe stands in front of the word VITAL; the Layers panel has the word in a group with a mask in the shape of the shoe](../screenshots/layers-put-behind.webp)

1. Place the words or the picture over the photo and choose their layer.
2. **Layer ▸ Masks ▸ Put Behind…**
3. Click what should stand in front. Do it again for a second thing.

The layer goes into a group whose mask holds back what stands in front, so you can still move and edit it. If an edge is
wrong, paint on that mask.

**Layer ▸ Put on a Surface…** prints a picture or words onto a thing in the photo. Press the thing: a mug or bottle is wrapped
around, anything else gets four corners to drag, and **Wrap Around It** bends the print where a round thing was not found. Words on
a flat surface stay text; wrapped words become a picture.

## Layer styles

Shadows, glows, outlines, bevels and color overlays that follow the layer’s shape and stay editable. Choose a layer and
open **Layer styles** in the **Adjust** panel. The letters there wear ready-made styles; rest on one to see it on the
photo. **Add layer style** adds a single one with its own sliders.

- **Layer Styles** in a row’s right-click menu adds a soft shadow, stroke or outer glow, or copies styles between layers. Click **fx** on a row to open its styles again.
- **Style Selected Layers…**, under **Layer tools**, gives several layers the same style.
- **Layer ▸ Add to Photo ▸ Add Contact Shadow** draws a soft shadow where a cut-out product touches the ground.

A group has no styles of its own; merge it first, or give the style to a layer inside.

## Blend If

**Blend If**, in the **Adjust** panel, hides a layer by brightness, without a mask. Under **This Layer**, raise the black
end to hide the layer’s dark parts, or lower the white end to hide its light parts. **Underlying Layer** does the same by
the brightness of what lies below. Pull the two halves of a handle apart for a soft change.

## Smart Objects

Scaling, turning and adjusting never wear a layer out here, so you do not need a Smart Object for that. **Convert to
Smart Object** (find it with ⌘K, or in Pro under **Layer ▸ Groups & Merge**) adds one thing: no tool can paint on the
layer’s pixels. On a Smart Object, **Edit Contents** (which opens it in a tab of its own) and **Commit Contents…** (which
puts the result back) are under **Layer ▸ Smart Objects & Text** in Pro, or via ⌘K. To change the picture and keep place,
mask and styles, use **File ▸ Replace Contents…**.

## Merge layers

| Command | What you get |
| --- | --- |
| **Merge Down**, ⌘E | The layer and the one below become one. With several chosen, all of those become one |
| **Merge Visible** | Everything you see becomes one layer |
| **Stamp Visible**, ⌥⇧⌘E | A new layer that shows everything, and all the others stay |
| **Flatten Image** (Image menu) | One layer, for good. Export does not need it |

**Layer ▸ Groups & Merge ▸ Line Up Photos…** turns, moves, scales and tilts two or more chosen photos of the same place so what did not
change sits together, with a sliding line to compare them, an optional crop to what they share, optional light and color
matching, and manual point pairs when too little matches on its own. One product in up to eight colors lines up too, and each keeps its
own color when you match the light.

**Photographic Merge…**, under **Layer tools** (or the one-click commands under **Layer ▸ Groups & Merge** and **Search Commands**), lines up photos of the
same view automatically—from a tripod or by hand—and joins them into one layer: **Exposure Fusion** (two to eight shots)
for dark, normal and bright shots—with a live preview, a Natural-to-Strong tone balance slider in **Photographic Merge…**, and any shot that does
not match named and left out—**Focus Stack** (two to eight shots) for shots sharp in different places,
**Take People Away** (three to eight shots) to remove what moved, and **Less Noise** (four to twelve shots) to average
grain away into one clean photo.

## Lock and label

The two padlocks under **Layer tools** lock the whole layer, or only its empty parts (`/`), so that paint stays inside
what is there. **Labels** in the right-click menu colors the row. With the empty parts locked, Gradient, Healing,
Clone, Blur, Sharpen, Smudge, Liquify and photo filters change only colors; the soft edges stay as they were.

## Find a layer

The magnifying glass at the top of the panel searches names, words in text layers, and kinds: `text`, `hidden`,
`multiply`, `mask off`. Rows cannot be dragged while a search is on; clear it first.

## If something does not work

| What happens | Why |
| --- | --- |
| Painting does nothing | The layer is locked, something else is selected, or you are painting on the mask. The bottom row says which |
| A mask changes nothing | It is turned off, and its small picture is crossed out. ⇧-click it |
| A blend mode does nothing | Nothing lies under the layer at that place |
| Merge Down is gray | The layer below is a group, or there is none on the same level |
| Layers from a Photoshop file look different | Not everything in such a file can be kept. The report after opening names what changed |

All keys are on [their own page](shortcuts-and-command-palette.md).
