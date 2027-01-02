# Real catalogue text removal

The trial script, `cohortTextRealProof.py`, is in git history. Read it with `git show 3460a750a6:scripts/catalogue/proof/cohortTextRealProof.py`.

**Keep this experimental.** The final route produced **zero shop-ready edits out of 275 red-artwork originals** and abstained on all 275. It preserved the branded inputs on the eleven stacked photos where the prior output looked worse. All three saved single-photo engine drafts were cleaner than the copied inputs. The independent plants show the fitter can recover known optics and also expose a remaining exterior-pixel defect.

## Pre-mortem

| Failure | Prevention or detection |
| --- | --- |
| A repair quietly changes unrelated photos. | The fit remains behind the existing text opt-in and needs a matched cohort. The saved CLI and both 30/30 digests catch changes to the default route. |
| A self-model test misses the raised lettering seen in real files. | Exercise the same fit on development catalogue originals and the saved 02, 04 and 39 source rasters. Freeze different plant and removal estimates, vary geometry and opacity before final resize and 4:2:0 encoding, and score against a separately encoded clean counterpart. |
| The abstention guard suppresses ordinary results. | Record every reason and fit invocation across all 275 red-artwork inputs and the saved originals. The 52 existing engine replays have zero calls to this catalogue CLI path by construction. |
| A broadened fit writes adjacent red product print or changes untouched pixels. | Explicit support and neighbour tests assert zero protected writes at both existing native scales and count entries into the new fit. For this CLI there is one native write and no preview or Keep. |
| A joint result hides the cost of a parameter. | Measure geometry, point spread, opacity, shadow and chroma in stages against the same input and record when the validation score worsens. |
| An expected score becomes a pass bar. | Report relative truth error and exposure of visible defects on fixed pairs. The acceptance rule uses measured residual evidence and does not depend on a forecast of improvement. |
| Model judging hides a known error. | No model calls. Review the artefacts at 1:1 and keep the deterministic pixel comparisons and accept/abstain receipts. |
| Rubric noise hides the effect. | Native-pixel arithmetic on fixed offline inputs replaces live scoring. No detection threshold from a live rubric is used. |
| Latency or worker size makes the result unusable. | Bound the per-crop search and measure its added time on the opt-in. Added worker payload is zero. |
| The verdict becomes detached from the work. | Commit the report and compact receipts with the code and put the verdict above the pre-mortem. |
| Enumeration reaches reserved photos. | Only open explicitly named development roots and archive files. Reject raw and resolved paths containing `holdout` or `heldout` before use. |
| A green guard avoids the changed fit. | Assert and report actual calls to the native fit on both red-print cells and the saved inputs. |
| A texture or product seam correlates with text by chance. | Fit with spatially disjoint edge-validation pixels, use robust evidence and validate visible signed outlines and interiors before writing. If the best fit is ambiguous, preserve the source bytes and record the reason. |

## How the comparison works

The estimate uses one shared glyph, ink colour and knockout shadow for each artwork. The photo fit samples paired differences along glyph and shadow normals and estimates the substrate from the nearer two-sided, low-contrast bracket. It sets aside spatial blocks before optimising. The loss uses robust paired gradient differences and a smaller absolute term on stroke interiors. The inversion solves for luminance and two opponent chroma components using distinct spread and a chroma phase relative to luma. In the local constant-substrate approximation, filtering the three terms of the knockout transmission reproduces the filtered overlay. The fit keeps shadow strength positive and bounds opacity, effective ink colour and registration near the cohort estimate.

Acceptance checks the unseen blocks, the signed glyph gradient and interior residual, and local residual strength. Then it checks those patterns again in the rounded output after protecting weak, ink-coloured print next to the mark. Copying on abstention preserves the original file bytes. Each receipt also resets one fitted parameter group at a time and measures the change on the same validation pixels. This conditional change measures the effect of that group in the fitted model. Different parameter groups can explain part of the same residual.

A positive absolute luma residual means the rendered pixel is lighter than the local unmarked bracket predicts. A negative template-aligned residual means the resulting gradient has reversed the expected overlay direction. The bracket is uncertain on complex product geometry. The report records these measures separately from inspection. JPEG headers describe only the final encoding and cannot identify which resize or prior JPEG generation created the real photo. In the plants the resize order and encoding are known.

The first pass reached all 275 red-artwork originals, accepted five clipped-diagonal photos, and abstained on 270. In full diagonal the median validation loss fell from 7.43 to 3.17 after fitting. Removing the chroma correction raised the median fitted loss by 3.35 units. The stacked median fell from 4.47 to 3.18, with chroma accounting for a median 0.77-unit increase when removed. That pass exposed a numerical problem. The optimiser's relative finite differences could vanish in the float32 sampler near zero displacement. The corrected sampler uses absolute parameter steps. It also fits bounded ink colour corrections and evaluates the black multiply shadow's shape in luma, since a substrate colour seam and JPEG chroma fringe can have opposing signs there.

## Independently perturbed plants

