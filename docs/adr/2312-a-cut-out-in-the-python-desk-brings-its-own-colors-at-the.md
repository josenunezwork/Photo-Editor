# ADR 2312 — A cut-out in the Python desk brings its own colors at the rim, and one call lays it on a new ground

Decided by the lane that built it, 31 December 2026, after a trial of 13 ways on seven sample photos. It adds to [the Python desk](2303-on-the-mac-ask-s-hard-work-may-run-as-python-in-a-locked.md) and has the same
reach: no part of the app starts it.

**Why.** At its rim a photo holds a mix of the thing and of its ground. `cg.cutout` gave a mask alone, so programs laid the photo's own pixels by it and brought a
rim of the old ground along. In the trial, judged blind by the one who built it, 1 of 27 places was clean that way, and 20 were with the thing's colors worked out again under the same mask.

**What may now happen.**
- `cg.cutout` gives the thing on clear ground as a picture, RGBA, 8 bit, as large as the photo, with its own colors at the rim. It carries `.mask`, `.box`, `.ok`, `.sure`, `.why`, `.is_soft` and `.soft`; `.mask` and `.box`
  are read from its pixels as they are now. What numpy works out from it is an ordinary array. At first it gave a mask that knew its thing, and 13 of 16 crashes in 24 runs came from programs that took it for a picture.
- Whatever in `cg` asks for a mask takes a cut-out, or any picture as large as the photo, by its alpha.
  `cg.cutout(img, mask=mask)` cuts by a mask that a program has or has changed, without asking the app.
- Any usual form is taken: a mask in float, a little outside 0 to 1 as well, in whole numbers to 255 or 1, as true and false, or with a last axis of one; a picture in RGB, gray, float to 1 or to 255, 16 bits, or from PIL; a color with a
  fourth number. What `cg` gives stays RGBA, 8 bit. Refused are another size where sizes must agree, nan, an empty array, and what has no plain reading, such as a float mask that runs to 60; the refusal says what came and what is needed.
- `cg.lay(cut, ground, at=, scale=)` lays it on a ground, weighed by its cover also while it is made smaller or larger.
- `.is_soft` says by code that an edge is fur or hair, and the cell is told. Then `.soft` is a second cut-out with a narrow band of the rim worked out hair by hair.
- A picture without a see-through part is laid whole, and one that is given for a mask covers all; the cell is told of either in one line.

**What still may not happen.**
- The mask is not changed without a word, and a pixel that is all thing stays as it is in the photo. A hard edge is never softened.
- The finer rim is never taken by itself: the trial did not show it to be better for fur. Where it finds no answer, or the band has over 400,000 pixels, the cell is told and `.soft` is None.

**What was decided on the way.**
- No new package. PyMatting, which the trial used, needs numba, and numba does not go with the desk's numpy. Both of its methods are written in `desktop/python/cg/edges.py`
  with numpy, OpenCV and scipy. On the seven photos the finer mask is the same, and the colors in the rim differ by 0.4 to 1.0 of 255 on average.
- Soft is 10 partly covered pixels or more for each pixel of outline (`SOFT_FROM`), on 2 % of the outline or more. The trial's rule took clean lines in small pictures for fur, so a thing under
  800 pixels is now counted as if it had 800. With that the seven masks, each at seven sizes, came out right.
- Colors and finer rims are kept by content in the process, not on disk: they take about as long to work out as to read back. After a restart they are worked out again from the kept mask. `cg.lay` is not kept.

**What was measured.** The old ground's share in the three pixels inside the edge, in percent; it is the same on black, on white and on a loud color:

| | backpack | mug | dog | dog, `.soft` |
|---|---|---|---|---|
| masks of the trial, before and after | 11.7, 4.2 | 13.7, 4.8 | 43.3, 25.1 | 11.0 |
| masks of `cg.cutout` today, before and after | 6.2, 3.0 | 8.5, 3.6 | 37.9, 21.3 | 12.1 |

The thing's own grain counts in it, so it does not reach 0. On a busy Mac with 30 cores the colors and the test for softness take 0.06 to 0.1 s at 2 megapixels and 0.25 to 0.43 s at 12, laying takes up to 0.17 s, and
the finer rim of the dog 0.17 and 1.2 s.

**Known and left open.**
- Fur before a ground of its own color, and see-through holes that the mask has inside a thing, stay as they are.
- The limit for soft was set on seven photos, one of them of fur. Hair, plush, knit and glass were not tried.
- A thing of 12 megapixels that is partly see-through all over takes 4 s and 4.3 GB of the cell's 6.
