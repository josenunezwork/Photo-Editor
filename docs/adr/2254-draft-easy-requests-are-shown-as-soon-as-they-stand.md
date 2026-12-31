# ADR 2254 — Draft: easy requests are shown as soon as they stand

Status: accepted, 30 December 2026 (lane quickroad; the owner asked for light and color within 3 to 5 seconds)

## What changes
- **A result lies on the photo as soon as its program has ended.** The bar says what was done and “Still being checked.”, with Before, Keep and Stop. Until now it was held back until everybody had looked: a brighter photo stood after 3.7 seconds and was shown after 13.
- **Only a seen fault changes it.** The look goes on behind it. When it finds nothing, the very same picture stays, without being laid again. When it finds something, the bar says so, and the mended one takes its place; a filling that is held back for its fault is taken off the photo again, with the words that say why.
- **Keep while it is being checked** is the person's own decision: it is kept as one step of Undo, and nobody is asked any more. **Stop** ends the check and leaves what is seen, with the words “You stopped the check. Please look yourself.”
- **Light and color alone get one short look.** When a program calls nothing that touches pixels but `fixLight` or `withLook`, there is no edge, no cut and no filling to check. One question shows the photo before and now with what our own code measured (light, burnt out, sunk, tint, distance from dark to light); the larger model is asked only when the small one would send it back, and both must say so.
- **Lettering is no color.** “Change 925 Sterling Silver to 14K Gold Plated” was taken for a recolor and went to the desk with its many steps. Such a sentence takes the short road now, and goes to the desk only when that ends in doubt.
- **The first program does the whole job.** The page used to tell the writer to look first and answer later. Of 171 first programs in the kept open runs 56 left out `answer`, and 34 of those then did the same work a second time, only to see whether it came out well. The result is looked at anyway, so the page now says so. The desk, which works in steps, is not told this.
- **The second look at many files uses the room there is.** It always asked four questions at a time; now as many as whoever looks takes (twelve by key). The questions and their price are the same.
- **A turn of the whole photo is done at once, on this Mac.** “Turn left”, “rotate 180”, “mirror the photo”: only when the whole sentence is understood, with one Undo and nothing sent. “Turn left and make it brighter” goes to Claude as before. “Resize to 1200 wide” is read without “px”, too.

- **A cut is judged by the wish, with one question.** See below.

## A cut and its judge
`cutOut` was the largest single stop on the short road: 828 of 3,473 programs. All those runs had only the older of the two finders. 40 of the refused cuts were drawn by lot and looked at over their photo: 31 were rightly refused, 9 would have done for what was asked, none was without a fault. Of 20 that were let through 17 were clean, 2 had a small fault and 1 had lost a cymbal. So the judge was mostly right; it was slow, and it was wrong at both ends: it asked up to ten questions about one cut, until one of them said yes, and a bitten ear cup came through that way.

- **One question for each way the thing was cut** (`fitsWish.ts`): what is missing, what came along, and what that does to the picture the person asked for. *Good* is used. *Small* is used, too, and the person reads beside the result where to look. *Bad* is what one sees at a glance, and is refused as before. Against 88 cuts graded by eye first it catches 45 of 51 bad ones. What it misses are ends in the shade and strips as thin as a line. The question says that each thing is cut out by itself: a clean bag was called bad because the wish spoke of two.
- **From close by first, another way when unsure.** Where the stronger finder is on the device, a thing is cut from close by (3 percent of room round the box), where less of the neighbors is in the way. When the look calls it good, that is all. Otherwise the thing is cut the usual way, too; when the two are alike one question does for both, else the better answer wins. Where the close look has something against it by measure it is made once more with twice the room: a few pixels of ground decided whether a dark bag came out whole or hollow. A close look that runs into the end of its frame, or falls into loose pieces, does not count. The older finder is tried only when neither will do.
- **Used at once, looked at meanwhile.** One close look of the finder is enough for the first result; all questions go on behind it. The program runs on with that cut, and what it made is shown as “Still being checked.” When the look takes the other way or refuses, the program runs again. Nothing is paid on a cut that nobody has looked at: before a picture is bought, all looks are awaited.
- **Two things that stand side by side are cut at once**, each by itself, as long as no outline can be bought; then one still waits for the other, since one purchase may serve both. One cut for both was tried and left: where a third thing lies between, it comes along.

The question about a cut now holds the words of the wish. They go to the same Claude that wrote the program from them, on the same yes, and there are fewer questions in all: about 50 instead of 121 for the 40, and at most 7 for one cut instead of 10.

Of the 40 refused cuts, asked again with the stronger finder, 16 go through now (two could not be asked again, their photos were gone). By eye 13 of them were good or good enough; three were not: a saucer with a bite at its left went out without a word, an earring took its blue piece along, a lid lacked its end. The saucer and the lid are stopped now (see “A bitten cut never passes”); the earring still goes out. The writer no longer puts an outline by eye behind each `cutOut` in reserve: that was a third of what it wrote, and it hid a refusal behind a worse edge.

