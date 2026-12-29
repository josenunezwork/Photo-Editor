# Move, resize and crop

Moving a layer, making it larger or smaller, cutting the photo to shape, and changing how many pixels it has.

## Which one do I need?

| You want to | Use |
| --- | --- |
| Move one thing | **Move**, `V` |
| Make a layer larger, turn it, flip it or lean it | **Free Transform**, ⌘T |
| Cut the photo to a better frame, or level it | **Crop**, `C` |
| Fewer pixels, for the web or an email | **Image ▸ Image Size…**, or simply choose a size while [exporting](saving-and-export.md) |
| More room around the photo, or make it square without cutting | **Image ▸ Canvas Size…** |
| The same picture as a square, a story and a banner | **Image ▸ Same in Another Size…** |
| Turn or flip the whole photo | **Image ▸ Rotate & Flip** |
| Cut off an empty border | **Image ▸ Trim…** |

**What stays sharp.** Moving, turning, scaling and cropping keep all the pixels of a layer: you can make it small today and
large again tomorrow. Three commands do change them for good: **Image Size**, **Content-Aware Scale**, and **Crop Layer**.
Undo brings all of them back.

## Move

Drag. With **Auto-select** on, the layer you press on is the one that moves; turn it off to move only the layer chosen in
the panel, whatever lies over it. The photo under everything stays where it is until you have clicked it.

| To | Do this |
| --- | --- |
| Go straight | Hold ⇧ while dragging |
| Leave a copy behind | Hold ⌥ while dragging |
| Go one pixel, or ten | Arrow keys, or ⇧ with them |
| Move without snapping | Hold ⌘ while dragging |
| Move with another tool in your hand | Hold ⌘ and drag |
| Move only a piece of the photo | Select it, then drag inside it |
| Pick a layer under another one | Right-click the photo and choose it under **Select Layer** |

Lines appear when the layer lines up with the photo, with another layer, or stands in the middle, and when the spaces
between three things are equal. **X** and **Y** in the settings take exact numbers.

**Align** in the settings lines up one layer with the photo, or several with each other, and spreads three or more evenly.
With several layers selected, **Each** gives all of them one width (**W**) or one height (**H**), each in its own shape.
The same buttons stand under **Layer tools** in the Layers panel.

## Free Transform

Press ⌘T. The layer gets a frame.

| Drag | What happens |
| --- | --- |
| A corner | Larger or smaller, in proportion. ⇧ lets the proportions go, ⌥ works from the middle |
| A side | Stretches it |
| Outside the frame | Turns it. ⇧ stops every 15° |
| Inside | Moves it |
| A corner with ⌘ held, or with **Distort** chosen | Moves only that corner, for a sign on a wall or a screen |
| A corner with ⌥⇧⌘ held, or with **Perspective** chosen | The corner beside it goes the other way: drag one top corner out and walls that lean stand upright |
| A side with ⌘ held | Leans it |

Each drag counts at once. Enter goes back to the tool you had; **Esc** during a drag puts the layer back. The settings
have exact numbers for angle, width, height and percent, and buttons for a quarter turn and for flipping. A size typed there
leaves the middle of the layer where it is; in the Adjust panel, X and Y stay instead. **Distort**,
**Perspective**, turns and flips are also in the frame's right-click menu. Text and shapes stay sharp at any size, and the
outline of a rectangle, an ellipse or a star keeps its width.

- **Several layers, or a group**, get one frame together. **Distort** and **Perspective** need a single layer.
- **Edit ▸ Transform Again** (⌥⌘T) repeats the last change, and **Transform Again on a Copy** (⌥⇧⌘T) repeats it on a copy. Press it a few times for an even
  row or a fan.
- **Layer ▸ Transform & Arrange ▸ Reset Layer Transform** gives a layer its first size and angle back.
- **Fit Layer** and **Fill Layer**, in the same menu, fit a layer into the photo or the selection.

## Crop

1. Press `C`. A frame lies around the photo.
2. Choose a shape in the settings, such as **Original**, **Square** or **4:5**, or **Free**. The button after them turns the
   shape on its side.
3. Pull the corners, or drag inside the photo to draw a new frame. What goes away turns dark.
4. Press **Apply** or Enter. **Esc** starts over; when you have not moved the frame, it puts the tool away.

![A 4:5 frame with lines at the thirds around a dog on a beach; the rest of the photo is dark, and the bar has Straighten, Auto and Apply](../screenshots/crop.webp)

What you cut off is still there: press **Reveal All** in the Crop bar, enlarge the canvas later, or use **Image ▸ Reveal All**, and it comes back. Flattening the
photo ends that.

