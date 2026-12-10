# ADR 0253 — Draft ADR bannerprint: seller banners are removed only as a targeted step that keeps the product's print

Status: draft (lane sellerbanner, 2026-12-09). Amends the draft ADR catnb3 (what the class cascade's paid clean plate
asks for) and the class cascade's acceptance (ADR 0196).

## Context

Many catalogue photos carry a seller banner: bold italic red lettering, about 56–65% opaque with a soft drop shadow
("Custom Colors Available", a diagonal "CUSTOM"), composited across the product and the backdrop. It is overlay
artwork, not the product. Under it sit parts of the product that are print: door number plates, "OUTGOING MAIL",
mail labels, locks. The owner, asked whether to keep or remove these banners, said "remove if that's better".

Measured on four generated demo photos with a numbered plate and a two-line label under a replica banner
(bannerkeep receipts): the catalogue's local stage erased or garbled that print in 4 of 4; the paid plate with today's
brief erased it in 6 of 8 replies; the same request with one clause asking to keep the print beneath kept it in 12 of
12 (one 11 px line gained an invented "/" or "," in 3 of 3 on the largest banner).

## Decision

1. A seller banner is an overlay. The catalogue removes it only as its own targeted step (`catalogue:fix
   --class-cascade`, on registered artwork), never as a side effect of removing something else. Untargeted banner text
   in Ask and the engine is left alone; that guard (q6-printkeep) is separate work and is unchanged here.
2. Product print is never removed. When the fitted ink is see-through (transmittance above 0.12, the feasibility
   classifier's own line), every clean-plate request, the Nano Banana 3 hard mask and the 2.1 envelope alike, adds:
   "and the product's own printed labels, numbers and plates that show through the marking left intact". Beside a
   same-photo hardware reference the shorter "the product's own print beneath the marking" keeps both asks inside the
   prompt's 480-character limit. Opaque ink keeps today's request and today's `needs-clean-source` hold. Nothing else
   in what is sent changes: the same crop, mask, model, route and size; the hold grows by the clause's prompt bytes
   (about $0.0003).
3. A removal must show the print survived (`scripts/catalogue/throughInkPrint.ts`). Under the banner's ink footprint the
   source is unmixed with the fitted ink colour and opacity; pixels with strong contrast in the unmixed product (and on
   log luma, so the banner's own shadow is not read as print) are the product's print. Every draft, from the sibling,
   local or paid stage, must keep those pixels near their unmixed luma (brighter allowed by up to the banner's shadow)
   with at least half of their edge, and must add no new ink under or beside the letters. Beside the letters (the gaps
   of open lettering, inside the removal's permission) the product is seen directly, so its print there is read from
   the source and checked the same way. A draft may also not lose print in one connected run of more than 40 px (an
   erased digit), whatever share of the rest it kept. A draft that fails is refused
   as `product-print-changed` ("The removal changed the product's own print."), is never written, and the photo is held
   for review with the banner intact, never half removed.
4. A bare surface (fewer than 48 print pixels read under and beside the letters) and opaque ink run no check: those
   photos behave exactly as before. Letters too thin to read through (under 30% of the footprint left after the 3 px
   rim) with no print beside them are not called bare: every draft is refused as `product-print-unreadable` and the
   photo is held with the banner intact.

Review fixes (same lane, 2026-12-10): the first version read print only under the ink after the rim, so 6 px letters
returned "no print" and skipped the check, and print erased only in the gaps between letters passed. Both are closed
by the beside-the-letters read, the lost-run limit and the unreadable hold above. The offline review pilot
(`generatedCleanPlateCli.ts`) deliberately keeps its earlier request and publishes nothing, so it gets neither the
clause nor the check.

## Not changed

- What leaves the device, spend caps, consent and the spend ledger.
- Prepare still holds overlay rows; the catalogue's default run (without `--class-cascade`) is untouched.
- The hard-mask routing. The brief proposed not counting print under the footprint as a touching neighbour; on the four
  scenes the pieces that send the plate to the envelope are open letter counters and product edges, none within 8 px of
  through-ink print, so that rule would change nothing. Routing for stacked-text marks needs its own change in
  `geminiHardMaskNeighbours`.
- The shop-ready rubric. It refuses the truth itself on all four scenes (interior cloud, hardware and labels, and on
  some edge continuity and seams), so no banner photo completes yet: a plate that keeps the print is held for review
  instead of published. Making the rubric accept print under the footprint is a follow-up.

## Evidence ($0, offline)

The check on every saved bannerkeep draft: truth kept 4 of 4; shipped-brief replies refused on the 6 that erased the
print and kept on the 2 that kept it; preserve-clause replies kept 12 of 12; local drafts refused 4 of 4. The invented
punctuation sits in a gap between letters with no measurable added ink, so the check does not see it. On the 16 catnb3
scenes (no print under the mark) every request is byte-identical apart from the clause on see-through ink, and the
catalogue's own check accepts the same 8 truth replies as before; one of them (thin lettering, already refused by the
rubric) is now held as `product-print-unreadable` without a review draft. Kept replies lose runs of at most 29 px;
erasures and fades lose 77 px or more.

## Evidence (live, $0.41 of a $1.00 cap)

The four scenes twice through `tryCleanPlate` on the real route (all took the 2.1 envelope with a same-photo reference,
so the short clause): print kept by eye on 6 of 8. On the largest banner the plate and label faded in both replies;
the check refused both as `product-print-changed`, and it kept the other six. No plate was accepted, because the rubric
still refuses these scenes (see above), so no result that changed print was published.
