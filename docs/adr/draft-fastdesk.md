# ADR — Draft: fifteen runs in the app, and what came twice in them

Status: draft, lane fastdesk, 30 December 2026. Goes on from ADR 2240. Decided by the lead: candle, backpack, mug, sofa and cap, three runs each, as the app runs them; a fault that comes twice is mended at the root if that takes less than half an hour, else it is described here with its place.

## The runs
A fresh home of the app for each sitting of five, so the first wish of a sitting also loads the strong finder. Seconds are from the press on Send; "seen" is the first picture that can be kept, "checked" the end of all looks. Judged at full size beside the photo.

| run | seen | checked | steps | cents | by eye at full size | what is wrong, and the mark that was told |
|---|---|---|---|---|---|---|
| candle 1 | 27.1 s | 36.3 s | 1 | 6 | right | one answer took 24.6 s; no mark |
| candle 2 | 3.5 | 8.7 | 1 | 3 | right | no mark |
| candle 3 | 3.0 | 7.5 | 1 | 3 | right | no mark |
| backpack 1 | 17.6 | 65.4 | 2 | 8 | right | false mark: "the brass turned gray"; two connections never opened, 28 s |
| backpack 2 | 34.7 | 65.9 | 6 | 15 | right | the same false mark; the small finder's list, for the strong one had only just come |
| backpack 3 | 3.8 | 8.2 | 1 | 3 | right | no mark (after mend 3) |
| mug 1 | 6.3 | 63.6 | 3 | 12 | right | true mark: a thin gray-green line at the coffee's far edge |
| mug 2 | 9.0 | 115.5 | 7 | 25 | nearly | true mark: the coffee's far edge is cut hard; its clay foot is yellow too |
| mug 3 | 9.9 | 54.6 | 4 | 12 | nearly | true mark: the same edge, yellow up to 20 pixels over the foam; the foot too |
| sofa 1 | 48.7 | 122.2 | 9 | 21 | not right | true mark: a ragged green strip along the right arm (mend 1) |
| sofa 2 | 124.6 | 170.5 | 16 | 30 | right | sent back three times for its own new color (mend 4) |
| sofa 3 | 71.8 | 116.7 | 12 | 19 | right | the same, and a false mark of it at the end (mend 4) |
| cap 1 | 50.4 | 85.6 | 9 | 18 | nearly | true mark: a faint upright line right of the beige cap (mend 2) |
| cap 2 | 6.4 | 37.0 | 3 | 11 | right | true mark, seen enlarged: a stepped edge on the net |
| cap 3 | 10.6 | 71.9 | 5 | 17 | right | no mark |

11 right, 3 nearly, 1 not. Paid by the app's own count: 2.03 dollars, 14 cents a wish. Builds differ: sitting one ran before mends 1 to 5, sitting two with 1 and 2, sitting three with 1 to 3 and the place told of mend 4. The machine had other work beside it (load 6 to 10).

## What was mended
1. **Near its border, what stays gives back what only has the glow of its neighbor** (`kit/keepOwn.ts`, `withGlow`). A strip of old green stood along the sofa's arm, since the wood beside it had thrown its color on the cloth. Seen in the next two sofas: gone, but for single pixels at the lower edge.
2. **`clear` takes masks in a list, and a mask to stay** (`kit/commands.ts`). It refused both; the cap was outlined by hand instead, 9 steps. After it: 3 and 5.
3. **"What stays has another color now" is measured** (`askDesk/closeLook.ts`, `trueFaults.ts`, `staysAsItWas`). Brass looks gray beside red: every eye said so in three backpacks of three, and it was the very same brass. The close look says which kind of claim it is; code looks for a patch of at least 4 by 4 pixels that is not of the thing's hue and did change. Told apart on 10 of 10 places: four false claims, one true one, one clean picture, and four with the brass really made gray. None of the true ones is from a run in the app: one is from a program run again, four were made by hand. Too little of another hue there, and the word stands.
4. **A measured fault says where it is, and what was found and colored by its number is not "something else"** (`askDesk/handOver.ts`, `askRoad/unasked.ts`). The check knew only what `cutOut` had cut, the throw, and took the sofa's own new color for a mistake: sent back at least five times in two runs.
5. **A program written before its call, or with none, is run** (`askDesk/talkInWords.ts`). It was thrown away in three runs, a long typed outline with it, 12 to 25 seconds each.

Also seen: a first wish in a fresh app kept what the small finder had found. joinround5 mended the same at the same place (114bcb5263); theirs stands.

## What came twice and is not mended
**The coffee's far border in the mug** (`kit/keepOwn.ts`, `keepOwn`, the search on the copy, and the lines after "Back to full size"). When the model draws the coffee as an outline a little too small, the border found is 9 to 17 pixels short of the real one, and hard where the photo fades over about 8. The dark ring of the coffee and the wall in shadow are only some 15 levels of 255 apart there, and at that light the ring counts as wall. Two ways were tried and taken out: weighing each border pixel between the colors of the two sides (softer in places, new blocks in others), and learning the wall's colors only from beyond the unsure band (no change at all). What is likely needed: the hue decides in the dark, where light says nothing, and the search runs at full size within the band. More than half an hour, and it touches every thing that stays.

**A thing that stood behind another, taken away** (`kit/commands.ts`, `clearHere`, with `withoutThing`). The net of the beige cap has a stepped edge where the pink cap stood behind it. Seen at four times its size, hardly at 100 %.

**The candle's edge** (`recolor.ts`, `coverBy`): single pale dots or a blurred foot of the wick, seen enlarged only.

**What makes the sofa slow** (`kit/keepOwn.ts`, `keepHues`). Its first line, `find(box, '#85877a').color('#A6492F', {keep: ['#c1b5a7', …]})`, takes 2 seconds and is nearly right; run again without a model it shows what is left: a few red spots at the folds of the throw, and, where the near-white of the wall was named to stay as well, pale green on the arm in the sun. For these the model cuts sofa, throw and table out with words (12 to 17 seconds) and types outlines. So the next gain is there: a named color that is none of what lies on the thing, the wall's, must keep nothing on it, and a spot of the thing's new color inside what stays goes with what is round it. The finder gives the throw no number; with one, this would fall away too.

## What is not proven in the app
Mends 4 and 5 came after the last sitting. They are proven by tests and on the saved runs (the place that was claimed three times lies 95 % within the found sofa), not by a run. Two more sofas were tried with them, outside the fifteen: the first was the first wish of a fresh app without the mend of 114bcb5263, worked with the small finder's list and was stopped at step 14; the second ran into the money limit at step 5, and the app said that it had broken off.
