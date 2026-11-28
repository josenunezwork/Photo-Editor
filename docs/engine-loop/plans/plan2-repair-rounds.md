# Implementation Plan (`plan2`): Finding-Ledger Repair, Rollback-on-Regression & Focused Delta Review

**Chosen mechanism:** Stateful finding-identity ledger + root-lineage repair with monotonic rollback on regression + `$0` full-history digest & finding-region delta gates + zero-extra-call feasibility gating + focused crop-only delta reviews (zero mechanical round caps).
**Expected saving (replayed on the 20 matched `main` `b82077aae` dev receipts):** **16–18 fewer model calls** (`86 → 68–70`, **−18.6% to −20.9%**), **11–13 of 18 follow-up reviews removed** (`4/4` post-review ranks + `1` repeat-source repair + `9–10/12` definitely wasted reviews + `2–3` redundant `_over` child-ladder reviews), and **~404k–478k fewer tokens (22.9%–27.1% of 1,764,753)** with **0 good rounds lost**, **Ready ≥ 11/20**, and wasted follow-up review share cut from **66.7% (12/18)** to **≤ 25%**.

---

## 1. Diagnosis From Main (`b82077aae`) & Branch (`e4bfa7b9e`) Receipts

On the 20 dev frontier tasks on `main` (`86` calls, `1,764,753` tokens, `11/20` Ready, judge mean check pass `0.6417`), post-first-review turns consumed **30 calls and 672,175 tokens (38.1% of total tokens)**:

- **18 follow-up reviews (`446,794` tokens):** average **22,711 input + 2,110 output = 24,822 tokens/call** (**91.5% input**). **12/18 (66.7%, `290,041` tokens)** were definitely wasted (discarded or byte-identical); **4/18 (`104,364` tokens)** were intermediate steps on `E13`; only **1/18** (`L-grounding-hard` R2, `25,789` tokens) checked a changed draft that finished better (`Partial → Ready`).
- **4 post-review candidate ranks (`55,620` tokens):** `E13` T6 (`14,420`), `L-mailbox-medium` T4 (`13,934`), `T2-composite` T5 (`13,569`), and `T2-composite` T8 (`13,697`) — all triggered solely because repair created new layer IDs missing from `competedLayerIds`.
- **8 post-review model repairs (`169,761` tokens):** 4 returned `cannot-meet` (`E07` T5, `E14` T3, `H09` T3, `T3` T6 = `81,653` tokens) *after* unhelpful host rungs had already burned 25k-token follow-up reviews; 1 (`L-mailbox-medium` T9, `21,952` tokens) re-proposed `inpaint:lama` on a layer where `inpaint:lama` had already failed with gating hardware damage; 1 (`H06` T3, `21,889` tokens) produced a byte-identical draft because `spliceLayerProgramRepair` silently drops `replacementLayers` on `__reframe__`; 1 (`T2-composite` T7, `21,583` tokens) genuinely resolved the floor cutoff and added the contact shadow, only to be **thrown away** by `compareLayerProgramVerdicts` tying `1 doubt == 1 doubt` against C1.

Cross-checking the pixel diffs of every saved candidate PNG on `main` and `p1decisions` (`25` follow-up reviews, `13/25` definitely wasted = `326,753` tokens) reveals six general, photo-independent structural defects in the repair/review loop:

1. **`host:touch-up-over` spawns a runaway child ladder and re-enters competition ranking.** `applyHostRepairStep` creates `${target.id}_over_${seq}` with `over: target.id`. That ID is absent from `competedLayerIds` (causing fresh `rank` calls) and absent from `Attempt.replacementLayerIds`, so `triedRungsForLayer` starts blank and runs an entire second repair ladder (`protect-ring → competition-alternative → model:repair-layer`) on the overlay (`E13` R4–R7 + T6 + T10; `L-mailbox-medium` R2–R6 + T4 + T9; `T2` T5 + R3).
2. **No rollback on regression.** `layerProgramFlow.ts:1758` keeps `bestProgram` when a repair makes the draft strictly worse, yet keeps mutating the **regressed `program`** forward, chasing new defects introduced by the failed repair (`L-mailbox-medium` C2→C3→C4→C5→C6 after LaMa destroyed locks/label 2; `E13` C2→C8 after `protect-ring`/`ring-expand` added top/bottom strips; `p1decisions` `L-grounding-medium` C3→C4 after model repair added a mid-locker cutoff).
3. **Blind `$0` host rungs run where they cannot physically address the finding.**
   - `applyHostRepairStep` hardcodes `{ kind: 'mark-stroke', near: doubt.box }` (`layerProgramRepair.ts:713`) for every `touch-up-over` — even on `ground-composite` tonal seams (`T2` C4 changed only **55 pixels**, 33 px `>3`, on a 1,000-px-tall vertical cutoff!).
   - `chooseTouchUpSource` picks `inpaint:lama` even when competition just rejected `lama` on that exact layer for corrupting hardware (`L-mailbox-medium` T2 → C2).
   - `tryProtectRingStep` adds a 2 px outer perimeter ring when `layer.protect` is absent — useless for interior synthesis corruption when every alternative synthesis source is already refused (`E07` R2, `T3` R2, `p1decisions` `H09` R2).
