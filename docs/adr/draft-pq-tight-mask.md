# Draft ADR: a large photo's paid removal is masked from the paste zone's target

Status: draft. The integrator numbers it. Amends [ADR 0288](0288-draft-adr-mb-pasteback-a-paid-removal-s-paste-zone-travels.md).

## Context

The model paints over whatever lies under the tagged mask it is sent. The tight mask (the target, its shadow and a margin)
needs the target's outline, which the worker took only from the soft-zone picture. That picture has no room above about
2.8 megapixels, so there the mask was the whole area the reply may be written to, and it reached objects beside the target.
The paste zone carries the same outline at every size, but ADR 0288 had the worker read it only after the reply.

## Decision

- When a request has no soft-zone picture, the worker draws the tagged mask from the paste zone's `target` and `protected`
  labels, and uses them to choose between the tagged mask and the envelope, as it does with the picture below 2.8 megapixels.
- `write` and `follow` are still read only after the reply. Where a reply may be written never shapes what is sent.
- The crop does not read the paste zone, and neither does the envelope's own request (its wording and mask).
- A request with a soft-zone picture is unchanged. So is one with no paste zone, a `too-complex` one, or one with no target
  pixel in the crop: that would give an empty mask, and a removal that worked would be refused.
- Areas a person marked are unchanged; they carry neither form.

## Consequences

- Drawn at 2000x2000 with a neighbour 30 px away: 3,400 of its pixels were under the mask, now 0; for a protected part 3,488,
  now 0. The mask went from 2.7 to 1.4 times the target.
- On large photos more removals now go to the envelope: a dark object in the write area reads as a shadow lying apart from the
  target. Smaller photos already behave this way.
- A pixel that is both target and protected is labelled protected alone, so where the two overlap the mask can differ
  slightly from the one the picture would give. No protected pixel is under it either way.
