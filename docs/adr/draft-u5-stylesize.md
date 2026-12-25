# Draft ADR — A style's pictures are as large as what the style covers

Decided 24 December 2026 under the owner's delegation of product decisions.

- The pictures a layer's styles are made in hold the part of the photo that the layer and the reach of its styles cover
  (`engine/layerPhotoPart.ts`), on a grid of 64 pixels counted from the photo's bottom left. Every pass still counts its
  coordinates over the whole photo, so its numbers, and the pixels, are those of a photo-sized picture. A layer that
  needs more than half the photo gets the whole of it, as before.
- A style no longer touches pixels it does not reach. Before, each shadow, glow, stroke or overlay multiplied every
  half-clear pixel of the photo by its opacity and divided it again, which some graphics cards round down by one step
  of the half floats the canvas is held in.
- A shape with effects is drawn on the part of the photo its effects reach, where they draw a part as they draw the whole
  (`partAlike` in `engine/ops/opSpatialClass.ts`). An effect that goes by the place in the photo (Vignette, Grain, Clouds,
  Tilt-shift), an adjustment area, a legacy blend mode, Dissolve, and a turned, scaled or half-pixel shape keep the photo's area.
- A contact shadow gets a layer as large as its shape, like every other shape. This replaces what ADR 2116 says of contact
  shadows and of the photo-sized effect picture. Shadows in older files keep their photo-sized layers.
