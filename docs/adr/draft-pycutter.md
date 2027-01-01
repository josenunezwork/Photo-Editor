# ADR draft — The Python desk cuts out with the app's stronger model, settles by code what only one of two models saw, and says what it was made without

Decided by the lead, 31 December 2026 and 1 January 2027; which piece belongs to a thing, what the colors may open and how long a model is waited for was decided by the lane that built it.
It adds to [the desk's tools](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md) and to [the fill of the desk](2323-the-python-desk-clears-a-thing-off-uneven-ground-as-the-app.md), and uses the cut-out of Ask (`src/lib/automation/cutTool`).

**Why.** `cg.cutout` asked IS-Net alone, on the processor, though the app has had a stronger model for weeks: right on 54 of 80 photos where IS-Net is right on 39. It started SAM for each plain call, which takes 5 GB and some seconds. It told one right cut in three as doubtful, and a program that hears a doubt spends a round on it.
And on a crowded Mac the same photo and the same call gave another cut, called sure and kept: a model that had not answered in time was treated like one that had found nothing.

**What may now happen.**
- Where the app's stronger model (BiRefNet V2 lite) is on this Mac it looks first, in the hidden page of Electron that fills places too, and IS-Net looks behind it: each of the two loses parts that the other one has. Without the stronger one all works as it did, and a program hears once which command brings it and how large it is.
- `desktop/scripts/askHarness/pyDeskPieces.ts` settles by code what only one of the two has. A piece belongs to the thing where its outline has an edge in the photo and its colors are the thing's; a thing with an outline of its own stays out and is told. Where the first model saw only a mark on the mug, the cut is of the mug, and says so.
  A place that the thing shuts in, in the very color of the ground and with an edge of its own, is an opening, as the lenses of glasses are: it stays open and is told.
  Something small that hangs on a hair or on nothing, and that only one of the two saw, stays in the cut, is told with its place, and `.sure` is False: a dark spot of the beach under the belly of a dog looks to the code like the knob of an antenna. Only a tuft of the color of what it hangs on goes without a word, where the ground beside it has not that color.
- **A pale face is told from the ground behind a ring by its light** (`cutTool/paleFaces.ts`). Both models take the middle of a plate with a dark rim, of a tray, a dial or a mirror for the ground, and neither their own doubt nor SAM's tells it from a true ring.
  The photo mostly does. The shadow of a rim falls inside on the one side and outside on the other, so behind a true opening the ground right across the rim is as often darker as it is lighter. A face takes no shadow there: beside the ground it is lighter only. Where the ground's own light goes on behind the rim, only another hue shows a face; near a bright rim that is no sign, for the rim throws its color on the ground, too.
  Such a face is filled, and the colors of the ground open nothing in it. Where neither model had seen it as solid, that is told with the place.
  Where one opening is half of the thing or more and its light shows neither, as at a tray in the very color of the ground or a frame that lies flat on it, it stays open and is told with the place.
- The colors of the ground open nothing that one of the two models saw as solid. A white bar on white paper, a white page or a white key has the ground's color and is no gap. Only a small pocket between two tufts of fur, which stands out plainly from the fur round it, is opened all the same, and an opening behind whose rim the ground's light goes on.
  In a thing of wire, a basket, a wheel or a chair of rods, the ground that was left in the corners between two wires is taken out pixel by pixel (`cutTool/wire.ts`).
- SAM is asked about a thing that nobody named only where the two leave a doubt and 12 GB are free. Else `.why` says that nobody looked for a part that may be missing.
- **Silence is no answer.** What a model did not say is told in words, `.sure` is False, and such a cut is kept nowhere: not in the desk's store, not as a stage that is done, not among the cuts of a set. What broke off is asked once more.
- Time limits count the work that the Mac could do, and not the waiting (`desktop/scripts/pydesk/workTime.ts`). By the clock none is ever more than twice as long: a page opens within 2 minutes at most, a look takes 40 seconds, a question to SAM 3 minutes with its start, a whole call 10. Stop ends the model at once.
- `.sure` is True where nothing speaks against the cut, and no longer False for what is right: fur that two models drew alike is no ragged edge, boards and tiles behind a thing are no strangers beside it, and a program that goes on with a mask of `cg.cutout` is not told again what it heard.
- A cut is told where a piece of it hangs free in an opening, as the hands of a clock whose white dial has the color of the wall, and where a thing of wire has nearly the color of its ground.
- The large models take turns (`largeModels.ts`): one works at a time and gives its memory back before another comes. Colors at the rim, the sums behind the check of the rim and the finer rim are worked out in strips, to the same bytes as before.

**What still may not happen.** Nothing is fetched by a call, nothing leaves the Mac, and nothing is paid. A lesser cut is never given out as the full one. Bytes that are not the model's are neither kept nor run.

**What changed in the app's own cut-out.** Ask asks one finder, as before. Its cuts change where a small place of nearly the ground's color was opened though the finder had seen it as solid: that is now done only for the very hue of the ground with another color along most of its rim, so the brown foot of a mug on boards stays. Things of wire are cleaned as at the desk.
Pale faces are filled there, too, and the sentences about them, about a piece that hangs free and about wire are told. Cuts that sets had kept are made anew (`MADE_BY`).

**What was measured.** All of it on one Mac (M5 Ultra, 96 GB), and no model was asked anything in words.

A bench of 41 cut-outs whose truth is known, with the same things for both. A number from 0 to 100 says how much of a flaw an eye sees on a plain ground, and 70 is right:

| | the desk before | now |
|---|---|---|
| right | 22 | 32 |
| wrong and called fine | 6 | 0 |
| right and called doubtful | 3 | 4 |

217 more drawn scenes, among them things blurred, cut off by the border, and pale on pale: 170 right, of these 20 told as doubtful, and 14 wrong and called fine, most at 60 to 69. The first form of this change told 46 of 155 right ones.
24 pictures that nothing was tuned on, most of them of thin things, as cages, whisks and wool: 16 right, of these 11 told; 2 wrong and called fine, one by a pale line along a cord, and one by a fault of the drawing.
56 drawn things of the kinds that are hardest to cut: 27 right, of these 14 told; 7 wrong and called fine: two ferns, lace, a colander, a chain, a clear bottle and a tan bag on wood.

Real photos have no truth. Two cuts of each, sides mixed, judged by eye before the key was opened: on 13 hard ones (fur, hair, wool, a feather, a ball of rattan) the new one was better on all 13; on 14 easy ones it was better on 9, the same on 5, worse on none.
Of 34 product photos with a strange mark laid on them the first form of this change cut out the mark alone on 16. Now no product is lost; in two a part that lies under the mark is missing, and told. The same 25 products without a mark all come out whole, 23 of them called sure; a helmet keeps a strip of ground between two white bars, and is told.
Pale faces behind a dark rim, drawn by somebody else once the rule stood: of 12 none was right before and 6 were called sure; now 9 are right, and 3 are wrong and told. Of 18 true openings 17 stay open, and one is filled and told.
36 drawn things of wire: 206,853 pixels off before the step for wire, 125,052 with it; wrong and called sure 15 before, 3 now.

The same call while a model was held still, ended or taken away: 26,919 pixels off and called sure before; now none off, or told.

One cut-out of a new photo, the whole command with its start; memory of all processes together, at the peak:

| | 2 megapixels | 12 | 48 |
|---|---|---|---|
| of whatever stands out, before | 25 s, 7.1 GB | 30 s, 7.1 GB | 50 s, 10.2 GB |
| now | 14 s, 3.5 GB | 19 s, 3.8 GB | 42 s, 4.4 GB |
| of a thing that is named, before | 32 s, 5.9 GB | 39 s, 6.3 GB | 93 s, 10.0 GB |
| now | 29 s, 5.8 GB | 34 s, 6.1 GB | 60 s, 6.3 GB |

In one program each further photo takes 1 to 7 seconds, 30 where SAM is asked, too. The same photo again costs nothing.

**What stays open.**
- 48 megapixels take 4.4 GB and not under 4. What is left is the page of IS-Net (2.6 GB) and the photo itself. A switch of macOS for Node's memory (`MallocLargeCache=0`) takes half a gigabyte more off.
- Glass and clear plastic keep their old ground, and so does one lens of a pair of gold glasses. That is told, but for one soft bottle. Lace, ferns, a colander and the links of a chain stay filled where the ground in their small holes is shaded, and nothing is said.
- A pale middle whose light shows neither face nor ground stays open and is told: a tray whose floor has just the ground's light, a mirror that shows something darker. So are true frames that lie flat or hang close to their wall.
- A collar that flares outward, under light from straight above, throws its shadow outside all round. So its opening is taken for a pale face, filled and told. A lampshade or a funnel seen from above may do the same.
- Pale fields side by side, as the keys of a keyboard, the squares of a chessboard or the panes of an album, have no ground right behind their rim, so their light is not read. Where both models take them for the ground, they are lost: told in most drawings, silent at a pale fence and at the stitches of a button and a strap.
- Three of 36 drawn things of wire are still wrong and called sure, by little (68 to 69 of 100), and very thin right ones are often told, because the check of the rim finds no edge at a line of a few pixels.
- A rim eaten by about three pixels, on a ground of nearly its color, is not told. Nor are fine hairs that were lost where both models agree.
- A strip of pale tile can stay under a lamp's shade, and a ball that the photo cuts off at the bottom gets a small foot there.
- Photos that are cut as a set (`pyDeskSets.ts`) are still cut by IS-Net alone, as before. The stronger model comes there later.
- What touches nothing and is smaller than 0.4 % of the thing is dropped without a word before the two models are held against each other (`cutTool/found.ts`), as before.
- A thing that a program names gets no second look by the other model. SAM draws named things of wire too full; that is always told.
- The desk inside the Mac app works with the usual model on the processor, as before. Its process is no Electron and opens no page for the graphics chip, so the stronger model runs only from the command line, and the app does not name the command that would bring it.
- Ask itself still works with one finder. Whether a mark on a product misleads it as it misled the desk was not looked at.
