# QR1 — the bounded quality round

Status: ✅ **shipped 2026-09-01** in two waves — QR1b, QR1a, QR1d, then QR1a-b (the five orphan
warnings) and QR1c. Five lanes, not the four planned. See PLAN.md § "QR1 wave 1" and § "QR1 wave 2";
PLAN.md is newest-first, so wave 2 appears above wave 1. The planning prose below is preserved as
authored — read the per-lane DEVIATION records for what actually happened. Explicitly **not** a decomposition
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

> **DEVIATION (implementation, 2026-09-01): authoritative lint inventory and absolute ownership.**
> The branch-point lint run still had 33 warnings, but only 28 were in the warning-bearing files
> assigned above. Five warnings omitted from the handoff inventory were already present in
> unowned files: `src/app/AutomationJobCoordinatorProvider.tsx`,
> `src/ui/automation/AutomationJobsDialog.tsx`, `ProjectAutomationWorkspace.tsx`,
> `ProjectMissionWorkspace.tsx`, and `ProjectMissionWorkspaceBoundary.tsx`. This lane retired all
> 28 owned warnings; a scoped ESLint run over every owned source and new pin is 0 errors / 0
> warnings. The repository-wide `npm run lint` result is consequently 0 errors / 5 warnings, not
> the requested 0/0. Editing those five files would violate the handoff's absolute ownership rule,
> so they are left for their owners/orchestrator. This lane did not edit `PLAN.md`, `CLAUDE.md`, or
> any sibling-owned path.

> **DEVIATION (implementation, 2026-09-01): final classification is 16 class-(a), 11 class-(b),
> and 1 class-(c), across 28 owned warning instances.** Eight of Agent Run's nine warnings proved
> to be stable `useCallback([])` identities after the required authority-spine audit and moved to
> class (a); its pending-goal mailbox effect stayed class (b). ESLint described the lazy local-
> segmentation retry token and Agent Run telemetry stage/status/turn tokens as "unnecessary," but
> both deliberately remint or refresh behavior, so they were classified (b) and consumed
> explicitly instead of being deleted. The sole class-(c) removal is Agent Output's three review-
> state dependencies from the tab-inventory memo. Every changed dependency array has an adjacent
> stability, trigger-boundary, or safe-removal explanation; every retained omission has a
> hand-written justification.

> **DEVIATION (implementation, 2026-09-01): class-(b) pins are mutation-proven, with source pins
> retained where no honest runtime seam exists.** `qr1ExhaustiveDeps.behavior.test.ts` was committed
> before implementation and pins all 11 class-(b) trigger boundaries. Mutating all 11 disciplines
> made all 11 cases fail; restoring the recorded bytes made all 11 pass. Runtime pins additionally
> cover Project Target request invalidation, telemetry refresh, History capture/bookmark document
> boundaries, Saved Selection mode reseeding, and Export's open edge; removing those four directly
> observable dependency boundaries made all four runtime files fail, and SHA-256 restoration made
> them pass. Existing Agent Output route-authority, Agent Run one-shot goal-mailbox, and local-
> segmentation retry-boundary suites supply the corresponding runtime evidence. The two Full
> Project decisions remain source-pinned: target eligibility is a private pure derivation keyed by
> a complete serialized fingerprint, while transfer is sampled inside a private reconciliation
> branch with no observable/injectable firing seam. Exporting production internals solely for call-
> count tests would have enlarged the public surface without strengthening behavior proof.

> **DEVIATION (implementation, 2026-09-01): ADR 0068 evidence and permitted verification.** Before
> touching `AgentRunWorkspace.tsx`, chmod-000 discovery made eight real source-reader suites fail
> with `EACCES`; permissions were restored to `0644`. The AST hook-call sequence is identical before
> and after (268 calls / 268 calls), and no extraction or line-count win is claimed. Final serial,
> explicitly file-scoped Vitest runs passed 45 files / 328 tests: 21 touched non-Agent Run files
> (99 tests), all 12 `AgentRunWorkspace.*` files (125 tests), and the remaining seven empirical
> readers plus five membership scanners (104 tests). `npm run typecheck`, `npm run docs:check`,
> `git diff --check`, and owned-file ESLint are green. Per the handoff, the full Vitest suite and
> Playwright were not run; the orchestrator owns those serial merge gates.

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

### DEVIATION records — QR1b (2026-09-01)

