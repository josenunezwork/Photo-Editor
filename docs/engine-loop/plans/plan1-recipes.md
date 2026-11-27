# Lane Plan: `plan1-recipes` — Wider Safe Recipe Replay & Sanitized Recipe-as-Example

**Rank:** #4 · **Expected saving:** **`26,500–58,000` tokens (100% of plan + review) saved per repeat photo** across 4 newly replayable everyday families (`remove-corner-mark`, plain-backdrop `replace-background`/`cutout-background`, bounded numeric `adjust`, compound `corner-mark + frame`, plus explicit-RGB `recolor-surface`), lifting `recipe1fix`'s live replay rate from `6/9` to `9/9`, plus faster Turn-1 planning on cross-trait near matches. · **Paid cap:** `$0` (subscription `agy-cli` live dev proof; zero paid image calls). · **Scheduling:** Rebase cleanly onto `lean1` (6-line surgical edit in `generalImageProgramTask.ts:675–683`; disjoint from Lanes 1–3).

## Goal as a Class

Widen Ask's zero-model checked recipe replay (`ProgramMemoryStore`) from just pure reframing + strict-clipping exposure to **every deterministic operation class that can carry a fail-closed device check**, and give the planner a sanitized typed recipe skeleton on near-matches:
1. **Add fail-closed device checks for deterministic operations that currently lack a check that can fail:**
   - **Bounded exposure / tone headroom (`roleProgramReplayChecks.ts`):** Today `preservesExposureHeadroom` fails if even **1 single specular pixel** hits `0` or `255`, which caused **3/3** valid `+0.3 EV` product replays to fall through to full planning in `recipe1fix`. Replace the 1-pixel cliff with a bounded newly-clipped fraction check (`newlyClippedPixels / mattePixels <= 0.0025`, i.e., `≤0.25%` of matte pixels newly pushed to `0` or `255`) plus a directional mean-luma/chroma check (`tone-direction`) covering explicit numeric `exposure`, `brightness-contrast`, `color-temperature`, `vibrance`, and `shadows-highlights`.
   - **`remove-corner-mark` (`corner-mark-removed`):** Verify the targeted corner's detected mark footprint now matches its surrounding clean backdrop ring (`ringMatch.colorOffset <= 8`, residual non-backdrop component area `=== 0`) and `outside-matte-exact === 0`. Fails closed back to planning if a different badge/logo remains or touches the subject.
   - **Plain-backdrop `replace-background` / `cutout-background` / solid or transparent `fill` (`background-clean`):** Verify outer-border purity (`measureBorderPaddingCheck` defect fraction `<= 0.02`), subject core preservation (`outside-matte-exact === 0` when subject is protected), and edge-fringe/seam bound (`seam.p95AddedStep` / `rimHaloFraction` within threshold). Fails closed on cluttered scenes or unreliable subject mattes.
   - **Explicit-RGB `recolor-surface` (`recolor-target-match`):** Reuse `measuredVerification.ts`'s existing `RecolorFidelityMeasurement` to verify `medianTargetDeltaE <= 8.0`, `rimHaloFraction <= 0.05`, `coverageFraction >= 0.70`, and `outside-matte-exact === 0` when the request states an explicit target color (hex/RGB/named palette color matching the remembered recipe). Fails closed if the new photo's surface fails segmentation or leaves rim halos.
   - **Compound deterministic recipes:** Once each individual layer carries its own fail-closed replay check, compound recipes like `remove-corner-mark + frame` or `replace-background + frame` replay at **0 model tokens** when every layer's check passes — and fall straight back to planning if any single check fails!
2. **Sanitized recipe-as-example for the planner (cross-trait / near-match reuse):**
   - Today `generalImageProgramTask.ts:675–683` strips remembered near-match `startingProgramInfo.summary` down to the static string `"These steps are grounded on the current photo."`, giving the planner zero structural signal about what worked on Photo 1 (e.g., when Photo 2 is landscape vs Photo 1 portrait, or requests a different margin/color).
   - Export `formatRememberedRecipeExample(roleProgram)` from `roleProgram.ts` / `generalImageRememberedProgram.ts` that renders ONLY **static typed structure** (symbolic role names, layer kinds, op/adjust types, reframe kind, and numeric parameters — **strictly zero** user prompt strings, prior vision descriptions, coordinates, or photo IDs) into `startingProgramInfo.summary` (≤240 chars). This preserves `recipe1fix` A5's privacy/leakage invariant while letting the planner adapt a working recipe in one fast turn.

