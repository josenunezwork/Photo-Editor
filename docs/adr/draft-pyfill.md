# ADR draft — A place on any ground is filled at the Python desk by the app's large fill model, with the photo's own grain

Decided by the lane that built it, 31 December 2026, by rules that were written down before anything ran; where it is asked was decided by the lead. It adds to [the desk's tools](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md)
and is one of the ways of [`cg.clear`](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md). Off: as with the desk itself, no part of the app starts it.

**Why.** On boards, grass, cloth, brick or a pattern `cg.clear` fills a place softly, which shows at once. The question was whether a small way without a language model and without a paid call does better on a Mac.

**What may now happen.**
- `groundfill.filled(img, mask)` (`desktop/python/cg/groundfill.py`) gives the picture with the place of the mask, and four pixels around it, filled. The app's large fill model (Big LaMa,
  [ADR 2151](2151-draft-adr-u5-lamaapp-a-larger-fill-model-runs-on-the.md)) draws the place in views of 512 pixels; where a view had to be made smaller, the photo's own grain from beside the place is laid over it. A long thin place is walked along.
  That is the way of the app's own large fill (`src/lib/fill/largeFill.ts`, `photoGrain.ts`), written with numpy and OpenCV.
- `cg.clear` asks it right after the first of its other ways that has anything against it, and only where the ground around the place has a pattern or a long edge that runs on behind it. What it draws goes through the same looks: the checks of
  `cg.check`, and the app's own judge of fillings (the tool `judge`). Of the two the one with the smaller doubt stands; where they differ by less than half a fault, the model's. What is wrong is told whichever stands. Where there is no such
  model, the other ways follow as before.
- It is given the photo itself, never a picture that was filled before.
- A careless mask leaves a piece of its thing standing, and the model draws that on into the place: the foot of a vase becomes a bowl. So what stands at the rim is looked for in two ways, and is not shown to the model. `cg/left_over.py` goes by
  color and needs no model: a color that the ground does not have, or the thing itself running on over the rim without an edge. `cg/carried_on.py` is the app's own guard (`src/lib/fill/leftOver.ts`), and asks the model twice; to its numbers one
  is added: a blot of 30 cells counts in a place of any width, where the app asks for a hundredth of the place. Where such a piece is found, `.ok` is False with its place, whichever filling stands. The first of the two is part of
  `cg.check.rest`, so a program that fills by itself is told, too.
- A photo is worked on in strips of rows, and so are the looks at any filling (`cg/check`) and the look for a shadow (`cg/shades.py`), to the same numbers as before. What a place will take is reckoned from its size before anything begins: past 4
  GB for the whole program, or where the Mac has no memory to spare, there is no such filling.
- A joint or another long edge of the ground that breaks off in the place is told also where the soft rim around the mask was filled with it; the looks at a filling had read such edges right at the mask, where they were gone already. And a joint
  that the kit's own way wipes away beside the place counts as no shadow: it stays as it was.
- The model runs outside of the desk's lock. Python asks for each view by the tool `draw` (`desktop/scripts/askHarness/pyDeskDraw.ts`), which takes any `PlaceDrawer`. The locked Python gets no new right.
- It gives None, and the other filling stands, where this Mac has no such model or too little memory, where a view does not come within 20 seconds or the place would need more time than that, where what it drew does not even have the colors of
  its rim, where over 40 % of the photo is to be filled, and where see-through ground lies in what it looks at.

**What still may not happen.** No pixel farther than four from the mask changes. On plain ground no model is asked: there the kit's own way stands. Nothing is fetched, sent or paid.

**What was measured.** Fifteen photos with a place to fill: boards, grass, cloth, brick, tiles and plain walls, small and large places, ten of them with the true ground. Each way had one setting, chosen on 23 other pictures. Two judges who did
not know the ways ranked them blind; the true ground lay among them unannounced and was first in 16 of 20 and never in the lower half. Error: light, grain, seam and lines against the truth, 0 is like the truth and 2 the most.

