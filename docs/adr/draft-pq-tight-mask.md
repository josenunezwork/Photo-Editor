# Draft ADR: a large photo's paid removal is masked from the paste zone's target

Status: draft. The integrator numbers it. Amends [ADR 0288](0288-draft-adr-mb-pasteback-a-paid-removal-s-paste-zone-travels.md).

## Context

The model paints over whatever lies under the tagged mask it is sent. The tight mask (the target, its shadow and a margin)
needs the target's outline, which the worker took only from the soft-zone picture. That picture has no room above about
2.8 megapixels, so there the mask was the whole area the reply may be written to, and it reached objects beside the target.
The paste zone carries the same outline at every size, but ADR 0288 had the worker read it only after the reply.

## Decision

- When a request has no soft-zone picture, the worker may draw the tagged mask from the paste zone: what must go, plus the
  margin, less neighbours and protected parts.
- What must go is the target **and the cast shadow the app measured with it**. The labels do not name that shadow, but the
  write area is the two grown outward (`buildRemovalZone`), so the worker shrinks it by the least it was grown. The result
  holds both, and a little more.
- The mask sent without a paste zone is used, unchanged, whenever the tight one is in doubt:
  - some of the write area is not accounted for that way;
  - a neighbour touches what must go, or a dark piece of the write area lies apart from it;
  - the tight mask's edge would run through something. The tone along the edge is compared with a plane fitted to the photo
    around the write area, which finds faint shadows and wide soft edges nobody measured.
- The receipt has `hardMaskTight`: 1 for the tight mask, 0 when a paste zone came and the sent mask was used.
- Beyond choosing that mask, nothing that is sent reads the paste zone: not the crop, nor the envelope's wording and mask.
- A request with a soft-zone picture is unchanged. So is one with no paste zone, a `too-complex` one, or one with no target
  pixel in the crop. Areas a person marked carry neither form.

## Consequences

- Drawn at 2000x2000 with a neighbour 30 px away: 3,400 of its pixels were under the mask, now 0; for a protected part 3,488,
  now 0.
- In 41 drawn cases the tight mask was used in 29 and never left out a shadow or edge pixel the older mask covered.
- A dark neighbour inside the write area still gets the older mask, and can still be painted over: it cannot be told from a
  shadow. So does a neighbour that touches the target or its shadow.
- The shrinking follows the sizes in `buildRemovalZone`. If they change, the constants in `pasteZonePlanes.ts` must too; the
  shadow cases in `geminiImageService.hardMask.test.ts` build their zones with it. A label for the shadow would replace this.
