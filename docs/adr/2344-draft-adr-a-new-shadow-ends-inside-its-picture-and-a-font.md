# ADR 2344 — Draft ADR: A new shadow ends inside its picture, and a font keeps the baseline

- Status: accepted
- Date: 2027-01-01

## Context

A line that sets a thing on a new ground gives a flat picture. Where the thing filled most of it, the cast shadow was up to 50 levels dark at the border. Alone nobody saw it; on a card the photo is set into a larger ground of the same color, and the shadow ended there in a straight line.

Another font of the same size kept the top of a text. Fonts carry their ascent differently, so a title left the line that it shared with a price by 6 to 12 pixels at 60.

## Decision

- Each shadow that the kit casts on a new ground dies out before the border of its picture (`kit/shadowDiesOut.ts`), by the rule that the Python tools have had already. It is never lighter under the thing itself. A shadow that ends inside by itself is the same object as before. A shadow picture that somebody hands in is theirs and stays.
- Where a picture is made wider and its edge is one flat color, that color goes on, without slope and without grain.
- A text whose size is the same keeps its first baseline, whatever else of its style changes. With another size it keeps its top, as before. Nothing moves until somebody changes the font.

## Consequences

Photos that an older version made keep the cut shadow in their pixels until the line is run again into a new folder: into the same one, nothing is made twice. A thing that leaves almost no room at the side gets a short fade there.
