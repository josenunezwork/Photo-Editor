# Draft ADR (u5-seethrough) — A see-through photo opens the Export window on PNG

Decided 2026-12-28 by the coordinating session, under the owner's delegation; the rules under it by the builder.

## Decision

A photo with see-through areas opens **Export** on **PNG** at full size. Before, it opened on JPEG, which fills those areas
with white. The window looks at the photo as it is now, not at its file name, so a cutout made from a JPEG counts too.

The person's own choice comes first: how this photo went out last, else how the last see-through photo did.

## What follows

- The last export of an ordinary photo opens a see-through one only when it keeps the areas see-through (PNG or WebP, say).
- A cutout that went out as PNG does not make the next ordinary photo a PNG. That one opens as the last ordinary photo went
  out, else as JPEG.
- Two more settings are stored on the device: the last export of each kind of photo. Erasing local data removes them.
- An opaque PNG opens as before. Quick Export still repeats the last export, whatever the photo. Nothing leaves the device.
