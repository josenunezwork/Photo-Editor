# Adjustments

An adjustment changes light or color without touching the photo underneath. You can open it again tomorrow, turn it down,
switch it off or throw it away. Adjustments live in the **Adjust** panel.

## Four quick ways to a better photo

- **Filter ▸ Choose by Eye…** shows your photo lighter, darker, warmer, cooler and so on. Click the version you like better,
  as often as you want.
- **Filter ▸ Color ▸ Quiet a Thing…** makes a loud object less noticeable: click it, and it takes on the colors and light
  around it, as a masked adjustment layer you can change later. Faces and skin are never changed.
- **Filter ▸ Auto Fix ▸ Auto Levels** (⇧⌘L) sets the darkest and the brightest point, **Auto Color** (⇧⌘B) fixes missing light, haze, clipping or a color cast while leaving a balanced photo unchanged,
  **Auto Contrast** (⌥⇧⌘L) changes only the contrast, and **Auto White Balance** only the color of the light. Each adds an
  adjustment you can open and change.
- Click a picture under **Looks** and set **Strength**. See [Looks](presets-and-looks.md).
- Tell [Ask](ask.md) what you miss: `lift the shadows`, `a bit warmer`.

## Add one and change it

1. Choose the photo's layer.
2. Press **Add** in the **Adjust** panel and pick one. The list shows each as a picture of your photo, and you can type to
   search. The same ones are in the **Filter** menu (**Light**, **Color** and the other groups), and in **Search commands** (⌘K).
3. Move the sliders and watch the photo. A small bar on the photo makes the change weaker or stronger with **Less** and
   **More**.

Here **Saturation** goes down until the shoe is gray, then up until its red is stronger than before:

![The Saturation slider goes down and up, and a red shoe turns gray and then a stronger red with it](../screenshots/adjustments-slider.webp)

