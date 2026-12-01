# Where overlay removal loses the original pixels

**Choose better among the drafts the engine already makes, and include the cast shadow in the removal area.** Across 80 cases, mean native truth error went from **15.43 to 7.41 RGB levels** with all substitutions. Better route choice alone recovered **64%** of that gap. Exact ink plus shadow recovered **51%**. True parameters alone recovered **2%**, and repair acceptance recovered less than 0.1%. An ink-only mask made mean error worse even as it sharply reduced collateral.

**Thirty-five of 80 cases (43.75%) stayed above the 5-level visibility screen in every tested local draft.** The two exact-mask conditions alone left **39 of 80 (48.75%)** above the screen. Four of those 39 pass with another tested mask, so their strict-mask result does not establish a need for a new reconstruction route. The remaining cases show where tighter scope and better selection still leave ghost text, lost print detail or distorted hardware.

## Pre-mortem

The study compares the untouched main replay with single-stage substitutions before combining them. Every substitution is confined to the evaluator.

| Failure | Prevention and evidence required before the full run |
| --- | --- |
| 1. An improvement quietly changes already working photos | Product sources remain at the base revision. The main control uses the real rehearsal entry point. An identity check must match the candidate captured by the instrumented path against that control. |
| 2. Offline replay skips grounding, ranking or repair | Name the actual replay functions, fixture sources and repair boundary. Count measured candidates, compared drafts and repair attempts. Label any live stage for which no matching input exists. |
| 3. A refusal disappears from the average | A no-draft result retains the marked input and contributes its full residual. Require exactly 52 v1 and 28 v2 rows in every arm and report refusals separately. |
| 4. Cleaner letters cost adjacent original pixels | Compare every RGB channel outside exact encoded mark support at original resolution. Check working-grid and native write scope separately. Inject a one-level adjacent change in a unit control and require the audit to catch it. The evaluator has no document write authority. |
| 5. Combined substitutions obscure the cause | Score main, exact ink, exact ink plus shadow, true parameters, route, repair, combined and floor separately. Include mask-by-parameters cells on the same inputs. |
| 6. A predicted gain becomes a pass bar | Compute paired improvements against the observed main replay. Fix the visibility screen before the run and treat it as a diagnostic rather than a release gate. |
| 7. Model order, refusal or judge visibility drives the result | The evaluator will use saved grounding observations and local routes. Clean-photo pixel comparisons require no model judge. |
| 8. Noise hides the effect | Score byte-identical input rasters with deterministic pixel measures. The live instrument swung 17 of 234 checks on identical code. At three passes its detectable effect is 7.4 checks per pass, and T4 alone accounts for 59% of variance. |
| 9. Runtime or worker packing blocks the experiment | There is no added runtime or packed-program footprint in the editor. Run a small smoke case before queuing the banks. Record the offline wall time and keep every candidate comparison local. |
| 10. A verdict or receipt gets lost | Commit this design before code. Put the measured verdict above this section, keep case-level scores, and list the native crops. |
| 11. An accidental file walk touches held-out data | Reuse the explicit bank photo registry. Validate raw and resolved paths before file reads or writes. Test both a forbidden lexical path and a symlink escaping into one. Do not enumerate a fixture root. |
| 12. A green guard skips the changed path | For each claimed arm, count entries into the substitution and score functions, generated candidates and comparisons. Unit controls must demonstrate a measurable oracle difference. Treat zero execution as missing evidence. |

Additional measurement risks are confusing shadow opacity with glyph coverage, treating the JPEG spill as shadow, counting quantization loss as a route defect, and granting an artificial floor access to the clean reference pixels. Retain the compositor parameters and score against codec-matched truth. Keep the clean reference in the scorer. Use a case-level screen of ink or exposed-shadow mean absolute RGB error above 5 levels (out of 255) and state whether a usable existing route crossed it. Report ghost separately so opposite-signed artifacts cannot cancel without being noticed.

