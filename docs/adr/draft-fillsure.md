# Ask takes a thing off an uneven ground with the app's own fill, and picks the filling that looks least strange

Status: proposed, lane fillsure, 30 December 2026. Its own bar was not met (below). It works only in the new Ask, which is off unless a
person turns it on.

## What was decided
- **`clear` also works where the ground is not even.** A program marks the thing with a box, an outline or a cut-out and may name what
  stays (`keep`). It runs outside the box like `cutOut`, on this device, for nothing, before any picture is drawn, and is remembered
  (`askRoad/clearAway.ts`, `passes.ts`). An even ground still goes the short way inside the box.
- **An outline only points.** The free finder traces the thing near it (`tracedMark.ts`), and what the outline missed beside it goes too:
  edges that are half thing and half ground, and shade (`clearMark.ts`). The fill never goes on from a thing named as staying.
- **Up to four fillings, one is kept.** The outline and the trace are filled each; with a shadow on a wall behind the thing, that shadow
  also gets its light back instead of being filled, so a skirting board stays the photo's own. `strange.ts` holds small patches of
  each filling against the ground near by, and the least strange one stays. The step of light at its edge runs out (`softSeam.ts`).
- **It refuses** without a fill, over 40 % of a photo, and with too little ground, and says that `imagine` is the way.

## What it rests on
15 kept wishes on photos that were not used for building, run once before and once after, marked by the helper who wrote this, who knew which was which. No picture was bought, so
a wish that needs one ends without a result. The limit of $4 cut six of the 15 short.

| Nine that ran to their end both times | Before | After |
|---|---|---|
| Right | 2 | 4 |
| Wrong and called done | 5 | 3 |
| Said that it cannot, or needs a picture | 2 | 2 |
| Seconds, cents for each | 63, 6.5 | 41, 7.0 |

- Of the six cut short, five have a last program that could be played on for nothing, without the look at the end: one nearly right,
  four wrong. One of the four was right before: a notch in the back edge of a table.
- A soap dispenser before a mirror, tiles and marble was refused before. Now it is a gray smear, called done with a warning.

## What it is not
- `strange.ts` only compares fillings of one place. It is no alarm: good fillings on one photo score worse than bad ones on another.
- `keep` does not always hold: a lamp behind a plant lost a part of its pole, though it was named.
- Its own work blocks the window for about 1.5 to 4 seconds on a photo of 24 million pixels, measured on a busy Mac.
