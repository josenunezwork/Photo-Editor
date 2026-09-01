# QR1 — the bounded quality round

Status: ⬜ drafted 2026-09-01, awaiting owner go. Four serial lanes, each independently
shippable; stop after any lane with full value banked. Explicitly **not** a decomposition
round — ADR 0068 governs every touch on the seven big files, and its §4 rules bind here.

## Why this round, and why only this

Deep-reads of the seven biggest files (ADR 0068) killed the "shred the god components" theory
but surfaced a short list of genuinely priced-and-worth-it items, and two conventions whose
absence measurably taxed agents this week (a stale quoted string burned a billed provider call;
JSX-broken sentences defeated grep four times in one audit). Everything below has a named
mechanism, an in-repo precedent to copy, and an honest acceptance gate. What is deliberately
NOT here: PropertiesPanel's sibling sections (ADR 0068: move them when a feature lane is next
in the neighborhood, not as standalone work), any AgentRunWorkspace JSX relocation (scanner-
bound; IMP61D path only), and anything ranked by line count.

---

## QR1a — lint zero: retire the 33-warning exhaustive-deps backlog

**Goal:** `npm run lint` → **0 errors / 0 warnings**, making the idiom gate binary again.
Distribution (measured 2026-09-01): AgentRunWorkspace.tsx 9 · HistoryPanel.tsx 3 ·
FullProjectRequestWorkspace.tsx 3 · AgentOutputWorkspace.tsx 3 · AutomationPanel.tsx 2 ·
LocalRegionCleanupWorkspace.tsx 2 · AiTreatmentWorkspace.tsx 2 · nine singletons.

**Method (per warning, no blanket policy):**
1. Classify: (a) genuinely missing dep whose addition is identity-stable → add it with the
   IMP61D comment pattern ("listed explicitly: hook parameter / ref / setState identity");
   (b) missing dep whose addition CHANGES behavior (re-run effect, new subscription) → do NOT
   "fix" blind; either restructure per the IMP61D hook-extraction template or suppress with a
   hand-written justification comment (house rule: a justified `eslint-disable` is honest;
   an unexplained warning is not);
   (c) unnecessary-dependency warnings → remove with a comment naming why it was safe.
2. For every class-(b) change: a behavior pin first (test proving the effect's firing
   discipline), mutation-checked.
3. AgentRunWorkspace's 9 live inside the authority spine — ADR 0068 §4 applies in full:
   chmod-000 reader discovery before touching, hook-sequence diff after.

