# ADR 0288 — Draft ADR (mb-pasteback): a paid removal's paste zone travels as labels at every size, and can follow a lifted shadow

Status: draft. The integrator numbers it. Extends ADR 0228.

## Context

ADR 0228 stopped search boxes cutting the area a reply is pasted into. Two gaps were left.

- The worker learnt that area from the soft-zone picture, which is as large as the photo. A request may carry 8,388,608
  pixels, so above a third of that (about 2.8 megapixels) the app left the picture out and the reply was pasted into the
  sent mask alone. Most photos are larger.
- A cast shadow longer than the area was still cut at its edge, and the edge blend carried the dark source beside the cut
  inward.

## Decision

- A crop-only removal carries `pasteZone`: one label per pixel (target, protected, may be written, may be written where a
  shadow was lifted) as runs, a few to a hundred kilobytes at any size. It is validated strictly: known labels, positive
  lengths that add up to the photo, at most 65,536 runs and 524,288 bytes. A bad one refuses the request.
- The app sends it only to a worker that announces it (`X-Gimpshop-Paste-Zone`). An older worker gets the request it knew,
  and an older app's request is composed as before. A zone over the caps is sent as `too-complex`: the reply is pasted as
  before, and the paid receipt has `pasteZoneTooComplex`.
- The worker reads it only after the reply. What a provider is sent, the crop, the size and the hold are the same with and
  without it.
- The soft-zone picture stays, where it fits, because the Gemini request is built with its target and protected parts
  (`geminiHardMaskPlane`, the crop's component boxes). Dropping it would change what is sent below 2.8 megapixels; adding
  it above would change what is sent there. Composition reads one route, the labels, whenever they are present.
- Following a lifted shadow is built but off (`FOLLOW_LIFTED_SHADOWS` in `composePaidCarrierResult.ts`), and the receipt
  has `followedShadowOff`. It judges a region as a whole, so in trials with small detailed things placed in or beside real
  followed shadows it took text, coins, crumbs, seams and cables the reply had erased along with the shadow. Removing
  something nobody named is worse than leaving a shadow's tip.
- What still blocks it, and how the followed pixels are made now, is in [the later record](0322-draft-adr-fin-pasteback-a-followed-shadow-gets-its-light.md).
- When on, the worker follows a shadow region by region (`followShadow.ts`): a changed region that touches the area is followed
  whole when light alone explains it, that is, it only got lighter, by one light in all three channels, over the same
  surface detail. A region that fails any test is left alone, and so is a picture that was relit as a whole. A rule per
  pixel was tried first and stepped onto an object beside the target.
- The app locks the result to the write area plus the allowed pixels that changed, and counts those as edited in the
  checks, the local-against-paid comparison and Keep.

## Consequences

- Above 2.8 megapixels the checks that need the target and protected parts now run as they do below it, so a reply they
  refuse on a smaller photo is refused there too.
- While following is off, a cast shadow longer than the area is still cut at its edge.
- With it on, a shadow whose surface is too dark to read, or that runs into something the reply repainted, stays cut as before.
