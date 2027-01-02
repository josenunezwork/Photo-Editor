# Catalogue text cohort qualification

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

**Keep this behind the catalogue opt-in.** It wrote candidates for **274 of 275** red-artwork photos. On eight frozen vendor-JPEG plants, independent estimates recovered four diagonal and four stacked examples. The original catalogue photos were harder. T3, T4 and T5 each had a visibly cleaner saved engine draft, and the contact sheets show bright embossed lettering on some stacked products.

## Pre-mortem

| Failure | Check designed before the catalogue run | Result |
| --- | --- | --- |
| Existing catalogue outputs change | Route only with explicit census and label flags. Compare saved CLI, saved-look and role-program digests. | Existing CLI digests and both 30/30 sets matched. The 519 unlabelled originals copied byte-for-byte. |
| Synthetic replay hides a real artwork failure | Bind each saved draft to its live source raster and refit without that source or product before comparing. | T3, T4 and T5 all reached inversion. Their real residuals were worse than the saved drafts. |
| The guard disables ordinary use | Record each phase and rejection reason at full catalogue scale. | All 275 labelled photos matched and entered inversion. One failed the clipping or chroma-residual guard. |
| The matte absorbs neighbouring print or rounded native edges | Put red product print against a known planted boundary, exercise native inversion at both scales and count changed exterior pixels. | The first real diagonal matte included weaker recurring hardware tint. The corrected matte drops those islands. A stricter true-boundary cell exposed three altered print pixels with a maximum two-channel-value delta. The final per-photo fringe protection preserved those pixels. All 794 output digests matched the pre-protection catalogue run, including the photos used in the browser. Independently planted diagonal support still showed boundary disagreement. |
| A useful change is hidden by another change | Freeze the plants, measure fixed placement, registration, photo opacity and shadow ablations on the same source bytes. | Registration was decisive on stacked text. RGB opacity helped some cases and raised JPEG diagonal MAE relative to registered fixed opacity. |
| A predicted gain becomes a pass threshold | Compare the base engine and cohort on identical sources and report the observed errors and regressions. | The run assigns no quality pass from a coverage count or a predicted gain. |
| Model judging supplies the verdict | Use deterministic pixel measures and 1:1 visual inspection. | Zero provider/model calls and zero spend. The base replay used the local worker and local LaMa where selected. |
| Live variance hides the effect | Use clean planted truth, fixed replay inputs and deterministic native-byte comparisons. | Eight paired plants measure that bank only. There was no live rubric or fresh qualification estimate. |
| Native latency or resource use makes the route impractical | Bound the fit grid and stream output at source resolution. Keep the engine program untouched. | The final 794-input CLI run took 74.39 s at 1,003.70 MiB peak RSS while tests ran on the same host. Added engine program bytes and default-path image work were zero. |
| The result becomes unreproducible | Commit the protocol, scripts and compact receipt (`cohortTextResults.json`)s. Retain images in the lane proof folder. | The receipts bind census/artifact bytes, cohort parameters and case outcomes. |
| A broad scan reaches reserved files | Use named development roots and reject raw and resolved reserved paths. | The path test rejects both a raw name and a symlink alias. Only the named development catalogue, legacy inputs, and the exact 16 MP control were opened. |
| A green safety test skips the changed code | Count calls that reach inversion and assert both guard cells reach rendering. | Two neighbour cells reached native inversion. The catalogue and saved draft replays reached it on 275/275 and 3/3. The existing 52-case bank exercises the engine path, which has no route to this CLI estimator. |

## Fit and coverage

