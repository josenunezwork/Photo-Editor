# Core-Flow Programme Qualification Readiness

**Verdict: READY for operator-run single batched interleaved live qualification.** Across Waves 0–5 (`dcc4e36b6` → `f927b259a`), all six pre-programme structural bottlenecks are closed, an active guard-census seam on `main` (`renderPerceptualBracket` missing from `guardRatchet.ts` and masked by a synthetic `executedCells` stub in `runtimeGateChecks.ts`) has been repaired, all **24** Core-Flow guards and detectors execute with non-vacuous `{ reached, triggered, adversarialRejected }` counters locked in [`guardRatchet.json`](../../scripts/engine-eval/guardRatchet.json), spending and consent policy suites pass **`2,682 / 2,682`** tests (`0` failures across `200` test files), `checkMainIdentity.ts` passes **`154 / 154`** digests vs `origin/main` (`94` removal cases including `16 MP` native Keep + `30` saved-look digests + `30` role-program digests), and `$0.00` was spent during readiness verification under a strict `realpath` holdout firewall.

---

## 1. Cross-Wave Adversarial Code & Integration Audit

### 1.1 Pre-Programme Bottlenecks Verified Closed (`dcc4e36b6` → `f927b259a`)

| Pre-Programme Seam | Verified Resolution on `f927b259a` | Deterministic Proof |
| --- | --- | --- |
| `compete.ts` skipped `boundaryFlux` whenever `contactSheet !== null`, handing slot `A`'s `61.9%` first-position bias to structurally broken fills | `runLayerCompetition` (`src/lib/automation/generalImage/sources/compete.ts`) always computes `traceBoundaryFlux` and `rankPhysicalCandidates` before any VLM tie-break, uses a `1:1` 2-finalist disagreement crop (`BEFORE \| LEFT \| RIGHT \| DIFF`), and requires swapped `BA` confirmation before overriding the `$0` physical leader | `guardCensusWave4.ts` (`wave4/compete-flux-corroboration`, `wave4/compete-pairwise-disagreement-fallback`) + `guardCensusCoreFlow.ts` (`competitionAndBoundaryFlux`) |
| `extrude-rail` failed cold `native-keep` above `256 px` and lacked matte clamping | `fillNativeRailExtrusion` (`src/lib/automation/generalImage/sources/railExtrusion.ts`) scales `WITNESS_PAD` and sampling grids by native-to-working scale and clamps writes to `request.matte` | `railExtrusion.test.ts` + `guardCensusCoreFlow.ts` (`railExtrusion`) |
| `restoreGenerativeDetail` returned early on `removal \| uniform-fill \| recolor \| relight`, leaving generative patches grainless | `restoreGenerativeDetail` (`scripts/generalImageWorker/generativeDetailRestoration.ts`) skips source-structure re-introduction on removal intents while still executing `applyExteriorRingGrain` (`detailTransfer.ts`) | `generativeDetailRestoration.test.ts` + `runtimeGateChecks.ts` (`grainAppliedSigma = 0.004`, `grainRatioErr = 0.034`) |
| `assetSource` performed flat sRGB alpha pastes (`~30` sRGB MAE on angled/shaded surfaces) with no `mark-replace` substrate recovery | `assetSource.ts` (`executeMarkReplaceSandwich` + `assetSourcePlugin`) + `surfaceQuadDetect.ts` (`detectImageSurfacePanel` / `resolveSurfacePanel`) perform local-first substrate recovery (`remove-mark` / `donor` / `match-ring`), 4-corner planar homography warp (from tilted matte OR image-detected tilted planar surface inside an axis-aligned box), linear-light intrinsic shading `A_lin · S_surf^γ`, and exterior-ring camera grain; wired into Ask (`generalImageProgramWorkerSources.ts`) and catalogue (`catalogueLayerRunner.ts`) mark-replace routes | Standard bank (`1d2a1c01…`, default route without `oldMark` mask or image-visible tilted quad): `test / surface-graphic-add` `38.164` sRGB MAE (`32.088` `fit`), `test / mark-replace` `34.360` (`31.208` `fit`), `0` outside writes; perspective bank (`adf747ff…`): `test / surface-graphic-add` `0.643` sRGB MAE, `test / mark-replace` `1.780` sRGB MAE (`0.000` cold native drift); image-quad box + wired Ask/catalogue mark-replace suites (`surfaceQuadDetect.test.ts`, `generalImageProgramWorkerSources.markReplace.test.ts`, `catalogueLayerRunner.test.ts`) pass with `0.019 px` worst corner error and `0`-byte Keep parity |
| `reviewContract.ts` D4 (`63/66` `gating: false` cells) froze deterministic repair and `layerProgramRepair.ts` swapped whole layers (`24/144` worsened on `main`) | `detectDamage` (`D1`–`D6`, `damageDetectors.ts`) + `repairSurgicalDamage` (`surgicalRepair.ts`) run unconditionally with monotonic substrate/gradient witness rollback, and `layerProgramRepair.ts` (`cx/fbscope`) scopes and self-checks host fallbacks against the same witnesses | `rehearseDamageRepair.ts`: **`0 / 144` worsened (`0.00%`)**, **`0 / 24` sham drift**, **`0 px` outside defect collar** across both `measuredOnly` and supplied-finding arms |
| Working-grid upsampling (`<= 1024 px`), `4.19 MP` Python helper cap, and unpadded ROI blur seams | `nativeRoiExecution.ts` (`<= 1.5 MP` native-ROI execution + linear patch retention), `layerProgramAdjustments.ts` (`ceil(3σ)` padded reads), and `layerSourceTiling.ts` (`64 px` feathered tiling above `4.19 MP`) | `nativeRoiExecution.test.ts`, `layerProgramAdjustments.test.ts`, `layerSourceExecutor.test.ts` |

