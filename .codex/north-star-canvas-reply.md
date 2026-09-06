# North star — the Canvas Reply program (CR1–CR9)

**Opened 2026-09-03.** Owner-directed: *"be creative; look at how the agentic harness works and its
capability. We are not married to how it functions and it was created by LLMs so we can change.
Think of giving the user a magical experience."* This is a product-experience program that sits
beside `north-star-agent-experience.md` (what it is like to hand work over) and
`north-star-agent-perception.md` (what the agent can see). CR changes **what it is like to ask**.

Everything below was produced on 2026-09-03 by a 69-agent pass (seven source readers, ten
designers, fifty judged proposals, one synthesis, one adversarial critic) and one live run driven
through `window.gimpshopAutomation` on the shipped keyless planner. The full material is the
owner's artifact "The Canvas Is the Reply"; this file is the binding distillation. Every
`file:line` here was read on 2026-09-03 and is a **hypothesis** for the lane that inherits it
(`docs/agents/spec-authoring.md` §2).

---

## 1. The diagnosis

**We built a courtroom around a slider.** Measured live, keyless, goal "Give this a warm vintage
look." (two effect nodes, one inspect read):

| # | Gesture | Note |
|---|---|---|
| 1 | Open Agent Run | 460 px column; lazy chunk spinner |
| 2 | Click the goal field | |
| 3 | Type the sentence | preflight badge settles ~250 ms later |
| 4 | Prepare Exact Preview (Cmd+Enter) | a 768 × 480 PNG of the image already on screen |
| 5 | Tick consent | 44-word sentence that itself says "Nothing leaves the browser" |
| 6 | Ask Local Planner (Cmd+Enter) | plan card arrives as text rows: tool · operation · target · "Agent predicts" |
| 7 | Approve Plan | "This approval authorizes 2 listed edits" |
| 8 | Approve the read step | `inspect_image` pauses for its own Approve inside an approved plan |
| 9 | Keep Edit | colour temperature lands ~75 s in; "Applied — Review Result" |
| 10 | Tick consent **again** | the box unchecked itself between edits |
| 11 | Review & Continue | disabled until the box is ticked; "Run budget is getting low." |
| 12 | Keep All Passed (1) | vignette lands; undo depth 2 |

Twelve gestures, two consent ticks, ≈700 words of chrome, ≈100 s, for two nodes the Looks panel
applies in one click. The proposal card is a paragraph; the canvas beside it never moves until the
edit is committed. The opt-in Preview button renders a ≤176 px thumbnail after locking the whole
app `inert` (`withRevertedDocumentState` → `acquireDocumentIsolation`).

