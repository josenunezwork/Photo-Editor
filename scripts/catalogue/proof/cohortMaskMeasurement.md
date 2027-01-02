# Cohort-mask measurement

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

**Verdict.** Keep the cohort mask experimental for batch removal. Under
the native visual review, zero of the 275 development photos produced a
shop-ready export in either arm. The cohort mask improves the drafts and
produced 170 machine accepts after the export guards.

## Pre-mortem

| Failure | Check required before interpreting results |
| --- | --- |
| Ordinary photos change quietly | The catalogue flag is explicit and the default saved-look and role-program entry points have frozen digests. Run both 30-image tests and verify refused exports against the original file bytes. |
| Offline replay misses the real route | Reuse the local engine competition and the saved source rasters for 02, 04 and 39. Count substitutions, worker calls and native replays on the path, and compare against the saved drafts separately. |
| Guards disable ordinary edits | Report registration refusals, hard-check failures and final acceptance separately, with denominators. Run the 52-case census and treat a guard with zero hits as unexercised. |
| Touching print or a native rounding edge gets overwritten | Require the prior textured controls to reach atlas substitution and measured removal with zero protected edits, and independently compare plant clean-exterior and mask-exterior writes. Native replay here covers batch export pixels. |
| Improvements cancel each other | Measure ordinary grounding, registration-only, fitted support and oracle support on the same source and competition. Report signed paired gain for each artwork. |
| A prediction becomes a gate | Freeze the existing acceptance and truth metrics. Compute share captured only when the oracle improves on ordinary grounding. Count a missing draft as the unchanged input for truth error. |
| Visual order or a model vote hides a defect | Use no model judge. Quantify planted truth directly, view native catalogue outputs and six unscaled crops, and deduplicate byte-identical rasters. Keep quality judgments separate from the automatic acceptance test. |
| Noise overwhelms the effect | Ground and run offline against the same local worker and source rasters. Keep the randomized JPEG perturbations hidden from the remover. No paid or live benchmark is authorized. |
| Candidate work adds latency or exceeds the worker cap | Capture per-arm elapsed time and packed lengths. The prior textured controls measured 30,830 of 32,768 characters, leaving 1,938. This lane will measure incremental time on the catalogue and plants before making a recommendation. |
| Evidence is lost | Commit this protocol first and the paired results, catalogue and pending checks in order. Lead the handoff with the verdict. |
| A scan opens reserved imagery | Use the exact Mailboxes development directory plus explicit previous development receipts and dedicated replay folders. Reject supplied and resolved paths containing the reserved terms before file access. |
| A green guard bypasses the cohort removal path | Report the existing textured controls' substitution, worker, candidate-audit and native replay counts. Record observed cohort substitutions on plants and catalogue. The generic guard census is independent evidence about default routing. |

## Worker timeout

The ordinary arm uses the engine sources at main ancestor `40bf5141d`,
with the cohort support unset on lane base `934e12a89`. The current main
tip `eacd3cdfb` has newer engine changes and is outside this replay. The
plant, saved-draft and full catalogue comparisons use the same local
toolkit worker and default grounding for the ordinary arm.

The fully provisioned local worker at `04fab6e4efb6` reached the
300-second rehearsal deadline on the first diagonal plant. It exited with
`TimeoutError` before producing any scored arm. Preparation had registered
all 24 independently planted artworks. Each artwork uses disjoint sets of 32
donor and 32 removal-estimate scenes and 12 distinct clean source hashes.

On the instrumented retry, the ordinary arm returned two donor candidates in
6.76 s and 6.53 s and two LaMa candidates in 189.09 s and 191.22 s. Its
worker calls took 393.60 s in total. The ordinary draft is retained locally
under `.tmp/p32measure/plants-diagnostic/` with PNG SHA-256
`f59562891207093c9e5ffa3f9318db54b3d4ef24b9ab18513ece6c825ad5bbdb`.
The diagnostic stopped during the registration-only arm and supplies no
paired quality result. The proof can extend the diagnostic deadline and log
worker calls with a digest of the request. The catalogue entry point keeps
its original deadline. The local toolkit worker `fddb1fa12abc` is a separate
measurement configuration without LaMa.