| | better than today's filling, judge 1 and 2 | better than the app's own patch fill | first places of 30 | error |
|---|---|---|---|---|
| `cg.clear` today | | 1, 2 of 15 | 0 | 0.90 |
| the app's own patch fill | 14, 13 of 15 | | 2 | 0.55 |
| patches by PyPatchMatch 2.3.0rc5, no model | 15, 15 | 9, 9 | 3 | 0.47 |
| **the large model with the photo's grain** | **15, 15** | **13, 15** | **15** | **0.27** |
| the large model with detail from like places | 15, 15 | 13, 15 | 15 | 0.24 |

The verdict does not hang on the seam, where the error also counts a seam smaller than the real photo has there: without that part it is 1.05 today and 0.32 for the large model. Of two ways with as many first places the rule takes the cheaper
one, and that is the grain. On four places that the model saw at full size the last two rows are one and the same picture, and count for both. The detail from like places got a second measure after its one named fault, a fine grid, was mended:
on the eleven photos where the two differ 16 of 22 votes went to it, and with a third judge it had 7 of the 11 where the rule asked for 8. It did better on rough ground (boards, lawn, knit, rough brick) and worse on smooth ground (glazed brick,
a pale wall, marbled tiles). That is a lead and no proof. `cg.clear` today stands for the trunk before ADR 2323; against that lane's ways it was measured afterwards, see the next table.

The module is the judged way: on the same photos it takes the same views, and its grain is the same but for rounding. No judge saw it again. As it is built, with its rim of four pixels and the model in the app's own hidden page, its error is
0.32, and 0.35 without the seam. A call took 0.1 to 0.3 s for a small place on 2 to 5 megapixels and 0.5 to 1.3 s for a large or long one on 5 to 12, the first call half a second more. The locked Python held at most 1.1 GB; what the page holds
was not measured. The judged build took 4.9 GB at 12 megapixels, more than the 4 GB that the rules allow. The module takes 2.5 GB in the same setting, with Python and model in one process.

