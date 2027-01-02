# Catalogue fill tone harmonisation

Result files and trial scripts named here that are not in this folder are in git history. Read one with `git show 3460a750a6:scripts/catalogue/proof/FILE`.

## Pre-mortem

| Failure | Prevention or detection |
| --- | --- |
| Previously good images drift | The catalogue flag is off by default. The production-entry test compares the original winner with tone’s input byte for byte. The stage passes through an unchanged fill and checks the smooth-boundary step before solving. The landing replay and frozen catalogue digests test default output separately. |
| The replay skips the production stage | The integration test enters `runCatalogueRemoval` and asserts an applied correction. The fixed review goes through `harmoniseCatalogueTone` on the exact retained rail drafts. Each row records iterations, positive writes and guard counts. |
| A new guard excludes ordinary fills | The fixed and planted receipts record the disposition of every input. The procedural test requires both a successful solve and pass-through on a sub-threshold seam. |
| Tone leaks onto a red neighbour, lock, label or rail | The tests include a touching same-color red pixel, protected print, a dark lock, an in-mask rail, partial permission and translucent alpha. A separate fractional-grid case exercises both independent permission planes with positive writes on both. |
| Two changes hide each other | The fixed treatment edits a single retained draft stage. The planted comparison runs the same system with edge stops enabled and with unit conductance. |
| A prototype prediction becomes a gate | The proof compares the paired outputs on the same input bytes. It records the measured boundary step, truth error and halo relative to the draft and unweighted solve. |
| A judge or provider misses a real pixel change | The solver, ablation and metrics run locally. They use no model or judge. |
| Noise swamps the effect | RGB byte comparisons and known clean truth are deterministic. The halo samples use the same image positions in both arms. |
| Latency or packing prevents delivery | The stage solves on the catalogue host. It adds zero worker requests and zero packed characters. The replay measures solve time and the packing test exercises the existing worker programs. |
| The report loses its input binding | The receipt records the plan and rail replay hashes, image and mask hashes, output hashes, counts and metrics. |
| The replay touches reserved data | The replay resolves literal development roots and manifest-selected leaves. Every supplied path goes through `developmentPath`. It enumerates no fixture or baseline directories. |
| A green check bypasses the solver | The stage proof counts iterations and changed pixels for every call. Default identity evidence checks the opt-in boundary independently. |
| The scope outgrows the lane | The change adds one local adjustment after the existing competition. The fixed and planted comparison reuses retained raster inputs. |
| A browser port collides | The review binds a free loopback port with `--strictPort` and closes its Chromium instance and Vite server after the check. |

## Implementation

`catalogue:fix --tone-harmonisation` enables the stage through registered cohort removal. The existing competition and optional rail repair supply the fill. The stage measures exterior contacts and solves a screened linear-light RGB offset over fully permitted opaque pixels. It stops boundary guidance at hard luminance or colour edges and reduces conductance across interior edges. Protected pixels, partial permission and alpha are preserved on the independent working and native grids.

The solver adds no network calls, worker requests or packed characters. It passes through the original fill when there is no eligible boundary, the smooth-boundary P90 is below 2 sRGB code values, the numerical solve cannot converge, or the measured smooth step fails to improve. Its 2,000,000-vertex limit bounds optional stage storage by the admitted mask area.

The regression originally failed because the production entry point returned no tone-stage result. The first working integration fixture then took the already-smooth pass-through as designed. The positive fixture now injects a nine-code-value bias into the real competition winner. The stage executes on that input without an additional worker pass. A native Buffer smoke test also caught an alias between the proposed output and incoming fill. The unit test proves that a Buffer-backed input stays byte-identical.

The prepared 52-case rehearsal and the retained mailbox `02`, `04` and `39` entries exercise the ordinary removal route in landing identity. They have no catalogue flag. The positive quality evidence comes from the frozen catalogue drafts and the independent photographic truth plants.

## Offline measurements

