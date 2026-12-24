# ADR 2101 — Filters are set on the photo

Decided 2026-12-24 in the second interface round, under the owner's delegation.

- A filter dialog is a sheet over the panels. It neither dims nor covers the photo, and the photo behind it still zooms.
- The preview is drawn on the photo in the layer's own place, through its mask, blend mode and adjustments. It is a
  transient document with a stand-in layer: no History, no document change, nothing saved. Mask feather and density do the same.
- A press held on the photo shows Before. So a press outside the sheet no longer closes it; Escape, Cancel and the cross do.
- A small picture in the dialog remains for when the photo cannot show the preview (hidden layer, a before/after view on).
- The preview is reduced. A filter that draws marks of a set pixel size runs at the size those marks need (up to 3072 px),
  because a halftone two pixels wide changes the colour of the whole picture. Apply always runs at full size.
- After Apply the preview stays on the photo until the full-size result replaces it.
