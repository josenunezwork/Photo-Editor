# Implementation Plan (`plan3`): Structured Removal of Text, Marks & Badges on Textured Product Detail

*Baseline: `main` (`e4568e5aa`, post-`p2fix`). Evidence: dev receipts from `cx-p2fix` (`dev-v1`, `dev-v2`), `cx-p2rounds2` (`dev-v1`–`dev-v4`), `cx-revcost1` (`main`, `branch`), and `cx-lean1fix` (`branch`), plus offline measurements on dev photo `tests/fixtures/photos/smb/mailboxes/02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg` (`1000 × 1000`). Zero `heldout/` reads; zero engine edits; zero paid calls.*

**Causes found:** (1) `op:remove-mark` ignores its own `left/top/right/bottom` params while `layerProgramContract.ts` still admits `where: { part: 'whole-photo' }`, leaving zero unmasked context (`measuredMarkRemoval.py:227`), and on localized masks `pairedSurfaceSpan >= 25` (`measuredMarkRemoval.py:263`) rejects translucent overlays over uniform panels (`"Colors"` has `span=6.0`, `fitMae=1.354`) while isotropic `12–16 px` shadow dilation (`overlayStrokeFootprint.ts:455-458`) bloats ~30% lettering strokes to ~73% of the word box and `detail: 'preserve-hf'` + over-broad `struct_guard` freeze letter-shaped ghost outlines; (2) `donorInpaint.py:278-490` fits one rigid global translation across the entire multi-panel word box with no per-tile/neighbour-bay split or perspective scale registration (`ringMae=24.35 > 18.0` on `"Custom"`); (3) `lama_region.py:10-16, 31-32` raises `ValueError` whenever mask span `> 448 px` (`MAX_SIDE=512`, `CONTEXT=32`) or `unknown.all()`, which `bootstrap.py:43-53` converts into `execute:program-error`, and `lama_model.py:107` zeroes every masked pixel with no structural guidance; (4) `fillSource.ts:76-93` silently returns an unchanged copy (`0` changed pixels) when no unmasked pixels exist and falls back to a flat median blob on textured surfaces (`spread > 28`); (5) `layerProgramFlow.ts:517-527, 1371-1373` and `layerProgramRepair.ts:104-111, 136-141` promote per-layer refusals into program-wide blacklists so one layer's refusal kills working tools on sibling layers.

**Chosen mechanism:** Tight stroke-width-scaled + directional-shadow masking (forbidding `whole-photo` on local removal) + uniform-surface-capable unmixing with ghost-free residue cleanup + a new host-shipped structure-continuation solver (`structureInpaint.py`) that continues straight seams, edges, and periodic slats/louvers/mesh across the gap and feeds 1–3 px structural spines as unmasked guidance into a native-resolution tiled LaMa runner (`layerSourceExecutor.ts`, zero Docker rebuild) + per-panel/neighbour-bay registered donor patching (`donorInpaint.py`) + layer-scoped refusals with paid masked edit strictly as the last rung, iterated on a `$0` no-judge synthetic rehearsal harness on dev photos before live verification.

---

## 1. Per-Tool Failure Diagnosis (Receipts, Code & Offline Measurements)

In `cx-p2fix/dev-v2/runs/T3-mailbox-text-02__r1.json`, the planner planned three removal layers (`remove-text-custom`, `remove-text-colors`, `remove-text-available`) and every on-device tool failed in sequence, ending `phase: unsupported` with `0` delivered candidates:

1. `att-1` (`source:op:remove-mark`): refused — `"There is too little opaque context around the mark."`
2. `att-3` (`source:inpaint:donor`): refused — `"No verified same-photo donor patch was available for the masked region."`
3. `att-5` (`source:inpaint:lama`): refused — `"Worker source refused (execute:program-error)."`
4. `att-6/8/10` (`fill:match-ring`): applied with **zero changed pixels** — `"Layer matte is byte-identical to the source with zero changed pixels."`

Earlier runs where the planner grounded localized masks (`p2fix/dev-v1/T3`, `revcost1/main/T3`, `p2rounds2/dev-v3/T3`, `lean1fix/T3`, and `L-mailbox-medium` across all four worktrees) still burned 5–15 calls (`94k–266k` tokens) and finished `partial` (`0.0000` judge on `T3`, `0.3333` on `L-mailbox-medium`) with pale letter-shaped ghosts, dark LaMa blotches, smeared door seams, and obliterated `'U.S. MAIL'` / `'3'` number plates and lock 3.

Cross-checking the receipts against the source code and running the Python solvers offline on the dev mailbox photo establishes every root cause per tool:

### 1.1 Mark Removal / Unmix (`op:remove-mark`)

| Defect | Exact `file:line` | Mechanism & Receipt / Measured Proof |
|---|---|---|
| **`whole-photo` matte leaves 0 unmasked context** | `src/lib/automation/generalImage/operationRegistry.ts:114-120`, `src/lib/automation/generalImage/layerProgramContract.ts:1443-1460`, `src/lib/automation/generalImage/sources/opSource.ts:155-169`, `scripts/generalImageWorker/measuredMarkRemoval.py:224-228` | `GENERAL_IMAGE_OPERATIONS['remove-mark']` still carries legacy v2 prose asking for a `0..10000` `{ left, top, right, bottom }` box; `layerProgramContract.ts` admits `where: { part: 'whole-photo' }` on `op:remove-mark`; `opSource.ts:155-169` **ignores** `params.{left,top,right,bottom}` completely and sends the full `alpha` (`1000 × 1000` all-255). In `measuredMarkRemoval.py:224-228`, `~mask` is all-false, so `near.sum() == 0 < 32` and `far.sum() == 0 < 32`, returning `"There is too little opaque context around the mark."` (`p2fix/dev-v2/T3` `att-1/7/9`). |
| **`pairedSurfaceSpan >= 25` rejects translucent text on uniform panels** | `scripts/generalImageWorker/measuredMarkRemoval.py:263`, `scripts/generalImageWorker/unmixOverlayText.py:245-273` | On localized `"Colors"` (`360..645 × 360..465`), `_uot_estimate_overlay` accurately fits the translucent red ink via its dark-core anchor (`isTranslucent=1, overlayAlpha=0.7107, samplePairs=26, fitMae=1.354, changedPixels=17,509`). Because `"Colors"` sits almost entirely on uniform brushed-aluminum doors, `pairedSurfaceSpan = 6.0 < 25`. Line 263 rejects unmix, and line 274 (`if opaque and ...`) skips LaMa because `opaque == False`, returning `removalMethod = 0` (`"The available methods could not establish a supported removal."` in `p2fix/dev-v1/T3`, `revcost1/main/T3`, `p2rounds2/dev-v3/T3`). |
| **Oversized isotropic dilation bloats ~30% strokes to ~73% slabs** | `src/lib/automation/generalImage/overlayStrokeFootprint.ts:236, 455-458`, `src/lib/automation/generalImage/sceneModelAnalysis.ts:647-734, 1005-1088` | Measured on dev mailbox `02`: actual red fringe strokes are `9,993 px` (`30.7%` of `"Custom"` box; median stroke width `6.0 px`, p90 `10.2 px`). Because a one-sided drop shadow extends `~10–14 px` down-right, `measureTextOverlayDilateRadius` returns `12–16 px` and `dilateSquare` expands **all 8 directions** by `12–16 px`, inflating `"Custom"` to `23,609–26,571 px` (`72.6%–81.8%` of box) — matching `candidate-1`'s measured `70.7%–76.4%` changed-pixel fill ratio across `p2fix/dev-v1/T3`, `p2fix/dev-v2/L-med`, and `revcost1/main/T3`. Likewise `extractSurroundContrastMarkMask` thresholds against one scalar ring median, absorbing dark seams, bevels, and locks on multi-panel surfaces into the removal mask. |
| **Embossed letter-shaped ghost outlines survive unmix** | `src/lib/automation/generalImage/detailTransfer.ts:237-322`, `scripts/generalImageWorker/unmixOverlayText.py:1686-1710, 2596-2621`, `src/lib/automation/generalImage/sources/compete.ts:285-287` | (i) `p2fix/dev-v1/T3`, `p2fix/dev-v2/L-med`, and `revcost1/main/T3` kept `detail: 'preserve-hf'` on `remove-custom`, letting high-frequency transfer re-inject stroke-rim contrast; (ii) `refine_overlay_residue` (`unmixOverlayText.py:2596-2621`) builds `struct_guard` from `edge_range5 > 26` and `_uot_persistent_edges(luma_base)` **without excluding edges generated by the antialiased stroke rim or shadow boundary itself**, freezing a crisp pale outline tracing every removed glyph. |

