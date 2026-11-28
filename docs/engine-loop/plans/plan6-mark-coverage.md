# Plan 6: Safe Mark Coverage for Structured Removal

**Status:** Plan only (no code). Line citations refer to `cx/plan6` (`6ede4817e`, atop `main` `934f3be44` + `p4salvage2` + `p5texture`).

## 1. Measured Coverage & Residue Split (`main` `934f3be44`, 52-case offline rehearsal)

Measured read-only on the 52-case `main` rehearsal (`934f3be44`; 0 drift vs `cx/p5texture` baseline, run-to-run noise 0). Definitions from `scripts/engine-eval/rehearseStructuredRemoval.py:181-256`: **InkRec** = applied mask recall of `ink > 4`; **Sh/BRec** = recall of `truth > 4 & ink == 0` (planted shadow/bevel + JPEG halo on JPEG groups; `diagonal-multi-surface` has JPEG halo only, no shadow); **Prec** = `|applied ∩ (truth > 4)| / |applied|`; **Ghost** = `unsignedGhostOutlineRatio` split additively on the edge band into `Uncov` (`~applied`) + `Cov` (`applied`), with **OracleG** = ghost of a zero-error fill inside the current mask; **RGB** = `maskedRgbMae` split additively on `truth > 4` into `Uncov` + `Cov`.

| Group | N | InkRec | Sh/BRec | Prec | Ghost | UncovG | CovG | OracleG | RGB | UncRGB | CovRGB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `shadow` | 8 | 0.751 | 0.740 | 0.741 | 0.4903 | 0.2559 | 0.2345 | 0.2557 | 19.18 | 6.89 | 12.29 |
| `uniform` | 6 | 1.000 | — | 0.183 | 0.0418 | 0.0000 | 0.0418 | 0.0000 | 1.99 | 0.00 | 1.99 |
| `wide` | 6 | 0.524 | 0.496 | 0.815 | 0.5809 | 0.4930 | 0.0879 | 0.5018 | 17.97 | 14.42 | 3.54 |
| `badge` | 6 | 1.000 | — | 0.734 | 0.1566 | 0.0000 | 0.1566 | 0.0000 | 16.79 | 0.00 | 16.79 |
| `periodic` | 6 | 1.000 | — | 0.720 | 0.1668 | 0.0000 | 0.1668 | 0.0000 | 9.22 | 0.00 | 9.22 |
| `tight-shadow-stack` | 6 | 1.000 | 0.984 | 0.824 | 0.4527 | 0.0092 | 0.4435 | 0.0077 | 16.04 | 0.05 | 15.99 |
| `emboss-bevel` | 6 | 0.967 | 0.649 | 0.779 | 0.2732 | 0.1144 | 0.1587 | 0.1597 | 9.06 | 3.51 | 5.56 |
| `diagonal-multi-surface` | 4 | 0.511 | 0.483 | 0.698 | 0.6001 | 0.4996 | 0.1005 | 0.5028 | 19.15 | 13.64 | 5.51 |
| `native` | 4 | 1.000 | — | 0.454 | 0.4288 | 0.0000 | 0.4288 | 0.0000 | 17.46 | 0.00 | 17.46 |
| **All 52** | **52** | **0.865** | **0.687** | **0.670** | **0.3475** | **0.1489** | **0.1986** | **0.1552** | **13.97** | **4.19** | **9.78** |

