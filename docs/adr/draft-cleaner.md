# Clearing a thing away tells whose shadow is whose, and says when it only guessed

Date: 2026-12-31

## Status

Accepted

## Context

`clear` takes a thing off a photo and lets the ground go on. Three things went wrong with it. Beside a neighbor, the shadow of what went stayed
behind in part, or the neighbor's own shadow was cut off along with it. A box that named a neighbor kept the shaded ground in that box, too. And
where nothing in the photo shows what was behind the thing, the place was filled with a smear and reported as done.

## Decision

- On an even ground each shadow is told by whose it is: it grows lighter all the way from its own thing (`kit/clearBeside.ts`). What belongs to
  the thing that goes gets the light of the ground back. The neighbor's shadow goes on under the place.
- This way steps back, and the older ways take over, where the ground has lines or a weave, where something that nobody named lies along more than
  12 percent of the rim (a floor, a sill), and where the supposed shadow has not faded where it stops (the sea under a sky).
- Of a box around something that stays, only the thing in it stays, to the pixel (`kit/clearStays.ts`). The kit finds it, so the app's worker stays small.
- A filling without a fault is a guess all the same where many edges end at its rim and the grounds around it are far apart in color
  (`isGuess` in `askRoad/fillFaults.ts`). The program then reads NOT DONE and the next step, a drawn picture for about 6 cents, as the page has it.
  The person reads a doubt.
- Where the thing in a box is of one piece with something that runs out of the box, `clear` changes nothing and says so.
- A dark edge that is left around a place is told in words, with its share of the rim.

## Consequences

- 276 made cases on 23 grounds with a known truth came out as before, none better or worse. On 11 grounds beside a real neighbor, the mean error
  went from 7.7 to 6.2 steps of 255 with cut-out marks and from 10.3 to 6.6 with boxes; 16 of 44 calls were better, 3 worse.
- The limits of `isGuess` were set on saved fillings of those same grounds and five hard photos, so they are not proven on others. On the neighbor
  cases it spoke up four times, once without need.
- An even ground takes about a second at 12 megapixels. An uneven one still takes 4.3 to 5.4 seconds for a small thing.
- A shadow on wood or on a glossy top is still cut off softly, not taken whole.
