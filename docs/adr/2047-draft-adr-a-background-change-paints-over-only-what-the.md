# ADR 2047 — Draft ADR: a background change paints over only what the backdrop reaches

Date: 2026-12-22

Status: Draft

## Context

Asking for a white background erased words beside the product and bleached pale product parts. The subject matte finds the
product by colour, so grey lettering, a white plate face, a polished blade or a pair of plain trousers could be left out of
it, and everything left out is painted. The planning note named `lightBackgroundProduct.ts`; that file is not on this path.
Ask's background fill takes its masks from `regions/subjectBackgroundPreparation.ts`.

## Decision

- `regions/backdropReach.ts` starts at the photo's border and walks over smooth steps. What it reaches is backdrop. Next to
  that, nearly neutral darkening without an outline of its own is shadow, and an enclosed area in the backdrop's own colour
  is a gap in the product. Lettering and lines that are nearly all edge are product
  and are kept. So are most areas that end sharply against the backdrop, but not all: see the flat panel below.
- The result is one plane on the working grid: the least of each pixel that must stay product. The draft applies it after
  the matte is trimmed and before the shadow is laid. Keep applies the same plane, enlarged, to the full-size matte. It also
  carries the inside of what the draft kept, so the finer matte cannot drop it.
- Where broad areas are neither backdrop, shadow nor a part, both the draft and Keep give no mask, and Ask answers with the
  copy it already has for a photo it cannot read. After the person marks the product with Brush, their marks decide and the
  rule is not applied.
- A cut-out found by contrast alone, without a mark from the person, gives no background mask either. That method is the
  fallback for busy or dark backdrops. Of 24 such results in a pool of 293 photos, 18 were ruined (product or
  lettering missing, or backdrop left on) and 6 were usable; no measure at hand told them apart. The 6 now need a mark too.
- An editor selection the request points at ("the background behind it") counts as that mark.
- Where the photo's pixels cannot be read for this, the draft is refused, not drawn without the rule.
- The refusal covers every fill colour and "Cut out the product", which use the same mask, not only white.
- It applies only where at least 70% of the border is one smooth surface of level 200 or lighter, and not where a face was
  found: hair and skin have no outline this rule can read. Those photos behave as before.
- Only the area the backdrop did not reach is judged, so the cost follows the size of the product.

## Consequences

- A small lone speck on the backdrop is treated as dust and painted over. A lone printed dot would be too.
- A flat neutral panel 10 to 20 levels darker than the backdrop, with a sharp edge, is still taken for shadow: 93 to 96% of
  it is replaced and the result is reported ready, as before this change.
- A plain product on a grainy backdrop (noise of about 6 levels or more) is now refused until it is marked.
- In the pool, 2 delivered photos still lose lettering, as before: a caption cut off by the photo's edge, and small print
  on clothing that is lost with the clothing.
- A pale surface that fades into the backdrop without an edge is still reached and painted. No measure tried told it from a
  soft shadow without refusing sound photos.
- A pale face nearly as light as the backdrop, told from it only by a slight tint, is still painted. Stopping at a change of
  tint held one such face and also held coloured glow beside another product, at every threshold tried.
- A piece of backdrop closed in by product and darker than the backdrop, as between trouser legs at the photo's edge, can
  stay grey where it was painted before.
- Undo and Keep are unchanged: Keep still applies one mask, made once for the photo.