### Three Measured Failure Mechanisms
1. **Sparse SAM fragment short-circuit (7/52 cases — almost all uncovered residue in `shadow`, `wide`, `diagonal-multi-surface`):** On `shadow-04/08`, `wide-16/18/20`, and `diagonal-46/48`, eroded/partial `segmentText` leaves 4–239 px (`InkRec` 0.002–0.064, `OracleG` 0.995–1.001). `sceneModelBuilder.ts:1619` admits any mask `>= 4 px`, `boxOverlapFraction` is 1.0 inside `nearBox`, `count === 'all'` skips `segmentBox` (`:1633`), and `:1755` returns immediately. (Guess/unmeasured: real SAM 3.1 text-mode recall on live wide/diagonal/thin watermarks has not been measured in this table and must be measured on dev photos before live scoring.)
2. **Missed bevel/shadow on `mark-stroke` (3/6 `emboss-bevel` cases):** `emboss-bevel-40/41/44` reach `InkRec` 0.88–0.99 but `Sh/BRec` 0.32–0.46 (`OracleG` 0.22–0.38) because `extractMarkComponentMask` (`sceneModelAnalysis.ts:684,716`) uses one high surround threshold (18–54) and a fixed 2 px dilation, missing 3–4 px shifted bevels + Gaussian tails.
3. **Isotropic over-dilation into solid bricks (`tight-shadow-stack`, `native`, `diagonal-45`):** `overlayStrokeFootprint.ts:461-464` applies symmetric `dilateSquare` (8–24 working px = 32–48 native px on `native-49/51`), giving `fillRatio` 0.98–1.00 (`Prec` 0.15–0.55, bloat 5.3–8.0x). Fusing all 3 lines in `tight-shadow-stack` removes clean inter-line context (`CovG` 0.4435); bricking `native-49/51` erases clean product artwork (`CovG` 0.4288, `collMae` 45.22 on `native-49`). Counterfactual: fixing only the 10 uncovered cases to match covered siblings drops mean ghost `0.3475 -> ~0.2301`; directional tightening on `tight-shadow-stack`/`native` is an unmeasured additional gain (guess: `-0.03` to `-0.06`).

## 2. General Mechanism & Option Selection (a–d)

**Generality:** The fixes address thin/wide/diagonal text, multi-line captions, translucent watermarks, and shadowed/embossed logos across arbitrary real photos (retail listings, studio shots, signage) without tuning to any bench photo or wording.

- **(a) Better segmenter prompting — CHOOSE (Primary):**
  - `sam31Protocol.ts:29` and `sam31Native.py:375-377` already accept `box + foreground[] + background[]` (up to `SAM31_MAX_PROMPTS = 16`), yet `sceneModelWorkerAdapter.ts:147-164` sends empty point lists and `sceneModelBuilder.ts:1633,1762` never prompts interactively for sparse `count === 'all'` text masks.
  - Add `segmentInteractive(prompts, signal)` on `SceneModelTools` (`sceneModelTypes.ts:252-259`) and `sceneModelWorkerAdapter.ts:130-166`. Add zoomed ROI cropping inside `sam31Native.py:372-383` (re-encoding the padded `near` crop at `MAX_SIDE = 1008` when `near` is smaller than 50% of frame so thin glyphs keep full stroke resolution).
  - In `sceneModelBuilder.ts:1593-1778`, when `segmentText` returns a sparse mask relative to `nearBox` (or misses), seed interactive SAM from detected text fragments/stroke centroids: partition wide/diagonal `nearBox` into per-line/per-glyph overlapping strips along its major axis (up to 4), pass each strip box + interior high-contrast stroke foreground points + local-surround background points, and union masks that pass consistency checks (strictly inside `markScope`, reject solid fills matching enclosing `product` colour/fill-ratio). When SAM is absent or still sparse (e.g., offline rehearsal or low-contrast thin strokes), union with bounded, stroke-validated local contrast/chroma evidence clipped strictly to `markScope` — never bypassing SAM first and never letting a same-hue product block pass (`p4review` finding 2). Populate `markCore` (`:1925-1934`) with the tight ink+shadow core so native detail exclusion never flattens clean surround (`p4srev` finding 4).
- **(b) Mark + cast shadow/bevel as one object — CHOOSE (Hybrid directional + second prompted pass):**
  - Replace isotropic `dilateSquare` (`overlayStrokeFootprint.ts:461-464`) with **directional (anisotropic) growth**: `measureTextOverlayDilateRadius` (`:279-413`) already probes 8 `SHADOW_RAY_DIRECTIONS` separately for dark shadow and light bevel/halo tails; return per-direction extents and grow each direction only to its confirmed shadow/bevel tail (keeping unconfirmed directions at a 2–3 px antialias collar). This covers shifted bevels on `emboss-bevel` (also wired from `sceneModelBuilder.ts:1301-1320` / `sceneModelAnalysis.ts:1009-1092`) while preserving clean inter-line strips in `tight-shadow-stack` and fine detail in `native`.
  - When live SAM interactive is attached and directional rays confirm a cast shadow/bevel, run a second prompted SAM pass (`foreground` on shifted shadow/bevel core, `background` on outer clean surround, `box` = `near`) and union its verified pixels inside `markScope`.