## The check of a cut-out on a plain ground
The two bags were seen after 14 to 19 seconds, and their check had not ended after 130: the last look began only when the looks at the cuts were in, and it sent a sliver of a bag behind to be mended.

- **The last look begins early, when every cut is clean.** The owner decided this on 30 December. The look goes to the same Claude. It begins with the first result only when every cut so far is measured as clean: hardly any doubt from the finder, not found by its colors alone, nothing for `sureCut` to object to. When a look at a cut then changes that cut, the last look is broken off and thrown away.
- **It is short.** A program that only cuts things out and puts them on a new ground (`askLook/cutsOnly.ts`) has edges that the look at each cut has already followed. The last look does not follow them all again; it sees the whole picture and close-ups of what is measured as doubtful. Close-ups go three to a question, and the pictures of a question are packed side by side: packing six one after the other took 5 seconds.
- **A small fault is told, and begins nothing anew.** The one who decides must name a reason for another round: a part is missing, a whole other object stands there, a patch of the old ground is left, or it is not what was asked. Without one of these the check ends with one line to the person, “Fine” and “Fix This”; no repair is bought and the desk does not start. Asked for a plain yes or no, the same thin strip was a yes in one run and a no in the next.
- **Why the sliver is not taken off by number.** `found[1].without(found[3])` needs the bag behind among the things that were found. In this photo the finder names only the round label of the left bag; the dark bags are not told apart. The two slivers belong to two further bags, which nobody has found. Both front bags are cut at once, by their boxes.
- **Why our own code does not mend it.** `flaws` and `maySave` were made for recolors. On a white ground they stop 8 of 11 cuts that are clean by eye, because the ground round a thing is meant to change there. They stay with recolors.

### A bitten cut never passes
The saucer was found by its colors alone, no second finder agreed, and one side of its box was 9 percent empty. The look saw the bites and excused them: the wish was to take the saucer away, so a missing piece counted as “gone already”. For a thing that is to go, a piece missing from the cut is a piece that stays in the photo. Two things catch it now:

- The question says so. Asked three times, the saucer was refused three times, with both bites named in the right place. Four good cuts stayed good and one bad cut stayed bad, three times each.
- A cut whose rim is bitten by 5 percent or more is refused by measure, whatever the look says. The lid that lacks its end has 12 percent; good cuts had at most 4.

A measure of my own for bites in the outline was tried and dropped: it gave false alarms on headphones and drums and missed the saucer.

### Measured
One run is one press in the Mac app with a key, the finder on the device, on a quiet Mac (load 15 to 40, 30 cores). Seconds from the press.

| photo | seen | checked |
|---|---|---|
| two bags, 3 megapixels, 3 runs | 10.4, 10.6, 11.7 | 32.9 and 26.7; the first of the three went on past 45, before a reason had to be named |
| headphones, dark on dark, 1.5 megapixels | 6.8 | not ended at 45: the cut has a bite out of the left ear cup and was rightly refused, and so was the second way of cutting |
| red bird ornament, 7 megapixels | 24.7 | 36.1 |
| two drums, 12 megapixels, 2 runs | 12.7, 16.2 | 43.2, before a reason had to be named; the second not ended at 45 |

The aim, seen within 10 seconds and checked within 25, was not reached then: the bags missed it by a little, the large photos by much. What came of it since stands in the next part. The other photos were not run three times each, because the money for this was used up. Two things are left in the way:

- **Large photos.** The finder needs 0.7 to 1.7 seconds for a cut; our own work on its outline needed 3 to 10 on 7 to 12 megapixels, once for each way of cutting. That is done: see “A cut costs what its rim costs”.
- **The last look itself.** It takes 8 to 12 seconds, and the larger model decides after it for 5 to 8 more whenever something was seen.

## Which kept runs were read
The counts of first programs (171, 56 and 34 above) leave out closed runs. A first count had not: a script that walked the lane folders also read the `box.jsonl` of five closed runs, `closed-runs/app/` P18, P04, open-K03, P13 and P07. The script printed the path and the first 170 characters of a first program that left out `answer`, so words of a wish may have been shown on the way. No picture of them was opened. Those five are no longer unseen for this lane. All tools of this lane now pass a guard first, which neither opens, lists nor walks a path with closed, sealed, held-out or smb in its name, also not through a link.

## A cut costs what its rim costs
A cut on 12 megapixels took 4.7 seconds from close by and 14.3 the usual way, and then the page itself worked for another 4 before anything was seen. Nearly all of that went over every pixel of the photo again and again, for a line that runs through one in a hundred of them.