## Planted mask support

This is a pixel census of all 24 masks before removal. Precision and recall
use nonzero planted 8-bit ink or shadow on the native grid. Union uses either
component. Both sets use the same registered geometry.

| Artwork | Mask | Component | Intersection | Predicted | True | Precision | Recall |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Diagonal CUSTOM | Registration only | Ink / union | 934,312 | 934,984 | 976,427 | 99.93% | 95.69% |
| Diagonal CUSTOM | Fitted | Ink / union | 976,209 | 1,029,262 | 976,427 | 94.85% | 99.98% |
| Custom Colors Available | Registration only | Ink | 492,816 | 493,593 | 528,617 | 99.84% | 93.23% |
| Custom Colors Available | Fitted | Ink | 528,341 | 596,493 | 528,617 | 88.57% | 99.95% |
| Custom Colors Available | Registration only | Shadow | 607,845 | 609,191 | 761,628 | 99.78% | 79.81% |
| Custom Colors Available | Fitted | Shadow | 700,853 | 721,753 | 761,628 | 97.10% | 92.02% |
| Custom Colors Available | Registration only | Union | 838,389 | 838,505 | 848,942 | 99.99% | 98.76% |
| Custom Colors Available | Fitted | Union | 848,720 | 859,281 | 848,942 | 98.77% | 99.97% |

The diagonal plants have no shadow support. The fitted masks include 53,053
diagonal pixels and 10,561 stacked pixels outside the oracle union. These
are potentially writable pixels. The clean-exterior score measures actual
draft writes only where the marked and clean JPEGs agree and the planted
ink and shadow are both zero.

On the first completed plant, the ordinary toolkit draft and the LaMa-enabled
ordinary draft had the same PNG digest. The toolkit ordinary, fitted-cohort
and exact arms scored 11.7708, 2.1779 and 2.1829 ink MAE respectively.
The cohort arm changed 7 of the 879,320 known clean-exterior pixels, versus
25,005 for ordinary grounding and 0 for the oracle. The seven were one pixel
outside the true support and were admitted only by the fitted expansion.
Some changes were large. One pixel changed from RGB (203, 173, 77) to
(255, 255, 255) despite a fitted matte value of 5/255. The engine consumes the
binary support and keeps its own exterior exact. This case shows why that
audit cannot establish exact exterior preservation against independent truth.

### Diagonal CUSTOM draft replay

All 12 plants produced a draft in each arm with the local toolkit worker.
The fitted mask captured **121.06%** of the exact-support arm's reduction in
ink MAE against ordinary grounding. The exact-support arm scored 5.41 and
the fitted arm scored 1.89. The wider mask can edit JPEG spill and the
competition can select a different winner, so the physical-support oracle
does not bound the replay's loss.

| Grounding | Ink MAE | Ghost | Writes outside physical truth | Writes in known clean exterior |
| --- | ---: | ---: | ---: | ---: |
| Ordinary | 22.16576 | 0.35246 | 890,706 | 689,960 |
| Registration only | 6.50418 | 0.25774 | 665 | 3 |
| Fitted cohort | 1.88510 | 0.18423 | 52,016 | 571 |
| Oracle ink and shadow | 5.41285 | 0.21886 | 0 | 0 |

There are 10,571,733 known clean-exterior pixels in this comparison. The
fitted arm's 27 audited candidates had zero writes outside its supplied
mask. Its draft changes at the 571 independently known clean pixels fail
exact clean-exterior preservation.

## Per-photo timeout recovery

The original timeout ended the shared replay without a receipt for the row.
The catalogue loop called the same function without handling that exception.
A timed-out local competition now declines that arm
so the batch can continue. The one-second control reproduced the timeout on
each of the four arms of the same plant. Catching the timeout alone allowed
3, 5, 5 and 5 worker requests before those arms declined. With deadline
checks around each worker call, each arm made exactly one request, declined
without an eligible draft and retained the input raster exactly. The in-flight
worker call can finish after the deadline. In that case the batch waits for
its response before declining and starts no further calls for that arm.
Control receipt (`cohortMaskDeadlineMeasurement.json`)