**Ownership:** exactly the warning-bearing files + any new behavior-pin tests + this spec +
PLAN.md. **Acceptance:** lint 0/0 · full vitest green · every dep-array change carries its
comment · gate-sweep documentation updated (the "0 errors / 33 warnings" baseline phrase
appears in PLAN gate sweeps and CLAUDE.md — the CLAUDE.md line is the orchestrator's to update,
not the lane's).

## QR1b — greppability: sentences live in copy modules, tests import constants

**Goal:** a user-facing sentence is findable by one literal grep, and no test can rot by
quoting copy.

1. **Copy modules:** every multi-line JSX-broken user-facing sentence on the consent/authority
   surfaces (the class that defeated grep: AgentRunStreamRegion consent variants,
   PlanReviewCard plan-consent copy, the edit-acknowledgement label) moves to the existing
   `runWorkspace/copy.ts` idiom — one exported constant per sentence, JSX interpolates it.
   The copy.ts docblock ("Every consent sentence, acknowledgement checkbox…") already claims
   this role; make it true. Scanner impact: providerRecipientCopy/copy-policy tests read these
   files as text — rule §4.3, rewrite-first with two-direction mutation proof.
2. **Tests import, never quote:** every spec asserting UI copy by string literal switches to
   importing the constant (the green suite's `AGENT_CONSENT` template pattern,
   agent-run.browser.spec.ts:351, is the shape). Inventory by grepping tests for ≥40-char
   quoted sentences that also exist in src.
3. **Dedup rider:** the twice-instantiated Add-popover idiom in PropertiesPanel (main vs
   LayerStylesSection) collapses to one component — duplication, not relocation.
4. **Convention lands in AGENTS.md** (two sentences), so lanes inherit it.

**Ownership:** the copy modules + the JSX call sites + the quoting tests + PropertiesPanel
(Add-popover only) + AGENTS.md + this spec + PLAN.md. **Acceptance:** for each moved sentence,
`git grep "<sentence>"` finds exactly the constant + its test importers · copy-policy scanners
green with mutation proof · vitest + docs:check green · Add-popover renders byte-identically
(snapshot the accessible tree before/after).

## QR1c — MenuBar margins: the five tail dialogs and color-range

Per ADR 0068 §2 (MenuBar): (a) move the five tail dialog components (:4279–4726) to the
existing `src/ui/dialogs/` lazy barrel — twelve identical-shaped dialogs already made this
exact move; PreferencesDialog's ~1 kB boot cost is a logged follow-up (PLAN.md:8652–8656);
(b) convert the color-range block to the store-owned-dialog precedent (`SavedSelectionDialog`,
mounted with zero props).

**Rules:** ADR 0068 §4 in full — empirical reader discovery on MenuBar first (memoDeps scanner
PARSES this file's source; the commandPaletteBoundary test reads its import shape); bundle
gates must move the right direction (boot shrinks or holds; entry holds); the menu-tree pin and
command-catalog pin must prove the tree unchanged (they follow rendering, so they are the
safety net — run them before and after).

**Ownership:** MenuBar.tsx, src/ui/dialogs/** (new files), the affected scanner tests,
chunk-policy/budget constants ONLY if the measured motion requires a reprice (record it),
this spec + PLAN.md. **Acceptance:** menuTreePin byte-identical · memoDeps green · bundle gate
output before/after quoted in the deviation log · vitest + e2e agent-run smoke green.

## QR1d — the session-machine template, deduplicated in place

Per ADR 0068 §2 (useCanvasInteraction): convolve/smudge/clone/liquify are near-duplicate
stampings of one begin/continue/finish template. Collapse them into ONE parameterised
session-machine factory **inside the same file** — zero relocation, so the four intra-file
scanners (vectorEditInteraction, nudgeListenerPhase, spotHealBoundedWiring,
transformCommitPredecessor) keep their ground and the gesture closure stays whole.

**Method:** pin each tool's observable behavior FIRST (the existing tool tests + a
before/after recording of the dispatch-chain order), then fold. Any behavioral delta is a
defect, not a cleanup. **Ownership:** useCanvasInteraction.ts + its test files + this spec +
PLAN.md. **Acceptance:** all four scanners green untouched or rewrite-proven · tool tests
green · the four machines' combined line count shrinks materially (report the number, but the
WIN claimed in PLAN is "one template, four parameterisations — a fix lands once", never lines).

### QR1d DEVIATIONS — qr1d-session-machine

- **DEVIATION — reader discovery.** An empirical `chmod 000` probe confirmed exactly four source-text readers: `vectorEditInteraction.test.ts`, `nudgeListenerPhase.test.ts`, `spotHealBoundedWiring.test.ts`, and `transformCommitPredecessor.test.ts`. All four scanners remain untouched and green; the two filename mentions sampled as controls continued to run without read access.
- **DEVIATION — behavior proof landed first.** Commit `97eb0996` added `sessionMachineWiring.test.ts` before production changed. Its 26 pins cover dispatch priority, each begin → continue → finish ref, publication timing, continuation extent, shared smoothing/flush, settlement order, exact callback dependencies, tool-specific readback/footprint/history, and cancellation order. Final-tree mutations changing Liquify to publish before its warp, removing its width/height continuation fence, and clearing a discarded ref before disposing its backup each made the pin red; restoring each mutation returned it green.
- **DEVIATION — full factory shape.** One hook-free module-scope `createLayerSessionMachine` returns complete `begin`, `continue`, and `finish` methods for four module-scope parameterisations. The factory owns ref publication, pointer/layer identity, Liquify's continue-only size fence, document-to-source conversion, smoothed continuation/trailing flush, and discard/tile/snapshot settlement. Clone/heal, Convolve, Smudge, and Liquify keep their differing readback, pixel application, footprint, label, and history plans explicit. All 117 normalized hook calls, the 12 affected dependency arrays, dispatch ordering, and both cancellation paths match the baseline.
- **DEVIATION — narrow history captures.** Adversarial review found that the shared full-snapshot callbacks referenced the complete finish-port object and session, which could retain stale document and tool state for the lifetime of each undo entry. A new red-then-green structural pin requires the callbacks to close over only `restoreTarget`, `target`, `finalId`, and `backupId`; resource IDs, accounting, registration, and settlement order are unchanged.
- **DEVIATION — conservative measurement.** Counting all four definitions, all twelve hook adapters, `applyScopedRasterFrame`, and `brushOptionsForRasterEffect` gives 554 → 494 lines (−60, 10.8%); no introduced behavior helper is excluded. The whole source file is 5,367 → 5,605 lines (+238) because the shared lifecycle and phase-service contracts are explicit. These are facts, not the claimed win. The win is **a fix lands once instead of four times**.
- **DEVIATION — scoped verification.** The permitted focused Vitest command is green at 9 files / 62 tests, including all four untouched scanners and all four pure paint suites. `npm run lint` is 0 errors / 33 pre-existing warnings; `npm run typecheck`, `npm run docs:check`, and `git diff --check` pass. Per QR1 suite discipline, this lane did not run the full Vitest suite or Playwright; live pointer-capture/WebGL gesture proof remains for the serial merge orchestrator.

---

## Sequencing and effort

Serial (owner's no-concurrent-suites rule), in value order: **QR1b → QR1a → QR1d → QR1c**.
QR1b first because it directly reduces agent/billing risk (the burned provider call class);
QR1c last because it's the only one touching bundle budgets. Each lane: one Codex handoff, one
orchestrator audit (mutation-first), FF-merge, PLAN entry. Estimated shape: QR1b and QR1a are
1-session lanes; QR1d and QR1c are half-session lanes.

## What we are consciously choosing over

Running QR1 before the sweep's Track A means maintenance-dividend before user-visible value.
The reverse order is defensible; the owner picks. The two do not conflict — but not
concurrently (shared files: AgentRunWorkspace, MenuBar).