- **A mask is kept as the runs of its rows** (`cutTool/runs.ts`): where it begins and ends in each row. Growing it, taking one from another, finding its loose parts and its holes then cost the length of its rim, and not the size of the photo.
- **Every step stays at the rim.** The outline is drawn, evened and cleaned of old color only where there is one. Small copies of the photo and what was measured of a cut are made once and shared (`cutTool/small.ts`). Pixels are made of the chosen cut alone, not of each of up to seven tries.
- **The same picture, to the byte.** Nothing here may change a cut, so the old code is the measure: 58 photos and boxes from 1.5 to 24 megapixels, each cut both ways, 116 cuts with pixels, report and words the same, among them all cases with known faults whose photo is still there and 12 fine rims (hair, fur, wire, glass, a candle). Some 38,000 random masks and pictures besides.
- **Shown before anything else is worked out.** What the page does after a cut takes a tenth of a second at 12 megapixels. The wider way of cutting begins as soon as the finder has answered the near one (`askRoad/besideIt.ts`), asks nobody before it is needed, and ends when it is not. Where only the wider way gives something, it is shown before the question about its holes is answered; that question is on its way already, is asked once, and the cut is made again with the answer.
- **The last look asks about the whole picture first.** That answer takes longest and needs no measuring; it used to wait 1.2 to 1.7 seconds for the edges.

| our own work, seconds, without the finder | before, near / usual way | now |
|---|---|---|
| red bird, 7 megapixels | 2.2 / 3.9 | 1.2 / 1.5 |
| two drums, 12 megapixels | 2.5 / 8.7 | 0.9 / 2.1 |
| desk lamp, 24 megapixels | 3.1 / 5.4 | 0.9 / 1.0 |
| hair in curls, 24 megapixels | 3.6 / 14.7 | 1.4 / 3.6 |
| mean of 42 cuts with known faults | 0.9 / 2.8 (busy) | 0.3 / 0.7 |

Old and new one after the other in Node on a quiet Mac (load 5 to 8). On a busy one (load 30 before, 12 to 20 now) the drums took 4.7 / 14.3 and take 1.5 / 2.9, the curls 6.5 / 28.3 and 1.8 / 6.2.

In the app, by key, one run each, seconds from the press; the finder was in memory already, but for the bird:

| photo | seen before | seen now | checked before | checked now |
|---|---|---|---|---|
| two bags | 10.4 to 11.7 | 9.5 | 26.7 to past 45 | 24.3 |
| headphones | 6.8 | 6.8 | not at 45 | 11.6 |
| red bird | 24.7 | 7.9 | 36.1 | 38.0, with a doubt told |
| two drums | 12.7, 16.2 | 10.0 | 43.2, not at 45 | 26.0 |

What Claude says differs from run to run, and with it the time until it is checked: an earlier run of the drums found cloth left between the feet of the stand and began anew. The first wish after opening Ask waits 3 to 4 seconds more for the finder.

The price is size: five workers carry 0.1 to 8 kB more, packed, and pass their limits by that (`cutOut` 51.9 of 45, `knowCut` 96.1 of 90, `overLook` 48.4 of 48, `otherPhoto` 43.9 of 41, `plainCut` 4.04 of 4). They are loaded only when something is cut. No limit is raised here; whoever joins the lanes decides.

Native code and more workers were not needed for this. A worker for each tile was planned and left: once only the rim is worked on, handing the parts around costs as much as it saves.

**The bite in the left ear cup is the finder's.** Its own mask lacks the lower end of the cup in every look, 470 to 820 pixels of it, because the leather there is as dark as the crease in the cloth below; our steps change at most 9 of them. A brighter copy only moves the bite. Borrowing from the look with the most room cured it for one box and failed for a tighter one, so it is not in.

## What does not change
Nothing is sent before the press, nothing more is sent than the card names (a pure light change sends fewer pictures), no price and no limit changed. The first three of many files are shown as before, after the look. A state that the desk has kept in the middle of its work is not shown early: it may be half done.

## Why the short look
15 light changes with known truth on real photos, 7 right and 8 spoiled on purpose. The first version of the page judged 14 right and missed a gray veil. Then the distance from dark to light was added to what is measured; 6 of the 15 were asked again, the missed one among them, and all 6 were right. The other 9 were not asked again. It takes 4 to 5 seconds and 1.3 questions. The long look, on five of the same: 3 right, 12 to 22 seconds, 6.6 questions; it passed a photo made far too dark and one under a gray veil.

## What was looked at and left
Warming the page before the press: a page read from the cache and one written to it give the first word after the same 0.7 to 0.9 seconds, so it would cost the person something for nothing.

A box window that stays open between programs: a fresh one that opens, draws and closes takes 0.2 to 0.5 seconds in all, so there is little to win. `reword` takes 2.8 seconds on a photo of 3 megapixels and is the largest piece of our own work in a wish about words; nobody has looked for its time yet.
