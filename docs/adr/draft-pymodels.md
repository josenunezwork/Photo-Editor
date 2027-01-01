# ADR draft — The Python desk clears a thing off uneven ground as the app does, and calls a place fine only where nothing of it shows

Decided by the lead, 31 December 2026; how the model is run, when a shadow is believed and what counts as showing was decided by the lane that built it.
It adds to [the desk's tools](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md) and uses the chain of [ADR 2234](2234-ask-takes-a-thing-off-its-ground-with-the-app-s-own-fill.md) and [ADR 2289](2289-clearing-a-thing-away-tells-whose-shadow-is-whose-and-says.md).

**Why.** On boards, cloth, sand or a patterned floor `cg.clear` laid only the light of the ground into the place. That shows at once, and its help sent programs to `cv2.inpaint`, which did worst of all ways that were measured. The app has had better ones for long.
The first form of this change took them, and a second reader found that it called fillings fine that showed, left shadows standing and changed ground beside a flat mark without a word.

**What may now happen.**
- `cg.clear` has four ways to fill a place, all of them the app's own code (`desktop/scripts/askHarness/pyDeskFill.ts`): the kit's for even ground, the chain of Ask (`clearAway`), the same filling inside the mask and four pixels around it, and the light of the ground alone.
  `cg/clearing.py` decides which is tried, begins the next only where the one before shows, and gives the one that shows least. After 40 seconds no other way is begun.
- A soft shadow goes with its thing, as it always did on even ground. On any other ground the chain, which knows soft shadows, is believed only where the ground that it lit had lain in one, and what stands there and is closed off by a hard edge of its own, as a phone or a cup, stays to the pixel.
- A dark shadow stays. `cg/shades.py` looks for it, says where it stands, and changes no pixel: what is dark beside a thing may be another thing, and only who marked the one can say. A form of this change that gave such shadows their light back erased a phone and a box beside a mug.
  Then `.ok` is False, and the answer says to mark the shadow, too. Where something dark that lay around the thing was left although no shadow stands any more, the answer calls it a part that the mask left out: it may be a hand as well as a shadow, and this cannot tell.
  Where there is no shadow, nothing but the mask and four pixels around it changes, and with `shadow=False` nothing else ever does.
- `.changed` is a mask of all that is not as in the photo. `.why` says how the place was filled, also where it is fine. No filling takes the place of another in silence.
- `.ok` is False only where something was seen that shows. That the app only guessed what lay behind is a word in `.why`. As a fault it sent a program on to fill the place by itself, and worse.
- Where a place shows, the help says to lay a piece of the same ground there. It said before to fill each row from both sides: on plain ground that is right, and on a speckled glaze it drew streaks.
- `cg.check.rest` and `cg.check.fill` see more than the app's own checks, whose answers they still hold (`cg/check/_cleared.py`): a shadow that still stands, a line of the thing that was left, a step of light or color or a thin line along the rim, lines that end there, a piece that lies
  there again, and a smear, which has the light of the ground and not its grain. So a program that fills by itself hears it, too, and `cg.clear` is judged by nothing else.
- Where the app's larger fill (Big LaMa) is on this Mac, each place is drawn by it, too, and the app's own rule keeps one of the two (`isLargerBetter`): the larger one, unless it drew something that the ground around has nowhere or that is off its light. That is a guess by code and can be wrong:
  on a weave of linen it kept the model's over a truer one. Where its picture has less than 0.85 of the fine texture of the photo there, it gets the photo's grain.
- The model runs in a hidden page of Electron beside the desk's lock (`graphicsModels.ts`), in the app's own code for the graphics chip. The page reaches no address and no file but its own. It opens at the first place, ends after a minute without work, and a place that it
  does not fill within 20 seconds is filled without it. Its file is read by length and SHA-256 at each start. The locked Python gets no new right.
- `npm run desk:models` brings the file. It says from where and how much, and fetches only after a yes, by the code and from the address that the app uses. `--from` takes a file that is here already. 204 MB are fetched and 102 MB kept, in the folder of the models of the command line.

**What still may not happen.** Nothing is fetched by a call, nothing leaves the Mac, and nothing is paid. Bytes that are not the model's are neither kept nor run. Without the model all works as said above, and `.why` names the command that brings it.

**What changed in the app's own chain.**
- Where a wall meets a floor, the shade of the wall could be taken for the shadow of the thing, and the line between them went with it, unseen by the checks. A line of the photo that goes where only its light should come back is a fault now (`wipedLine`), and the next way is taken.
- Whoever asks for it (`isShown`) gets the least faulty filling beside a refusal. Ask does not.
- Ask's own fillings came out to the byte as before on 82 of 83 places, in the same time; the one that differs is the line that went.

**What was measured.**

Twelve grounds whose bare picture is known, each with a thing and a soft shadow laid on it. Light: how far off it is on average, in steps of 255; lines: the share of the larger pattern that is kept. Before, without the larger fill, and with it:

| | light | lines | fine before, now |
|---|---|---|---|
| boards | 9.9, 6.7, 6.5 | 0.01, 0.87, 0.92 | no, yes |
| wall with a floor line | 3.6, 1.3, 1.3 | 0.03, 1.00, 1.00 | no, yes |
| cloth | 10.5, 8.2, 10.2 | 0.12, 0.70, 0.51 | no, yes |
| linen | 8.9, 7.3, 7.3 | 0.12, 0.86, 0.72 | no, yes |
| sand | 4.3, 4.9, 4.5 | 0.04, 0.36, 0.45 | no, yes |
| rug | 6.2, 5.7, 4.4 | 0.03, 0.75, 0.44 | no, no |
| stone floor | 8.2, 5.8, 5.8 | 0.01, 0.08, 0.08 | no, yes |
| glaze | 3.5, 2.7, 2.7 | 0.00, 0.22, 0.00 | no, yes |
| marble | 7.4, 10.9, 11.2 | 0.06, 0.49, 0.51 | no, yes |
| wall, slope, paper | the same bytes as before | | yes, yes |

On marble the light is farther from the truth than that of the soft filling: its veins cannot be foreseen. Seen by eye it looks like stone, which the soft one did not.

Photos of a mug on boards, a wall, sand, a shore and a rug, with the mask on the mug alone: each dark shadow stays and is told with its place, in 11 of 11; five soft ones are taken along or too faint to see, and called fine. Fourteen with a second thing beside the mug, as a phone, a box, a tin or a ball:
in 13 not a pixel of it changed, and in one, a gray ball on sand that touches the mug, 1,659 pixels by 9 steps of 255 at most. On 32 places with a flat mark not a pixel changed beyond the mask and its four pixels.
On 168 bare places the look for a shadow was wrong 11 times, 8 of them on one shore with a person marked roughly.

What the checks tell of 32 bare places, as they are and ruined on purpose, counted before the look for the shadow was made anew:

| | told before | told now |
|---|---|---|
| nobody touched it | 3 | 3, the same |
| a tenth darker | 11 | 28 |
| of another tint | 5 | 28 |
| too light on one side, too dark on the other | 6 | 25 |
| one piece laid again and again | 15 | 25 |
| smeared | 27 | 27 |
| shifted by a ninth of its height | 11 | 16 |
| the shadow left standing | 8 | 25 |

Filled row by row on purpose, 231 of 334 places are told as smeared, and softened 250. The rest of the first kind lies on ground with next to no grain: 1.6 steps of 255 from pixel to pixel in the middle. Of 340 places that nobody touched, half of them under letters, none is told, and of 99 fillings of the chain none.

A call takes as long as the place is large at full size, times the ways that it needs: one on even ground, two to four elsewhere. At 2 megapixels 50 calls took 4 seconds in the middle and 26 at most, on a Mac that was busy with other work all the time. At 12 megapixels a large mug on boards took 53 seconds there, a mark on a shore 21.
No way is begun after 40 seconds, so the longest wait is that and the one way that runs then. The page of the larger fill takes 0.27 GB of memory of its own beside 0.2 to 0.3 GB that Electron shares among its processes, and gives all of it back after a minute.

**What stays open.**
- The app's Ask has the same blind spots: its checks gave the answers in the column "before" of the second table. They are code of their own, and nothing of it was changed here.
- A dark shadow is only told. To take it along, the program marks it itself; a mask of it from code could hold what stands in it.
- A shadow longer than 0.8 of its thing, or too faint to stand out of the ground's own pattern, is not found; then a step along the rim tells it, or nothing does.
- On even ground the kit itself can take a gray thing that touches the first one for its shadow. That is older than this change, and the same in Ask.
- The app's page lays grain over the larger fill only where it was enlarged. The same missing grain would help there, but the worker that fills a selection has no room left for it.
