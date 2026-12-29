# Painting and retouching

Everything you do on the photo with a brush: painting, filling, taking away spots and wires, and making small places
lighter, softer or sharper.

**First, a layer of its own.** Press **New layer** in the **Layers** panel, or in the settings of Clone and Healing Brush.
Your photo then stays untouched, and you can fade the work or throw it away later.

## Which tool

| You want to | Tool | Key |
| --- | --- | --- |
| Take away a spot, dust or a scratch | **Healing Brush** | `J` |
| Copy one place over another | **Clone** | `S` |
| Bring one place back as it was when you opened the photo | **History Brush** | `⇧S` |
| Take away something bigger | Select it, then **Content-Aware Fill** ([below](#take-something-away)) | |
| Paint soft or hard strokes | **Brush** | `B` |
| Draw with a hard, stepped edge | **Pencil** | `N` |
| Rub something out | **Eraser** | `E` |
| Fill an even area with one color | **Bucket Fill** | `⇧G` |
| Lay a soft change from one color to another | **Gradient** | `G` |
| Make a place lighter or darker | **Dodge / Burn** | `O` |
| Make a place more or less colorful | **Sponge** | `⇧O` |
| Soften or sharpen a place | **Blur / Sharpen** | `⇧U` |
| Smear, as with a finger | **Smudge** | `R` |
| Push the photo itself around | **Liquify** | `⇧L` |

In Essentials the tools you do not see are under **⋯** at the end of the tools. Every key works in both.

## The brush in your hand

| To | Do this |
| --- | --- |
| Change the size | `[` and `]`, or the **Size** slider |
| Make the edge softer or harder | `⇧[` and `⇧]` |
| Set how strong it paints | Number keys: 5 is 50%, 0 is 100%, 4 5 quickly is 45% |
| Paint a straight line | Click where it starts, then ⇧-click where it ends |
| Stay level or upright | Press the mouse, then hold ⇧ while you drag |
| Take a color from the photo | ⌥-click with Brush, Pencil, Bucket or Gradient |
| Swap the two colors, or go back to black and white | `X`, or `D` |

**Opacity** is the most a stroke can reach. **Flow** is how fast it gets there while you go over a place. For soft shading,
keep opacity high and flow low. **More** has **Smoothing** against a shaky hand, **Spacing**, **Pen pressure** (what a pen
changes: size, flow, both or nothing) and **Symmetry**, which repeats your stroke on the other side of the photo or
around its middle.

A **mode** makes the paint mix with what is there: **Multiply** darkens, **Color** changes the color and keeps light and
shade. **Steady** turns a Brush or Eraser stroke into a smooth line, arc or circle when you hold still for half a second,
and keeps Dodge, Burn, Sponge, Blur, Sharpen, Color-mode Brush and mask strokes inside the edge where you began. Settings go back to their first values when you reload the page.

### Brush tips

The button with a small stroke opens the tips: **Round**, **Rough Round**, **Chalk**, **Soft Splatter**, **Bristle Fan**
and your own. **Import Tip…** takes a PNG: black paints, white does not. Up to 24 of your own are kept in this browser; they
are not part of the photo’s file. Brush and Eraser each remember their tip.

## Take something away

**A spot, a scratch or a fold.** Take the Healing Brush, make it a little bigger than the spot, and click. Drag once along a
scratch or a fold, starting beside the photo where it runs over the edge. **Spot Healing** finds good surroundings by
itself. If it takes the wrong ones, choose **Sampled** and ⌥-click the place it should copy from.

**The ring of a coffee cup.** Make the Healing Brush a little wider than the ring’s line and drag once round it. When you let
go, the brown is gone and the picture under it is still there. Wine, tea and ink that you can see through go the same way.

![The Healing Brush halfway along a white scratch in the sky of an old photo: where it has been, the scratch is gone](../screenshots/painting-heal.webp)

**Dust all over.** **Edit ▸ Retouch & Fix ▸ Find Specks…** rings what it finds. The slider goes from few to many; click a ring to leave
that speck alone. **Clean Specks** does them all in one step.

![An old seaside photo with a small ring around every speck, and a bar that offers to clean all of them](../screenshots/painting-specks.webp)

**A thing.** Select it with a little room around it and choose **Edit ▸ Retouch & Fix ▸ Content-Aware Fill**. It fills the hole from the
photo around it, on your computer and for free. On a plain sky or wall, it also clears a stain’s soft outer rim if your
selection sat slightly tight. A skirting board, the edge of a table, a horizon, or a round rim behind
the thing goes on if you can see it on both sides of the selection. Where the selection reaches the edge of the photo, one
side is often enough. With the 204 MB model for [larger areas](performance-and-privacy.md) on your computer, the hole is
filled in two ways and the better one stays. Press **Other Version** beside **Undo** to see the other one, and again to go
back. A quick mark by hand is enough: a soft shadow beside the thing goes with it, and so do small pieces the mark left out once
Ask’s object finder is on your computer. If a piece might be something else, it stays and the notice offers **Remove It Too**.
A rectangle is filled exactly as you drew it. **Smooth Fill** suits plain sky or a studio wall. For something large, or in front of a busy
background, take Clone and work piece by piece. In versions with the [image engine](general-image-editing.md), Ask can
do it for you; that uses an online service and can cost money.

**A thing in the wrong place.** Choose **Edit ▸ Retouch & Fix ▸ Move a Thing…** and press it. It comes off the photo with its shadow, the
place behind it is filled, and you drag it where you want it.

Where the place behind may still show, a message says so. Go over it with the Healing Brush.

**A place where nothing fits.** Use Clone: ⌥-click where to copy from, then paint. With **Same spot** every stroke starts
again from that place; with **Aligned** the source walks along with your brush. A crop or a turn takes the source along.

On a new layer, set both tools to **All layers**, or they find nothing to copy.

**You went too far in one place.** Take the History Brush and paint over it. That place comes back as it was when you
opened the photo, and everything else you did stays, also after a crop, a turn or a new size. To paint from a later
moment, click the small brush to the left of its step in [History](history-and-undo.md).

**Red eyes.** Select the eye and choose **Edit ▸ Retouch & Fix ▸ Remove Red-eye**.

## Fill with color

- **Bucket Fill**: click, and the even area under the pointer takes the front color. An outline shows beforehand what will
  be filled. Raise **Threshold** when too little is taken. **Everywhere** fills that color all over the photo.
- **Edit ▸ Fill…** (⇧Backspace) fills the selection with a color, black, white, gray, or from its surroundings.
  ⌥Backspace fills with the front color at once, ⌘Backspace with the back color. With nothing selected, the color goes on
  a new layer above your photo.
- **Gradient**: drag from where it starts to where it ends; ⇧ keeps it straight. The front color fades to nothing, so the
  photo stays; **Foreground to background** ends in the back color instead. The line stays, so you can pull its ends,
  change their colors and the shape, until you take another tool. **Custom colors** adds more than two.

All three put color into the layer for good. **Color Overlay** and **Gradient Overlay**, two
[layer styles](layers.md#layer-styles), color a layer and can be changed at any time.

## Light, color and sharpness in one place

Choose a soft brush. **Dodge** lightens, **Burn** darkens, and **Shadows**, **Midtones** and **Highlights** say which tones it
reaches. **Sponge** adds or takes color. **Blur / Sharpen** works once per stroke: let go and paint again for more. ⌥ swaps
the two halves of a tool while you press. Low settings and several strokes look better than one strong stroke.

These change the pixels for good, one undo step per stroke. To be able to turn the change down later, use an
[adjustment](adjustments.md) with a mask you paint.

## Push and pull: Liquify

**Push** moves the photo along with the brush. **Grow** and **Shrink** swell or pinch the place under it, **Twirl** turns it;
hold the button to go on, and hold ⌥ for the opposite. It has its own **Size** and **Strength**. Use a large brush and small
moves.

## Painting on a mask

Click the mask of a layer first. Then white shows the layer, black hides it, and gray does half. **Reveal** and **Hide** in
the settings choose the color for you, and **X** swaps them. Brush, Pencil, Eraser, Bucket and Gradient paint on masks; the
retouching tools work on pixels only. More in [Masks](layers.md#masks).

### Painting into one channel

In Pro, choose red, green or blue in the **Channels** panel, and Brush, Pencil, Eraser, Bucket, Dodge / Burn and Sponge
change only that one. Choose all of them again when you are done.

## If it does not paint

| What happens | Why |
| --- | --- |
| Nothing at all | The layer is locked, or it is a group, a text or an adjustment. The bottom row says what to choose |
| Content-Aware Fill asks for the photo’s layer | A text, a shape or a Smart Object is chosen. Click the photo in **Layers**, or press **Rasterize** |
| It paints only here and there | Something is selected. ⌘D lets it go |
| The photo gets holes, or parts come back | You are on the mask. Click the small picture of the layer |
| It paints a red veil | Quick Mask is on. Press `⇧Q` |
| Clone asks for a source | ⌥-click where it should copy from |
| *Nothing nearby fits here* | The spot is too big for the Healing Brush. Use Clone or Content-Aware Fill |
| The brush ring is gone | **Caps Lock** is on; it shows a fine cross instead |
