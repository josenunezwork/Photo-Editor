# ADR 2254 — Draft: easy requests are shown as soon as they stand

Status: accepted, 30 December 2026 (lane quickroad; the owner asked for light and color within 3 to 5 seconds)

## What changes
- **A result lies on the photo as soon as its program has ended.** The bar says what was done and “Still being checked.”, with Before, Keep and Stop. Until now it was held back until everybody had looked: a brighter photo stood after 3.7 seconds and was shown after 13.
- **Only a seen fault changes it.** The look goes on behind it. When it finds nothing, the very same picture stays, without being laid again. When it finds something, the bar says so, and the mended one takes its place; a filling that is held back for its fault is taken off the photo again, with the words that say why.
- **Keep while it is being checked** is the person's own decision: it is kept as one step of Undo, and nobody is asked any more. **Stop** ends the check and leaves what is seen, with the words “You stopped the check. Please look yourself.”
- **Light and color alone get one short look.** When a program calls nothing that touches pixels but `fixLight` or `withLook`, there is no edge, no cut and no filling to check. One question shows the photo before and now with what our own code measured (light, burnt out, sunk, tint, distance from dark to light); the larger model is asked only when the small one would send it back, and both must say so.
- **Lettering is no color.** “Change 925 Sterling Silver to 14K Gold Plated” was taken for a recolor and went to the desk with its many steps. Such a sentence takes the short road now, and goes to the desk only when that ends in doubt.
- **The first program does the whole job.** The page used to tell the writer to look first and answer later. Of 165 first programs in the kept runs 61 left out `answer`, and 37 of those then did the same work a second time, only to see whether it came out well. The result is looked at anyway, so the page now says so. The desk, which works in steps, is not told this.
- **The second look at many files uses the room there is.** It always asked four questions at a time; now as many as whoever looks takes (twelve by key). The questions and their price are the same.
- **A turn of the whole photo is done at once, on this Mac.** “Turn left”, “rotate 180”, “mirror the photo”: only when the whole sentence is understood, with one Undo and nothing sent. “Turn left and make it brighter” goes to Claude as before. “Resize to 1200 wide” is read without “px”, too.

## What does not change
Nothing is sent before the press, nothing more is sent than the card names (a pure light change sends fewer pictures), no price and no limit changed. The first three of many files are shown as before, after the look. A state that the desk has kept in the middle of its work is not shown early: it may be half done.

## Why the short look
15 light changes with known truth on real photos, 7 right and 8 spoiled on purpose. The first version of the page judged 14 right and missed a gray veil. Then the distance from dark to light was added to what is measured; 6 of the 15 were asked again, the missed one among them, and all 6 were right. The other 9 were not asked again. It takes 4 to 5 seconds and 1.3 questions. The long look, on five of the same: 3 right, 12 to 22 seconds, 6.6 questions; it passed a photo made far too dark and one under a gray veil.

## What was looked at and left
Warming the page before the press: a page read from the cache and one written to it give the first word after the same 0.7 to 0.9 seconds, so it would cost the person something for nothing.

A box window that stays open between programs: a fresh one that opens, draws and closes takes 0.2 to 0.5 seconds in all, so there is little to win. `reword` takes 2.8 seconds on a photo of 3 megapixels and is the largest piece of our own work in a wish about words; nobody has looked for its time yet.
