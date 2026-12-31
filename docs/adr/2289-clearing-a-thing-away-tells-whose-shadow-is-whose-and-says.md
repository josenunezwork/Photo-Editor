# ADR 2289 — Clearing a thing away tells whose shadow is whose, and says when it only guessed

Decided by the lane that built it in two rounds, 31 December 2026, and joined by the lead, who left the five grounds that are worse as they are. It adds to
[ADR 2265](2265-taking-a-thing-away-gives-the-ground-its-own-light-back-and.md), for **New Ask**, which is off by default, and the command line.

**Why.** Beside a neighbor, part of the shadow of what went stayed behind, or the neighbor's own shadow was cut off. Where nothing in the photo shows what was
behind a thing, the place was filled with a smear and reported as done.

**What may now happen.**
- On an even ground each shadow is told by whose it is (`kit/clearBeside.ts`). What belongs to the thing that goes gets the light of the ground back, and the
  neighbor's shadow goes on under the place.
- Where the finder is unsure of the thing in a box, the ground gets its light back first. The box as it was drawn is only the last way.
- Of a box around something that stays, only the thing in it stays, to the pixel. What was not named counts as a thing only if its rim is an edge; else it is a
  glow.
- A filling that is only a guess says NOT DONE (`isGuess` in `askRoad/fillFaults.ts`), and the writer hears of the next step: a drawn picture, for about
  6 cents, under the price that the person was told.

**What still may not happen.**
- A guess is not told as done.
- Where the thing in a box is of one piece with something that runs out of the box, `clear` changes nothing and says so.
- A dark edge that is left is told in words, with its share of the rim.

**What was measured.**
- 68 cases on 17 grounds with a known truth, beside a neighbor. The mean distance from the truth was 9.3 of 255 before, 7.9 after the first round and 7.7 now.
- 141 cases of the first round: 2 better and none worse after the second.
- **Five cases are still worse than before all this**: a glossy top by a box (11.1 against 9.4), a backpack by an exact cut-out (6.1 against 4.2), boards by a
  box, gray by an exact cut-out, carpet by a box.
- It is somewhat slower: 4.2 seconds against 3.6 on average over 27 cases whose picture is the same.

**Not proven.** The limits of the guess were set on fillings of these same grounds and five hard photos. On 44 cases beside a neighbor it spoke four times, once
without need. A shadow on wood or a glossy top is still cut off softly.
