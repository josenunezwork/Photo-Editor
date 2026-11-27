# Lane Plan: `plan1-tiers` — Model Tiers by Decision & Automatic Escalation

**Rank:** #1 · **Expected saving:** **45–70% model dollar spend** on metered Gemini API (`$0.75/$3.75` vs `$4/$20` across 55–85% of V3 tokens), **2–3× lower latency** on ranking/review turns, and lower Neon quota burn on `agy-cli`. · **Paid cap:** `$0` (subscription `agy-cli` / local dev-receipt replay; zero paid image calls).

## Goal as a Class

Split LayerProgram model calls by decision difficulty across all photo and request classes instead of running every call on the flagship reasoning tier:
- **Fast / cheap tier (`gemini-3.8-flash` on Gemini HTTP; `gemini-3.8-flash-low` on `agy-cli`):**
  1. `layer-program-rank` (picking the best candidate tile `A..D` from one native contact sheet + `$0` summaries — 32.8% of `v3live4` calls, 20.8% of tokens).
  2. `layer-program-point` (picking one numbered badge from a bounded candidate list).
  3. First-pass `layer-program-review` on deterministic/on-device drafts (34.2% of `v3live4` tokens) — **only enabled by default after the offline dev-receipt replay clears the agreement bar**.
  4. Routine single-intent or `startingProgram`-seeded `layer-program-plan` (parameter fill / adapting a saved recipe) — behind an explicit tier profile (`--tier-profile balanced` / opt-in) until replay confirms ≥95% Turn-1 admission and structural parity.
- **Strong tier (`gemini-4-neon-low` on `agy-cli`; `gemini-4-carbon` on Gemini HTTP):**
  1. `layer-program-repair` (diagnostic reasoning over failed drafts — only 3.9% of `v3live4` tokens; never downgrade).
  2. `expert-critic` (post-repair review, paid generative-layer review, and escalation when the fast reviewer returns `unclear` or flags a repairable defect on a paid layer).
  3. Complex/compound/generative `layer-program-plan`, plus automatic escalation whenever a fast-tier `routine` plan returns `invalid-proposal`, `invalid-json`, or `layer-program-cannot-meet` on an image-capable/compound request.

This helps every single-photo Ask edit and every batch task that hits the planner/critic, regardless of photo subject or request wording.

## Owned Files & Exact Changes (Strictly Disjoint)

| File | Exact Functions / Changes |
|---|---|
| `scripts/generalImageWorker/geminiProviderRouting.ts` | Extend `GeminiPlannerRoutingConfiguration` and `createGeminiRoutingPolicy` to support a named tier preset (`balanced`: `critic` = `gemini-3.8-flash`, `routine`/`repair`/`expert-critic` = `GEMINI_LATEST_MODEL`; `economy`: `routine` + `critic` = `gemini-3.8-flash`, `repair` + `expert-critic` = `GEMINI_LATEST_MODEL`) while keeping the current all-latest default intact until verified. Validate every configured route model against `PRICES` and `/v1/models` capabilities. |
| `scripts/generalImageWorker/geminiProvider.ts` | Replace uniform `policy.maxOutputTokens` (`8192`) and flat `GEMINI_ROUTE_THINKING` with per-decision output & thinking caps inside `propose`: for `layerProgram.mode === 'review'` with `candidateLabels` (`rank`) or `mode === 'point'`, set `thinkingLevel: 'MINIMAL'` (on Flash) / `'LOW'` (on Carbon) and `maxOutputTokens: Math.min(policy.maxOutputTokens, 1024)`; for `review`, `2048`; keep `repair` and `plan` at `policy.maxOutputTokens`. |
| `scripts/generalImageWorker/agyCliProvider.ts` | Keep `AGY_CLI_ROUTE_DEFAULTS` unchanged by default; add explicit per-route overrides (`routine`, `repair`, `critic`, `expert-critic`) cleanly in `resolveAgyCliRoutes` so `critic` (Flash) and `expert-critic` (Neon) can run different model families (`gemini-3.8-flash-low` vs `gemini-4-neon-low`) without collapsing `expert-critic` onto the `critic` model. |
| `scripts/generalImageWorker/engineSettings.ts` | Add additive flags `repair-model`, `expert-critic-model`, and `tier-profile` to `ENGINE_SETTINGS_FLAGS` and `mergeEngineSettings` (preserving all existing flag names and precedence). |
| `scripts/generalImageWorker/launcherBackend.ts` | Fix `criticModel` plumbing so `--expert-critic-model` and `--repair-model` bind independently instead of copying `--critic-model` onto `expertCriticModel` (`launcherBackend.ts:199,206,297`). Thread `--tier-profile` into Gemini and `agy-cli` routing builders. |
| `src/automationRuntime/generalImage/generalImageModelTurns.ts` | Add route-aware tier selection & automatic escalation inside `proposeModelTurn` (without touching `generalImageProgramTask.ts` or `layerProgramFlow.ts`): (1) route post-repair reviews and paid-generative reviews onto `'expert-critic'` (reason `'generative-review'` / `'uncertain-review'`) when `policy['expert-critic'].model !== policy.critic.model`; (2) if a `critic` review returns any `unclear` finding on a non-trivial layer and `expert-critic` is distinct and within budget, escalate once to `'expert-critic'`; (3) if a cheap `routine` plan fails with `invalid-proposal` / `invalid-json` and `repair` uses a stronger model within budget, escalate once to `'repair'` (reason `'execution-failure'`). Preserve exact reservation/refund/receipt verification for every route. |
| `scripts/engine-eval/replayModelTier.ts` (new) | Zero-paid-image offline dev-receipt tier verifier: loads saved dev receipts (`v3live4`, `genlive1`, `repair2`), reconstructs exact `rank` (29 calls), `review` (18+ drafts), and `plan` (20 frontier tasks) requests from saved source/candidate/contact-sheet files, replays each decision through candidate tier vs Neon baseline, and prints: valid JSON/schema admission rate, winner/verdict agreement, false-clean rate vs judge verdicts, token delta, metered USD delta, and p50/p95 latency. |

