# Filters

Blur, sharpen, clean up, bend, or make a photo look painted or printed.

## See them all on your own photo

Choose the photo's layer, then **Filter ▸ All Filters…**. Every filter is a small picture of your photo. Go through the groups
at the top, press the one you like, and set it on the full photo.

![Twenty small pictures of the same dog on a beach, each with another filter and its name](../screenshots/filters-all.webp)

⌘F runs the last filter again. The filters you used last are listed in the **Filter** menu.

## Two kinds

| | Live filters | Photo filters |
| --- | --- | --- |
| Where | **Filter** menu (grouped by wish: **Light**, **Color**, **Sharp and Soft**, **Clean Up**, **Make It Art**, **Texture & Pixels**, **Distort**) | Same **Filter** wish groups (windows with **Apply Filter**, plus **Equalize**) |
| What they do | They sit on the layer as an [adjustment](adjustments.md) or add their own layer. Change, hide or delete them whenever you like | They change the pixels of the layer when you press **Apply Filter** |
| How to go back | Any time, in the **Adjust** panel | Undo, or an earlier step in **History** |
| Work on | Any layer but a group (**Smooth Skin** needs a photo layer) | A photo layer that is not locked |

Before a photo filter, copy the layer with **Layer ▸ Duplicate Layer**. Then the first photo stays, and you can
fade the copy.

Their windows stand beside the photo and show the result on it while you move the sliders. **Before** shows the photo
without the filter; many have ready settings as small pictures. With something selected, a filter changes only that part. A few
photo filters always work on the whole layer, and their window says so.

## Which filter for what

### Clean up

