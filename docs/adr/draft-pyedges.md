# ADR draft — Two networks on the Mac draw the edge of a cut-out hair by hair, and it is taken only where the photo speaks for it

Decided by the lead, 31 December 2026, and on 1 January 2027 that a finer edge has to win or stay out. The rules around the networks were decided by the lane that built them.
It adds to [the cut-out that brings its own colors](2312-a-cut-out-in-the-python-desk-brings-its-own-colors-at-the.md) and to
[the app's tools at the Python desk](2315-a-program-at-the-python-desk-may-call-the-app-s-tools-for.md).
Off: `cg.cutout` does not ask for it yet. That comes as a tool of its own, once the new cutter is in.

**Why.** The cut-out of the Python desk has the edge of a mask that was found in a small picture of the photo. Around fur, hair, threads and feathers it takes ground along or cuts hairs off.
Five ways were laid before two judges who did not know which was which, on 13 photos with a hard edge. The one that is built here stood before today's cut in 12 of the 13 with both judges. One other did as well and came first a little more often, but
it follows no mask, so nobody can tell it which thing to cut, and it is larger.
The rules that were built first believed the networks everywhere at the edge. A reader saw 25 pairs without knowing the sides: that edge was better in 14, level in 4, and the mask's own was better in 7. The solid white wire of a
basket had become half clear, the strings of a violin came in dashes, a flower had lost stalks. So the new edge is now taken place by place.

**What may now happen.**
- `finerEdge` (`desktop/scripts/askHarness/fineEdge/finerEdge.ts`) takes a photo and the mask that says what the thing is, and gives the mask back with a finer edge. One network (BiRefNet_HR-matting) looks at the whole
  thing in a square of 1024 pixels, the other (ViTMatte small) at hair and threads in full size, square by square.
- The rules lie in `desktop/python/finer_edge.py`. The mask stays the judge of what the thing is. The networks are asked near its edge; farther out only for strands, and for a small part in the thing's own colors that the mask had missed.
  What they draw is taken where the photo speaks for it (below), and everywhere else the mask's own edge stays.
- Once the networks drew the edge, what was said against the mask's old rim is taken back (`doubtsLeft`), and only what speaks against the thing itself stays. `cg.cutout` looks at the new rim with its own check, as at any other.
- It runs in a process of its own beside the desk's lock, because that lock refuses the graphics chip. The process cannot reach the net, works on one photo, and ends. One network is in memory at a time. Two runs wait for one another.
- `npm run desk:edges` brings the networks. It says from where and how much, and fetches only after a yes, by the code that the app fetches its models with. The makers' files (548 MB) come from their own pages on `huggingface.co`, each at
  one version of the page, and are taken only with the right length and SHA-256. On the Mac they are put together for Core ML without PyTorch (`buildNetwork.ts`). 562 MB stay, in the folder of the models of the command line. `--from`
  takes files that are here already.
- What was made is written down file by file, the helper with it (`files.json` in the same folder), and looked at again before the first use in each process. Where something is harmed, the same command makes it anew from what is here and
  fetches nothing; only numbers that are lost are asked for again.

**What still may not happen.**
- No wish fetches anything, and no photo leaves the Mac.
- No pixel outside the band at the edge changes: the process says where the band is, and the app compares every other pixel before it takes the answer.
- A wire, a string, a strap or a stalk does not fade and does not break: where the new cover comes less near to all than the mask's, the mask's edge stays.
- Without the networks the mask comes back as it was, and the answer says so and why. The same where another large model is in memory and does not leave, where memory is short, where the networks look at something else than the mask does, and
  where they give no answer. Whoever has a Mac that cannot run them is told that, and is not sent to a command that would refuse.

**When the new edge is taken** (1 January 2027). It is looked at in a copy of at most 1,600 pixels; lengths are shares of the longer side. At each place the mask's edge stays, unless one of these speaks for the new one:
- *The photo.* The new cover explains the ups and downs of the colors there clearly better: it leaves at most .45 to .65 of what the mask leaves unexplained.
- *Hair.* Gaps reach more than 0.4 % into the thing, beside a solid body, and the new cover explains .3 to .5 of the ups and downs of the colors there.
- *The mask itself.* Its edge is softer there than 0.4 to 0.6 %, or it is half clear at an edge where the new one is not.
- *A thick piece*, one that a round of 0.5 % fits into, goes or comes as a whole. It goes where it has the ground's colors and the thing lies right beside it, and it comes where it has the thing's.

Neighbors within 2.4 % decide together. Each limit is there because of what goes wrong without it. The numbers are from 75 masks of 69 drawn pictures whose true cover is known. With all limits 5,441 places come out plainly better than in the
mask and 161 plainly worse. A place is a square of 2.5 %; plainly means that its edge lies half a pixel nearer to the truth, or farther from it, on average. "By eye" stands where these pictures do not show what real photos do.

| Limit | Without it | Three unlike cases |
|---|---|---|
| The cover may fade by .05 to .1, not more | 1,427 worse | white wire, lace, grass before grass |
| Hair needs a solid body beside it, .1 to .3 of what lies around | 175 worse, but 5,701 better | wire basket, white stool, fern |
| What opens has the ground's colors, .5 to .7 of it; asked where it is .02 to .1 of what changes | 167 worse | rim of a saucer, white stool, gray fur |
| Farther in than 2 to 3 % nothing opens, unless .55 to .7 of it has them | 685 worse | fur before sand, pale fur before gray, shadows deep between hairs |
| Half clear in the mask counts where the new cover has an edge, .01 to .04 of ups and downs | 787 worse | dark hair, blond hair, dark fur |
| A soft or half clear mask opens nothing that was solid, .1 to .3 of what changes | 320 worse | fur before sand, dots on a turntable, shadows in a mask that is nearly solid |
| A thick piece goes only with the ground's colors, .55 | 302 worse | a head under blond hair, a dog's toe, the tank of a motorcycle |
| and with the thing right beside it, .25 of the ring around it | by eye | a dog's leg, a leaf, an arm of a snowflake |
| and where less than half of it is thin | 221 worse | white stool, wire basket, the light side of a wire |
| A thick piece comes only with the thing's colors | 426 worse | pale fur, dark hair, the wheel of a motorcycle |
| and its neighbors never close a gap that shows the ground | 182 worse | pale fur, rattan, a gap in a fringe |
| Hair is no piece: .15 of it is hairy, and it explains more than half | only 3,306 better | wool, a pelt, a dog |
| Neighbors: taken from .2 on, all of it from .8 | 458 worse | pale fur, grass, wool |

Three more came with the masks of the new cutter, later on the same day. Each was taken out in turn, and a made-up scene in the tests notices it.
**They rest on few pictures: before they land, each needs three unlike ones.**

| Limit | What went wrong without it | What it must leave alone |
|---|---|---|
| A small opening that the thing closes in stays shut where the thing shows the same color right beside: .08 to .12 of what lies around, 35 to 50 of 255 apart at most | 21 pale dots in the rim of a turntable, the color of its ground | 58 real small openings in drawn things: the thing shows such a color beside none of them |
| Thick openings in the midst of the thing make up .15 of it at most; beyond that they are another opinion of what the thing is | the pale keys of a dark remote control, .32 of it: an error of 58,504 pixels, and 621 with the limit | real openings, .07 and less: a colander, the ground between stalks, a strap, a motorcycle |
| A stretch that is half clear all over, .2 to .3 of what changes, is no hair where the thing and its ground are 25 to 35 of 255 apart or less | white wires of a basket on white turned half clear, and a pale ribbon | drawn furs, over 120 apart; white fur on gray, 60 to 80 |

In three other drawn things with large pale parts of their own, the keys of a calculator, a label and the cones of a speaker, the networks opened none, so the second limit had nothing to do there.

What speaks for the new edge was held against the same pictures: without the photo's word 3,945 places come out better, without hair 2,533; without the soft edge 506 slightly better ones are gone (a pouch on sand, a soft cup, a bottle on a
beach), and without the half clear places the cracks in a lamp's shade, in a vase and in frayed cloth stay.

