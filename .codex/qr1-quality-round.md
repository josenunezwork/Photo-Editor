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
