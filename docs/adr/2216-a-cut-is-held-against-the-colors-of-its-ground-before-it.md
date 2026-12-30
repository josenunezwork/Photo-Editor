# ADR 2216 — A cut is held against the colors of its ground before it calls itself good

Status: draft. `cutOut` does this for whoever calls it; the small eye and the paid outline are optional ports, and nothing in the app hands it either. Decided by lane cutedge on 29 December 2026.

## What was decided
- **The chosen cut gets one last step** (`settleCut.ts`), whichever finder made it. The photo alone says where cut and ground disagree (`spots.ts`): a bite whose color is not the ground's is given back when the thing goes on in it; a place inside with the ground's own color is a hole or print, and that is said.
- **Holes are opened by two witnesses together:** the eye says that the ground is seen there, and the photo has a plain step round it. The eye alone took the gloss on a sheet of steel and a bright line in a ring for holes.
- **The line of a cut is held against the photo's edge** (`rimCheck.ts`). A stretch with the edge a little outside, inside, or with none at all makes the cut a `look`; so do many short stretches that miss an edge the photo shows.
- **A second finder clears such a stretch** where the free finder drew the same line as SAM on its own. It never clears one with a stronger edge farther in: there both take the shadow along. It never clears a frayed line.
- **A small eye looks once at the whole cut** (`cutEye.ts`), only when nothing else speaks against it. It finds what colors cannot: a missing cord, wall between leaves.
- **A stronger eye is asked once more** (`isAgain`), only about places where the small one and the photo do not say the same. On 64 known places Sonnet named every real hole; Haiku's second try took two gaps in a basket for wire. An answer that calls a place a hole and the thing in one breath counts as none.
- **What spoke against a cut before it was mended still does.** A filled bite does not prove that there was no other.
- **The paid outline has its way in** (`paidThingCut.ts`), as `exact`. It uses the request and the admission the app has already: only the outline is taken, never the colors. It is asked at most once for a cut, by default only where each free cut is a `no`, with `exactFor: 'doubtful'` for each that is not a `yes`; and not where the photo itself ends the thing, as the admission refuses those.

## What was tried and left out
- `decontaminateMatteRim` of the old engine for the color of the rim: on five made edges saved as JPEG its mean error is 6.0 to 13.3 levels, that of the present `cutoutEdgeTiles` 2.4 to 4.8; both together are never better. Blind on 18 real rims the present way won 13 to 5.
- `edgeFromPhoto` for drawing a coarse outline on the photo's edge: worse than the present `outlineAtFullSize` on all 12 made edges (0.26 to 0.86 against 0.12 to 0.13 pixels).
- `measureSubjectCutoutQuality`: its three numbers do not tell the silent faults from good cuts.
- Asking a model whether the rim is right, in close pictures: Haiku cleared one good cut of nine and a bad one (`steel`); Sonnet cleared four good ones and the same bad one.
- Opening a hole by its color alone: white print on a cap is as near to white paper as a drilled hole is.

## What it reaches
Judged by an independent eye that did not know which cut was which.

| Cuts | Usable before | now | Wrong without a word before | now |
|---|---|---|---|---|
| 56 known ones, with SAM | 46 | 47 | 5 | 0 |
| 30 earlier ones, with SAM | 18 | 20 | 3 | 0 |
| 30 from photos never used, free finder only, judged once | 11 | 11 | 0 | 0 |

- The rules were made on the first two rows, so these are not proof for new photos. They were measured on SAM's saved cuts; only the changed ones were judged again. Three
  cuts became usable and none became worse: too few to call it a gain in usable cuts. The gain is in the silent ones.
- The record of asksam names 42 usable and 8 silent of the 56. The new eye found three of the same cuts usable that the one before had not, and one more had been mended there.
- Of 16 of the 56 only a small picture was at hand; steel, plant and lamp now say `look` on that one.
- The third row had no SAM. It shows that nothing got worse and nothing was silent, not what SAM with this step reaches. The old way had no silent fault there either.
- Of 46 usable cuts of the known sets that said `yes`, 14 said `look` after the first round of this work and 9 do now. No bad one of the 86 says `yes`.

The same 30 new photos in three ways, all cuts mixed and judged blind by one eye, with the rules as they are now:

| | Usable | Wrong, but said so | Wrong without a word | Says `yes` |
|---|---|---|---|---|
| free finder | 12 | 18 | 0 | 5 |
| with SAM | 15 | 15 | 0 | 5 |
| with SAM and the paid outline | 19 | 11 | 0 | 9 |

- **The first and only unseen measure with SAM had two silent ones:** 12 usable, 16 said, 2 silent, by another eye. They were a white middle that may be a hole (`ecuador`) and a frayed rim (`jarred`). The limit for fraying and the rule about contradicting answers were made on these two, so the zero above is not proof for new photos. The second eye calls both cuts usable: two eyes differ on 3 of 30.
- SAM against free is 5 better and 2 worse, the paid way against SAM 4 better and none worse, against free 9 to 2. By the lanes' own measure (6 to 0, 10 to 2) none of these is a proven gain. The first eye counts three of those four as won (`sparkle` is bad to it).
- **The paid outline:** 23 asked for, 0.99 dollars, 4.3 cents each (3.9 to 5.4). 9 were refused because the photo ends the thing, 2 for another picture or another edge; 6 were taken, 5 were no better than SAM's, and one (`frame`) was as bad. As the tool asks now it would be 19 questions, about 82 cents, 20 cents for each cut won: the 23 did not hold `ecuador` and `jarred`, which said `yes` then, and it skips the six that the photo cuts off. Four that only reach the end of the photo are still asked for and refused; a rule against that would have lost `snares`.
- The eye costs about 0.1 cent for the whole cut and 0.05 cent for its places at list price (Haiku 5.5), 3 to 8 seconds each; the stronger one about 1 cent, for one of the 30 new cuts. The step without them takes about a second.

**The aim, 27 of 30 usable, is not reached.** What is left: things half hidden by a hand or another thing (drums, skeins under their band), chains, pale frames, a towel and a card with a torn side. For seven of the eleven the paid outline was refused because the thing reaches the end of the photo.