**What was measured** (1 January 2027).
- *The same 25 pairs again,* sides mixed, one pair of eyes: the new edge is plainly better in 12, slightly in 8, level in 4, and in one, a snowflake, today's is slightly better. All of the 14 that were better before still are. The rules were
  made with these photos in sight, so this is no proof for others. Three limits came after that look; the places that they changed in these photos were looked at enlarged, and none is worse.
- *Pictures that the rules had not seen:* 23 drawn ones with a known cover. The error, as the sum of the differences in thousands, goes from 386.5 to 258.4 with the rules that were built first and to 268.5 now; 1,043 places came out plainly
  worse, and 15 do now; 8 pictures were worse as a whole, and none is. The price: 2,821 places were plainly better, and 1,928 are. Of 20 real photos, sides mixed, 8 were better, 2 the same, 2 level or slightly worse and 4
  refused, and the others had come cut out. One of the two was a turntable with pale dots in its dark rim, some of which had opened. That was first called mended, and it was not: two versions of the rules had been held against one another,
  and the 21 dots that were open in both stood in no list. They are shut by a rule of their own now (below).
- *The seven photos of the trial,* with the mask of the app's stronger cutter. First the error in thousands, in brackets the cover that is lost of what is surely the thing:

| | the mask | rules of the trial | now |
|---|---|---|---|
| shawls with a fringe, partly the ground's color | 124.8 | 103.6 (31.6) | 109.8 (1.0) |
| knit hat, wool and hair | 107.3 | 63.1 (0.4) | 74.5 (0.2) |
| plush with a fringed scarf | 54.0 | 34.8 (2.7) | 52.6 (2.5) |
| long hair on a lawn, green on green | 500.2 | 286.7 (0.4) | 231.5 (0.3) |
| ball of rattan with holes | 111.4 | 15.3 (0.7) | 19.4 (0.6) |
| blond hair before oak boards | 161.4 | 155.1 (3.0) | 160.7 (0.6) |
| cream plush before a cream wall | 67.5 | 48.4 (6.2) | 45.1 (0.3) |