## Owned Files & Exact Changes (Strictly Disjoint from Lanes 1, 2, 3)

| File | Exact Functions / Changes |
|---|---|
| `src/lib/automation/generalImage/measuredVerification.ts` | Add deterministic check derivations and implementations in `deriveChecks` & `verifyLayerProgramMeasured` for: (1) `corner-mark-removed` (for `op: remove-corner-mark`), (2) `background-clean` (for `op: replace-background`, `op: cutout-background`, and perimeter `fill`), (3) `recolor-target-match` (for `op: recolor-surface` using existing `measureRecolorFidelity` kernel), and (4) `tone-direction` (for deterministic numeric `adjust` layers). Keep all four non-vetoing (`gating: false`) for ordinary draft delivery (ADR 0107) while recording exact pass/fail IDs for fail-closed recipe replay! |
| `src/lib/automation/generalImage/roleProgramReplayChecks.ts` | (1) Update `preservesExposureHeadroom` to allow up to `0.25%` newly clipped matte pixels (preventing single-pixel metal-glint false failures while still rejecting genuinely blown highlights/crushed shadows) and extend headroom checking to `brightness-contrast` and `shadows-highlights`. (2) Add `passesWidenedReplayChecks(input)` verifying every recorded `replayChecks` key (`corner-mark-removed`, `background-clean`, `recolor-target-match`, `tone-direction`, `output-size`, `margins`, `tilt`, `outside-matte-exact`, `person-protected`, `effect-present`). |
| `src/lib/automation/generalImage/roleProgramMemory.ts` | Widen `parseReplayChecks` regex to admit the 4 new deterministic check kinds and widen `hasVerifiableReplayOperations` to admit: (a) pure reframes, (b) `remove-corner-mark`, (c) plain-backdrop `replace-background`/`cutout-background`/`fill`, (d) explicit numeric `adjust` (`exposure`, `brightness-contrast`, `color-temperature`, `vibrance`, `shadows-highlights`), (e) explicit-RGB `recolor-surface`, and (f) compounds composed strictly of these verifiable operations. Keep `generative`, `inpaint`, `remove-mark` (arbitrary text), and whole-photo non-masked exposure excluded from checked zero-call replay. |
| `src/lib/automation/generalImage/roleProgram.ts` | Ensure `generalizeLayerProgramToRoleProgram` cleanly lifts `remove-corner-mark`, plain-backdrop `replace-background`/`cutout-background`, and explicit-RGB `recolor-surface` to symbolic roles without storing single-photo pixel boxes; add pure `formatRememberedRecipeSkeleton(roleProgram)` emitting only closed typed tokens (`pre: remove-corner-mark(corner-marks); reframe: frame(square, margin=0.10)` — zero free text). |
| `src/automationRuntime/generalImage/generalImageRememberedProgram.ts` | Extend `confirmedRecipeGrounding` so reliable Tier-0/Tier-1 `corner-marks`, `backdrop`, and `product` roles confirm grounding for the newly admitted deterministic ops without inventing boxes; export `buildRememberedExampleInfo(near, methodWasSelected)` using `formatRememberedRecipeSkeleton`. |
| `src/automationRuntime/generalImage/generalImageProgramTask.ts` | Surgical 6-line edit at lines 675–683: replace inline `startingProgramInfo` construction with `buildRememberedExampleInfo(near, methodWasSelected(near.entry))` so near-match remembered recipes pass the pure typed skeleton without leaking any prior vision text. |

*(Sibling test files owned: `measuredVerification.test.ts`, `roleProgram.test.ts`, `roleProgramMemory.test.ts`, `generalImageRecipeLifecycle.test.ts`.)*

## Invariants & Tests