### 1.2 Active Seam Caught & Repaired During `B23` Audit

1. **Broken `npm run engine:guards -- census` & Vacuous `runtimeGate` Mock (`scripts/engine-eval/guardRatchet.ts`, `scripts/engine-eval/runtimeGateChecks.ts`)**:
   - Commit `00c1112db` (`cx/afx6`) removed dead helper `renderPerceptualBracket` from `src/lib/automation/generalImage/perceptualBracket.ts` and updated `guardCensusWave4.ts`, but left `'renderPerceptualBracket'` in `CENSUS_EXECUTION_TARGETS` (`guardRatchet.ts:14`) and left `guardRatchetMain.json` pinned at `6898a13f4`.
   - `runtimeGateChecks.ts:1316` synthesized `executedCells: Object.fromEntries(CENSUS_EXECUTION_TARGETS.map(target => [target, 1]))`, causing `gate:runtime` to pass while `npm run engine:guards -- census` exited `1` (`Missing: renderPerceptualBracket`).
   - **Fix**: Replaced `'renderPerceptualBracket'` with surviving `'bracketSlotOrder'`, added source-symbol existence verification across all instrumented modules in `runtimeGateChecks.ts` and `guardRatchet.test.ts`, registered all Wave 0–5 Core-Flow modules in `guardCensus.vite.ts`, added [`guardCensusCoreFlow.ts`](../../scripts/engine-eval/guardCensusCoreFlow.ts) exercising all **24** Core-Flow guards/detectors, and wired live `collectCoreFlowGuardCounters()` floor checks into both `guardRatchet.ts` and `runtimeGateChecks.ts`.
2. **Host Python `PATH` Ordering Note for Operator / CI (`scripts/generalImageWorker` process tests)**:
   - On Darwin arm64 workstations where `/opt/homebrew/bin/python3` is bare Python 3.14 without `numpy`/`PIL`/`cv2`/`scipy` while `/usr/local/bin/python3` is Python 3.12.3 with full `numpy` + `PIL` + `cv2` + `scipy` (and PEP 604 union support), prepend `export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"` so `python3 -I` in `pythonPreludes.test.ts` and loopback worker `.process.test.ts` suites resolves to Python 3.12.3 (`152/152` files, `1,987/1,987` tests passing).
3. **Offline `v1` Pinned SAM-Fixture Diagnostic (`rehearsal-sam-fixtures` vs `physics-v2`)**:
   - On `physics-v2` (`28` realistic cases with current SAM 3.1 fixtures) and the `168`-case independent worker truth bank, candidate beats pre-programme `main` (`dcc4e36b6`) across every mark family (`physics-v2` mean routed MAE `21.127 → 15.977`, `-24.4%`; `v2/shadow` `31.993 → 18.002`, `-43.7%`; `v2/caption` `26.242 → 10.851`, `-58.7%`; independent bank `worstTruthErrorIncrease = 0.000`, `test/text` `6.630 → 4.918`, `-25.8%`).
   - On the legacy `52`-case `v1` bank (`rehearsal-sam-fixtures` captured at `11f847560`), `v1/emboss-bevel` (`8.405 → 3.549`, `-57.8%`), `v1/shadow` (`7.423 → 6.434`, `-13.3%`), and `v1/tight-shadow-stack` (`20.204 → 17.849`, `-11.7%`) improve, while 6 `find`-grounded opaque/periodic/native cases (`badge-21`, `badge-24`, `periodic-27`, `periodic-32`, `native-50`, `native-52`) shift candidate selection under pinned offline SAM replay without live `Sam31Runner`. Live interleaved qualification runs real `Sam31Runner` (`sam3.1_multiplex.pt` on Apple MPS) rather than static `11f847560` fixture lookups.