The smoke run caught a real substitution error. Supplying scalars only after the old fit had passed left the measured route unavailable on ordinary shadowed cases. The corrected fit takes the known opacity class and scalars while requiring detected stroke support. A separate input check found different PNG bytes in an older v1 archive. Regenerating with the exact base code and the same interpreter gave 260/260 byte-identical v1 artifacts and a byte-identical manifest. All 28 v2 artifact hash sets matched the existing committed receipt.

## What was substituted

The control uses the existing rehearsal's near box, grounded part, local proposals and deterministic measured winner. The near box comes from the planted bounds with a 12-working-pixel margin, and every arm shares it. V1 uses saved SAM fixtures for 32 `find` cases and the classical `mark-stroke` pass for 20. V2 uses saved SAM fixtures for ten `find` cases and the classical pass for 18. The 80 cases use 32 source photos. Three shadow scenes and three diagonal scenes in v2 each occur twice on identical rasters. Each registered case receives equal weight, including both members of each grounding pair.

| Arm | Intervention |
| --- | --- |
| Exact ink | Replace the planted part's working mask and native write limit with binary support of the nonzero planted ink. For downsampled native cases, a working cell is included if any mapped native pixel is ink. Preserve the source's usual sampling and composition. |
| Exact ink + shadow | Use the same mask substitution with the nonzero physical cast included. V1's embossed light and dark companion is also part of this support. The mask excludes JPEG-only spill. |
| True parameters | Give the existing measured removal solver the planted ink opacity class, RGB and opacity, and the cast's direction, sigma, strength, spread and shade. Keep the normal stroke detector, context requirement, inversion, repair and routing. Known coefficients satisfy the fitting confidence checks without synthetic photo samples. The shadow template uses the solver's detected glyph, and the comparison luminance comes from the marked photo. Opaque labels do not have invertible transmittance. V1's two-sided emboss has no single-cast equivalent, so only its ink coefficients are supplied. |
| Perfect route | Select the lowest native truth loss among the drafts yielded by the same competition. Include local donor, LaMa, match-ring and measured removal as produced. Main prefers passing hard checks, while this lower-error bound considers every rendered candidate and records that flag separately. |
| Perfect repair acceptance | Retain the same winning route. Compare its published bytes with those from the same local source before `refine_overlay_residue`, and reject the refinement only when it raises truth loss. The earlier draft is replayed through the same compositor and native path. |
| All | Use exact ink + shadow, true parameters, lowest-truth-loss route and truth-based refinement acceptance. |
| Floor | Take the better route-and-repair result under exact ink or exact ink + shadow with true parameters. The visibility screen checks all produced variants under both exact masks, including before and after refinement when available. A main draft can score below this floor because its larger mask and estimated parameters are outside this definition. |

The test targets the worker's local residue refinement. The planted banks have no matched original-pixel truth for the live T3, T4 or T5 critique and repair rounds. The archived R12 supplies an exact clean reference for its uncompressed caption, while the registered R12 row in this study runs the v2 codec-matched replay. None of these numbers measure live planner or critique acceptance. A filled region still uses the engine's working resolution and its current native replay. The floor is conditional on these local candidates, their measured stroke detector and their hard native write limits. A route that needs a wider JPEG collar, more reliable stroke detection or a native-resolution solver can fall short even with the supplied inputs.

The v1 cast uses a colored Normal shadow beneath the ink. The coarse inverse uses multiplicative darkening, and only its detail fit can use the supplied shade. The v2 cast is black Multiply with glyph knockout. Its solver still uses the existing equations. Native write limits use the exact native labels, while each native label maps to one working cell. Color downsampling can spread its signal across several cells, and Keep samples by pixel center. The experiment leaves those projection and resolution effects in the floor.

### Score definitions

