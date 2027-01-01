# ADR draft — The fill model is asked under any sky, marks, soft repeats and narrow pieces that were left are told, and the ground is looked at once

Decided by the lane that built it, 1 January 2027. It amends [when the fill model of the Python desk is asked and what it is shown](2327-a-place-on-any-ground-is-filled-at-the-python-desk-by-the.md)
and [what the desk calls a fine place](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md).

**Why.** On a plain ground the fill model is never asked. A ground counted as plain where half of it was calm, and a sky is calm however many trees stand under it. So behind a tall thing before sky and trees the model was not asked, and a gray ghost of the thing, a glow or a box was given and often called fine.

A filling on boards or cloth was called fine with marks across the grain, joints that break off or a weave drawn another way. Its steps are as strong as those of the ground, only they run another way, and no look asked for the way.

Since soft waves are no longer called repeated by chance, a wave that truly lay there twice was not told any more either. It has few separate marks, so a piece of it comes to five or seven standard errors from chance and never to the eight that were asked for.

And a pale side of a vase that a careless mask had left beside the place was taken for a part of the ground, because single spots of water or sand have its color. The model carried it on, and the picture was called fine.

**What may now happen.**
- A ground is plain only where four fifths of it are without strong pattern, too (`desktop/python/cg/check/_patches.py`). A shadow beside a thing and the weave of a cloth stay plain.
- A filled place whose steps in some direction are 1.4 times as strong as the strongest that the same shape has anywhere on the ground near by is told as marks, and `.ok` is False (`desktop/python/cg/check/_unlike.py`).
  This is asked only where nothing else was told, only in places of 2,000 pixels and more, and only where the ground has much the same everywhere. Who has a thing and its rim beside the place cannot say what does not belong there.
- A piece that lies there several times is told from five standard errors on where at least three pieces lie again at one and the same step, go five errors beyond that together, make up half of all that are alike, and where a piece has its like twice as often as on the ground
  (`desktop/python/cg/check/_seams.py`). What was told from eight on is told as before.
- A narrow area without an edge that reaches from the middle of the place a little over its rim is a piece of the thing, unless the ground has two more areas of its color and size, or its color again beyond the outline (`desktop/python/cg/left_over.py`).
- The app says with its first answer whether the ground is even, and fills it in the same call if it is not. It says, too, whether its fill model is on this Mac: where it is not, the photo is not searched for what the model must not see (`desktop/scripts/askHarness/pyDeskFill.ts`).
- On a ground with a pattern the light alone shows over all of the place. So it is laid last there, and only where everything else shows more.

**What still may not happen.** On a plain ground the fill model is not asked. Untouched ground is not called marked. Nothing is fetched, sent or paid, and nothing outside the place, its soft rim and its shadow changes.

**What was measured.**
- **Sky over trees.** 136 of the kept places counted as plain ground, now 106. The 30 between them were cleared with the model, before and after, and looked at: 8 were called fine, now 13, and none looks worse.
- **Marks.** None of 1,080 pieces of untouched ground and of 229 true grounds is told.
- **Repeats.** Of the same 1,080 pieces 17 are told (13 before, 54 before chance was asked for), of the true ground of 209 places 2 as before, and none of 180 drawn soft waves. Of 90 drawn waves with a piece laid twice 36 are told, before 19. Of the kept fillings 16 more are told, the alarm's waves among them, and in each that I looked at the eye
  finds the repeat.
- **Narrow pieces.** With the model all three fillings that the reader had found, pale slivers of two vases and a lamp, are told with their place. Of forty other careless masks all are told as before. Newly named without reason are 2 of 330 drawn grounds of bricks, tiles, cobbles, boards and books under wide masks, and none of 353 places with a careful mask.
- **Speed.** `cg.clear` on drawn boards without the fill model, on a busy Mac, before and now: 16.8 and 13.6 seconds at 2 megapixels, 26.5 and 19.3 at 12, 46.5 and 37.3 at 48; the same call once more 4.0 and 2.5, 5.8 and 4.0, 26.0 and 10.0. The pictures are the same, bit for bit. At 48 megapixels the time was up before the last way, so the first call gave
  another picture than the second; now both give that of the second.

**What stays.**
A soft gray cloud in the shape of the thing can still be given in a sky and called fine, where the model's clean sky is given up for hard edges in the trees below it. A large piece that a careless mask leaves in the color of the ground, as a leg before a rock, is carried on and called fine. A repeat is looked for only as far away as two pieces are long.
On a ground that is regular itself a right filling may be told. The app's own guard (`src/lib/fill/leftOver.ts`) has not the rule for narrow pieces.