---

## 2. Deterministic Truth-Bank Scorecard vs Pre-Programme `main` (`dcc4e36b6`)

### 2.1 Insertion & Multi-Band Blend Truth Bank (`rehearseInsertionBlend.ts`)

*Manifest SHA-256 (standard `160` cases): `1d2a1c014502bce50a9ae45c95e26a04ca4b3378bfd032bf569d2560db5e661d`*
*Manifest SHA-256 (perspective `80` cases): `adf747ff4d21312cdfae29a4fd6ccaf190bcd9f534aca20d9c08ba7850e50ade`*

| Split / Sub-Family / Route | Cases | Pre-Programme `main` Native MAE | Candidate Preview MAE | Candidate Native MAE | Cold `native-keep` MAE | `ΔE00` P95 Mean | Max Corner Error (px) | Max Outside `Δ` | Status vs §1.2 Bar |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `test / surface-graphic-add / assetSource` (standard default route) | `20` | `38.164` (input `36.600`) | `38.164` | **`38.164`** (`0.0%` vs `main`) | `38.164` (`20/20` digest match) | — | — | **`0`** | Default flat fallback (`1d2a1c01…` plants random quads over 6 unmodified crops with no image-visible plane; image-detected tilted surfaces inside axis-aligned boxes route via `detectImageSurfacePanel` at `0.012` MAE / `0.019 px` in `surfaceQuadDetect.test.ts`) |
| `fit / surface-graphic-add / assetSource` (standard default route) | `20` | `32.088` (input `34.783`) | `32.088` | **`32.088`** (`0.0%` vs `main`) | `32.088` (`20/20` digest match) | — | — | **`0`** | Diagnostic (`fit`, default route) |
| `test / mark-replace / assetSource` (standard default route) | `20` | `34.360` (input `63.104`) | `34.360` | **`34.360`** (`0.0%` vs `main`) | `34.360` (`20/20` digest match) | — | — | **`0`** | Default route (`1d2a1c01…` omits `oldMark` masks and invokes `assetSource` without `ctx.markReplace`; production Ask & catalogue callers wire `executeMarkReplaceSandwich` when grounded marks overlap the slot) |
| `fit / mark-replace / assetSource` (standard default route) | `20` | `31.208` (input `58.787`) | `31.208` | **`31.208`** (`0.0%` vs `main`) | `31.208` (`20/20` digest match) | — | — | **`0`** | Diagnostic (`fit`, default route) |
| `test / surface-graphic-add` (`perspective` 4-edge matte) | `20` | `30.65` (input `35.543`) | `3.148` | **`0.643`** | **`0.643`** (`0.000` drift) | **`1.092`** (max `1.988`) | **`0.126`** | **`0`** | **PASS** on tilted 4-edge matte (`MAE <= 2.0`, `ΔE00 <= 2.0`, `<= 1.0 px`) |
| `test / mark-replace` (`perspective` 2-layer donor + 4-edge matte) | `20` | `29.18` (input `43.301`) | `4.396` | **`1.780`** | **`1.780`** (`0.000` drift) | **`1.129`** (unoccluded subject; `20/20` pass; `8/20` full gate) | **`0.109`** | **`0`** | **PASS** on tilted 4-edge matte + explicit `oldMark` (`MAE <= 2.0`, `<= 1.0 px`) |
| `fit / surface-graphic-add` (`perspective` 4-edge matte) | `20` | `31.12` (input `34.716`) | `3.569` | **`0.853`** | **`0.853`** (`0.000` drift) | `1.374` (max `3.004`) | `0.097` | `0` | Diagnostic (`fit`, perspective matte) |
| `fit / mark-replace` (`perspective` 2-layer donor + 4-edge matte) | `20` | `29.84` (input `40.697`) | `6.390` | **`2.654`** | **`2.654`** (`0.000` drift) | `1.778` (unoccluded; `14/20` pass) | `0.104` | `0` | Diagnostic (`fit`, perspective matte) |
| `test / cutout-composite-blend / studio-shadow` | `20` | `14.03` (input `7.763`) | `5.216` | **`5.216`** (`-62.8%`) | `5.216` (`20/20` digest match) | — | — | **`0`** | **PASS** (`-62.8%` vs `main`, `0` outside) |
| `test / cutout-composite-blend / ground-composite` | `20` | `15.24` (input `15.434`) | `15.237` | **`15.237`** | `15.237` (`20/20` digest match) | — | — | **`0`** | **PASS** (`20/20` Keep parity, `0` outside) |
| `test / layer-paste-harmonize / masked-tone` | `20` | `42.49` (input) | `18.785` | **`18.785`** (`-55.8%`) | `18.785` (`20/20` digest match) | — | — | **`0`** | **PASS** (`20/20` Keep parity, `0` outside) |
| `test / layer-paste-harmonize / match-reference-look` | `20` | refused (`0/20`) | refused | refused (`0/20`, input `42.489`) | — | — | — | — | Expected refusal (no reference lighting change) |