- Ink and shadow use mean absolute RGB error in sRGB levels against the codec-matched clean raster. Ink includes every nonzero planted ink pixel. Shadow uses nonzero cast outside ink. Case loss averages the two region means where both exist and uses ink alone otherwise. Refusal scores the unchanged marked raster.
- Outside exactness is the percentage of pixels identical to the marked input where marked and clean RGB agreed. Each case contributes its own percentage to the mean. The raw count is given separately. JPEG-only spill is outside the two physical MAE regions and the clean-exterior denominator. Its gradients can still contribute to ghost. The scope audit also checks preview and native output against permitted writes and records alpha differences.
- Ghost measures the unsigned projection of residual RGB gradients onto encoded planted gradients across the mark crop. Intact contrast scores 1 and zero residual scores 0. This crop-based projection has a different denominator from the narrow-edge-band score in the physics baseline.
- Positive single-arm gain means lower loss than main. Divide by main minus all-oracle loss to give the percentage of the gap recovered. If all is no better than main, show signed RGB levels. Effects can be negative or exceed 100%. They are separate interventions and need not sum to 100%.
- The visibility screen is a mean error above **5 of 255 RGB levels** in ink or exposed shadow. A case fails if every produced perfect-input draft exceeds this in at least one region, or no draft exists. It is a fixed diagnostic screen, with native crops for judgment. The floor route minimizes the paired mean loss, which can select a different draft from the one closest to passing both region thresholds.

### Reproduce

The photo input is the absolute development fixture directory in the main checkout. The prepare scripts open registered photos in `smb/mailboxes`, `smb/lockers`, `smb/lockers-1000`, and four registered `stores` originals. The banks have no cases from the named `composites` or `reference` directories. The run needs the locally installed Docker image at the tag below and Python 3.11 with Pillow 10.2.0, NumPy and SciPy. The saved SAM keys check the decoded input and exact query, and a missing response aborts the study.

```sh
export PATH="/opt/homebrew/opt/python@3.11/libexec/bin:$PATH"
slot="$HOME/.gimpshop-tools/scheduler/slot"
"$slot" run --class test -- npx --no-install vite-node --script scripts/engine-eval/oracleBudget.ts \
  --photos '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos' \
  --docker-image gimpshop/general-image-worker:cx-p23merge-main-40bf5141d
python3 scripts/engine-eval/summarizeOracleBudget.py .tmp/p26oracle/study.json
python3 scripts/engine-eval/summarizeOracleBudget.py .tmp/p26oracle/study.json --csv
```

Use `--prepared` to run against an already prepared copy in the output directory. Use `--prepared --resume` to continue a partial full study with the same checked-out revision and Docker image. Use repeated `--case` on a smoke run to compare the observation with the uninstrumented main replay. Docker workers are local, network-disabled and use `--pull never`. Each native crop is laid out top to bottom as clean, marked, main, all and floor with four pixels between panels and no resizing. The local `study.json` retains every candidate, refusal, score and execution counter.

## Where engineering effort pays

| Request family | Binding constraint and evidence |
| --- | --- |
| Shadowed see-through text | **Coverage of the cast and selection among existing drafts.** On v2 shadow, exact ink plus shadow recovered 83% of the gap and route choice recovered 75%. Exact ink alone raised loss from 31.99 to 41.15. True parameters made no difference with main's mask, and helped by 0.79 levels once the cast was included. On the 20 historical v1 cast cases, parameters worsened main by 0.51 levels and improved the exact union by 3.77. Four of six v2 shadow cases still exceeded the screen. |
| Diagonal text | **Exact stroke coverage for preservation, then a correct fit inside that coverage.** Across both banks, exact ink reduced RGB changes to originally identical pixels from 196,917 to six. Native loss moved from 10.60 to 9.50 with that mask and to 2.49 with the mask and true coefficients together. V2's six cases all pass the visibility screen. V1's four cases still include one failure, and their mean ghost rose from 0.134 to 0.261 even as regional error and collateral fell. |
| Opaque marks | **Choosing the right reconstruction and recovering genuinely hidden structure.** On ten registered v2 marks, route choice with main's mask lowered mean loss from 20.24 to 13.28. Forcing the exact masks and all substitutions gave 16.95, which makes route-only recovery greater than 100% of that particular gap. Four opaque cases score below the visibility screen with another tested mask. The other six v2 cases and seven of twelve v1 badge or periodic cases still exceed the screen. Covered locks, seams and repeating grille geometry need better structural reconstruction. Known opacity adds little here. |
| Captions | **Routing for R11, local inverse quality for R12.** Main missed R11's 4.85-level donor draft and selected a 34.89-level LaMa draft. Exact ink plus parameters reached 1.52. R12's route oracle had no better draft to choose. Parameters lowered its 17.59 to 13.84, and both exact inputs lowered it to 12.56. That remaining error points to caption recovery and codec handling. The family contains two cases. |
| 16 MP photos | **Exact coverage first, working-resolution reconstruction and native replay next.** Across both banks, exact ink plus shadow lowered mean loss from 20.15 to 14.33. Route choice alone reached 20.12 and true parameters alone reached 20.19. The all-oracle result was 10.51 and the floor was 10.39. Five of eight cases still exceed the screen. The experiment exposes the end-to-end native limitation without isolating resampling from reconstruction. |

