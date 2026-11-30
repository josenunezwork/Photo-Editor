# ADR 0180 — Mark Collar Requires Outline Evidence

Status — Accepted. Decided by the planning session under the owner's delegation on 2026-11-29.

The local removal ladder keeps the one-working-pixel mark collar. On labelled product photos, the earlier collar changed zero clean pixels on the grille and the wood door. Across six grille repeats with the collar disabled, touch-up changed 79–1,549 clean pixels and passed 7 of 18 checks. On the wood door, 12 green pixels remained in five of six repeats.

An allowance pixel must match opaque pigment connected to actual writes in the grounded core. The original matte can support it as a bracketed recess, a clipped corner, an isolated tip, or part of a one-pixel strip along a taper. For a strip, every sample needs grounded pigment on the inward side and a different colour on the outward side. One end joins the original outline, while the other ends where that outline steps inward on two successive scanlines. A continuation beyond the collar, including a one-level RGB shading step, vetoes the pixel. The additions cover at most one eighth of the working matte's perimeter. Grounded parts and their one-pixel neighbourhood bound the repair, with a containing product surface eligible as the substrate. Protect-ring takes priority on a gating protected-detail finding. Native Keep rechecks the original scope, protected parts, pixel colour and connection to prior writes on the publication grid.

Offline donor replay exactly reproduces the archived grille and wood-door results, clearing 24 yellow and 12 green pixels with zero clean-pixel changes. In the first outline-rule live run, the grille passed all 18 checks and changed zero clean pixels. The wood door cleared the 12 green pixels in every repeat. Its five collar repairs changed zero clean pixels. The door seam failed the repair-quality check in all six repeats. The first-draft direct donor changed 1,348 clean pixels in repeat 3. Main A has the same first-draft donor path in repeat 2, with 1,266 clean pixels changed. Both drafts were accepted before a repair rung ran.

The first outline rule left the same three opaque orange pixels at (1249, 649), (1249, 650), and (1249, 651) in five blue-door repeats. Each pixel touches a prior mark write. They are the first three samples of a five-pixel strip that ends within the allowance. Their only tangent anchor is more than two pixels away, and the strip lacks both a second bracket and the isolated-tip geometry. The pixels fall within the permitted scope and the pigment ends inside the allowed contour. The repaired mask adds ten pixels against the 32-pixel cap from 262 perimeter edges. The retained replay with the taper rule clears all ten with zero clean writes and reproduces Main A repeat 2 byte for byte.

The taper-rule evaluation used Main A's worker image and matched source pixels, prompts and approvals for six repeats per development case. All 24 trials delivered and were judged with image services off and zero paid calls.

| Case | Checks with taper | Main A checks | Collar used with taper | Clean RGB changes with taper |
| --- | ---: | ---: | ---: | --- |
| Grey grille | 18/18 | 18/18 | 6/6 | Zero in every repeat |
| Blue door | 18/18 | 18/18 | 4/6 | Zero in collar repeats. The first-draft donor changed 671 pixels in repeat 2 and 609 in repeat 4. |
| Wood door | 11/18 | 10/18 | 5/6 | Zero in collar repeats. A model repair changed 1,131 clean pixels in repeat 5. |
| Badge | 18/18 | 18/18 | 0/6 | 664 by the near-white proxy and zero outside the approved area in every repeat, matching Main A |

The three labels' measured edge residues cleared in every repeat. The wood-door seam failed the repair-quality check in all six repeats. Repeat 5 started with the same donor draft and matte as the other five. The model added an edge layer before the collar rung. The resulting draft retained a notch in the keypad bezel and failed product preservation. A later collar attempt was superseded. Fresh held-out agreement remains unverified.

The five original counterexamples write zero pixels in the protected lettering, shaded or antialiased trim, and pinstripe, in preview and at native Keep on both the 2× and 201 × 203 grids. The original pinstripe matte includes a clean gap. The first donor changes that gap by one colour level in 19 preview pixels, 74 native pixels at 2×, and 76 pixels at 201 × 203. The collar does not run on that input.

The 52-case structured-removal replay matches the main routed PNGs byte for byte, with zero exterior RGB or alpha changes. On a 16 MP source photograph with a planted taper, native Keep clears the entire mark with zero exterior RGB or alpha changes.

An ungrounded feature can still share exactly the pigment and outline evidence of a missed recess or taper. A constructed four-pixel recess writes four pixels in preview, 16 at 2× native Keep and eight on the 201 × 203 native grid. A product feature with the blue-door strip's exact evidence would allow the three extra working pixels admitted by the taper rule, subject to native scope, colour and connectivity checks. The labelled development photos establish no prevalence estimate for either configuration.

Revisit the allowance when a fresh labelled product photo shows a reproduced write into clean product or a clearer way to distinguish a same-colour insert from a missed outline. Recheck recovery and clean-product writes on both photo sets, protected pixels at preview and native Keep, and every family in the structured-removal replay.

See [collar measurement](../../src/lib/automation/generalImage/markCollarRepair.ts), [repair ordering](../../src/lib/automation/generalImage/layerProgramRepair.ts), and [ADR 0179](0179-engine-v3-unified-layer-program.md).
