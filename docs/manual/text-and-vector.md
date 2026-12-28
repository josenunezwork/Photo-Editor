# Text and shapes

Words, price badges, arrows, frames and drawn paths. Each goes on a layer of its own, stays sharp at any size, and can be
changed at any time.

## Write on a photo

1. Press `T` and click where the words should begin. To get lines of a fixed width, drag a box instead; it grows
   downwards with the words.
2. Type. **Esc** or a click beside the text keeps it; **Cancel** is the only way to drop it. Paragraphs that start with Hebrew or Arabic letters run right to left automatically while keeping the alignment you chose.
3. Choose font, size and color in the settings of the tool, or a ready style in its first field.
4. Move the words with the Move tool, `V`.

To change words later, double-click them. To change only some of them, mark those letters first: font, size and color then
apply to just those. ⇧⌘> and ⇧⌘< make marked letters larger and smaller; ⌥ with an arrow key gives them more or less room,
← and → between the letters, ↑ and ↓ between the lines.

**Move the words while typing** by holding ⌘ and dragging them. They snap as with the Move tool; with ⌥ held they go anywhere.

To change words that are part of a photograph, choose **Edit ▸ Retouch & Fix ▸ Change Words in Photo…**, drag a box over them and type the new ones.

For a title that looks designed, choose **Layer ▸ Add to Photo ▸ Words on Photo…**, type it and pick one of eight arrangements. The words find a
calm part of the photo and a color that can be read there; on a cut-out you can choose whether they will stand on a light or dark ground. Drag them to move them, or nudge them with the arrow keys after adding. Once added they are ordinary text layers in one group.

### Read them on any photo

**Readable**, in the tool's settings and in the **Adjust** panel, puts a soft shade around the letters, drawn from the photo's own colors, only as strong as the photo behind them needs. It follows the words when you move them, can be switched off at any time, and is also added automatically when turning a post into another size leaves no calm spot.

When you tell Ask to make the background darker or calmer so you can read the words, only the photo changes; words, shapes and drawings above it stay as they are.

To darken one side of the photo under the words, press ⌘K and type **Darken the Top**, or **Bottom**, **Left Side** or
**Right Side**. A slider says how dark.

### Type styles

The first field in the tool's settings shows ready styles in your own words: **Hero**, **Headline and Line**, **Poster**,
**Editorial**, **Caption**, **Handwritten Note**, **On a label** and more. Rest on one to see it on the photo. To keep your
own, set up a text, open **Type styles** in the **Adjust** panel and save it there.

![The words First light over a mountain lake, and below them a list that shows them in each ready style](../screenshots/text-styles.webp)

### Fonts

The font field shows each font in its own letters, and you can type to search. To use the fonts of your computer, press **Load
Installed Fonts** there and allow it when the browser asks. That works in Chrome and Edge; other browsers have only the
fonts that come with the app.

A photo opened on a computer without your font shows a similar one until you change it. If it must look the same
everywhere, export it as a picture.

### In the Adjust panel

| Setting | What it does |
| --- | --- |
| **Line height**, **Letter spacing** | More or less air between lines and letters |
| **Bend** (Text tool options) | Puts the words on an arc, round a circle or on a wave; **Put Text on This Path** puts them on a line drawn with the Pen or around a shape |
| **Bold**, **Italic**, **Underline**, **Strikethrough**, **All caps** | All caps changes only how it looks, not what you typed |
| Left, center, right, justify | Justify needs a text box |
| **Text box** | Gives the text a fixed width and height, and says what happens to words that do not fit |
| **More type settings** | Space before and after a paragraph, indent, baseline, small capitals |
| **Fit text to canvas**, or to its width | Changes the size of the letters until they fill the photo |
| **Text to selection** | Selects the letters' shape, to put a photo inside them for example |

To put a photo inside letters, place the photo over the text layer and [clip it](layers.md#clip-a-layer-to-the-one-below).

## Badges

**Layer ▸ Add to Photo ▸ Add Badge…** has twelve drawn badges for a price, a discount, "New" or "Sale", in colors taken from your photo. Press
one, type your own words, done. It is a group of a shape and a text; both can be changed, and the words stay in the
middle. A block, a pill or a price tag gets as long as its words; in every other shape the words get smaller before they
would leave it. With a badge chosen, the bar below the photo sets its color and its number, and ⌘J puts the next number
beside it.

## QR codes and barcodes

**Layer ▸ Add to Photo ▸ Add QR Code…** makes a QR code or a shop barcode on your device. It says whether the code scans, and what to change
when it does not. Double-click the code to change it.

## Shapes

Press `U` and choose rectangle, ellipse, line, arrow, polygon or star. Drag on the photo; ⇧ keeps it square or straight,
⌥ draws from the middle, and the space bar moves it while you draw. A rectangle has round corners if you raise its
radius; a polygon and a star have 3 to 12 sides or points.

**Ready shapes**, the heart and bubble button beside them, has hearts, speech bubbles, arrows, badges, signs and frames.
Pick one, drag it onto the photo, and pull its round handles to move a bubble’s tail or change a star’s points.

**Fill** and **Stroke** switch the inside and the outline on and off. After drawing, everything is in the **Adjust** panel: colors, a
**Gradient**, how wide the outline is, whether it lies inside or outside, how corners and ends look, and dashes.

**Layer ▸ Add to Photo ▸ Turn into Shapes…** turns a logo, a drawing, a signature or a photo into shape layers, one for each color, which stay sharp at any size and can be exported as SVG.

## Draw a path with the Pen

1. Press `P`. Click for a corner; press and drag for a curve. ⇧ keeps lines at 45°.
2. ⌘Z or Backspace takes the last point back, **Esc** throws the path away.
3. Click the first point to close the shape, or press Enter to leave it open.

A path that follows a product's edge gives the cleanest cut-out: close it and press **Vector path to selection** in the **Adjust**
panel, then [make a mask](layers.md#masks) of it.

**Change it later.** Press `A` and click the path. Drag points and their handles; ⌥ moves one handle alone, and the arrow keys
move a chosen point by one pixel. The settings turn a corner into a curve and back, and delete a point. In a rectangle, drag
the round grip in a corner to round all four.

## When they become pixels

Painting, erasing and [photo filters](filters.md#two-kinds) need pixels. **Rasterize**, in the **Adjust** panel, turns text or
a shape into them. After that the words can no longer be changed, so copy the layer first. Adjustments, masks and layer
styles work without it.

## If something does not work

| What happens | Why |
| --- | --- |
| Clicking on words does not open them | Their layer is locked. The message has an **Unlock** button |
| Words are cut off | The text box is too small. Make it higher, or let it fit the letters under **Text box** |
| *Turn on Fill or Stroke, then draw the shape again* | A shape needs at least one of the two |
| A path gives no selection | It is still open. Close it by clicking its first point |
| My computer's fonts are not in the list | Press **Load Installed Fonts**. If the browser cannot do it, the list says so |