### Custom Colors Available draft replay

All 12 stacked plants produced a draft in each arm. The fitted mask captured
**99.9986%** of the physical-oracle gain in loss, the per-photo mean of ink
and exposed-shadow MAE. Registration alone had slightly lower exposed-shadow
error than the wider fit in this family.

| Grounding | Ink MAE | Exposed-shadow MAE | Ghost | Writes outside physical truth | Writes in known clean exterior |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 24.45861 | 23.07753 | 0.56305 | 280,329 | 240,617 |
| Registration only | 7.79374 | 6.26498 | 0.40780 | 93 | 5 |
| Fitted cohort | 7.75345 | 6.40377 | 0.40800 | 8,476 | 824 |
| Oracle ink and shadow | 7.76361 | 6.39314 | 0.40786 | 0 | 0 |

There are 11,033,669 independently known clean-exterior pixels in this
comparison. Across both artworks the fitted arm made 24 atlas substitutions
and audited 58 preview and 58 native candidates with zero writes outside
the supplied masks. It changed **1,395** known clean-exterior pixels in the
selected drafts. All four arms preserved alpha on all 24 plants.

The cumulative fitted-arm worker replay time was 1,114.91 s across 24
plants, about 46.45 s per attempted arm under this shared load. The ordinary
arm averaged 50.92 s. These are separate attempts. Routing to a fitted
fallback after an ordinary refusal adds the fitted attempt's time. The
stacked replay packed up to 30,829 characters, leaving 1,939. The timeout
control packed 30,830. The per-plant and per-arm receipt is in git history: `git show deed7450f1:scripts/catalogue/proof/cohortMaskPlantMeasurements.json`

## Saved drafts 02, 04 and 39

The three exact source rasters matched their stored source digests. All were
1,000 × 1,000. Each toolkit replay made an ordinary draft and a fitted-mask
draft. All three cohort arms substituted their mask and reached measured
removal. I compared the four whole images and six native crops for each.
The native images, four-way overviews and crop sheets are under
`.tmp/p32measure/saved-review/`.

| Photo | Ordinary vs input | Cohort vs input | Cohort vs ordinary | Cohort vs stored draft |
| --- | --- | --- | --- | --- |
| 02 | Worse | Better | Better | Better |
| 04 | Worse | Worse | Better | Worse |
| 39 | Better | Better | Same visually | Same visually |

- **02.** Ordinary donor fill replaced the locks, number plates and horizontal
  trim with white bands and repeating streaks. The cohort draft kept those
  details and removed the stacked lettering. The stored draft kept the
  hardware and showed stronger scalloped outlines on the cabinet faces.
- **04.** Ordinary ring fill replaced most of the unit's middle with a flat
  pale block and softened the reference caption. The narrower cohort fill
  preserved more of the unit and caption, but painted white letter shapes
  over dark doors, trim and hardware. Both replays were worse than keeping
  the original for this photo. The stored draft preserved the unit and left
  a faint outline on white.
- **39.** Both replays lowered the diagonal lettering to a faint outline and
  kept the cabinet seams and hardware. Small residuals near the slot and
  on white were also visible in the stored draft.

The ordinary and cohort engine hard checks passed on all six replay drafts,
including the collateral writes in 02 and 04. The engine hard-check verdict
and this visual review are separate from the catalogue's per-photo acceptance
test. Source-bound replay receipt (`cohortMaskSavedMeasurements.json`)

## Real catalogue

Preparation bound 794 files in the named Mailboxes directory to the census.
All 275 red-artwork photos registered across six artwork labels. The
largest aligned placements contain 80 diagonal and 50 stacked photos.
All 275 labelled originals are 1,000 × 1,000. The real comparison uses
those exact native dimensions.
The preparation took 192.02 s, including 139.30 s of per-photo mask fitting.
The 24 review cases per artwork were fixed from the census and earlier
review sample before their new draft comparisons.
Catalogue plan and sample (`cohortMaskCataloguePlan.json`)

