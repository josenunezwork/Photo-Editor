# Color

How to choose and keep colors, read a photo's light and color from a graph, and what happens with color profiles.

To change the colors **of the photo**, see [Adjustments](adjustments.md).

## The two current colors

The two squares at the bottom of the toolbar are the front color, which brushes, text and shapes use, and the back
color, which some fills use. `X` swaps them, `D` makes them black and white again. Click one to change it.

**Take a color from the photo:** press `I` and click. In the settings of the tool, choose an average of 3 × 3 or 5 × 5
pixels: in a real photo one single pixel is rarely the color you see. With a brush in hand, ⌥ and a click does the same.

## The color window

Every color field in the app opens the same window.

![The color window beside a plate of pancakes, set to the red of the berries; its last row has the colors found in the photo](../screenshots/color-picker.webp)

- Drag in the big field for brightness and strength, and in the strip for the hue.
- Or type a value: Hex, RGB, HSL or Lab. A name such as `tomato` works as well.
- The two halves of the field show the old and the new color. Click the old one to go back.
- Below are your recent colors, your palette, ready swatches, the colors in the photo and your [brand kits](project-hub.md#brand-kits).
- **Enter** or a click outside keeps the color, **Esc** drops it.

## The Color panel

| Part | For |
| --- | --- |
| **In This Photo** | The main colors of the open photo, ready to use for text and backgrounds |
| **Recent** | The last twelve you used |
| **Swatches** | A few ready colors |
| **Contrast** | How well the front color can be read on the back color |
| **Saved Picks** | Colors measured in a photo, with the place where you took them, for comparing |
| **Palette** | Up to 24 colors you keep: save the current one, paste a list of hex values, or take colors from the photo |
| **Harmony** | Colors that go with the current one, and lighter and darker steps of it |

The last four, and fields for exact numbers, are folded under **More** at the foot of the panel.

Rest on a color to try it; click to take it. With a text or a shape selected, the click colors that as well.

**Is my text easy to read?** **Contrast** gives a number and a grade: **AA** (4.5 or more) is good for normal text,
**AAA** (7 or more) for small or important text. **Low** is hard to read for many people. The button beside it sets the
front color to black or white, whichever reads better.

## Light and color as a graph

A graph shows what tired eyes and a bright room hide. **Scopes** is a panel in Pro with four of them:

| Graph | Tells you |
| --- | --- |
| **Histogram** | How much of the photo is dark, medium or bright. Everything at the left: too dark. Cut off at an edge: detail is lost there |
| **Waveform** | The same from left to right across the photo. Shows if a background is evenly lit |
| **Parade** | Red, green and blue side by side. If one stands higher in the bright parts, the photo has a color cast |
| **Vector** | How strong the colors are, and in which direction. Gray lies in the middle |

**Shadows lost** and **Highlights lost** say how much of the photo is pure black or pure white. Press one to see where. A
little is normal; a lot in the part that matters means it is worth bringing back with [Levels](adjustments.md#levels).

The **Adjust** panel has a **Histogram** of its own, for the layer you are on, in Essentials too.

## Single color channels

The **Channels** panel, in Pro, shows red, green, blue and see-through parts one at a time in gray. The channel with the
strongest contrast is often the best start for a difficult selection: the button at the end of its row turns it into one.

While a channel is chosen, brushes change only that channel, see
[Painting into one channel](painting.md#painting-into-one-channel). Turn the eye of the **RGB** row on to see the photo in
color while you do.

To select a color wherever it is in the photo, use **Select ▸ Color Range…**, see [Selections](selections.md#the-tools).

## Color profiles

A color profile in a photo says which exact colors its numbers mean.

- **When you open a photo**, it is converted to sRGB, and a message says so if it was something else. A photo without a
  profile is read as sRGB.
- **While you edit**, the app calculates finer than a normal photo file, so several adjustments on top of each other do not
  leave stripes in a sky.
- **When you export**, the picture is sRGB and says so in the file. Colors that only a very colorful screen can show are
  brought to the nearest sRGB color.

There is no CMYK, and no preview of how a certain printer will look. If a print shop asks for CMYK, send a TIFF or PDF;
they convert it. **File ▸ Photo & Brand ▸ Document Info…** shows which profile a photo had.

## If something does not work

| What happens | Why |
| --- | --- |
| The photo looks different in another program | That program ignores profiles, or shows another one. The exported file is sRGB |
| The picked color is not what I see | It was one pixel. Choose the 5 × 5 average |
| The graph is empty | No photo is open, or for the **Adjust** histogram the chosen layer is not a photo |
| The brush paints a strange color | A single channel is chosen. Click **RGB** in **Channels** |
| A new color pushed out an old one | The palette holds 24. **Undo Palette Change** brings it back |