- **Safety & privacy invariants (break-and-restore required on leakage & fallback guards):**
  - **Zero cross-photo text leakage:** `formatRememberedRecipeSkeleton` must NEVER include `roleProgram.description`, `roleProgram.name`, `layer.intent`, `find.noun` from a prior photo, or pixel boxes. Add a regression test feeding canary vision text (`"UNIQUE_PHOTO_1_LOGO_TEXT"`) into Photo 1's program/intent and assert the string is completely absent from Photo 2's `startingProgramInfo`. Deliberately break the sanitizer, watch the test fail, then restore.
  - **Fail-closed replay:** Every newly admitted operation MUST have a negative test where the check fails on Photo 2 (e.g., dirty corner residue after `remove-corner-mark`, cluttered backdrop on `replace-background`, high ΔE/halo on `recolor-surface`, `>0.25%` blown highlights on `+2.0 EV` exposure) and verifies replay rejects cleanly and falls through to fresh planning with zero bad drafts delivered.
  - **Advisory never vetoes:** In normal non-replay runs, the 4 new deterministic checks stay `gating: false` so a normal draft remains keepable on arrival (ADR 0107).
  - **Lifecycle invariants from `recipe1fix` preserved:** Reinforce only on published Keep; demote on Discard / steering / Try Again / exact-command Undo; revoke on permanent project deletion; standalone vs project scoping unchanged.
- **Unit tests:**
  - `measuredVerification.test.ts`: positive + negative synthetic & fixture tests for `corner-mark-removed`, `background-clean`, `recolor-target-match`, `tone-direction`.
  - `roleProgramMemory.test.ts`: test admission, checked replay, and fail-closed fallback for all 4 newly widened op classes + compound `remove-corner-mark + frame`, plus `>0.25%` vs `<0.25%` (single specular glint) exposure headroom.
  - `generalImageRecipeLifecycle.test.ts`: end-to-end project replay lifecycle + `startingProgramInfo` typed skeleton test + zero-leakage test.
  - `npm run typecheck` + targeted `vitest` runs via `slot run --class test`.

## Live Dev Proof

Run a zero-paid-image live dev proof with `agy-cli` `gemini-4-neon-low` across 4 real dev shop photos per request (matching `recipe1fix`'s protocol, plus 1 cross-aspect landscape control per request, **`$0` paid spend**, zero `heldout/` reads):
1. **`+0.3 EV` product exposure** (4 photos + 1 landscape control):
   - Target: Photo 1 plans (`1` call), Photos 2–4 replay at **3/3 Ready and Kept, 0 calls / 0 tokens** (up from `0/3` in `recipe1fix`!).
2. **`Remove corner badge + square 1200×1200 white frame`** (4 dev corner-logo photos + 1 control without corner badge):
   - Target: Photo 1 plans (`1` call), Photos 2–4 replay at **3/3 Ready and Kept, 0 calls / 0 tokens** (saving ~26–58k tokens/photo); control without badge cleanly skips/falls back without false edit.
3. **`Pure white background` (`replace-background` on plain-backdrop dev photos)** (4 photos + 1 cluttered-scene control):
   - Target: Photo 1 plans (`1` call), Photos 2–4 replay at **3/3 Ready and Kept, 0 calls / 0 tokens**; cluttered-scene control fails closed into normal planning and receives the sanitized typed `exampleRecipe` skeleton.
4. **Browser & Keep/Undo check:** Open a real 12+ MP dev photo in Chromium at `1440×900`, replay a kept recipe via Ask, click Keep (1 History entry), Undo (exact restore), and confirm zero console errors.

## Must Not Change

- Batch catalogue pipelines byte-identical (`scripts/catalogue/`, `methodLocal*`, `catalogueLayerRunner.ts`; `30/30` E15 parity).
- Defaults about what leaves the device (`sharePreviews`, `imageServicesAllowed`, local-only `ProgramMemoryStore`) unchanged.
- Advisory measurements never veto ordinary draft delivery; product pixels stay byte-exact outside layer mattes.
- Persisted `ProgramMemorySnapshot` schema remains backward-compatible with existing saved snapshots (older entries still parse cleanly).