| You want | Take |
| --- | --- |
| Power lines, cables and wires | **Filter ▸ Clean Up ▸ Find Cables and Wires…** — click a line to leave it out, drag along a missed one, then **Remove** |
| Detail back in a photo that is a little out of focus or shaken | **Filter ▸ Sharp and Soft ▸ Recover Detail…**, or tell **Ask** "make it sharp"; it reads how the photo is blurred and undoes that. In a grainy photo it quiets the grain first |
| Less grain or JPEG squares from re-saving a photo | **Filter ▸ Clean Up ▸ Denoise…**; start with **Light** |
| Smooth out noise on flat surfaces | **Filter ▸ Clean Up ▸ Smooth Out Noise…** |
| Skin that looks rested, with its pores | **Filter ▸ Clean Up ▸ Smooth Skin** |
| A portrait without spots, shine and tired eyes | **Filter ▸ Clean Up ▸ Touch Up Portrait…** |
| Dust and small scratches | **Edit ▸ Retouch & Fix ▸ Find Specks…** ([how](painting.md#take-something-away)) |
| Light on a dark corner or a face in the shade | **Filter ▸ Light ▸ Add Light…**; drag on the photo to move the light. Choose it again later to change that light |
| Less haze in the distance | **Filter ▸ Light ▸ Dehaze…**; slide left to add soft haze |
| Another light in the sky, with its own clouds | **Filter ▸ Light ▸ Sky…**. It stays a group of adjustments you can change; choose it again later for another mood |
| A photo that is bright on one side and dark on the other | **Filter ▸ Light ▸ Even Out Light…** |
| A photographed letter, receipt, drawing or whiteboard | **Filter ▸ Clean Up ▸ Clean Up a Page…**; drag corners, pick a look, keep as a layer or save as PDF |
| More detail in flat, gray places | **Filter ▸ Light ▸ Local Contrast…** |
| Smooth surfaces with sharp edges | **Filter ▸ Sharp and Soft ▸ Surface Blur…** or **Smooth, Keep Edges…** |
| Single wrong pixels or speckles | **Filter ▸ Clean Up ▸ Median…** |
| A cut-out in the light of the photo behind it | **Filter ▸ Color ▸ Match Color to Layer Below**. It stays an adjustment |
| A photo in the colors of another one | **Filter ▸ Color ▸ Match Color to Reference…**, with the other photo open |
| The same edit as on a finished photo | **Filter ▸ Color ▸ Learn From a Pair…**, with that photo before and after its edit |

**Smooth Skin** finds the skin by itself and leaves eyes, brows, lips and hair alone. Set **Smoothing** and **Spot size**; if it finds
no skin, select the place and choose it again. Take away single spots with **Touch Up Portrait** instead.

**Touch Up Portrait** removes red spots by itself and shows a ring round each: click a ring to undo it. Moles and freckles stay
unless you click them. Draw a line under each eye to lighten the shade there. The shape of the face stays as it is, and each
touch-up is a layer you can fade or delete later.

### Sharpen

| You want | Take |
| --- | --- |
| An out-of-focus or slightly shaken photo | **Filter ▸ Sharp and Soft ▸ Recover Detail…**: reads the blur and brings back real detail |
| A photo that is a little soft | **Filter ▸ Sharp and Soft ▸ Unsharp Mask**: a radius of 1 to 2, then raise the amount |
| One quick sharpening | **Filter ▸ Sharp and Soft ▸ Sharpen** |
| Only the edges | **Filter ▸ Sharp and Soft ▸ High Pass**, with the layer set to **Overlay** |

Sharpen brings out edges while leaving flat walls, skies, and smooth skin quiet. Sharpen last, at 100% zoom, after you have made the photo its final size. Halos along edges mean it was too much.

### Blur

| You want | Take |
| --- | --- |
| Everything soft | **Filter ▸ Sharp and Soft ▸ Gaussian Blur** |
| Movement | **Motion Blur** for a direction, **Radial Blur** for turning or rushing towards you |
| A street like a toy town | **Tilt-Shift** |
| A soft background behind a person or a thing | **Filter ▸ Sharp and Soft ▸ Background Blur…** |

**Background Blur** finds what stays sharp by itself, or takes what is selected. The line on the photo is where it touches the
ground: drag it if it lies wrong, or set **Ground Line** to 0 when there is no ground. The blur is a layer of its own; erase on it
and the photo is sharp there again.

### Give it a look

- **Light and mood** (**Filter ▸ Light**): Vignette, Glow, Light Leak, Lens Flare.
- **Print and drawing** (**Filter ▸ Make It Art**): Halftone, Color Halftone, Comic, Sketch, Ink Sketch, Crosshatch, Pen Dots.
  Paint by Numbers turns a photo into numbered fields with their list of colors, and saves an A4 or Letter PDF. On portraits, small dark details such as eyes, nostrils and the mouth line are filled in dark gray instead of cramped with tiny numbers.
- **Painting** (**Filter ▸ Make It Art**): Oil Paint, or Brush Painting to follow the shapes in the photo.
- **Shapes and graphic** (**Filter ▸ Make It Art**): Low Poly, Cell Mosaic, Fewer Colors, Posterize, Threshold, Solarize.
- **Grain, screen and pixels** (**Filter ▸ Texture & Pixels**): Film Grain, RGB Noise, HSV Noise, Spread, Pixelize, Pixel Art, Pixel Sort, Dither, CRT Scanlines, Glitch.
- **Relief and technical** (**Filter ▸ Texture & Pixels**): Emboss, Edge Detect, Clouds, and in Pro Thin Outlines and Normal Map (for 3D work).

### Bend it

**Filter ▸ Distort** holds Twirl, Ripple, Waves, Pinch / Bulge, Kaleidoscope, Polar Coordinates, Lens Distortion and Chromatic Aberration. **Filter ▸ Clean Up ▸ Lens Correction** takes out what a real lens
does: curved walls (**Curvature**, **Edge curvature**), dark corners (**Brighten**) and color rims. Choose **Auto** to measure the bend from the straight edges in the photo, or set it by eye along a straight line in the
photo. **Lens Distortion** adds or removes the curve only.
To push one place around by hand, use [Liquify](painting.md#push-and-pull-liquify).

## Fill and repair with a selection

**Content-Aware Fill**, **Smooth Fill** and **Remove Red-eye** under **Edit ▸ Retouch & Fix** need a selection first. They are explained in
[Take something away](painting.md#take-something-away).

## The same filter on many photos

- [Copy the adjustments](adjustments.md#the-same-on-other-photos) of one photo and paste them on others.
- Keep a set of filters as a [look](presets-and-looks.md).
- For whole folders, see [Repeat your steps on other photos](automations.md).

## If something does not work

| What happens | Why |
| --- | --- |
| A photo filter row in **Filter** is gray | It needs a photo layer. Text, shapes, groups and adjustments have no pixels of their own; a locked layer needs unlocking |
| The filter looks weaker in the saved photo | You judged it at a small zoom. Look at 100% |
| It takes long | Large photos take a few seconds. **Cancel** beside the turning circle stops it and changes nothing |
| *The photo changed before this edit could start* | Something else was changed in the meantime. Nothing was done; run it again |
| Edges show after it was used on a selection | The selection was hard. Undo, [feather it](selections.md#make-the-edge-better), try again |
