# Selections and masks

A selection is a document-wide editable coverage area. It limits tools and operations that support selection coverage; it is different from a layer mask, which belongs to one layer.

## Make a selection

Choose **Marquee** (`M`) for a rectangle or ellipse, **Lasso** (`L`) for a drawn boundary, **Magic Wand** (`W`) for similar colour, or **Magnetic Lasso** (`Shift+W`) for an edge-following boundary. Use Tool Options to choose whether the next gesture makes a new selection, adds, subtracts, or intersects.

**Select** also offers Subject, Background, Sky, Color Range, and layer-based choices when the active document and layer qualify. Inspect the resulting boundary before committing a destructive operation.

## Refine it

Use **Select ▸ Feather…**, **Grow…**, **Shrink…**, or **Border…** to change the current coverage. **Select ▸ All**, **None**, and **Invert** handle the usual whole-canvas operations. `Shift+Q` toggles Quick Mask so you can paint the selection boundary directly.

## Save and reuse

Use **Select ▸ Save Selection…** to store a named selection in the document and **Load Selection…** to restore it. Stored selections are document data, so keep a project save when you need them later. An exported flat image does not preserve them as an editable selection.

## Use a mask when coverage belongs to a layer

Use **Layer ▸ Masks** for a reusable visibility mask on one layer. A selection can help create or edit a mask, but the two concepts remain separate. Read [Layers, groups, and masks](layers.md) before applying or deleting a mask, since those commands are destructive.

## Common problems

If an operation affects nothing, check whether the selection overlaps the active layer. If it affects too much, confirm the selection mode and use Quick Mask or the refinement commands. `Cmd/Ctrl+D` clears the current selection.