- **DEVIATION — scanner mutation evidence.** The provider-recipient scanner was rewritten before
  the copy move. Replacing one of the three derived-recipient template calls with a hardcoded
  recipient made the anchored route count fail at 2 instead of 3; a forbidden recipient sentence
  added to a temporary `.ts` presentation module also failed, while the same `.ts` module using
  `agentRunProviderRecipientLabelV1` stayed green. The checkpoint scanner now parses the complete
  `.ts`/`.tsx` presentation union: a literal `setCheckpointStatus(...)` failed, a table-driven
  setter stayed green, deleting a sole real table read failed the dead-copy check, and moving that
  read to a `.ts` presentation helper stayed green. All mutation probes were restored byte-for-byte.
- **DEVIATION — the brief's edit-acknowledgement label was stale test scaffolding.** The quoted
  `AGENT_EDIT_ACKNOWLEDGEMENT` sentence had no production renderer in this checkout. Its Playwright
  helper conditionally checked a nonexistent control and was therefore a no-op. QR1b removed that
  dead helper and its calls from the editable Agent Run specs instead of inventing a production copy
  constant or widening authority; the immutable live-evaluator exception is recorded below.
- **DEVIATION — live-evaluator hash pin blocks the test-import migration.** `docs:check` pins
  `tests/e2e/agent-run.live-gemini.spec.ts` to SHA-256
  `622e3e332607ea6f36ac71307c490256d12205abb2394050819c4747b06f81a3`. Updating the pin or its
  evidence attestation would require `scripts/check-docs.ts` and historical-evidence ownership,
  which QR1b explicitly does not have. The attempted copy import made `docs:check` fail, so that
  evaluator was restored byte-for-byte; its budget-derived consent template and stale conditional
  acknowledgement helper remain the one declared exception for a future pin-owning lane.
- **DEVIATION — ADR 0068 PropertiesPanel evidence.** The file measured 4,283 lines before and 4,292
  after; line count is not the win. With `PropertiesPanel.tsx` temporarily mode `000`, all eight
  grep candidates were run: the three `PropertiesPanel.*` suites and `properties/lutImportBoundary`
  failed on the unreadable source and are the four real readers, while `check-bundle-budget` and the
  three `PanelDock.*` suites stayed green. The four real readers passed before and after (22 tests).
  Temporary accessible-tree projections for both open Add popovers were captured before and after:
  the main-effects projection was exactly equal (43,265 serialized characters) and the Layer Styles
  projection was exactly equal (5,735 serialized characters). The shared shell is module-scope, adds no
  wrapper, and changes no hook call sequence; the maintenance win is one Radix shell/fix point.
- **DEVIATION — byte-identical provider wording preserved.** The existing provider-consent detail
  says mid-run typed feedback leaves the device to Gemini even when the selected direct recipient is
  OpenAI. QR1b deliberately preserved that rendered sentence to satisfy the byte-identical contract;
  recipient-neutralizing it is a separate copy/product decision. The recipient scanner now
  quarantines that exact legacy sentence to one `copy.ts` owner and proves the shared presentation
  reference, rather than claiming the known mismatch is recipient-derived.
- **DEVIATION — final quoted-copy inventory and ownership exclusions.** Excluding the hash-pinned
  live evaluator above, an AST inventory (including complete-sentence substring assertions) found
  zero quoted UI-copy duplicates of 40 or more characters whose production owner is an owned
  top-level `runWorkspace/*.tsx` file. The only three exact matches left in that source set are two
  intentional class-name pins and one DOM id. Fifteen
  test occurrences remain against production owners outside the absolute edit list: nested
  `runWorkspace/ghost/AgentGhostStoryboard.tsx` and non-TSX `runWorkspace/outcomeProjection.ts`.
  They were inventoried, not edited. A separate physical-JSX scan leaves eight top-level multiline
  nodes, all ordinary status/instruction copy; no consent, authority, or data-boundary sentence in
  the owned source set remains JSX-broken.
- **DEVIATION — negative assertion strength preserved.** The document-switch teardown E2E keeps its
  intentionally short negative needle by deriving the first-sentence prefix from
  `CHECKPOINT_STATUS_COPY`; importing the whole sentence there would have weakened the regression
  check by allowing a stale prefix with a changed suffix to escape detection.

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

### QR1c DEVIATIONS — qr1c-menubar-margins

- **DEVIATION — empirical MenuBar reader discovery preceded every edit.** With
  `src/ui/layout/MenuBar.tsx` temporarily mode `000`, twelve candidate suites were run one at a
  time. Nine failed on `EACCES` and are the real readers:
  `MenuBar.menuTreePin.test.tsx`, `MenuBar.commandCatalogPin.test.tsx`,
  `MenuBar.memoDeps.test.ts`, `MenuBar.commandPaletteBoundary.test.ts`,
  `MenuBar.commandPaletteFailure.test.tsx`, `MenuBar.lazyDialogs.test.tsx`,
  `MenuBar.colorRange.test.tsx`, `MenuBar.test.tsx`, and `src/lib/toolStatus.test.ts`.
  `AppShell.test.tsx`, `menuBar/paletteDisabledReason.test.ts`, and
  `documentByteAdmissionWiring.test.ts` stayed green without read access and are controls, not
  readers. The file was restored to `0644` before baseline testing or implementation.
