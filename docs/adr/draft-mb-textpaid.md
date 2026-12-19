# Draft ADR: large lettering over a product goes to the paid regional edit

Status: draft (lane mb-textpaid, 2026-12-19; decided by the owner, recorded by the lane)

## Context

A local removal whose writes cover most of a product is refused (`removalProductCover.ts`), so the product is never
erased. For lettering, the run then retried on the overlay's own strokes (`overlayStrokesRetry`). On large captions
that retry left white letter ghosts and the run ended "Couldn't finish". The on-device route for this class was tried
and does not work live.

## Decision

When the layer's intent removes lettering or a logo-style overlay (text, a caption, a watermark, a logo, a badge:
`intentRemovesLettering` over its repair lineage) and the product-cover guard refuses its local removal, the next step
is one paid regional `remove` edit (`dispatchProductCoverEdit` in `layerProgramFlow.ts`), before the strokes retry.
Dust, scuffs, stains, scratches, dents and labels keep main's path (the free strokes retry, then the ladder).

- Same gates as every regional call (`regionalRepairRefusal`): the person's consent for this request, the service,
  remaining allowance, comparison capacity, the one-call-per-removal book, people, the feasibility hold, no reframe, no
  asset layer after the removal, and no earlier layer writing inside the edit box. Caps, prices, holds, reservations and
  consent screens are unchanged; the call goes through the existing paid Source port.
- The target must be confirmed for a paid call on that pass (no grounding doubt or question, and every unconfirmed layer
  confirmed by the paid-eligibility check). No exemption replaces that, and the pending edit is checked again on the
  next pass like any other.
- The write area and crop sent are the bounding box of the lettering area, padded by 2% of the photo's longer side and
  clipped to the photo, cut by the existing paid write scope and by what the usual zone protects (edge-protected
  detail, the layer's protect matte, other layers' targets) and people. It is not the usual removal zone, whose halo
  and relight band would take in the whole product. A second try (when the host admits another call) asks for twice
  the padding, as the usual second try asks for a wider halo.
- The result is judged against the photo as it was (no local removal ran) by the existing paid comparison, and must also
  pass, on its own: the product-cover guard on what it changed; the lettering gone (at most 2% of the stroke core still
  near the ink rather than the surface, so a pale ghost fails); the photo's strong edges outside the lettering kept, per
  tile (a logo or number partly in the box); and the removal witness on the edit area. A rejected result is dropped
  like any rejected paid draft; the strokes retry does not run after it, and the repair ladder decides as it does when
  that retry is spent.
- An edit that is dispatched but whose request never goes out (a sibling layer's refusal, a lost target, no allowance
  at the call) releases its booking and the layer goes back to main's strokes retry.
- Without consent the run ends as before (strokes retry, then the ladder), and the journal says the lettering covers too
  much of the product to remove on this device and that nothing was sent.

Small lettering, or lettering the guard does not refuse, never reaches this route.

## Not changed

Saved Looks and Method runs, the paid retry chip, defaults, caps, prices and what a person consents to.