4. **Single-slot `lastReview` misses non-consecutive repeats and ineffective-region repairs.** `layerProgramFlow.ts:890` stores only the immediately previous digest (catching consecutive 0-px repeats like `H06` C1→C2 and `T2` C2→C3), not full-session digests or zero/negligible change inside the finding's box.
5. **Every follow-up review pays full whole-photo input and output tokens with anonymous findings.** Even when a repair touched `< 0.1%` of pixels (`E13` C4–C7: `37×36` px lock box; `p1decisions` `H07` C3–C5: `15×83` px handle fringe; `p1decisions` `L-grounding-hard` C4–C5: `14×30` px pant leg), `defaultReviewFn` re-sends full 1024 px overviews + 4–7 whole-program coverage tiles (`22.7k` input tokens) and asks for an anonymous fresh full-photo audit, losing finding continuity across rounds.
6. **Two contract bugs waste repair turns outright:** `spliceLayerProgramRepair` (`layerProgramRepair.ts:808-815`) discards `replacementLayers` when `targetLayerId === '__reframe__'` (`H06` T3), and `compareLayerProgramVerdicts` (`reviewContract.ts:892-898`) ties core-goal (`intent`/`edit-effect`) failures equally with minor localized `seam` fringes (`T2` C5 discarded in favour of C1).

---

## 2. Evaluation of Directions (a)–(e) Against the Receipts

Every direction is evaluated on the **18 follow-up reviews on `main`** (`12` definitely wasted = `290,041` tok; `4` intermediate = `104,364` tok; `2` retained = `52,389` tok, of which only `L-grounding-hard` R2 improved finish `Partial → Ready`), plus cross-checked against the **25 follow-up reviews on `p1decisions`** (where `H07` R2–R5 and `L-grounding-hard` R2–R4 are good `Partial → Ready` wins).

