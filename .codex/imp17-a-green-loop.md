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
(record here)