### 1.2 Donor Inpainting (`inpaint:donor`)

| Defect | Exact `file:line` | Mechanism & Receipt / Measured Proof |
|---|---|---|
| **Single global rigid translation fails on wide, multi-panel, or foreshortened targets** | `scripts/generalImageWorker/donorInpaint.py:24, 278-490`, `src/lib/automation/generalImage/sources/inpaintSource.ts:13-206` | `donor_inpaint` searches ONE rigid shift `(dy, dx)` for the entire word mask (e.g. `325 × 100 px` spanning two doors, a vertical divider, a side bevel, and white studio margin). In 3/4 perspective, adjacent doors differ in apparent width/pitch and carry distinct hardware/numbers (`1`, `2`, `3`, locks). Offline runs on `02-mailbox` confirm: `"Custom"` fails at `ringMae = 24.35 > 18.0`; `"Colors"` barely misses at `ringMae = 18.31 > 18.0`; `"Available"` fails with the bloated `dilate(12)` mask at `ringMae = 20.49 > 18.0` (while tight `dilate(4)` passes at `16.63`!). |
| **No per-tile / neighbour-bay decomposition or perspective scale registration** | `scripts/generalImageWorker/donorInpaint.py:358-490`, `scripts/generalImageWorker/layerSourceExecutor.ts:138-149, 219-238` | `donorInpaint.py` cannot split a wide mark into per-panel or tile sub-masks, cannot query `SceneModel.listGrids()` for symmetric/repeated neighbour cells (next door, next slat), and cannot fit a bounded local scale+translation (`sx, sy`) or horizontal mirror flip to align foreshortened repeating bays. |
| **Empty ring on `whole-photo` matte** | `scripts/generalImageWorker/donorInpaint.py:294-303` | With `alpha = 255` everywhere (`p2fix/dev-v2/T3`), `ring_ys.size == 0 < 8` → `donorApplied = 0`. |

### 1.3 LaMa Local Inpainting (`inpaint:lama`) — The `execute:program-error` Bug

| Defect | Exact `file:line` | Mechanism & Receipt / Measured Proof |
|---|---|---|
| **BUG: Hard `ValueError` on mask span `> 448 px` or `unknown.all()`, hidden as `execute:program-error`** | `runtime/general-image-worker/lama_region.py:6-16, 31-32`, `runtime/general-image-worker/bootstrap.py:43-53`, `scripts/generalImageWorker/layerSourceExecutor.ts:125-136, 239-251, 278-281`, `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts:193-210` | `lama_region.py:6-13` enforces `MAX_SIDE = 512`, `CONTEXT = 32`, and raises `ValueError("The region and its context must fit in a 512-pixel crop")` whenever `min(length, last + 32) - max(0, first - 32) > 512` (i.e. **any mask wider or taller than `448 px`**, including wide headlines across a 1000 px product, multi-word union masks, or `whole-photo` mattes). Line 31–32 likewise raises `ValueError("LaMa requires visible context outside the region")` when `unknown.all()` is true. `bootstrap.py:43-53` converts any uncaught `ValueError` into `diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError' }`, which `layerSourceExecutor.ts:279` reports opaquely as `"Worker source refused (execute:program-error)."` (`p2fix/dev-v2/T3` `att-5`). Neither `generalImageProgramWorkerSources.ts` nor `layerSourceExecutor.ts` tiles masks `> 448 px`, checks `unknown.all()`, or surfaces the cause. |
| **Zero structural guidance + zeroed mask interior smears seams and destroys hardware** | `runtime/general-image-worker/lama_model.py:105-108`, `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts:47, 195` | `lama_model.py:107` sets `features[..., :3][mask] = 0` — unconditionally erasing every masked pixel before FFC layers. Given a bloated 72%-fill mask and only `WORKER_SOURCE_CONTEXT_PAD_PX = 48` of surround, LaMa receives a giant black hole across door dividers, frame moldings, locks, and number plates, producing the dark gray blotches and erased `'U.S. MAIL'` / `'3'` / lock 3 reported in `p2fix/dev-v1/T3`, `revcost1/main/T3`, and `lean1fix/T3`. |
| **Container image constraint (zero-rebuild requirement)** | `runtime/general-image-worker/Dockerfile.lama:5-9`, `scripts/generalImageWorker/pythonPreludes.ts:6-12` | `lama_region.py` and `lama_model.py` are baked inside `gimpshop/general-image-worker:cx-lama1-v4`, and `lama_region.py:56-57` allows **one** `inpaint_local_region` call per experiment. Therefore multi-tile native-res orchestration and structure-guided preprocessing MUST live on the host (`layerSourceExecutor.ts` + host-shipped `pythonPreludes.ts` helper), working immediately on `cx-lama1-v4` with zero Docker rebuild, while also hardening `lama_region.py` in lockstep for future image builds. |

### 1.4 Fill (`fill:match-ring`)

| Defect | Exact `file:line` | Mechanism & Receipt / Measured Proof |
|---|---|---|
| **Silent zero-pixel no-op when surround is empty** | `src/lib/automation/generalImage/sources/fillSource.ts:76-93`, `src/lib/automation/generalImage/measuredVerification.ts:962-976` | When `alpha > 0` across the entire crop (`p2fix/dev-v2/T3`), `rs.length === 0` even after the fallback loop, and line 93 silently returns an unmodified copy of `data` instead of throwing `SourceUnavailableError`. The runner accepts it as an applied render, and `measuredVerification.ts:974` later withholds the draft (`"Layer matte is byte-identical to the source with zero changed pixels."`). |
| **Flat single-median blob on structured surfaces** | `src/lib/automation/generalImage/sources/fillSource.ts:103-138` | `usePlane` disables whenever `spread > 28` (true across any seam, bevel, louver, or door-to-background edge), falling back to a single constant `med` RGB across the whole mask — producing the *"opaque flat gray blob"* that erases plates and seams (`lean1fix/T3` Turns 7–10). |

### 1.5 Planner, Competition & Repair Orchestration

| Defect | Exact `file:line` | Mechanism & Receipt / Measured Proof |
|---|---|---|
| **Per-layer refusals poison tools globally across sibling layers** | `src/automationRuntime/generalImage/layerProgramFlow.ts:517-527, 1257, 1371-1373, 1608`, `src/lib/automation/generalImage/layerProgramRepair.ts:104-111, 136-141` | `collectRefusedRungs`, `runCompetitionSection`, and `GLOBAL_REFUSAL_SOURCE_KINDS` treat **every** refused attempt as a program-wide ban on that `sourceKind`, confounding session-global unavailability (worker lacks LaMa, `imageServicesAllowed === false`) with local region refusals (`pairedSurfaceSpan < 25`, `ringMae > 18`, `> 448 px`). On `T3`: `Custom`'s donor miss (`24.35`) banned `donor` on `Available` (where `donor` passes at `13.03`!); `Colors`'s `span=6.0` banned `op:remove-mark` on `Available` (where unmix passes at `span=64.0, fitMae=1.389`!); and in `p2fix/dev-v2/T3`, `Custom`'s LaMa `program-error` banned `lama` on `Colors` and `Available`. |
| **Removal competition wastes slots on `preserve-hf` and lacks structure-aware solver** | `src/lib/automation/generalImage/sources/compete.ts:284-308`, `src/lib/automation/generalImage/layerProgramContract.ts:1913-1923` | When a removal layer starts with `detail: 'preserve-hf'`, `compete.ts:285-287` uses 2 of 4 slots on `baseline` + `no-hf-detail`, crowding out alternatives and risking HF stroke-ghost re-injection. No structure-continuation candidate exists in `compete.ts`. |
| **Paid masked edit can preempt stronger local rungs** | `src/lib/automation/generalImage/layerProgramRepair.ts:432-444, 604-605`, `src/automationRuntime/generalImage/generalImageProgramTask.ts:838-965` | When `imageServicesAllowed === true`, `layerProgramRepair.ts:439-444` escalates straight to `model:generative-source` after Review 1 on any `inpaint`/`remove-mark` defect, bypassing untried local rungs (such as structure-guided LaMa, registered donor, or matte refinement). Paid masked edit should be strictly the **last** rung after on-device structured tools are exhausted. |

