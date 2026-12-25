# ADR 2116 — Draft ADR — A shape's layer is as large as the shape

Decided 24 December 2026 under the owner's delegation of product decisions.


- A new shape or path gets a layer on the box it paints, in whole 128-pixel tiles of the photo's own grid
  (`lib/vector/shapeSourcePlan.ts`). On that grid the canvas gives the same pixels as on the whole photo. A shape that
  needs as much as the photo, and a contact shadow, which lives on its blur, get a layer as large as the photo.
- The saved format is unchanged: a shape's points were always counted in its own layer's pixels. Older files keep their
  photo-sized layers, and an older build opens the new ones.
- An edit that paints past the layer widens the layer and its mask in the same History step. A layer never shrinks by
  itself; Undo cuts it back to what it was. The points are then counted from a new corner, so whoever keeps a shape over
  several edits moves it with `layerFrameShift`, and people are shown positions on the photo.
- Effects on such a layer are drawn on the photo's area (`engine/shapeEffectRoom.ts`), so a blur does not stop at the box
  and a vignette is centred where it was. That shape then costs one photo-sized effect picture, as before.
- Rasterize gives the layer the photo's area, because plain pixels are painted on.
