# Text and vector layers

Use text and vector layers when the content should remain editable. Rasterize only when a downstream operation requires pixels.

## Add and edit text

Choose **Text** (`T`), drag a text box, and type. Use the available Tool Options and Inspector controls for font, size, colour, alignment, spacing, and fitting. The font browser lists available families and can load installed fonts where the browser permits it.

Use **Layer ▸ Text** to center or fit an eligible text layer and to convert text to a selection. **Rasterize Text Layer** permanently turns the editable type into pixels; save a project copy first if you may edit the wording later.

## Draw and edit vectors

Choose **Pen** (`P`) to create a path or use the shape tool to add a vector shape. Direct Selection (`A`) edits committed vector anchors. Vector layers can become selections and can be rasterized from **Layer ▸ Vector** when a pixel-only tool is necessary.

## Handoff and interchange

The Layer handoff commands can copy text content or selected text layout representations to the clipboard. Treat that as a convenience output, not an import/export compatibility guarantee. Save the `.gimpshop` project to retain editable text and vectors, and verify them after any layered interchange export.

## Common problems

If typing creates no editable text, verify that a text layer is active and the Text tool is selected. If a pixel tool is unavailable, it may need a raster layer; rasterizing is irreversible through file format alone, though History can undo it while the document remains open.
