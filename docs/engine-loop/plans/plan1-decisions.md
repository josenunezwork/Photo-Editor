# Lane Plan: `plan1-decisions` — Short Typed Decisions & Pruning Redundant Rank/Review Loops

**Rank:** #2 · **Expected saving:** **30–45% fewer total V3 engine tokens** (`~360–550k` saved of `1,223,350` in `v3live4`: ~150–200k from rank gating, ~100–160k from defect-only outputs + schema dedup; **50–65% reduction** on multi-layer repair tasks like `genlive1` `T3`: `279,552 → ~100,000` tokens). · **Paid cap:** `$0` (no paid image calls). · **Scheduling:** Start after `lean1` merges (or rebase onto `lean1`) because `lean1` edits 4 of these 5 files.

## Goal as a Class

Eliminate the two largest remaining non-tier token sinks visible in V3 receipts across all photo and request classes:
1. **Every model turn becomes one compact typed decision with zero wasted prose:**
   - **`layer-program-review`:** Emit **defect-only** `findings` (`findings: []` means clean pass — today `reviewContract.ts:840` silently discards every `result: 'pass'` row after paying 500–1,200 output+thinking tokens for the model to narrate 4–6 passing checks!). Replace verbose 400-char prose with a closed `defectCode` enum + concise `note` (≤120 chars, required only on `fail`/`unclear`), and drop the redundant top-level `summary` prose field (host synthesizes display text from `findings`).
   - **`layer-program-rank`:** Replace free-text 400-char `reason` prose with a closed `reasonCode` enum (`'cleaner-edges' | 'less-ghosting' | 'better-texture' | 'better-color' | 'fewer-artifacts' | 'matches-intent'`); keep `winner`, `ranking`, and optional `defectBox`.
   - **`layer-program-plan`, `repair`, `diff`, `point`, `cannot-meet`:** Make top-level `summary` optional (default synthesized deterministically by host from `intent[]` / `targetLayerId` / `selectedPick` / `reason`).
   - **Schema & metadata dedup (building on `lean1`):** Exclude geometric reframe ops (`frame`, `straighten`, `upscale`) from `buildSourceSchema` (patch layers never execute reframes — `LayerProgram.reframe` already owns them), and stop duplicating full `adjustParams` numeric bounds in `metadata` when the schema already declares them.
2. **Eliminate redundant `layer-program-rank` and intermediate `layer-program-review` calls:**
   - **Near-identical / decisive-lead rank gate (`compete.ts`):** In `v3live4` + `genlive1`, **6/19** rank calls had `top1 ≥ 0.99` (e.g., `E04`/`E05`/`H04` at `0.994` vs `0.994` differing by 1–2 RGB levels on a white margin) and **7/29** had a decisive `$0` lead (`≥0.06` gap over flat `fill:match-ring` on removal) — all **13/13** picked `$0` top-1. Add a general `$0` perceptual collapse (`maxAbsDiff <= 3` or `meanAbsDiff <= 0.5` inside the matte ROI) plus a decisive-lead bypass (`top1 >= 0.985` or `kind === 'removal' && top1 - top2 >= 0.06 && top1 >= 0.70`) so visual contact-sheet ranking runs **only** when genuinely distinct candidates compete closely (preserving 100% of close-margin `recolor` and `composite` ranking wins).
   - **No re-ranking during host repair & coalesced multi-layer review (`layerProgramFlow.ts`):** `genlive1` `T3-mailbox-text-02` burned 13 turns (`279,552` tokens: 5 ranks + 6 visual reviews) because host-repair steps re-entered layer competition and triggered a full visual review after each individual layer tweak. Once a layer has competed, host-repair steps never re-trigger `layer-program-rank`; when multiple layers carry independent localized review doubts from the same review turn, apply their `$0` host-repair rungs in one batch before paying for the next visual review.

## Owned Files & Exact Changes (Strictly Disjoint from Lanes 1, 3, 4)

| File | Exact Functions / Changes |
|---|---|
| `src/lib/automation/generalImage/reviewContract.ts` | Add closed `REVIEW_DEFECT_CODES` and `RANK_REASON_CODES` enums. Update `buildReviewPromptPayload` & `buildReviewResponseSchema` to instruct defect-only reporting (`findings: []` for clean drafts; `result: 'fail' | 'unclear'` only, `note` max 120 chars; keep parser backward-compatible with `pass` rows if ever returned). Update `candidateRankResponseSchema` & `parseCandidateRankResponse` to use `reasonCode` (enum) with optional short `reason` (≤100 chars). |
| `src/lib/automation/generalImage/layerProgramContract.ts` | (1) In `buildSourceSchema`: filter out reframe-only ops (`frame`, `straighten`, `upscale`) from patch layer `op` variants. (2) Make `summary` optional on `plan`, `repair`, `diff`, `point`, `review`, `cannot-meet` schemas and synthesize clean deterministic fallback summaries in `parseGeneralImageLayerProgramReply`. (3) In `generalImageLayerProgramSchema` for `review`: align `findings` schema with defect-only `fail`/`unclear` + `defectCode` + short `note` (keeping `result: 'pass'` accepted in parser for backward compatibility with saved receipts/tests). |
| `scripts/generalImageWorker/modelContract.ts` | In `prepareGeneralImageModelContract` (`layerProgram` branch): (1) omit `frame`/`straighten`/`upscale` from `metadata.operations`; (2) compact `metadata.adjustParams` to concise op-to-param-names when `compactLayerProgramPrompt` is false, or rely on `declarations` (extending `lean1`) so parameter rules are never sent twice; (3) trim repetitive prose in `instructions` without removing any safety/grounding/outpaint rule. |
| `src/lib/automation/generalImage/sources/compete.ts` | Add `rastersPerceptuallyEquivalentInRoi(a, b, matte)` (`maxDelta <= 3` or `p95Delta <= 1` inside matte) alongside `rastersIdenticalInRoi` so trivially equivalent candidates collapse before ranking. Add `shouldUseVisualCandidateRanker(kind, distinct)` gate: skip `rankCandidates` when `distinct.length < 2`, when `top1.compositeScore >= 0.985`, or when `kind === 'removal'` and `top1.compositeScore - top2.compositeScore >= 0.06` with `top1.compositeScore >= 0.70` and zero product concerns on `top1`. Always keep visual ranking active for close-margin `recolor`, `composite`, and `removal` ties. |
| `src/automationRuntime/generalImage/layerProgramFlow.ts` | (1) Ensure `competedLayerIds` prevents re-running `layer-program-rank` on layers undergoing host repair. (2) When a review returns actionable doubts on multiple distinct layers (e.g., 3 separate removal layers), apply all eligible `$0` host-repair steps for those layers in one pass before scheduling the next visual `review` call (preserving monotonic attempt records, `(parentDigest, layerHash)` caching, and `steerEpoch` fencing). |