*(Sibling test files owned: `agyCliProvider.test.ts`, `geminiProviderRouting.test.ts`, `geminiProvider.test.ts`, `engineSettings.test.ts`, `launcherBackend.test.ts`, `generalImageModelTurns.test.ts`.)*

## Invariants & Tests

- **Receipt & budget safety (break-and-restore required):**
  - Escalation from `critic` → `expert-critic` or `routine` → `repair` MUST reserve the escalated route's `maxCostMicrosPerCall` against both `modelAllowance` and `maxModelCostMicros`, and reconcile `receipt.model === policy[escalatedRoute].model`. Deliberately break the route-model receipt check or allowance check in `generalImageModelTurns.ts`, watch the policy test fail, and restore.
  - Metered Gemini API pricing window and `PRICES` fail-closed guards remain intact (`geminiProviderRouting.test.ts`).
  - Zero new credentials, zero changes to default provider selection or what leaves the device.
- **Unit tests:**
  - Per-route distinct model resolution (`routine` ≠ `repair`, `critic` ≠ `expert-critic`) on both `agy-cli` and `gemini`.
  - Per-decision `maxOutputTokens` and `thinkingLevel` projection on `geminiProvider.ts` (`rank`/`point` ≤ `1024`, `review` ≤ `2048`).
  - Escalation triggers (`unclear` review → `expert-critic`, `invalid-proposal` cheap `routine` → `repair`, paid-gen review → `expert-critic`) and non-escalation when budget/call-cap is exhausted or models are identical.
  - `npm run typecheck` + targeted `vitest` runs via `slot run --class test`.

## Live Dev Proof (Without a Big Bench)

Run `scripts/engine-eval/replayModelTier.ts` (using subscription `agy-cli` `gemini-3.8-flash-low` vs `gemini-4-neon-low`; **`$0` paid image calls**, zero `heldout/` reads):
1. **Rank replay (29 saved dev rank calls from `v3live4` + `genlive1`):**
   - Target: **≥96% schema admission** (`≥28/29`), **≥85% winner agreement** with Neon, **0 regressions** on the 6 non-baseline wins (`E13`, `H07`, `T12`, `T2`, `L-grounding-medium`, `L-grounding-hard`), median latency **≤50%** of Neon (`≤6.5 s` vs `13.0 s`).
2. **Review replay (18 saved `v3live4` drafts + 6 `repair2` baseline drafts = 24 dev drafts):**
   - Target: **≥96% schema admission**, **≥85% binary `clean` vs `look` agreement** with Neon, false-clean rate against saved dev judge verdicts **≤ Neon baseline** (escalated `unclear` calls counted in total tokens).
3. **Plan replay (20 `v3live4` dev frontier tasks, plan turn only — compile + `generalImageLayerProgramReplyAllowed` + `$0` local execution/checks):**
   - Target: **≥95% Turn-1 admission** (`≥19/20`), **0 ungrounded/invalid op choices**, report exact metered-equivalent dollar saving for `balanced` (`critic=Flash`) vs `economy` (`routine+critic=Flash`) so the integrator/owner can promote the proven preset.

## Must Not Change

- Batch catalogue pipelines (`scripts/catalogue/`, `catalogueLayerRunner.ts`, `methodLocal*`) stay byte-identical.
- Default behavior for what leaves the device (`sharePreviews`, `imageServicesAllowed`, standalone no-upload build) stays unchanged.
- Advisory measurements never veto; no mechanical quality stop counters.
- Existing `--planner-model`, `--critic-model`, `--routine-model` CLI flags keep backward-compatible behavior.
