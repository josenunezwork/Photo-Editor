# ADR 2109 — Draft ADR: a large photo's paid removal is masked from the paste zone's target

Status: draft. The integrator numbers it. Amends [ADR 0288](0288-draft-adr-mb-pasteback-a-paid-removal-s-paste-zone-travels.md).

## Context

The model paints over whatever lies under the tagged mask it is sent. The tight mask (the target, its shadow and a margin)
needs the target's outline, which the worker took only from the soft-zone picture. That picture has no room above about
2.8 megapixels, so there the mask was the whole area the reply may be written to, and it reached objects beside the target.
The paste zone carries the same outline at every size, but ADR 0288 had the worker read it only after the reply.

## Decision

- The mask sent without a paste zone stays the default. When a request has no soft-zone picture, the worker draws a tight mask
  from the paste zone only on positive evidence.
- **The evidence is a cast shadow the app measured for the target.** The zone names it with a label of its own
  (`PASTE_ZONE_SHADOW`, `write` and `follow` together, which an older worker reads as `write`). A zone without that label says
  no shadow was measured, not that there is none: the app misses faint ones, and a tight mask would cut them in a line.
- The tight mask covers the target, that shadow and the margin, less neighbours and protected parts.
- Even then the older mask is used, unchanged, when any of these holds:
  - a neighbour touches what must go, or a dark piece of the write area lies apart from it;
  - some of the target or shadow would be outside the mask;
  - the surface around the write area is patterned, grainy or unevenly lit, so the photo cannot show a faint step;
  - the mask's edge runs through something, or something darker than the surface lies in what the mask leaves out.
- `hardMaskTight` is on the receipt of every delivered call whose app sent a paste zone, for either provider: 1 when the mask was
  drawn from the zone, else 0. It is a reserved measurement, so a full receipt keeps it. A failed call's receipt carries cost
  and disclosure only, in a form older apps check strictly, so it has no measurements and does not say.
- Beyond choosing that mask, nothing that is sent reads the paste zone: not the crop, nor the envelope's wording and mask.
- A request with a soft-zone picture is unchanged. Areas a person marked carry neither form.

## Consequences

- Drawn at 2000x2000 with a measured shadow and a neighbour 30 px away, the neighbour is no longer under the mask, nor is a
  protected part.
- Most removals keep the older mask: those with no measured shadow, and those on a patterned surface. A neighbour can still be
  painted over there. In 299 drawn scenes 26 got the tight mask, and none left out a shadow, cord or edge pixel the older mask covered.
- Better shadow measurement in the app widens this without a change here.