Eight plants use four clean development products. The planting and removal estimates come from disjoint groups of up to 32 independent marked scenes per artwork. The compositor draws subpixel shifts and scales between .97 and 1.03, uses an independent Gaussian spread and opacity, composites at a resized master size, and downsamples before encoding both the clean and marked images as JPEG 4:2:0. Each fit receives the marked raster and the removal estimate. Plant parameters are published only for comparison.

The table shows the optical fit before the final two-sided rim check.

| Artwork | Old → fitted delivery | Ink MAE | Shadow MAE | Residual ghost ratio |
| --- | ---: | ---: | ---: | ---: |
| Diagonal CUSTOM | 3/4 → 3/4 | 26.84 → 24.21 | — | .737 → .401 |
| Custom Colors Available | 4/4 → 3/4 | 6.78 → 18.49 | 2.28 → 8.40 | .433 → .543 |

MAE is in 8-bit RGB levels and includes unchanged copies on abstention. Among the three edits both routes deliver in each family, diagonal ink error fell from 8.44 to 4.94 and stacked ink error fell from 7.26 to 4.51. The rejected stacked plant raises the aggregate stacked ink error. Its old ink MAE was 5.35 and the unchanged copy scores 60.42. The retained diagonal rejection is common to both routes. Geometry, luma spread, opacity and shadow strength alone delivered no plant under the residual gate. Adding chroma spread and phase delivered one stacked plant. The effective ink colour correction contributed to admissibility on the remaining five.

Every plant kept its pixels outside the fitted write footprint byte-exact. The delivered edits changed 10,180 diagonal and 2,309 stacked pixels outside the resized alpha masks, which exclude JPEG chroma spill and quantisation changes. Restricting that comparison to places where the marked and clean JPEGs agree still gives 230 diagonal and 288 stacked changes. The fitted-footprint check and the known-clean exterior check establish different guarantees. The latter did not pass.

Pinned main `40bf5141d` delivered all eight drafts with its classical grounding and removal competition. The offline worker declined 16 neural-source requests before execution. On the identical diagonal plants, main scored 11.09 ink MAE and .109 ghost. On the stacked plants it scored 16.27 ink MAE, 15.16 shadow MAE and .980 ghost. Main changed 225,644 pixels outside the diagonal alpha masks and 32,100 outside stacked alpha masks. The completed fitted stage reduced shadow error and ghost versus main on stacked plants. Main had lower ink error on both families at batch level, including the cost of abstention.

## Diagnosis on original photographs

The earlier diagonal inversion left a pronounced reversed colour edge. Its median red-chroma edge projection was −23.60 levels and its luma projection was +7.80. The old stacked inversion had a weaker cohort median luma reversal of −3.48. The eleven previously rejected stacked views had a much stronger reversal of −8.76 to −16.00. Their exposed shadow samples remained 7.97 to 15.18 luma levels below the estimated substrate. At 1:1 the exposed dark remainder sits next to an overly lifted glyph rim, producing the bright relief effect. Dark and bright samples can average down even when the outline remains legible.

| Previous worse photo, SHA prefix | Luma edge projection | Outer shadow luma residual | Biggest conditional increases when a correction is removed |
| --- | ---: | ---: | --- |
| `2a8dd85661` | −14.03 | −8.51 | Chroma spread and phase, effective ink colour, then placement |
| `361d051c9d` | −13.83 | −10.75 | Chroma optics and ink colour, then placement and shadow strength |
| `5af36a6cc6` | −14.73 | −10.91 | Chroma optics and shadow strength |
| `5e8cbf3bd8` | −8.76 | −11.00 | Opacity, followed by chroma optics and shadow strength |
| `6f2c2f239c` | −12.14 | −9.73 | Shadow strength, followed by ink colour |
| `6f4d7b901c` | −13.49 | −13.56 | Chroma optics and ink colour, then shadow strength and placement |
| `93f1796cfc` | −13.38 | −7.97 | Opacity, then chroma optics and placement |
| `ce08c2fe86` | −14.79 | −9.29 | Opacity, then chroma optics and placement |
| `dae77163ea` | −15.32 | −12.93 | Chroma optics, ink colour and shadow strength |
| `ee3c42479b` | −16.00 | −15.18 | Chroma optics, ink colour, placement and shadow strength |
| `f53b475310` | −14.15 | −8.70 | Opacity, then chroma optics and placement |

These conditional comparisons use the corrected fit and do not isolate original camera or vendor parameters. The same sign of black multiply remains supported. The stack median shadow-strength factor is .945. Registration helps the stacked set, with a median +.199/−.106 px translation and a .159-unit conditional loss increase when removed. The full diagonal median translation remains under .01 px in each axis and removing registration changes the validation loss by −.003 units. Chroma optics are the biggest diagonal effect at +3.42 units when removed. Luma prefers sharpening relative to the cohort in both families, with −.55 and −.72 median spread settings, while chroma adds +1.08 and +.75 canonical px of Gaussian spread. In full diagonal, the fitted effective luma ink shift is close to its lower bound at −7.87 levels. That near-bound fit indicates model mismatch or ambiguity in opacity versus ink colour.