- **(c) Planner polygon/boxes — DEFER (not in v1):**
  - `PartQuery` (`layerProgramContract.ts:451-470`) already carries `near: NormRect`, and `modelContract.ts:2130` already asks the planner for it. All 7 offline collapses happened *with* an exact `near` box, and schema churn risks admission failures (`lessons.md §5`). Revisit optional `nearBoxes?: NormRect[]` (seeds only, never rasterised) only if live 24-request tests after (a)+(b)+(d) still show diagonal marks whose single `near` box cannot exclude adjacent product.
- **(d) Post-fill recall self-check triggering regrounding — CHOOSE (Advisory, engine judgement, no fixed count):**
  - `scoreLayerCandidate` (`measuredVerification.ts:1637,1674`) only inspects inside/border of `matte`, so a 4 px mask passes at 0.55–0.62 while leaving 99% of the mark intact.
  - Add a $0 adjacent residual-stroke detector in `measuredVerification.ts` (measuring unmasked pixels inside `markScope`/`near` adjacent to `matte.alpha` whose local contrast, polarity/hue, and stroke width match the removed core). Emit an **advisory `where` doubt** — never vetoing Keep or delivery (ADR 0107).
  - Wire a regrounding host rung in `layerProgramRepair.ts:515-543` and `layerProgramFlow.ts:1036,1140-1245` so when the engine's review/judgement accepts the residual-stroke doubt, it regrounds that query with multi-strip interactive + directional evidence (no fixed retry limit; stops when the engine judges nothing fixable remains, per `lessons.md`).

## 3. Touch Points & Absolute Safety Rules

1. **Scope & product lock (fix `p4srev` findings 1–3 first):**
   - `sceneModelBuilder.ts:784-813` (`overlay-text` alias: clip to `permissionMask` before ranking; keep bounded fallback), `:1381-1386` (apply `markScope` to all overlay nouns + `mark-stroke`), `:1423-1432` & `:1892-1958` (`PartAtlas.isBounded(ref)` + include `'product'` in edge-protected parts when `within` excludes product).
   - `overlayStrokeFootprint.ts:5-12` (fix `isOverlayMarkNoun` to match plurals & `mark(s)`) and `:449-472` (reject solid same-hue product blocks via stroke-width/fill-ratio check before dilation; clip to `permission` at every step).
   - `matteExpr.ts:358,650-662`: set `edge: 'bounded'` whenever `protect`, `hasSubtraction(where)`, OR any leaf in `where` has `atlas.isBounded(ref) === true`, stopping open-edge fitting (`layerSourceComposite.ts:70-92`) and native replay (`operationPlanRunner.ts:229-270`) from leaking outside `near`/`within`/`permissionMask` or onto `product`.
   - `sceneModelAnalysis.ts:27-33,751-765`: conservative inward quantization (`ceil` left/top, `floor` right/bottom) when projecting `near` scopes onto native grids.
2. **Grounding & worker prompting:** `sceneModelTypes.ts:252-259`, `sceneModelWorkerAdapter.ts:130-166`, `sam31Native.py:372-383`, `sceneModelBuilder.ts:1301-1320,1593-1839`, `sceneModelAnalysis.ts:647-734,1009-1092`, `overlayStrokeFootprint.ts:279-473`.
3. **Post-fill recall check & regrounding:** `measuredVerification.ts:1619-1723`, `layerProgramRepair.ts:515-543`, `layerProgramFlow.ts:1036-1256`. Advisory only: if regrounding fails or finds no improvement, keep and deliver the prior valid draft (never refuse).
4. **Batch invariance:** `scripts/catalogue/*` and `methodRun` use Tier-0 parts at `workingSize === nativeSize` with `detail: 'none'` and never invoke `find`/`mark-stroke` overlay grounding; verify 199/199 tests + 60/60 byte-identical digests.

