# Draft ADR: large lettering over a product goes to the paid regional edit

Status: draft (lane mb-textpaid, 2026-12-19; decided by the owner, recorded by the lane)

## Context

A local removal whose writes cover most of a product is refused (`removalProductCover.ts`), so the product is never
erased. For lettering, the run then retried on the overlay's own strokes (`overlayStrokesRetry`). On large captions
that retry left white letter ghosts and the run ended "Couldn't finish". The on-device route for this class was tried
and does not work live.

## Decision

When the layer's intent removes lettering or a mark (`intentRemovesMark` over its repair lineage) and the product-cover
guard refuses its local removal, the next step is one paid regional `remove` edit (`dispatchProductCoverEdit` in
`layerProgramFlow.ts`), before the strokes retry:

- Same gates as every regional call (`regionalRepairRefusal`): the person's consent for this request, the service,
  remaining allowance, comparison capacity, the one-call-per-removal book, people, the feasibility hold. Caps, prices,
  holds, reservations and consent screens are unchanged; the call goes through the existing paid Source port.
- The write area and crop sent are the bounding box of the lettering area, padded by 2% of the photo's longer side and
  clipped to the photo, cut by the existing paid write scope (other targets, protected parts, permissions, people). It
  is not the usual removal zone, whose halo and relight band would take in the whole product.
- The result is judged against the photo as it was (no local removal ran) by the existing paid comparison, and must also
  pass, on its own: the product-cover guard on what it changed, the share of the lettering's stroke core left unmoved
  (at most 2%), and the removal witness on the edit area. A rejected result is dropped like any rejected paid draft;
  the strokes retry does not run after it, and the repair ladder decides as it does when that retry is spent.
- Without consent the run ends as before (strokes retry, then the ladder), and the journal says the paid service could
  remove the lettering and that nothing was sent.

Small lettering, or lettering the guard does not refuse, never reaches this route.

## Not changed

Saved Looks and Method runs, the paid retry chip, defaults, caps, prices and what a person consents to.
