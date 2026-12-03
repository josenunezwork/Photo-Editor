# ADR 0183 — Prepare Cleans Plain-Corner Vendor Marks

Status — Accepted. Decided by the planning session under the owner's delegation on 2026-12-02. Amends the hold added in commit c083c0a42 (hold catalogue releases with source marks or overlay text).

`catalogue:prepare` used to hold every photo carrying a corner vendor mark, whether learned from the set or detached in a corner. On the 97-photo shop batch that left 1 photo released, and 90 rows carried the mark finding.

Prepare now erases a corner mark before tone planning and rendering, under three conditions. First, the host exclusion guard (`applyCapabilityExclusionMask`) must accept the mark boxes, padded by 2 px, as sitting on plain backdrop and away from every product-sized component. Second, the photo must carry no overlay text. Third, the cleaned raster must re-inspect with no learned mark, no detached corner mark and no overlay text. The cleaned PNG exists only in memory and in the row's staged evidence. Tone samples, the editor analysis, the render and the presentation mark all read it under its own digest. The row keeps the original file digest, and crop approvals stay keyed by it. A clean adds a non-blocking `vendor-mark-removed` record with the boxes, masked pixel count, guard outcome and cleaned digest. Every other mark row keeps the blocking `vendor-mark-present` or `overlay-text` finding it had, and the evidence now names the guard outcome. A retained release rendered before its source could be cleaned stays held on a partial resume.

On the batch's $0 replay, released photos went from 1 to 56. Of the 58 cleaned rows, 55 released. All 22 rows held only by the mark released. Refused rows stayed held: 15 as touched-product and 3 as not on plain backdrop. The 14 overlay rows that also carry a mark are never offered to the guard, and on those the guard alone would refuse 2 more as touched-product and 1 more as not on plain backdrop. That is the 17 and 4 the planning measurement counted. None of the 16 overlay rows released. Cleaned rows changed 0 pixels outside the guard's grown mask, and every released output re-inspects with no vendor mark. All 39 rows that were not cleaned, including the one photo that already released, kept byte-identical output. Every cleaned and uncleaned row reused its tone-planning analysis in the render pass.

Revisit if a released photo shows a mark residue or a filled corner that covers product detail, or if the exclusion guard changes.

See [the mark guard](../../scripts/catalogue/prepareMarkGuard.ts), [the prepare run](../../scripts/catalogue/run.ts) and [the exclusion guard](../../src/lib/automation/generalImage/methodLocalSubject.ts).

See [ADR 0186](0186-catalogue-corner-vendor-logo-policy.md) for the owner's confirmation, downstream handling and batch scoring.
