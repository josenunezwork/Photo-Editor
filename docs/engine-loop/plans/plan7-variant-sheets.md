# Plan 7 — Variant Sheets: Coarse-to-Fine Visual Control Tuning

**Mechanism.** Replace brittle rule-based parameter heuristics with a general coarse-to-fine visual picker: for any continuous or granular control, render one packed contact sheet of `N` on-device variants, let the vision model pick a winner or bracket an interval, subdivide that range on the next sheet, and stop on the model's own judgement — like a person dragging a handle until it looks right. **First use:** mask extent (`Δpx`) for local removals (`remove-mark`, `inpaint:lama`, `inpaint:donor`, `fill:match-ring`). Three rounds of rule-based mask sizing failed live (`out/p6live.last-message.md`: −8.68 pp vs `main`, grey grille `12/12 → 3/12`, engraved number `10/12 → 4/12`, despite diagonal text `0/16 → 12/16`; `out/p6fix.last-message.md` and `out/p6rev.last-message.md` exposed scope/recovery regressions). Vision models pick well among rendered images and emit coordinates/thresholds poorly. This generalizes to any continuous edit control on arbitrary photos beyond the bench.

## Touch points on `main` (`934f3be44`)

| Area | Files & lines on `main` | Role in Plan 7 |
| --- | --- | --- |
| Flow & loop | `src/automationRuntime/generalImage/layerProgramFlow.ts:328-360,554,1247-1507,1767-2127` | Per-layer competition hook (`runCompetitionSection`), `clampResolvedMatteToUserMask`, cache commit (`1409-1415`), review/repair loop |
| Repair ladder | `src/lib/automation/generalImage/layerProgramRepair.ts:59-76,372-618,646,961-1014` | Replaces blind `+4 px` `expandMatte` (`host:adjust-matte:ring-expand` at `414-417,508-519`) for removal; follow-on controls |
| Competition | `src/lib/automation/generalImage/sources/compete.ts:49-90,137,208-367,379-389,414-547` | `isOnDeviceSource`, ROI dedup (`rastersIdenticalInRoi`), `$0` scoring, existing single-sheet ranker |
| Measured checks | `src/lib/automation/generalImage/measuredVerification.ts:376,1408,1619-1723` | Hard safety guards (`outsideMatte`, `personProtection`); advisory texture metric (`measureRingContrastMatch`) |
| Contact sheet & crops | `src/lib/automation/generalImage/reviewContract.ts:212,421,1115-1122,1302-1477`; `criticCoverageKernel.ts:791,1266`; `generalImageProgramTask.ts:1040-1260` | Existing `buildCandidateContactSheet` (3×2, 384 px tiles, 1184 max edge), `proposeReview`, `rankLayerCandidates`, `repairReviewCrops`, `pairedReviewPreview` |
| Wire & model contract | `scripts/generalImageWorker/modelContract.ts:2066,2118-2166,2295-2302`; `layerProgramContract.ts:278-285,1089-1154,1576-1591,2094-2115`; `protocol.ts:490-497,622-641` | Stateless `mode: 'review'` sheet schema, strict parser, shared sheet edge/label constants (`lessons.md` §2) |
| Worker render & scope | `layerProgramRunner.ts:786-947`; `sources/layerSourceComposite.ts:54-120`; `generalImageProgramWorkerSources.ts:29-210`; `scripts/generalImageWorker/service.ts:1684-1695`; `layerSourceExecutor.ts:149-425`; `matteExpr.ts:22,125-145,306-421`; `sceneModelBuilder.ts:941-971,1390-1445,1521-1545` | Pixel-locked composite, `/v1/layer-source` (`lama`, `donor`, `remove-mark`, `recolor-surface`, `ground-composite`), `MatteExpr` ring ops, `near`/`within` scope bounds |

## 1. Tile content and measured `agy` Gemini image token cost

