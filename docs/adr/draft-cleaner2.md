# Clearing gives the ground its light back where the finder is unsure, too, and leaves the lines to the fill's worker

Date: 2026-12-31

## Status

Accepted

## Context

The way of clearing beside a neighbor (`draft-cleaner.md`) was better on even grounds, but worse on some others: a shadow stayed in the box on
boards, the glow of a shiny thing was cut off in steps, and a neighbor whose shadow lies at its foot got a dark band along its side. The worker
that clears stood 32 bytes under its limit, with a second copy of what the fill's worker holds.

## Decision

- Where the finder is not sure of the thing in a box, the ground gets its light back first, as elsewhere. The box as it was drawn, with nothing done
  to the light, is the last way and no longer the only one.
- What stands beside the place and was not named is a thing only if its rim is an edge: over four cells its color changes by 4 of 255 or more at
  half of the rim. Else it is a glow, and the older way takes over.
- Where the shadow beside a neighbor differs along its rim by more than 50 of 255 at one distance, only what is seen at nearly all of the rim goes
  on under the place. The rest runs in from where it is seen.
- `clearAway.worker` asks the fill's worker for the grounds, the lines and the smooth fill (`fill.steps`). Without them a place is filled as one ground.

## Consequences

- On 17 grounds beside a neighbor (six of them new) the mean error is 7.7 of 255; it was 9.3 before the first lane and 7.9 after it.
- `clearAway.worker` went from 49.97 to 36.41 kB. `selectionFill.worker` stands at 39.90 of 40 kB: the next line there needs room first.
- A box on a glossy top is still worse than before the first lane (11.1 against 9.4): a faint shadow stays, though the neighbor keeps its corner.

## Tried and left out

Taking the light, or only the border between two grounds, from the small copy into the photo (stray lines); reading the neighbor's shadow stretch by
stretch (steps); letting a glow run on under the place (tinted patches); growing the neighbor by its own colors (notches in a sole).