Repair acceptance is already close to its oracle on the **main winners**. Eleven main-input candidates had a different draft before and after refinement, and the oracle rejected two refinements. Only one was on a winning route, `v2-native-3`, and vetoing it recovered 0.065 RGB levels for that case. Across all substitutions, 153 candidates had a different before-and-after result and 45 refinements were worse. The marginal stage result on main therefore does not predict refinement behavior on a new unmixing route.

Better route choice changed the selected native pixels in 40 cases. It also increased the total number of changed clean-exterior pixels from 664,363 to 683,062, even as the case-averaged outside exactness improved. The primary truth objective weights ink and shadow. Protection needs its own comparison, especially on large photos. The all-oracle arm reduced the raw clean-exterior count to 14,190. Every selected result passed the measured hard checks, and every case below the perfect-input visibility screen had a hard-check-passing witness.

At 1:1, `badge-22` regained the right-hand lock that main erased. `periodic-27` still shows irregular grille perforations. On `v2-shadow-1-find`, the all-oracle result erased the engraved numerals while the lower-loss floor retained them with bright lettering and a dark cast. On `native-49`, narrowed coverage preserved more of the printed design and left visible breaks where the text crossed the outlines. These are different failure modes at similar mean errors. The crop list includes all 39 strict-mask failures and the local crop directory also includes the three 16 MP cases that passed.
### Single-stage gap recovered

| Family | Cases | Main | All | Floor | Ink | Ink + shadow | Parameters | Route | Repair | Above screen |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Overall | 80 | 15.43 | 7.41 | 7.40 | -15% | +51% | +2% | +64% | +0% | 39/80 |
| v1 | 52 | 11.87 | 5.47 | 5.47 | -16% | +55% | -2% | +52% | +0% | 21/52 |
| v1 shadow | 8 | 15.85 | 4.80 | 4.80 | -22% | +46% | +0% | +85% | +0% | 5/8 |
| v1 uniform | 6 | 2.11 | 1.47 | 1.47 | -261% | -261% | +31% | +73% | +0% | 0/6 |
| v1 wide | 6 | 8.80 | 2.19 | 2.19 | -111% | +33% | -4% | +53% | +0% | 0/6 |
| v1 badge | 6 | 16.79 | 9.76 | 9.76 | +87% | +87% | +0% | +44% | +0% | 5/6 |
| v1 periodic | 6 | 9.22 | 7.53 | 7.53 | +53% | +53% | +0% | +33% | +0% | 2/6 |
| v1 tight-shadow-stack | 6 | 20.20 | 10.67 | 10.67 | +6% | +75% | -15% | +51% | +0% | 6/6 |
| v1 emboss-bevel | 6 | 8.41 | 2.50 | 2.50 | -126% | +97% | +0% | +56% | +0% | 0/6 |
| v1 diagonal-multi-surface | 4 | 6.94 | 3.33 | 3.33 | -132% | -132% | +25% | +7% | +0% | 1/4 |
| v1 native | 4 | 17.40 | 7.05 | 7.05 | +93% | +93% | +0% | +0% | +0% | 2/4 |
| v2 | 28 | 22.02 | 11.01 | 10.96 | -14% | +47% | +6% | +77% | +0% | 18/28 |
| v2 shadow | 6 | 31.99 | 9.53 | 9.50 | -41% | +83% | +0% | +75% | +0% | 4/6 |
| v2 diagonal | 6 | 13.04 | 1.91 | 1.91 | +45% | +45% | +25% | +54% | +0% | 0/6 |
| v2 native | 4 | 22.90 | 13.97 | 13.73 | -30% | +22% | -1% | +0% | +0% | 3/4 |
| v2 opaque | 10 | 20.24 | 16.95 | 16.95 | -25% | -25% | +0% | +212% | +0% | 10/10 |
| v2 caption | 2 | 26.24 | 7.04 | 7.04 | +5% | +5% | +10% | +78% | +0% | 1/2 |