---

## 2. Chosen Design: Unified Structured-Removal Pipeline (General, Zero Per-Photo Rules)

The fix treats **removing text, marks, or badges over textured or structured product detail** as one coherent 6-part architecture where every component improves the entire class (mailboxes, vented/louvered lockers, wood-grain panels, ribbed aluminum, mesh grilles, hardware plates, and high-res product photos) with zero per-photo heuristics or regexes.

```mermaid
flowchart LR
  A["1. Tight Masking\n(stroke-width AA + directional shadow,\nno whole-photo local removal)"] --> B["2. On-Device Structured Competition ($0)\n(detail='none', per-layer scoped refusals)"]
  B --> B1["Upgraded Unmix\n(uniform-panel + ghost-free rim)"]
  B --> B2["Structure-Aware Fill\n(seam/edge + periodic continuation)"]
  B --> B3["Structure-Guided Tiled LaMa\n(<=416px native tiles + unmasked spines)"]
  B --> B4["Registered Multi-Panel Donor\n(tile/bay split + 5-DOF scale/mirror)"]
  B1 & B2 & B3 & B4 --> C["$0 Hard Checks + Continuity Score\n(outsideDelta=0, person=0)"]
  C --> D["Review & Local Repair\n(scoped retries, matte tighten)"]
  D -->|"All on-device rungs exhausted &\nimageServicesAllowed=true"| E["Last Rung: Paid Masked Edit\n(tight where\\protect, consent/ledger,\npixel-locked exterior=0)"]
```

### 2.1 Tight Stroke-Width & Directional-Shadow Masking + Admission Guard

1. **Forbid `whole-photo`/`full-frame` on local removal Sources (`layerProgramContract.ts`, `modelContract.ts`):**
   - Reject any patch layer in `generalImageLayerProgramReplyAllowed` (`layerProgramContract.ts:1443-1460`) whose `source` is `op: 'remove-mark'`, `inpaint: 'donor' | 'lama' | 'structure'`, or `fill: 'match-ring'` when `where` resolves directly to `{ part: 'whole-photo' }` or `{ part: 'full-frame' }` (unless subtracted to a bounded region with `minus`).
   - Update `modelContract.ts:2129` and the LayerProgram metadata description of `remove-mark` so the planner knows `where` MUST be a grounded part (`find`, `mark-stroke`, or numbered pick) — never `whole-photo` — and that `detail: 'none'` is required for removal layers.
   - As defense-in-depth inside `opSource.ts:155-169`: if `op: 'remove-mark'` receives a valid tight normalized `params.{left,top,right,bottom}` strictly smaller than the resolved `alpha` ROI (e.g. from legacy replay), intersect `alpha` with that box when the full `alpha` has `< 32` unmasked surround pixels, rather than feeding an all-255 frame to the worker.
2. **Stroke-width-scaled dilation + directional shadow mask (`overlayStrokeFootprint.ts`):**
   - Replace the isotropic `dilateSquare(core, w, h, radiusPx)` (`overlayStrokeFootprint.ts:455-458`) with a two-part footprint:
     - **Stroke antialias collar:** Estimate median stroke width `sw` from the Euclidean distance transform inside `core` (`2 * median(EDT(core))` on core pixels, bounded `[2, 32]`). Dilate `core` isotropically by **`r_aa = clamp(round(0.35 * sw), 2, 4)` px** (capturing JPEG 4:2:0 chroma subsampling and antialias fringe without swallowing adjacent locks, number plates, or letter counters).
     - **Directional shadow companion:** Extend `measureTextOverlayDilateRadius` with a sibling `measureDirectionalShadowExtents(core, rgba, width, height)` that returns per-direction `(dx, dy, extentPx)` for only the directions in `SHADOW_RAY_DIRECTIONS` meeting support (`extents.length >= minSupport`). Union into `alpha` **only** pixels reachable by shifting `core` along confirmed shadow direction(s) up to `extentPx` **where** local luminance actually dips/rises relative to the clean local surround (`|bgLuma - luma| >= tailDeltaLuma`) — plus a `2 px` feather margin.
     - Expected impact on thin/medium lettering (`02-mailbox` `"Custom"`): edit mask drops from `23,609 px` (`72.6%` of box) to `~12,500–14,500 px` (`~38–44%` of box), keeping adjacent locks, door numbers, and clean metal **strictly outside the mask (byte-exact)**.
3. **Multi-surface-safe `extractSurroundContrastMarkMask` (`sceneModelAnalysis.ts:647-734, 1005-1088`):**
   - When the surround ring of a `near` seed box has `ringSpread > 28` (textured or multi-panel product), use a **3D quantized color-grid outlier test** (same 6-bit RGB occupancy grid + dilation used in `operationRemoval.ts:86-132, 213-246`) instead of a single scalar RGB median, and filter out thin 1–2 px dark seam lines that connect directly across the box perimeter. This keeps door seams, dark recesses, and metallic bevels out of the mark mask.

### 2.2 Upgraded Translucent Overlay Unmixing (Uniform Panels + Zero Rim Ghosts)

1. **Allow uniform-surface translucent unmixing (`scripts/generalImageWorker/measuredMarkRemoval.py:258-272`):**
   - Currently line 263 requires `pairedSurfaceSpan >= 25`, which rejects valid translucent text over a single uniform painted or brushed door (`"Colors"` has `span=6.0`, `isTranslucent=1`, `alpha=0.7107`, `fitMae=1.354`, `pairs=26`).
   - Replace line 263's rigid span check with a general physical-translucency check:
     - Accept unmix (`removalMethod = 2`) when `fit["isTranslucent"] == 1`, `fit["samplePairs"] >= 12`, `fit["fitMae"] <= 3.0`, `fit["changedPixels"] > 0`, AND **either**:
       - `fit["pairedSurfaceSpan"] >= 25` (two-surface contrast anchor), **OR**
       - `fit["hasOpacityAnchor"] == 1` (corroborated dark-core anchor in `unmixOverlayText.py:256`) **AND** `fit["residualChromaP95"] <= 10.0` (unmixing actually removes the ink chroma cleanly) **AND** unmixed interior luminance matches surrounding clean panel luminance within `±14/255` median error (proving the overlay is truly semi-transparent, never misclassifying an opaque painted sticker!).
   - Also pad `dispatchWorkerMarkRemoval` (`generalImageProgramWorkerSources.ts:153`) with up to `96 px` of exterior context (clamped to frame bounds, up from `48 px`) so `_uot_estimate_overlay` and `_uot_fit_drop_shadow` see adjacent contrasting seams/edges/panels even on a tight single-word crop.
2. **Eliminate letter-shaped ghost outlines (`scripts/generalImageWorker/unmixOverlayText.py:2594-2622` + `detail: 'none'`):**
   - In `refine_overlay_residue` (`unmixOverlayText.py:2596-2619`), compute `struct_core` with a **stroke-boundary-aware filter**: an edge pixel within `3 px` of the `stroke_raw` contour or inside `shadow_footprint` is added to `struct_guard` **only if** it belongs to a source-corroborated persistent line (`_uot_persistent_edges` extending outside `stroke_raw` by `≥ 8 px`) or `plate_guard` or `_uot_source_hardware_mask` (rivets/locks/plates). This stops the antialiased edge of a removed letter from guarding itself as a "structural edge" and lets Stage 3's panel harmonic/plane refinement remove the pale letter rim completely while still protecting real door seams, rivets, locks, and `'U.S. MAIL'` plates.
   - In `compete.ts:239, 285-287` and `layerProgramContract.ts`: default `removal` competition candidates to `detail: 'none'` (only offering `preserve-hf` if the layer is NOT a removal Source, or demoting it behind `detail: 'none'`) so `detailTransfer.ts` never re-injects original letter-edge contrast.

### 2.3 Structure-Aware Continuation Fill (`scripts/generalImageWorker/structureInpaint.py`)

Create a new, pure NumPy/SciPy host-shipped Python helper `scripts/generalImageWorker/structureInpaint.py` (registered in `pythonPreludes.ts`, zero Docker rebuild, `< 150 ms` on a `512 × 512` crop, peak RAM `< 60 MiB`) that provides two entry points: `extract_structure_spines(source, mask)` and `structure_inpaint(source, mask)`.

