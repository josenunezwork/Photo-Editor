# Layers, groups, and masks

Layers separate editable content. Use them to keep a photograph, retouching, type, shapes, and colour work independent until you deliberately merge or export.

[![Pro workspace showing the layered sample stack and selected text-layer Inspector](../screenshots/pro-workspace.jpg)](../screenshots/pro-workspace.jpg)

## Work in the Layers panel

Select a row before editing it. The panel controls order, visibility, locking, opacity, blending, grouping, and masks. **Layer ▸ New Layer…** creates a new layer; `Cmd/Ctrl+J` duplicates the active layer. Drag rows to reorder them or place them in a group.

## Choose the right structure

- **Raster layers** hold painted or imported pixels.
- **Text layers** retain editable text until rasterized.
- **Vector layers** retain paths and shapes until rasterized.
- **Groups** organize children and can use normal or pass-through compositing.
- **Adjustment layers** apply an effect to a defined backdrop or scope.

Use a group to keep related layers together. Use a clipping relationship when an upper layer should be limited by the base layer below. Check the stack after moving or deleting a clipping base.

## Masks, opacity, and blending

Add a layer mask from **Layer ▸ Masks**. Paint white to reveal and black to hide; edit the mask thumbnail, not the layer thumbnail, when you mean to change coverage. Applying or deleting a mask is destructive and prompts for confirmation.

Opacity changes the whole selected layer. Blend mode controls how it composites with what is below. The editor provides Default and Legacy blend families; use Legacy only when you need its perceptual behavior for a compatibility or visual reason.

## Effects and destructive commands

Use the selected layer’s Inspector to add or adjust non-destructive effects. **Merge Down**, flattening, rasterizing, and applying a mask change structure or pixels; preserve a project copy first if you may need the original. Exporting always produces flattened output.

## Troubleshooting

If a layer seems to disappear, check visibility, opacity, masks, group state, clipping, blend mode, and whether another layer covers it. If a command is disabled, select an eligible layer type or open a document.