### Region error and preservation

| Arm | Delivered | Ink MAE | Shadow MAE | Outside exact | Outside RGB changes | Ghost |
| --- | --- | --- | --- | --- | --- | --- |
| main | 80/80 | 15.82 | 16.76 | 99.1511% | 664363 | 0.322 |
| ink | 80/80 | 17.58 | 20.60 | 99.9999% | 138 | 0.398 |
| inkShadow | 80/80 | 11.91 | 9.21 | 99.9888% | 24668 | 0.305 |
| parameters | 80/80 | 15.67 | 16.96 | 99.1644% | 651921 | 0.321 |
| route | 80/80 | 10.17 | 10.79 | 99.4785% | 683062 | 0.294 |
| repair | 80/80 | 15.82 | 16.76 | 99.1511% | 664332 | 0.322 |
| inkParameters | 80/80 | 14.64 | 20.60 | 99.9999% | 135 | 0.392 |
| unionParameters | 80/80 | 9.42 | 7.21 | 99.9919% | 17083 | 0.285 |
| all | 80/80 | 7.64 | 5.85 | 99.9943% | 14190 | 0.266 |
| floor | 80/80 | 7.23 | 6.75 | 99.9959% | 6853 | 0.273 |

### Region error by family

| Family | Ink main / all / floor | Shadow main / all / floor | Outside exact main / all / floor | Ghost main / all / floor |
| --- | --- | --- | --- | --- |
| Overall | 15.82 / 7.64 / 7.23 | 16.76 / 5.85 / 6.75 | 99.151% / 99.994% / 99.996% | 0.322 / 0.266 / 0.273 |
| v1 | 11.72 / 5.76 / 5.76 | 13.81 / 4.45 / 4.45 | 99.291% / 99.995% / 99.995% | 0.251 / 0.206 / 0.206 |
| v1 shadow | 15.42 / 5.73 / 5.73 | 16.28 / 3.88 / 3.88 | 99.777% / 99.996% / 99.996% | 0.272 / 0.226 / 0.226 |
| v1 uniform | 2.11 / 1.47 / 1.47 | — / — / — | 99.649% / 100.000% / 100.000% | 0.029 / 0.019 / 0.019 |
| v1 wide | 7.64 / 2.45 / 2.45 | 9.97 / 1.93 / 1.93 | 99.710% / 99.989% / 99.989% | 0.190 / 0.173 / 0.173 |
| v1 badge | 16.79 / 9.76 / 9.76 | — / — / — | 99.787% / 100.000% / 100.000% | 0.280 / 0.225 / 0.225 |
| v1 periodic | 9.22 / 7.53 / 7.53 | — / — / — | 99.539% / 100.000% / 100.000% | 0.261 / 0.228 / 0.228 |
| v1 tight-shadow-stack | 20.29 / 11.95 / 11.95 | 20.12 / 9.39 / 9.39 | 99.866% / 99.987% / 99.987% | 0.392 / 0.316 / 0.316 |
| v1 emboss-bevel | 8.75 / 2.20 / 2.20 | 8.06 / 2.81 / 2.81 | 99.949% / 99.987% / 99.987% | 0.301 / 0.121 / 0.121 |
| v1 diagonal-multi-surface | 6.94 / 3.33 / 3.33 | — / — / — | 93.850% / 100.000% / 100.000% | 0.134 / 0.261 / 0.261 |
| v1 native | 17.40 / 7.05 / 7.05 | — / — / — | 99.625% / 100.000% / 100.000% | 0.402 / 0.345 / 0.345 |
| v2 | 23.44 / 11.14 / 9.96 | 26.33 / 10.39 / 14.23 | 98.892% / 99.993% / 99.997% | 0.456 / 0.378 / 0.395 |
| v2 shadow | 37.62 / 9.66 / 4.90 | 26.36 / 9.41 / 14.09 | 99.994% / 99.979% / 99.993% | 0.549 / 0.377 / 0.442 |
| v2 diagonal | 13.04 / 1.91 / 1.91 | — / — / — | 95.061% / 100.000% / 100.000% | 0.240 / 0.260 / 0.260 |
| v2 native | 24.34 / 14.72 / 13.57 | 26.24 / 13.33 / 14.63 | 99.736% / 99.981% / 99.992% | 0.762 / 0.599 / 0.625 |
| v2 opaque | 20.24 / 16.95 / 16.95 | — / — / — | 99.969% / 100.000% / 100.000% | 0.394 / 0.360 / 0.360 |
| v2 caption | 26.24 / 7.04 / 7.04 | — / — / — | 99.999% / 100.000% / 100.000% | 0.519 / 0.379 / 0.379 |

