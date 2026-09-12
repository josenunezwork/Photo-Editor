# Common workflows

These routes assume you have opened or created a document. They name the result first, then the shortest reliable path to it.

## Keep an image editable

Open the image with **File ▸ Open…**, make your edit, then choose **File ▸ Save Project**. Give the project a `.gimpshop` name. Use an export only when you need a flattened copy for someone else.

## Correct tone without baking pixels

Select the target layer. Add an operation from **Image** or **Filter**, adjust it in the Inspector, and leave the node enabled in the effect stack. Reorder nodes by dragging them in that stack. Use the node visibility control to compare the result. See [Non-destructive adjustments](adjustments.md).

## Remove a small blemish

Create a new raster layer when you want the repair separate from the source. Select **Healing Brush** (`J`) or **Clone** (`S`), configure the source and brush in Tool Options, then paint only over the defect. Undo if the sample is wrong and take a new source. See [Painting, filling, and retouching](painting.md).

## Add editable text

Choose **Text** (`T`), drag a text area, and type. Set font, size, alignment, and colour in the Inspector or Tool Options. The text stays editable until you choose **Layer ▸ Text ▸ Rasterize Text Layer**. See [Text and vector layers](text-and-vector.md).

## Make a transparent web image

Hide any layers you do not want in the result. Choose **File ▸ Export for Web…**, select PNG, check the preview and file name, then export. JPEG and BMP need a background because they do not preserve transparency. See [Saving, exporting, and delivery](saving-and-export.md).

## Recover from a wrong turn

Use **Edit ▸ Undo** (`Cmd/Ctrl+Z`) or the History panel. The panel can jump to a prior history state and keep named snapshots for convenient return points. It cannot recover work that was never saved after a browser or storage failure. See [History, undo, and the visual scrubber](history-and-undo.md).