| Direction | Mechanism Evaluated | Main Wasted Reviews Removed (of 12) | Main Other Reviews / Calls Removed | Main Token Saving | Good Rounds Lost (Main / Branch) | Assessment |
|---|---|---:|---|---:|---:|---|
| **(a)** Digest & crop identity reuse | Expand `lastReview` to full-history `reviewedByDigest` Map + unchanged target-region crop reuse. | **0** by full-frame bytes alone (`lastReview` already caught `H06` C2, `T2` C3); **1–2** with unchanged finding-box reuse (`T2` R3, `L-mailbox-medium` R5). | `0` ranks/repairs. | `0` (bytes alone) to **`46,013`** (with unchanged box). | **0 / 0** (provided threshold stays conservative: `branch` `L-grounding-hard` C4→C5 changed only 27 px `>3`, maxDelta `25`, on the pant-leg halo!). | **Include as foundational guard** (essential once rollback-on-regression can revisit earlier rasters `A → B → A`), but insufficient alone. |
| **(b)** Pre-repair feasibility check | *(b1)* Separate LLM pre-flight call before host rungs. *(b2)* Zero-extra-call: deterministic host-rung applicability + explicit feasibility / no-repeat source enforcement inside `model:repair-layer`. | *(b1)* Would **add** `+21k` calls on 1-step host wins. *(b2)* **3–4/12** (`E07` R2 `25,242`, `T3` R2 `24,605`, `L-mailbox-medium` R6 `22,537`, optionally `L-mailbox-medium` R2 `21,731` via competition-rejected source filter). | `1` repeat-source repair (`L-mailbox-medium` T9 `21,952`); on `branch` also removes `H09` R2 (`27,108`). | **`94,336–116,067`** (`(b2)`). | **0 / 0** (`L-grounding-hard` uses untried `competition-alternative`, untouched; `T2` T7 uses genuinely new segmented matte). | **Include `(b2)` (zero-extra-call)**; reject separate LLM pre-flight `(b1)` because it penalizes `$0` host wins. |
| **(c)** Post-repair finding-region pixel delta gate | Compare `prevRaster` vs `afterRaster` inside targeted finding's box (padded 8 px) before calling `review`. No measurable change → mark rung ineffective for that finding, rollback, advance or stop. | **1–2/12** (`T2` R3 `25,595` [only 33 px `>3` on floor cutoff]; `L-mailbox-medium` R5 `20,418` when occluded by `_over_2`). On `branch`: `L-grounding-medium` R4 (`26,193`, 36 px `>3`, maxDelta `5`). | `0` ranks/repairs (directly prevents no-op review calls and closes dead rungs cleanly). | **`25,595–46,013`** on main (+`26,193` on branch). | **0 / 0** if guarded by `maxDelta <= 3 || changedGt3 === 0` unconditionally, and sparse-speck rule (`changedGt3 < 64 && frac < 0.002`) ONLY when `boxAreaPx >= 16,000` (preserves `branch` `H07` 71 px / `L-grounding-hard` 27 px small-box halo fixes!). | **Include** — fast `$0` deterministic check that catches no-op / off-target repairs before paying 25k tokens. |
| **(d)** Finding identity + focused delta review | Assign stable `findingId`s on Review 1; auto-carry untouched open findings (`maxDelta === 0`) at `$0`; send ONLY affected crops (no overviews/frozen tiles when `diffBox ≤ 25%` of frame) + short `resolutions[]` + defect-only `newFindings[]`. | **0** removed by itself, **but cuts every remaining follow-up review by 40–55% (localized) / 20–35% (wide)** AND provides the identity backbone needed by rollback + `(c)` + `(e)`. | Cuts average localized follow-up review `~25k → ~11–13.5k` tokens; eliminates critic finding drift across rounds. | **`~150k–210k`** standalone across 18 reviews; **`~55k–81k`** on the 7 reviews remaining after `(b2)+(c)+(e)`. | **0 / 0** (every changed pixel region still gets 1:1 native visual inspection; untouched open findings are preserved, never silently dropped). | **Include** — tackles the 91.5% input-token bulk on remaining legitimate follow-up reviews and anchors engine judgement. |
| **(e)** Receipt-driven structural fixes | **(e1)** No competition `rank` on repair-created/replaced layers + lineage-bind `_over` to parent (no child sub-ladder). **(e2)** Monotonic rollback to `bestProgram` on regression. **(e3)** Intent-aware `compareLayerProgramVerdicts` tie-break. **(e4)** Fix `spliceLayerProgramRepair` on `__reframe__`. | **7–8/12** (`L-mailbox-medium` R3–R6 `88,235`, `E13` R7–R8 `53,620`, `T2` R3 `25,595`; on `branch`: `E13` R3–R7, `L-grounding-medium` R4, `L-mailbox-medium` R4). | **4/4 post-review ranks (`55,620`)** + **`2` `E13` `_over_3` reviews (R5 `27,098`, R6 `26,600`)** + fixes `T2` C5 retention & `H06` sharpening drop! | **`276,768`** standalone on main (before `(b2)+(c)+(d)`). | **0 / 0** on main (`L-grounding-hard` R2 kept; `E13` C6 had 1/3 judge & worse visual coverage than C1). On `branch`, `H07` reaches Ready in 2 fewer rounds; `L-grounding-hard` keeps `touch-up-over` → `ring-expand` only when a step did not regress (equal/better) or advances to `model:repair-layer`. | **Core structural fix** — eliminates the biggest single waste source (runaway `_over` ladders + repairing regressed branches). |
| **Combined `(a)+(b2)+(c)+(d)+(e)`** | Unified **Finding-Ledger Repair & Focused Delta Review**. | **9–10/12** definitely wasted reviews removed (`217,297–239,028` tok). | **+2–3** redundant `E13` reviews (`53,698–79,803`) + **4/4** post-review ranks (`55,620`) + **1** repeat repair (`21,952`) + **~55k–81k** delta-review cut on remaining 7 reviews. | **`403,526–429,896`** conservative (**22.9%–24.4%**); up to **`477,732` (27.1%)**. | **0 / 0** (`L-grounding-hard` Ready preserved; `T2` improves to C5; `H06` repair actually runs). | **Selected plan.** |

---

## 3. Chosen Mechanism in Detail (General Across All Photo & Request Classes)

Every rule below is strictly general — no photo names, no task wording regexes, no fixed round caps.

### 3.1 Owner-Rule Compliance

- **No mechanical stop rules:** The loop never stops because `round >= N` or `attempts >= K`. It stops **only** when:
  1. The verdict is `clean` (or `look` with zero actionable open findings left); or
  2. Every applicable, non-refused, untried operation for the remaining open finding(s) has either been tried (and judged ineffective/regressed by code or the critic) or declared unable to address the finding by `model:repair-layer` (`layer-program-cannot-meet`), or a safety limit (time, spend, consent, Stop) fires.
- **Every exit keeps the best reviewed deliverable draft:** `bestProgram`, `bestExecution`, `bestVerdict` are updated monotonically and never degraded; rollback-on-regression guarantees repair always branches from `bestProgram`.
- **Advisory measurements never veto:** Region-delta checks decide only whether to skip a redundant critic call on an ineffective repair rung; they never reject or withhold a draft from Keep. Round 1 drafts remain keepable immediately on arrival (ADR 0107).
- **Safety limits untouched:** Spend reservations, consent checks, pixel-lock, person protection, `steerEpoch` fencing, deadlines, and Stop/cancel remain identical.