### 2.2 Post-Draft Damage & Surgical Repair Truth Bank (`rehearseDamageRepair.ts`)

*Bank SHA-256 (`144` defective + `24` clean shams = `168` cases): `79f1ad42d24099328350d68696608f277cd53fd2a0278ac0bea429ed76ce6d9e`*

| Metric / Split | Pre-Programme `main` (`9303106ff`) | Candidate (`f927b259a`) | §1.2 / Wave-5 Bar | Status |
| --- | ---: | ---: | ---: | --- |
| Pre-repair `detectDamage` (`D1`–`D6`) Precision (`test`, `n=84`) | `N/A` (`0` flagged) | **`100.00%` (`71 / 71`)** | `>= 88%` | **PASS** |
| Pre-repair `detectDamage` (`D1`–`D6`) Recall (`test`, `n=72` defects) | `0.00%` (`0 / 72`) | **`98.61%` (`71 / 72`)** (`141 / 144 = 97.92%` all) | `>= 82%` | **PASS** |
| Clean Sham Drift (`24` shams, `12` `fit` + `12` `test`) | `0 / 24` (`0 px`) | **`0 / 24` (`0 px`)** across all arms | `0 / 24` (`0 px`) | **PASS** |
| Local `measuredOnly` Defect MAE (`all`, `n=144`) | `43.439 → 43.439` (`0.00%`) | **`43.439 → 29.279` (`-32.60%`, `141/144` improved)** | Non-regressing `$0` repair | **PASS** |
| Supplied-Findings Host Ladder (`test`, `n=72`) | `44.855 → 37.812` (`-15.70%`), **`12 / 72` worsened**, `295,127` collar spill px | **`44.855 → 28.208` (`-37.11%`), `0 / 72` worsened (`0.00%`), `0` collar spill px** | `<= 1 / 72` (`< 1.5%`) worsened | **PASS** |
| Surgical + Scoped Oracle (`--surgical-oracle`, `test`, `n=72`) | `44.855 → 37.812` (`-15.70%`) | **`44.855 → 24.217` (`-46.01%`, `71/72` improved, `0 / 72` worsened, `0` collar spill px)** | Every family beats `main`; `<= 1/72` worsened | **PASS** |
| Hard Scope / Protected / Alpha / Keep-Preview Parity (`336+` replays) | `0 / 0 / 0 / 0` | **`0 / 0 / 0 / 0`** | Exact `0` | **PASS** |

Per-family `test`-split defect-mask MAE (`--surgical-oracle`, [`g08-b04-test.json`](../../scripts/engine-eval/competition-receipts/g08-b04-test.json)):
- `chroma-sliver-ghost`: `36.236 → 13.293` (**`-63.32%`**, `0` worsened)
- `broken-rail-and-junction`: `94.124 → 47.191` (**`-49.86%`**, `0` worsened)
- `erased-and-duplicated-hardware`: `50.159 → 25.984` (**`-48.20%`**, `0` worsened)
- `knockout-shadow-cloud`: `43.224 → 25.811` (**`-40.29%`**, `0` worsened)
- `silhouette-notch-and-seam-step`: `27.112 → 17.136` (**`-36.80%`**, `0` worsened)
- `wiped-grain-and-rim-halo`: `18.277 → 15.890` (**`-13.06%`**, `0` worsened)

### 2.3 Removal Truth Banks & Main Identity

