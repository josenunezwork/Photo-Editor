# Painting, filling, and retouching

Paint tools change the active editable target. Before painting, open a document, select an unlocked raster layer or an editable mask, and check Tool Options.

## Choose a tool

| Need | Tool |
| --- | --- |
| Paint a soft or hard stroke | **Brush** (`B`) or **Pencil** (`N`) |
| Remove pixels | **Eraser** (`E`) |
| Fill a connected region | **Bucket Fill** (`Shift+G`) |
| Blend a colour ramp | **Gradient** (`G`) |
| Copy from a sampled source | **Clone** (`S`) |
| Blend a repair into nearby texture | **Healing Brush** (`J`) |
| Push or soften existing pixels | **Smudge** (`U`) or **Blur / Sharpen** (`Shift+U`) |
| Adjust local exposure or saturation | **Dodge / Burn** (`O`) or **Sponge** (`Shift+O`) |
| Apply the Liquify interaction | **Liquify** (`Shift+L`) |

Tool Options provide the settings that the selected tool supports, such as brush, size, opacity, blend behavior, source, threshold, or ramp. `[` and `]` adjust brush size for tools that use it. `X` swaps foreground and background colour; `D` restores the default pair.

## Retouch without losing the source

Create a new raster layer before a repair when the workflow allows it. Sample Clone or Healing from an appropriate area, make short strokes, and inspect at 100% zoom. A selection limits the work where the tool supports selection coverage. Use Undo rather than trying to paint a bad stroke away.

## Paint masks and Quick Mask

Select the layer-mask thumbnail to paint visibility instead of source pixels. In a layer mask, white reveals and black hides. `Shift+Q` enters Quick Mask, where paint changes the current selection rather than the image.

## If a tool refuses to paint

Check the active target, lock state, selection overlap, and tool-specific source requirements. Some tools require a raster layer; vectors and editable text need rasterization or a different workflow. The toast message names the missing condition.