### 3.2 Five Cooperating Mechanisms

1. **Finding-Identity Ledger (`FindingLedger` in `layerProgramFlow.ts`)**
   - After Review 1, assign each non-passing `Doubt` a stable `findingId` (`f1`, `f2`, …), bound to `rootLayerId` (resolving `layer.over ?? layer.id`), `primitive`, `about`, `box`, `gating`, `repairable`, `note`, and status `'open' | 'resolved' | 'unfixable'`.
   - Maintain `triedRungsByFinding: Map<string, Set<string>>` and `failedSourcesByRootLayer: Map<string, Set<string>>` (seeded with any competition-rejected candidate source kinds whose ranker `reason`/score lost cleanly when a hardware/detail defect was flagged, and updated whenever a repair rung fails or regresses).
   - Select the next `repairTarget` from open findings (gating first, then `repairable` review findings, preferring findings on active layers that still have an untried applicable step). If an open finding exhausts its applicable ladder, mark it `'unfixable'` and move to the next open finding (if any) or exit via `retainDraft` (`cannot-meet`, delivering `bestExecution`).

2. **Root-Lineage Repair, No Post-Review Re-Ranking, and Monotonic Rollback on Regression**
   - **No re-ranking during repair:** Add every layer ID created by `applyHostRepairStep` (`_over`) or `spliceLayerProgramRepair` (`replacementLayers`) to `competedLayerIds`, and treat `layer.over !== undefined` as ineligible in `isCompeteEligibleLayer`. Competition runs **once** on the initial planned layers and stores its runner-ups in `competitionAlternativesByLayer` for `$0` escalation.
   - **Root-lineage rung tracking:** Update `triedRungsForLayer(program, layerId)` to walk `layer.over` as well as `Attempt.replacementLayerIds`, and never spawn a fresh full ladder (`protect-ring`, `competition-alternative`, `model:repair-layer`) independently on an `_over` overlay. Exception for valid local refinement: if an `_over` touch-up **did not regress** (`compareLayerProgramVerdicts <= 0`) and still has a localized `where` residual (such as `branch` `L-grounding-hard` C4→C5), allow **one** `host:adjust-matte:ring-expand` on that overlay's matte before advancing the base layer's ladder; if the overlay **regressed**, immediately remove it via rollback.
   - **Monotonic rollback on regression:** After reviewing a candidate `(execution, verdict)`, compare against `bestVerdict`:
     - If `compareLayerProgramVerdicts(verdict, bestVerdict, { resolvedTargetFinding }) < 0`: promote `(activeProgram, execution, verdict)` to `(bestProgram, bestExecution, bestVerdict)`.
     - If `compareLayerProgramVerdicts(verdict, bestVerdict, { resolvedTargetFinding }) > 0` (more gating doubts, or equal gating doubts with more failing findings, or a new `protected-detail` failure without resolving the targeted finding): **immediately revert `program = { ...bestProgram, attempts: program.attempts }`**, record the regressed rung/source in `failedSourcesByRootLayer`, and do not stage the regressed draft as incumbent (keep `bestExecution` selected).
   - **Intent-aware verdict tie-break (`compareLayerProgramVerdicts`):** Order by:
     1. `reviewIncomplete` (false < true)
     2. `gatingDoubtCount` (fewer < more)
     3. `state === 'partial'` (false < true)
     4. `totalDoubtsCount` (fewer < more)
     5. `coreGoalDoubtsCount` (`primitive === 'intent' || primitive === 'edit-effect'`, fewer < more)
     6. `protectedDetailDoubtsCount` (`primitive === 'protected-detail'`, fewer < more)
     7. `resolvedTargetFinding` bonus (when tied on 1–6 and no new `protected-detail` or gating doubt appeared, prefer the draft that resolved the targeted finding — e.g. `T2` C5 beats C1).

