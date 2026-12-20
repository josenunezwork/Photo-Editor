# ADR 0312 — Draft ADR: large lettering over a product goes to the paid regional edit

Status: draft (lane mb-textpaid, 2026-12-19; decided by the owner, recorded by the lane)

## Context

A local removal whose writes cover most of a product is refused (`removalProductCover.ts`), so the product is never
erased. For lettering, the run then retried on the overlay's own strokes (`overlayStrokesRetry`). On large captions
that retry left white letter ghosts and the run ended "Couldn't finish". The on-device route for this class was tried
and does not work live.

## Decision

When the layer's intent removes lettering or a logo-style overlay (`intentRemovesLettering` over its repair lineage:
text, letters, words, a caption, a promo, an overlay, a watermark, a logo, a brand or branding, a badge, an emblem, a
trademark, or a corner, brand, company or maker's mark) over a product, and the device cannot remove it cleanly, the
next step is one paid regional `remove` edit (`dispatchProductCoverEdit` in `layerProgramFlow.ts`). It has two entries:

- the product-cover guard refuses the local removal (before the strokes retry); or
- the leftover entry: the local draft (the layer's removal alone, without later layers' writes) leaves the lettering
  visible by measure: more than 2% of the layer's own stroke core (the overlay strokes joined to its grounded
  lettering, with ink-coloured pixels that continue them, so a product mark of the same colour between or beside the
  letters does not count; off the lettering's rows a stroke the grounding left out joins only within half a stroke of
  it, so a door gap or seam of the ink's colour crossing the caption is not lettering above or below it, and letter
  pixels such a line runs straight through are not read) still shows (`measureLetteringLeft`; a caption redrawn in
  another colour counts as shown when more than 40% of the stroke pixels still stand out from the surface, and so does
  each letter or touching word more than 40% of whose pixels stand out and whose outline the answer draws across more
  than 60% of its edge, so one word redrawn in grey counts). A flagged pass-1 removal witness counts only when no strokes can be measured. At least half
  of the grounded lettering lies on the product, no pass-1 paid route took the layer, no checked local alternative
  removes it, and main's clean-plate pass did not area-cap, veto or decline the layer (a "no paid call needed" stands). It runs before
  the critic and the planner's repair turns: live, a large caption came back "0 of 2 done" with nothing spent, because
  the paid call waited on a critic finding and a repair turn that kept trying local drafts.

Dust, scuffs, stains, scratches, dents and labels keep main's path (the free strokes retry, then the ladder), and
lettering the device removes cleanly never reaches either entry.

- Same gates as every regional call (`regionalRepairRefusal`): the person's consent for this request, the service,
  remaining allowance, comparison capacity, the one-call-per-removal book, people, the feasibility hold, no reframe, no
  asset layer after the removal, and no earlier layer writing inside the edit box. Caps, prices, holds, reservations and
  consent screens are unchanged; the call goes through the existing paid Source port.
- The target must be confirmed on that pass (`productCoverTargetConfirmed`): no grounding doubt, question or skipped
  reframe; the lettering layer grounded, paid-eligible, or confirmed as lettering by the paid-eligibility pixel witness
  with every check passing except product coverage (`letteringOverProductLayerIds`: chroma footprint precision, core
  support, whole components, not host paint, people cleared). Product coverage is the one check left out because it is
  what this route is for, and the route's own refusals below replace it. Every other unconfirmed layer must be
  paid-eligible or a removal layer, as main's witness route already takes them; their targets stay out of the write
  area. The pending edit is checked again on the next pass by the same test.
- The crop sent and the area the answer may write are the bounding box of the lettering area, padded by 2% of the
  photo's longer side and clipped to the photo, cut by the existing paid write scope and by what the usual zone
  protects (edge-protected detail, the layer's protect matte, other layers' targets) and people. It is not the usual
  removal zone, whose halo and relight band would take in the whole product. A second try (when the host admits
  another call) asks for twice the padding, as the usual second try asks for a wider halo.
- The mask sent marks the lettering's own strokes as well as the paid mark scope: the letters the overlay strokes
  missed but that keep the ink's colour cast (a translucent caption over a dark opening), so the service does not keep
  their outline. It stays inside the same crop and box; live it was 18.7% and 13.6% more pixels than the mark scope
  alone on the two runs. The lettering joins the scope before the product limit and the protected structural lines cut
  it, so the request never asks for pixels the answer may not be written on.
- Within the box the answer is written only where it changed the photo beyond resampling noise
  (`boxAnswerWriteArea`: no photo pixel within one pixel is within 8 levels; a one-pixel opening drops thin redraws of
  edges; grown by a 3-pixel feather), and only over the lettering's own strokes and their drop shadow, grown by the
  same feather (`PaidRemovalZone.letterArea`). Elsewhere the photo's own pixels stay, so the box never shows a seam, a
  redrawn product edge or product detail the answer changed away from the letters. Inside that area the answer fades
  evenly to the photo over the feather at the area's edge (`boxAnswerWriteWeight`; the letters themselves are written
  whole), and no answer pixel lands outside it. Live (2026-12-19) a clean answer was
  refused as "detail lost" because a product edge it redrew two pixels off outside the letters was written.