- **Crop window:** Zoomed 1:1 working-grid crop around the affected matte ROI plus 24–32 px context (reusing `selectPeakDisagreementCrop` at `reviewContract.ts:1185-1283` when the padded ROI exceeds the tile cap).
- **Each tile shows:** The **rendered RESULT** (full on-device edit composited through that variant's matte) plus a subtle 1 px dashed high-contrast **mask outline** placed 2 px outside the variant mask (`ring(+3) \ ring(+2)` or outer boundary hairline) so edge halos and boundary seams remain completely unobstructed while over-wide masks eating adjacent texture are visually obvious.
- **Reference tile:** Top-left slot is always `ORIGINAL` (unmodified crop, no outline), followed by up to 5 shuffled variant tiles (`A`–`E`) in a 3×2 grid.
- **Measured `agy` Gemini image token cost** (`agy` 1.5.19, `gemini-4-neon-low`, effort `low`, stateless fresh sessions, textured PNGs, 0 paid calls):

| Payload (single prompt) | PNG KB | Total input tokens | Cached | Image token delta | Wall ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| `0_images` (text baseline) | 0.0 | 10,357 | 0 | 0 | 3,337 |
| `1× 256×256` / `1× 384×384` / `1× 512×512` | 183 / 408 / 724 | 11,550 / 11,542 / 11,557 | 9,005–9,420 | **+1,193 / +1,185 / +1,200** | 2,733–4,243 |
| `1× 768×512` / `1× 1024×688` / `1× 1184×792` | 1,085 / 1,943 / 2,584 | 11,533 / 11,536 / 11,545 | 9,380–9,420 | **+1,176 / +1,179 / +1,188** | 2,955–3,422 |
| `1× 1536×1024` | 4,332 | 11,536 | 9,349 | **+1,179** | 5,198 |
| `4× 384×384` / `6× 256×256` (separate blocks) | 1,633 / 1,095 | 15,060 / 17,406 | 9,420 / 9,852 | **+4,703 (+1,176/img) / +7,049 (+1,175/img)** | 3,485 / 3,299 |

- **Design consequence:** Vision token cost on `agy` Gemini is **flat ~1,186 tokens per image block** across 256 px to 1536 px and scales linearly with image count (6 separate tiles cost 6× as much). Always pack `ORIGINAL` + up to 5 variants into **ONE 3×2 sheet** (`≤ 1184×792`, matching `CANDIDATE_CONTACT_SHEET_MAX_EDGE` at `reviewContract.ts:1122` and `protocol.ts:490-494`). Keep tiles at **320–384 px** (falling back to 256 px only if PNG > 3 MB) for crisp detail at identical token cost and ~3 s latency.

## 2. The coarse-to-fine loop

- **One control per sheet:** A `VariantControlSpec<T>` defines `{ id, domain, minStep, applyToLayer(layer, value) }`. For removal mask extent, signed working-px offset `Δpx ∈ [-6, +16]` (extendable up to `MAX_MATTE_RING_PX = 64` at `matteExpr.ts:22` if `beyond-high`) compiles to existing `MatteExpr` (`matteExpr.ts:125-145`): `Δpx > 0 → union(base, ring(base, +Δpx))`, `Δpx < 0 → minus(base, ring(base, Δpx))`, `Δpx = 0 → base`. Zero persisted-format or `LayerProgram` schema breaks.
- **Coarse → pick or bracket → subdivide:**
  1. Round 1 renders 5 coarse values spanning the clipped feasible range (e.g. `[-4, 0, +3, +7, +12]` px; values that clip to identical masks collapse before rendering).
  2. Model returns strict JSON (`layer-program-variant-pick`, extending `reviewContract.ts:1376-1477` and `layerProgramContract.ts:1089-1154,1586-1591`, sharing one constant for allowed labels and max edge across schema, parser, worker, and controller):
     - `status: 'good'`, `winner: label` → commit that variant and stop.
     - `status: 'bracket'`, `winner: label`, `bracket: [labelA, labelB]` (or `extend: 'tighter' | 'wider'` at a range endpoint) → subdivide `[value(labelA), value(labelB)]` into up to 4 new interior points + the best anchor (or shift outward once on `extend`), render Round `k+1`.
     - `status: 'indistinguishable'`, `winner: label` → neighbours look identical; pick the tighter/more conservative value of the pair and stop.
- **Stopping rule:** Model judgement stops the loop (owner rule, `lessons.md` §6: no fixed round count or mechanical quality cap). **Safety limits only:** `maxRounds = 4`, discrete floor `|hi − lo| ≤ minStep` (1 px), `remainingModelCalls <= 1` (`generalImageProgramTask.ts:1090-1092`), task deadline, `AbortSignal`, and `steerEpoch` fence (`layerProgramFlow.ts:1294,1336`). Any safety-limit exit retains the latest model-preferred anchor and records the limit name in the attempt ledger.

## 3. Safety by construction

- **Pre-render scope clipping:** Every variant matte is intersected **before** `renderLayerSource` (`layerSourceComposite.ts:54`) with:
  1. **Query `near` box** — persist `near` pixel bounds on the resolved query part in `sceneModelBuilder.ts:1394,1522` (seed-only on `main`) so growth never escapes the scoped box.
  2. **Query `within` part** — clip to `withinPart` mask (`sceneModelBuilder.ts:1390,1440`).
  3. **User selection / permission** — `clampResolvedMatteToUserMask` (`layerProgramFlow.ts:328-360`, `layerProgramRunner.ts:820`).
  4. **Explicit `protect`, `silhouetteProtection`, and people** — `matteExpr.ts:306-326`, `resolveEffectivePersonMask` (`layerProgramFlow.ts:1260-1277`), plus hard `$0` assertions (`outsideMatte.violatedPixels === 0`, `personProtection.violatedPixels === 0` at `measuredVerification.ts:1620-1635`).
  5. **Product boundary rule** — for removals whose grounded seed mask lies outside `product`, subtract `product` only when `atlas.getMask` resolves non-null (avoiding the `p6rev` #1 bug where null `'subject'` zeroed `allowed` and broke 12–16 MP Keep tests).
- **Nothing paid & batch isolation:** Only `isOnDeviceSource` (`compete.ts:137`) enters variant sheets (`0` paid/generative calls). Batch pipelines (`catalogueLayerRunner.ts:370`, `scripts/catalogue/`) call `createLayerProgramRenderer` directly, never `layerProgramFlow.ts`, and remain byte-identical.

## 4. Bias and failure controls

- **Shuffled order & neutral labels:** Permute variant positions with a deterministic task/round-seeded shuffle into labels `A`–`E` (extend `CANDIDATE_LABELS` at `reviewContract.ts:1115` to `['A','B','C','D','E']`). Never print `Δpx` values or `$0` measured scores on tiles or in prompt text so the model judges pixels, not numbers or rank order.
- **Minimum visible difference:** Before rendering, drop variants whose clipped alpha matches another variant; after rendering, deduplicate tiles whose ROI difference is below `minVisibleDelta` (L∞ ≤ 4/255 or < 0.15% pixels with Δ > 6, generalizing `rastersIdenticalInRoi` at `compete.ts:379-389`). If < 2 visibly distinct variants remain in a bracket, stop and keep the tighter anchor.
- **Tile-identical sanity check:** Response schema includes `identicalPairs: [label, label][]`. In the spike, unit/eval suite, and whenever a sheet has a spare slot (`< 5` distinct variants), inject one exact duplicate of a rendered variant under a second shuffled label; if the model fails to flag the pair or claims a defect gap between identical pixels, log a calibration fault and fall back to the conservative/tighter anchor.
- **Blur-preference trap (`R01` grey grille / `L-mailbox-easy`):** Over-wide smooth fills can look "cleaner" while erasing slats, seams, or engraved print. Counter with four layers: (1) `ORIGINAL` adjacent at 1:1 scale; (2) +2 px dashed mask outline exposing over-expansion onto untouched texture; (3) prompt explicitly ranks *zero destruction of original surface texture, grilles, seams, and print* above smoothness and forbids preferring a smeared wider fill over a crisp tighter one; (4) log `gradientRatioError` (`measuredVerification.ts:1408,1681`) as advisory telemetry only — never a hard gate that vetoes a clean visual pick (`lessons.md` §1, `p6rev` #6).

## 5. Where it sits & call/token impact (measured vs estimated)

- **Placement:** Inside `runCompetitionSection` (`layerProgramFlow.ts:1279-1422`), immediately **before** fill-method competition (`runLayerCompetition`, `compete.ts:414`) for on-device removal layers (skipped when `groundingDraftReview` is pending at `1330`). It renders variants on the working crop using the layer's baseline/fastest qualified local fill (`remove-mark` or `lama` via `/v1/layer-source`, `layerSourceExecutor.ts:294-364`), commits the winning `MatteExpr` via an extended `replaceLayerCandidateInProgram` (`layerProgramFlow.ts:554`) and primes `cache` (`1409-1415`) so `executeLayerProgram` avoids re-rendering when fill competition keeps that source. In `layerProgramRepair.ts:414-417,508-519`, a post-review `where` doubt on a removal layer routes to one refinement sheet instead of blind `+4 px` `expandMatte`. Full-draft visual review (`layerProgramFlow.ts:1767-1921`) remains in place until calibrated (`lessons.md` §10).
- **Calls & tokens (measured vs estimated):**
  - **Measured (`agy` probe + `token-audit.md:127`, `review-cost.md:12,64`, `p6live/summary.txt:34`):** 1 packed sheet turn ≈ **13.0–13.8k tokens** (~1,186 vision + ~10.4k ACP base [~9.4k cached] + ~1.5k text/schema); existing `rank` = **13,437 median**; 1 avoided repair + delta-review cycle = **~46k tokens** (21k repair + 25k review; `main` wasted 66.7% of follow-up reviews); `main` removal baseline = **4.10 engine turns/trial** (197 turns / 48 trials), **$0.00 paid**.
  - **Estimated (guessed, unmeasured live):** **1.5–2.0 sheet rounds/removal layer** (+20–27k tokens, +1.5–2.0 calls) minus **0.5–1.0 avoided repair+review cycles** (−23–46k tokens, −1 to −2 calls), with optional single-source reuse of the sheet (−13.4k). Net expected delta: **−0.5 to +1.0 calls/trial (−20k to +14k tokens)**, **$0.00 paid**; worker compute adds 3–5 local crop renders per round (~0.5–2 s/render for `lama`/`remove-mark`).

## 6. Next controls after mask extent (ranked)

1. **Fill method choice** (`compete.ts:284-308`: `donor`, `lama`, `remove-mark`, `match-ring`, `detail`) — already single-sheet ranked; unifying onto variant sheets adds shuffling, identical-tile checks, and removes measured-score priming.
2. **Matte edge / feather** (`featherPx` `opSource.ts:150`, `edgeSoftness` `opSource.ts:229`, `unmixEdges` `compete.ts:258-283`) — directly targets recolor/cutout rim halos that caused 6–8 review loops (`E13`, `review-cost.md:75-81`).
3. **Shadow strength & harmonization** (`contact`, `harmonize` in `compete.ts:314-340`, `generalImageProgramWorkerSources.ts:218-219`, `layerSourceExecutor.ts:278-279`) — continuous `[0, 1]` sliders where `T2-composite` wasted 3 follow-up reviews (`review-cost.md:88-90`).
4. **Exposure / tone amount** (`exposureMilliEv` `opSource.ts:111-122`, `exposure`/`contrast` `layerProgramRepair.ts:300,961-978`) — pure CPU render (0 worker round-trips), fastest possible coarse-to-fine sheet.
5. **Crop / frame margin** (`reframe.margin` `layerProgramTypes.ts:119`, `layerProgramRepair.ts:656,987-1012`) — overview-scale sheet (whole framed output instead of zoomed ROI); lowest urgency because deterministic snap covers most cases.

## 7. Proof, pass/stop conditions, and cheap first spike

- **Cheap first spike (before any engine wiring; $0, ~30–40 `agy` turns):** Standalone dev script over the 12 saved removal photos (`cx-p4ghost2/.tmp/p4ghost2/live-fixtures/` with `truth-mask.png` + `cx-p6live/.tmp/p6live/main-1/runs/` saved sources/drafts). For each photo, start from its grounded mask plus under-sized (`−4 px`) and over-sized (`+8 px`) seeds, render 5 `Δpx` variants locally via `cx-lama1-v4`, pack shuffled 3×2 sheets (`ORIGINAL` + 5 tiles, plus a duplicate-tile subset), and query `agy` `gemini-4-neon-low`. **Spike pass gates:** (a) ≥ 75% picks land within ±2 px of truth/visual optimum; (b) ≥ 90% flag injected duplicate pairs without inventing a gap; (c) 0% choose blur-trap tiles on `R01` grey grille or `L-mailbox-easy` engraving; (d) Round 2 subdivision matches or improves Round 1 in ≥ 80% of bracketed cases. **Spike stop:** If any gate fails, iterate outline/prompt/crop scale offline before writing engine code.
- **Offline admission replay (pre-live gate, `lessons.md` §2, §5):** Before any live run, replay all new sheet request/reply shapes through both `parseGeneralImageModelRequest` (`protocol.ts:529`) and `generalImageLayerProgramReplyAllowed` (`layerProgramContract.ts:1576`); require ≥ 95% admission.
- **Live proof (not simulated rehearsal):** Exact `p6live` protocol (`cx-p6live/.tmp/p6live/run-paired.sh`): 24-trial `p4ghost2` removal schedule (12 tasks × 2 repeats), **twice per arm** (`r1,r2` and `r3,r4` = 48 trials/arm, 156 judge checks/arm) vs `main` (`934f3be44`), `agy-cli` `gemini-4-neon-low`, `--image-provider none --budget-micros 0` ($0 paid), `cx-lama1-v4`, paired photo-cluster 90% bootstrap CI across 10 underlying photos. Fresh held-out confirmation required before landing (owner rule, `lessons.md`).
- **Live pass conditions:** (1) Delivery 48/48 (≥ `main`), 0 alpha/geometry/scope/permission leaks; (2) Paired judge gain ≥ +5.0 pp across both replicates with lower 90% cluster CI > 0 (or ≥ +8.0 pp combined with both replicates positive); (3) No task regresses > 2/12 checks (`R01` ≥ 10/12, `L-mailbox-easy` ≥ 8/12) while improving ghost-prone tasks (`T4`, `R04`, `T3`); (4) Median task time ≤ 1.25× `main` (≤ 118 s); `scripts/catalogue` byte-identical; runtime + worker test suites green.
- **Live stop conditions:** Halt after replicate 1 and do not promote if paired judge gain < 0 pp, non-deliveries > 2/24, median task time > 1.5× `main`, or any scope/permission leak occurs.