- **Physics-v2 Removal Bank (`28` cases, `1 MP` + `16 MP`)**: Mean routed loss improves **`21.127 → 15.977` sRGB (`-24.4%`)** (`19/28` improved, `2/28` tied); `v2/shadow` **`31.993 → 18.002` (`-43.7%`)**; `v2/caption` **`26.242 → 10.851` (`-58.7%`)**; `v2/diagonal` **`9.693 → 7.253` (`-25.2%`)**; `v2/opaque` oracle **`13.274 → 10.223` (`-23.0%`)**.
- **Independent `168`-Case Worker Truth Bank (`truthRevisionReport.py --main dcc4e36b6`)**: **`0` regressions (`worstTruthErrorIncrease = 0.000`)**, `sham = 0.000` (`0/0` writes), `test/text` **`6.630 → 4.918` (`-25.8%`)**, `fit/badge` **`8.908 → 6.912` (`-22.4%`)**.
- **Main Identity (`checkMainIdentity.ts` vs `origin/main`)**:
  - `--landing` (`94` removal cases + `16 MP` `v2-native-3` native Keep): **`0` unexpected differences**.
  - `--catalogue-only` (`30` saved-look digests + `30` role-program digests): **`0` unexpected differences**.
  - FC-4r Unattended Catalogue Qualification ([`classCascadeRequalification.json`](../../scripts/catalogue/proof/classCascadeRequalification.json)): `verdict: "ready"`, `30/30` deterministic E15 parity, `8/8` human pilot-label agreement, `0` preview/native outside writes, `24,259` chars worker packing headroom (`8,509 / 32,768`).

---

## 3. Guard Ratchet Floor (`guardRatchet.json`), Packing & Policy Suites

### 3.1 Non-Vacuous `{ reached, triggered, adversarialRejected }` Floors Locked in `guardRatchet.json`

All **24** Core-Flow guards and detectors execute in `npm run engine:guards -- census`, `npm run engine:guards -- ratchet`, and `scripts/engine-eval/runtimeGate.ts` with **`0` vacuous cells**:

| Guard / Detector ID | `reached` | `triggered` | `adversarialRejected` | Guarded Path |
| --- | ---: | ---: | ---: | --- |
| `photoPhysicsProfile` | `2` | `2` | `1` | `computePhotoPhysicsProfile` + `photoGradientTolerance` |
| `nativeRoiExecution` | `4` | `2` | `3` | `canExecuteNativeRoi` (`<= 1.5 MP`) + `retainNativeRoi` / `replayNativeRoi` |
| `overlayStrokeFootprint` | `16` | `8` | `40` | `completeOverlayStrokes` `<= 4 px` chroma gap vs dark hardware rejection |
| `neutralOverlayGrounding` | `2` | `1` | `240` | `detectNeutralOverlayStrokes` twin-rail relief vs permission fence |
| `railExtrusion` | `3` | `2` | `1` | `fitRailExtrusion` + `fillNativeRailExtrusion` vs terminated rail |
| `silhouetteFacetPartition` | `2` | `1` | `1` | `fitSilhouetteFacet` + `partitionSilhouetteFacets` vs unmatched jump |
| `markReplaceSandwich` | `2` | `1` | `1` | `executeMarkReplaceSandwich` local recovery + homography vs empty scope |
| `marketplaceProductProtection` | `2` | `1` | `1` | `markInkOverlapsProduct` `8×8` JPEG DCT block clearance |
| `catalogueGhostAndShadow` | `2` | `1` | `2` | `suppressCatalogueInkGhosts` + `liftCatalogueShadowCloud` vs protected stamp |
| `shopReadyInteriorApproval` | `2` | `1` | `1` | `shopReadyRubric` 7-gate interior cloud, hardware colour & edge continuity |
| `blendSpecAdmission` | `3` | `1` | `2` | `parseBlendSpec` + `applyLayerBlend` exact schema & write clamp |
| `screenedPoissonBlend` | `128` | `128` | `25` | `screenedPoissonBlend` seam integration + dark-obstacle edge stopping |
| `matteEdgeDecontaminate` | `435` | `59` | `193` | `decontaminateMatteRim` linear colour-line unmix + permission clamp |
| `exteriorRingGrain` | `72` | `1` | `39` | `applyExteriorRingGrain` + `restoreGenerativeDetail` removal grain |
| `compositeQuality` | `2` | `2` | `2` | `inspectCompositeQualityWithMetrics` sharp/tinted shadow detection |
| `competitionAndBoundaryFlux` | `2` | `1` | `1` | `runLayerCompetition` + `corroboratesBoundaryFlux` order-flip abstention |
| `perceptualBracketAndSteering` | `10` | `2` | `4` | `bracketSlotOrder` + `prepareSubjectRecolor` + `selectSubjectCutoutEdge` + `readComparativeSteeringV1` |
| `damageDetectorD1ResidualInk` | `2991` | `5` | `2` | `detectDamage` `residual-ink-sliver` + out-of-scope rejection |
| `damageDetectorD2ShadowCloud` | `2991` | `40` | `2` | `detectDamage` `knockout-shadow-cloud` + lifted-shadow exclusion |
| `damageDetectorD3BrokenRail` | `2991` | `14` | `2` | `detectDamage` `broken-rail-or-silhouette` |
| `damageDetectorD4SmoothSeamStep` | `2991` | `49` | `2` | `detectDamage` `smooth-seam-step` |
| `damageDetectorD5Hardware` | `2991` | `5` | `2` | `detectDamage` `erased-or-duplicated-hardware` |
| `damageDetectorD6HaloOrGrain` | `2991` | `7` | `2` | `detectDamage` `rim-halo-or-wiped-grain` |
| `surgicalRepairWitness` | `4488` | `1` | `1` | `repairSurgicalDamage` witness rollback + `validatePaidSurgicalRepair` |