## 4. Ordered Implementation Steps

1. **Close scope & product leaks:** Wire `PartAtlas.isBounded` -> `matteExpr.ts:358` `edge: 'bounded'`, fix `isOverlayMarkNoun`, conservative `near` quantization, `overlay-text` alias clipping, and product protection. Prove with deliberate break-and-restore on all `p4review`/`p4srev` scope tests (`0` exterior/product px).
2. **Directional shadow/bevel growth & stroke validation:** Upgrade `overlayStrokeFootprint.ts` from isotropic `dilateSquare` to directional per-ray growth (keeping 2–3 px collar on non-shadow sides) + stroke-geometry guard against same-hue product blocks; share directional bevel/shadow capture with `mark-stroke` (`sceneModelAnalysis.ts:647,1009`).
3. **Sparse-mask detection & multi-prompt worker SAM (a + b):** Add `segmentInteractive` (`box + fg/bg points`) and zoomed-ROI crop decode in `sam31Native.py` + `sceneModelWorkerAdapter.ts`; in `sceneModelBuilder.ts`, detect sparse `segmentText` masks inside `near`, run strip-partitioned interactive + second shadow/bevel pass (or bounded stroke fallback offline), union with consistency checks strictly inside `markScope`.
4. **Advisory post-fill recall self-check (d):** Add adjacent residual-stroke measurement in `measuredVerification.ts` feeding an advisory `where` doubt and non-vetoing regrounding rung in `layerProgramRepair.ts` / `layerProgramFlow.ts`.
5. **Offline 52-case rehearsal, live-SAM dev ablation, browser check, and batch parity:** Run full 52-case rehearsal, check live SAM 3.1 recall on dev photos (without `erodedSam` mock), verify 1440x900 browser preview/Keep/Undo on >=12 MP dev photos, and confirm 60/60 catalogue digests.

## 5. Offline Pass Thresholds (vs `main`) & Stop Condition

Baseline (`main` `934f3be44`, run-to-run noise = 0): mean unsigned ghost **0.3475**, worst group **0.6001** (`diagonal-multi-surface`), masked RGB MAE **13.969**, delivered **52/52**, exterior RGB & alpha max delta **0**, InkRec **0.865**, Sh/BRec **0.687**, Prec **0.670**.

**Offline pass thresholds (all required before any live/paid run):**
- **Delivered:** `52/52`; **exterior RGB max delta = 0**, **alpha max delta = 0**; **0** leaked pixels in all `p4review`/`p4srev` scope & product tests.
- **Ghost residue:** mean `<= 0.2400` (vs `0.3475`); worst group `<= 0.4200` (vs `0.6001`, beating `tight-shadow-stack` `0.4527`); no group worse than `main + 0.0100`.
- **RGB & coverage:** masked RGB MAE `<= 11.50` (vs `13.969`); mean InkRec `>= 0.95`, Sh/BRec `>= 0.85`, mean Prec `>= 0.67` (no bloat regression).
- **Batch & unit gates:** `199/199` `scripts/catalogue` tests + `60/60` byte-identical digests; `npm run typecheck`, `src/automationRuntime/generalImage`, and `scripts/generalImageWorker` green.

**Stop condition:** Stop and re-plan (no paid calls) if (1) any scope/product guard writes `> 0` outside/product pixels, (2) any offline threshold above is missed after Steps 1–4, (3) any already-covered group (`uniform`, `badge`, `periodic`) regresses `> 0.01` ghost or `> 0.5` RGB MAE, or (4) live SAM 3.1 dev-photo ablation fails to confirm recall gains beyond the offline `erodedSam` mock. Only if all pass does the lane proceed to a single protocol-matched dev + fresh held-out score (accepted only if fresh held-out agrees with zero family alarms).