The serial entry point produced six ordinary draft receipts. The first three
completed attempts took 53.92, 55.39 and 83.52 s under the shared load. The
remaining comparison uses three independent worker partitions against a
byte-identical copy of the prepared plan and its masks. Both entry points
call the same row replay, native validation and publication helpers. The
first overlapping draft matched its serial PNG digest and every recorded
outcome field apart from elapsed time.

A snapshot of the first 12 completed ordinary rows passed through the
same native validator in a separate output directory. All 12 were refused
because their draft changed pixels outside the fitted footprint. This
is a partial catalogue result. The production output directory had not
entered validation at this point.

### Ordinary-draft visual snapshot

I compared the whole-image overviews and six unscaled crops for the first
ten available cases from the fixed review list. This snapshot covers the
ordinary draft against the original. The paired cohort review is pending.
Each artwork had one better and four worse ordinary drafts in this subset.

| Catalogue case suffix | Artwork | Ordinary vs input | Visible cause or detail |
| --- | --- | --- | --- |
| 0083 | Diagonal | Worse | A white-to-gray fill erased most of the cabinet, labels and slots. A pale diagonal remained. |
| 0046 | Diagonal | Worse | A rectangular patch erased locks and door numbers and stretched vertical trim into repeated stripes. |
| 0135 | Diagonal | Better | Mark largely removed with door seams, labels and hardware visible. Faint residue remains. |
| 0155 | Diagonal | Worse | White fill erased almost the entire tan cabinet middle, including plates and dark openings. |
| 0005 | Diagonal | Worse | A pale slab replaced the dark unit's middle, with gray letter ghosts and missing caption detail. |
| 0106 | Stacked | Worse | A horizontal patch cut through the cabinet and copied the wrong plate and door trim into the edited area. |
| 0086 | Stacked | Worse | White fragments and copied plate and trim details broke the numbered doors. |
| 0089 | Stacked | Worse | Raised letter outlines remained, with mismatched trim and pale blotches across the doors. |
| 0012 | Stacked | Better | Mark substantially reduced on a plain rear panel. Small seams and faint glyph outlines remain. |
| 0027 | Stacked | Worse | Bright blocks and broken seams removed plate and hardware detail across the central doors. |

The snapshot sheets are under `.tmp/p32measure/catalogue-main-review/`.

### Ordinary review on the 48 fixed cases

The whole-image overviews and six unscaled crops per photo are under
`.tmp/p32measure/ordinary-full-review/`. A draft ranks worse when it hides
or invents a product feature, even if it removes more of the lettering.
A better draft can still show a seam or residual lettering at 1:1.

| Artwork | Better | Same | Worse |
| --- | ---: | ---: | ---: |
| Diagonal | 11 | 0 | 13 |
| Stacked | 2 | 0 | 22 |