Other measured facts the lanes stand on (readers' evidence, verified by the orchestrator where marked ✔):

- The keyless lexicon is 15 single intents + 5 composites; every number must be typed; ~40
  "unsafe" words (remove, blur, crop, text, noise, mask, select, scale…) refuse the whole goal.
  "Make it warmer" → `no-safe-action`: *"State the operation, target, and every value explicitly."*
  (`agentLocalPlanner.ts:209-210`; the typed failure reason `incomplete-command` at
  `agentLocalPlannerLexicon.ts:760` ✔).
- A 23-entry shipped preset table exists (`agentPlanPresets.ts`, ✔ 23 ids) and is reachable only
  through a provider plan card (ADR 0034).
- CanvasView composes a speculative Document every frame for hover previews with no store write,
  no history, no isolation: `documentForEffectSoloPreview` / `documentForLookPresetPreview` /
  `documentForLayerBlendPreview` at `src/ui/canvas/CanvasView.tsx:2124-2127` ✔, action
  `previewLookPreset` at `src/ui/canvas/CanvasActionsContext.tsx:312` ✔, revision fence
  `withTransientRevision` at `src/state/effectStateHelpers.ts:53` ✔. **The agent path never uses it.**
- The executors already build a pure "after" Document: `afterDocument` at
  `src/lib/automation/agent/layer/agentEffectExecution.ts:49` ✔ and `buildAfterDocument` at
  `src/lib/automation/agent/layer/agentAdjustmentExecution.ts:130` ✔.
- `PROPOSAL_PREVIEWABLE_FAMILIES` at `src/automationRuntime/proposalPreviewCoordinator.ts:56` ✔;
  Compare Options is pinned to `[50, 100, 150]` at `:239` ✔ over `deriveProposalStrengthVariants`,
  which already re-validates any scale through the parser clamps.
- The AX30 critic bench (`src/lib/automation/agent/agentEditCritic.ts`, eight codes with
  thresholds and copy) has **zero non-test importers** ✔. The AX31 centaur turn is unwired ✔.
- A full recomposite is ~0.8 ms on the 7-layer 1600 × 1000 sample; segmentation (LiteRT,
  WebGPU then WASM, 256 px letterbox, six classes + a top-edge `sky-estimate` heuristic) is
  reachable only from Select ▸ Subject/Background/Sky and is parity-tiered manual-only. **No
  segmentation latency figure exists anywhere in the repo.**
- Twelve front doors and ~60 automation nouns; four disconnected histories; "brief" and "plan"
  each mean three things.
- The default run source is `'gemini'` wherever the dev companion is compiled in
  (`AgentRunWorkspace.tsx:712-714`, `agentGoalPreflight.ts:154`); keyless is the default only in
  builds without the companion. **Any keyless fork keys on `runSource === 'local-planner'`, never on
  the default.**

## 2. The organising idea

**The canvas is the reply.** When you ask for something, the answer is the pixels changing on the
real canvas, not a card describing what the pixels would do. Everything else follows from taking
that literally: a value-less word picks a shipped preset and the photo already shows it; a handle
on the canvas edge replaces the three-thumbnail Compare Options; on the keyless seat undo plus a
restore point replaces consent, Approve and the second review; the agent draws what it measures on
the image; a ring plus a word becomes a masked adjustment layer; forty photos get a rehearsal grid
and a morning review in Cull mode.

Why only we can: millisecond WebGL recomposite, native undo as a proven rollback, on-device
segmentation and measurement, a fully described command catalog, and a 100% local privacy story.

## 3. What already ships — do NOT rebuild (build on it, name the delta)

| Assumed missing | Reality (verify at lane time) | The real delta |
|---|---|---|
| Live on-canvas preview | Shipped for Looks / effect solo / layer blend hover (CanvasView.tsx:2118-2143) | An agent proposal has never been fed into that slot |
| Ghost preview of a plan | AX29: free storyboard while typing + a gestured **single** composite in an isolated branch (`agentGhostStage.ts:6-7`, `:330-334` — one composite only) | N frames need new capture points inside the branch; not a reuse |
| Strength variants | Compare Options: three fixed scales, three serial isolation cycles | Continuous scale, on-canvas rail, and an execution channel for a gesture-born value |
| Preset magnitudes | 23 shipped presets, provider-plan-only (ADR 0034:33-44 admits the keyless seat ships them) | Keyless single-intent, direction-only routing |
| "Warm this up" keyless | The warm-vintage **composite** already answers it with a plan card | The tie between "warm" (composite trigger) and "warmer" (intent term) must be re-pinned deliberately |
| Rewind | Per-checkpoint rewind ships in the Decide region **after** a run ends (`agentRunRollback.ts:188-191` TERMINAL_STAGES) | Live-run availability (a stricter proof, not a removal of the fence) |
| Agent rows in History | Witness-minted `agent-history-<n>` ids exist (`agentRunDocumentWitness.ts`) | HistoryPanel renders them identically to hand edits; label them |
| Restore point | AX21 mints one Library version at stage `requesting` and refuses at 5 slots (`agentRunRestorePointMint.ts:94`) | Re-mint at window boundaries; batch sink must use the wrapper |
| Library versions | `pushProjectDocumentVersion` **evicts** the oldest beyond five (`libraryDb.ts:833`) | Never call the raw primitive from a batch sink |
| Sky region | `'sky-estimate'` candidate kind ships as a top-edge heuristic (`localSegmentation.ts:15,:56,:187`) | Label it an estimate; no model class |
| Auto fixes | `autoLevelsMap`, `autoContrastMap`, `autoWhiteBalanceGains` ship (`src/lib/autoEnhance.ts`) as editor/store commands tiered **reviewed-local** (`agentCommandParityDecisions.ts:481-485`); they are **not** in the closed photo-action recipe vocabulary (`recipeTypes.ts:59-85`) — corrected 2026-09-03 by cr6/cr8 | Bind Look findings to them through a human-activated exact adapter over the shipped math; no recipe action, plan preset, provider tool or parity re-tier |
| Hold-to-peek | `\` "Hold to peek before effects" ships (`keymap.ts:97,:263`; `compareEffectsPeek`) | Put the agent's hold on the **chip**, never on the canvas (pointer-down belongs to tools) |
| Taste memory | AX27 class-keyed kept/undone ledger; Creative Studio has a pairwise ledger with a no-free-text rule | Per-mille strength rows, pairwise counters; starting positions only |
| Critic bench | AX30's eight critics, thresholds, describe copy | Zero consumers; a static import from boot or jobs graphs repeats the AX30 M8 gate failure — dynamic import only |
| Batch | AX17/18 fan-out (≤24 tabs, per-target review), Jobs pump with AX20 shift ceilings, Cull mode with prefetch | Library-version output step, rehearsal grid, review source for Cull |

## 4. Hard constraints (every lane)

1. **Provider seats are byte-identical.** Every change is keyless-first (`runSource === 'local-planner'`,
   no provider transport). The consent sentence, arming checkbox, segment counter and
   "Sharing previews · Stop" chip stay unchanged on companion, hosted-proxy and BYO-key seats.
2. **Every mutation is one native undo command with a mutation checkpoint and a commit witness.**
   No change bypasses `agentMutationCheckpoint.ts` / `agentCommitWitness.ts`.
3. **The model never authors a number.** Every value that runs is typed, a shipped constant, or a
   human's release on a handle, re-validated through the same parser clamps and fingerprinted.
4. **A restore point before autonomy.** Undo dies on reload; autosave writes on a 2.5 s debounce
   (`useDocumentIO.ts:1037`). Any posture that lets an edit land unreviewed mints an AX21 restore
   point first and falls back to Approve when the mint is refused.
5. **No durable record carries authority** (ADR 0058, 0065). Instant is session-only in v1.
6. **The human draws or accepts the region; no provider ever receives a mask.** Destructive
   regional work keeps Local Region Review, the ≤50% cap and the one-use token.
7. **Critics, verdicts and predictions advise** (ADR 0067). A pin or caption never keeps, reverts
   or re-scrubs; tapping a critic selects a shipped id.
8. **No browser speech input.** Recognisers transit vendor servers — an undisclosed egress channel.
9. **Bundle gates.** Agent on-demand family `331.42`/355 kB gzip at IMP31R (re-measure at lane
   time). **Corrected 2026-09-03 (cr1, cr4):** literal boot/entry/precache byte identity is
   impossible for a change that adds a slot to `CanvasView`, a modality to `AppShell`, or a label to
   `HistoryPanel`, because those files are eager. The rule is therefore: every fence stays green, the
   boot shape guard and precache root set are unchanged, and an eager delta is **measured, stated,
   and capped by bundle-audit §5's 2 kB escalation threshold** (AGENTS.md's dormant-code rule still
   applies: nothing eager may be dead until a later lane mounts it). The static-import boundary is
   the narrower rule cr1 states: CanvasView gains no import from `src/lib/automation/agent/**`,
   `src/automationRuntime/**`, or Agent Run UI; its slot is agent-agnostic and fed by dynamic
   import. New surfaces land in their own exact-named lazy roots; **reserving a root is an
   orchestrator commit** (it touches `chunk-policy.ts`, `vite.config.ts`, `sw-build.ts`,
   `check-bundle-budget.ts` and the **three** existing registration tests, plus a new fourth test
   for the Vite manual-chunk map that cr5/cr6/cr8 found missing) — a spec names the root it needs
   and does not edit the registration files. Roots requested by the planning lanes: `agent-look`
   (cr6), `editor-coach` (cr8), and `agent-fan` (cr5, contested by its own binding rule — resolved
   at review).
10. **ADR 0068.** No line-count argument against the seven large files; changes are additive forks
    and new lazy modules.
11. **ADR 0066's consent doctrine:** a decision may be narrowed, counted and made revocable; it may
    not be deleted. Every bend below is phrased that way.
12. **AX33 §3.5:** no swipe or ambient gesture resolves consent, egress or a destructive class.

## 5. Invariant renegotiations (the ADR text a lane must draft, never edit in place)

| Rule | From | To | Why it protected the process |
|---|---|---|---|
| ADR 0027 §3 + ADR 0034 | A value the operator never typed can never execute; a value-less clause refuses; presets are provider-plan-only | A value executes if typed, **or** a shipped preset selected by the operator's words and shown before commit, **or** (new gesture-authorship ADR) released by the operator's hand on a handle over an admissible proposal | All three are human/repository-authored, deterministic, displayed, one checkpointed undo |
| ADR 0023 + 0061 (keyless) | Consent checkbox per preview generation | On the keyless seat the ask gesture is the consent; provider seats unchanged | The consent guards egress; the keyless sentence says nothing leaves |
| ADR 0010 + 0013 + 0014 (keyless) | Per-mutation pause; reads pause; grants die in 30 min; persisted policy only adds review | Session-only "Instant" posture auto-defers the five ADR 0010 classes and auto-approves reads; revocable from the chip; restore point first; persisted Block honoured | The pause added a decision point, not safety; durability is kept by constraint 4 |
| ADR 0020 + 0025 | Four mutations; Keep ends the run | Rolling window of four unreviewed edits; wire ceilings (`agentRunLimits.ts:17-22`) stay the caps | Reach is bounded by native undo, not by ending the conversation |
| ADR 0004 §spatial + 0008 + parity 705/718 | Any part word diverts; segmentation manual-only; ≤50% cap; adjustments refuse while a selection is live | For the non-destructive adjustment class only: ring or accepted candidate → duplicate → mask-from-selection → adjustment (baked mask, three undo commands); cap stays for fill | Venue changes, protection does not |
| ADR 0060 D3 + 0058 | Canary covers only the canary; resume re-consents | Keyless recipe-expressible looks: counted grant after the canary's Keep, Library version per target first | ADR 0060 records the rule is enforced nowhere at runtime |
| AX27 §1D.3 | Ledger only withholds | Ledger may set a starting position and record per-mille / pairwise rows; never selects a commit; no free text about the person | The cost of a wrong prior is one visible, undoable position |

**ADR numbering:** the IMP36 hold names "ADR 0028" for gesture-authored values, but 0028 is the
settled-run-to-Jobs bridge. A spec drafts its ADR text inside the spec (a `### ADR draft` section)
for the orchestrator to mint; it does not create `docs/adr/*.md`. **Schedule (assigned 2026-09-03
after the planning lanes each asked for "0070"):**

| ADR | Spec | Identity |
|---|---|---|
| 0069 | cr3 | Gesture authorship: a handle release over an admissible proposal (keyless first) |
| 0070 | cr4 | Keyless Instant sessions with restore-backed review windows |
| 0071 | cr5 | Refusal fan candidate admission |
| 0072 | cr6 | Gesture-bound local Look suggestions |
| 0073 | cr7 | Reviewed-region masked local adjustments (narrows ADR 0004 §spatial / 0008 for the adjustment class) |
| 0074 | cr8 | Critic voices as closed local copy (clarifies ADR 0009's narration boundary) |
| 0075 | cr9 | Project look rollout with per-target Library versions (narrowly supersedes ADR 0028 §"No auto-enqueue" and ADR 0030's batch-lane sentence; amends 0060 D3 / 0058) |

Amendments to existing ADRs (0027 §3, 0034, 0010, 0013, 0014, 0020/0025, 0023/0061) are appended to
those files as dated blockquotes by the orchestrator, in the order the implementation waves need them.

## 6. The lane map — nine specs

Planning lanes run in parallel and each writes exactly one spec. Implementation is staged in waves
by dependency; every spec states its merge order against siblings.

| Spec | Change | Size | Depends on | One-line scope |
|---|---|---|---|---|
| `cr1-canvas-reply.md` | 1 · The canvas is the reply | M (+ cut 2) | — | Pure proposal → Document mapper; one agent-agnostic transient-preview slot in CanvasView; chip + aria-live; cut 1 document-target `manage-effect` / `add-adjustment`; **cut 2 layer-target** so the isolated branch retires for all three previewable families; **the phone "peek" sheet state and the AT contract every later lane inherits** |
| `cr2-numbers-are-our-job.md` | 2 · Numbers are our job | S | cr1 (for the on-canvas moment; executes without it) | `incomplete-command` → one-step keyless plan carrying `presetId` from a pinned intent × sign-word table; card shows preset label and values; re-pin the warm/warmer tie; ADR 0034 amendment text |
| `cr3-the-handle.md` | 3 · The handle | L | cr1, cr2 | Caller-supplied scale over `deriveProposalStrengthVariants`; on-canvas rail in a lazy overlay; readback of the displayed frame; release → approve with the scaled proposal; per-mille ledger row; v1 inside approved plan steps (ADR 0021 clamp floor), then the gesture-authorship ADR (0069 draft) for unplanned proposals; retires Compare Options |
| `cr4-undo-is-the-consent.md` | 4 · Undo is the consent | L (two halves) | cr1 | Keyless "Instant" posture keyed on run source: restore-point-first, skip Prepare/consent, auto-mint the five-class allowlist, auto-approve reads, rolling window, Keep no longer ends the run; the "N agent edits · undoable" chip with an always-visible "Ask before each edit" exit, hold-on-chip peek, filmstrip drag-to-rewind via a live-run proof; agent rows labelled in HistoryPanel; ledger writes only on explicit Keep / next unrelated commit / observed undo |
| `cr5-the-fan.md` | 5 · The fan | M | cr1, cr2 | Refusal carries deterministic `fanCandidates`; hover-to-canvas strip through the Looks hover path; tap commits; reel (never bare Space); seven-tap bracket over a snapshot-from-derived-document compositor method; "Make N of these" exit to a variant queue |
| `cr6-marks-on-the-photo.md` | 6 · Marks on the photo | L | cr1 | Gesture-only Look in its own idle-triggered lazy root; pre-edit finding table beside the critic bench over a 3×3 rect grid; findings bind to auto-levels / auto-white-balance photo actions; ephemeral overlay state (never `annotationSlice`); post-edit top-3 hotspot pins from the existing heatmap raster; provenance stage per agent step |
| `cr7-circle-it.md` | 7 · Circle it | L (three cuts) | cr1, cr2 | Cut 1: selection-scoped adjustment compile (duplicate → mask-from-selection → adjustment) replacing the live-selection refusal; cut 2: ring lasso variant snapping to the best-overlap segmentation class with an accept tap; cut 3: nouns face/subject/background in the lexicon, sky as the shipped estimate; parity rows for `select.subject/background` (reviewed-candidate for the adjustment class); measure segmentation latency first |
| `cr8-the-critics-speak.md` | 8 · The critics speak | M | cr3, cr4 | Dynamic-import-only wiring of the eight critics: voice table keyed by code + bp on the handle's and chip's frames; editor-side Guard line in its own lazy root with per-history-index cached inspection; Jobs `AutomationJobCriticReceipt` with its own decoder; unsure-first digest |
| `cr9-do-this-to-the-rest.md` | 9 · Do this to the rest | XL (four phases) | cr4, cr8 | `library-version` recipe output step through the AX21 mint wrapper (never the raw primitive); counted in-session grant on the canary's Keep; hidden-canvas rehearsal compositor at ≤192 px; Cull-mode review source over the job ledger with P keep / X put-back; single-metric outcome matching as a follow-on |

## 7. Shared contracts every spec must carry

- **§ Phone form.** Below 900 px the workspace is a sheet over the canvas (pinned by
  `tests/e2e/touch-agent-run.browser.spec.ts`). cr1 defines the "peek" state (sheet shrinks to a
  bottom strip holding the chip and Enter/Esc while a proposal is on the canvas); every hover in
  cr5/cr6/cr8 gets a tap twin (tap once = audition, tap again = commit). Each spec says what its
  surface does at 375 × 812.
- **§ Keyboard and screen-reader form.** Fan = radiogroup with arrow keys + measured live
  caption; chip = button opening a listbox of frames; pins = focusable buttons in a "Look
  findings" region; handle = `role=slider` with the existing 0.01 / 0.1 steps; every hover has a
  focus twin; announcements extend the **five** persistent live regions CanvasView already exposes
  (`CanvasView.tsx:7016-7037`: guide, before/after comparison, look preview, effect solo, history
  scrub — corrected 2026-09-03 by every planning lane; the first draft said four), never add a sixth.
  cr1 generalises the look-preview channel into the one transient-canvas-preview announcer the other
  lanes consume.
- **§ Byte contract.** Measure before and after per `docs/agents/bundle-audit.md` §5; name the
  root; a lane over 2 kB escalates; a new root is requested, not registered.
- **§ Parity.** Any command re-tiered gets a decision row citing
  `agentCommandParityDecisions.ts` (`docs/agents/spec-authoring.md` §4).
- **§ E2E discipline.** `prepareAndRunProviderGoal` (renamed by the RENAME lane on 2026-09-04 from `prepareAndRunProviderGoal`; `runInstantLocalGoal` is the keyless twin) (`tests/e2e/agent-run.browser.spec.ts:441-451`)
  becomes provider-only under cr4; 12 e2e specs and ~83 unit/component test files pin consent or
  Prepare. cr4's spec budgets that rewrite as one orchestrator-owned lane; other specs list the
  pins they touch and leave the canonical helper alone.

## 8. Verification rules (orchestrator-owned; specs must make them possible)

- Every spec ships a **mutation script** (`## Verification`): the one most load-bearing guard,
  how to neutralise it, which test goes red, restore by sha256.
- **Spec-then-falsify.** Every `file:line` above is a hypothesis; the spec's `## Evidence` section
  re-reads each and records `> **DEVIATION (planning, 2026-09-03): …**` where source disagrees.
- Targeted tests only in lanes; one serial full gate at integration (`npm run verify`, then
  `npx vitest run --no-file-parallelism`, then the relevant Playwright project). Never two suites
  at once.
- Land by fast-forward after rebase; the gate-swept tree is the tree that ships.

## 9. What the adversarial critic corrected on the first synthesis (carry forward)

1. ADR 0028 is taken; use 0069+.
2. `pushProjectDocumentVersion` evicts beyond five — only the AX21 wrapper refuses.
3. The Approve gate also guarded durability (undo dies on reload, autosave writes in seconds) →
   constraint 4.
4. The default source is Gemini in companion builds → key on `runSource`.
5. Undercounted shipped pieces: post-run rewind UI, `sky-estimate`, `autoEnhance` maps, the
   warm-vintage composite path.
6. Persisting Instant is three ADR amendments plus a graduation-store codec change → session-only.
7. Test pins: 12 e2e specs + ~83 unit/component files, not 21.
8. Missing modalities: the phone sheet and the keyboard/AT contract → §7.

## 11. Orchestrator decisions after the spec review (2026-09-03, binding on every lane)

The nine specs were reviewed by 27 verifiers, one cross-spec pass and one verdict pass (Opus).
All nine are *revise*, none unsound. These decisions close the cross-spec contradictions; a spec
that disagrees with this section is wrong and is corrected, not argued with.

1. **Eager bytes.** §4.9's measured rule is the only byte rule. Every lane cites §4.9 and deletes
   any private "0.00 kB landing gate".
2. **One chip host.** cr1's `AgentCanvasReplyControls` is the single on-canvas chip + listbox host
   and is a **composition contract**: callers register *frame groups* (a label, an ordered list of
   frame descriptors `{ id, label, thumbnailUrl?, onAudition, onCommit }`) and the host renders them
   as option groups in its one listbox. cr4's run-history filmstrip is a frame group inside it,
   not a second chip; cr3's rail and cr5's fan publish frame descriptors into it; cr8's two
   "exact mount paths" collapse to this one host. No sibling changes the host's semantics.
3. **The phone peek strip is a composition contract, not a fixed row.** cr1 ships: a caller-supplied
   identity/summary slot, one primary commit button whose *label the caller supplies*, one secondary
   return control whose label cr1 fixes as **Back to Review**, and one optional third control. No
   fixed 72 px height claim; the strip publishes its measured inset. Program verbs (one per action
   class, owned by cr1's copy module): pre-commit approval of a proposal = **Approve** (the existing
   verb; no existing Approve control is relabelled, and the strip's caller-supplied primary label for
   a proposal is Approve); post-commit verdict = **Keep** (as today: Keep Result / Keep Edit);
   return-to-committed = **Back to Review**; cancel-and-close = **Cancel**; reopen-a-saved-version =
   **Put Back**. "Cancel Preview" is not a string; "Restore" is not a string. (Corrected 2026-09-03
   after the cr1 revision: an earlier draft of this row said "commit = Keep".)
4. **Peek is non-modal.** In effective peek the sheet drops `role=dialog`, `aria-modal` and the focus
   trap, and AppShell drops backdrop and canvas isolation in the same render. cr3 §4 is corrected.
   Focus on peek entry lands on the peek host region, never on Approve.
5. **Render precedence.** cr1 §3.2 becomes a matrix naming every occupant of the canvas's one
   speculative source: transient proposal document (cr1), run-checkpoint comparison (cr4), history
   scrub, and the canvas-pointer-down revocation cr8 relies on; cr6's marks are a **non-exclusive
   overlay layer**, not an occupant.
6. **cr7's mask plane.** cr1 stays Document-only. When cr7 reaches its slot in the canvas sequence it
   adds the transient resource plane (a lease-keyed mask upload) as *its own* additive seam in
   CanvasView; until then cr7 Cut 1 is designed against that seam and lands after it. cr1 is not
   amended post hoc.
7. **`vite.config.ts`.** cr1 may add exact source pins for its own new modules (it is first in the
   train). From cr2 onward the orchestrator owns the file: lanes hand up their new-module path list
   in §13 and the orchestrator adds the exact pins in one post-merge commit per wave. cr2, cr3 and
   cr9 drop `vite.config.ts` from their positive lists.
8. **Roots.** One orchestrator commit reserves **`agent-look`** (cr6) and **`editor-coach`** (cr8),
   touching `scripts/chunk-policy.ts`, `vite.config.ts`, `scripts/sw-build.ts`,
   `scripts/check-bundle-budget.ts`, their three tests, and a new fourth test
   `scripts/vite.config.chunk-policy.test.ts` (chunk-name → emitted-root mapping). **`agent-fan` is
   not reserved**: bundle-audit §5.3 routes the Fan to `agent-lazy/` (or `agent-brief-lazy/` if it
   mounts in intake). cr7 requests no root.
9. **ADRs.** Mint in this order, numbers per §5: cr1 none (record its no-ADR determination in PLAN);
   ADR 0034 amendment + ADR 0027 §3 amendment (cr2); ADR 0034 second amendment naming cr2's date +
   ADR 0027 §3 narrowing + AX33 §3.5 narrowing (cr3); ADR 0069 (cr3); ADR 0070 (cr4, with the
   persisted-`ask` clause made unconditional) then cr4's nine existing-ADR amendments; 0071 (cr5),
   0072 (cr6), 0073 (cr7 — it narrows ADR 0004 §spatial and **0018**, leaves 0008's cap intact;
   §5 row 5 is corrected accordingly), 0074 (cr8, a new ADR, not an ADR 0009 amendment; its closing
   sentence names no number), 0075 (cr9). One consolidated **AX27 §1D.3** amendment covers cr3's
   per-mille starting position, cr4's kept/undone verdicts and cr5's pairwise counter and names both
   storage keys (`gimpshop:agentTasteLedger`, `gimpshop:agentFanTaste:v1`).
10. **Train (serial where a file is shared; one additive seam per lane on `CanvasView.tsx`,
    `CanvasActionsContext.tsx` and `AgentRunWorkspace.tsx`, never a lifecycle rewrite):**
    `cr1 → cr2 → cr3a (pure: scaler, ledger V2, limits, release token) → cr3b (rail) → cr4 Half B
    (chip frame group, live rewind, Compositor/effectComparison — cr4 owns those two files and
    `pushProjectDocumentVersionIfCapacityV1`) → cr4 Half A (Instant posture) → RENAME LANE
    (orchestrator: `prepareAndRunProviderGoal` → `prepareAndRunProviderGoal`, `runInstantLocalGoal`,
    ~14 e2e + ~85 test files; every lane before this point calls the old helper, every lane after it
    the new) → cr6 → cr7 (adds the mask plane seam, then Cut 1) → cr5a (look-only fan) → cr8a/8b/8c
    → cr9 A (after cr4) / C (after cr1) / B (after A+C) / D (after cr8)`. cr5b (bracket) and cr3
    Cut 2 stay held on owner answers. Pure-library halves may run concurrently with a UI lane only
    when their file sets are disjoint.
11. **Orchestrator-owned lanes.** A docs lane at the end (`docs/manual/agent-run.md`,
    `accessibility.md`, `automation-recipes.md`, `docs/AUTOMATION.md`; every lane hands up its
    paragraph in §13). An integration lane owning `copy.checkpoint.policy.test.ts`, the final
    `copy.policy.test.ts` pass, the exhaustive AX33 `touchConsentInvariant` scan list, cr4's pin
    rewrite, and every `vite.config.ts` exact pin.
12. **Sizing.** cr1 is XL (split derivation seam / phone-peek + AT), cr2 L, cr5 L (5a / 5b / held
    5c), cr8 XL (8a / 8b / 8c). Recorded as dated deviations in each spec.
13. **cr9 announcements** use Cull's own live region for Morning Review; the cr1 channel only while
    the editor canvas is mounted. cr9's rollout sheet is presented inside the ordinary review sheet;
    no third phone posture.
14. **The byte runway (measured after cr1 landed, 2026-09-03).** cr1's seam cost entry +1.16,
    boot +1.17, install-precache +1.25, Agent on-demand +3.87 kB gzip; every fence green. Post-cr1
    headroom: **boot 0.19 kB**, install-precache 0.06 kB, Agent 18.18 kB, non-Agent 5.14 kB. The
    binding fence for this program is **boot**, not precache: `CanvasView.tsx`,
    `CanvasActionsContext.tsx` and `AppShell.tsx` sit in the boot chunk, so every later eager seam
    charges boot, and no precache eviction helps boot. Sourcemap attribution found **no module
    duplication** and no dead precached code. Therefore an orchestrator **byte-runway lane** lands
    before cr2 with no fence change: (B1) make `useDocumentIO.ts:55-68`'s static imports of the
    GIMPshop / OpenRaster codecs (`src/lib/project/gimpshop.ts`, `openRaster.ts`, ≈11.9 kB gzip
    in boot) dynamic on the same pattern the PSD path already uses at `:808` / `:2344`, keeping
    only the small predicates static; (B2) split `src/lib/seamCarving.ts` so boot keeps only
    `resampleBilinear` (≈2 kB freed); (B3) pin `agentRunLimits.ts` + `agentToolNames.ts` to
    `agent-run` and the four `studio/**` modules of `designRenderSampling` to
    `creative-studio-artifacts` (2.58 kB precache, no code change); (B4) cut the two precached
    static edges into `agentExactStoreCommand` (`useAutomationRuntime.ts:4`, `mintedSteps.ts:28`,
    both inside async functions) and let Rollup re-place it (≈2.3 kB precache). Expected: boot
    headroom ≈ 14 kB, precache ≈ 5 kB. **Owner decision, not taken by the orchestrator:** the only
    further clean precache unlock is reserving a `whole-layer-filters-lazy/` root for the 14.84 kB
    CPU-filter registry (reached through exactly one dynamic door) and repricing the non-Agent
    on-demand fence 220 → 232 kB — a relocation from install cost to first-use cost, not a size
    win. Nothing here raises boot or precache.
15. **The Agent on-demand fence after cr3b (measured 2026-09-03, owner decision pending).** With
    cr3b's rail landed and pinned, the Agent on-demand family measures **350.81 / 355 kB gzip**
    (agent-lazy 333.06, agent-review-lazy 4.91, agent-brief-lazy 4.70, agent-learn-lazy 8.14).
    A sourcemap audit found **no module duplication** anywhere in the family and no dead code
    worth deleting (largest candidate 0.26 kB): cr3b's own new code is 5.6 kB and 3.7 kB is cr3a's
    substrate (release token, taste ledger V2) that only became reachable when the rail imported it.
    The remaining lanes' own estimates sum to roughly 50–80 kB (cr3c ≤1, cr4 5–8, cr6 7.5, cr7 ≈5,
    cr5a 8–13, cr8 4–7, cr9 23–39), against **4.2 kB** of headroom. Bundle-audit §5.7's order
    (move behind a gesture → delete duplication → escalate, never raise a number in-lane) is
    exhausted at step 2 for this family, because every module already sits behind the Agent Run
    open gesture and is runtime-cached after first use. **Proposed to the owner, not applied:**
    reprice `AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` 355 → **430 kB** with this measured argument
    written into `scripts/check-bundle-budget.ts` — the fence prices first-use fetch cost of a
    surface the visitor has explicitly opened, not install cost; install-precache (1126) and boot
    (524) stay exactly where they are; per-lane deltas stay individually escalated above 2 kB.
    Until the owner decides, only lanes that fit the 4.2 kB (cr3c, then cr4 Half B if it measures
    under) proceed; cr4 Half A, cr6, cr7, cr5a, cr8 and cr9 are blocked on this decision.


## 10. Open decisions for the owner (a spec proposes; it does not decide)

- Gesture-authorship ADR scope: previewable families only, keyless first; extend to unplanned
  provider proposals?
- Persisting Instant across reloads (later ADR + codec) — worth it?
- Implicit Keep: "kept" only on explicit Keep or next unrelated commit; a walked-away session
  records nothing.
- ADR 0020/0025: rolling window as one short amendment to both.
- Segmentation pre-warm policy (composer focus / Alt-drag start / never until cached) and whether
  the raw feathered ring is an acceptable v1.
- Compositor single-slot cache thrash during a continuous scrub: reuse the ghost stage's
  24 MP / 4,000 ms slow-device rule or measure a new threshold.
- Critic threshold calibration against real hand-slider moves before the coach ships.
- Library-version sink: refuse-with-reason at the cap, or one restore point per batch?
- Where the single Look gesture lives (canvas-edge button, Cmd+K, collapsed header) given the
  PM-first shell and the landing-contract e2e pins.

### 11.16 The single chip host grows three generic affordances (orchestrator decision, 2026-09-03)

cr4 Half B built its run-history frame group against cr1's `AgentCanvasReplyControls` exactly as landed and
stopped on §11 item 2: the host takes `frameGroups` as a prop, its trigger's only handler is `onClick`, it has no
press-and-hold audition, no group-scoped action slot, and the frame descriptor has no `disabled` member. So
hold-to-compare on the chip does not exist yet (Backslash is the only hold), "Rewind to This Point…" ships as copy
with nowhere to render, and boundary frames refuse inside their own `onCommit`. Decision: the host stays single and
prop-composed (no registration API), and grows exactly three generic affordances — a per-group `hold` (250 ms
press captures the pointer, auditions, and every release path ends it; a hold never commits, per AX33 §3.5), a
per-group `action` slot rendered by the host as one labelled button (the two-press rewind confirmation mounts
there; the group owns the state machine), and `disabled` on the descriptor (rendered, announced, unselectable,
skipped by arrows, never committed). The host carries no agent word or CR4 identifier. This is lane **cr4-host**
(`lanes/cr4host.impl.md`), file-disjoint from cr4 Half A and run alongside it; the RENAME/helper lane receives Half
B's four browser scenarios afterwards.

Two smaller records from the same day. **cr3c's byte escalation is accepted:** +2.42 kB on the Agent on-demand fence
(350.86 → 353.28 of 430) for the plan-seat handle, above the 2 kB per-lane clause; the two trims the lane named are
worth well under half a kilobyte and a third build, so they were not taken — the clause worked as written (stop,
report, decide). **`libraryDb.ts` ownership:** cr4 §8 lists it under Half A, but §8's own sentence gives CR4's
`pushProjectDocumentVersionIfCapacityV1` to Half B, which built it there; Half A adds only the `libraryStore.ts`
wrapper. No dual writer occurred; the list is read as amended.

### 11.17 cr6's four owner questions, answered (orchestrator decision under the 2026-09-03 delegation)

The owner delegated program decisions to the orchestrator on 2026-09-03 ("go with your decisions, I agree"). cr6 §14
asked four. (1) **The primary Look door** is the spec's recommendation: the blank idle keyless Agent Run intake,
immediately after the existing primary action and before Plan Mode — it keeps the Agent-root and boot/precache
contract; canvas-edge and Cmd+K doors are not built. (2) **ADR 0072 is accepted as drafted**: a contained local
micro-flow that adds no provider or autonomous authority; one-press automatic treatment choice is rejected. (3)
**The >2 kB disposition** is Shape 1, decided after measurement, not before: cr6's Cut A UI sits behind the reserved
`agent-look-lazy/` root (charged to the Agent family, fence 430), so the lane measures, reports the split between
the root and the shared `agent-lazy` charge, and stops above 2 kB on the *shared* part only; the root's own bytes
are first-use bytes of a surface nobody opens by accident. (4) **Cut B stays keyless** (`runSource ===
'local-planner'`); extending post-edit marks to provider seats is a later decision with its own evidence, not
never.

### 11.18 cr5's three questions, answered (orchestrator, 2026-09-03 delegation)

(1) **ADR 0071 is accepted as drafted**: one explicit candidate activation — a labelled press — may narrow the
existing keyless refusal into one checked portable-Look commit under the draft's narrow/count/revoke terms; the count
stays the draft's. (2) **CR5c's compositor cut is a measurement request for a later lane**, after cr4 Half B's
`Compositor`/`effectComparison` lifecycle (landed 2026-09-03); it is not a byte-identity gate and not part of cr5a.
(3) **The durable Fan taste key** `gimpshop:agentFanTaste:v1` may persist its closed pairwise integer counter whose
sole effect is the initial focus/reel cursor (AX27 §1D.3): integers only, no ids, no goal text, cleared with the
taste ledger.

### 11.19 cr8's seven questions, answered (orchestrator, 2026-09-03 delegation)

(1) **No editor-wide Guard widening in v1**: "outside any run" stays bound to the retained, explicit, session-only
keyless choice; a later widening is its own decision. (2) **ADR 0074's wording is approved as drafted** (a new ADR
clarifying ADR 0009's narration boundary). (3) **The two correction mappings are approved** — white-balance drift →
Auto White Balance, zone-contrast collapse → Auto Contrast, compiled from the shipped auto-enhance math and verified
before offer; every other code stays voice-only. (4) **Calibration targets approved as proposed** (clipping FNR ≤ 2 %
/ FPR ≤ 5 %, non-clipping ≤ 10 %, the corpus minimums, the staged rollout): no non-clipping voice or Guard offer is
enabled before its target is met and recorded. (5) **Reader-first / writer-second Jobs rollout approved**, the reader
release is the rollback floor; arbitrary rollback to a pre-reader build is not required. (6) **`job-critic` is a
session-only notification**; a durable row is a separately owned follow-on. (7) **Bundle spend is decided on the
measured delta**, with one hard fact the lane must plan around: the `editor-coach` root is charged to the non-Agent
family, whose headroom after the whole-layer-filters move is **2.88 kB against 232** — cr8 reports the five numbers
and the eager CanvasView/editorStore movement and STOPS before landing anything that reds the non-Agent fence; the
orchestrator then chooses between an eviction and a measured reprice. Nothing in cr8 may raise a fence itself.

### 11.20 cr9's four questions, answered (orchestrator, 2026-09-03 delegation)

(1) **Version-slot policy confirmed as specified**: one non-evicting Library version per executed target (cr4 Half
B's `pushProjectDocumentVersionIfCapacityV1` is the primitive), a target already at five is refused rather than
rotated, and a prepared version is retained after a pre-commit failure. No destructive retention rule is
authorised. (2) **Count interpretation stays conservative**: the canary counts inside ADR 0060's 24, so the button
tops out at 23 others; no widening ADR. (3) **ADR 0075 is approved with its ADR 0008 clause narrowed, not struck**:
the exception admits exactly one kind of Library write — the non-evicting per-target version minted under an
explicit counted grant on the keyless seat, through the cr4 primitive, refusing at capacity — and nothing else
(no project-file writes, no deletes, no rotation). That keeps Phase B reachable on a minted authority, as the
spec requires. (4) **Bytes are decided on the two measured numbers**: the eager entry/boot delta for the Library
reservation/CAS is accepted if it lands at or under the spec's ≤ 1.5 kB estimate (report it separately); the lazy
aggregate is accepted after gesture-gating and de-duplication *provided every fence stays green as fenced today* —
cr9 may not raise a fence, and if the Agent family would red, cr9 stops after Phase A/B and defers Rehearsal /
Morning Review rather than removing another surface.

### 11.21 cr4 Half A: the byte escalation accepted, and the host renders for a live run-history group (orchestrator, 2026-09-03)

**Bytes.** Half A measured +8.84 kB on the Agent on-demand fence (354.68 → 363.52 of 430), of which +1.21 kB is
Half B's frames and port emitted for the first time and the rest is Half A's posture plus Half B's live-rewind
proof (531 lines) emitted by Half A's import. The two halves together cost ≈ 9.25 kB against cr4's own 4.5–8 kB
planning estimate; the per-lane clause did its job (stop, report, decide) and the excess over the estimate is
about 1.3 kB on a surface only Instant opens. **Accepted**; no trim lane. The 25 additive lines in
`AgentRunDecisionRegion.tsx` outside §8 are accepted as the seam they are.

**The mount point.** cr1's host renders only while `canvasReply !== null` — while something is pending review —
and an admitted Instant window is exactly the state where nothing is pending, so hold-to-compare, the rewind
action and the run-history frames have no host during ordinary Instant work. Decision under §11 item 2: **the
single host renders whenever it has at least one frame group to show** — a pending review as today, or a
non-empty run-history group while an Instant window is admitted or its marks are unsettled. When only the
run-history group is present the strip's primary is **Keep** (the post-commit verb; it settles the window's marks
and closes it), the second control is **Back to Review** only if a review is pending (otherwise absent), and the
third control is the always-visible "Ask before each edit" exit. The render-precedence matrix gains that row; the
peek rules are cr1's unchanged. This is lane **cr4-mount** (`lanes/cr4mount.impl.md`), before RENAME. Not decided
here: automatic child-window re-admission (a fifth proposal still falls back to Ask; Keep + Run Instantly reaches
the next window) and plan-less inspect reads, which pause per ADR 0070 decision 2's own words.

### 11.22 The peek substrate learns a second owner: the run-history seat (orchestrator, 2026-09-03)

cr4-mount put cr1's host on screen for a live run-history group, but the phone strip never appears there: peek
is requested only through the canvas-reply owner registration in `AgentRunWorkspace.tsx`, and the run-history
seat is by definition the state with no such offer. So on a phone during ordinary Instant work a person can
compare and rewind from the chip but cannot press Keep from it, and Back to Review is unreachable in every
state. Decision under §11 item 2: **cr1's peek registration gains a second owner kind, `run-history`**, requested
while an admitted Instant window holds at least one witnessed edit and no review is pending; the strip then
composes exactly as §11.21 says (primary **Keep**, second **Back to Review** only with a pending review — which
means the canvas-reply owner wins the registration whenever both exist — third the "Ask before each edit"
exit). Peek entry, exit, focus hand-back and the 375-px rules stay cr1's; the owner kind only decides who may
request the strip and what its primary is. The two `toHaveCount(0)` assertions cr4-mount pinned are replaced
by the positive scenario. This is lane **cr4-peek** (`lanes/cr4peek.impl.md`), before RENAME.

### 11.23 An Instant window must actually be a window (orchestrator, 2026-09-04)

cr4-mount's browser repair proved two shipped Half A defects nothing in jsdom could see — an admitted window
never dispatched (a stale closure read the pre-preview state) and the §3.11 foreign-commit watchdog revoked the
window on its own first edit, because a command reaches the undo stack before the mutation-checkpoint boundary
marks it — and then flagged a third from source: `agentInstantGrantAdmitsMutationV1` fences on the
`documentGeneration` fixed at admission, `spendAgentInstantWindowSlotV1` only decrements, and every applied edit
publishes a new generation, so the second proposal in a window cannot match the grant and falls back to ordinary
review. "Apply up to four supported local edits without pausing" is at most one in the landed code. Decision:
this is a defect against ADR 0070 as accepted, not a scoping choice. Lane **cr4-window** (`lanes/cr4window.impl.md`)
re-arms the grant's generation fence on each *marked* own edit (the mark is the proof the edit was the agent's,
so the fence advances exactly there and nowhere else), keeps the foreign-commit revocation for any unmarked
generation change, proves four consecutive edits in one window in the browser and the refusal of the fifth, and
distinguishes the two pause causes the fixer could not (the fence, and the fresh-preview pause after each
edit — the latter is §3.5's design only if the next proposal's preview is prepared without a press). It runs
after cr4-peek and before RENAME.

Two process rules from the same repair, binding on every later lane and gate: a worktree that boots a dev
server (any Playwright run) must hold a **copied** `node_modules` (`cp -Rc`, an APFS clone), never the symlink
the lane recipe uses for unit work — `docs/agents/e2e-discipline.md` §4 already says so; and a browser scenario
that asserts a surface exists is worth more than ten jsdom cases that inject the state the surface needs.

### 11.24 Keep must keep its confirmation (orchestrator, 2026-09-04)

cr4-peek's browser repair found a pre-existing defect nobody owned: `checkpointStatus` is one `role="status"`
line shared by decision acknowledgements and auto-save chatter, and every Keep's receipt (`addTimeline`) is a
dependency of the safe-boundary auto-checkpoint effect, so the acknowledgement is overwritten about 20 ms
later by "Saving a local recovery checkpoint…" and then by a sentence that ends "nothing in your document
changed" — directly after agent edits were settled. It costs the desktop result-card Keep its confirmation
too, not only the phone seat's. Decision: fix it, in lane **cr4-window** (whose ownership of the Instant fork
is widened to `keepReviewedResult`, `keepInstantWindow` and the safe-boundary effect for this one change): the
decision acknowledgement gets its own `role="status"` channel that auto-save chatter never writes, or the
receipt is ordered before the acknowledgement — whichever keeps ADR 0023's one-live-region-per-purpose rule
and lets cr4-peek's scenario assert persistence again instead of emission. The e2e assertion pattern the
repair introduced (a MutationObserver installed on quiet ground before the press, asserted with
`expect.poll`) is the right way to prove a transient; it stays.

### 11.25 One restore point per Instant run, and the ADR 0023/0061 reading (orchestrator, 2026-09-04)

cr4-window measured that an Instant run writes **two** Library versions — the awaited admission's (ADR 0070
decision 3's restore point) and AX21's ordinary per-run-id trigger — stable at +2, costing two of the five
capacity slots per run, against decision 3's "exactly one". Decision: a defect. Lane **cr4-restore**
(`lanes/cr4restore.impl.md`) makes AX21's per-run trigger recognise the version the admission already minted
for that run id (the coordinator's proof carries the version id) and mint nothing, keeping the trigger for
every non-Instant run byte-identical; proven in Chromium by counting Library versions after one Instant run
(+1) and after one ordinary run (+1). It runs before RENAME because it touches the restore-point tests RENAME
re-pins. The 22 additive lines cr4-window placed in `AgentRunStreamRegion.tsx` (the acknowledgement's own
`role="status"`) are accepted — the brief named the wrong file for that JSX.

**The ADR 0023 / 0061 amendment tension** ("counted to one child window and at most four mutations" against
"revoked on any fresh visual-preview requirement") is read the way cr4-window built it: the count governs, and
"fresh visual-preview requirement" means one the window did not itself arm — a requirement raised by anything
other than the window's own next step revokes; the window preparing its own next preview does not. cr4-restore
writes that sentence as a dated amendment blockquote into ADR 0023 and ADR 0061. Two observations from the same
lane are recorded, not acted on: AX26's `tightenAgentRunPlanEvaluationV1` has no consumer (whoever wires it must
tighten the composed relief value, not only the plan arm), and no `Edits N/4` surface exists — the run-history
group label is the counter, which is enough.

### 11.26 Half B's Backslash hold is dormant; wire it (orchestrator, 2026-09-04)

The RENAME lane refused to write Half B's "hold Backslash inside Agent Run restores current pixels" scenario
because the product cannot pass it: `AgentRunWorkspace.tsx` (~:10765–10803) supplies neither
`runCheckpointComparisonAvailable` nor the two hold handlers to the keyboard hook, and binds
`keyboard.onKeyUp` nowhere, so cr4 Half B's keymap entry and hook members are dead code. Decision: lane
**cr4-hold** (`lanes/cr4hold.impl.md`) wires the three in the Instant fork (available only while a run
checkpoint exists and the window is live or its marks unsettled; key-down auditions through the same port
cr4-host's chip hold uses, key-up / blur / hidden tab / unmount restore current pixels exactly once), writes
that browser scenario with the new helper, and runs it. Small, before cr6. The three components that own a
local `status` sentence fed from neither copy table (`AgentExportRequestCard.tsx:52` hardcodes its initial
value) are a copy-policy debt outside this program — recorded as a task, not a lane.

### 11.27 cr6 Cut B (CR6b) accepted at its measured charge; every reserved root needs a dispatch arm (orchestrator, 2026-09-04)

cr6 landed Cut A alone under §3.1's pre-approved split: Cut A's shared `agent-lazy` charge is +0.92 kB and its
own root 7.98 kB; adding only Cut B's connected-component pass took the shared charge to +2.13 kB against
§11.17's 2.00 kB stop, and that 1.29 kB is irreducibly shared (its only caller is the checkpoint-diff group
CanvasView reaches dynamically, so pinning it to `agent-look` would load the root on every diff). The lane
spent the available de-duplication first. Decision: the 0.13 kB overrun is noise on a fence with 56 kB of
room; **CR6b is accepted at its measured charge** and runs as lane `cr6b` (`lanes/cr6b.impl.md`) after cr7,
building exactly the Cut B the lane reverted (hotspots, captions, provenance sidecar; keyless-seat only) with
its 14 tests, and turning ADR 0072 decision 8's "accepted but unimplemented" note into a dated implementation
note. Cut A's eager delta (entry +1.43, boot +1.45 kB: the agent-agnostic marks layer in CanvasView's graph)
is inside §4.9's measured rule and accepted.

**A registration gap.** `agent-look` was reserved in all four registration files and the emitted-root map,
and still had no `manualChunks` dispatch arm, so its first pinned module landed in install-precached `assets/`
until the static-import gate caught it. `scripts/vite.config.chunk-policy.test.ts` walks chunk name → root
and cannot see the step before it. The orchestrator closes it on main: the reserved-roots test also asserts
that every reserved chunk name with an exact pin is what `manualChunks` returns for that pin's path, and
cr8c's `editor-coach` — reserved, no arm today — is thereby red until 8c adds its arm.

### 11.28 Look's pins must not share a point (orchestrator, 2026-09-04)

cr6's browser repair found four product defects in Cut A's phone path (a phantom `pointerenter` from the
tap's leftover cursor auditioned a finding nobody chose; the same press that created an audition then
committed it — the one-press "Look and Apply" ADR 0072 §10 refuses; peek's inert column read as a
departure and revoked the audition 110 ms after it began; Cancel focused `document.body`), all fixed and
pinned. It also flagged a design gap: `agentLookFinding.ts` anchors every mark at its cell centre and §3.7
never de-collides findings that share a cell, so two 44 px pins can draw at one point and the covered one
has no touch target — none at all once a phone is in peek. Decision: **CR6b adds a deterministic
de-collision rule** — findings sharing a cell fan out around the centre in finding order, each keeping a
full 44 px target inside the cell, the geometry pinned by the reprojection scenario — as part of its marks
work, since it owns the marks layer's next change anyway.

### 11.29 cr7 lands only with its consumer (orchestrator, 2026-09-04)

The first cr7 lane built Cut 0 (the lease-keyed transient resource plane, one additive CanvasView seam) and
Cut 1's whole substrate — inert plan, one-use capability, the reviewed-mask executor with a read-back digest
guard, the three-stage coordinator, the keyless fence, the review strip — fully tested, and then refused the
planner routing and the `AgentRunWorkspace.tsx` mount without a browser, so nothing is operator-reachable and
Cut 0's +0.73 kB of boot is charged for code nobody can reach: AGENTS.md's dormant-code rule names that the
worst trade the repo can make. Decision: **cr7 does not fast-forward alone.** Lane **cr7b**
(`lanes/cr7b.impl.md`) branches from cr7's tip with a copied `node_modules`, runs Playwright itself, finishes
Cut 1's routing and mount (proven in Chromium), then Cuts 2 and 3 at cut boundaries, and the union is gated
and landed together — the seam and its consumer in one landing. The parity re-tier of `select.subject` /
`select.background` happens only once they are reachable. This is the general rule from here: a lane that
cannot reach its own surface in a browser branches a browser-enabled successor from its tip rather than
landing a dormant seam.

### 11.30 cr7's Cut 1 charge accepted; Cuts 2–3 become a tail lane (orchestrator, 2026-09-04)

cr7b made Cut 1 reachable and proved it in Chromium, and measured +6.96 kB on the Agent fence (374.28 →
381.24 of 430) — not new code but cr7's already-audited substrate being emitted now that it has a consumer;
nothing eager moved. **Accepted.** cr7b stopped at the Cut 1/Cut 2 boundary for three stated reasons (an
unaccepted breach must not be widened; Cut 2's ≤ 1.8 kB estimate against 2.89 kB of non-Agent headroom;
Cut 3 is dormant without Cut 2's candidate host). Decision: **Cuts 2 and 3 are lane cr7c**
(`lanes/cr7c.impl.md`), browser-enabled, run after cr9 with cr3d as the program's tail — the headline
Circle It moment (a reviewed live selection becomes a masked local adjustment) ships now, and the ring
assist and the nouns are additive. `agentSelectionInspectionPair.ts` stays unwired and unemitted until
cr7c wires it with its exact pin in the same wave. The two browser-only readback defects cr7b fixed
(`readMaskPixels` is RGBA8 with coverage in R, and row-reversed relative to the upload: 113,202 differing
bytes direct, zero row-reversed) also expose a shipped defect outside this program — `editorStore`'s
`selectFromActiveLayerMask` reads the same readback top-down, so Mask → Selection is vertically inverted —
recorded as a task for the owner, not a lane.

### 11.31 The non-Agent fence is repriced to a measured N by cr8c, not evicted (orchestrator, 2026-09-04)

A read-only attribution of the non-Agent on-demand family at cr6b's build (229.47 of 232) found no eviction
set: 133.38 kB (58 %) is LiteRT's two hash-pinned emscripten glue files, selected at runtime by LiteRT itself
and unmovable by any lane; the authored, lane-influenceable code is ~87.6 kB; no source path appears in two
chunks anywhere in the build; the dead `studio/delivery/` graph is already tree-shaken to 0.00 kB; every
intra-family move is fence-neutral by construction (ten roots, one number) and costs ~0.17 kB of framing per
new chunk. The only ≥ 5 kB line item — dropping the LiteRT compat pair, 66.72 kB — removes local segmentation
from every browser without relaxed SIMD, a product cut a byte gate may not make. Decision, per bundle-audit
§5.7's order (gesture-gated: already; duplication: absent; escalate: here): **cr8c builds, measures its
`editor-coach-lazy/` root, and reprices `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` from 232 to N =
ceil(229.47 + measured + 2.53)** — today's headroom carried forward unchanged, so the reprice is
headroom-neutral and sized for chunk-hash churn, not for the feature after cr8 — writing the attribution
argument onto the constant in the shape of the 2026-09-03 Agent reprice. Charging the Guard to `agent-lazy`
(46.76 kB free) is refused as dishonest — §5.3 routes by fetcher and no workspace is open — and charging it
to install-precache reverses the 2026-09-03 trade. cr8c's 2 kB per-lane escalation clause still stands for
its own delta. **Recorded for later, outside this program:** split the constant into a vendor-runtime fence
(`litert-wasm` + `raw-wasm`, ~135 kB) and an editor-first-use fence (the ten `*-lazy` roots, ~100 kB), so a
LiteRT security patch and an editor feature stop consuming each other's room.

### 11.32 Look's post-edit marks need a phone seat; the provenance inspector's stall is not this program's (orchestrator, 2026-09-04)

cr6b's browser repair found that Cut A's "a press may not resolve its own audition" rule had been applied to
every marks host, so on Cut B's hotspots — which never audition — every click and tap was swallowed and the
reading was reachable only by Tab-then-Enter; fixed and pinned. It also measured two things it could not fix.
(1) **Cut B has no phone form**: at 375 × 812 after a keyless commit the workspace sheet is `aria-modal` again
and covers the photograph, every pin sits in an inert subtree, and the only exit is Close, which retires the
marks — the isolation is correct, and its consequence is that post-edit marks are invisible on a phone. cr6
§4 item 5 promised a phone form; delivering it means a third peek owner kind on cr1's registration for the
post-commit marks seat (strip primary **Keep**, the post-commit verb; the canvas-reply and run-history owners
outrank it), which is lane **cr6c** in the program's tail with cr7c and cr3d. (2) `inspectPixelProvenance`
blocks the main thread for ~20 s on the 1600 × 1000 layered sample (19,861 ms with CR6b's sidecar, 20,447 ms
without — the shipped 64-stage walk is the cost, budgeted at 30 s by the screenshot spec since 2026-08-31);
newly reachable from a casual pin press, but a `pixelProvenance.ts` defect outside this program — recorded as
a task for the owner, and the two scenarios carry a named 45 s budget with both measurements in their comment.

### 11.33 cr8a lands with its evidence feed; its byte delta is accepted (orchestrator, 2026-09-04)

cr8a built the critics' projection, the calibration constant (clipping voice only, per §11.19), the voice
copy, `CriticFrameVoices` and the host mount, minted ADR 0074, and measured +4.70 kB on the Agent fence —
2.92 its own code and 1.77 the critic evaluator being emitted for the first time now that it has a consumer
(cr7b's pattern; no duplication; 42 kB of headroom). **Accepted.** But Cut A renders nothing today: §3.2's
`CanvasReplyMeasuredFrameV1` exists in no lane, CR4's history frames carry no measurements, and the one
before/after inspection pair lives in `AgentRunWorkspace.tsx` — cr5a's file while cr5a runs — with the host's
render sites in files 8a does not own. cr8a mounted one additive optional prop (`frameMeasurements`), fully
tested, inert. Under §11.29, **cr8a does not fast-forward alone**: after cr5a lands, lane **cr8a-feed**
(`lanes/cr8afeed.impl.md`) branches from cr8a's rebased tip with a copied `node_modules`, supplies the
measured frames from the workspace's inspection pair into the decision region's and Look's host render
sites, extends the AX33 scan with the `Frame suggestions` surface, writes the browser scenario and runs it;
the union lands together. Three of 8a's deviations are read as follows: the adapter's `codeOrder` (declared
order without `Object.keys`) stands; `formatCriticVoiceV1(finding)` stands (the spec's arity would have
invented a severity §2.1 forbids); and a displayed run-history frame gets readings and no control at all
(§3.3's premise that history frames have no `onCommit` is false in source; CR1's descriptor requires it).

### 11.34 cr8b's byte delta accepted; the Jobs cut lands ahead of 8a (orchestrator, 2026-09-04)

cr8b measured install-precache +4.13 kB (1117.63 → 1121.76 of 1126) and Agent on-demand +2.01 (383.26 →
385.27). The attribution is honest and unusual: +1.94 is the Jobs feature itself (`AutomationJobsDialog`),
+1.78 is the critic evaluator being emitted now that `projectBatchExecutor.ts` imports it dynamically (the
same emission cr8a measured; the two lanes will not double-count once both land), and **+2.33 is Rollup
regrouping** — `projectBatchPlan` and `projectIntentPlan` merged into `providerDefaults` because the new
dynamic edge changed the shared-chunk grouping, and the merged chunk compresses worse than its parts. That
cannot be removed without moving the dynamic import off the file the spec and the allowlist fix it to.
**Accepted.** Install-precache headroom is now 4.24 kB; cr9's eager Library slice is capped at ≤ 1.5 kB
(§11.20 item 4) and every later lane in this program is lazy, so the fence holds through the tail; a
precache reprice, if one is ever needed, is argued then, not now. Because cr8b's files are disjoint from
cr5a's and cr8a's, the Jobs cut gates and lands **ahead of** 8a rather than behind it — the spec's
8a → 8b order was a stacking preference, not a dependency (8b's threshold-normalised ranking ships behind
an injected optional until the cr8a evidence-feed lane wires it). Its six deviation blockquotes are pasted
into the cr8 spec by the orchestrator at landing, as the spec's own rule 2 requires.

### 11.35 cr5a's charge accepted; the desktop chip seat for a settled refusal is deferred (orchestrator, 2026-09-04)

cr5a built the Fan's Cut 1 — the closed 24-Look union, the eight-row word table, the `look:`-only filter, the
refusal wrapper, the audition/commit session, the strip and its lazy mount seam — minted ADR 0071, and
measured +5.21 kB on the Agent fence (383.26 → 388.47 of 430), under its own 6–9 kB estimate and over the
2 kB per-lane clause, with every fan module in `agent-lazy/` and eager gates flat. **Accepted.** Two
readings stand: the mount seam is a context declared in the owned `AgentFanLazySurface.tsx` and published
by the workspace (the presentation module the spec named has one caller the lane does not own), and the
fan mounts cr1's host **in effective peek only**, following cr6's shipped precedent, because the host has
no seat for a finished refusal on desktop (it mounts for a pending review or a live Instant window). The
desktop column's fan strip is the desktop surface; a desktop chip seat for a settled refusal would be a
cr1-owning edit of `AgentRunDecisionRegion.tsx` and is **deferred** to the tail if a browser run shows the
column strip is not enough. cr5a's M2 finding is recorded as the program's standing rule on layered
guards: three guards, one observable result — count the executor's entries through a pass-through spy
rather than trusting the outermost sentence.

### 11.36 The critics speak on the reviewed frame; history and Look evidence are a tail item (orchestrator, 2026-09-04)

cr8a-feed measured the one frame cr1's host displays at the proposal and plan seats — the committed half
through the shipped store-bound `inspectImage` against the review's own source document, the speculative
half through cr3b's `inspectDisplayedTransientFrame`, the critic's inspection groups fetched over 8a's
memoised dynamic edge so the workspace names no threshold, metric or critic code — proven green in a desktop
and a phone arm, with the allowlist held at four consumers. Its central premise was falsified honestly: the
run's before/after pair is captured after a review resolves, around the approved mutation, and can never
describe a pending frame, so the feed reads the two halves itself. Two seats are **not** fed, and the
refusals are accepted: the run-history seat (honest predecessor evidence needs the run loop's capture gate
widened to union the critic's metric groups and keyed to the marked History command — a run-authority
change; two-null records would have printed "8 checks not measured" under every history frame) and Look's
mount (its one speculative frame is admitted inside cr6's controller). Both are lane **cr8-evidence** in the
program's tail (`lanes/cr8evidence.impl.md`), after cr7c. A rail-scrubbed frame's choice is `human-handle`,
not a percentage the feed would have to invent. The first Jobs cut of the threshold supplier cost 2.03 kB
of install precache by loading the projection adapter on the disclosure's edge — §6.4's exact prohibition —
and was rewritten to name the eight triggers inline with an equality assertion against the adapter.

### 11.37 cr8c's pins and reprice accepted; the Guard lands with its publisher (orchestrator, 2026-09-04)

cr8c built the Guard root (`editor-coach-lazy/`, 7.62 kB gzip, nine pinned modules and nothing else), repriced
`NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES` 232 → **240** (N = ceil(229.45 + 7.79 + 2.55), headroom-neutral,
with §11.31's argument on the constant), and added the private checkpoint-diff capability cr8b's evidence
port needed — a Jobs run can now yield a real ΔE receipt and reach the digest's "clear batch" copy. Two
readings stand. (1) **Three pins outside the lane's granted vite scope are accepted**: the Guard became the
second importer of `agentCriticProjectionV1` and `agentMutationCheckpoint`, and Rollup extracts a module
shared by two manual chunks into `assets/`, which is warmed at install — the first build measured +3.96 kB
of install precache against 4.35 kB of headroom; pinning the projection and calibration beside the
evaluator in `agent-learn` and the checkpoint in `agent-run` (where four of its five importers live) took
that to +0.93 and the Agent fence to −0.14. Chosen by fetcher, which is §5.3's rule. (2) **The Guard is inert
until one line lands** in `AgentRunWorkspace.tsx` — the feed lane's file while it ran — publishing the
keyless-session fact through the authority-free `publishEditorCoachKeylessSessionV1` seam cr8c declared in
`CanvasActionsContext.tsx`, which fails closed to `false`. Under §11.29, lane **cr8c-wire**
(`lanes/cr8cwire.impl.md`) branches from cr8c's tip after the cr8a union lands, publishes the fact from the
run source the workspace already knows, extends the AX33 scan with the Guard composite, and proves in
Chromium that a keyless clipping edit shows the Guard line and, with offers calibrated off, renders no
correction control; the union of cr8c and its wire lands together. The seven additive critic-isolation
entries cr8c added are kept by the feed lane's rewrite (already landed in the union) and by the wire lane.

### 11.38 Install precache is evicted, not repriced, before cr9 lands (orchestrator, 2026-09-04)

cr9's inert half adds +3.23 kB to install precache and its reachable half will add ≈ +1.67 kB more; with
cr8's +0.93 the fence (1126) would be crossed before Phase D. A read-only attribution of the precached family
at cr8's build found **zero duplicated modules across the whole build** and no dead code, so bundle-audit
§5.7's step (ii) is exhausted, and the `PRECACHED` constant's own stacked comment says the next proposal
must do the eviction lane first ("a ceiling that only ever rises is not a budget"). Two honest evictions
exist, and both are taken as lane **cr-precache-evict** (`lanes/crprecache.impl.md`), landing between the cr8
union and cr9: **(A)** the `ProjectAutomationWorkspace` chunk, 100.47 kB gzip — already behind
`AutomationWorkspaceHost`'s `await import()`, precached only because it emits to `assets/` for want of a
reserved root (exactly the `whole-layer-filters` shape) — moves to a reserved `project-automation-lazy/`
root with exact pins and its dispatch arm; **(C)** the provider seat's remaining precached modules
(`responsesProtocol`, `openaiSmoke`, `openaiBrowser`, `visionGrid`, 9.52 kB) move to a reserved
`agent-provider-lazy/` root behind their seven import sites, the model-name constant relocated to a tiny
precached module. Neither touches boot or entry. The non-Agent on-demand fence is repriced once more for
the move, to a measured N sized for the relocation and not for cr9 (the 220 → 232 argument at eight times
the scale); cr9's own precache charge still owes its §5.2 accounting against the ~113 kB of room the
eviction opens. **The product consequence, stated for the owner:** the AI Treatment, Full Project Request
and Local Region Cleanup workspaces are no longer warmed at install — a cold offline *first* open of one of
them fails until the browser has been online once (runtime caching keeps it after that); Local Region's
engine and the mission runner were already un-precached, so that surface already behaved this way. The
`.psd` graph (103.58 kB, one static importer in `bulkIngest.ts`) is the next eviction if ever needed and is
**not** taken now. Two names the brief guessed were wrong and are recorded so nobody repeats them:
`providerDefaults-*.js` is the automation library's shared core (its 3 kB namesake contributes 0.24 kB),
and the companion / hosted / BYO-key transports were already on-demand.

## 12. The finishing plan — two parallel waves (orchestrator, 2026-09-04, written at the owner's pause)

**Where the train stopped.** On main: cr1, cr2, cr2b, cr3a, cr3b, cr3c, the cr4 train (Half B, Half A, host,
mount, peek, window, restore, hold), RENAME, cr6 Cut A, cr6b, cr7 Cut 0 + Cut 1, cr5a, cr8b, and the cr8a
union. In its final gate at the pause: the cr8 union (cr8c's Guard root and reprice, cr8c-wire's publisher and
two product fixes, the selector fix). Built and audited but not landed: cr9's inert half (branch `cr9-impl`,
pinned, green on its own tree). Everything else below has a written brief in the orchestrator's scratchpad.

**Why the remainder can run in parallel.** The serial rule bought two things: no two lanes writing one file,
and one gate per landing. The remaining lanes are file-disjoint in two groups, and every one is now
browser-enabled (a copied `node_modules`, Playwright in-lane), which removes the fixer round trip that cost
half of every landing so far — since the browser-enabled rule, cr4-window, cr4-restore, cr7b, cr8c-wire and
the selector fix each ran their own scenarios green before reporting. The remaining cost is the gate, so
**each wave gets one union gate** instead of one per lane.

**Wave 1 (three lanes, concurrent, all from main after the cr8 union lands):**
- `cr-precache-evict` (§11.38): the two install-precache evictions and the non-Agent reprice for the move.
  Files: the four registration files and tests, `vite.config.ts`, seven provider import sites. Must land
  before cr9.
- `cr7c`: Circle It Cuts 2 and 3 (the ring assist on the segmentation root, the nouns, the inspection pair
  pin). Files: `useCanvasInteraction`, `interactionTypes`, `segmentation-lazy/`, `GoalComposer`, the
  noun preflight, one `vite.config.ts` pin.
- `cr3d`: the handle's Cut 2 under ADR 0069 (a released value on the keyless seat without a plan). Files:
  `agentProposalStrengthRelease`, `agentExecutionPolicy`, the rail session, one run-loop consume point,
  `copy.ts`.
  Shared file risk: `vite.config.ts` (two lanes add pins — bannered regions) and `AgentRunWorkspace.tsx`
  (cr7c's hook-in, cr3d's consume point — contiguous regions). Then: rebase cr9 over the wave, one union
  gate, land in order evict → cr7c → cr3d → cr9.

**Wave 2 (three lanes, concurrent, all from main after wave 1 and cr9 land; cr9b from cr9's tip is the same
thing once cr9 is on main):**
- `cr9b`: Phase B's reachable branch (the kept-canary witness and the assignment identity exposed on the
  decision-region seam, the grant gate wired) and Phase D (Morning Review, the six pins, e2e, docs).
- `cr6c`: Look's post-edit marks get a phone seat (a third peek owner kind).
- `cr8-evidence`: the critics on run-history frames and on a Look audition, the disclosure allowlist line,
  the calibration corpus spec, and the discriminating owner-token case.
  All three touch `AgentRunWorkspace.tsx` in different regions (a seam publication, a peek registration, a
  mark-time capture) — bannered, orchestrator-merged. Then one union gate and the landing.

**What the orchestrator still does per wave:** create the worktrees (copied `node_modules`), launch, answer
ownership questions by editing shared guard files on main (the pattern from cr8b), rebase and merge the
wave, run one full gate (serial Vitest, both byte gates, both Playwright configs), audit each lane by one
mutation, write the PLAN entries and paste the deviations the specs' rules keep lanes from writing.

**Time.** At today's measured pace (a lane 40–75 min, a union gate 25 min, a rebase-and-merge 10 min):
wave 1 ≈ 1.5 h + 0.5 h, cr9's landing inside that gate, wave 2 ≈ 2 h + 0.5 h — about 4.5 hours of wall
clock for the whole remainder, against roughly 9 serial. The two things that could stretch it: a wave gate
red that needs attribution (each lane's own browser run makes this rarer), and the machine's media-analysis
daemon, which slowed every gate by a third when it ran.

**Outside the program, waiting for the owner as task chips:** the Mask → Selection vertical inversion,
the Pixel Provenance 20 s stall, the vendor/editor split of the non-Agent fence, the in-suite Project Hub
phone-width flake, and the hardcoded status sentences.

### 11.39 Wave 1 closes: cr7c's charge accepted, its pins ratified, two tail items (orchestrator, 2026-09-05)

cr7c built Circle It's Cut 2 (the ring assist inside the existing Lasso lifecycle — pointer-up stages, only
`Use Selected Region` publishes, every candidate from one bound capture and one inference on the existing
segmentation root) and Cut 3 (honest Subject / Background / Sky Estimate noun preflight that admits nothing
over a document with no settled inspection pair; Face stays a refusal), ran a 137-scenario browser suite
green, and found a real pointer-capture defect the unit suite could not see (the consent button rendered
inside the canvas section that takes pointer capture, so a real press was swallowed; fixed with the
discipline doc's own remedy). Three readings stand. (1) **Cut 2's +2.58 kB on the non-Agent fence is
accepted** — above §6's estimate and the 2 kB clause, reported not trimmed; it consumes the 2.5 kB margin the
eviction lane sized for churn, so the constant is set once more from the measured stacked tree at the wave
gate (N = ceil(measured + 2.5)), with that sentence on the constant. (2) **The three `local-segmentation`
pins the lane wrote are ratified**: without them the members became an install-precached chunk statically
importing the segmentation root, which is the boundary the precache guard exists to hold. (3) Two things it
could not build inside its ownership go to the tail: the `Circle Region` tool-options toggle (five files
outside Cut 2's list — the mode, gesture, staging rule and copy exist) and the ring's phone form (at 375 px
the workspace sheet still covers the canvas and dismissing it aborts the request; a settled noun starts no
run, so cr1's peek never opens — an `AppShell` / workspace edit of the cr6c kind); both join lane **cr6c**
(`lanes/cr6c.impl.md`) as its second and third deliverables. §3.8's latency measurement is owed and recorded
as a task for the owner: Circle It ships explicit-only, which is §3.8's own > 1000 ms tier, and nothing
shipped claims otherwise.

### 11.40 The program closes with cr9b; Phase D and the rehearsal mount are post-program follow-ons (orchestrator, 2026-09-05)

cr9b built the reachable "Do this to the other N": a kept-canary witness derived from the run's own status
code (every explicit Keep writes it, every undo, rewind, rollback and Stop clears it on the same render — no
second latch, and an Instant admission is never a Keep verdict) and a call-time Assignment identity reader on
the decision-region seam; the branch inside `ApplyRunToProject` gated on four synchronous preconditions so
a provider seat or an un-kept run fetches nothing; the counted press that refuses unless project, currentness,
digests and ordered targets still match the screen; the grant gate wired to its producer. Proven in Chromium
(the browser corrected the scenario three times, honestly). Two refusals stand and are **not** a third
wave: Phase D (Morning Review's Cull half is charged to the non-Agent family, which has 3.02 kB of room
against a +6–10 kB estimate; §11.20 item 4 defers it rather than raising a fence) and the rehearsal
adapters (a second hidden compositor, composite loader, tile-document builder, encoder — their own lane with
their own byte measurement). Both are recorded as post-program follow-ons for the owner: they add to a
feature that now works end to end. The four `agent-project` pins the lane wrote are ratified; the two modules
that must stay precached (the synchronous coordinator seam) are the +2.90 kB against 97.83 of room.

### 12.5 Closing note (2026-09-05)

Wave 2 landed as one stack (cr9b ← cr6c ← cr8-evidence, plus the orchestrator's clause-collision
resolution and the `w2fix` lane) at `9c0b8cd6`. The union gate ran the full serial Vitest suite
(14,283), both byte gates, `chromium-desktop` (112) and the whole agent config on quiet ground. It found
two deterministic reds that no lane could see alone, which is what the union gate is for: cr8-evidence's
Look measurement returned a switched audition to review before the second tap could approve it (geometric, proven with `elementFromPoint`: the critics' reading grew the phone peek strip to its 45 vh cap, 365 px over the pins' 44 px targets, so the second tap landed on the strip, blurred the pin, and the marks overlay's blur handler read that as "stop looking" — fixed by the marks consuming the one strip inset cr1 publishes, the fix cr6c had already landed for the candidate host, bc38797a),
and the Procedure Skill scenario, which resizes to 390 × 720 after a keyless edit, now meets cr6c's
designed post-edit marks seat and presses `Keep` first. Two orchestrator traps for the record: two lanes
that append to the same textual scan conflict on the shared closers (git keeps them as common suffix, so a
both-sides resolution must re-add them — parse-check the resolved file before gating), and a mutation must
target the lane's own fence by name, not a remembered line number. The program is complete; the follow-ons
are the owner's task chips listed in the PLAN close entry.