- With the mask that `cg.cutout` has today, the same seven go from 134.7 to 61.2, 59.3 to 48.1, 94.1 to 20.0, 184.6 to 114.1 and 84.1 to 54.5. Two stay bad, 4096.7 to 4031.1 and 1118.5 to 904.9: that mask had lost the shawls and the green
  hair, and the networks do not bring back what the mask does not know.
- *With the real masks of the new cutter,* 169 drawn pictures with a known cover, the error in thousands. First all of them, then without 5 pairs of glasses and a vase of clear glass: the new cutter fills what is clear, and an edge cannot mend that.

| | the cutter before | and the edge | the new cutter | and the edge | and the three later limits |
|---|---|---|---|---|---|
| 169 pictures | 2,884 | 2,390 | 2,366 | 2,166 | 2,108 |
| 163 without the glasses | 2,556 | 2,063 | 1,602 | 1,402 | 1,344 |

  On the new masks the edge is better in 96 pictures, level in 70 and worse in 3: the remote control, which the later limit mends, and slightly an electric guitar and a white carton on white. On a Mac with other work on it a new photo took the
  new cutter 5 to 7 s and the edge 2.5 to 3.1 s more at 2 megapixels, 8 and 3.6 s at 12, and 11 and 3.7 s at 24. They take turns, so the memory does not add up: 4.7 to 5.1 GB for the cutter alone, 4.8 GB for both, and 5.4 GB at 24 megapixels.
- *White wire on a pale, a light gray and a gray ground,* 9 pixels thick: 84 % of its cover was left on the pale one, and all of it is now.
- The app's own sample photos: on the lamp today's mask has a bite in the lower rim of the shade, and the networks close it. Four of eleven masks of the running shoe had lost the clear sole, and stay without it.
- On a calm Mac with an M5 Ultra, both processes new: 2.3 to 2.6 s and 3.5 GB at 2 megapixels, 3.9 to 4.9 s and 3.7 GB at 12, 6.3 s and 4.1 GB at 24, 6.5 s and 5.5 GB at 48. The first call after the networks came takes up to 15 s. Once,
  with a whole run of the test suite beside it, 48 megapixels took 67 s. This was before the choice place by place, which adds 0.2 s and no memory to speak of.

**What was decided about limits** (31 December 2026).
- 16 GB of memory at least. 3.7 GB and 40 bytes for each pixel are counted for the work, by the numbers above, and 2 GB more have to be free. A photo of more than 24 megapixels is worked on in a copy of that size.
- No finer edge beside another large model: the finder by words, the cutters and the engine's fill, known by the names of their processes. The caller may put its own to rest first (`makeRoom`), and five seconds are given for that.

**Licences.** BiRefNet_HR-matting is MIT. ViTMatte's code is MIT, and the numbers of this version are Apache-2.0 by their page. They were trained on Adobe's Composition-1k, whose pictures were given for research only; what that means for a
network made from them nobody has decided. The numbers are not in this repository and not in the app, and the person fetches them from the makers. `desktop/native/edgeNetworks/NOTICE.txt` says whose they are, and how the two programs that do
lie here were made.

**Known and left open.**
- The call in `cg.cutout`: a tool `edge` of the desk, asked at one place for whatever becomes a cut-out. A mask that a program draws itself is to come this way, too, and may be meant to end where the photo shows no edge: what holds for those
  is decided with the call.
- The light of the old ground on the thing is no matter of its edge: the clear sole of the shoe keeps the green that it has in the photo.
- The packed Mac app has neither the helper nor the command. It is to offer them as a download that asks first.
- The Neural Engine was not tried, nor another Mac than one with an M5 Ultra.
- A choice that is careful leaves things undone: the shawls and the plush toy of the trial, a ladder before brick, a comb, the fringe of a towel. Edges that are out of focus mostly stay as the mask has them; that is promising and not done.
- Where the mask is some three pixels too wide and the thing has stripes of its own across its rim, the networks open them at the rim, and notches of about five pixels are left. A thin half clear label on a plush toy fades.
- White down on white paper stays as coarse as the mask had it.
- Tried for that, and left out: parts given back by their colors alone brought ground back into fur; the edge drawn a second time, with the middle of the mask given as certain, was better with the stronger cutter's mask (81 for the
  shawls) and worse with today's (100 for the knit hat); a nearer look at what shows through made the dog's curls softer.
- Nothing mends a mask that holds the wrong thing.