| Frozen development inputs | Applied | Mean boundary step | Boundary step P90 |
| --- | ---: | ---: | ---: |
| All delivered fixed drafts | 43/43 | 2.48 → 1.34 | 4.91 → 2.69 |
| Stacked | 24/24 | 2.00 → 1.11 | 4.36 → 2.33 |
| Diagonal | 19/19 | 3.08 → 1.63 | 5.61 → 3.14 |
| Stacked ring-fill subset | 2/2 | 3.38 → 1.34 | 6.17 → 2.78 |

The 43 delivered drafts contributed 135,165 accepted and 65,959 edge-stopped boundary contacts. Five fixed cases had no delivered draft and stayed byte-identical. All 48 preserved exterior RGBA and source alpha. The first run’s median was 550 ms wall and 424 ms CPU per delivered 1 MP draft under shared load. A later solver-only repeat matched all 43 output digests at 398 ms median wall and 402 ms median CPU.

Twenty clean development mailbox photos supplied independent truth. Selection was seeded from the frozen manifest and panel locations were chosen from clean pixels before the solve. The first generator required a naturally occurring dark edge and failed to witness one on a sampled panel. The retained test places the same dark trim outside each planted footprint, uses both signs of an uneven tone bias and compares the solver with a unit-weight ablation. Both arms solved all 20 plants. Mean RGB MAE fell from 7.87 to 1.91. Mean per-photo halo P95 was 40.10 with unit weights and 7.98 with edge stops. All arms preserved the exterior. Fourteen zero-bias controls passed through, and six took the measured correction. Their mean drift was 0.136 sRGB, with a maximum per-photo mean of 1.012.

The separate 4,000 × 4,000 real product photograph reduced planted RGB MAE from 7.89 to 2.23 in 297 ms with zero exterior changes. Its zero-bias control passed through byte-identically.

## Visual and default-path verification

Chromium reviewed whole pairs and native crops at 1440 × 900. Enter and mouse clicks opened the full-resolution images. The 0756 crop lost its large grey fill outlines without a visible dark ring around the lock. The 0231 crop still showed a broad interior tone cloud. The white notch and truncated print remained on 0473, and 0083 still showed red remnants near its rails. The 16 MP planted patch blended more evenly into its surround. The private Vite server and Chromium closed after the review.

The four focused tests and eight packing and catalogue tests passed. Both default catalogue paths matched 30/30 frozen PNG digests. Landing identity compared the merged main revision `dcc4e36b6` with `eda3569b9`. All 94 outputs matched, including `v2-native-3` at native Keep size. The allow-list and both difference arrays were empty. Application typecheck passed after the main refresh. Script typecheck reported the three existing diagnostics in `scripts/catalogueTone/run.ts` and `scripts/generalImageWorker/service.layerSource.process.test.ts`. The lane files were free of conflict markers.

Photographic and timing measurements (`cohortToneResults.json`) · Landing identity receipt (`scripts/engine-eval/identity-receipts/n7tone-landing.json`)

## Reproduction

Use the exact frozen development batch and fixed rail drafts, the literal `catalogue-full/mailboxes` directory, and one explicitly named native development photo. Keep output in the assigned worktree.

```sh
~/.gimpshop-tools/scheduler/slot run --class test -- npx --no-install vite-node --script \
  scripts/catalogue/proof/cohortToneReplay.ts --batch "$BATCH" --rail "$RAIL" \
  --mailboxes "$MAILBOXES" --native "$NATIVE" --out .tmp/cohort-tone-proof
```

The Stage 2 plan’s file list points at `scripts/catalogue/run.ts`. The implemented entry is `scripts/catalogue/consistencyCli.ts` through `cohortMaskIO.ts` and `runCatalogueRemoval`. The existing rail work can precede it, while independently planned artwork and hardware refinements remain separate. The plan’s original prototype script and its exact plant list were unavailable at the explicit paths checked. The fixed drafts are the original frozen set. The seeded 20-photo truth bank is an independent reproduction of the metrics and mechanism.
