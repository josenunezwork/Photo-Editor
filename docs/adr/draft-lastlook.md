# Draft: Ask follows every edge before it says done

Status: draft, lane lastlook, 30 December 2026. Decided by the lane, for the item "Ask does not say done over a result with a small visible fault". In the app wherever the road of Ask looks at a finished picture (`askRoad/road.ts`); the second look at plain answers (`askLook/again.ts`) is as it was.

**Why.** In the last closed test 11 of 13 wrong results were handed over as done. Most were near misses: a line of the old ground, a chewed edge, a rest, a color that ran over, a shadow cut off. Whoever looks at the whole picture passes them over.

**What.**
1. `askLook/outline.ts` finds the outline of everything that was changed or laid on an even ground, and covers it with at most 32 square pieces.
2. `askLook/edges.ts`: the small model sees all pieces, eight in one question, each a pair of before and now where the size stayed. Every piece has a number drawn above it: without numbers it told the fault of one piece as another's. One more question shows a test print in which faint shadows are strengthened.
3. It is wrong about half of what it suspects. So the large model sees at most three of those pieces (two where the wish made two or three pictures, one where it made more), and what the first look found, and says plain, slight or none.
4. A doubt counts when one flaw is plain, or when three are slight. Fine, even steps along a right line are slight. One or two slight flaws are not told: right pictures have them, too.
5. `askLook/faint.ts` measures one thing without a question: the old color along the edge of a thing that was recolored. A long line of it is told even when nobody sees it.

A doubt goes the way a doubt went before: the writer gets it with its place and may mend twice at most, the mended picture takes the place only when less is found against it, and what stays is told with its place. When the large model gives no answer, the first look stands. A picture that is the same as before is not looked at again.

**What is sent.** To the same provider with the same sign-in as before: close pieces of all edges to the small model, up to three of them to the large one. The Send card already names close views of what was cut out and changed.

**Measured** on finished pictures of the practice jobs, marked by hand at about 200 %. "Found" is a faulty picture with any doubt, "doubted" a right one with any.

| Set | Look before: found, doubted | This look: found, doubted |
|---|---|---|
| Working half (20 faulty, 20 right) | 10, 4 | 16, 1 |
| Half kept apart, first version, once | 14, 10 | 15, 10 |
| The same half, after it was used to improve | 14, 10 | 14, 4 |
| New photos (25 faulty, 20 right), once, code frozen | 10, 2 | 19, 6 |
| The same, after point 4 got its sentence about steps | 10, 2 | 18, 1 |

The bar was 16 of 20 found and 2 of 20 doubted on pictures kept apart. **It was not reached:** the two honest runs, each the first on its set, gave 15 of 20 with 10 doubted, and 19 of 25 with 6 doubted. The last row has no fresh set behind it. Added for each look at a picture: 0.9 cents on the new photos, 1.1 to 1.2 on the older ones, and 7 to 14 seconds in the middle, more when the provider is slow. A mended picture is looked at again and costs that again.

Mends ran live on two wishes only. In both the fault was found, the writer tried once or twice, and what stayed was told with its place. Neither mend made the place visibly better, and one flattened the texture of a recolored sock. So this change names faults; that it mends them is not shown.

**What it still misses.** Old white ground in small gaps between wires or fringe; a rest that looks like a part of the thing, such as a clear stand; a pale smear; a single slight flaw.

**Tried and left out.** Signs measured by our own code alone (haze, change outside of the wish, rests by difference), old ground measured near the new one (right pictures score higher than faulty ones), one narrow question for each kind, two askers who both must see it, and the small model alone: each found fewer or doubted many more.

**What still may not happen.** No limit of size was raised, no picture is bought for a look, and a doubt never keeps a result from the person.