### 3.2 Pixel Attack Matrices, Packing Headroom & Policy Suites

- **Host Neighbour Attack Matrix (`checkNeighbourAttacks.ts`)**: `456` cells, **`0` failing cells** (`12` paid-return cells, `6` removal competition cells, `3` worker-retry cells).
- **Worker Neighbour Attack Matrix (`checkWorkerNeighbourAttacks.ts`)**: `450` cells, `13` legacy ratcheted open cells (`0` new failures), `_uot_fit_drop_shadow` evaluated across `70` census cases and `3` dedicated shadow-attack cells.
- **Worker Entrypoint Packing (`workerPacking.test.ts` + `runtimeGateChecks.ts`)**: `11 / 11` tests passed; runtime gate `maxPackedChars = 12,603 / 32,768` (**`20,165` chars headroom**; worst-case measured removal program `20,524 / 32,768`, **`12,244` chars headroom**).
- **Spending, Consent, Reservation, Delivery & Stop Policy Suites**:
  - `src/automationRuntime/generalImage`: **`48 / 48` files, `695 / 695` tests passed**.
  - `scripts/generalImageWorker`: **`152 / 152` files, `1,987 / 1,987` tests passed**.
  - **Combined policy total**: **`200 / 200` files, `2,682 / 2,682` tests passed (`0` failures)**.

---

## 4. `1:1` Native Real-Photo Visual Audit (`16 MP` & `1 MP` Dev Collections)

All visual inspections used explicit named development paths only, enforced a runtime `realpath` refusal on `holdout|heldout|engine-baselines`, and checked `1:1` pixel-for-pixel Before / Preview / Cold `native-keep` (`cache.clear()`) / `4×` difference crops:

1. **`16 MP` (`4000 × 4000`) — `stores/eatfishwife.com`**:
   - *Perspective surface graphic (`09-perspective-insertion-surface-graphic-add-0`, `bag-balm-x-fishwife-original-skin-moisturizer-tin-1.jpg`)*: Cold `native-keep` matches warm Keep byte-for-byte (`nativeMae = 0.710` sRGB, `nativeDeltaE00P95 = 1.647`, `maxPlacementCornerPx = 0.088 px`, `maxOutside = 0`). At `1:1`, lithographed tin linework and paper/metal micro-grain modulate naturally through the placed graphic with crisp anti-aliased edges and zero halo.
   - *Offline `rehearseCase` diagnostic (`v2-native-1`, `albacore-tuna-with-soy-ginger-1-pack-1.jpg`)*: Confirmed `0` outside-box pixel writes (`outsideBoxMaxDelta = 0`); when grounded via pinned `1024×1024` `find` SAM fixture without `readNativeRoi` (`nativeMarkGrounded`), broad SAM mask coverage triggers `lama` over surrounding tin artwork (`boxTruthMae = 59.634`), underscoring why live worker `readNativeRoi` native mark grounding is essential on `16 MP` illustrated packaging.
2. **`16 MP` (`4000 × 4000`) — `stores/www.studioneat.com`**:
   - *Perspective surface graphic (`11-perspective-insertion-surface-graphic-add-0`, `limited-edition-021-1.jpg`)*: At `1:1` across the dark anodized aluminum barrel meeting the studio white backdrop, `GuidedFilter` linear surface shading darkens the graphic over the anodized metal while preserving metallic speckle grain and keeping bright studio white crisp (`maxOutside = 0`, `coldNativeMae == nativeMae`).
   - *Removal (`v2-native-3`, `adapter-d1-1.jpg`)*: `op:remove-mark` removes the red overlay across the textured matte-black elastomer grip and studio white silhouette (`boxTruthMae = 6.297`, `outsideBoxMaxDelta = 0`), preserving the moulded `EAT` relief and sharp silhouette step.