- **DEVIATION — no existing class-(b)/(c) scanner changed target.** The three source readers still
  own live MenuBar-local contracts: `MenuBar.memoDeps.test.ts` audits the retained command-core
  memo, `MenuBar.commandPaletteBoundary.test.ts` audits the unchanged palette import boundary, and
  `src/lib/toolStatus.test.ts` audits the unchanged eager picker-label seam. Redirecting any of
  them to a dialog file would have weakened locality, so all three remained untouched and green.
  The introduced destination scanner is mutation-proven in both directions and across the mount
  contract: removing the About barrel export, putting `KEYBOARD_SHORTCUT_SECTIONS` back in
  MenuBar, deleting the About mount, and removing `preferencesDialogOpen` from the lazy-group gate
  each made the focused scanner red; byte restoration returned its four cases green.
- **DEVIATION — the five tail dialogs copy the established lazy-barrel precedent without a rendered
  delta.** `EditorHandoffFallbackDialog`, `SaveProjectAsDialog`, `PreferencesDialog`,
  `ShortcutsDialog`, and `AboutDialog` moved to individual files exported by
  `menuBarDialogs.ts`; their normalized component bodies and MenuBar prop blocks compare equal to
  the baseline. Every open flag participates in `menuDialogOpenRequested`, each component is
  lazy-registered through the shared barrel, and shortcut-help data no longer appears in
  MenuBar's source. `MenuBar.tsx` measures 4,726 → 4,161 lines, but the claimed win is the named
  lazy margin and ownership boundary, not line count.
- **DEVIATION — Color Range uses an owned UI-local request store plus a zero-prop lazy Host.** The
  absolute edit list excludes `src/state/**`, so `colorRangeDialogStore.ts` is the tiny eager seam:
  it seeds the current tool values, increments an explicit-open session, holds no `PixelBuffer` or
  Canvas authority, and exposes the shared pure selection math needed by the retained headless
  command. `ColorRangeDialogHost` owns the one-readback cache, 150 ms preview debounce, overlay,
  submit, and toast lifecycle; the existing presentational leaf and the headless command's closed
  parameter/refusal contract remain unchanged. Removing the session increment reused one sample
  across two explicit opens and failed its test (one call instead of two); removing final teardown
  left the global open flag true and failed its test. Both mutations were restored.
- **DEVIATION — adversarial review found and closed a development StrictMode lifetime bug.** A
  synchronous passive-effect cleanup would have interpreted React's initial
  setup → cleanup → setup probe as a real Host unmount and dismissed an already-open Color Range
  dialog. Teardown now waits one microtask and closes only when the Host is still inactive and the
  open-session token is unchanged. The regression test opens before a `<StrictMode>` render and
  proves the dialog stays open with one sample; removing the active-Host guard made it red
  (`open=false`), while removing the real-unmount close made the teardown case red (`open=true`).
  Independent final correctness and UX reviews report no remaining findings. Silent latency on a
  deliberately cold first dialog-chunk load remains the existing `Suspense fallback={null}`
  precedent and is left to a future shared loading/error-boundary lane.
- **DEVIATION — both behavioral pins are byte-identical.** Before and after SHA-256 is
  `f130730fe39cf1ee566be650cec173f15dbe829701ed85b9b26e0205cd7384fe` for the 1,230-row
  `MenuBar.menuTreePin.json` and
  `73e32f4f9eac6c65d15f246c3c47aa3cacf4520b0798c090e10f26d8bb18ce93` for
  `editorCommandCatalogPin.ts`; neither file has a diff. Their focused suites pass without a pin
  regeneration environment variable.