### Parameter and mask interaction

| Family | Parameter gain with main mask | With exact ink | With ink + shadow | Interaction vs main mask | Shadow added to ink, estimated parameters |
| --- | --- | --- | --- | --- | --- |
| Overall | 0.18 | 2.13 | 2.32 | 2.14 | 5.26 |
| v1 | -0.10 | 1.89 | 2.09 | 2.19 | 4.51 |
| v1 shadow | 0.00 | 3.18 | 5.13 | 5.13 | 7.43 |
| v1 wide | -0.24 | 4.76 | 3.41 | 3.65 | 9.53 |
| v1 tight-shadow-stack | -1.46 | 1.82 | 2.30 | 3.76 | 6.52 |
| v1 emboss-bevel | 0.00 | 0.00 | 0.00 | 0.00 | 13.16 |
| v2 | 0.71 | 2.57 | 2.76 | 2.05 | 6.63 |
| v2 shadow | 0.00 | 0.00 | 0.79 | 0.79 | 27.86 |
| v2 native | -0.09 | -0.31 | -0.14 | -0.05 | 4.65 |

### Cases above the visibility screen in every perfect-input draft

| Case | Floor route | Floor ink | Floor shadow | 1:1 crop |
| --- | --- | --- | --- | --- |
| shadow-01 | baseline | 9.69 | 4.31 | [PNG](../../.tmp/p26oracle/crops/shadow-01.png) |
| shadow-02 | donor | 8.00 | 5.97 | [PNG](../../.tmp/p26oracle/crops/shadow-02.png) |
| shadow-03 | baseline | 6.77 | 5.49 | [PNG](../../.tmp/p26oracle/crops/shadow-03.png) |
| shadow-05 | baseline/before-refine | 9.27 | 5.58 | [PNG](../../.tmp/p26oracle/crops/shadow-05.png) |
| shadow-08 | baseline | 6.03 | 4.09 | [PNG](../../.tmp/p26oracle/crops/shadow-08.png) |
| badge-21 | donor | 6.40 | — | [PNG](../../.tmp/p26oracle/crops/badge-21.png) |
| badge-22 | donor | 11.84 | — | [PNG](../../.tmp/p26oracle/crops/badge-22.png) |
| badge-24 | baseline | 19.54 | — | [PNG](../../.tmp/p26oracle/crops/badge-24.png) |
| badge-25 | baseline | 9.40 | — | [PNG](../../.tmp/p26oracle/crops/badge-25.png) |
| badge-26 | baseline | 8.86 | — | [PNG](../../.tmp/p26oracle/crops/badge-26.png) |
| periodic-27 | baseline | 20.91 | — | [PNG](../../.tmp/p26oracle/crops/periodic-27.png) |
| periodic-28 | donor | 8.63 | — | [PNG](../../.tmp/p26oracle/crops/periodic-28.png) |
| tight-shadow-stack-33 | lama | 21.00 | 17.70 | [PNG](../../.tmp/p26oracle/crops/tight-shadow-stack-33.png) |
| tight-shadow-stack-34 | lama | 17.96 | 15.58 | [PNG](../../.tmp/p26oracle/crops/tight-shadow-stack-34.png) |
| tight-shadow-stack-35 | donor | 12.17 | 10.94 | [PNG](../../.tmp/p26oracle/crops/tight-shadow-stack-35.png) |
| tight-shadow-stack-36 | baseline | 8.94 | 6.01 | [PNG](../../.tmp/p26oracle/crops/tight-shadow-stack-36.png) |
| tight-shadow-stack-37 | baseline | 5.03 | 2.56 | [PNG](../../.tmp/p26oracle/crops/tight-shadow-stack-37.png) |
| tight-shadow-stack-38 | baseline | 6.59 | 3.53 | [PNG](../../.tmp/p26oracle/crops/tight-shadow-stack-38.png) |
| diagonal-multi-surface-45 | baseline | 6.32 | — | [PNG](../../.tmp/p26oracle/crops/diagonal-multi-surface-45.png) |
| native-49 | lama | 13.64 | — | [PNG](../../.tmp/p26oracle/crops/native-49.png) |
| native-51 | baseline/before-refine | 7.81 | — | [PNG](../../.tmp/p26oracle/crops/native-51.png) |
| v2-shadow-1-find | baseline/before-refine | 4.76 | 34.00 | [PNG](../../.tmp/p26oracle/crops/v2-shadow-1-find.png) |
| v2-shadow-1-mark-stroke | baseline/before-refine | 4.76 | 34.00 | [PNG](../../.tmp/p26oracle/crops/v2-shadow-1-mark-stroke.png) |
| v2-shadow-2-find | baseline/before-refine | 6.78 | 5.81 | [PNG](../../.tmp/p26oracle/crops/v2-shadow-2-find.png) |
| v2-shadow-2-mark-stroke | baseline/before-refine | 6.78 | 5.81 | [PNG](../../.tmp/p26oracle/crops/v2-shadow-2-mark-stroke.png) |
| v2-native-1 | baseline/before-refine | 20.34 | 24.03 | [PNG](../../.tmp/p26oracle/crops/v2-native-1.png) |
| v2-native-2 | no-hf-detail | 23.16 | — | [PNG](../../.tmp/p26oracle/crops/v2-native-2.png) |
| v2-native-3 | baseline/before-refine | 7.71 | 5.24 | [PNG](../../.tmp/p26oracle/crops/v2-native-3.png) |
| v2-r01-grey-grille-price-tag | donor | 26.80 | — | [PNG](../../.tmp/p26oracle/crops/v2-r01-grey-grille-price-tag.png) |
| v2-r02-tan-grille-sticker | donor | 33.18 | — | [PNG](../../.tmp/p26oracle/crops/v2-r02-tan-grille-sticker.png) |
| v2-r03-blue-door-joins-stock-label | match-ring | 7.69 | — | [PNG](../../.tmp/p26oracle/crops/v2-r03-blue-door-joins-stock-label.png) |
| v2-r04-wood-door-seam-price-tag | donor | 11.32 | — | [PNG](../../.tmp/p26oracle/crops/v2-r04-wood-door-seam-price-tag.png) |
| v2-r05-cubby-trim-sale-mark | match-ring | 31.80 | — | [PNG](../../.tmp/p26oracle/crops/v2-r05-cubby-trim-sale-mark.png) |
| v2-r06-wood-panel-inventory-label | match-ring | 5.82 | — | [PNG](../../.tmp/p26oracle/crops/v2-r06-wood-panel-inventory-label.png) |
| v2-r07-mailbox-vents-sale-mark | donor | 7.69 | — | [PNG](../../.tmp/p26oracle/crops/v2-r07-mailbox-vents-sale-mark.png) |
| v2-r08-brushed-lock-parts-label | match-ring | 31.67 | — | [PNG](../../.tmp/p26oracle/crops/v2-r08-brushed-lock-parts-label.png) |
| v2-r09-ribbed-metal-price-tag | donor | 6.22 | — | [PNG](../../.tmp/p26oracle/crops/v2-r09-ribbed-metal-price-tag.png) |
| v2-r10-white-margin-sticker | match-ring | 7.34 | — | [PNG](../../.tmp/p26oracle/crops/v2-r10-white-margin-sticker.png) |
| v2-r12-see-through-inventory-caption | baseline | 12.56 | — | [PNG](../../.tmp/p26oracle/crops/v2-r12-see-through-inventory-caption.png) |