| Artwork | Case suffix | Why the ordinary draft is worse than the input |
| --- | --- | --- |
| Diagonal | 0180 | Pale fill erased the dark cabinet face, locks, numbers and seams. Gray letters remained. |
| Diagonal | 0083 | A pale gradient erased the cabinet body, labels and slots. |
| Diagonal | 0486 | A pale slab erased dark doors and trim. Gray lettering remained. |
| Diagonal | 0046 | A rectangular patch erased locks and door numbers and repeated vertical trim. |
| Diagonal | 0745 | White dotted fill erased most of a black cabinet and clipped the caption. |
| Diagonal | 0313 | A gray slab obscured the dark cabinet middle, shelves and locks. Gray letters remained. |
| Diagonal | 0689 | Pale fill obscured dark doors and hardware. The letter shapes remained. |
| Diagonal | 0507 | Pale fill erased number plates, locks and a dark cavity. Gray lettering remained. |
| Diagonal | 0155 | White fill erased the tan cabinet middle, plates and dark openings. |
| Diagonal | 0206 | White dotted donor fill erased the shape of the cabinet face. |
| Diagonal | 0518 | Repeated donor stripes cut across labels and hardware. |
| Diagonal | 0005 | Pale fill obscured the dark cabinet center and caption. Gray letters remained. |
| Diagonal | 0787 | Pale fill erased numbered silver doors and the pocket opening. |
| Stacked | 0131 | A copied panel crossed several seams and obscured locks and trim. |
| Stacked | 0239 | A copied panel erased the mail slot, labels and door seams. |
| Stacked | 0534 | Embossed lettering replaced numbered plates and cut the horizontal seams. |
| Stacked | 0291 | Blotted lettering covered the lock faces and removed numbers and door edges. |
| Stacked | 0756 | Ghost lettering and fill obscured parcel labels, locks and trim. |
| Stacked | 0106 | A horizontal patch replaced the plate and outgoing slot with copied hardware. |
| Stacked | 0086 | White fragments and repeated trim broke the numbered doors. |
| Stacked | 0222 | Pale fill displaced numbers and locks and erased the outgoing slot. |
| Stacked | 0089 | Raised letter outlines, pale blotches and mismatched trim obscured door detail. |
| Stacked | 0730 | Fill erased numbers and hardware and left pale letter silhouettes. |
| Stacked | 0697 | Relief lettering remained prominent and interrupted long panel seams. |
| Stacked | 0163 | Flat gray erased the mail slot, plate numbers and lock faces. |
| Stacked | 0156 | Raised glyphs covered the parcel number and cut door borders and seams. |
| Stacked | 0473 | A copied panel replaced the number 6 and outgoing mail slot with parcel trim. |
| Stacked | 0640 | A new horizontal frame cut across the side of the enclosure. |
| Stacked | 0589 | Embossed lettering remained legible and cut the vertical trim. |
| Stacked | 0615 | Flat raised glyphs erased the number 4 and the US Mail plate. |
| Stacked | 0605 | Disconnected trim and scattered rivets replaced parcel labels and borders. |
| Stacked | 0027 | Bright blocks and broken seams erased plate and hardware detail across the central doors. |
| Stacked | 0173 | A pale block erased a parcel number and lock and broke the door borders. |
| Stacked | 0499 | Opaque glyph fills erased the 4P label and made door rails discontinuous. |
| Stacked | 0231 | Light letter-shaped patches covered parcel labels, locks and rail joints. |

One catalogue partition's toolkit process exited with code 137 after ten
completed rows. Its retry required matching plan and worker digests, checked
that each retained draft matched its recorded route, and scheduled the other
81 rows only. The first ten new rows completed. The failed process did not
retain its packing maximum, so the merged worker receipt records the count
of rows whose packing was not observed.

### Ten paired catalogue rows

On the ten already reviewed rows, the original acceptance test passed **0/10**
ordinary drafts and **7/10** cohort drafts. The paired review used the three
whole-image overviews and the six unscaled crops from their native rasters.

| Artwork (five each) | Ordinary vs input, better / same / worse | Cohort vs input | Cohort vs ordinary | Ordinary accepts | Cohort accepts before / after guard |
| --- | --- | --- | --- | ---: | ---: |
| Diagonal | 1 / 0 / 4 | 4 / 0 / 1 | 4 / 1 / 0 | 0 | 3 / 3 |
| Stacked | 1 / 0 / 4 | 3 / 0 / 2 | 4 / 1 / 0 | 0 | 4 / 3 |

The worse cohort drafts were 0005, where the fallback painted opaque white
lettering across the brown doors, 0086, where gray fill erased door numbers
and edges, and 0089, where donor repair removed detail from numbers and
door trim. The cohort and ordinary drafts were visually comparable on
0135. Both drafts for 0089 left substantial damage. The better cohort
drafts at 0027 and 0106 still show edge chips at 1:1. Both pass the
automatic test.

