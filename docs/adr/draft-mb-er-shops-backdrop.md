# Draft ADR mb-er-shops-backdrop: a kept shadow is whole or left out, and backdrop is never kept as product

Status: draft (lane mb-er-shops-backdrop, 2026-12-23), decided by the lane under the owner's delegation.

## Context

Two kinds of leftover backdrop were delivered as finished pictures on photos taken with ordinary room light.

- The plain-backdrop cutout took in a patch of table lit in another colour. The patch was too far from the measured
  backdrop to flood away and too coloured to peel off as shade. Every later check reads the matte as the product, so none
  could see it.
- A Look that keeps the shadow keeps only shade that reads as neutral darkening. Light bounced off gold or wood, a woven
  cloth, and the cut at the product's top left it in rags. The only check on that area looks for lettering: it held some of
  these photos for "text or marks" that are not there, and let the others through depending on the output size.

## Decision

1. **An outline that runs across an even surface, with no edge in the photo, into a coloured patch is refused as
   `not-separated`.** The on-device object model may then answer; if it cannot, the photo is held with that reason.
2. **A kept shadow with hard edges the photo's own shade does not have is left out whole.** The product then stands on
   the plain background. Nothing is synthesised in its place. The receipt says `shadowLeftOut`, and the editable
   shadow layer is left out too, so the preview and the kept document agree.
3. **When the shadow is left out, a stroke found in it holds the photo only if it is still a stroke after paper grain is
   evened out.** Lettering is; the rim of a torn shadow is not.

## Consequences

- In one set, some products stand without a shadow beside others that have one. That was judged better than a torn one.
- A reduced review draft judges the shadow at its own size, so it may differ from the full-size result near the limit.
- Neutral shade that the cutout kept as product stays: it still looks like a shadow.
- A saved Look must be qualified again (`scripts/methodLocalDigest/entries/declare/mb-er-shops-backdrop.json`).
- Ask's background replacement and every caller that does not opt in to the stroke filter keep their exact pixels.
