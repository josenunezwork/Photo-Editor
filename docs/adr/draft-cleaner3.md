# A thing with a handle is cleared as one whole, and a smear is never called good

Date: 2026-12-31

## Status

Accepted

## Context

A mug or a backpack that was cleared by its number left a dark hollow at its foot, and the dog on the beach a brown smear; the run said "good". A mask with
a hole in it had no outline, so it went the soft way that is meant for letters and lines: only the light of the ground is laid through the place, from its
rim inward, and that began in the contact shadow. The check after a clearing measured pieces and steps of light, and saw neither.

## Decision

- `outlinesOf` gives the outline round the whole thing where its holes are less than 0.4 of it and only the ground shows through them. A frame, a wreath, or
  a handle with another thing behind it has none, as before. Where a mask has to say to the pixel what stays, it is asked `isExact`.
- A place that has less than half of the pattern of the ground around it was only filled softly. On a ground with a pattern that is a smear; on a calm one
  it is a fault only where it breaks off dark at its rim. A line is then not saved and says so; a picture saved by a program's code carries the words along.

## Consequences

- On 23 known grounds a thing with a handle is off by 7.5 of 255 on average; it was 12.8. Things without a hole come out as before, to the byte.
- Clearing a thing with a handle on uneven ground takes as long as clearing any other thing there: 3 to 6 s where the soft way took under 1.
- What no way fills is told, not made: the dog still needs `imagine`.

## Left out

Taking the bare ground of `move` first (`bareGroundOf`): as clean on the mug, but it left the whole shadow of the shoe in the air, and at four times the
contrast the shape of the backpack; and it does nothing for uneven grounds.
