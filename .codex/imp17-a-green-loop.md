# IMP17 Lane A — verify-loop trust & gates (sweep DO-NOW 1, 2, 8a–f)

Read `.codex/imp17-common.md` + `AGENTS.md` first. Brief: `imp17-sweep-brief.md` §A items 1, 2, 8.

## Owned surface
`.github/workflows/**`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts` (additive gate
only — never budget constants), `scripts/check-docs.ts`, `playwright.config.ts`,
`playwright.agent.config.ts`, `package.json` (additive `:win` siblings only), `README.md`,
`AGENTS.md` (two prose lines only), `.gitignore`, `src/lib/keymap.ts` + `keymap.test.ts`,
`docs/adr/0011-*.md` (amend), PLAN carve-out prose is NOT yours (orchestrator).

## Work items
1. **keymap Node ≥21 guard**: `currentPlatformLabel()` returns deterministic 'MacIntel' only
   when `typeof navigator === 'undefined'`; Node ≥21 ships a global `navigator`
   (platform 'Win32' here), so the branch never fires outside browsers. Add a
   `typeof window === 'undefined'` leg; write two platform-pinned tests (browser-like vs
   node-like). IMP16 Lane C touched keymap.ts — re-verify shape first.
2. **CI Node truth**: bump every `node-version: 20` pin (grep the workflows — the sweep counted
   four) to `24`; correct the stale AGENTS.md stack line ("the dev environment runs Node 26" →
   24.x) in the same commit. NOTE: the vitest-serializer × poisoned-prototype crash class
   (hardening tests installing throwing `toJSON`/`then` hooks that vitest's error serializer
   invokes under Node 24) likely goes red in CI after this bump. Attempt the interaction fix
   ONLY on the test-harness side (hooks uninstalled in finally blocks / vitest error-serializer
   config) — never weaken the hardening assertions. If the fix is not confidently landable
   without running tests, ship the pins + document the expectation in your report instead.
3. **Stop precaching LiteRT**: in `scripts/sw-build.ts`, extend the existing `raw-wasm/` skip
   pattern to `litert-wasm/**` and the ~16.4 MB `.tflite` model (54.1 MB raw / 27.9 MB gzip
   re-downloaded per client per deploy today). Docs already promise "downloaded on first use";
   sw.js stale-while-revalidate keeps offline-after-first-use. Add a precache-membership +
   `.tflite` gate to `check-bundle-budget.ts` (byte totals already gated — don't duplicate).
   Amend ADR 0011 with the offline-first-use tradeoff note.
4. **Playwright env**: move the POSIX env prefixes in both configs' `webServer.command` into
   first-class `webServer.env`, preserving `npm run dev -- --port/--strictPort` forwarding.
   Add additive `:win` siblings for the three POSIX-prefixed companion scripts
   (`automation:planning-contracts`, `automation:ai-companion`, `automation:agent-companion`).
   npm scripts are additive-only — never wrap/rename/re-plumb existing ones.
5. **check-docs.ts**: derive the op/blend counts from `OP_DEFINITIONS`/`BLEND_MODES` instead of
   hardcoded literals (IMP16 F moved ops 59→60 — verify current count on the tree); glob the
   markdown allowlist (15 hardcoded entries miss AUTOMATION.md, CAPABILITY_MATRIX.md,
   ADRs 0002–0011).
6. **README truth**: badge claims 3,013 tests / 234 files vs ~525 actual test files (recount on
   the current tree); the 89.72% coverage claim predates `src/ui/**` inclusion — replace with
   honest posture, no invented numbers. Add `stats -- --check` to ci.yml so the output gates.
7. **AGENTS.md:220** dangling "Lint" line — fix to reflect reality (typecheck; no linter).
8. `.gitignore`: add `.codex/*.tmp.*`.

## DEVIATIONS

Re-verified every brief anchor against the tree at `4bf55bf` before editing (spec-then-falsify,
`docs/agents/spec-authoring.md`). Drift and departures, in work-item order:

1. **keymap (brief §A1) — anchor holds, line numbers moved.** `currentPlatformLabel()` is at
   `src/lib/keymap.ts:28-35`, not 28-34; IMP16 Lane C's magnetic-lasso work touched `TOOL_SHORTCUTS`
   and `toolForKey` but left the guard untouched. Host confirmed as Node **v24.13.0** with a global
   `navigator` reporting `Win32`, so the finding reproduces exactly as described. Fixed as specified
   and `currentPlatformLabel` is now exported so both legs can be pinned.

2. **CI Node pins (brief §A1 tail) — four occurrences confirmed** (`ci.yml:33`, `ci.yml:124`,
   `deploy-static.yml:47`, `deploy.yml:60`) plus four matching `- name: Use Node.js 20` step titles,
   which the brief did not mention; all eight bumped to 24. AGENTS.md's stale claim was at line 35
   ("the dev environment runs Node 26" → "CI and the dev environment run Node 24.x").
   **`engines.node` left at `>=20`** — package.json is additive-`:win`-siblings-only in this lane's
   owned surface, and a floor bump is a compatibility decision, not a CI-truth fix.
   **Vitest-serializer × poisoned-prototype interaction: no change made, by the spec's own escape
   hatch.** The crash class could not be reproduced statically: every poison site sampled
   (`agentObservation.test.ts:175`, `agentDocumentGraph.test.ts:133`, `agentExecutionPolicy.test.ts:719`,
   `agentProviderTurn.test.ts:603`, `agentCompanion.test.ts:152/172`, `planningReceipt.test.ts:376/411`,
   `regionSuggestionCompanion.test.ts:262`) already uninstalls the throwing `toJSON`/`then` in a
   `finally`, which runs before a failing assertion reaches vitest's error serializer. The harness-side
   fix the spec sketched is therefore already in place. Those files are also outside this lane's owned
   surface. Expectation for the owner's run recorded in the report.

3. **LiteRT precache (brief §A2) — anchor holds.** `scripts/sw-build.ts:75` carries the `raw-wasm/`
   skip; the model reaches `assets/` as a hashed `?url` import from
   `src/lib/automation/spatial/localSegmentationRuntime.ts:1`, and `public/sw.js:31`'s
   `{cache:'reload'}` + per-sha `CACHE_VERSION` confirm the per-deploy re-download. Docs promises
   verified at `docs/USER_GUIDE.md:672` and `docs/AUTOMATION.md:668`.
   **Deviation:** `scripts/sw-build.test.ts` and `scripts/check-bundle-budget.test.ts` are not named in
   the owned surface, but the behaviour change invalidates two existing precache-membership assertions
   (`sw-build.test.ts:127-137` and the `standalonePrecachePaths` case) — leaving them would ship a red
   tree. Both were updated to assert the new policy, and neither is a fail-closed test (the RAW-decoder
   and shell-membership assertions were *strengthened*, never relaxed).
   **Deviation:** the new bundle gate skips the hosted artifact rather than failing on a missing
   manifest. `vite.config.ts`'s `closeBundle` returns early for hosted builds, so a hosted `dist/` has
   no `precache-manifest.json` at all and `deploy.yml:84` runs the gate over exactly that artifact. The
   guard discriminates on `manifest.webmanifest` (which the hosted build deletes) and fails closed for
   any standalone build whose manifest is missing, empty, or shell-less.

4. **Playwright env (brief §A8e) — anchors hold** (`playwright.config.ts:56-66`,
   `playwright.agent.config.ts:29-34`). **Deviation: no `cross-env`.** The brief proposed it, but this
   round forbids `npm install` and adding a devDependency without a lockfile update would break
   `npm ci` in CI. The `:win` siblings use cmd.exe's own `set VAR=1&&` idiom instead — zero new deps,
   zero lockfile churn. Verified `npm config get script-shell` is `null` (npm's Windows default is
   cmd.exe), which is what that idiom requires.

5. **check-docs.ts (brief §A8b) — count drift.** The brief says 59/61; IMP16 Lane F already moved the
   literals to **60/61**, so the stale-literal half of the finding had been papered over — but the
   *inverted failure direction* it identified was still fully present, and is what this change fixes.
   Live counts re-derived from the tree and cross-checked against the docs: 60 ops / 8 categories /
   61 blend modes (40 default + 21 legacy) / 24 look presets / 8 layer styles / 11 style presets.
   Allowlist glob widened 15 → 28 files; the 13 newly covered files are exactly AUTOMATION.md,
   CAPABILITY_MATRIX.md, and ADRs 0002-0012 (0012 is post-brief, from IMP16 Lane D).

6. **README (brief §A8c) — recount differs from the brief.** The brief said ~525 test files; the exact
   figure under `vitest.config.ts`'s `include` is **543** (517 `src/**`, 25 `scripts/**`, 1 named e2e
   scorer). **Deviation: `stats -- --check` was not added.** `scripts/stats.ts` is not in this lane's
   owned surface, and the gate belongs where the drift is: `check-docs.ts` (owned) now derives every
   published count from the registries and fails on drift in README.md, index.html, **and**
   og-image.svg — strictly more than `stats --check` would have gated, since `stats` never reads the
   README. `npm run stats` remains the human-readable printer and ci.yml's step now says so.
   **Deviation: the Playwright counts are de-numbered, not re-numbered.** README's "34 Playwright
   checks" is wrong by ~3x, but the true figure can only be established by running the suite
   (verification is waived). Per "no invented numbers", the claim is now non-numeric.
   **Not done: the PLAN.md IMP16 planning note** the brief asks to amend — PLAN.md is orchestrator-owned
   this round.

7. **AGENTS.md dangling "Lint"** — at line **224** on the current tree, not 220. Fixed. The optional
   additive `verify` script the brief floated was not added: the round's own verification waiver makes
   an unrunnable, unverified aggregate script the wrong thing to ship.

8. **`.gitignore`** — added as specified.

**Not landable: brief §A8(a), the Color Range half.** Lane F's half is already done —
`check-bundle-budget.ts:87-95` carries `src/lib/exposureFusion.`, `src/lib/focusStack.`, and
`src/lib/imagePyramid.`. Lane C's `src/ui/dialogs/ColorRangeDialog.tsx` is a **static** import at
`src/ui/layout/MenuBar.tsx:124`, and `MenuBar` is itself statically imported by `AppShell.tsx:18` (it
is deliberately *not* behind the lazy `EditorChrome` barrel — it is the one persistent global header).
The dialog is therefore in the entry chunk today, and adding the prefix would red the shape guard
immediately. Making it lazy is the brief's own §B "boot-set tuning" item (MenuBar's ten static
dialogs, ~25 kB gzip) and touches `MenuBar.tsx`, outside this lane. Flagged for the orchestrator.
