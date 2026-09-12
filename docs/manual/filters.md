# Filters and photo actions

The **Filter** menu contains two kinds of work: non-destructive effects and pixel-changing photo actions. Choose the kind deliberately before applying it.

## Non-destructive effects

Effects add editable nodes to the selected layer’s Inspector stack. Add one from **Image** or **Filter**, tune it in the Inspector, then reorder, bypass, or delete it there. This is the right route for work you expect to revisit. [Non-destructive adjustments](adjustments.md) explains the stack.

## Photo actions

Photo actions operate on pixels, a layer, or a selection and create history. They can be useful for cleanup, analysis, and whole-layer transformations, but they are not adjustable effect nodes. Check the command’s preconditions before running it, keep an editable project copy, and use Undo if the result is unsuitable.

Some actions require a raster layer, a non-empty selection, or enough surrounding pixels. A refusal explains the missing condition. Work on a duplicate layer when preserving the source matters.

## Pick the right route

- Use an effect when you need a live, editable setting.
- Use a photo action when the command is specifically designed to rewrite pixels.
- Use **Select** tools first when an action should affect only part of a layer.
- Use a project export only after checking the rendered result at the intended scale.

The command palette searches both menu commands. It is the current source for names and availability; operation lists change with the registry and should not be copied into a static workflow note.
