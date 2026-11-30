# Where overlay removal loses the original pixels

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

## What was substituted

The control uses the existing rehearsal's grounded part, local proposals and deterministic measured winner. V1 uses saved SAM fixtures for 32 `find` cases and the classical `mark-stroke` pass for 20. V2 uses saved SAM fixtures for ten `find` cases and the classical pass for 18. Three shadow scenes and three diagonal scenes in v2 each occur twice on identical rasters. Each registered case receives equal weight, including both members of each grounding pair.

| Arm | Intervention |
| --- | --- |
| Exact ink | Replace the planted part's working mask and native write limit with binary support of the nonzero planted ink. For downsampled native cases, a working cell is included if any mapped native pixel is ink. Preserve the source's usual sampling and composition. |
| Exact ink + shadow | Use the same mask substitution with the nonzero physical cast included. V1's embossed light and dark companion is also part of this support. JPEG spill is measured independently. |
| True parameters | Give the existing measured removal solver the planted ink opacity class, RGB and opacity, and the cast's direction, sigma, strength, spread and shade. Keep the normal stroke detector, context requirement, inversion, repair and routing. Known coefficients satisfy the fitting confidence checks without synthetic photo samples. The shadow template uses the solver's detected glyph, and the comparison luminance comes from the marked photo. Opaque labels do not have invertible transmittance. V1's two-sided emboss has no single-cast equivalent, so only its ink coefficients are supplied. |
| Perfect route | Select the lowest native truth loss among the drafts yielded by the same competition. Include local donor, LaMa, match-ring and measured removal as produced. Report the measured hard-check flag separately. |
| Perfect repair acceptance | Retain the same winning route. Compare its published bytes with those from the same local source before `refine_overlay_residue`, and reject the refinement only when it raises truth loss. The earlier draft is replayed through the same compositor and native path. |
| All | Use exact ink + shadow, true parameters, lowest-truth-loss route and truth-based refinement acceptance. |
| Floor | Take the better route-and-repair result under exact ink or exact ink + shadow with true parameters. The visibility screen checks all produced variants under both exact masks, including before and after refinement. |

The test targets the worker's local residue refinement. The planted banks have no matched original-pixel truth for the live T3, T4 or T5 critique and repair rounds. The archived R12 supplies an exact clean reference for its uncompressed caption, while the registered R12 row in this study runs the v2 codec-matched replay. None of these numbers measure live planner or critique acceptance. A filled region still uses the engine's working resolution and its current native replay. The floor is conditional on these local candidates, their measured stroke detector and their hard native write limits. A route that needs a wider JPEG collar, more reliable stroke detection or a native-resolution solver can fall short even with the supplied inputs.

### Score definitions

- Ink and shadow use mean absolute RGB error in sRGB levels against the codec-matched clean raster. Ink includes every nonzero planted ink pixel. Shadow uses nonzero cast outside ink. Case loss averages the two region means where both exist and uses ink alone otherwise. Refusal scores the unchanged marked raster.
- Outside exactness is the percentage of pixels identical to the marked input where marked and clean RGB agreed. Each case contributes its own percentage to the mean. The raw count is given separately. RGB differences in the JPEG spill are therefore distinct from collateral on clean pixels. The scope audit also checks preview and native output against permitted writes and records alpha differences.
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