In `cg.clear` it was measured on 54 other places whose true ground is known (drawn boards, rugs, walls and cloth, and the app's own beach and lake). Its error there, as above:

| | the first way alone | the ways of ADR 2323, which have the same model inside the app's chain | with this step |
|---|---|---|---|
| all 54 | 0.46 | 0.31 | **0.27** |
| the 33 where it was asked | 0.57 | 0.35 | **0.27** |

It stood on all 33. By more than 0.03 it was nearer to the truth on 16 and farther on 6. Of those six, looked at enlarged, four look alike either way, one is bad either way and is told, and on one the number is wrong: the other way had laid the
same blot again and again. 34 places were called fine, and 33 without it. A call took 1.6 seconds in the middle, and 1.3 without.

- Forty careless masks are a standing test (`test_careless.py`). 39 are told with the place of what was left; on a Mac without the model also 39, 34 of them with the place. The fortieth is a dog whose hind legs stay on sand of nearly their
  color: it is called fine, as it was before this step.
- The look for such pieces alone, without the model, was set on 99 pictures. On fresh ones it told 137 of 156 careless masks, and wrongly one of 156 careful ones. Of masks that are drawn wide on purpose, a box or an ellipse around the thing, it
  took the ground for a piece of the thing in 11 of 312, and of masks over ground where no thing stood in 6 of 156: on a lake, a ridge, rocks and the sea.
- The app's guard asks for a hundredth of the place, and so passed over a brown blot where an ear of the dog stayed at the rim of a place that filled most of the view. On 620 fresh places of such width, 455 of them with a mask that holds the
  whole thing, the added number found one more piece, and rightly; of those 455 two were called wrongly, with it and without it.
- Six things on plain ground, with a careful mask: no model was asked, and all are fine, as before.
- Clean ground with one long edge behind the thing, 24 drawn ones (a table before a wall, a joint, the corner of a room, large tiles; without a shadow, with a soft one and with a dark one): it was asked on 13 and was nearer to the truth on 11,
  with an error of 0.35 instead of 0.53. On the two others a dark shadow lies beside the thing; there both show, and both are told.
- At the real locked desk, on the beach enlarged to 48 megapixels: with 9 % to fill 42 to 65 seconds, with 36 % about 105, and 3.4 GB in both; in both the model is asked and its filling stands. Before the looks worked in strips it was 5.2 and
  5.6 GB, of the 6 GB with which the desk ends a program, and the model was asked in neither. At 12 megapixels it is 1.3 GB. Nearly all of the time is that of the other ways in the app, and the Mac was busy with other work.

**What was decided on the way.**
- Called on the picture that `cg.clear` had filled before, it was worse: on uneven ground that one smeared far beyond the mask, and the model went on with the smear. On a floor of boards the error rose from 0.23 to 0.69.
- Called on plain ground, where the thing's shadow lies beside the mask, it drew a dark blot on five of six sample photos, and the checks told only three of them. So it is never asked there. What is plain is told by the ground alone: its
  roughness in the middle, from one cell of four pixels to the next, is under 0.002 of the range from black to white, and no edge of the photo comes up to both sides of the place in one line. Around the six sample things there is no such edge,
  with a careful mask and with eight careless ones each. That the kit's own way filled the place says nothing: with a careless mask it refuses plain ground (30 of 30), and under a line or letters it lays the light of any ground.
- Asked after all the other ways it only cost time. By itself it was nearer to the truth than they together (0.22 and 0.29 on 50 places) and took 0.9 seconds instead of 4.0. So it comes right after the first.
- Where both fillings show, a small difference of their doubts means nothing: of 43 such places with known ground the model's was the nearer one on 33. With half a fault as the least difference that counts the error is 0.74; with none it is
  0.76, with the model's always 0.75 and with the first way always 0.89. The half was chosen on these same places.
- What the app says of a filling and counts as less than a whole fault, as that it is only a guess, is a word in `.why` and no doubt.
- A narrow band around the place that the model is not shown, against halos and dark lines, made the fill worse: 0.25 instead of 0.22 on 51 places. It needs the ground right at the rim. Not taken.
- At first it held five GB at 48 megapixels with 36 % to be filled. In strips it is the same picture but for rounding, and the program holds 1.2 GB.
- PyPatchMatch is not taken into the desk: without a model it loses joints and the light in large places.
- The published Core ML build of the model (half precision) is right on the graphics chip, within 0.9 of 255 on average. On the Neural Engine it drew nonsense on two of three pictures, and its larger form, 1024 pixels, was off by 3 to 10 and
  once gave no numbers. So it is not used, and a picture that does not fit its rim counts as no answer.

**Known and left open.**
- A dark shadow or a mirror image that lies outside of the mask stays, and the model carries it on into the place as a blot. It is told. A soft shadow that the other ways believe gets its light back first, and the model draws from that.
- Of a careless mask over fur on sand of its own color nothing is told. And where such a mask, or a wide one, lies on water, rocks or a ridge, the ground is now and then taken for a piece of the thing: the filling is right and is called
  doubtful.
- Of a clean wall with joints the looks at a filling tell too much: on 23 of 100 such walls, tiles and tables where nothing had been done at all they named a fault, mostly hard edges or a piece that lies there several times. So a right filling
  is now and then called doubtful there.
- The line of a room's corner that ends at the table may end in a blur, and that is not told: it has no other side from which it could go on.
- Where a wide mask cuts through a thing and the model does not draw on with the piece that stays, that piece is not always named, as an ear of the dog and half a person beside an ellipse at 12 megapixels. The place was not fine there, for
  another reason.
- A long place over moss and weeds stays visible as a dark, grainy band. In a large place the finest pattern (stitches, single boards far enlarged) is soft when looked at in full size.
- The blind trial had fifteen photos, one to three of each kind. On sand and water only the error was measured, and looked at by the lane. Print, shelves, and people behind the thing were not tried.
