# ADR 0230 — ADR draft (areaops): Ask may pixelate a marked area on the device

Status: draft, proposed by the areaops lane under the owner's delegation of product decisions. The integrator numbers it.

## Context

With an area marked in Ask (Point, Brush or an editor selection), people ask to hide what is in it: "pixelate this",
"censor the plate", "hide the face", "make the name unreadable". Ask had no pixelation, so these words were read as
the strongest area blur (24 units of a 1500 px edge). A blur keeps the shape and colours of what it covers, and the
reply said "Blurred" when the person had asked for something else.

The editor already has a non-destructive Pixelize effect (Filter menu; GIMP block averaging, alpha-weighted). Ask's
graph had no operation that maps to it.

## Decision

- New on-device operation `pixelate` (`blockPixels`, 0–96 source pixels; 96 is the native Pixelize ceiling). It maps
  to one `pixelize` adjustment node with square blocks, scoped to the marked area's mask like every other regional
  treatment. A draft previews it; Keep adds it at full size as one History command; Undo removes it (ADR 0106).
- It is admitted only on a marked area, only on the local route: never on the whole photo, never from a model
  proposal (it is not in the CP2 model ranges). Whole-photo "pixelate it" asks for an area.
- Block size: a sixth of the mark's short edge, so about six blocks cross the mark at any photo size; never finer
  than 1/250 of the photo's short edge (at least 4 px, but at most half the mark's short edge) and never above 96 px.
  The host measures the mark's bounding box only for pixelation and crop-to-area words.
- Privacy words in a marked area ("hide", "censor", "obscure", "redact", "anonymise", "pixelate", "mosaic", "make …
  unreadable/unrecognisable") now draft the pixelation. "Blur the face" stays a blur. Removal objects (logo, sticker,
  dust) still go to the removal readers.
- "Pixelate it" joins the area's working examples.

What still may not happen: no new authority over layers, files or providers; the operation writes no pixels until
Keep, and then only as an adjustment layer the person can hide, edit or delete.

## Consequences

- A marked face or plate is hidden by real mosaic blocks, and the reply says "Pixelated, N px blocks".
- "A bit more / less" step the block size like any other amount.
- A mark made with Point follows colour: letters touching the edge of a plate can fall outside the picked area and
  stay readable. Brush or a selection covers them.
- Not done here: duplicating, lifting to a layer, moving or resizing a marked area. They create or move layers, which
  the area draft pipeline cannot preview or keep today.

## Proof

`areaLanguage.test.ts` (privacy words, block sizing, reply, mapping to Pixelize). In the running app at 1440×900 on
drawn photos (1200×900 and 3600×2700): selection, Point and Brush marks each drafted, kept as one "Ask: pixelated"
History step, and undid cleanly.
