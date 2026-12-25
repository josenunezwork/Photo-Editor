# Why does this pixel have this color?

Sometimes a color in a photo with many layers is not what you expect. **Inspect Pixel Provenance** answers one question
about one point: which layer or adjustment made it this color? It only looks. It changes nothing.

![The Pixel provenance window: it says that a curve changed this point most, and shows the point's color after each step](../screenshots/pixel-provenance.webp)

## Use it

1. Choose **View ▸ Diagnostics ▸ Inspect Pixel Provenance**. In the Essentials workspace, press **Cmd+K** (Windows and
   Linux: **Ctrl+K**) and type its name.
2. Click the point in the photo. **Esc** cancels.

## Read the answer

- The first line names the step that changed the point most, for example "Curves on Sky moved this pixel most". If nothing
  did, it says "No step visibly changed this pixel."
- Below is one line for each layer, from the bottom up. Open a layer to see its steps in order, each with the color after
  it: the layer itself, each adjustment and style, the mask, the opacity, and mixing with what lies below.
- **Change** is how different the color looks after the step. Below 1 you would not see it; such steps are folded into
  one line that you can open.
- Hidden layers are left out, and an adjustment that is switched off is marked **Off**.
- "Measured at full size" marks steps such as blur, which depend on the pixels around the point.

The numbers are what the app drew at that moment. After an edit, close the window and click again. In a photo with very
many steps only the first 64 are checked, and the window says so; hide layers you do not need and try again.

To judge a whole photo instead of one point, use the [Scopes](color-management.md).