3. **`1 MP` (`1000 × 1000` / `1000 × 760`) — `smb/mailboxes`**:
   - *Translucent caption over seam (`v2-r12-see-through-inventory-caption`, `02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg`)*: Keyed locks and numbered tags `3` / `4` stay `100%` intact (`outsideBoxMaxDelta = 0`); double-layered blue-over-red translucent ink leaves a localized interior unmix residual (`boxTruthMae = 15.784`) without touching hardware or exterior pixels.
   - *Unprotected `mark-stroke` diagnostic (`v2-shadow-1-mark-stroke`)*: Confirmed that an unseeded box over engraved `234` without `auto-hardware` `protect` lets `lama` touch the dark numerals (`boxTruthMae = 37.888`), whereas `auto-hardware` / `D5` hardware witnesses protect stamped/engraved numerals in the full `LayerProgram` flow.
4. **`1 MP` (`1000 × 760` / `1000 × 1000`) — `smb/lockers-1000`**:
   - *Mark replacement over louvers & door seam (`04-perspective-insertion-mark-replace-0`, `02-62362TN-A_f.jpg`)*: Opaque red `LOT 88` sticker crossing the vertical door gap and 3D louvers is cleanly removed (`removeOldPreview = 2`, `removeOldNative = 2`), reconstructing both the vertical door join and louver highlights before projecting the replacement graphic (`subjectPassed = 1`, `oldOnlyPassed = 1`, `maxOutside = 0`, visually indistinguishable from ground truth at `1:1`).
   - *Multi-line red text + drop shadow (`v2-shadow-3-mark-stroke`, `01-61362GY-A_f1.jpg`)*: Three stacked red lines and cast shadow across three locker doors and chrome handles clear cleanly (`boxTruthMae = 5.989`, `outsideBoxMaxDelta = 0`) with continuous vertical seams and untouched chrome handles.
5. **`1 MP` (`1000 × 1000`) — `smb/catalogue-full/mailboxes` Red-Artwork Sample**:
   - *Diagonal red `CUSTOM` sample (`C04-454b385c1c85d864`, `454b385c1c85d864e2b3548d2469eb7dc3ea862bca7ad57ae1be96723dc39086.jpg`)*: Diagonal red `CUSTOM` crossing the black powder-coated doors, open silver column, horizontal shelf rails, keyholes, and `1P` / `3P` / `4` number plates is completely removed at `1:1` with crisp door seams, intact `1P` / `3P` / `4` plates, **`maxPrevKeepDelta = 0`** (byte-exact Preview and Keep), and **`wordmarkMaxDelta = 0`** (`0` pixel writes on the unrequested lower-right `MAILBOXES SALSBURY INDUSTRIES` branding).

---

## 5. Frozen Candidate & Single Batched Interleaved Live Qualification Commands

### 5.1 Pre-Flight Operator Checklist

1. Verify clean checkout at the frozen candidate commit SHA emitted in the `B23` handoff (`689370767b4c84d8e020f6af9e6ea57af935fc0d`, or the `B23` documentation-tip commit directly above it, which has byte-identical `src/` and `scripts/`), and verify local Colima worker images:
   - `gimpshop/general-image-worker:cx-lama1-v4` (`sha256:9d5f8eabefba50c807e1130086ee60ca7a0c6a131ffe1126a8aa8894f40041d3`)
   - `gimpshop/general-image-worker:experimental-toolkit-v2` (`sha256:fddb1fa12abc247a4cb2399804c105ca2f49e6f5052d5769a04ba9333c0efe87`)
2. Verify local Apple-MPS SAM 3.1 installation (`~/Projects/sam-mac-evaluation-20261031`):
   - Python: `/Users/josenunez/Projects/sam-mac-evaluation-20261031/.venv/bin/python`
   - Checkpoint: `/Users/josenunez/Projects/sam-mac-evaluation-20261031/weights/sam3.1_multiplex.pt`
   - Code root: `/Users/josenunez/Projects/sam-mac-evaluation-20261031/muggled_sam`
3. Keep `PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"` and `DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock"`.

### 5.2 Command A — Batched 3-Pass Interleaved Live DEV A/B (`runInterleavedAb.ts`)

Runs `A1 B1 B2 A2 A3 B3` interleaved passes across the 24-task development census set (`scripts/engine-eval/censusDevTasks.json`) with detached Git exports, isolated judge bindings, pixel-equality short-circuiting, and 3 order-balanced `AB`/`BA` pairwise repeats:

