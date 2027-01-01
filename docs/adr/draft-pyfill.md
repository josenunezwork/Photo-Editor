# ADR draft — A place on any ground is filled at the Python desk by the app's large fill model, with the photo's own grain

Decided by the lane that built it, 31 December 2026, by rules that were written down before anything ran; where it is asked was decided by the lead. It adds to [the desk's tools](draft-pytools.md) and is one of the ways of
[`cg.clear`](draft-pymodels.md). Off: as with the desk itself, no part of the app starts it.

**Why.** On boards, grass, cloth, brick or a pattern `cg.clear` fills a place softly, which shows at once. The question was whether a small way without a language model and without a paid call does better on a Mac.

**What may now happen.**
- `groundfill.filled(img, mask)` (`desktop/python/cg/groundfill.py`) gives the picture with the place of the mask, and four pixels around it, filled. The app's large fill model (Big LaMa, [ADR 2151](2151-draft-adr-u5-lamaapp-a-larger-fill-model-runs-on-the.md))
  draws the place in views of 512 pixels; where a view had to be made smaller, the photo's own grain from beside the place is laid over it. A long thin place is walked along.
  That is the way of the app's own large fill (`src/lib/fill/largeFill.ts`, `photoGrain.ts`), written with numpy and OpenCV.
- `cg.clear` asks it right after the first of its other ways that shows a doubt, and only where the ground around the place has a pattern. What it draws goes through the same looks: the checks of `cg.check`, and the app's own judge of
  fillings (the tool `judge`). Where both show a doubt the one with the smaller doubt stands, the model's where both are as large, and the doubt is told. Where there is no such model, the other ways follow as before.
- It is given the photo itself, never a picture that was filled before.
- A careless mask leaves a piece of its thing standing, and the model draws that on into the place: the foot of a vase becomes a bowl. So what stands at the rim is looked for in two ways, and is not shown to the model. `cg/left_over.py`
  goes by color and needs no model: a color that the ground does not have, or the thing itself running on over the rim without an edge. `cg/carried_on.py` is the app's own guard (`src/lib/fill/leftOver.ts`) with the same numbers, and
  asks the model twice. Where such a piece is found, `.ok` is False with its place, whichever filling stands. The first of the two is part of `cg.check.rest`, so a program that fills by itself is told, too.
- A photo is worked on in strips of rows. What a place will take is reckoned from its size before anything begins: past 4 GB for the whole program, or where the Mac has no memory to spare, there is no such filling.
- The model runs outside of the desk's lock. Python asks for each view by the tool `draw` (`desktop/scripts/askHarness/pyDeskDraw.ts`), which takes any `PlaceDrawer`. The locked Python gets no new right.
- It gives None, and the other filling stands, where this Mac has no such model or too little memory, where a view does not come within 20 seconds or the place would need more time than that, where what it drew does not even have the
  colors of its rim, where over 40 % of the photo is to be filled, and where see-through ground lies in what it looks at.

**What still may not happen.** No pixel farther than four from the mask changes. On plain ground no model is asked: there the kit's own way stands. Nothing is fetched, sent or paid.

**What was measured.** Fifteen photos with a place to fill: boards, grass, cloth, brick, tiles and plain walls, small and large places, ten of them with the true ground. Each way had one setting, chosen on 23 other pictures.
Two judges who did not know the ways ranked them blind; the true ground lay among them unannounced and was first in 16 of 20 and never in the lower half. Error: light, grain, seam and lines against the truth, 0 is like the truth and 2 the most.

| | better than today's filling, judge 1 and 2 | better than the app's own patch fill | first places of 30 | error |
|---|---|---|---|---|
| `cg.clear` today | | 1, 2 of 15 | 0 | 0.90 |
| the app's own patch fill | 14, 13 of 15 | | 2 | 0.55 |
| patches by PyPatchMatch 2.3.0rc5, no model | 15, 15 | 9, 9 | 3 | 0.47 |
| **the large model with the photo's grain** | **15, 15** | **13, 15** | **15** | **0.27** |
| the large model with detail from like places | 15, 15 | 13, 15 | 15 | 0.24 |

The verdict does not hang on the seam, where the error also counts a seam smaller than the real photo has there: without that part it is 1.05 today and 0.32 for the large model.
Of two ways with as many first places the rule takes the cheaper one, and that is the grain. On four places that the model saw at full size the last two rows are one and the same picture, and count for both.
The detail from like places got a second measure after its one named fault, a fine grid, was mended: on the eleven photos where the two differ 16 of 22 votes went to it, and with a third judge it had 7 of the 11 where the rule asked for 8.
It did better on rough ground (boards, lawn, knit, rough brick) and worse on smooth ground (glazed brick, a pale wall, marbled tiles). That is a lead and no proof.
`cg.clear` today stands for the trunk before the lane of `draft-pymodels.md`; against that lane's ways it was measured afterwards, see below.

The module is the judged way: on the same photos it takes the same views, and its grain is the same but for rounding. No judge saw it again. As it is built, with its rim of four pixels and the model in the app's own hidden page, its error
is 0.32, and 0.35 without the seam. A call took 0.1 to 0.3 s for a small place on 2 to 5 megapixels and 0.5 to 1.3 s for a large or long one on 5 to 12, the first call half a second more. The locked Python held at most 1.1 GB; what the page holds was not measured.
The judged build took 4.9 GB at 12 megapixels, more than the 4 GB that the rules allow. The module takes 2.5 GB in the same setting, with Python and model in one process.

**What was decided on the way.**
- Called on the picture that `cg.clear` had filled before, it was worse: on uneven ground that one smeared far beyond the mask, and the model went on with the smear. On a floor of boards the error rose from 0.23 to 0.69.
- Called on plain ground, where the thing's shadow lies beside the mask, it drew a dark blot on five of six sample photos, and the checks told only three of them. So it is never asked there.
- A narrow band around the place that the model is not shown, against halos and dark lines, made the fill worse: 0.25 instead of 0.22 on 51 places. It needs the ground right at the rim. Not taken.
- At first it held five GB at 48 megapixels with 36 % to be filled. In strips it is the same picture but for rounding, and the program holds 1.2 GB.
- PyPatchMatch is not taken into the desk: without a model it loses joints and the light in large places.
- The published Core ML build of the model (half precision) is right on the graphics chip, within 0.9 of 255 on average. On the Neural Engine it drew nonsense on two of three pictures, and its larger form, 1024 pixels, was off by 3 to 10 and once gave no numbers.
  So it is not used, and a picture that does not fit its rim counts as no answer.

**Known and left open.**
- The shadow or the mirror image that lies outside of the mask stays, and the model carries it on into the place. On uneven ground somebody has to give the ground of a shadow its light back before this is called.
- A long place over moss and weeds stays visible as a dark, grainy band. In a large place the finest pattern (stitches, single boards far enlarged) is soft when looked at in full size.
- Fifteen photos, one to three of each kind. Sand, water, print, shelves, people behind the thing, and places over 13 % of the photo were not tried.