The loss is in gamma-encoded sRGB. For glyph coverage `g`, ink opacity `a`, ink RGB `I`, and a displaced, spread-adjusted Gaussian shadow `s`, the forward equation is `C = U (1 - ag) (1 - s(1 - g)) + agI`. The solver initializes from the median signed chroma gradients, uses the cross-photo variation at each pixel to estimate the substrate slope, then fits the physical parameters and refines the antialiased coverage using repeated RGB evidence. One photo can match the estimate by translation and isotropic scale and fit a bounded RGB opacity correction. Writes use the native glyph and shadow raster, with explicit gates for alignment, insufficient substrate contrast, residuals and inverse conditioning. The same estimation path applies to repeated reddish promotional lettering on varied light, dark and coloured products. The median-gradient construction follows [Dekel et al., CVPR 2017](https://openaccess.thecvf.com/content_cvpr_2017/html/Dekel_On_the_Effectiveness_CVPR_2017_paper.html).

| Artwork | Candidates / labelled | Ink RGB | Opacity | Shadow `dy, dx`, sigma, strength, spread |
| --- | ---: | --- | ---: | --- |
| Full diagonal CUSTOM | 80 / 80 | 209.1, 74.1, 54.3 | .690 | No supported shadow |
| Clipped USTOM | 11 / 12 | 202.2, 70.7, 51.3 | .707 | No supported shadow |
| Clipped USTO | 6 / 6 | 203.2, 72.0, 52.9 | .719 | No supported shadow |
| Custom Colors Available | 138 / 138 | 202.1, 71.1, 52.2 | .658 | 2.93, −3.50, 3.54, .619, .792 |
| Five-line Custom Configurations | 33 / 33 | 202.1, 68.0, 48.4 | .662 | 3.77, 2.70, 3.32, .603, .750 |
| Four-line Custom Configurations | 6 / 6 | 201.7, 67.5, 47.3 | .660 | 3.78, 2.69, 3.32, .607, .747 |

The census had 80 exact-placement diagonal photos. Alignment grew the stacked group from 50 in the census's largest native-box placement to 138 compatible scenes. The 138 stacked matches span several translations. The differing census box sizes mostly describe padding around the same rendered size. The stacked transform scales ranged from about .999 to 1.001. The CLI fixture independently verifies artwork at .83× and 1.10× plus translation. The clipping or chroma-residual abstention was the USTOM photo with SHA prefix `46bdf2b192d0`. The source file named `.webp` in the development batch contains JPEG data and is copied unchanged. The diagonal fits had no supported cast shadow. The three stacked families did.

Uncertainty below uses two disjoint draws when possible, with independent registration initialized from each draw. Coverage MAE is in unit alpha over the union of supported glyph pixels compared with that artwork's all-scene refit. The per-position core slope IQR was .659–.689 for full diagonal and .638–.678 for stacked text. These ranges measure fit sensitivity and are distinct from a confidence interval for recovery error.

| K | Full diagonal opacity / coverage MAE | Stacked opacity / coverage MAE | Stacked shadow strength |
| ---: | --- | --- | --- |
| 4 | .680–.681 / .047–.064 | .639–.666 / .201–.378 | .596–.695 |
| 8 | .705–.712 / .031–.032 | .656–.667 / .191–.375 | .592–.704 |
| 16 | .695–.713 / .011–.037 | .657–.660 / .115–.178 | .601–.620 |
| 32 | .701–.717 / .015–.033 | .653–.655 / .039–.154 | .592–.608 |
| All | .690 / 0 (80) | .654 / 0 (138) | .598 |

The fresh all-138 registration uses a different seed order from the published fit, which gave .658 opacity and .619 strength. Opacity is already fairly stable while stacked edge geometry remains sensitive to which placements seed a small fit. The per-cohort draws, parameter values and insufficient-variation result for one K=4 USTO draw are in the machine receipt.

## Planted truth and baselines

Eight plants use four clean development catalogue photos with no instance of either target. The artwork fitted from one set of 32 red-overlay photos was planted with the v2 knockout simulator. A disjoint set of 32 photos produced each removal estimate. Each route receives the same vendor recompression and seed placement. Main uses the offline `mark-stroke` route, local worker and removal competition from `40bf5141d`. The source and outputs stay on device.

Numbers are per-photo mean RGB absolute error on a 0–255 scale. Ghost is residual luma gradient energy divided by the planted error's gradient energy at ink and shadow edges. A dash indicates no measurable shadow. Abstentions are scored as the unchanged marked input.

| Vendor JPEG artwork | Delivered cohort / main | Ink MAE main → cohort | Shadow MAE main → cohort | Ghost main → cohort | Outside planted support changed main → cohort |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full diagonal | 4/4 / 4/4 | 49.17 → 8.96 | — | .654 → .507 | 648,314 → 1,387 |
| Custom Colors Available | 4/4 / 4/4 | 38.40 → 6.65 | 35.22 → 2.53 | 1.402 → .427 | 113,015 → 0 |

Cohort ink MAE was lower in all eight pairs. Main had lower ghost energy on diagonal cases 1 and 4, where its fill erased more edge structure while leaving higher overall product error. Main's own preview-scope check was green in all eight cases. The count above measures the simulator’s physical support across the two arms.

The lossless self-model ceiling on the two independently sourced artworks was 0.49 diagonal ink MAE and 0.75 stacked ink / 0.19 stacked shadow. This validates the compositing order and quantization. The final independent lossless fits were 5.30 diagonal ink and 2.90 stacked ink / 1.02 stacked shadow. Disabling shadow inversion made the stacked gate abstain on all four JPEG cases. Fixed placement admitted two of four stacked JPEG plants and gave 41.36 ink MAE. Registration alone admitted four and gave 6.81, followed by 6.65 with RGB opacity correction. On diagonal JPEG, registered fixed opacity gave 7.89 ink MAE versus 8.96 with the correction. The correction improved diagonal lossless error from 6.46 to 5.30.

All published catalogue images preserved their **252,376,167 pixels outside the estimated footprint**, and all 519 unlabelled files preserved their original byte hashes. Across four paired diagonal JPEG plants, **1,387 pixels outside the simulator's nonzero physical footprint changed**, clustered in the mismatched fringe. Across four stacked JPEG plants this count was **zero**. These are distinct exterior definitions. The 1,387 prevent a claim of exact protection of every pixel outside an independently known real mark. A separate synthetic neighbour test exercises 1× and 12 MP-scale native writes with red print abutting the known planted boundary and rejects otherwise ambiguous strong luma ghosts. A real 4,000 × 4,000 product control reached inversion on the lossless diagonal, with 1.64 ink MAE and zero writes outside its fitted footprint. The shadowed stack abstained at the photo opacity check on the same design-rich product. These controls differ from the 1 MP original catalogue photos.

| Secondary artwork, two additional JPEG plants each | Estimation basis | Delivered | Ink / shadow MAE | Ghost |
| --- | --- | ---: | ---: | ---: |
| USTOM | Independent estimates | 2/2 | 9.23 / — | .369 |
| USTO | Same-estimate ceiling | 2/2 | 6.55 / — | .353 |
| Five-line Custom Configurations | Independent estimates | 2/2 | 6.67 / 2.32 | .395 |
| Four-line Custom Configurations | Same-estimate ceiling | 2/2 | 6.72 / 2.72 | .432 |

The six-scene cohorts are too small to produce two disjoint fits with four independent scenes each. The extra controls quantify inversion error under the fitted model. Base-engine comparison is available for the two primary artworks.

## Original photos and visual review

No labelled development product shared an exact handle with an unmarked image. The masked 32 × 32 search over 519 unmarked catalogue photos found two possible references, but the best was 24.78 RGB RMSE on the native exterior. The acceptance threshold was 2. No same-scene leave-one-out pixel truth is available. A different product or viewpoint would turn the claimed recovery error into scene mismatch.

| Real cohort | Ink-edge chroma energy before → after | Ink-edge luma energy before → after | Shadow-edge luma before → after |
| --- | ---: | ---: | ---: |
| Full diagonal | 17.34 → 15.01 | 21.73 → 9.28 | — |
| USTOM | 14.44 → 9.91 | 17.80 → 11.68 | — |
| USTO | 14.80 → 9.19 | 18.29 → 12.55 | — |
| Custom Colors Available | 12.50 → 7.41 | 9.36 → 10.15 | 7.86 → 6.46 |
| Five-line Custom Configurations | 12.90 → 8.41 | 9.67 → 9.81 | 7.47 → 5.24 |
| Four-line Custom Configurations | 12.62 → 5.64 | 9.91 → 11.45 | 8.18 → 6.15 |

T3, T4 and T5 used the exact archived source raster and `cx-p10strict/new-1` repeat-one drafts. On the same measured edge pixels, the cohort versus saved-engine ink-edge chroma energy was **6.28 vs 1.22**, **16.32 vs .49**, and **19.42 vs .68**, respectively. T3 recovered readable door details while leaving the original lettering legible in outline. T4 and T5 removed the red fill but left colour outlines across white and around hardware. The original weak repeated hardware islands were visible as false cyan rectangles on T5 and no longer appear away from the diagonal in the final comparison. The cleaner archive drafts are visually better on all three.

The two HTML contact sheets cover 24 photos per primary artwork. Six native crops are retained alongside them. Diagonal drafts generally reveal the product and its door numbers, with cyan and pink outlines on pale surfaces and dark edges. Every diagonal crop had a visible trace at 1:1. In the stacked review, `dae77163ea`, `6f4d7b901c`, `361d051c9d`, `ce08c2fe86`, `ee3c42479b`, `5af36a6cc6`, `93f1796cfc`, `2a8dd85661`, `f53b475310`, `5e8cbf3bd8`, and `6f2c2f239c` look worse than their intentionally branded inputs because the text reads as a white retouching scar. `216e2a9bb5` and `ed482da598` look relatively clean at thumbnail size and retain readable thin fringes at native size. The visual verdict covers the 48 selected photos and six crops. The whole catalogue count measures processing, with numerical residuals for each photo.

## Prior for a single new photo

Store a versioned, project-local estimate with immutable artwork identity, gamma-sRGB compositing version, SHA-256 and 16-bit coverage blob, canonical bounds and scale, RGB ink, opacity, optional supported shadow parameters, and scene counts and estimation uncertainty. Bind the estimate to the same approved artwork and requested region for the new photo. Search translation and scale inside that region using the stored glyph geometry, require a unique match with supported local ink and two-sided background evidence, and evaluate the recovered residual and inverse conditioning. Intersect candidate writes with the person's authorised region and exclusions. Abstain on competing matches, unstable opacity or background, ill-conditioned or high-residual inversion, or footprint disagreement with protected content. Any future editor integration should use its existing draft and Keep flow. This lane only implements the catalogue entry point.

## Reproduction and verification

Run the [catalogue opt-in](../../../docs/manual/catalogue-consistency.md#repeated-translucent-text) with the named development Mailboxes directory and the census receipt. The six labels and the full optical parameters are in the compact receipt. `cohortTextProof.py` provides the review, plant, secondary, native, reference and merge-main phases. The frozen bank compares `cohortTextMainReplay.ts` against the matching local `40bf5141d` worker. The 48 comparisons, six crops, and the two 1440 × 900 browser captures are under `.tmp/p27cohorttext/review-final/`. Final exported catalogue files are under `.tmp/p27cohorttext/catalogue-qualified/` and final planted and native controls are under `.tmp/p27cohorttext/guard-check/`. Browser verification loaded 24 pairs per sheet and scrolled with the keyboard. The server and browser closed afterwards.

Typecheck and scripts typecheck passed. Catalogue and marketplace Vitest passed **401 tests in 46 files**, including unchanged no-flag outputs, both **30/30** digest checks, and the existing corner overlay tests. The focused cohort tests verified the final scaled and translated CLI fixtures. Fresh reserved-data quality, interactive Ask and production upload are outside this evidence.