- **DEVIATION — measured bundle motion requires no reprice.** Baseline gate output was:
  `Bundle-size budget OK: entry index-6mwOD6RK.js 298.90 kB, boot 523.42 kB,
  install-precached 1121.04 kB, on-demand Agent Run 331.33 kB [agent-lazy 319.02 kB,
  agent-brief-lazy 4.20 kB, agent-learn-lazy 8.11 kB], non-Agent on-demand 214.89 kB gzip
  (budgets 340.00 kB / 524.00 kB / 1122.00 kB / 355.00 kB / 220.00 kB); shape guard clean.`
  Final gate output is: `Bundle-size budget OK: entry index-gPr61T6S.js 296.10 kB, boot
  520.62 kB, install-precached 1121.18 kB, on-demand Agent Run 331.32 kB [agent-lazy 319.02 kB,
  agent-brief-lazy 4.20 kB, agent-learn-lazy 8.10 kB], non-Agent on-demand 214.89 kB gzip
  (budgets 340.00 kB / 524.00 kB / 1122.00 kB / 355.00 kB / 220.00 kB); shape guard clean.`
  Entry and boot each shrink 2.80 kB, install-precache moves +0.14 kB, Agent on-demand moves
  −0.01 kB, and non-Agent on-demand holds. WASM, install-precache, approved hash, and shape checks
  are clean; no chunk policy or budget constant changed.
- **DEVIATION — scoped verification and absolute ownership.** The permitted final Vitest matrix is
  green at 15 files / 289 tests: all nine empirical readers, both new dialog-boundary suites,
  Color Range math and parameter contracts, keymap behavior, and bundle-budget tests. Owned-file
  ESLint is clean; repository `npm run lint` exits zero with 0 errors / 5 warnings, all in the five
  sibling-owned QR1a files already recorded above. `npm run typecheck`, `npm run docs:check`,
  `npm run build`, the bundle evaluator, pin hashes, and `git diff --check` pass. This lane changed
  only `MenuBar.tsx`, `src/ui/dialogs/**`, and this spec; it did not edit sibling-owned files,
  `PLAN.md`, bundle constants, or generated artifacts. Per suite discipline it did not run the
  full Vitest suite, Playwright, or the agent-run smoke; the serial merge orchestrator owns those
  browser/full-suite gates.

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

### QR1a-b DEVIATION records — qr1ab-orphan-warnings (2026-09-01)

- **DEVIATION — authoritative inventory and classification.** The branch-point
  `npm run lint` reproduced exactly the five handed-off warnings. The final count is
  **1 class-(a), 4 class-(b), and 0 class-(c)**. The class-(a) coordinator cleanup captures
  `pendingJobChangeIdsRef.current` at effect setup; repository-wide inspection found no
  assignment to that ref's `.current`, so cleanup still clears the same stable Set. The four
  class-(b) boundaries deliberately retain one-shot recovery-focus firing, recipe-id-only
  variable reseeding, the complete three-field project-witness fingerprint, and the lazy mission
  retry remint token. No dependency was removed as genuinely unnecessary.
- **DEVIATION — behavior pins landed before production and are mutation-proven.** Commit
  `55634c34` added `qr1abExhaustiveDeps.behavior.test.ts` before the production edits. Mutating
  all four firing disciplines to the lint-suggested bad shapes — adding the full health-feedback
  object, replacing the selected-recipe id with object identity, replacing the project fingerprint
  with object identity, and removing the retry-attempt dependency — made all four cases fail.
  Restoring the recorded SHA-256 bytes made all four pass. After the retry token was consumed
  explicitly, a separate mutation removing `void attempt` made its pin fail alone; SHA-256
  restoration returned the file to green.
- **DEVIATION — honest warning retirement.** The recovery-focus, recipe-default, and
  project-witness dependency arrays keep adjacent hand-written `react-hooks/exhaustive-deps`
  justifications because adding the reported object identities changes when their effects fire.
  The mission boundary follows QR1a's existing local-segmentation precedent: it documents and
  explicitly consumes `attempt` while retaining `[attempt]`, so an explicit retry remints the
  rejected `React.lazy` payload instead of deleting the behavior-bearing token.
- **DEVIATION — reviewer follow-up pins the consumers, not only the arrays.** The source pin also
  requires the successful health refresh to mint its focus handoff, variable edits to preserve
  sibling values, the witness to reach the planner invalidation key, and the retry control to
  increment and publish `attempt`. Mutating those four connections to a false focus flag, a
  replacement variable map, a constant planner key, and a no-op retry made all four cases fail;
  byte-identical restoration returned the pin green.
- **DEVIATION — scoped verification and ownership.** `npm run lint` is **0 errors / 0 warnings**.
  Nine related file-scoped Vitest files pass at 84 tests, including the new four-case pin, the
  source-reader check, and the two mounted provider consumers; `npm run typecheck`,
  `npm run docs:check`, scoped ESLint, and `git diff --check` pass. Per the handoff, this lane did
  not run the full Vitest suite or Playwright, did not edit `PLAN.md`,
  and stayed within the five absolute-owned source files, one new pin file, and this deviation log.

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
