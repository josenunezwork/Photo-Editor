# ADR 2279 — What code measured of a photo is kept by the print of its bytes

Decided by the lane that built it on the lead's work order, and joined by the lead, 31 December 2026. It serves sets under front 4
([ADR 2274](2274-a-program-says-which-front-it-was-written-for-and-the-app.md)) and the command line. The app hands no table to a set while it says front 3.

**Why.** A set measured its photos, grouped them and threw the table away. Every photo was read and cut out again on the next run.

**What may now happen** (`askSet/factsTable.ts`).
- The row of a photo and the mask of its thing are kept under the print of the photo's bytes. An unchanged photo is not read, measured or cut out
  again. A changed one is, whatever its name.
- Size, light, sharpness and the color at the rim need no mask and never wait for one. Box, share, foot line, ground and the thing's colors come when
  the mask is there.
- A program is told the row of each photo, and what is usual, odd and alike among them. "Odd" is what a person would see side by side, not the spread
  of the numbers.

**What still may not happen.**
- The table does not leave the Mac. What a writer is told of a set are measures and words.
- A mask of another finder is never taken for one of this, since the key names the finder and the version of the rows.
- Where nobody found a thing, that is not kept as a fact, and it is asked for again.
- Nothing depends on the table: what cannot be read is measured anew, so all of it may be deleted.
- A set is told no old fact of a photo that a step has changed. A review found `check`, `facts` and `sheet` speaking of the originals; they measure anew.

**Two boxes.** The facts tell the tight box around a thing. The cutter is given the same box with 6 percent of room, because a tight one cut a white sole
off on a pale ground.

**Not proven.** What it saves on a large folder was not timed.
