# ADR draft: Rims and grounds that know the material

Status: draft, lane rims, 31 December 2026. Decided by the lane under its page `rims.md`, which asked for the photo's own shadow; the lead may turn it back.

**What changes for everybody (a default).** `newGround(photo, thing, color)` lays the photo's own shadow on the new ground. Before, it always cast a new one. Where the own one cannot be told, a new one is cast, and the result says which of the two it is and why. `{on: 'floor'}` or `{on: 'wall'}` asks for a new one, `{on: false}` for none.

**Hairs (`kit/fiberRim.ts`).**
- Every cut goes through `Mask.cut` or `cutOut`. There, and nowhere else, it is decided whether a rim is one of fibers. A person or a program does not have to say so.
- The sign is change *along* the rim at one distance from it, as the pixels themselves show it. A hard edge, one out of focus and a shadow are alike all the way along. Grain of the ground, glints of metal and shadows are taken off.
- A thing is called fibrous only when a tenth of its whole rim is so. Below that it is given back untouched, to the pixel. So a person with little loose hair keeps the line.
- What was made soft is remembered with the photo's pixels, at most four things a photo, in memory only. Without that a second cut of the same thing crept outward.
- `blur` keeps its own older way for `keep`, which leaves the photo's own pixels in the rim.

**The color of a rim (`kit/maskColors.ts`).** It was the mean of the nearest pixels two deep. Beside a dark hole that made a dark rim. Now it is the near pixel of the thing that, laid over the old ground, gives what the photo shows.

**Clear parts (`kit/seeThrough.ts`).** Only at a named place, `{clear: place}`. No safe sign was found: a white knit shoe is as like its ground as glass is.

**Not chosen.** A model for the rim: a download and a second of waiting, for a rim that a plain ground already tells.