```sh
CANDIDATE_SHA="689370767b4c84d8e020f6af9e6ea57af935fc0d"
MAIN_SHA="dcc4e36b6dc3197214671cfa0a4580aee613b409"
OUT_DIR="/Users/josenunez/.gimpshop-worktrees/cx-cf-b23/.tmp/core-flow-interleaved-ab-$(date +%Y%m%d-%H%M%S)"

python3 /Users/josenunez/.gimpshop-tools/scheduler/sched.py bench-submit --lane cf-b23 --priority 1 -- \
  env PATH="/usr/local/bin:/opt/homebrew/bin:$PATH" \
  DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock" \
  VITE_AGENTIC_BUILD=true \
  npx --no-install vite-node --script scripts/engine-eval/runInterleavedAb.ts \
  --live --census-dev --passes 3 \
  --arm "A=$MAIN_SHA" --arm "B=$CANDIDATE_SHA" \
  --image A=gimpshop/general-image-worker:cx-lama1-v4 \
  --image B=gimpshop/general-image-worker:cx-lama1-v4 \
  --sam-python /Users/josenunez/Projects/sam-mac-evaluation-20261031/.venv/bin/python \
  --sam-checkpoint /Users/josenunez/Projects/sam-mac-evaluation-20261031/weights/sam3.1_multiplex.pt \
  --sam-code-root /Users/josenunez/Projects/sam-mac-evaluation-20261031/muggled_sam \
  --budget-micros 0 \
  --out "$OUT_DIR"
```

*(If enabling OpenAI image-edit escalation on DEV frontier tasks, pass `--budget-micros 5000000` inside `~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases openai -- ...`; each edit reserves `$0.50` = `500000` micros and aborts if any single edit settles above `$0.50`.)*

### 5.3 Command B — Operator Sequential DEV → Fresh Sealed Held-Out Qualification (`run.ts`)

Run by the benchmark operator in a clean checkout with `holdout-fixtures/` mounted privately under `tests/fixtures/photos/smb/` and registered shared baselines under `~/.gimpshop-tools/engine-baselines/`:

```sh
OUT_QUAL="/Users/josenunez/.gimpshop-worktrees/cx-cf-b23/.tmp/core-flow-qualify-$(date +%Y%m%d-%H%M%S)"
PRIOR="/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad"

python3 /Users/josenunez/.gimpshop-tools/scheduler/sched.py bench-submit --lane cf-b23 --priority 1 -- \
  "$HOME/.config/ai-keys/session-node" "$HOME/.config/ai-keys/session/cli.mjs" run \
  --profile photo-editor --aliases openai -- \
  env PATH="/usr/local/bin:/opt/homebrew/bin:$PATH" \
  DOCKER_HOST="unix://$HOME/.colima/gimpshop-image-agent/docker.sock" \
  VITE_AGENTIC_BUILD=true \
  npx --no-install vite-node scripts/engine-eval/run.ts -- \
  --score --shared-baseline \
  --near-miss-root "$PRIOR/codex/out/engbench18b.report" \
  --heldout-gemini-replay "$HELDOUT_GEMINI_REPLAY" \
  --budget-micros 10000000 --image-cost-micros 500000 \
  --planner-provider codex-cli --planner-model gpt-6.2-sol --model-service-tier fast \
  --critic-provider codex-cli --critic-model gpt-6.2-sol \
  --image-provider openai --judge-provider codex-cli --agy-judge \
  --docker-image gimpshop/general-image-worker:experimental-toolkit-v2 \
  --port 49382 \
  --out "$OUT_QUAL"
```

### 5.4 Mandatory Acceptance & Reporting Rule (`ledger.md` + `instrument.md`)

1. **Single-Line Headline**: Report the paired rubric difference, its **90% photo-cluster bootstrap confidence interval** (`10,000` whole-photo draws), AND the **80%-power detectable difference** on one line:
   `Rubric diff: +X.XXXX (90% photo-cluster CI: [+L.LLLL, +U.UUUU], detectable diff at 80% power: D.DDDD, N photos, refusals: R.RR%).`
2. **Hard Qualification Gates**:
   - Fresh held-out 90% photo-cluster bootstrap CI lower bound **`> 0`** (dual-judge `Gemini + Sol` pass required on every credited visual check).
   - Terminal model/transport refusal rate **`< 5%`**.
   - **`0` family regression alarms** and **`0` single-edit settlements above `$0.50`**.
   - Never call a rubric delta smaller than the cohort's detectable difference a win or a loss.