**Algorithm (strictly general across straight seams, door dividers, frame bevels, louvers, slats, ribs, and mesh):**

1. **Structural Line / Seam Detection & Collinear Pairing (`extract_structure_spines`):**
   - Compute luminance `L` and Sobel `(gx, gy)` strictly on clean context `valid = ~dilate(mask, 2) & (alpha >= 240)` within `48 px` of `mask`.
   - Detect strong coherent linear edge pixels (`hypot(gx, gy) >= max(10.0, p85_grad)` and local orientation coherence `>= 0.75` over a `7 × 7` structure tensor).
   - Fit straight lines via the deterministic slope-binned Hough + IRLS solver (generalizing the exact technique already proven in `unmixOverlayText.py:2142-2184` to arbitrary angles: near-vertical `x = m*y + b` with `|m| <= 0.55`, near-horizontal `y = m*x + b` with `|m| <= 0.55`, and diagonal `±45°` bins; capped at `12` lines per crop).
   - **Two-sided crossing verification:** Keep a line ONLY if it has clean inlier support (`≥ 10 px` continuous run) on **both** entry and exit sides of a masked gap (crossing distance `≤ 180 px`), AND the 5-px perpendicular RGB cross-section profiles `(p[-2], p[-1], p[0], p[+1], p[+2])` sampled `2..5 px` outside each side of the mask agree (median absolute difference `≤ 22/255` after subtracting any slow panel illumination drift, with matching step polarity!).
   - **Spine reconstruction:** For each verified crossing line, linearly interpolate the 5-px perpendicular cross-section profile between the entry and exit anchor profiles along the gap using `scipy.ndimage.map_coordinates` (sub-pixel accurate), writing a crisp `3 px`-wide **structural spine** (`spine_mask`, `spine_rgb`) across the masked gap.
2. **Periodic 1D/2D Pattern Continuation (Slats, Louvers, Ribbed Metal, Mesh):**
   - On high-pass luminance `L - gaussian(L, sigma=6)` over `valid`, compute masked FFT normalized autocorrelation for shifts `4 <= hypot(dy, dx) <= 48`.
   - If the top non-zero period vector `(py, px)` achieves normalized correlation `>= 0.55` (confirmed repeating slats, horizontal louvers, vertical ribs, or 2D mesh/perforated grille), propagate clean pixels along `±(py, px)` across `mask` with screened harmonic illumination matching (`_harmonic_illumination_transfer` logic) to construct a phase-locked periodic fill (and mark confirmed ridge/hole spine anchors).
3. **Seam-Partitioned Harmonic Panel Fill + Directional Grain Transfer (`structure_inpaint`):**
   - Remove `spine_mask` from `mask` (`sub_holes = mask & ~spine_mask`). The reconstructed 3 px spines act as **impermeable Dirichlet walls**, partitioning the mask into disjoint connected sub-panels (e.g., Door 1 vs Door 2 vs dark side bevel vs white backdrop) so colours NEVER bleed across a seam!
   - Solve a screened harmonic fill independently per sub-panel using ONLY that sub-panel's clean boundary and its adjacent side of the spine, then transfer high-frequency surface grain from the clean strip on the **same** sub-panel (matching local `std(resid)` and orientation, never copying alien edges).
   - **Invariant:** `output[~mask] = source[~mask]` and `output[..., 3] = source[..., 3]` (100% byte-exact outside `mask`).

### 2.4 Fixed & Structure-Guided Native-Resolution LaMa Runner (`layerSourceExecutor.ts` + `lama_region.py`)

Fixes the `execute:program-error` bug permanently AND upgrades LaMa from a blind smear tool into a **structure-guided, native-resolution** inpaint solver — with **zero Docker image rebuild required**:

1. **Fix `execute:program-error` in host orchestrator (`scripts/generalImageWorker/layerSourceExecutor.ts` & `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts`):**
   - **Pre-flight validation:** Before spawning Docker, verify `mask` has `>= 1` foreground pixel AND `>= 32` unmasked opaque pixels (`~mask & alpha >= 240`). If not, return a clear typed refusal (`"LaMa requires visible unmasked context around the target mask."`) instead of crashing inside Docker.
   - **Generous native-res context window (`generalImageProgramWorkerSources.ts:193-210`):** Increase LaMa context padding from `48 px` to `min(96, floor((512 - maskSpan) / 2))` whenever the mask fits in one 512 px window (`maskW <= 448 && maskH <= 448`) so LaMa sees full door frames, seams, and surrounding texture at **1:1 native resolution**.
   - **Automatic component / tile splitting for masks `> 448 px` (`layerSourceExecutor.ts`):**
     - Partition `mask` into 8-connected components, merging components whose bounding boxes fit together inside `416 × 416` px (leaving `≥ 48 px` clean context per side inside LaMa's `512 px` limit!).
     - If any single component exceeds `416 px` along width or height (e.g. a wide banner or connected cursive word spanning `600 px`), slice it into overlapping strips/tiles of mask span `≤ 384 px` (stride `320 px`, `64 px` overlap, each crop padded to `≤ 512 px` with `≥ 48 px` clean context; cap at `6` tiles per layer).
     - Execute tiles sequentially through `runner.experiment` (1 LaMa call per experiment, honoring `lama_region.py:56-57` and the `512 MiB` RAM cap), updating the working buffer after each tile so subsequent overlapping tiles see clean already-inpainted context, and feather-blending only within the tile overlap inside the original mask.
     - Fallback if a single solid opaque block has zero clean context inside any `512 px` tile (e.g., an interior-only tile of a `500 × 500` solid sticker): downscale the crop+context to fit `512 × 512` (preserving `≥ 48 px` scaled context), run LaMa once, resample back via Catmull-Rom, and paste back strictly inside `mask`.
   - **Lockstep hardening of `runtime/general-image-worker/lama_region.py`:** Add an explicit error/guard and optional `guide_spine_mask` parameter so future image rebuilds stay consistent, and log `diagnostic.exceptionClass` + structured reason in `layerSourceExecutor.ts:278-281` (never hiding future bugs behind an opaque string).
2. **Structure-Guided LaMa (`buildLamaProgram` in `scripts/generalImageWorker/layerSourceExecutor.ts:125-136`):**
   - Inject `structureInpaint.py` into `buildLamaProgram()` via `generalImageShippedHelperSource`.
   - Inside `edit(images, context)`:
     1. Run `spines = extract_structure_spines(source, mask)`.
     2. If `spines["spineCount"] > 0` and `spines["spinePixels"] < 0.45 * mask.sum()`:
        - Create `guided = source.copy()` and write `guided[spine_mask, :3] = spines["spineRgb"][spine_mask]`.
        - Set `lama_mask = mask & ~spine_mask`! Because `lama_model.py:107` zeroes `features[..., :3][lama_mask] = 0`, unmasking the `1–3 px` reconstructed structural spines exposes the exact door dividers, frame rails, and slat lines as **known context** to LaMa's Fast Fourier Convolutions!
        - Call `inpaint_local_region(guided, lama_mask)` (if `lama_mask.any()`), then copy ONLY `mask` pixels into `output` (`output[~mask] = source[~mask]`).
     3. Otherwise run `inpaint_local_region(source, mask)` directly and paste strictly inside `mask`.
   - Record `structureSpinesUsed`, `lamaTiles`, and `inpaintPixels` in `measurements`.

### 2.5 Registered Symmetric / Repeated Neighbour Donor Patching (`scripts/generalImageWorker/donorInpaint.py`)

Upgrade `donor_inpaint` so it succeeds on real repeating products (adjacent mailbox doors, locker bays, slats, louvered banks, mesh panels) where global rigid shifting fails today:

1. **Tile / Panel Sub-Region Decomposition:**
   - When the mask bounding box exceeds `96 px` on either side OR crosses verified structural lines (from `extract_structure_spines`) OR has `> 1` disconnected components, decompose `mask` into local sub-regions:
     - First split by 8-connected components; further partition any component wider/taller than `96 px` along detected structural seam lines or a `72 × 72 px` overlapping grid (overlap `16 px`, capped at `16` sub-regions so total runtime stays `< 1.2 s` via shared full-image FFT features!).
   - Also accept optional `gridNeighborShifts` (derived from `SceneModel.listGrids()` cell bounding boxes when the target sits on a detected regular bank of doors/panes/lockers!) as high-priority candidate shifts alongside FFT peaks.
2. **Bounded 5-DOF Scale + Translation + Horizontal-Mirror Registration:**
   - For each sub-region's top `6` FFT translational candidates (plus any `gridNeighborShifts` and horizontal-mirror candidate for symmetric single products):
     - Refine `(dy, dx, sx, sy)` around `(dy0, dx0, 1.0, 1.0)` over bounded perspective scale `sx, sy ∈ [0.88, 1.12]` using coordinate descent (`step = 0.02 → 0.005` on scale, `0.5 → 0.25 px` on shift) evaluated strictly on the unmasked surround ring via bilinear `_sample_affine_rgb`.
     - This handles the `2–8%` foreshortening between adjacent doors/bays in 3/4 product photography that currently pushes `ringMae` from `~8` up to `20–24`!
3. **Alien-Hardware Rejection & Multi-Bay Consensus:**
   - When copying from a neighbour door (e.g. Door 4 onto Door 2), reject any single donor patch whose interior introduces high-contrast compact objects (a different door number or lock) not supported by the target's surround:
     - Prefer a **pixelwise median across `≥ 2` verified distinct neighbour bays** (already partially implemented at `donorInpaint.py:477-485` for `>= 3`; lower consensus threshold to `>= 2` with median/trimmed-min-gradient selection when `3` aren't available, and check that donor interior `p95` gradient energy does not exceed `2.2×` the target ring's `p95` gradient energy unless the ring itself is periodic!).
4. **Screened Harmonic Illumination Blend + Partial-Coverage Handoff:**
   - Blend each verified sub-region via `_harmonic_illumination_transfer` (already in `donorInpaint.py:88-172`, with smooth overlap feathering between adjacent tiles).
   - **Partial-coverage composition:** If `≥ 50%` of masked pixels find verified donors while remaining sub-regions (e.g. a unique corner near a lock) do not, fill verified sub-regions cleanly and report `donorCoverageFraction` (in `[0, 1]`) plus return an optional `uncoveredMask` / allow `structure_inpaint` to complete the small remainder — instead of throwing away 80% clean donor recovery because one corner had no match! Only refuse (`donorApplied = 0`) when verified coverage is `< 0.50` and `require_verified=True`.

### 2.6 Scoped Refusals, Tool Ordering & Paid Masked Edit as Last Rung

1. **Split Global vs Per-Layer Refusals (`layerProgramFlow.ts`, `layerProgramRepair.ts`):**
   - Introduce `isSessionGlobalRefusal(sourceKind: string, reason: string): boolean`:
     - **Session-global** ONLY when: `sourceKind === 'source:generative'` (consent/spending/off) OR the worker does not advertise that source kind (`unavailable in this session`).
     - **Layer-local** for all data/region refusals (`"too little opaque context"`, `"No verified same-photo donor"`, `"supported removal"`, `"requires visible unmasked context"`, `"tile limit"`).
   - Remove `'source:op:remove-mark'` and `'source:inpaint:lama'` from unconditional `GLOBAL_REFUSAL_SOURCE_KINDS` (`layerProgramRepair.ts:104-111`), scoping them to `layerId` (via `repairLayerLineage`) unless the refusal reason is session-global unavailability.
   - Update `collectRefusedRungs(program, imageServicesAllowed, targetLayerId?)` (`layerProgramFlow.ts:517-527`) and `runCompetitionSection` (`layerProgramFlow.ts:1371-1373`) so local refusals on `layer A` NEVER enter the `refusedSources` set for sibling `layer B`.
2. **`fill:match-ring` Hardening (`fillSource.ts:76-93`, `compete.ts:308`):**
   - In `fillMatchRing`: if `rs.length === 0` after the unmasked fallback loop, **throw `SourceUnavailableError('fill:match-ring', 'Surround-matched fill requires unmasked pixels around the target.')`** instead of returning an unchanged buffer.
   - In `compete.ts:284-308`: replace flat `match-ring` on structured surfaces (`ringColorSpan > 18`) with `inpaint: 'structure'` (our new `structureInpaint.py` candidate), keeping `match-ring` only when the surround is smooth (`ringColorSpan <= 18`) or as a last deterministic fallback when worker sources are offline.
3. **Structured-Removal Competition & Tool Order (`compete.ts`, `measuredVerification.ts`):**
   - Add `'structure'` to the `inpaint` Source union (`{ inpaint: 'donor' | 'lama' | 'structure' }`) and `GENERAL_IMAGE_WORKER_LAYER_SOURCES` (with capability negotiation so older workers that don't advertise `'structure'` skip it cleanly!).
   - For `kind === 'removal'`, force `detail = 'none'` on proposed candidates and propose up to 4 distinct on-device candidates ordered by physical fit:
     1. Baseline (`detail: 'none'`);
     2. `op: 'remove-mark'` (unmix + uniform-panel support + ghost-free residue cleanup);
     3. `inpaint: 'donor'` (registered multi-panel / neighbour-bay donor);
     4. `inpaint: 'lama'` (native-res tiled + structure-guided LaMa) — and `inpaint: 'structure'` (standalone structure-continuation fill) when one of the above is baseline or unavailable.
   - Upgrade `scoreLayerCandidate` (`measuredVerification.ts:1674-1685`) for `kind === 'removal'` by adding a `$0` **structural-edge continuity term** (`measureBoundaryLineContinuity(before, after, matte)`): checks whether strong straight edges entering the matte boundary continue across the matte boundary without collapsing or stepping, directly penalizing flat blobs and smeared door seams before visual ranking!
4. **Paid Masked Edit Strictly as the Last Rung (`layerProgramRepair.ts:432-444, 604-605`):**
   - Remove the early shortcut at `layerProgramRepair.ts:439-444` for `inpaint` / `remove-mark` layers that jumped straight to `model:generative-source` before exhausting untried on-device rungs (`competition-alternative`, `nextDeterministicSource` across `remove-mark` / `donor` / `lama` / `structure`, matte tightening / `protect-ring`, and `model:repair-layer`).
   - Keep `model:generative-source` at `layerProgramRepair.ts:605` as the **last rung** when `imageServicesAllowed === true` and every applicable on-device rung has been tried or refused (or when `model:repair-layer` explicitly selects a `{ generative }` patch after local failure).
   - Ensure the paid masked edit passes the tight stroke-width/protected matte (`where \ protect`, never `whole-photo` unless explicitly authorized by person click scope) through existing consent, reservation ledger, and `enforceServiceCandidatePixelLock` (`generalImageProgramTask.ts:949`) so every product pixel outside the mask stays **byte-exact (`0/255`)**.

---

## 3. Exact Files & Functions to Change or Add

| File | Change Type | Exact Functions / Types to Add or Modify |
|---|---|---|
| `scripts/generalImageWorker/structureInpaint.py` | **New** | Pure NumPy/SciPy helper: `STRUCTURE_INPAINT_REVISION = "structure-inpaint-v1"`, `extract_structure_spines(source, mask)` (orientation-coherent edge detection, multi-angle Hough+IRLS line fitting, two-sided cross-profile pairing, 3-px spine interpolation), `continue_periodic_pattern(source, mask)` (masked FFT autocorrelation for slats/louvers/mesh), `structure_inpaint(source, mask)` (seam-partitioned harmonic fill + per-panel directional grain transfer, exterior byte-exact). |
| `scripts/generalImageWorker/pythonPreludes.ts` | Modify | Register `GENERAL_IMAGE_STRUCTURE_INPAINT_HELPER_NAME = 'structure_inpaint'` and `extract_structure_spines` pointing to `structureInpaint.py` (no Docker image rebuild needed). |
| `src/lib/automation/generalImage/overlayStrokeFootprint.ts` | Modify | Add `estimateMedianStrokeWidth(core, width, height)` and `measureDirectionalShadowExtents(core, rgba, width, height)`; update `overlayStrokeFootprint` to combine stroke-width-scaled AA dilation (`clamp(round(0.35 * sw), 2, 4)`) with directional luma-confirmed shadow mask union instead of isotropic `12–16 px` square dilation. |
| `src/lib/automation/generalImage/sceneModelAnalysis.ts` | Modify | Update `extractMarkComponentMask` and `extractSurroundContrastMarkMask` to use 6-bit RGB surround occupancy grid outlier detection when `ringSpread > 28` and exclude perimeter-connected 1–2 px dark seam lines from mark foreground. |
| `scripts/generalImageWorker/measuredMarkRemoval.py` | Modify | Relax line 263 (`pairedSurfaceSpan >= 25`) to also accept `hasOpacityAnchor == 1` with `residualChromaP95 <= 10.0` and surround-consistent unmixed luma (`<= 14/255` median offset); expose `hasOpacityAnchor` in `unmix_overlay_text` measurements when `report_opacity_evidence=True`. |
| `scripts/generalImageWorker/unmixOverlayText.py` | Modify | (1) Export `hasOpacityAnchor` in `measurements` when `report_opacity_evidence=True`. (2) In `refine_overlay_residue` (`2594-2622`), exclude stroke-rim-parallel edges within `3 px` of `stroke_raw` / `shadow_footprint` from `struct_guard` unless corroborated outside `stroke_raw` by `>= 8 px` persistent lines, `plate_guard`, or `_uot_source_hardware_mask`. |
| `scripts/generalImageWorker/donorInpaint.py` | Modify | Add `decompose_mask_subregions(mask, spine_mask, max_tile=96)`, `_sample_affine_rgb` + bounded 5-DOF `(dy, dx, sx, sy)` (`sx, sy ∈ [0.88, 1.12]`) & horizontal-mirror registration, optional `neighbor_shifts` parameter (from `SceneModel` grids), alien-hardware gradient-consistency rejection + `>= 2` bay consensus median, and partial-coverage handoff (`donorCoverageFraction`, threshold `>= 0.50`). |
| `scripts/generalImageWorker/layerSourceExecutor.ts` | Modify | (1) Add `'structure'` worker source kind (`buildStructureProgram`). (2) Fix `lama` execution: pre-flight context check (`>= 32` unmasked opaque px), connected-component / overlapping `≤ 384 px` native-res tile orchestrator (max 6 tiles, sequential causal update, Catmull-Rom downscale fallback only if a single solid tile has zero context), and inject `extract_structure_spines` into `buildLamaProgram` so verified 1–3 px structural spines are unmasked as guidance for `inpaint_local_region`. (3) Forward optional `neighborShifts` to `buildDonorProgram`. (4) Surface structured refusal details instead of opaque `execute:program-error`. |
| `runtime/general-image-worker/lama_region.py` | Modify | Lockstep hardening for future image rebuilds: accept optional `guide_mask` (unmasked spine pixels still included in paste-back bounds) and explicit descriptive `ValueError` messages on empty context / crop overflow. (Not required for immediate deployment on `cx-lama1-v4`.) |
| `src/lib/automation/generalImage/layerSourceProtocol.ts` | Modify | Add `'structure'` to `GENERAL_IMAGE_WORKER_LAYER_SOURCES` (negotiated via `X-Gimpshop-Layer-Sources`, backward-compatible with older workers), add `structure` request variant, and add optional `neighborShifts?: readonly (readonly [number, number])[]` on `donor` request. |
| `src/lib/automation/generalImage/layerProgramTypes.ts` | Modify | Extend `Source` union: `{ inpaint: 'donor' | 'lama' | 'structure' }`. |
| `src/lib/automation/generalImage/sources/fillSource.ts` | Modify | In `fillMatchRing` (`76-93`), throw `SourceUnavailableError('fill:match-ring', ...)` when `rs.length === 0` instead of returning an unchanged copy. |
| `src/lib/automation/generalImage/sources/opSource.ts` | Modify | In `remove-mark` (`155-169`), if `alpha` has `< 32` unmasked pixels and `params.{left,top,right,bottom}` defines a strictly smaller box, intersect `alpha` with that box; otherwise require grounded non-full-frame matte. |
| `src/lib/automation/generalImage/sources/inpaintSource.ts` | Modify | Route `source.inpaint === 'structure'` to `ctx.runWorkerStructureInpaint` (with lightweight CPU directional-seam + harmonic fallback when worker is absent); pass `neighborShifts` from `ctx.sceneModel?.listGrids()` into `runWorkerDonorInpaint`. |
| `src/automationRuntime/generalImage/generalImageProgramWorkerSources.ts` | Modify | Increase context padding for `remove-mark` (`96 px`) and `lama` (dynamic up to `96 px` within `512 px`, or full bounding box + `64 px` for multi-tile host splitting); wire `dispatchWorkerStructureInpaint` and `gridNeighborShifts` for `donor`. |
| `src/lib/automation/generalImage/layerProgramContract.ts` | Modify | (1) Admit `inpaint: 'structure'` when `scene.inpaintStructureAvailable === true` (wire-compatible). (2) In `layersAdmitted` (`1443-1460`), reject direct `where: { part: 'whole-photo' }` / `{ part: 'full-frame' }` on local removal Sources (`op:remove-mark`, `inpaint:*`, `fill:match-ring`). |
| `src/lib/automation/generalImage/sources/compete.ts` | Modify | For `kind === 'removal'`, default candidates to `detail: 'none'`, include `structure` + `remove-mark` + `donor` + `lama` (keeping `match-ring` only when `ringColorSpan <= 18` or worker sources unavailable). |
| `src/lib/automation/generalImage/measuredVerification.ts` | Modify | Add `measureBoundaryLineContinuity(before, after, matte)` and integrate it into `scoreLayerCandidate` (`1674-1685`) for `kind === 'removal'` so seam-breaking flat blobs and smeared dividers lose cleanly to structure-preserving candidates. |
| `src/lib/automation/generalImage/layerProgramRepair.ts` | Modify | (1) Replace blanket `GLOBAL_REFUSAL_SOURCE_KINDS` (`104-111`) with `isSessionGlobalRefusal(sourceKind, reason)` so local region refusals stay scoped to `repairLayerLineage`. (2) Add `'structure'` to `nextDeterministicSource` & `chooseTouchUpSource`. (3) Move paid `generative-source` escalation strictly after untried on-device removal rungs (remove early jump at `439-444` for `inpaint`/`remove-mark`). |
| `src/automationRuntime/generalImage/layerProgramFlow.ts` | Modify | Scope `collectRefusedRungs` (`517-527`) and `runCompetitionSection` (`1371-1373`) so layer-local refusals never blacklist sibling layers. |
| `scripts/generalImageWorker/modelContract.ts` | Modify | Clarify in LayerProgram `plan`/`repair` metadata that `remove-mark` / `inpaint` always require a grounded target matte (`find` or `mark-stroke`, never `whole-photo`) and `detail: 'none'`, and document `inpaint: 'structure'` when advertised. |
| `scripts/engine-eval/rehearseStructuredRemoval.py` & `.ts` | **New** | `$0` no-judge synthetic structured-removal rehearsal harness planting lettering/marks/badges on clean dev photos and scoring recovery + edge continuity (see §5). |

*(No new `src/` directories are created, so `docs/DIRECTORY_LAYOUT.md` stays valid. Sibling test files: `overlayStrokeFootprint.test.ts`, `sceneModelAnalysis.test.ts`, `fillSource.test.ts`, `inpaintSource.test.ts`, `compete.test.ts`, `layerProgramContract.test.ts`, `layerProgramRepair.test.ts`, `layerProgramFlow.test.ts`, `measuredVerification.test.ts`, `layerSourceExecutor.test.ts`, `donorInpaint_test.py`, `unmixOverlayText_test.py`, `test_measured_mark_removal.py`, `structureInpaint_test.py` [new], `test_lama_region.py`.)*

---

## 4. Invariants & Verification Tests

### Invariants (Kept Without Exception)

1. **Product pixels outside the mask stay byte-exact (`0/255`):** Every new and modified solver (`structure_inpaint`, tiled structure-guided `lama`, registered multi-panel `donor`, upgraded `unmix`, and paid `generative` via `enforceServiceCandidatePixelLock`) enforces `output[~mask] == source[~mask]` and `output[..., 3] == source[..., 3]` on both working preview and native Keep (`clampCropToMatte`).
2. **One Keep = one History command with exact Undo; zero History writes on preview; zero unconsented uploads or spend:** On-device work uploads nothing; paid masked edit fires only when `imageServicesAllowed === true`, strictly as the last rung, inside the reservation ledger and consent bounds, and never at Keep.
3. **No mechanical stop caps & keepable on arrival (ADR 0107):** Loop still terminates only on `clean`, `look`, `cannot-meet` (all applicable rungs exhausted), or safety limits; advisory scores (`scoreLayerCandidate`, `measureBoundaryLineContinuity`) rank candidates and never veto Keep.
4. **General mechanism, zero per-photo rules:** No photo filenames, mailbox/locker task regexes, or hardcoded coordinates anywhere in engine code.
5. **Backward wire compatibility & catalogue parity:** Old workers lacking `'structure'` in `X-Gimpshop-Layer-Sources` fall back seamlessly; zero edits under `scripts/catalogue/` or `catalogueLayerRunner.ts` (`30/30` E15 byte parity unchanged).

### Mandatory Tests (Each Must Fail Without the Change)

- **Python solver unit tests (run via `slot run --class test -- pytest ...`):**
  - `structureInpaint_test.py` (new): synthetic straight vertical/horizontal/angled seams, two-tone panel divider, and periodic louver/slat stripes occluded by a `60 × 40` mark → asserts `outsideMaxDelta === 0`, cross-seam step error `< 6/255`, and periodic phase continuity `< 8/255` vs original.
  - `test_measured_mark_removal.py`: translucent red text over a **uniform** gray panel (`pairedSurfaceSpan < 10`, matching `"Colors"`) → asserts `removalMethod == 2` (unmix succeeds, no longer refused), AND opaque red sticker over uniform gray panel → asserts `removalMethod != 2` (never false-unmixes opaque stickers!).
  - `unmixOverlayText_test.py`: translucent text with offset drop shadow across a real seam → asserts `refine_overlay_residue` removes the letter-rim ghost (`rimMae < 4/255`) while keeping the real crossing seam sharp (`seamContrastRetention >= 0.85`).
  - `donorInpaint_test.py`: (i) `300 × 90` multi-panel mask spanning two bays with `5%` perspective horizontal foreshortening → asserts registered multi-panel donor succeeds (`donorApplied == 1`, `donorVerified == 1`, `maskedMae < 8/255`) where rigid shift failed; (ii) neighbour bay containing an alien high-contrast number plate → asserts consensus/gradient check rejects copying the alien digit onto the target bay; (iii) `outsideMaxDelta === 0`.
  - `test_lama_region.py`: wide `600 × 100` mask and `unknown.all()` input verify explicit error behavior; spine-guided call verifies unmasked spines survive inside LaMa output while exterior bytes stay exact.
- **TypeScript unit & policy tests (run via `slot run --class test -- npx vitest run ...`):**
  - `overlayStrokeFootprint.test.ts`: synthetic thin lettering (`6 px` stroke width) with `(+8, +8)` drop shadow → asserts mask area is `<= 0.55×` old isotropic square dilation, covers `>= 98%` of true stroke+shadow pixels, and excludes a synthetic lock/label sitting `8 px` to the upper-left (`0` overlap).
  - `fillSource.test.ts`: full-mask crop (`alpha = 255` everywhere) → asserts `fillMatchRing` throws `SourceUnavailableError` (never returning 0 changed pixels silently).
  - `layerSourceExecutor.test.ts`: (i) wide `620 × 110` LaMa mask → asserts host splits into `2` native-res tiles `<= 512 px`, runs 2 `runner.experiment` calls, stitches cleanly with `0` `execute:program-error`, and preserves exterior bytes; (ii) all-masked LaMa input → returns typed refusal before spawning Docker; (iii) `'structure'` source dispatches and respects capability advertisement.
  - `layerProgramContract.test.ts`: rejects `where: { part: 'whole-photo' }` on `op:remove-mark`, `inpaint:*`, and `fill:match-ring`; admits `inpaint: 'structure'` when advertised and rejects when omitted.
  - `layerProgramRepair.test.ts` & `layerProgramFlow.test.ts`:
    - Refusal of `op:remove-mark` or `inpaint:donor` on `layer-1` for a local reason does **not** block `op:remove-mark` or `inpaint:donor` on sibling `layer-2` (reproduces the exact `T3` poisoning bug!).
    - When `imageServicesAllowed: true`, `nextRepairWithContext` tries untried on-device structured rungs **before** emitting `model:generative-source`, and emits `model:generative-source` as the last rung once local rungs are exhausted.
    - Deliberate break-and-restore verification on consent/spending/pixel-lock guards if `generalImageProgramTask.ts` or paid dispatch is touched.
  - **Mandatory full policy suites:** Because `src/automationRuntime/generalImage` and `scripts/generalImageWorker` are touched, Codex MUST run `npm run typecheck` and the full `src/automationRuntime/generalImage` and `scripts/generalImageWorker` Vitest folders through `slot run --class test` and report exact pass counts.

---

## 5. No-Judge Cheap Rehearsal Harness (`rehearseStructuredRemoval`)

To let Codex iterate rapidly on mask tightness, unmix, structure continuation, structure-guided LaMa, and registered donor patching **without spending a single model or judge call**, add `scripts/engine-eval/rehearseStructuredRemoval.py` (with a thin TS entry `scripts/engine-eval/rehearseStructuredRemoval.ts` so `overlayStrokeFootprint` and `extractSurroundContrastMarkMask` are tested end-to-end on the exact same pixels).

### 5.1 Synthetic Dev Corpus (36 Deterministic Cases, Strictly DEV Photos Only)

All photo paths pass through `assertDevForgePhotoPath` / `dev_path` (fail-closed refusal of any `heldout/` or `holdout-fixtures` path). Plant marks ONLY on clean textured/structured product regions (avoiding existing red text on `02-mailbox` by using its clean lower doors, plus clean multi-door mailboxes, vented/wood lockers, and 12+ MP store photos):

| Sub-Class | Count | Dev Source Photos (Verified Clean Regions) | Planted Synthetic Mark | What It Directly Stress-Tests |
|---|---:|---|---|---|
| **A. Translucent text + directional shadow across seams & hardware** | 8 | `mailboxes/03`, `05`, `13`, `15`, `18`, `02` (lower clean doors), `lockers-1000/01`, `05` | Anti-aliased coloured lettering (`alpha 0.45–0.75`, stroke width `5–10 px`) + offset Gaussian drop shadow `(dx=+5..8, dy=+5..8)` crossing door dividers, frame bevels, and near locks/numbers | Stroke-width + directional shadow mask tightness, unmix + shadow inversion, rim ghost elimination, hardware preservation |
| **B. Uniform-panel translucent text (`span < 15`)** | 6 | `mailboxes/15`, `16`, `18`, `lockers-1000/02`, `06`, `20` | Translucent red/blue/green lettering sitting strictly on one uniform brushed/painted panel (low background variance) | Fixes the `"Colors"` `pairedSurfaceSpan < 25` refusal bug |
| **C. Wide multi-word / multi-panel headline (`460–680 px` wide)** | 6 | `mailboxes/03`, `15`, `16`, `17`, `lockers/59`, `60` | Single- or two-line text/banner exceeding LaMa's `448 px` single-crop limit across 2–4 bays | Fixes LaMa `execute:program-error`, verifies native-res tiling + multi-panel donor decomposition |
| **D. Opaque badge / plate / sticker over straight seams & wood grain** | 6 | `lockers/59`, `60`, `72`, `mailboxes/03`, `18`, `24` | Opaque rounded plate / price tag / badge (`alpha=1.0`) crossing door joins, frame edges, wood grain, and lock cylinders | Structure-aware seam continuation + structure-guided LaMa spine anchors |
| **E. Opaque logo / sticker across periodic slats, louvers, vents & ribs** | 6 | `lockers/92`, `97`, `mailboxes/06`, `23`, `lockers-1000/29`, `31` | Opaque sticker or bold opaque logo over perforated grilles, horizontal louver banks, and ribbed aluminum | Periodic autocorrelation continuation + registered neighbour-bay donor with perspective scale `sx, sy` |
| **F. 12+ MP high-res real product photos (native Keep check)** | 4 | `listHighResStorePhotos()` (`eatfishwife.com`, `www.studioneat.com`) | Translucent text & opaque sticker planted at native 12+ MP scale | Verifies working-to-native Keep resolution, exterior byte-exactness, memory `< 512 MiB` |

### 5.2 Deterministic No-Judge Scoring Metrics (Computed Against Known Clean Original)

For every case `i`, let `T` be the clean original RGBA, `M_true` be the ground-truth planted mark+shadow mask (`alpha_planted > 4`), `B` be the padded bounding box of `M_true` (`+16 px`), `M_edit` be the engine's resolved edit mask, and `O` be the restored RGBA:

1. **`outsideMaxDelta`** (hard invariant, must be `0`): `max(|O - T|)` over all pixels where `M_edit == 0` (and alpha channel everywhere).
2. **`maskedRgbMae` & `maskedRgbP95`**: Mean and 95th-percentile per-channel absolute RGB error `|O - T|` inside `M_true`.
3. **`maskedDeltaE2000`**: Mean CIEDE2000 colour error inside `M_true` (catches faint tint/ghost casts invisible to raw luma).
4. **`seamContinuityErr`**: On ground-truth structural edge pixels `E_true = M_true & (sobel_mag(T) >= 18)`:
   - Orientation coherence error: `mean(1 - clamp01(dot(grad_O, grad_T) / (|grad_O||grad_T| + 1e-4)))` on `E_true`;
   - Gradient magnitude preservation error: `mean(|sobel_mag(O) - sobel_mag(T)|)` on `E_true`.
   *(Catches flat fills, smeared seams, bent door dividers, and erased louvers immediately without a vision model!)*
5. **`maskBloatRatio` & `collateralCleanMae`**:
   - `maskBloatRatio = sum(M_edit) / max(1, sum(M_true))` (current baseline ~`2.2–2.6×` on thin lettering; target `<= 1.45×`);
   - `collateralCleanMae = mean(|O - T|)` on clean non-mark pixels inside `B \ M_true` (measures collateral damage to locks, numbers, and clean metal inside the word box).
6. **Reliability counts:** `programErrors` (must be `0`), `zeroChangeRenders` (must be `0`), `wallSeconds` per case.

### 5.3 Iteration Command (`$0` Cost, `< 30 s` via Batched Persistent Docker LaMa)

```bash
~/.gimpshop-tools/scheduler/slot run --class test -- \
  npx vite-node --script scripts/engine-eval/rehearseStructuredRemoval.ts \
  --out .tmp/plan3-rehearsal \
  --methods baseline,unmix,structure,donor,lama-guided,routed
```

Runs all 36 cases through one persistent offline LaMa Docker batch (`forgeExecutors.py` pattern) + local Python helpers in ~20–30 s at `$0` API/model spend, printing a per-subclass markdown table comparing `baseline` (current `main`) vs each upgraded solver and the routed winner, plus saving side-by-side 1:1 native crops (`truth | marked | baseline | routed`) for visual inspection.

---

## 6. Targets & Small Live Dev Proof

### 6.1 Offline No-Judge Rehearsal Targets (36 Synthetic Dev Cases, `$0`)

| Metric | Current `main` Baseline (Expected) | Target on `plan3` | Pass Condition |
|---|---:|---:|---|
| `outsideMaxDelta` (all 36 cases) | `0` | **`0`** | Hard `0/255` on 36/36 cases (incl. 12+ MP) |
| `programErrors` (incl. 6 wide `>450 px` cases) | `6+` (all wide LaMa crash) | **`0`** | Zero `execute:program-error` crashes |
| `zeroChangeRenders` | `> 0` on full/refused | **`0`** | Zero silent unchanged outputs |
| Sub-class A+B (translucent text, incl. uniform panels) `maskedRgbMae` | `~14–32` (`B` refuses) | **`≤ 5.0`** (`B` 6/6 unmixed) | ≥ 65% error cut; `0` uniform-panel refusals |
| Sub-class A+B `maskBloatRatio` / `collateralCleanMae` | `~2.3×` / `~4–9` | **`≤ 1.45×` / `≤ 1.2`** | Locks, numbers & counters untouched |
| Sub-class C (wide `>450 px` multi-panel) `maskedRgbMae` | Crash / partial | **`≤ 8.0`** | 6/6 native-res tiled & reconstructed |
| Sub-class D+E (opaque badge over seams / slats / vents) `maskedRgbMae` | `~16–28` | **`≤ 9.0`** | Registered donor + structure-guided LaMa win |
| `seamContinuityErr` (gradient mag err on `E_true`, D+E+A) | High (smeared/flat) | **≥ 40% reduction vs `main`** | Crisp continuous seams, door joins & louvers |
| Median per-case on-device wall time (at 1000 px) | — | **`≤ 4.0 s`** | Responsive interactive feel at the screen |

### 6.2 Small Live Dev Proof on Real Dev Requests (`$0` Paid Image Spend First)

Run only after §6.1 offline targets and unit/policy suites are green. Use `agy-cli` `gemini-4-neon-low` + Gemini 4 Neon Medium evaluator judge, `--image-provider none --budget-micros 0`, zero `heldout/` reads, on the **12 real structured-removal dev tasks + 6 regression-check removal tasks**:

- **Structured-removal targets (12):** `T3-mailbox-text-02`, `T4-mailbox-text-04`, `T5-mailbox-text-39`, `L-mailbox-easy`, `L-mailbox-medium`, `L-mailbox-hard`, plus `R01-grey-grille-price-tag`, `R03-blue-door-joins-stock-label`, `R07-mailbox-vents-sale-mark`, `R09-ribbed-metal-price-tag`, `R11-see-through-shop-caption`, `R12-see-through-inventory-caption`.
- **Plain-removal regression guard (6):** `E04-one-margin-caption`, `E05-both-margin-captions`, `H04`, `T6-badge-55`, `T7-badge-57`, `T8-badge-65`.

| Live Dev Metric (`$0` Paid Spend) | `p2fix` (`dev-v2`) / `main` | Target on `plan3` |
|---|---:|---:|
| Delivery on 18 tasks | `T3` undelivered (`19/20` in `p2fix-v2`) | **`18/18` delivered**, `0` `execute:program-error`, `0` `whole-photo` removal plans |
| `T3-mailbox-text-02` judge check pass & calls | `0.0000` (`0/4`), 4–15 calls | **`≥ 0.5000` (`≥ 2/4`)**, `≤ 6` calls, `0` global tool poisoning across the 3 words |
| `L-mailbox-medium` judge check pass & calls | `0.3333` (`1/3`), 5–10 calls | **`≥ 0.6667` (`≥ 2/3`)**, `≤ 5` calls, visible reduction in letter ghosting |
| Mean judge check pass across all 12 structured-removal tasks | Baseline measured on matched `main` | **Strictly higher (`≥ +0.15` rubric points)** with `0` hardware-preservation regressions |
| Regression guard (`E04`, `E05`, `H04`, `T6`–`T8`) | `1.0000` on `E04`/`E05`/`H04` | **No regression** (`1.0000` maintained) |
| Visual inspection (100% zoom, 1440×900 Chromium + 12+ MP photo) | Text ghosts, smeared doors & erased plates | Crisp continuous door seams, intact locks/plates/louvers, `0/255` exterior change |

### 6.3 Optional Paid-Rung Verification (Only When Authorized With a Hard Cap)

If the follow-on implementation lane is authorized a small hard cap (e.g. `≤ $1.00`, submitted through `sched.py bench-submit`), run `T3-mailbox-text-02` and `T4-mailbox-text-04` with the image provider enabled and verify:
- Paid masked edit fires **only** if on-device structured rungs leave an open synthesis defect (never preempting unmix / structure-guided LaMa / registered donor);
- Paid call uses the tight stroke-width/protected matte (`where \ protect`, never full-frame), settles `≤ $0.10`/edit inside the reservation ledger, and leaves `outsideMaxDelta === 0` (`maxOutsideMaskDelta === 0`).

---

## 7. What We Would Not Build

- **No per-photo rules or product-specific templates** (no mailbox-only detectors, no task-prompt heuristics — every mechanism operates on general edges, seams, periodic patterns, stroke widths, and colour unmixing).
- **No Docker image rebuild blocker:** All new Python logic (`structureInpaint.py`, upgraded `donorInpaint.py`, `unmixOverlayText.py`, `measuredMarkRemoval.py`) and multi-tile LaMa orchestration run through host-shipped `pythonPreludes.ts` and `layerSourceExecutor.ts` on the existing `cx-lama1-v4` image.
- **No mechanical quality stop counter** and **no advisory veto in front of Keep** (ADR 0107, owner rule 2026-11-21).
- **No new npm or Python dependencies** (strictly existing TypeScript + NumPy/SciPy + `big-lama.safetensors`).