- The drop shadow is read from the photo only (`letteringDropShadow`): one offset that darkens the surface next to most
  letters by at least 8 levels, within a reach set by the stroke depth, each pixel darker than the surface but no more
  than twice the shadow's usual depth, so dark product detail under it is not shadow.
- The result is judged by the existing paid comparison against the local draft (from the guard entry, the photo as it
  was, since no local removal ran), on the layer's own write over the photo (another layer's accepted change, such as a
  corner logo removed outside the box, is not the answer's change) and with the written area as the matte. It must also
  pass, on its own: the product-cover guard on what it changed; the lettering gone (at most 2% of the stroke core still
  near the ink rather than the surface, so a pale ghost fails); the photo's strong edges outside the lettering kept, per
  tile, a tile with too few strong edges judged with its neighbours (a logo or number partly in the box), an edge
  counted lost only when the answer erased it (below the strong-edge level), not when resampling softened it, and the
  letters' drop shadow as the photo shows it not counted as product detail; the tone step at the write area's edge
  (`boxAnswerRimStep`: per 24-pixel tile of the 2-pixel rim outside the area, the median of the answer less the photo,
  skipping only rim pixels where the photo and the answer both have an edge within a pixel, so a product edge the area
  ends along and the answer redrew a pixel off is not a step while texture the answer added still is; a tile with too
  few such flat pixels, a textured surface, is read on all its rim pixels as the middle half of the differences when it
  lies wholly on one side of 0) at most 40 levels (measured on five clean real answers), so a tint or halo the answer carried past the letters does not leave a letter-shaped edge (clean
  real answers read 9-29); and the removal witness on everything the answer changed in the box
  (`boxAnswerChangedArea`), so an answer that repaints product beside the letters still fails it though that change is
  never written.
- Letters the strokes miss are written when the answer lifted them (`answerLiftedLettering`): a translucent coloured
  caption over a much darker or lighter part of the product (an open door's interior) shows another colour there, so
  the grounding misses a letter wholly over it. On the caption's rows, a pixel the answer changed where its surface
  differs from the one under the found letters by 48 levels or more is lettering when the photo is the found letters'
  colour over that surface (one show-through share, 0.1-0.9, on all three channels, within the found letters' own
  colour spread, capped at 32 levels); a neutral caption is not read. A piece is tied to the caption, since the colour
  test leaves lightness free and a maroon or brown product part on the caption's rows fits it: a piece is no wider and
  no taller than 1.5 glyph heights (the found pieces' median height) and no thicker than 1.5 times the found strokes'
  depth, and only its pixels on a found letter's rows within one glyph height of a found letter along the row are
  lifted, 24 or more of them; when the pieces add up to more than a quarter of the found letters, none is lifted. A thin
  caption-coloured line that starts beside the letters and runs along their rows is therefore not lifted at all
  (review 7). Those letters are written, grown as the found letters are, and left out of the detail check. Residual,
  accepted: a letter-sized thin shape in the caption's colour right beside the caption (a short stroke, a small ring)
  looks like a missed letter by colour, depth and size and can still be lifted, so a bad answer that erased it would
  be written there; it is bounded to one glyph from the caption and to the caption's rows. A product edge or mark the answer erased does not
  carry the caption's cast over the new surface and is not written as lettering (live photo, 2026-12-19: one letter
  over an open door read 75% of its tile's edges lost and the answer was refused).
- A planner's wording "text overlaid (overlayed, superimposed, stamped) on the unit" reads as lettering
  (`removalTargetHead`): live, that wording kept the run off this route. These participles, like main's "printed" and
  "written", end the noun phrase only before a place word ("on", "over", "across"...): before the noun they are
  adjectives, so "the red stamped logo" is a logo and "the big overlaid text" is text. A rejected result is dropped
  like any rejected paid draft; the strokes retry does not run after it, and the repair ladder decides as it does when
  that retry is spent.
- An edit that is dispatched but whose request never goes out (a sibling layer's refusal, a lost target, no allowance
  at the call) releases its booking and the layer goes back to main's strokes retry, unless an earlier draft for the
  layer did go out: then the booking stays (one paid removal per layer, this run and later runs on the photo) and the
  layer ends as after a rejected answer.
- Without consent the run ends as before (strokes retry, then the ladder), and the journal says the lettering covers too
  much of the product to remove on this device and that nothing was sent.

Lettering the device removes cleanly, or lettering that is not on a product, never reaches this route.

## Not changed

Saved Looks and Method runs, the paid retry chip, defaults, caps, prices and what a person consents to.
