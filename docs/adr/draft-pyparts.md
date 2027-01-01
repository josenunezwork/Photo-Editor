# ADR draft — A check at the Python desk speaks up when a part of a thing was left out of its cut-out

Decided by the owner, 31 December 2026 ("a check that speaks up when part of a thing is cut off"); how it measures was decided by the lane that built it.
Off: as with the desk itself, no part of the app starts it. `cg.cutout` calls it for every cut that the app made, and never for a mask that the program brings.

**Why.** The cut-out of the sample shoe lost about an eighth of the shoe, the front of its white sole and all of the gray one, and no check said so. `rim` asks whether the mask lies on an edge of the photo. The line between the red
upper and the white sole is one, too.

**What may now happen.**
- `cg.check.parts(photo, cut)` measures by code alone; no model runs and nothing is sent. It gives `.ok`, `.why` with the place, and the place as a box in `.faults`.
- It looks at the thing's place on a copy with a long side of 360, and speaks up in three cases:
  1. Beside the mask lies a piece in another color than the ground, not a darker shade of it either, and the piece ends at an edge. A shadow fades out.
  2. The thing's own color runs on past the line of the mask, into a piece that an edge parts from the rest of the picture.
  3. Where the ground is lively, a second cut by color and edges (GrabCut), started from the mask, gives such a piece to the thing, and the frame of the picture does not have that color.

**What still may not happen.** It changes no mask. It says where to look; whether the piece belongs to the thing is for a model or a person to see.

**What was measured.** Whole masks and masks spoiled on purpose, of the sample photos, of their things laid on other grounds, and of drawn things. Thresholds were set on some photos and tried once on photos held apart.
The bar was 8 of 10 lost pieces larger than 2 percent of the thing, and at most 1 false alarm on 20 whole masks. **Neither form met both halves of it.**

| Form | Lost pieces found | False alarms on whole masks |
|---|---|---|
| Cases 1 and 2, first set held apart (27 photos) | 190 of 243 (78 %) | 4 of 108 (3.7 %) |
| All three cases, second set held apart, drawn afterwards (54 photos) | 418 of 489 (85 %), in 391 with the place right (80 %) | 15 of 216 (6.9 %), on 4 photos |
| The same, only its even or fine-grained grounds | 215 of 224 (96 %) | 4 of 96 (4.2 %), on 1 photo |
| The same, only its lively grounds | 203 of 265 (77 %) | 11 of 120 (9.2 %), on 3 photos |

The sample shoe is told, and the other six samples are silent. The second set shares its two real things with the first, and the split by ground was looked at after the run, so its rows are a lead and no proof.

With the finder by words (SAM 3.1) at the desk the cut-out of the sample shoe has its sole, with and without words, and the check is silent on it and on the other six. The finder leaves out fine hair of the dog, about 2.5 percent of it along
the rim, and the check does not say so. Without the finder the sole is still lost, and told.

**Known and left open.**
- On a lively ground a patch in the thing's own color beside it is taken for a part of it; so is another object that touches the thing on any ground.
- It does not see pieces under 1 percent of the thing, thin strips along the rim, a part in the ground's own color, and, on a lively ground, about half of the parts that have a color of their own.
- One warning in fifteen is false, and nearly one in ten on a lively ground. So it is told as something to look at, to the program and to whoever looks at the result, and never as a fault that is certain. It costs a look and changes nothing by itself; that is why the bar of one in twenty did not keep it out. Whether it keeps silent on lively grounds is for new pictures held apart to say.
