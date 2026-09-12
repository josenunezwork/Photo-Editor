# Non-destructive adjustments

Use an adjustment when you want to change a layer’s appearance and keep the controls editable. An adjustment is a node in the selected layer’s effect stack, not replacement pixel data.

[![Pro Inspector with a newly added Brightness-Contrast node selected beside the layered sample](../screenshots/non-destructive-adjustment.jpg)](../screenshots/non-destructive-adjustment.jpg)

## Add and tune an effect

Select the layer you want to affect. Add an operation from **Image** or **Filter**, then use the Inspector to change its parameters. The new node appears in the stack for that layer. Toggle it off to compare, drag it to change order, or remove it when it is no longer useful.

Operations are organized by tone, colour, blur, sharpen, noise, pixel, stylize, and distort categories. The current registry, not this prose, is the complete operation catalog. Search the command palette when you know an operation’s name.

## Choose layer effect or adjustment layer

Use a **layer effect** when the change belongs to one layer. Use an **adjustment layer** when the change should act on a backdrop, group, or clipping scope. Verify the result by changing the affected layer visibility; scope and stack order can make two similar setups produce different pixels.

## Work safely

Effects respect the editing context that their operation supports, including selections and masks. They do not make a selection or mask permanent. Save a `.gimpshop` project to retain the stack; flattened exports bake the rendered result.

Some image operations are intentionally destructive photo actions rather than nodes. Read [Filters and photo actions](filters.md) before using an operation that modifies source pixels.

## If the result is surprising

Check the active layer, its mask, effect order, node visibility, opacity, blend mode, and any selection. Use the History panel to return to a known state. Do not treat a visually subtle result as a failed command until you have checked the node and its scope.