### Execution audit

388 distinct case-arm combinations. measuredCalls=806, inkFitCalls=558, inkSubstitutions=502, castSubstitutions=498, detailCastSubstitutions=177, opacityClassSubstitutions=395, refinements=307, candidateCount=1467, repairCompared=153, repairRejected=45, refusedRoutes=238.

The cast counters include attempts where the model has no cast or the solver cannot establish surrounding surface context. The measured comparison used the production four-proposal limit. On native cases the no-high-frequency option occupies the match-ring slot. The audit measured zero alpha changes, zero preview writes outside the permitted matte, and zero native writes outside the replay envelope across the compared drafts. Native scope is an envelope check at this base revision.

## Verification and receipts

- The uninstrumented control and the observation path produced identical scene, matte, preview and native digests on the smoke cases. The final smoke exercised known colour and opacity admission, the cast inversion and a repair veto. An incorrectly named smoke case was rejected rather than omitted. The full replay resolved and delivered all 80 cases in all reported arms.
- `npm run typecheck` and `npm run typecheck:scripts` passed. Seven focused Vitest tests and sixteen Python tests passed. The controls cover one-byte adjacent changes, opposite-polarity ghosts, native scope, forbidden paths, parameter admission, directional blur and the pre-repair checkpoint.
- The full replay took **55 minutes 31 seconds** after preparation. The longest measured-removal program contained **30,830 of 32,768** allowed characters, leaving **1,938**. The evaluator adds no editor runtime work or worker-program characters. Local LaMa inference ran inside the network-disabled worker. There were zero paid calls and zero access to held-out photos.
- The 42 crop sheets were checked against the original crop dimensions. The four cases that passed with another tested mask were `v2-r03-blue-door-joins-stock-label`, `v2-r06-wood-panel-inventory-label`, `v2-r09-ribbed-metal-price-tag`, and `v2-r10-white-margin-sticker`. They remain listed because they failed under the prescribed perfect inputs.
- Base engine `40bf5141d`. Evaluator revision `6ecd0fa532db5ddcaf96fd77e3905709f722075b`. Local worker `sha256:04fab6e4efb60e1297350ba0c9a07e3de998f1c8e16178e70778fcdd97f86924`. Raw study SHA-256 `3b632660a0f8f92d82cdf291a42e69e56635ed9dcf51e3e45d975ed1d8d8808d`. [Per-case and per-arm CSV](error-budget-cases.csv) · [Raw local study](../../.tmp/p26oracle/study.json)
