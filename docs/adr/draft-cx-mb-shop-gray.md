# Draft: the catalogue fix clears backdrop its first field missed

Status: accepted (lane decision under the owner's request to mend gray patches and keep real shadows)

## Context

`plain-background` mode fits a coarse illumination field (at most 24 x 24 cells). Where the light is uneven, the
field reads too light, darker backdrop counts as product, and it reaches the output as a gray patch. The patch
also widened the subject box, so the product was placed small or off center. Small detached lettering had the
opposite fault: the subject box ignored it as specks, so it could be cut off by the canvas.

## Decision

- After today's rendering, `scripts/catalogue/backdropPatches.ts` judges the backdrop again on a finer grid. It
  grows from the frame only, stops at edges, and fits a robust smooth surface that shadows cannot pull down.
- Only areas where a visible patch goes away take the second rendering, and only to become lighter. A photo
  without such a patch keeps its bytes.
- Doubt favors the product: a different tint, a brighter tone or an unexplained deep dark area is left alone.
- When a patch had been counted as product, the frame is planned again without it.
- Strongly contrasting detached parts that the canvas would cut off join the framed box, and a cutout that would
  erase them is not used.

## Consequences

Patches that cannot be told from the product stay visible and need the separate hold check. Judging costs time on
every `plain-background` photo; the grid is capped at 800 cells a side. A new optional manifest field,
`operations.mendedBackdrop`, records what was mended.
