# Draft: easy requests are shown as soon as they stand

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

Of the 40 refused cuts, asked again with the stronger finder, 16 go through now (two could not be asked again, their photos were gone). By eye 13 of them are good or good enough; three are not: a saucer with a bite at its left goes out without a word, an earring took its blue piece along, a lid lacks its end. The writer no longer puts an outline by eye behind each `cutOut` in reserve: that was a third of what it wrote, and it hid a refusal behind a worse edge.

The aim for white grounds, seen within 10 seconds and checked within 20, is not reached. The two bags are seen after 14 to 19 seconds on a busy Mac, the right one clean at 100 percent, the left one with a thin sliver of the bag behind it above its fold, where the wish went to the desk for 100 seconds before with nothing to see. The check does not end within 70 seconds: the last look begins only when the looks at the cuts are in, and it sends that sliver to be mended.

## What does not change
Nothing is sent before the press, nothing more is sent than the card names (a pure light change sends fewer pictures), no price and no limit changed. The first three of many files are shown as before, after the look. A state that the desk has kept in the middle of its work is not shown early: it may be half done.

## Why the short look
15 light changes with known truth on real photos, 7 right and 8 spoiled on purpose. The first version of the page judged 14 right and missed a gray veil. Then the distance from dark to light was added to what is measured; 6 of the 15 were asked again, the missed one among them, and all 6 were right. The other 9 were not asked again. It takes 4 to 5 seconds and 1.3 questions. The long look, on five of the same: 3 right, 12 to 22 seconds, 6.6 questions; it passed a photo made far too dark and one under a gray veil.

## What was looked at and left
Warming the page before the press: a page read from the cache and one written to it give the first word after the same 0.7 to 0.9 seconds, so it would cost the person something for nothing.

A box window that stays open between programs: a fresh one that opens, draws and closes takes 0.2 to 0.5 seconds in all, so there is little to win. `reword` takes 2.8 seconds on a photo of 3 megapixels and is the largest piece of our own work in a wish about words; nobody has looked for its time yet.