3. **Full-History Digest Cache + `$0` Finding-Region Delta Gate (`(a)` + `(c)`)**
   - Replace single-entry `lastReview` with `reviewedByDigest = new Map<string, Verdict>()` keyed by `execution.outputDigest` (also storing the `FindingLedger` snapshot for that digest when reused).
   - Before calling `onDraftArrived` or `review` on a repair round (whenever `bestExecution !== null` and `prevRaster` has the same dimensions as `execution.raster`):
     - Compute `measureFindingRegionDelta(prevRaster, execution.raster, targetBox)` where `targetBox` is `repairDoubt.box` padded by 8 px (or the repaired layer's resolved matte ROI when `repairDoubt.box === null`).
     - Treat the repair as **no measurable change** if:
       - `maxDelta <= 3 || changedPixelsGt3 === 0` (zero visible pixel change anywhere in the finding's region), **OR**
       - `boxAreaPx >= 16_000 && changedPixelsGt3 < 64 && changedFractionGt3 < 0.002` (negligible speck on a large defect region such as `T2` C4's 33-px dot on a floor-wide cutoff, while preserving small-box thin-halo fixes like `H07` 71 px and `L-grounding-hard` 27 px).
     - On no measurable change: record the attempt as `outcome: 'superseded'` (with reason `'Repair produced no measurable change in the targeted finding region.'`), mark that rung tried for the `findingId`, revert `program` to `{ ...bestProgram, attempts: program.attempts }`, skip `review` (`0` model tokens), and continue to the next untried rung or stop (`cannot-meet`).

4. **Zero-Extra-Call Pre-Repair Feasibility Gate (`(b2)`) & Contract Fixes**
   - **Host-rung applicability in `nextRepairWithContext`:**
     - **Gate `host:touch-up-over`:** Do not offer `mark-stroke` `touch-up-over` on `ground-composite` layers (composite lighting/shadow seams are not high-contrast mark strokes). In `chooseTouchUpSource`, skip any source kind already present in `failedSourcesByRootLayer` or `tried` (preventing competition-rejected `inpaint:lama` from overwriting a clean `remove-mark` draft).
     - **Gate `host:adjust-matte:protect-ring`:** Only offer when `doubt.primitive === 'protected-detail'` AND (`doubt.about === 'where'` OR `layer.protect !== undefined`), AND skip when all alternative synthesis sources for a patch layer are refused while the same review also reports whole-layer `surface`/`edit-effect` failure on that layer (routes `E07` and `T3` directly to `model:repair-layer` instead of burning an outer-ring review).
   - **Feasibility & non-repeat enforcement in `model:repair-layer`:**
     - Extend `LayerProgramRepairContext` with optional `failedSources?: readonly string[]` and `openFindingId?: string`.
     - Update repair instructions in `scripts/generalImageWorker/modelContract.ts` to require the model to check first whether an **untried, available** operation or genuinely distinct matte/query can fix the finding; if not, return `layer-program-cannot-meet` with `deliverBestDraft: true`.
     - In `generalImageLayerProgramReplyAllowed`: when repairing a single patch layer with `replacementLayers.length === 1` whose `where`, `protect`, and `source` fingerprint identically match a layer/source already tried and failed in `currentProgram`, reject (or require a distinct matte/source/query).
   - **Fix `spliceLayerProgramRepair` for `__reframe__` (`layerProgramRepair.ts:808-815`):**
     - When `isReframeLayerId(targetLayerId)` and `replacementLayers.length > 0`, append `replacementLayers` to `program.post` (and synthesize/preserve intents for them) alongside `reframe: newReframe ?? program.reframe`, instead of silently dropping `replacementLayers`.

5. **Focused Delta Review on Follow-Up Rounds (`(d)`)**
   - When reviewing a repaired draft (`prevReviewedRaster !== null` and same dimensions as `execution.raster`, with `openFindings.length > 0` and `groundingQuestions.length === 0`):
     - Compute `diffBox = changedPixelBoundingBox(prevReviewedRaster, execution.raster, 3)` and `diffAreaFraction = (diffBox.width * diffBox.height) / (width * height)`.
     - Partition `openFindings` into:
       - `untouchedFindings`: findings whose `layerId` is not the repaired layer (nor downstream of it) AND whose padded `box` has `maxDelta === 0` between `prevReviewedRaster` and `execution.raster`. **Carried forward automatically by host code at 0 tokens.**
       - `affectedFindings`: findings whose `layerId` was repaired/replayed OR whose padded `box` overlaps `diffBox` (`maxDelta > 0`), always including the targeted `findingId`.
     - **Evidence packet (`defaultReviewFn` in `generalImageProgramTask.ts`):**
       - Build 1–2 native 1:1 paired crops (`source | after` over `diffBox` union `targetedFinding.box`, plus `prev | after` if needed within 2–3 preview slots).
       - If `diffAreaFraction <= 0.25` (localized repair): **omit `overview-before`, `overview-after`, and unrelated `coverReviewChanges` tiles** (cuts image+text input by ~45–55%). If `diffAreaFraction > 0.25`: include compact overviews + up to 2 crops covering `diffBox`.
     - **Focused delta schema (`reviewContract.ts`, `layerProgramContract.ts`):**
       - Optional `deltaReview` field on `LayerProgramReviewContext`: `{ openFindings: readonly { findingId, layerId, primitive, about, box, note }[]; changedBox: NormRect }`.
       - When `deltaReview` is present, accept a concise `layer-program-delta-review` (or compact `layer-program-review` extension with `resolutions: [{ findingId, status: 'resolved' | 'persists' | 'worsened' }]` + defect-only `findings: [...]` strictly for new regressions inside `changedBox`).
       - Host reconstructs the full `Verdict` by merging `untouchedFindings` + `affectedFindings` with `status !== 'resolved'` + control-subtracted & D4-gated `newFindings`.

---

## 4. Exact Files & Functions to Change

*Note on sibling lane compatibility:* If `plan1-decisions` lands before or alongside `plan2`, keep its defect-only `findings: []` and initial-rank gating intact; `plan2` adds finding identity, rollback, region-delta gating, and focused delta reviews cleanly on top.

| File | Exact Functions / Types to Change |
|---|---|
| `src/lib/automation/generalImage/layerProgramTypes.ts` | Add optional `readonly findingId?: string` on `Doubt`; add `TrackedFinding`, `FindingResolution` (`'resolved' \| 'persists' \| 'worsened'`), and `DeltaReviewRequest` interfaces; add optional `delta?: DeltaReviewRequest` parameter to `ReviewDraftFn`; add optional `readonly failedSources?: readonly string[]` to `Attempt` / repair context if needed. |
| `src/lib/automation/generalImage/reviewContract.ts` | (1) Export `measureFindingRegionDelta(before, after, box, padPx)` and `changedPixelBoundingBox(before, after, threshold)` (pure pixel-diff helpers, zero per-pixel allocations). (2) Export `isRepairRegionNoOp(delta, boxAreaPx)` implementing the conservative `(c)` gate. (3) Update `compareLayerProgramVerdicts(a, b, options?)` with core-goal (`intent`/`edit-effect`) and `protected-detail` tie-breakers plus `resolvedTargetFinding` preference. (4) Add `buildDeltaReviewPromptPayload(...)`, `buildDeltaReviewResponseSchema(...)`, `parseDeltaReviewModelResponse(...)`, and `mergeDeltaReviewVerdict(...)` so follow-up reviews evaluate only affected `findingId`s + new regressions and merge untouched findings verbatim. |
| `src/lib/automation/generalImage/layerProgramRepair.ts` | (1) Extend `NextRepairContext` with `readonly failedSourcesByLayer?: Readonly<Record<string, ReadonlySet<string>>>` and `readonly activeDoubtsForLayer?: readonly Doubt[]`. (2) Update `triedRungsForLayer(program, layerId)` to follow `layer.over` parent lineage as well as `replacementLayerIds`. (3) In `nextRepairWithContext` & `chooseTouchUpSource`: forbid `mark-stroke` `touch-up-over` on `ground-composite`, skip sources in `failedSourcesByLayer`, prevent `_over` layers from spawning independent `protect-ring`/`competition-alternative`/`model:repair-layer` sub-ladders (allowing at most one non-regressed `ring-expand`), and gate `protect-ring` so it skips interior synthesis failures when all alternative synthesis sources are refused. (4) Fix `spliceLayerProgramRepair` for `isReframeLayerId(targetLayerId)` to splice non-empty `replacementLayers` into `program.post` with intents instead of dropping them. |
| `src/lib/automation/generalImage/layerProgramContract.ts` | (1) Extend `LayerProgramReviewContext` with optional `deltaReview?: { openFindings, changedBox }` and `LayerProgramRepairContext` with optional `failedSources?: readonly string[]` and `openFindingId?: string`. (2) Extend `LayerProgramReviewReply` (or add `resolutions?: readonly FindingResolution[]`) in `parseGeneralImageLayerProgramReply`, `generalImageLayerProgramReplyAllowed`, and `generalImageLayerProgramSchema` so delta reviews validate `findingId`s against `deltaReview.openFindings` fail-closed. (3) In `generalImageLayerProgramReplyAllowed` (`layer-program-repair` branch): reject a single-layer replacement that repeats an identical failed `(source, where, protect)` already recorded on `targetLayerId`. |
| `scripts/generalImageWorker/modelContract.ts` | In `prepareGeneralImageModelContract` (`layerProgram` branch): (1) For `mode === 'repair'`, instruct the model to check whether an untried available operation can address `repair.doubt` given `triedRungs`, `refusedRungs`, and `failedSources`, and return `layer-program-cannot-meet` with `deliverBestDraft: true` if not. (2) For `mode === 'review'` with `lp.review.deltaReview`, send the compact delta-review instructions + `deltaReview` metadata and schema (no full-program check list). |
| `src/automationRuntime/generalImage/layerProgramFlow.ts` | (1) Replace single-entry `lastReview` with `reviewedByDigest: Map<string, { verdict: Verdict; tracked: readonly TrackedFinding[] }>`. (2) Add `FindingLedger` state (stable `findingId` assignment on Review 1, `open`/`resolved`/`unfixable` transitions, `failedSourcesByRootLayer` populated from competition runner-ups/losers + regressed repairs). (3) Exclude `layer.over` layers and all repair-spliced `replacementLayers` from `isCompeteEligibleLayer` (recording them in `competedLayerIds`). (4) Before staging/reviewing a repair execution, run `(a)` `reviewedByDigest.get(execution.outputDigest)` and `(c)` `isRepairRegionNoOp` against `prevRaster`; on no-op, record `superseded`, revert to `bestProgram`, skip `review`, and advance. (5) On follow-up reviews, build `DeltaReviewRequest` (carrying untouched findings at `$0`) and pass to `review(...)`. (6) After review, apply **monotonic rollback on regression** (`compareLayerProgramVerdicts > 0` → revert `program` to `{ ...bestProgram, attempts: program.attempts }` and record failed rung/source) and update `bestProgram`/`bestExecution`/`bestVerdict` using intent-aware tie-break. |
| `src/automationRuntime/generalImage/generalImageProgramTask.ts` | Update `defaultReviewFn` to accept the optional `delta` argument: when `delta` is present, build 1–2 native 1:1 paired crops covering `delta.changedBox` + targeted finding box, omit `overview-before`/`overview-after` and unrelated `coverReviewChanges` tiles when `changedBox` covers `≤ 25%` of the frame, pass `deltaReview` through `proposeReview`, and merge the delta response via `mergeDeltaReviewVerdict`. |

*(Sibling test files: `reviewContract.test.ts`, `layerProgramRepair.test.ts`, `layerProgramContract.test.ts`, `modelContract.layerProgram.test.ts`, `layerProgramFlow.test.ts`, `generalImageTaskController.layerProgram.test.ts`.)*

---

## 5. Invariants & Verification Tests

### Invariants That Must Hold Without Exception

1. **Zero mechanical stop caps:** No counter capping total rounds, total reviews, or total repairs as a quality stop. Every loop termination is `clean`, `look` (no actionable finding left), `cannot-meet` (all applicable distinct operations tried/refused/ineffective or model declared infeasible), or an existing safety limit (time, spend, consent, Stop).
2. **Best reviewed deliverable draft preserved on every exit:** `bestExecution` is never overwritten by a regressed draft, never evicted from the candidate buffer, and always delivered on `cannot-meet` / partial exit.
3. **ADR 0107 keepable on arrival & non-vetoing advisory measures:** Initial draft stages immediately after `$0` checks pass; region-delta no-op check never withholds an already-staged draft or vetoes Keep; advisory `productConcerns` never block delivery.
4. **Safety, consent, spending, and pixel-lock unchanged:** `imageServicesAllowed: false` still refuses `{ generative }` in both plan and repair; outside-matte delta stays `0/255`; person protection stays clamped; `steerEpoch` still fences stale reviews; Keep = 1 History entry + exact Undo.
5. **Batch catalogue byte-identical:** No edits to `scripts/catalogue/` or `catalogueLayerRunner.ts`; E15 catalogue parity (`30/30`) unchanged.
6. **Fail-closed protocol admission:** Delta review responses with unknown `findingId`s, out-of-range boxes, or extra fields fail closed to `reviewIncomplete` (never silently clear an open finding!).

### Required Unit & Process Tests (Each Must Fail Without the Change)

- **`reviewContract.test.ts`:**
  - `measureFindingRegionDelta` + `isRepairRegionNoOp`: (i) 0 changed pixels and `maxDelta = 3` return no-op; (ii) `33 px > 3` inside a `400×400` (`160,000 px`) floor-cutoff box returns no-op; (iii) **`71 px > 3` (`maxDelta = 68`) in a `50×120` handle box AND `27 px > 3` (`maxDelta = 25`) in a `60×80` pant-leg box return NOT no-op** (regression guard for `H07` and `L-grounding-hard`!).
  - `compareLayerProgramVerdicts`: draft with 1 `seam` doubt beats draft with 1 `intent` doubt (covers `T2` C5 vs C1); draft with 1 `protected-detail` doubt loses to draft with 1 `seam` doubt; draft with more gating doubts always loses.
  - `mergeDeltaReviewVerdict`: untouched open findings survive verbatim; `'resolved'` closes only its `findingId`; `'persists'`/`'worsened'` keeps it open; new regressions run through `subtractControlFlaws` + D4 calibration gating; invalid `findingId` fails closed.
- **`layerProgramRepair.test.ts`:**
  - `triedRungsForLayer` inherits rungs tried on `layer.over` parent; `_over` layers do not start a fresh `protect-ring`/`competition-alternative`/`model:repair-layer` ladder.
  - `nextRepairWithContext` does NOT emit `mark-stroke` `touch-up-over` for `ground-composite`, does NOT select a `failedSourcesByLayer`-rejected source (`inpaint:lama`) in `chooseTouchUpSource`, and skips `protect-ring` on interior synthesis corruption when all alternative synthesis sources are refused (`E07`/`T3` pattern).
  - `spliceLayerProgramRepair` on `targetLayerId: '__reframe__'` with `replacementLayers: [clarity]` splices `clarity` into `program.post` with intent instead of dropping it (`H06` bug).
- **`layerProgramContract.test.ts` & `modelContract.layerProgram.test.ts`:**
  - Delta review schema validates `resolutions[]` + defect-only `findings[]` and stays well below wire size limits; rejects unknown `findingId`s.
  - `generalImageLayerProgramReplyAllowed` rejects a `layer-program-repair` repeating the identical failed `(source, where, protect)` of `targetLayerId`.
- **`layerProgramFlow.test.ts`:**
  - **Non-consecutive digest reuse `(a)`:** `A → B → A` calls `review` twice, not three times.
  - **No-op region gate `(c)`:** repair changing 0 px inside `doubt.box` (or 33 px inside a 400×400 box) skips `review`, reverts to `bestProgram`, marks rung superseded, and advances directly to the next rung.
  - **Rollback on regression `(e2)`:** repair introducing gating `protected-detail` damage (`L-mailbox-medium` C2 pattern) immediately reverts `program` to C1 (retaining the failed attempt) and does NOT run subsequent rungs on the broken `_over` layer.
  - **No post-review competition re-ranking `(e1)`:** `touch-up-over` and `model:repair-layer` replacements invoke `rankLayerCandidates` **0 times**.
  - **Focused delta review `(d)`:** localized repair sends `delta` context with only affected `findingId`s and `changedBox`, preserving untouched open findings automatically.
  - **Good-round preservation:** replay the `L-grounding-hard` (`competition-alternative` → Ready) and `H07` (`71 px` handle halo → model repair → Ready) sequences and assert both still reach `status: 'completed'`, `externalPhase: 'ready'`.
- **Policy suite check (mandatory because `src/automationRuntime/generalImage` and `scripts/generalImageWorker` are touched):**
  - Run `npm run typecheck` and full `src/automationRuntime/generalImage` + `scripts/generalImageWorker` Vitest suites through `~/.gimpshop-tools/scheduler/slot run --class test -- ...` and report totals.

---

## 6. Live Dev Proof (20 Frontier Dev Tasks, `$0` Paid Spend)

Run the exact same 20 named frontier development tasks from `docs/engine-loop/review-cost.md` (`r1`, 4 workers, `agy` Gemini 4 Neon Low for plan/rank/review/repair, Gemini 4 Neon Medium evaluator judge, LaMa `cx-lama1-v4`, SAM 3.1, `--image-provider none --budget-micros 0`, zero `heldout/` reads) and compare directly against matched `main` (`b82077aae`):

| Metric | Main (`b82077aae`) Baseline | Target on `plan2` | Pass Condition |
|---|---:|---:|---|
| Delivered drafts | `20/20` | `20/20` | `20/20`, `0` protocol/admission errors, `$0` paid spend |
| Engine `Ready` count | `11/20` | `≥ 11/20` | Not lower than `main` (`≥ 11/20`) |
| Independent judge mean check pass | `0.6417` (`7/20` all-pass) | `≥ 0.6417` (`≥ 7/20`) | No quality regression (watch `T2` and `H06` for gains) |
| Total model calls | `86` | **`≤ 72`** (expected `68–70`) | ≥ 16% call reduction |
| Follow-up reviews (after first) | `18` (`446,794` tok) | **`≤ 8`** (`≤ 135k` tok) | ≥ 55% fewer follow-up reviews, ≥ 65% fewer follow-up review tokens |
| Post-review `rank` calls | `4` (`55,620` tok) | **`0`** (`0` tok) | 100% eliminated |
| Wasted follow-up review share | `12/18` (`66.7%`, `290,041` tok) | **`≤ 25%`** (and `≤ 60k` tok) | Structural elimination of wasted rounds |
| Total engine tokens | `1,764,753` | **`≤ 1,380,000`** (expected `1.29M–1.36M`) | ≥ 22% total token reduction on `main` (and if rebased on `plan1-decisions`, `≤ 1.25M`!) |
| Worst-case task (`E13`, `L-mailbox-medium`, `T2`) | `12 / 10 / 9` calls (`281k / 203k / 183k`) | **`≤ 6 / ≤ 5 / ≤ 6`** calls | No runaway `_over` loops or regressed-branch thrashing |

**Per-task sanity checks to verify in the live dev receipts:**
- `L-grounding-hard`: still completes `Ready` via `$0` `competition-alternative` + 1 focused delta review.
- `E07`, `H09`, `T3`, `E14`: exit cleanly via `cannot-meet` with best draft retained and **0** wasted outer-`protect-ring` follow-up reviews.
- `L-mailbox-medium`: **0** post-review ranks, **0** repeat-LaMa repairs, immediate rollback on hardware regression, retains best draft (`C1`).
- `T2-composite`: **0** post-review ranks, **0** `mark-stroke` touch-up-over on `ground-composite`, and retains improved `C5`-class draft when contact shadow + lighting + floor cutoff are resolved.
- `H06`: `spliceLayerProgramRepair` applies post-upscale sharpening layers (no silent byte-identical drop).