All 80 diagonal inputs and 137 of 138 stacked inputs carry 4:4:4 headers with the same 26.78 mean luma quantisation step. That rules out a difference in the final sampling flags or quantisation table as the main explanation for these cases. It is consistent with the prior archived edge measurements of 0.97–1.40 px luma and 3.05–5.62 px chroma transitions after earlier processing. The final bytes cannot resolve the exact order of the prior resize and overlay.

The revised fit brought 118 of 275 originals to native rendering. Its first native gate kept 81. In the review, examples such as `042c44192d94` and `49ed7e32c910` still had readable doubled outlines through the flat light surface. On `abe03092edd8` the pale red stroke interior remained visible. This exposed cancellation of opposite edge residuals in the shape statistic. The additional native check groups samples by substrate tone and glyph coverage, then checks the range of the median residual profile on both sides of the edge. The 11 original worse cases had already abstained before this check.

## Final guard and outcome

All 275 original red-artwork photos reached the fit. The held-apart glyph residual declined 157. The native renderer reached the other 118 and the two-sided rim check declined all 118. The lowest-scoring candidates still had at least 5.4 levels of luma profile swing, and the native crops showed readable rims even on those cases. The final CLI wrote 794 byte-identical original copies, including all 519 unlabelled originals. The 127.06 second run peaked at 799.31 MiB. The preceding lane recorded 74.39 seconds for the same batch in its own run. The fitter adds no packed worker code.

| Identical perturbed JPEGs | Main classical | Prior cohort | Final fitted route |
| --- | --- | --- | --- |
| Diagonal delivery | 4/4 | 3/4 | 3/4 |
| Diagonal ink MAE / ghost | 11.09 / .109 | 26.84 / .737 | 24.21 / .401 |
| Stacked delivery | 4/4 | 4/4 | 2/4 |
| Stacked ink MAE / shadow MAE / ghost | 16.27 / 15.16 / .980 | 6.78 / 2.28 / .433 | 30.20 / 13.42 / .679 |

The final guard declines one extra stacked case. The five delivered plants still change **387 pixels** outside the known alpha support where the clean and marked JPEGs agree. Zero pixels change outside the fitter's own native write masks. The known-clean exterior fails the stricter interpretation of the safety requirement. The disjoint plant and removal scene hashes, per-case truth and ablation scores, per-photo signed residuals, and rejection reasons are in the machine receipt, kept in git history: `git show deed7450f1:scripts/catalogue/proof/cohortTextRealResults.json`.

The selected 24 repeat and 24 new photos per primary artwork all match their inputs exactly in the final exports. For each 48-photo set the result is **0 better / 48 same / 0 worse**. The three archived source rasters also abstain. Compared with their saved drafts this gives **0 better / 0 same / 3 worse**. For 02 the saved edit still has a scalloped luma edge by hardware, while the copy retains all the red lettering and cast shadow. For 04 and 39 the saved edits leave at most a faint mark, while both copies retain the red diagonal. The exact source raster hashes are bound in the receipts.

The new profile guard and the strict exterior failure leave this unsuitable as a replacement for the single-photo engine. The measurements use explicitly named development files. The largest originals in that directory are 1000 × 1000. The large-raster neighbour verification uses a procedural control. The 52 older removal replays have no path into this CLI fitter. Neither proof invoked a model or spent money.

## Native review and controls

The review includes the same 24 photographs and 24 newly selected originals per primary artwork, full-resolution assets, and six native crops per photo. The first visual pass covered both contact-sheet sets and inspected the worst previous failures and the lowest-scoring rejected candidates at 1:1. Chromium at 1440 × 900 checked five representative full-resolution images and their six crops with keyboard scrolling and mouse navigation. The final-copy column used the actual final CLI output for the two catalogue photos and the hash-matched sources for the three archival comparisons. The Vite server and Chromium closed afterwards.

The final focused Python 3.11 run preserves the touching red print in both true-boundary cells and eight deliberately protected pixels in a third cell. All three cells reach the fitted native inverse. A native-sampling regression checks that even a small registered scale change does not introduce another interpolation before fitting. The CLI fixture fits six labelled originals, delivers five, and copies the 1.10× labelled example and the unlabelled file exactly. The scaled example leaves a four-level luma rim and exercises the abstention copy. The previous executable fixture required six deliveries and did not allow the new quality gate to refuse one.

The model is intended for repeated translucent graphics whose alignment, resampling or opacity varies across otherwise distinct product photos. It has the strongest evidence when the underlying tone continues across a letter edge. Discontinuities such as cabinet seams and open cavities make that assumption less reliable.

Final verification passed both typechecks and **401 tests in 46 files** with the catalogue and marketplace suites at two workers. Both **30/30** default-route digest tests and the legacy no-flag byte check passed. A direct source-to-output file comparison verified all 794 image files byte-for-byte. The final review gallery reuses the measured native crop coordinates and links to the actual CLI copies. The lane retained the per-photo receipts, the two review sets, the independent truth bank, and the 1440 × 900 browser captures in its worktree.
