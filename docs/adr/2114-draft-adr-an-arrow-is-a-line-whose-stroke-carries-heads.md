# ADR 2114 — Draft ADR — An arrow is a line whose stroke carries heads

Decided 24 December 2026 under the owner's delegation of product decisions.

- A stroke has one new optional field in saved files, `heads`: `start`, `end` or `both`. Absent means a plain line, so
  every file written before it opens as it did. There is no version bump.
- A build from before the field opens such a file and shows the head, because a layer's pixels are saved with it. It
  does not know the field: its next edit of that shape draws a plain line, and a file it saves has lost the heads.
- A head is a filled triangle in the stroke's own color and opacity, four stroke widths long and wide. Its tip is the
  end point. A line too short for that gets a smaller head and no shaft.
- Only open paths take heads. An outline that is closed anywhere ignores them.
- The Shape tool's list offers Arrow beside Line. It is not a kind of its own: it is a line with a head at its end, so
  the list and the arrowhead choice always agree.