**Level a photo.** **Auto** in the bar on the photo finds a horizon, upright lines or the sides of a single vase or mug by itself, and sets leaning walls or buildings upright as one step (adjust **Vertical** under **⋯**, or press **Reset vertical** to clear it). When it cannot tell, press
**Horizon** beside it and draw along something that should be level. Or drag **Straighten**, or drag outside the
frame. On a scan with room around the paper print, **Auto** levels the print and puts the frame along its edges.

**Exact size.** Type **W** and **H** in the bar; **X** and **Y** are under **⋯**. When open panels or a narrow window leave less room, the **Straighten** slider, **Reveal All** and **Horizon** move under **⋯** too. For a screen, **Custom** takes
your own proportion. For a passport photo, use **File ▸ Make from Photos ▸ Passport or ID Photo…**.

**Overlay** draws thirds, a grid, diagonals or the golden ratio over the frame to help you place things.

### Crop presets from Ask or Search Commands

Type `crop to square` or `crop 16:9` in [Ask](ask.md) or in **Search commands** (⌘K). The crop frame opens in that shape,
in the middle of the photo. Move it and press **Apply**. **Crop to Shape** and **Crop to Box** in **Search commands** open
the crop frame too, and scripts can pass a ratio or pixel box directly.

## More room around the photo

**Image ▸ Canvas Size…** (⌥⌘C) changes the sheet, not the photo. Type a size, pull an edge on the photo, or choose
**Square**, **4:5** or **16:9**; these add room and never cut. **Add margin** adds the same amount on each side. The nine
squares say where the photo sits, for example **Bottom** to add space only above it.

Then choose what fills the **New space**: nothing, white, your back color, or a color taken from the photo's edge. It goes on
its own layer under the photo, so you can remove it later.

## The same picture in other sizes

**Image ▸ Same in Another Size…** makes a square, a portrait, a story, a banner, a postcard, a letter, an A4 page or your own
size out of the open picture. Choose one or several. Each opens in its own tab and yours stays as it is. The background
fills the new shape; words, logos and products keep their proportions and are placed again. A photo collage keeps its layout
and fills the new size, with each photo refitted to its frame. Look through each one: the
app follows simple rules, and you may want to move a line.

![Same in Another Size with a poster shown as a square, a story, a banner and more; three of them are ticked](../screenshots/sizes.webp)

The sizes stay linked. Change the date, a logo or a color in one of them, and **Update Sizes** appears beside the tabs: one
press brings the change to all the others, and each keeps its own layout. If you changed the same thing in two of them, the
app shows both and you choose which one all of them get. **File ▸ More Saving ▸ Save All** keeps them together in one project.

**Show All of It** keeps a photo whole and fills the sides with its edge color. **Fill the Size** cuts what does not fit and keeps faces in frame.

## Change the number of pixels

**Image ▸ Image Size…** (⌥⌘I): type the new width, and the height follows. Making a photo smaller keeps it sharp. Making it
larger keeps edges clean with **Detail**, from **Natural** to **Crisp**—cleaning JPEG blocks first and keeping flat areas calm—though it can’t add what was never there.

- For print, choose **in** or **cm** and set the **Resolution**, usually 300. Turn **Resample** off to change only how
  large it prints.
- Choose **Hard edges** for pixel art and screenshots, otherwise **Smooth**.

**Image ▸ Content-Aware Scale…** makes a photo wider or narrower and squeezes the empty parts instead of the people. It
puts everything on one layer, and large photos lose some sharpness. Small changes look best.

## Turn, flip and trim

- **Image ▸ Rotate & Flip** flips the whole photo, or turns it by a quarter, a half or any angle. **Layer ▸ Transform & Arrange** flips
  one layer or turns it by a quarter.
- **Image ▸ Trim…** cuts off an empty or one-colored border. Raise **Tolerance** when the background is not quite even, and
  use **Leave margin** to keep some of it.
- **Image ▸ Crop to Selection** cuts the photo to the box around what is selected.

## If something does not work

| What happens | Why |
| --- | --- |
| The wrong layer moves | **Auto-select** is on and another layer lies on top. Turn it off, or lock the top one |
| Nothing moves | The layer or its group is locked |
| A corner stops following | The shape would fold over itself. Go back a little |
| **Apply** is gray | The frame still holds the whole photo |
| Moving jumps to places | It snaps. Hold ⌘, or turn off **View ▸ Guides ▸ Snap to Guides** |
| *The canvas is too large for this device* | The graphics chip sets the limit. Choose a smaller size |
