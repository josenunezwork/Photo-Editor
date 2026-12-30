# ADR 2217 — A cut leaves the old ground behind

Status: draft. Lane edgeclean, 29 and 30 December 2026. Every cut by `cutTool` changes at its edge: one photo, a set, and Ask.

## What holds now (`src/lib/automation/cutTool/cleanEdge.ts`)
1. **A white ground gets the clean line too.** `outlineAtFullSize` declines one; it is asked on a copy one shade darker. The line counts only beside ground that the finder saw clearly, so that a gloss inside of a thing is not made a hole.
2. **No haze beside a hard rim.** What is faint and lies beyond the line goes. A thing with much of it is soft by nature (fur, a fringe) and keeps it.
3. **Small gaps show no old ground.** On a ground with a color of its own, or a dark one, a small place of just that color is open, unless the thing has much of that color itself. Other grounds are left to the eye that looks at the cut.

## Round and straight rims, and who judges a cut
4. **A long round or straight rim keeps no nicks** (`evenRim.ts`). An ellipse or a line is laid through long stretches of the outer rim. A bite comes back only where the photo looks there as the rim does beside it, a scrap goes only where it looks like the ground. A real notch shows the ground and stays. Openings are not touched. A bite is mended to within a pixel and a half.
5. **Two short questions in Ask's road instead of one long one** (`askRoad/cutOut.ts`): which thing lies in the outline and what it is made of; then, part by part on magenta, whether it is whole and alone. A paid outline keeps the one long question.
6. **Pale print in a solid thing is no hole.** Specks of its print do not count as openings, and close to a hard edge a half-clear place is filled when half of the rim around it is full at the same depth. A soft edge is full nowhere at that depth and stays soft.
7. **A thing is set level** also where its angle was read up to 20 degrees wrong (`levelTurn.ts`).
8. The words of both looks are in `eyePages.ts`, on the page: the cutter's worker was over its size limit with them.

## Tried, and left out
- The clean line for the things that `kit/things.ts` takes out: 28 of them on the job photos lost steps and scraps, but the gray clip keeps the band of its shadow, a bite in the gold one grows, and a white bottle gets a wavier side.
- The long question in other words: 36 of 60 right cuts passed instead of 41.
- Filling by one test for the whole rim, or only what is shut in on all sides: little gained, and torn edges in narrow corners.
- Counting answers on PNG copies: the models get JPEGs, and thin pale lines beside magenta look different in them. Measure with what is sent.
- The cover of each rim pixel read from the colors on both sides: it bit into patterned things and frayed busy grounds.
- A rim smoothed where it seems smooth by nature: it left dots and mended next to nothing.
- One large look at the doubtful stretches that clears a cut: it let a nicked rim through.
