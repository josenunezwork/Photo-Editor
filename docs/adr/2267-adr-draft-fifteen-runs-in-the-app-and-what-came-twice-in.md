# ADR 2267 — ADR — Draft: fifteen runs in the app, and what came twice in them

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
**A thing that stood behind another, taken away** (`kit/commands.ts`, `clearHere`, with `withoutThing`). The net of the beige cap has a stepped edge where the pink cap stood behind it. Seen at four times its size, hardly at 100 %.

**The candle's edge** (`recolor.ts`, `coverBy`): single pale dots or a blurred foot of the wick, seen enlarged only.

## What is not proven in the app
Mends 4 and 5 came after the last sitting. They are proven by tests and on the saved runs (the place that was claimed three times lies 95 % within the found sofa), not by a run. Two more sofas were tried with them, outside the fifteen: the first was the first wish of a fresh app without the mend of 114bcb5263, worked with the small finder's list and was stopped at step 14; the second ran into the money limit at step 5, and the app said that it had broken off.

# The round after: the time of the small leftovers

## What was found and mended
1. **A spot of unclear hue is decided by the edges in the photo** (`kit/keepOwn.ts`, `keepHues`; `kit/acrossNoEdge.ts`). The red spots on the throw: beside green cloth the light throw is greenish itself, and its hue there really is nearer to the sofa's than to its own. The pale green arm: when the near-white of the wall is named to stay, cloth in the sun is three quarters of the way to it. Color cannot tell either. Light and glow run out slowly, and one stuff ends at an edge. So a piece whose border is no edge but a ramp is given back to the thing, and an unsure spot goes to the side from which clearly fewer edges have to be crossed. Only where the hues lie close: a navy bag with brass is told by hue as before.
2. **Where a surface ends inside its vessel** (`kit/keepOwn.ts`, `toItsEdge`). After the search by color the edges move the border by at most 3 % of its length to each side, where they say it clearly and the color there does not lean the other way. Where the colors say nothing at all they decide alone, but only for what is at least as wide as high, as a surface lies; a wick stands and stays as named.
3. **A small fault is mended by code first** (`kit/mendedThere.ts`, `askDesk/mendHere.ts`). When the close look confirms small faults and nothing else speaks against the picture, code mends them on a copy from what lies beside them, as one more program, and the close look sees that place again. Clean: the copy goes out. Not clean, or nothing clear to do: the copy is dropped and the model gets it back as before. A place wider than about 270 pixels is not tried.

## The surface, on six pictures
The true border was typed by eye; outlines were drawn 2.5 % too small, 1.8 % too large and shaky by 2 %. Wrong share of the surface in percent, mean of the three:

| picture | as drawn | before | now |
|---|---|---|---|
| coffee in a green mug | 24.8 | 17.5 | 14.3 |
| wax in a dark jar | 21.4 | 12.1 | 8.9 |
| soil in a clay pot | 51.3 | 51.3 | 39.5 |
| latte in a pale cup | 7.7 | 6.8 | 5.7 |
| powder in a black jar | 11.5 | 6.6 | 6.0 |
| black coffee in a dark mug | 21.0 | 17.6 | 12.1 |

Better on each of the six by its mean, and 18.7 to 14.4 over all. Not better in each single case: the soil drawn too small stays as wrong as it was (64.7 after 63.5). Without the word of the color it was 13.8, and it took the pale lip of the mug for coffee: that was seen only by eye.

## Run again without a model
Thirty saved programs of the five photos. Candle 6, backpack 7, cap 5: the same, pixel for pixel. Mug 6: the coffee's border alone, 469 to 1,509 pixels. Sofa 6: about 1,800 pixels, the spots and the arm.

## Two runs in the app
| run | seen | checked | before (three runs) | cents | by eye at full size |
|---|---|---|---|---|---|
| sofa | 23.5 s | 30.7 s | 117, 122, 170 s | 9 | nearly: a pink spill of some 20 pixels on the wall at the left cushion, **not told** |
| mug | 5.4 s | 41.8 s | 55, 64, 116 s | 10 | right; false mark "the coffee has turned greyer" |

## Five more, once each, before the release
Built from a9c826fd33, real answers, the lines on. The release of C5 ran beside the build and the first run (load 26 falling to 4).

| run | seen | checked | round before, three each | cents | by eye at full size |
|---|---|---|---|---|---|
| sofa | 20.5 s | 60.1 s | 117 to 170 s | 14 | right, but for a faint step in the red at the foot of the left arm; no spill. The mark, a ragged green rest, was mended before the end: its picture shows the state before |
| mug | 5.1 s | 88.8 s | 55 to 116 s | 20 | nearly: the coffee's far border is hard, with a notch in the foam; true mark. The model took #B88718 for the #C99A2E that was asked: a little darker |
| backpack | 3.6 s | 9.5 s | 8 to 66 s | 4 | right, no mark |
| candle | 2.8 s | 9.7 s | 8 to 36 s | 3 | right, no mark |
| cap | 5.7 s | 35.6 s | 37 to 86 s | 11 | **not right**: a rough upright strip at the right, the beige cap cut flat; true mark |

Median of the five: seen after 5.1 s (10.6 in the round before), checked after 35.6 s (65.4). Sofa and mug are not under 45 s each time: 30.7 and 60.1, 41.8 and 88.8. One run each: the spread is wide.

The mend by code was asked five times in the seven runs. Twice it changed something, both on this sofa: the ragged rest was nearly gone, nothing was worse, and the close look still said no for a few gray pixels. So it has replaced nothing yet and cost that sofa about 5 seconds and one cent. It stays on: it made nothing worse.

## What is weak
- **The spill on the sofa** is not from the first line, which is clean there when run again. The model did not hand that in, looked, and typed three outlines for the pale tip of the cushion, over the wall. Both eyes passed the result. What is likely needed: what is joined by a typed outline ends at the edge in the photo as what stays does (`found.ts`, `join`), and a first line that is clean by measure is handed in at once: the person saw nothing for 23 seconds.
- **The false mark on the mug** cost 24 of its 42 seconds. `staysAsItWas` (`askDesk/trueFaults.ts`) finds a changed patch of 8 pixels at the coffee's border and lets the word stand, though 96 % of what is not of the mug's hue there is as it was. A share would tell it; it was not done, for there are too few true cases to set it by.
- **The mend by code has cleaned nothing in the app yet.** In the mug it was asked twice, for a place 580 pixels wide, and rightly did nothing. On saved pictures it took away three red spots of four on the sofa and left the fourth. Asked for a place with no fault, the front lip of the mug, it made it worse: only the close look stands before that.
- **A mark can show an old picture.** After a mend at the named places alone, `onlyMended` (`askDesk/takeDesk.ts`) takes the marks over from the state before, and their `place.now` is a piece cut out of that state. The person sees a fault under "Now" that is gone. The piece has to be cut anew from the picture that goes out.
- **The cap** depends on what the model types. It kept a box, [390, 200, 720, 456], and the box cut the beige cap; its second program cleared with a wide mask and left a flat patch. `clear` with the found cap as what stays did it right in the round before.
