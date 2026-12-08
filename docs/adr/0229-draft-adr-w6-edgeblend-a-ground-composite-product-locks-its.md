# ADR 0229 — Draft ADR (w6-edgeblend): a ground-composite product locks its eroded core and unmixes its 2 px rim

Status: draft, proposed by the w6-edgeblend lane. The integrator numbers it.

## Context

`op:ground-composite` places a product on a new floor or backdrop. The product's silhouette (every pixel with
matte coverage) was byte-locked: sources could not write inside it, and Keep restored every silhouette pixel to the
source bytes (`restoreCompositeProduct`). The silhouette's outer 1–2 px are anti-aliased mixes of the product and the
old backdrop. Restoring them verbatim kept the old backdrop's colour in the rim, so a product shot on a light sweep and
placed on a dark floor showed a light cutout halo.

## Decision

- The byte-identical lock covers the product core: the silhouette eroded by 2 px (square neighbourhood, image border
  counts as product; `compositeProductCore`). Every core pixel is restored to its exact source RGBA, and the restore
  asserts it.
- Sources still cannot write anywhere in the silhouette; the write limit is unchanged.
- Each rim pixel (silhouette minus core) is restored to its source bytes, then re-composited only when it reads
  clearly as a mix of the nearby core and the nearby old backdrop (7×7 window, linear light): the old backdrop
  differs from the new one, core and backdrop are well separated, the old backdrop is flat, the pixel's background
  share is between 0.02 and 0.97, it is more background-like than every nearby core texel, and it lies on the
  core–backdrop colour line. Only the background share moves from the old to the new backdrop. Any other rim pixel
  keeps its source bytes; alpha is never changed.
- The result depends only on the source and on the result outside the silhouette. The runner applies it to the
  finished draft, and Keep applies the same function at native size, so Keep matches the draft on the same grid and a
  repeated restore changes nothing.

## Consequences

- Light and dark cutout halos on placed products shrink to the true mix with the new floor. When the floor around the
  rim is unchanged, the output is byte-identical to before.
- Product pixels the same colour as the old backdrop, thin parts against a mixed backdrop, and product texture near
  the edge stay byte-identical (existing handle and floor-coloured-base tests still hold). Products with bright
  texture right at the edge keep part of their halo.
- Relighting the product core (harmonize) is not part of this change; the core remains byte-locked.

## Proof

`compositeProductProtection.test.ts` › "composite product rim defringe": a light-rimmed disc placed on a dark floor
has no halo at preview or Keep, rim error drops by over 85%, the core is byte-identical even when Keep sees a graded
raster, Keep equals the draft, and an unchanged backdrop leaves the image unchanged. Removing the core restore fails
this test and two existing protection tests.
