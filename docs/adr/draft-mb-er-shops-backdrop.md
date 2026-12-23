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
   shadow layer is left out too, so the preview and the kept document agree. The verdict is read on the photo's working
   grid (768 px on its longer side), never at the size of the output, so a reduced review draft, the finished picture and
   every export size get the same answer.
3. **When the shadow is left out, a stroke found in it holds the photo only if it is still a stroke after paper grain is
   evened out.** Lettering is; the rim of a torn shadow is not.

4. **On a photo with its own transparency, alpha of 250 or more is drawn as solid.** Some background removers leave 251 to
   254 all over a product, and over white in linear light that drew a pale grid on black. Prepare, a Look and Keep share
   the limit (`src/lib/selection/sourceAlphaCoverage.ts`).
5. **On such a photo the release takes a person mask under 1% of the frame for print, not for a person.** There is no room
   behind a shop's own cutout. SAM 3.1 is not asked, because it also says yes to a printed animal. A larger mask, and any
   mask on a photo that has its backdrop, is judged as before.

## Consequences

- In one set, some products stand without a shadow beside others that have one. That was judged better than a torn one.
- The release no longer says that a photo cuts its product off when what runs out of the photo is a lit piece of the
  backdrop that Prepare's own outline took in.
- Neutral shade that the cutout kept as product stays: it still looks like a shadow.
- **Ask's local framing route changes too** (`localFrameRunner.ts`, a request such as "center it on white" answered on the
  device). It takes its outline from the same classical reader, so an outline that holds lit backdrop is no longer used
  there, and it opts in to the stroke filter, so a torn shadow is left out of its picture as well. It has no receipt that
  says so. Photo facts, the catalog checks and the Teach screens read outlines from the same reader.
- Ask's background replacement and every caller that does not opt in to the stroke filter keep their exact pixels.
- A saved Look must be qualified again. The four repairs for other shops' photos share one declaration and one renewal
  (`scripts/methodLocalDigest/entries/declare/mb-er-shops-repairs.json`).