| To | Do this |
| --- | --- |
| Set an exact number | Click the number and type. `+10` or `*2` works too |
| Put one slider back | Double-click its name |
| Put the whole adjustment back | The round arrow at its top |
| Make it weaker as a whole | **More settings ▸ Strength** |
| Hide it for a moment | Its eye. The eye at the top of the panel hides all of them |
| See only this one | The button beside that eye, **Solo**. It never changes the file |
| Change the order | Drag it in the list, or use **⋯**. The list runs from top to bottom |
| Compare with the photo as it was | Hold `\`. Hold ⇧ with it to leave out only this adjustment |

## On one layer, or on everything below

- **Added to a layer**, it changes only that layer and goes where the layer goes.
- **On a layer of its own**, it changes everything below it. Press **New adjustment layer** at the foot of the **Layers**
  panel, or press the layers button on a picture in the **Add** list. Fade it with the layer's opacity, and
  [paint on its mask](layers.md#masks) to keep it away from faces.

By default an adjustment layer reaches all layers below. **Adjustment Scope**, in its right-click menu, narrows it to its
group or to the one layer it is clipped to.

## Only part of the photo

Select the part first, then add the adjustment. It keeps that place after you deselect, soft edges included, and moves along
when you move or crop the photo. **Selected area** in the list marks it. Its **⋯** menu has **Select This Area**, **Use
Current Selection** and **Cover Whole Layer**.

## Which adjustment for what

| You want | Take |
| --- | --- |
| Lighter or darker, more punch | **Brightness-Contrast** |
| Light measured as in a camera | **Exposure** |
| Real black and real white | **Levels** |
| Full control over light | **Curves** |
| Dark parts lighter, bright sky calmer | **Shadows-Highlights** |
| More texture, without halos | **Clarity** |
| Stronger muted colors, sparing those already strong | **Vibrance** |
| One color stronger, or another hue | **Hue-Saturation** |
| Warmer or cooler light | **White Balance** |
| A tint in the shadows, middle or highlights | **Color Balance**, **Split Toning** |
| Fine work on one color, as in print | **Selective Color** |
| A good black and white | **Black & White**: say how light each color becomes |
| A photo in two or three colors | **Gradient Map**, **Tritone**, **Sepia** |
| A colored glass in front of the lens | **Photo Filter** |
| Channels mixed by hand | **Channel Mixer** |
| Graphic effects | **Threshold**, **Posterize**, **Solarize**, **Invert** |
| One plain color over everything | **Color Fill** |

Blur, sharpening, grain, distortion and drawn styles work the same way; they are on the page [Filters](filters.md).

### White balance

Drag the ring in the colored field: left is cooler, right is warmer, up is more magenta and down more green. Faster: press
the picker beside the numbers and click something in the photo that should be plain gray or white, such as paper, a
plate or a wall.

**Filter ▸ Auto Fix ▸ Auto White Balance** looks for something gray by itself. Under a strong yellow lamp it leaves some of the warmth,
and when there is nothing gray to go by, it changes nothing.

### Levels

Under the picture of the tones stand three handles. Pull the black and the white one in to where the hills begin, then move
the middle one until the photo looks right. **Auto** does the two ends for you. The lower bar makes black less black and white
less white, for a faded look.

### The Curves editor

Left is dark, right is bright. Click the line to add a point; pull it up for lighter, down for darker.

![The curve as a soft S over the hills of the photo's tones, beside a desk with a lamp and an open notebook](../screenshots/adjustments-curves.webp)

- **More contrast**: a point on the left a little down, a point on the right a little up.
- **Adjust on photo**: press on a place in the photo and drag up or down. The curve bends for just those tones.
- **Curve preset** has ready shapes to start from.
- Take a point off by dragging it out of the box, or with Delete. Arrow keys move the chosen one in small steps.
- The colored dots switch to red, green or blue alone, to take out a tint or add one.

### Color tables from elsewhere

**Import LUT File…**, at the foot of the **Add** list, loads a `.cube` file of up to 2 MB from another program or a camera maker.
It becomes an adjustment like the others.

## The same on other photos

1. On the finished photo choose **Edit ▸ Copy & Paste Edits ▸ Copy Adjustments** (⇧⌘C).
2. In another open photo choose **Edit ▸ Copy & Paste Edits ▸ Paste Adjustments…** (⇧⌘V), or **Paste Adjustments to Other Photos…** for all of
   them. A window shows each photo before and after; untick what you do not want.
3. **Edit ▸ Copy & Paste Edits ▸ Give This Edit to…** copies the edit and offers it to the other photos of the project without
   opening them, or to your other open photos when the photo is not in a project. Each keeps its earlier version. In a photo with layers the edit goes on the layer that was chosen last.
   In a project, words, badges, shapes and placed pictures such as a logo go along: in the same corner and as large on each photo.

Crops, paint and masks stay behind. Auto Levels and the other **Auto** steps are measured again on each photo that gets them. Save a mix you like as a [look](presets-and-looks.md) instead when you will need it again.

## Good to know

- **The order matters.** Contrast before color gives another photo than color before contrast.
- The **histogram** in the panel shows how the tones are spread. A tall edge at the far left or right means detail is lost
  there.
- Photo filters in **Filter** (those with **Apply Filter**, plus **Equalize**) change the pixels for good, unlike everything on this page. See
  [Filters](filters.md#two-kinds).

## If something does not work

| What happens | Why |
| --- | --- |
| Only a part of the photo changes | Something was selected when you added it. **⋯ ▸ Cover Whole Layer** |
| Auto does nothing | Choose the photo's layer first, not a group or an adjustment |
| A slider changes nothing | Its **Strength** is 0, its eye is closed, or the layer is hidden behind another |
| With a group chosen, **Add** makes a new layer | A group holds no adjustments of its own, so it gets one in front |
| *This adjustment has no settings* | **Invert** has none. Use **Strength**. On an adjustment layer, ⌘I inverts its mask instead of the photo beneath |
| An imported color table is refused | Only 3D tables with 2 to 32 steps are read |