*(Sibling test files owned: `layerProgramContract.test.ts`, `reviewContract.test.ts`, `modelContract.layerProgram.test.ts`, `compete.test.ts`, `layerProgramFlow.test.ts`.)*

## Invariants & Tests

- **Fail-closed contract invariants:**
  - `parseGeneralImageLayerProgramReply` and `parseReviewModelResponse` still reject unknown fields, out-of-range boxes, invalid `layerId`s, and unauthorized sources (`imageServicesAllowed: false` never admits `generative`).
  - `subtractControlFlaws` and D4 calibration gating (`isPrimitiveGatingForKind`) behave identically on every `fail`/`unclear` finding; `findings: []` yields `verdict.state === 'clean'` with zero doubts.
  - Per-layer competition still runs `$0` hard checks (`outsideMatte === 0`, `personProtection === 0`) on every candidate and never admits a generative Source into `compete.ts`.
  - Advisory measurements (`productConcerns`, `compositeScore`) never veto delivery or Keep.
- **Unit tests (fail without the change):**
  - `layerProgramContract.test.ts`: assert `buildSourceSchema` excludes `frame`/`straighten`/`upscale`; assert serialized plan schema byte size shrinks further on top of `lean1`; assert omitted `summary` parses cleanly with synthesized fallback.
  - `reviewContract.test.ts`: assert empty `findings: []` parses to `clean` verdict; assert `reasonCode` rank response parses without prose `reason`; assert legacy `pass` findings still parse without breaking old replay fixtures.
  - `compete.test.ts`: assert near-identical candidates (`maxDelta <= 3`) collapse to 1 without calling `rankCandidates`; assert `removal` with `0.83` vs `0.51` skips `rankCandidates`; assert close `recolor` (`0.838` vs `0.838`) and `composite` (`0.848` vs `0.749`) STILL call `rankCandidates` and preserve non-baseline wins.
  - `layerProgramFlow.test.ts`: replay a 3-layer removal failure scenario and assert (a) zero re-ranking on host-repaired layers, and (b) 1 coalesced review after batch host-repair instead of 3 sequential reviews.
  - `npm run typecheck` + targeted `vitest` runs via `slot run --class test`.

## Live Dev Proof

Run the 20-trial `v3live4` dev frontier subset (or 10 representative dev frontier tasks covering all 6 families: `E04`, `E05`, `E07`, `E08`, `E13`, `H07`, `L-grounding-medium`, `T2-composite`, `T3-mailbox-text-02`, `T12-recolor-95`) with `--image-provider none` on `agy-cli` `gemini-4-neon-low` (**`$0` paid spend**, zero `heldout/` reads):
- **Targets vs `v3live4` (and post-`lean1` baseline):**
  - Delivery: **100%** (`10/10` or `20/20`, 0 protocol/admission errors, 0 `invalid-proposal` retries).
  - Rank calls: drop by **≥50%** (`19 → ≤9` across the 20 frontier tasks; `0` rank calls on `E04`/`E05`/`E08`/`H04`/`H10`; `≤1` rank per multi-layer task) while keeping non-baseline wins on `E13`, `H07`, `T12`, `L-grounding-medium`.
  - Median `layer-program-review` output tokens: drop by **≥35%** (`1,257 → ≤800` tokens, and `≤300` tokens on clean passes).
  - `T3-mailbox-text-02` turns: **≤4 turns** and **≤90,000 tokens** (down from 13 turns / 279,552 tokens in `genlive1` and 5 turns / 92,392 tokens in `v3live4`).
  - Total engine tokens across the matched dev set: **≥30% reduction** vs `v3live4` (incremental **≥18–25%** on top of `lean1`) with equal or better dev judge pass count.

## Must Not Change

- Batch catalogue pipelines byte-identical (`30/30` E15 parity).
- Defaults about what leaves the device (`sharePreviews`, `imageServicesAllowed`) unchanged.
- No mechanical quality stop counters; engine still stops only on clean pass or `cannot-meet`.
- Keep = 1 History entry + exact Undo; product pixels stay byte-exact outside layer mattes.