Case 0086 passed the existing profile checks despite losing product detail.
The new batch export check requires opaque, uniform context around
a ring-fill mask, using the same 8/12/24-pixel sampling and RGB bounds as
the measured removal worker. On the same ten drafts it ran once, for
0086, and refused that draft with `ring-fill-crosses-surface`. The other
six cohort passes and all ordinary decisions stayed the same. Publication
copied the original bytes for 0086 and the three other refusals.

This change can prevent flat fills from crossing rails, product print or
hardware on a textured or multi-surface photo. It leaves measured removal
and the existing residual test in place. It supplies no exact clean-exterior
guarantee on the broader masks. Paired snapshot, guard and publication receipts (`cohortMaskCatalogueSnapshot.json`)

### Catalogue progress and runtime

All six overlapping ordinary drafts later matched the serial run's PNG bytes
and non-timing outcome fields. The focused ring-fill test passed. It covered
a flat surround, an admissible immediate ring beside a distant seam, touching
dark print, and a transparent neighbour.
Serial and sharded draft parity (`cohortMaskCatalogueParity.json`)

At the 153-row ordinary snapshot, 147 rows had drafts and six had local
deadline refusals. Their wall times ranged from 332.24 to 717.17 s.
The existing bundled call can outlive the 300-second competition deadline.
After it returns, the timeout recovery records the refusal and the batch
moves on. These are operational refusals under the measured load and carry
no claim about the missing draft's visual quality.

The ordinary pass completed all 275 rows across partitions of 92, 92 and
91. It produced 266 drafts and nine deadline refusals. The winning
routes were measured removal (49), same-photo donor (96), and ring fill
(121). The observed packing maximum was 30,830 characters, leaving 1,938.

The per-photo validator accepted **0/275 ordinary drafts**. All 266
available drafts changed the native exterior beyond the fitted footprints,
with 16,577,469 changed pixels across the rejected drafts. The other nine
photos had no passing engine candidate after the deadline. The aligned
80 diagonal and 50 stacked placements therefore had zero accepts in the
ordinary arm. All three cohort partitions started, including ten fallback
drafts recovered from the paired sample after verifying their source,
mask and ordinary result bytes.

`npm run typecheck` and `npm run typecheck:scripts` passed. The lane branch
contains no new merges from main and its tracked `src` and `scripts` files
contain no merge-conflict markers.

### Cohort draft validation across all 275 photos

All 275 fallback attempts returned a draft. The ring-surface guard ran on
23 candidates that had passed the residual check and withheld all 23.
The other refusals were 50 native residuals and six double rims. The
validator accepted 196 before visual review, including 170 of the 185
measured-removal winners and 26 of the 35 donor winners. None of the 55
ring-fill winners passed.

Three accepted donor drafts added unrelated content. Cases 0231 and 0499
copied the Mailboxes branding from the source border onto the product.
Case 0787 copied part of the construction caption beside the cabinet and
inserted gray structures across the open door. All three passed the engine's
hard checks and changed zero pixels outside the supplied mask. The per-photo
acceptance test evaluated the target mark without checking whether the
restoration imported unrelated product or caption detail.

| Catalogue group | Photos | Ordinary accepts | Cohort accepts before withholding donors |
| --- | ---: | ---: | ---: |
| All red artwork | 275 | 0 | 196 |
| Aligned diagonal CUSTOM | 80 | 0 | 56 |
| Aligned stacked Custom Colors Available | 50 | 0 | 30 |

All 275 cohort replays reached atlas substitution. They audited 587
preview candidates and the same 587 native candidates, with zero raster
writes outside the supplied mask. The first full export copied 598 file
byte-for-byte originals. The cohort arm took 24.94 s per photo on average
(20.80 s median and 43.88 s at the 90th percentile). The ordinary and
cohort partitions ran under different shared loads. The fallback adds its
own attempt after the ordinary refusal. The observed packing maximum stayed
at 30,830, with ten resumed ordinary rows missing individual size evidence.
Joint publication and per-photo receipt (`cohortMaskCatalogueMeasurements.json`)

