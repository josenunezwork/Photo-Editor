# ADR 2229 — Draft: Ask follows every edge before it says done

Status: draft, lane lastlook, 30 December 2026. Decided by the lane, for the item "Ask does not say done over a result with a small visible fault". In the app wherever the road of Ask looks at a finished picture (`askRoad/road.ts`); the second look at plain answers (`askLook/again.ts`) is as it was.

**Why.** In the last closed test 11 of 13 wrong results were handed over as done. Most were near misses: a line of the old ground, a chewed edge, a rest, a color that ran over, a shadow cut off. Whoever looks at the whole picture passes them over.

**What.**
1. `askLook/outline.ts` finds the outline of everything that was changed or laid on an even ground, and covers it with at most 32 square pieces.
2. `askLook/edges.ts`: the small model sees all pieces, eight in one question, each a pair of before and now where the size stayed. Every piece has a number drawn above it: without numbers it told the fault of one piece as another's. One more question shows a test print in which faint shadows are strengthened.
3. It is wrong about half of what it suspects. So the large model sees at most three of those pieces (two where the wish made two or three pictures, one where it made more), and what the first look found, and says plain, slight or none.
4. A doubt counts when one flaw is plain, or when three are slight. Fine, even steps along a right line are slight. One or two slight flaws are not told: right pictures have them, too.
5. `askLook/faint.ts` measures one thing without a question: the old color along the edge of a thing that was recolored. A long line of it is told even when nobody sees it.

A fault at an edge, or a rest or a shadow there, goes to the tool that owns it, and not to a new program of the writer (next part). What is not what they asked for, and what the first look alone found, goes the way it went before: the writer may mend twice at most, and the new picture takes the place only when less is found against it. What stays is told with its place. When the large model gives no answer, the first look stands. A picture that is the same as before is not looked at again.

**Mends** (`askLook/mendPlace.ts`, `askLook/mended.ts`). Old ground at an edge is cleaned out with `cleanEdge`, a color that ran over goes back to the photo, a line of the old color takes the new one, a rest is cleared, a hard shadow is drawn anew. At most three doubts of a picture, two tools each. Only the place changes; a shadow is that of its whole thing. A mend is taken when two things agree: the tool counts at most half of the faulty pixels it counted before, and the large model, which is not told which is which, likes it better in both orders. It also says whether the named fault is gone; if not, the better picture stays and the fault is told all the same. Layers are not mended: only the picture they make together was looked at.

`askRoad/shadowThere.ts` measures whether a shadow lies at the foot of a thing. The one who looks is told, so that a plain shadow is not called missing.

**What is sent.** To the same provider with the same sign-in as before: close pieces of all edges to the small model, up to three of them to the large one. The Send card already names close views of what was cut out and changed.

**Measured** on finished pictures of the practice jobs, marked by hand at about 200 %. "Found" is a faulty picture with any doubt, "doubted" a right one with any.

| Set | Look before: found, doubted | This look: found, doubted |
|---|---|---|
| Working half (20 faulty, 20 right) | 10, 4 | 16, 1 |
| Half kept apart, first version, once | 14, 10 | 15, 10 |
| The same half, after it was used to improve | 14, 10 | 14, 4 |
| New photos (25 faulty, 20 right), once, code frozen | 10, 2 | 19, 6 |
| The same, after point 4 got its sentence about steps | 10, 2 | 18, 1 |

The bar was 16 of 20 found and 2 of 20 doubted on pictures kept apart. **It was not reached:** the two honest runs, each the first on its set, gave 15 of 20 with 10 doubted, and 19 of 25 with 6 doubted. The last row had no fresh set behind it.

Then 40 more pictures, 20 faulty and 20 right, for the last wording. They were marked before the look ran, by two who did not know its answers, and it ran once: **11 of 20 found, none of 20 doubted. The bar was missed again, on what is found.** Most of what it missed are cut-outs on a clear ground with one small flaw. To count two slight flaws instead of three finds three more in the two newest sets and doubts five more right ones; that was left as it is.

Added for each look at a picture: 0.9 cents on the new photos, 1.1 to 1.2 on the older ones, and 7 to 14 seconds in the middle, more when the provider is slow. The picture of a new program is looked at again and costs that again.

Mends by a new program ran live on two wishes; neither made the place better. The mends by tools were tried on all 165 pictures of the working half, the half kept apart and the two new sets, wherever the look had a doubt: on 15 faulty pictures a tool had something to try. **3 got better (one fault is gone, two got smaller and are still told), 12 stayed as they were, none got worse.** One right picture with a doubt got slightly better. The tools were made on most of these pictures, so that nothing gets worse on others is not shown: on the way the large model took two mends that were worse, a rim with white bits and a label in the wrong color, and a rule in the tools stops each now. No shadow drawn anew was good enough to be taken. One tool at one place costs about 1 cent for the two questions.

**What it still misses.** Old white ground in small gaps between wires or fringe; a rest that looks like a part of the thing, such as a clear stand; a pale smear; a single slight flaw.

**Tried and left out.** Signs measured by our own code alone (haze, change outside of the wish, rests by difference), old ground measured near the new one (right pictures score higher than faulty ones), one narrow question for each kind, two askers who both must see it, and the small model alone: each found fewer or doubted many more.

**What still may not happen.** No limit of size was raised, no picture is bought for a look, and a doubt never keeps a result from the person.
