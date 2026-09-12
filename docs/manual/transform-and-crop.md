# Transform, crop, and image operations

Transform commands move or reshape a layer; canvas and image commands change document geometry. Decide which one you need before committing.

## Move and transform a layer

Select the target layer, choose **Move** (`V`) or **Free Transform** (`Cmd/Ctrl+T`), then use the on-canvas controls. Confirm the temporary transform to record it, or press `Escape` to cancel it. Free Transform supports the gestures and numeric geometry exposed for the selected eligible layer.

Use **Layer** commands for align, centering, fit, fill, crop-to-canvas, and crop-to-selection operations. A selection changes what “to selection” means, so check its boundary first.

## Crop the canvas

Choose **Crop** (`C`), draw or adjust the crop, and commit when the visible canvas is right. **Select ▸ Crop to Selection** uses the current selection. Cropping changes document bounds and can remove content outside them; keep a saved project if you might need the original extent.

## Change document size

Use **Image ▸ Canvas Size** to change the visible canvas without resampling layer pixels. Use **Image ▸ Image Size** when you intend to resample the document. Whole-document flips and rotations are Image operations. Review guides, annotations, masks, and layer placement after geometry changes.

## Limits

Not every layer type supports every transform. Groups and adjustment layers have their own structural rules, and some operations need a raster-family layer. Disabled commands state the precondition. Use History to compare before and after, then save the working project before exporting.