### Fixed paired review at native size

I compared all three 1,000 × 1,000 rasters and six unscaled crops per photo
for the 48 fixed cases. Better, same and worse are visual comparisons of
the raw drafts. A better draft can still have a chip, a broken seam or a
readable trace requiring retouching.

| Artwork | Photos | Ordinary vs input | Cohort vs input | Cohort vs ordinary |
| --- | ---: | --- | --- | --- |
| Diagonal CUSTOM | 24 | 11 / 0 / 13 | 19 / 0 / 5 | 13 / 11 / 0 |
| Stacked Custom Colors Available | 24 | 2 / 0 / 22 | 9 / 0 / 15 | 17 / 5 / 2 |

The two losses against ordinary were 0231 and 0499. Both inserted the
Mailboxes logo and obscured numbered doors. Ordinary also damaged those
doors, with no copied logo. The remaining worse outcomes against the input
and their individual causes are in the [48-case review receipt](cohortMaskNativeReview.json).
The native images and crop contact sheets are under `.tmp/p32measure/review/`.

### Donor export change and replay

The local batch validator now requires review of donor drafts that pass
the residual test. The comparison reran validation and publication on the
same 275 source and draft pairs. It withheld the same 26 donor winners that
the previous policy would have exported and copied each original file
byte-for-byte. All 768 other catalogue rows and their decisions matched
exactly. The exported count fell to 170/275 (52/80 aligned diagonal,
16/50 aligned stacked). The raw drafts remain available for inspection.
Before-and-after publication receipt (`cohortMaskDonorPublication.json`)

### Shop-ready export review

I reviewed all 196 originally accepted exports against their inputs in
whole-image pairs. The donor guard keeps 26 of those from export. Of the
remaining 170, 90 had visible defects in the whole-image comparison and I
checked six 1:1 crops for each of the other 80. I withheld any export that
still showed legible lettering, a visible replacement artifact, or altered
product geometry, hardware or labels. Each of the 80 had a visible defect
in the native crops. The strongest drafts retained useful product detail
and still needed retouching at the seams, labels, slots or dark recesses.
This was a single-reviewer development assessment.
Shop-ready review and individual native findings (`cohortMaskCatalogueReadiness.json`)

## Pending checks and reference comparison

The guard census grounded **52/52** replay cases and performed 104 Python
worker evaluations on them. It exited 1 across the full 117-case census
with 14 unexpected controls. Two positive cases resolved without an edit
and 12 worker controls reported exterior writes. Every shared case's
decision and details matched the committed `e68f9b9f3` receipt. That
receipt also had two optional saved T4 runs. The current 117-case census
had 724 predicates, 136 that fired on ordinary inputs, 545 that never
fired and 395 with no evaluations. All three retained targets hit.

The generic census does not run the opt-in batch export policy. The real
catalogue run reached the ring-fill guard 23 times and the donor export
guard 26 times, after the prior checks would have accepted those drafts.
The three saved 02, 04 and 39 replays reached cohort substitution and
measured removal. The 24 fitted plants reached the same path and audited
58 candidates at preview and native size.

The no-flag role program matched all 30 frozen digests in 73.31 s. The
no-flag saved-look test reached its 180 s deadline in the combined run
and again in isolation. With a 600 s deadline in a temporary copy of
the baseline test, the same assertions matched all 30 frozen digests in
298.23 s. That copy changed only the deadline and was removed. The tracked
test still uses 180 s. The two focused test files passed all six tests.
The checks used Python 3.11.12 and NumPy 1.26.4 in isolated mode.

Chromium rendered the 213-entry contact sheet at 1,440 × 900. Keyboard
navigation opened each sampled artwork's 1,000 × 1,000 draft, and a mouse
click opened each 656 × 720 six-crop sheet. I saw the restored diagonal
shelves with chipped trims and the stacked donor's duplicate parcel
assembly. The sheet's export column records the first export before the
donor guard. The private Vite server stopped after the check.
Census, no-flag and browser receipts (`cohortMaskChecks.json`)
