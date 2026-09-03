# cr8-the-critics-speak — Measured dissent on the canvas

GIMPshop Web should volunteer where a proposed or completed edit moved the pixels into a known risk, in language short enough to read while looking at the photograph: two measured critics on a candidate frame, one quiet Guard offer after a hand edit, and an unsure-first Jobs digest after a batch. Critics cannot commit changes themselves. They may audition an already-authored frame or stage an evidence-gated local suggestion; only the operator's explicit commit gesture can apply it, and no critic may invent a number, resolve consent, keep or revert an edit, reorder a job ledger, or put a target back.

## Binding lane rules

These rules bind the implementation lane and override convenience, inferred scope, and stale line references.

1. **READ FIRST, in this order:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails, copy conventions, and verification); `PLAN.md` § Open work; `docs/agents/spec-authoring.md` in full; `.codex/north-star-canvas-reply.md` in full; this spec in full; the landed `.codex/cr1-canvas-reply.md`, `.codex/cr3-the-handle.md`, and `.codex/cr4-undo-is-the-consent.md` in merge order; `.codex/cr9-do-this-to-the-rest.md` if it has landed; `docs/agents/bundle-audit.md` § 5; ADRs 0009, 0042, 0058, 0065, 0066, 0067, and the orchestrator-minted CR8 amendment. Then re-read every current source and test path named in § 1 before editing.
2. **Do not edit planning authority.** The implementation lane must not edit `PLAN.md`, `.codex/README.md`, this spec, any sibling spec, or any ADR. It returns the README row and the PLAN paragraph from § 13 to the orchestrator. The orchestrator alone mints the ADR amendment and reserves the new lazy root.
3. **Ownership is absolute.** Edit or create only the files positively listed in § 8, after every prerequisite owner has landed. Do not opportunistically reorganise `CanvasView.tsx`, `editorStore.ts`, Jobs, Review Inbox, or Agent Run. If a landed sibling uses a different integration file, stop, append the required planning-deviation text in the implementation report, and ask the orchestrator to revise ownership before touching it.
4. **Spec then falsify.** Treat every `file:line` here as a hypothesis dated 2026-09-03. Re-read it against the implementation checkout. When source disagrees, record this exact form in the implementation report before designing around the truth:

   > **DEVIATION (implementation, <date>): <assumption>; current source is <fact at file:line>; implementation therefore <decision>.**

   Never silently preserve a stale premise.
5. **Rebase and merge order are part of correctness.** Rebase onto CR1, then CR3, then CR4; CR8 merges after CR4. The frame/chip half may not begin until CR3 and CR4 expose the exact frame identity, measurement, selection, revocation, and commit contracts in § 3. Guard and Jobs contracts are logically independent, but their final UI wiring still lands in the CR8 merge after CR4. CR9 consumes the final CR8 receipt and ordering contract; CR8 never takes CR9's version, Cull, Keep, or Put Back ownership.
6. **The critic evaluator is dynamic-import-only.** `src/lib/automation/agent/agentEditCritic.ts` stays pinned to `agent-learn-lazy`. Every production consumer must use a literal `await import('@/lib/automation/agent/agentEditCritic')` (or an equivalent memoised promise containing that literal). A static value import from the boot, Canvas, editor-coach, Jobs, Hub, or Review Inbox graph is a stop condition because it repeats AX30's M8 failure. `import type` is allowed only when the emitted JavaScript is proven empty.
7. **One preview arbiter, one gesture owner, one announcement channel.** Consume CR1's agent-agnostic canvas slot, CR3's displayed-frame evidence, CR4's chip/history contract, CR1/CR3's pointer-activity signal, and CR1's accessibility announcement channel. Do not add a fourth Canvas preview ref, a document/window keyboard listener, or another `aria-live` node.
8. **Critics advise; operators resolve.** A finding can select or audition an existing shipped scale/preset/frame id. It cannot create a value, call Keep, Undo, repair, retry, trust graduation, finish a job, or Put Back. Hover, focus, frame arrival, cache completion, speech, swipe, and pointer release never resolve a decision. For an actionable CR3 frame or Guard candidate, click, Enter/Space, the second touch on the same still-current target, and the visible Apply button are equivalent explicit commit gestures through the same checked callback. CR4 history critics are the exception: activation selects a history preview only; Rewind remains CR4's separate action.
9. **Guard corrections are evidence-gated, not promised fixes.** The three closed candidate mappings in § 3 are deterministic suggestions. Stage and re-inspect them. If the implicated metric does not improve, another clipping critic appears, evidence is missing, the frame drifts, or any mutation proof is unavailable, show diagnosis only and refuse the shortcut. Do not label Auto Levels, Auto White Balance, or a shipped preset as a guaranteed restoration.
10. **Targeted verification first.** Run the named unit/component tests and source guards while implementing. Measure bundle budgets before and after. The one full `npm run verify` belongs to the serial integration gate after all CR lanes are rebased; never run concurrent heavy suites. Do not run a billed live-provider suite for this local feature.

## 1. Evidence

### 1.1 The requested moment is a synthesis of four judged proposals, narrowed by their judges

The current program assigns CR8 dynamic-only critic wiring on handle and chip frames, an editor Guard lazy root with history-cached inspection, and a Jobs critic receipt/digest (`.codex/north-star-canvas-reply.md:157-172`). It explicitly keeps critics advisory, requires shipped or human-authored values, and requires new surfaces to live behind exact lazy roots (`.codex/north-star-canvas-reply.md:109-138`). Phone, keyboard, byte, parity, and E2E obligations are program-wide (`.codex/north-star-canvas-reply.md:174-203`).

The source brief merges “The Critics' Table,” “Ambient Coach,” “The Unsure Pile,” and only the measured-clause remainder of “The Second Shooter” (`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-synthesis.md:81-86`). Their judge/refine lines narrow the product to two critics per already-rendered frame, a quiet editor-side Guard, a dedicated optional Jobs receipt, and no free first-person narration (`fleet-proposals.md:208-217`, `:368-377`, `:447-456`, `:550-559`). This spec follows those refinements rather than the unbounded showcase prose.

### 1.2 The eight critics ship as a pure, dormant, explicitly powerless evaluator

`src/lib/automation/agent/agentEditCritic.ts:8-57` says the module is local, fail-closed, and must not drive repair, milestones, Keep, or Undo. The closed codes are exactly:

1. `highlight-clipping-introduced`
2. `shadow-clipping-introduced`
3. `white-balance-drifted`
4. `perceptual-change-negligible`
5. `perceptual-change-large`
6. `zone-contrast-collapsed`
7. `chroma-gamut-clipped`
8. `tone-banding-suspected`

They are declared at `agentEditCritic.ts:60-72`; five required inspection groups and the report shapes are at `:79-111`; thresholds are at `:113-136`; the frozen, declared-order evaluator is at `:325-351`; the standing scope line and measurement-only description copy are at `:354-423`. The exact scope copy is:

> These checks measure whether the pixels moved as the run claimed. They do not measure the photograph.

The current test pins threshold boundaries, stable order, and freezing (`src/lib/automation/agent/agentEditCritic.test.ts:214-336`), a taste-free vocabulary that rejects `better`, `worse`, `good`, `bad`, `improved`, `degraded`, `quality`, `beautiful`, `ugly`, and `looks` (`:343-371`), and zero production consumers/authority imports (`:374-440`). A fresh source search found no non-test production consumer on 2026-09-03.

The exact scope line is truthful for Agent Run frames. It is not truthful for Guard's hand edits or a Jobs recipe because neither was “claimed” by a run. Those surfaces use parallel closed scope copy: `These checks measure how pixels moved between committed states. They do not measure the photograph.` for Guard, and `These checks measure how pixels moved while each local target ran. They do not measure the photograph.` for Jobs.

> **DEVIATION (planning, 2026-09-03):** Reusing `AGENT_EDIT_CRITIC_SCOPE_LINE_V1` verbatim outside Agent Run would say a hand edit or job recipe moved “as the run claimed” when no such claim exists (`agentEditCritic.ts:354-360`). CR8 keeps it verbatim on run frames and adds taste-free, surface-truthful Guard/Jobs scope constants; neither changes evaluator semantics.

### 1.3 “Basis points” are not one comparable unit across critics

Clipping, white-balance movement, perceptual distance, zone-range loss, gamut share, and banding-bin change all reuse the `magnitudeBp` field, but they do not measure the same dimension (`agentEditCritic.ts:178-301`). The clipping threshold is 100 bp, white-balance drift 250 bp, large perceptual movement 1,000 bp, zone loss 1,000 bp, gamut clipping 100 bp, and banding three bins × 625 bp (`:113-136`). Zone-range subtraction can validly reach 20,000 bp (`:236-256`). Raw cross-code sorting would therefore make a 1,001-bp contrast-range loss outrank 999 bp of newly clipped highlights for no principled reason.

CR8 uses raw `deltaBp` only for evidence and copy. Presentation ranking uses the closed, derived `salienceBp` in § 3: clipping-class first, then threshold-normalised excess, then declared critic order. It never rewrites the evaluator's thresholds or report.

> **DEVIATION (planning, 2026-09-03):** The raw brief says the unsure pile is “ranked by delta.” Current `magnitudeBp` values span incompatible metric units (`agentEditCritic.ts:113-136`, `:178-301`), so raw ordering would be false precision. CR8 stores the raw delta but ranks display by uncertainty, clipping class, threshold-normalised excess, and ordinal tie-breaks.

### 1.4 The evaluator is already pinned to the correct learning family, but every consumer must create a dynamic edge

The exact source pin is `vite.config.ts:293-300`, where `agentEditCritic` is routed to the emitted `agent-learn-lazy` family. `scripts/sw-build.ts:190-208` excludes that family from install precache. The critic source itself measures 18,607 raw bytes on this checkout. The current zero-importer test is intentionally red once CR8 wires consumers and must be replaced with an exact allowlist plus “literal dynamic import, no static value import” assertions.

> **DEVIATION (planning, 2026-09-03):** The raw brief cites `vite.config.ts:279-293`; the live pin is `vite.config.ts:293-300`. The design binds to the live exact pin and keeps all new edges dynamic.

### 1.5 CR3 and CR4 do not yet exist in this planning checkout

At planning time, `cr1-plan` through `cr9-plan` all point to `1d0926f3`; neither `.codex/cr3-the-handle.md` nor `.codex/cr4-undo-is-the-consent.md` exists here. The only current candidate-frame implementation is Compare Options: `PROPOSAL_PREVIEWABLE_FAMILIES` at `src/automationRuntime/proposalPreviewCoordinator.ts:56` and fixed scales `[50, 100, 150]` at `:233-243`; each entry carries exact proposal/request/revision/fingerprint data at `:245-328`. Canvas already has mutually exclusive Look/effect-solo/blend previews (`src/ui/canvas/CanvasView.tsx:1548-1708`, speculative render at `:2118-2143`), but no generic CR1 slot and no CR3 displayed-frame receipt.

> **DEVIATION (planning, 2026-09-03):** The north-star describes CR3 handle frames, CR4 chip frames, and CR1's slot as dependencies, not current source. They are absent on this branch. CR8 specifies the exact consumer contract in § 3, blocks frame/chip implementation until both sibling specs and code land, and does not recreate their preview, selection, or commit semantics.

### 1.6 A safe Guard cache is command-identity keyed, not index keyed

The store exposes an exact post-push `HistoryThumbnailCaptureTarget` with document, entry index, key, and revision at `src/state/editorStore.ts:472-478`; it creates/publishes that target after command publication at `:1087-1103`, `:1602-1613`, and `:1722-1724`. Canvas consumes the current target after render and idle at `src/ui/canvas/CanvasView.tsx:4225-4287`.

However, history indices derive from current stack length; new commands clear redo, coalescing replaces the top command, and trimming removes old commands (`src/state/history.ts:237-334`, `:442-448`, `:641-666`). The existing visual-history code states the invariant directly: command identity survives undo/redo, while index does not survive branching (`src/lib/history/historyVisuals.ts:211-223`).

> **DEVIATION (planning, 2026-09-03):** The raw material says “cached per history index at the `historyRecipeMintWitness` commit site.” The witness is not a universal post-commit observation hook, and a numeric index is unstable. CR8 listens at the existing post-render history-target seam, keys evidence by document session plus command object identity, retains `entryIndex` only as presentation metadata, and handles branch/coalesce/trim explicitly.

### 1.7 The three deterministic Guard candidates exist, but none may be described as an inverse

The repository ships deterministic `autoLevelsMap`, `autoContrastMap`, and `autoWhiteBalanceGains` at `src/lib/autoEnhance.ts:47-97`. Auto Levels clips/stretch endpoints; Auto Contrast stretches luminance; Auto White Balance is a clamped grey-world neutraliser. The editor exposes Auto Levels, Auto Contrast, and Auto White Balance as ordinary reviewed-local commands at `src/state/editorStore.ts:4285-4313` and pins them in `src/lib/automation/recipe/editorCommandCatalogPin.ts:148-150`. That path captures an active-layer histogram and appends an effect to that layer (`editorStore.ts:1979-2033`); it is not the required one-command document `add_adjustment` path. The shipped plan presets include `brighten-subtle`, `darken-subtle`, `warm-subtle`, and `cool-subtle`, with exact permitted adjustment values at `src/lib/automation/agent/plan/agentPlanPresets.ts:140-205`.

Auto Levels/Contrast are not inverse operators for introduced clipping, and the white-balance **report** records maximum axis movement without retaining the sign/axis needed to choose `warm-subtle` versus `cool-subtle` (`agentEditCritic.ts:210-224`). The before/after inspection pair still retains both red/green and blue/green axes, so a local compiler can choose the opposite shipped diagonal direction and refuse an orthogonal/tint-only drift. The current one-shot editor auto path also lacks the agent mutation checkpoint wrapper, and provider `add_adjustment` excludes the map-shaped `levels` and `channel-mixer` nodes (`src/lib/automation/agent/agentAdjustment.ts:4-15`, `:80-133`). CR8 therefore maps highlight clipping to `darken-subtle`, shadow clipping to `brighten-subtle`, and white-balance drift to the measured opposite of `warm-subtle`/`cool-subtle`; it offers any candidate only after a staged re-inspection proves the implicated finding improved and no new clipping finding appeared.

> **DEVIATION (planning, 2026-09-03):** The north-star says the auto-enhance maps ship “as menu items and photo-action recipe steps” (`.codex/north-star-canvas-reply.md:103`). Current source exposes them as editor/store commands, marks them `reviewed-local`, and omits them from the closed automation photo-action vocabulary (`src/lib/automation/agent/agentCommandParityDecisions.ts:481-485`, `src/lib/automation/recipe/recipeTypes.ts:59-85`). CR8 does not widen provider or recipe authority; it compiles a local staged adjustment and uses the inherited checked commit path.

### 1.8 Jobs has the right transient-document boundary, not the claimed image evidence

`AutomationJobItem` currently has only `resolvedDecision` and `adaptiveVerification` optional receipts (`src/lib/automation/project/jobs/types.ts:227-260`). The opacity decoder is exact at `:650-697`; the item decoder rejects unknown keys at `:835-850`; forbidden durable content includes pixel/image-like keys at `:375-389`. Items are read in immutable ordinal order at `src/lib/automation/project/jobs/database.ts:1271-1279` and settled under the current lease fence at `:1299-1302`, `:1410-1450`.

The adaptive target already executes inside a transient image document (`src/lib/automation/project/jobs/projectBatchExecutor.ts:50-105`), and the ordinary target runs through the transient recipe runtime at `:108-124` and `src/lib/automation/recipe/runtime.ts:657-702`. But the production adapter measures only active-layer opacity and visibility (`src/automationRuntime/useAutomationRuntime.ts:55-60`). It does not produce `AgentImageInspectionV1` or a checkpoint diff. The Canvas capability that can do both is local and identity-fenced (`src/lib/automation/agent/canvasPort.ts:146-163`, `:223-242`; `src/ui/canvas/CanvasView.tsx:4327-4470`).

> **DEVIATION (planning, 2026-09-03):** The raw “Unsure Pile” proposal calls `measureAdaptiveTarget` an existing image-inspection adapter. It is opacity/visibility only. CR8 adds a new optional in-lease critic-evidence adapter, captures before inspection plus a one-use diff baseline, captures after inspection/diff before the transient document closes, and persists only the compact critic receipt.

### 1.9 Current Jobs and away copy are truthful and remain intact

The current Jobs terminal sentence is generated at `src/ui/automation/jobs/automationJobsViewModel.ts:517-560` and pinned at `automationJobsViewModel.test.ts:605-620`:

> Succeeded: 3 processed · 2 browser download requests initiated · 1 skipped.

That wording does not falsely claim that a browser saved two files. The Agent Run catch-up digest is a different projection over one run journal; its exact count line is generated at `src/ui/automation/agentRun/run/runAwayDigest.ts:89-121` and pinned at `runAwayDigest.test.ts:78-95`:

> 2 edits applied to the document.

CR8 adds the critic digest after the Jobs outcome summary. It does not replace either source or sentence.

> **DEVIATION (planning, 2026-09-03):** The raw synthesis proposes deleting “Job succeeded · 38 exports” and the count-only away digest. The first string does not exist, and the second belongs to Agent Run rather than Jobs. The live truthful Jobs sentence and `runAwayDigest` stay byte-identical; CR8 adds a Jobs-only sibling projection.

### 1.10 Existing outcome language remains the outcome language

`src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:113-149` renders `Matched expectation`, the existing fail label, or `Not verifiable`, followed by the centralized sentence at `src/ui/automation/agentRun/workspace/copy.ts:1098-1101`:

> This check is advisory. It never keeps or reverts an edit by itself.

The labels and authority sentence are pinned by `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:1738-1755`, `tests/e2e/agent-run.browser.spec.ts:4903-4915`, and related History tests. Individual critic absence already says “not measured” in `agentEditCritic.ts:392-418`.

**Current-copy replacement inventory: none.** CR8 adds new copy constants and sibling projections. It does not replace any current source string. The four raw-material deletion candidates are quoted in §§ 1.9–1.10, with their owning tests, and explicitly retained.

> **DEVIATION (planning, 2026-09-03):** The raw material says to remove `Not verifiable` and move the advisory sentence. ADR 0067 and the lane brief require `OutcomeVerdictBadge.tsx:125` to remain verbatim. CR8 reserves “Not verifiable” for outcome expectations, says “not measured” for critic evidence, and adds critic presentation as a sibling without moving or rewriting the existing badge.

### 1.11 Review Inbox currently means a decision is waiting

Review Inbox sources and destinations are closed at `src/lib/automation/agent/review/agentReviewInbox.ts:9-34`; the Jobs row projects canonical `automationJobNeedsAttention` records at `src/ui/automation/agentRun/AgentReviewInboxPanel.tsx:51-113`; navigation opens Jobs/Agent Run at `src/ui/automation/agentRun/agentReviewInboxNavigation.ts:7-21`. A succeeded target with an advisory critic finding is not in Needs Attention, and an always-derived durable `job-critic` row would resurface forever without acknowledgement state.

CR8 therefore introduces `job-critic` only as a session notification emitted when a live job completes or when its critic digest is explicitly loaded. Opening the named job consumes that session row. The durable Jobs detail retains the digest; the Review Inbox does not scan every item ledger at boot and does not pretend a decision is blocking.

> **DEVIATION (planning, 2026-09-03):** The brief asks for a `job-critic` Review Inbox source without defining acknowledgement or aggregation. Current Inbox semantics are waiting-work semantics. CR8 supplies a session-only, non-blocking source with no boot scan; a durable resurfacing row is refused until a later spec adds an aggregate and explicit acknowledgement lifecycle.

### 1.12 Phone and screen-reader prerequisites are not current source

Below 900 px, current state has a full-height modal sheet, not CR1's proposed peek: `src/lib/shell/agentWorkspaceLayout.ts:33`, `src/ui/layout/AppShell.tsx:441`, `:634`, `:734-776`, and `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511`, `:583-615`, `:740-766`. The 375 × 812 behavior is pinned at `tests/e2e/touch-agent-run.browser.spec.ts:368`, `:402-413`.

Canvas currently has **five**, not four, persistent polite live regions: guide, effect comparison, Look preview, effect solo, and history scrub (`src/ui/canvas/CanvasView.tsx:7016-7037`). Loading-only regions also exist at `:7351` and `:7453`. Useful keyboard patterns already ship: proposal radios (`src/ui/automation/agentRun/AgentCandidateContactSheet.tsx:217`), the diff slider (`AgentDiffViewer.tsx:302`), replay frame roving focus (`AgentRunReplayDialog.tsx:304`, `:326-369`), a custom listbox (`src/ui/panels/FontBrowser.tsx:195`), and global keymap yielding inside listboxes (`src/lib/shell/keymap.ts:367`).

> **DEVIATION (planning, 2026-09-03):** North-star § 7 says CanvasView has four live regions. Current source has five persistent regions. CR8 adds none and consumes the single CR1-owned preview announcement channel after CR1 reconciles the count.

### 1.13 The new Guard root requires an orchestrator registration transaction

`docs/agents/bundle-audit.md:77-125` requires before/after measurement, root choice by fetcher, dynamic edges from precached code, exact source pins, and escalation above 2 kB gzip. No `editor-coach-lazy` root exists. The four registration sources named by the contract are `scripts/chunk-policy.ts`, `vite.config.ts`, `scripts/sw-build.ts`, and `scripts/check-bundle-budget.ts`.

The current tree has only three generic registration tests: `scripts/chunk-policy.test.ts:243-293`, `scripts/sw-build.test.ts:156-176`, `:236-238`, `:321`, and `scripts/check-bundle-budget.test.ts:832-892`. The fourth must be created as `scripts/vite.config.chunk-policy.test.ts` to pin the Vite manual-source-pin and emitted-root mapping.

> **DEVIATION (planning, 2026-09-03):** The north-star says root registration touches “four tests” (`.codex/north-star-canvas-reply.md:127-133`), but only three generic registration tests exist. The orchestrator registration commit must add `scripts/vite.config.chunk-policy.test.ts` as the fourth rather than pretending a feature-specific boundary test is generic coverage.

### 1.14 What was actually measured in this planning lane

- Exactly 8 critic codes, 5 inspection groups, and an 18,607-byte raw evaluator module were confirmed.
- `inspectImage` caps local compositor sampling at 65,536 pixels (`CanvasView.tsx:4358-4407`; `src/ui/canvas/agent/agentImageInspectionSample.ts:6-34`).
- Canvas has 5 persistent polite live regions, not 4.
- Current Compare Options has 3 scales: 50, 100, and 150 percent.
- Jobs supports as many as 10,000 ordered targets but exposes item ledgers only on explicit reads; CR8 must not read 500 jobs × 10,000 items during Hub hydration.
- Focused baselines run by the planning audits passed: critic/inspection/frame/calibration coverage (112 tests), UX/copy/Jobs narration coverage (117 tests), Jobs contract/persistence/inbox coverage (106 tests), and Guard/history/checkpoint/suppression coverage (124 tests). No Playwright, full Vitest, build, or full verify was run. No current browser screenshot or real-device proof was produced.
- No real hand-slider threshold corpus exists. Current threshold tests are synthetic boundary tests, so “bench-tuned” remains an implementation prerequisite, not a shipped fact.

## 2. Authority

### 2.1 North-star § 4 constraints

| § 4 constraint | CR8 contact | Binding implementation rule |
|---|---|---|
| 1. Provider seats byte-identical | Frame voices and Guard are keyless-first; Jobs evidence is local | Interactive CR8 mounts only while the current session retains an explicitly selected literal `runSource === 'local-planner'`, including when no run is live. Never infer keyless from a missing key, absent companion, transport failure, or default. Unknown, cleared, companion, hosted-proxy, and BYO-key states do not qualify; changing source synchronously restores and removes CR8. Provider consent, arming, segment counters, request/response DTOs, and “Sharing previews · Stop” remain byte-identical. |
| 2. One native undo + checkpoint + witness | Guard may commit one staged correction | The UI calls the inherited CR1/CR3/CR4 checked exact-frame commit coordinator. It never calls a Zustand mutation or `executeAgentAddAdjustmentV1` directly. The coordinator must prove the exact displayed params, one `add_adjustment` History command, one mutation checkpoint, and one commit witness. Failure after publication uses the existing uncertain-mutation state; no retry prompt. |
| 3. Model never authors a number | Voices and correction selection | Finding numbers come only from local inspection. A tap selects an existing CR3 scale/frame, CR4 history frame, shipped preset id, or deterministic auto-enhance map. No model/provider string or critic prose is parsed into a value. All selected values re-enter the existing clamps and fingerprint check. |
| 4. Restore point before autonomy | No direct bend | CR8 adds no autonomous posture. A critic never invokes CR4 Instant or substitutes for its restore-point proof. |
| 5. No durable authority | Jobs receipt and Guard suppression persist | Both shapes contain or imply only `executionAuthority: 'none'`. Receipt data cannot rehydrate a choice. Suppression can only withhold one local offer and expires; it cannot grant, accept, arm, keep, or commit. |
| 6. Human owns regions/masks | No contact | CR8 evaluates document-scope frames only in v1. It neither receives nor transmits masks. CR7 owns regional semantics. |
| 7. Critics/verdicts/predictions advise | Central | No keep, revert, re-scrub, repair, retry, policy, trust, settlement, or Put Back branch reads critic output. A tap changes only the currently previewed/selected existing frame. |
| 8. No browser speech | Direct refusal | “Speak” is visual product language only. No recognizer, microphone, dictation API, or speech egress is added. |
| 9. Bundle gates | Direct | Evaluator edges are dynamic into existing `agent-learn-lazy`. Guard enters new `editor-coach-lazy` through a first-use dynamic import. Entry, boot, and install-precache must remain byte-identical. More than 2 kB gzip in any measured lane delta stops for orchestrator review. |
| 10. ADR 0068 | Direct | New behavior lives in focused additive modules. No extraction is justified by `CanvasView.tsx` or `editorStore.ts` line count, and no unrelated large-file reorganisation occurs. |
| 11. ADR 0066 narrow/count/revoke | Direct | An existing choice is narrowed to one exact displayed frame, counted as one explicit selection/commit gesture, and revoked on every identity or lifecycle change listed in § 3. Nothing ambient deletes a decision. |
| 12. No ambient gesture resolves | Direct | Hover/focus only auditions. First touch auditions. Second touch selects an existing frame, not an edit. Enter/explicit Apply commits only an already-selected exact correction. Swipe and pointer release never consent or commit. |

### 2.2 North-star § 5 renegotiation rows

CR8 introduces no new renegotiation row. It consumes the following rows without widening them:

| § 5 row | CR8 posture |
|---|---|
| Value authorship | The only executable values are typed values inherited from the frame, shipped preset/scale ids, a human handle release already admitted by CR3, or deterministic pixel-derived auto-enhance params shown before commit. Critic text is never a value channel. |
| Keyless consent | CR8 neither removes nor recreates consent. CR4 owns the keyless ask-as-consent bend; provider seats remain unchanged. |
| Instant posture | A finding cannot mint, extend, spend, or revoke the session allowlist. Guard uses the current posture's checked commit callback; it does not bypass it. |
| Rolling window | Evaluation consumes zero authority units. A Guard commit, if admitted by CR4, is counted exactly like the underlying native edit; the critic does not reset or extend the window. |
| Spatial adjustment | Untouched. V1 critic evidence is document scope; CR7 owns accepted-region behavior. |
| Counted batch grant | A Jobs receipt is retrospective evidence only. It cannot mint or spend the canary grant and cannot substitute for CR9's Library-version prerequisite. |
| Taste ledger | CR8 writes no taste row and never reorders by learned preference. Persona selection is session presentation, not a fact about the person. |

### 2.3 Existing ADR boundary

ADR 0067 separates an exact local record from its advisory verdict and forbids verdicts from approving, keeping, undoing, repairing, or granting (`docs/adr/0067-numeric-verification-evidence.md:68-105`). ADR 0058 requires durable non-authority records to make that property type-level (`docs/adr/0058-agent-assignment-record.md:58-79`). ADR 0065 permits durable track records to make an offer visible but never a grant live, with explicit expiry/revocation (`docs/adr/0065-durable-trust-graduation.md:52-83`). ADR 0066 requires narrow/count/revoke and forbids silent deletion (`docs/adr/0066-centaur-turn-human-step.md:72-115`). ADR 0042 allows closed local preference facts but rejects synthesised free text about the person (`docs/adr/0042-brand-kit-and-reference-board-assets.md:43-55`).

> **DEVIATION (planning, 2026-09-03):** The raw brief calls ADR 0009 a “no-persona doctrine.” ADR 0009 contains no literal persona ban; it governs bounded model narration, closed local status, provider correlation, feedback consent, and receipt exclusion (`docs/adr/0009-legible-agent-runs.md:20-55`, `:136-157`). Because CR8 deliberately adds named local voices adjacent to that narration boundary, the orchestrator should mint the narrow clarification below rather than claim it is already written.

### ADR draft

The orchestrator must append the following amendment to ADR 0009 (or mint it verbatim as a narrowly scoped 0070+ clarification if ADR history is append-only). It grants no mutation authority.

```md
## Amendment — closed local critic voices (Canvas Reply CR8)

This amendment permits one local presentation exception beside, but never inside,
bounded model narration: a repository-authored critic voice table over the eight
`AgentEditCriticCodeV1` codes and deterministic integer evidence. It does not permit
model prose, a free-text persona, or a new provider field.

### Narrow

The vocabulary is closed at build time. Each row is keyed by one shipped critic
code and a closed basis-point band, and renders exactly one existing measured clause
plus one fixed stance word. At most two critic rows render for one candidate frame,
at most one Guard line renders for one committed History command, and at most eight
target rows render in one expanded Jobs digest. Persona labels and stance words are
local UI copy only. They never enter a provider request or response, command argument,
expectation, outcome metric, policy-feedback hint, repair input, receipt prose, taste
record, execution policy, or durable statement about the operator.

The numeric clause is derived only from local `AgentEditCriticReportV1` evidence.
Unknown codes, missing metrics, non-integer magnitudes, an uncalibrated non-clipping
code, or a voice-table coverage mismatch fail closed to measurement-only generic copy
or no row. No provider or model selects a critic, a word, a band, a scale, a preset,
or a parameter.

### Count

One explicit click, tap, or keyboard activation may select one already-authored frame,
shipped scale, or shipped preset id. One explicit Enter/Apply gesture may then commit
the exact displayed correction through the ordinary checked one-command path. Hover,
focus, inspection completion, frame arrival, pointer release, cache hydration, speech,
and swipe count as zero decisions and zero authority units. Jobs critic rows count as
zero decisions: they are labels over completed local measurements.

### Revoke

Changing critic, frame, document, revision, generation, command identity, proposal
fingerprint, history position, run source, posture, or selected correction revokes the
prior selection before another can exist. Escape, Stop, Clear, close, document replace,
branch, trim, stale evidence, lost pointer ownership, and successful commit revoke it.
A consumed selection cannot commit twice.

Guard suppression is the only persistent interactive state. It is local, expiring,
keyed by a closed critic code, and suppression-only: it can hide a correction offer but
cannot hide the underlying History record, select a value, grant a command, or revive
state after expiry. The operator can clear it, and Erase Local Data removes it through
the existing `gimpshop:` prefix rule.

`AutomationJobCriticReceipt` is bounded local evidence with literal
`executionAuthority: 'none'`. It may contain only closed critic ids, bounded integer
deltas, and closed unmeasured ids. It cannot cause or prevent execution, settlement,
retry, export, Keep, Undo, repair, trust graduation, ledger reordering, or Put Back.

The standing outcome language and authority remain unchanged:
“Matched expectation”, “Not verifiable”, and “This check is advisory. It never keeps
or reverts an edit by itself.” Critics use “not measured” for missing critic evidence.

Any future design in which a critic synthesises a number, chooses without a human
gesture, auto-commits, auto-keeps, auto-reverts, auto-repairs, auto-retries, auto-puts-
back, changes a provider turn, or lets a durable record recreate a live choice is not
covered. It requires a new authority ADR numbered 0070 or later.
```

## 3. The decision

CR8 is three bounded cuts sharing one evaluator and one presentation ordering. Cut A speaks on CR3/CR4 frames. Cut B observes committed hand edits and offers a staged local correction. Cut C records compact per-target Jobs evidence and projects an unsure-first digest. Each cut works when the others are unavailable; none gains authority from another.

### 3.1 Shared critic projection: evidence before personality

Add `src/lib/automation/agent/review/agentCriticProjectionV1.ts` as a pure, UI-neutral module and `agentCriticProjectionV1.test.ts`. It receives an `AgentEditCriticReportV1` plus an exact threshold/description adapter constructed from the dynamically loaded evaluator module; it never imports the evaluator as a runtime value and never duplicates its thresholds.

```ts
type AgentCriticCalibrationStateV1 = Readonly<{
  clipping: 'approved';
  nonClipping: 'bench-only' | 'approved';
  corpusVersion: string | null;
}>;

type AgentCriticProjectionRowV1 = Readonly<{
  code: AgentEditCriticCodeV1;
  magnitudeBp: number;
  salienceBp: number;
  severity: 'note' | 'caution';
}>;

type AgentCriticRuntimeAdapterV1 = Readonly<{
  thresholdBpByCode: Readonly<Record<AgentEditCriticCodeV1, number>>;
  describeFinding: (finding: AgentEditCriticFindingV1) => string;
  describeNotMeasured: (code: AgentEditCriticCodeV1) => string;
}>;
```

Projection rules:

1. Findings only; `unverifiable` never becomes clean and never receives a persona stance.
2. `highlight-clipping-introduced` and `shadow-clipping-introduced` sort before every other code.
3. Non-clipping findings are display-eligible only when `nonClipping === 'approved'`; before then they remain available in the expanded measurement detail and Jobs receipt but not in the two-voice frame row.
4. The consumer constructs `thresholdBpByCode` from the constants on the literal dynamically imported module (tone-banding converts its three-bin threshold to the shipped 1,875 bp). For an ordinary threshold, `salienceBp = clamp(round(10_000 * max(0, magnitudeBp - thresholdBp) / thresholdBp), 0, 10_000)`. For `perceptual-change-negligible`, reverse the distance: `max(0, 100 - magnitudeBp)` over its 100-bp boundary. The formula is presentation-only; no threshold copy lives outside the dynamically loaded authority module.
5. Ties use the source-declared code order, never object enumeration or locale order.
6. The top two eligible rows render. A missing second row renders nothing in its place.

The production dynamic-consumer allowlist is exact: `CriticFrameVoices.tsx`, `useEditorGuardController.ts`, `projectBatchExecutor.ts`, and `AutomationJobCriticDisclosure.tsx`. Each owns a memoised literal dynamic import; no barrel re-export hides it. The first three evaluate; the disclosure imports only the description/threshold adapter for expanded copy and ordering. Any fifth consumer, any missing literal, or any runtime `import`/`require` declaration is a contract-test failure.

The closed voice table lives with user-facing copy in `src/ui/automation/agentRun/workspace/copy.ts`, with a pure formatter in new `criticVoiceCopy.ts` and tests importing the constants. The lookup is literally `(code, magnitudeBp)`: it validates an integer `magnitudeBp` in that code's source-supported range, creates the existing measured clause from that exact integer, and looks up only the fixed label/stance pair below. It introduces no second threshold or qualitative magnitude adjective:

```ts
type CriticVoiceCopyV1 = Readonly<{
  label: 'Printer' | 'Colourist' | 'Kid' | 'Minimalist' | 'Archivist';
  stance: 'Protect.' | 'Neutralise.' | 'Push.' | 'Ease.' | 'Restore.' | 'Contain.' | 'Smooth.';
}>;

declare const CRITIC_VOICE_COPY_V1:
  Readonly<Record<AgentEditCriticCodeV1, CriticVoiceCopyV1>>;

declare function formatCriticVoiceV1(
  code: AgentEditCriticCodeV1,
  magnitudeBp: number,
  runtime: AgentCriticRuntimeAdapterV1,
): string | null;
```

`formatCriticVoiceV1` must delegate the measured clause to the dynamically supplied `runtime.describeFinding({ code, magnitudeBp, severity })`; `copy.ts` never imports the evaluator and UI code never duplicates percentage/ΔE formatting. Thus the closed lookup is keyed by critic code and the formatter's validated bp input, while the table contributes only label and stance word:

| Critic code | Label | Fixed stance word |
|---|---|---|
| `highlight-clipping-introduced` | Printer | `Protect.` |
| `shadow-clipping-introduced` | Printer | `Protect.` |
| `white-balance-drifted` | Colourist | `Neutralise.` |
| `perceptual-change-negligible` | Kid | `Push.` |
| `perceptual-change-large` | Minimalist | `Ease.` |
| `zone-contrast-collapsed` | Archivist | `Restore.` |
| `chroma-gamut-clipped` | Colourist | `Contain.` |
| `tone-banding-suspected` | Printer | `Smooth.` |

Rendered form is `<Label> — <measured clause> <stance word>`, for example:

- `Printer — Highlight clipping increased 2.4%. Protect.`
- `Minimalist — Mean perceptual change measured 14.00 ΔE00. Ease.`
- `Printer — Highlight clipping: not measured (no before/after inspection).` only in expanded generic detail, without a stance word.

The taste-free lexicon test expands to the voice table, and the table may not use `safe`, `pass`, `all clear`, `better`, `worse`, `good`, `bad`, `quality`, or an adjective about the operator/photo. “Printer,” “Colourist,” “Kid,” “Minimalist,” and “Archivist” are fixed interface labels, not model-authored characters and not stored.

### 3.2 Cut A — critics on CR3 handle frames

CR3 must expose a read-only descriptor before CR8 mounts:

```ts
interface CanvasReplyMeasuredFrameV1 {
  readonly frameId: string;
  readonly documentId: string;
  readonly documentRevision: number;
  readonly documentGeneration: number;
  readonly proposalFingerprint: string;
  readonly choice:
    | { readonly kind: 'shipped-scale'; readonly id: string; readonly scalePercent: number }
    | { readonly kind: 'shipped-preset'; readonly id: AgentPlanPresetIdV1 }
    | { readonly kind: 'human-handle'; readonly fingerprint: string };
  readonly beforeInspection: AgentImageInspectionV1 | null;
  readonly afterInspection: AgentImageInspectionV1 | null;
  readonly checkpointDiff: AgentCheckpointDiffResultV1 | null;
  readonly reportGeneration: number;
}
```

CR8 must not capture the committed canvas and call it frame evidence: current `inspectImage` inspects the exact installed document, not a transient CR3 frame. CR3 supplies frame-local before/after/diff evidence from the displayed speculative document and revokes it with the frame.

New `CriticFrameVoices.tsx` consumes the currently displayed frame plus the bounded sibling alternatives. It memoises the evaluator dynamic import and computes up to two rows. For each row it identifies an alternative already present in the frame set:

1. same document/revision/generation and proposal fingerprint;
2. `choice.kind` is `shipped-scale` or `shipped-preset` (never a newly synthesised scale);
3. the implicated code is absent or has lower `salienceBp`;
4. no new clipping finding is introduced;
5. nearest choice in CR3's existing deterministic ordering; stable `frameId` tie-break.

If no such alternative exists, the critic remains readable but is not tappable. Hover/focus/first touch auditions the exact alternative through CR1's single slot. A mouse click after hover, Enter/Space after focus, a second touch on the same still-current target, or the visible Apply button is CR3's explicit checked commit gesture for that exact existing frame. Those gestures share one revalidation/consumption callback; none may commit twice. The current audition is revoked on any descriptor field change, missing report, dynamic-import failure, Escape, close, source/posture change, or selection consumption.

### 3.3 Cut A — critics on CR4 chip/history frames

CR4 supplies a predecessor-bound critic evidence descriptor for each chip/history frame. The comparison is always frame-after versus that frame's real predecessor; it is never recomputed against whichever frame happens to be selected later. CR8 renders up to two noninteractive description rows linked from the listbox option with `aria-describedby`; any actionable preview button lives outside the option in the separate `Frame suggestions` region.

A critic tap on a CR4 history frame selects/auditions that **history frame** only. It never calls rewind, Undo, Keep, or re-scrub, and it never turns a history preview into a new edit. CR4 retains sole ownership of its explicit rewind gesture and live-run proof. If predecessor evidence is missing, the option says `<N> checks not measured` and preserves ordinary frame navigation.

### 3.4 Cut B — the editor-side Guard evidence cache

Create the exact source root `src/ui/canvas/editor-coach-lazy/`, emitted as `editor-coach-lazy/` by the orchestrator's root registration. Guard mounts only while the session retains an explicitly selected `runSource === 'local-planner'`; in v1, “outside any run” means a hand edit made while that eligible local-planner session selection remains, even though no run is live. Clearing/changing the source synchronously restores any preview and removes the line before provider UI mounts. `CanvasView` (or CR1's landed canvas host) reaches its controller only through a memoised literal dynamic import after an eligible committed history target is published. The controller then dynamically imports the evaluator from `agent-learn-lazy`; there is no static value edge between the roots.

The pure cache lives in `src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.ts`:

```ts
interface EditorGuardEntryV1 {
  readonly command: Command;
  readonly documentSessionId: string;
  readonly entryIndexAtCapture: number;
  readonly documentRevision: number;
  readonly predecessorInspection: AgentImageInspectionV1;
  readonly afterInspection: AgentImageInspectionV1;
  readonly checkpointDiff: AgentCheckpointDiffResultV1 | null;
  readonly report: AgentEditCriticReportV1;
  readonly generation: number;
}
```

The map key is the actual `Command` object plus the current document-session identity; `entryIndexAtCapture` is display metadata. An opened-document baseline is a separate session-bound entry. Lifecycle:

- seed the exact current committed state after the Guard root first loads;
- after a command push and post-render idle, compare the cached predecessor with the exact after state;
- capture/diff only while the target's document object, id, revision, command identity, and generation remain current;
- undo/redo reuse the command entry;
- coalescing transfers the first command's predecessor evidence to the replacement command and replaces only after evidence;
- a divergent push purges cleared redo commands and aborts pending captures;
- trim purges retired command identities; document replace, tab/session switch, `clearHistory`, and unmount abort and clear the whole session;
- older history that predates the lazy root is “not measured”; Guard never replays old commands merely to inspect them;
- if a pointer/gesture is active, do no readback. Wait for the shared pointer arbiter's idle edge; if a newer command supersedes the pending target, drop the older line rather than queue it.

The controller selects at most one line per committed command: highlight clipping, then shadow clipping, then white-balance drift. Other codes remain in expanded measurement detail. Suppressed codes do not produce an offer.

### 3.5 Cut B — three deterministic correction candidates, each verified before it is offered

Create a closed local compiler in `editorGuardCorrectionV1.ts`:

```ts
type EditorGuardCorrectionIdV1 =
  | 'darken-subtle-for-highlights'
  | 'brighten-subtle-for-shadows'
  | 'warm-subtle-for-cool-drift'
  | 'cool-subtle-for-warm-drift';

type EditorGuardCorrectionV1 = Readonly<{
  id: EditorGuardCorrectionIdV1;
  criticCode:
    | 'highlight-clipping-introduced'
    | 'shadow-clipping-introduced'
    | 'white-balance-drifted';
  source: {
    kind: 'shipped-preset';
    presetId: 'darken-subtle' | 'brighten-subtle' | 'warm-subtle' | 'cool-subtle';
  };
  node: AdjustmentNode;
  nodeFingerprint: string;
}>;
```

- Highlight clipping deterministically stages `darken-subtle`.
- Shadow clipping deterministically stages `brighten-subtle`.
- White-balance drift compares the before/after `redGreen` and `blueGreen` axes, selects the opposite diagonal shipped `warm-subtle` or `cool-subtle` preset, and refuses if the vector is tied, orthogonal, or below its calibrated directional floor.

The mapping never claims these are mathematical inverses. Before the Guard line becomes actionable, stage the exact node through CR1's slot, inspect it, and require: the implicated magnitude strictly decreases; the implicated finding clears or crosses its calibrated improvement floor; no new highlight/shadow clipping appears; the exact document/layer/revision/fingerprint remains current; and all normal target/selection/lock checks pass. If not, render the diagnosis without an action: `Guard · <measured clause>` followed by `Available suggestions did not reduce this measurement without introducing new clipping.` If identity/evidence went stale instead, say `A correction preview is unavailable because the document or measurement changed.`

Final Guard copy is centralized in `EditorGuardLine.copy.ts`:

- status: `Guard · Highlight clipping increased 2.4%.`; button: `Preview Darken Slightly`
- status: `Guard · Shadow clipping increased 1.8%.`; button: `Preview Brighten Slightly`
- status: `Guard · The gray-world white-balance ratio moved 3.2% of its scale.`; button: `Preview Cool Slightly` (or the measured opposite `Preview Warm Slightly`)
- staged: `Guard preview · <label>. Enter applies one adjustment; Escape restores.`
- no-improvement: `Available suggestions did not reduce this measurement without introducing new clipping.`
- stale: `A correction preview is unavailable because the document or measurement changed.`
- authority disclosure: `These checks measure how pixels moved between committed states. They do not measure the photograph. A preview does not commit an edit.`
- missing evidence: `Guard · This edit was not measured.`

Hover/focus/first touch stages. Treat status, offer, Apply, Restore, and suppression controls as one focus-within/pointer-within composite; moving among its children does not restore. A mouse click after hover, Enter/Space after focus, a second touch on the same still-current offer, or explicit `Apply <label>` commits only while the exact staged frame remains current. It calls the inherited checked frame commit coordinator, which creates exactly one `add_adjustment` command, a mutation checkpoint, a commit witness, and a native Undo row. Escape or leaving the whole composite restores. Before successful commit/suppression/failure removes a focused child, focus returns to the stable invoking History row/chip. Successful commit consumes and clears the offer before the callback can run again.

### 3.6 Cut B — suppression is keyless, tightening-only, expiring, and revocable

Follow the storage posture at `src/lib/automation/agent/trust/agentTrustGraduationStore.ts:5-29`, `:89-182`, but create a separate store; do not import Guard state into trust graduation.

```ts
interface EditorGuardSuppressionDocumentV1 {
  readonly version: 1;
  readonly rows: readonly Readonly<{
    code:
      | 'highlight-clipping-introduced'
      | 'shadow-clipping-introduced'
      | 'white-balance-drifted';
    suppressedUntil: number;
  }>[]; // unique, canonical order, at most 3
}
```

Storage key: `gimpshop:editor-guard-suppressions-v1`. `Hide <condition> offers for 7 days` writes only the implicated code with a seven-day expiry. `Show All Guard Offers` clears the key. Malformed/unreadable storage fails toward **no actionable offer** while leaving ordinary editing and non-actionable measured History detail available. Reads never repair/write. Never persist acceptance, frame id, params, report, run source, posture, grant, or authority. Provider-seat code must neither read nor write this key.

### 3.7 Cut C — compact Jobs receipt

Add the following beside the adaptive receipts in `src/lib/automation/project/jobs/types.ts`, with its own decoder immediately after `decodeAdaptiveVerification`:

```ts
export const AUTOMATION_JOB_CRITIC_IDS = Object.freeze([
  'highlight-clipping-introduced',
  'shadow-clipping-introduced',
  'white-balance-drifted',
  'perceptual-change-negligible',
  'perceptual-change-large',
  'zone-contrast-collapsed',
  'chroma-gamut-clipped',
  'tone-banding-suspected',
] as const);

export type AutomationJobCriticId = typeof AUTOMATION_JOB_CRITIC_IDS[number];

export interface AutomationJobCriticDelta {
  readonly criticId: AutomationJobCriticId;
  readonly deltaBp: number;
}

export interface AutomationJobCriticReceipt {
  readonly kind: 'automation-job-critic-v1';
  readonly executionAuthority: 'none';
  readonly deltas: readonly AutomationJobCriticDelta[];
  readonly notMeasured: readonly AutomationJobCriticId[];
}
```

`AutomationJobItem` gains `criticReceipt?: AutomationJobCriticReceipt`. Decoder rules:

- exact receipt keys and exact delta keys; unknown keys reject;
- closed IDs duplicated in the Jobs wire layer and parity-pinned to the evaluator's exported code set without a production import;
- arrays each length 0…8; combined unique/disjoint IDs ≤ 8; canonical source-code order;
- `deltaBp` is a finite safe integer from 0 through 20,000;
- literal `executionAuthority: 'none'` only;
- absence from both arrays means measured with no finding;
- receipt absent remains valid for legacy records;
- receipt is permitted only on `succeeded` project-batch items and forbidden on pending, running, skipped, and uncertain items;
- no prose, persona, severity, provider/model data, paths, object ids, pixels, thumbnails, diff/inspection data, grants, or cryptographic “proof” digest is stored.

The receipt is advisory data, not a settlement prerequisite. Critic/import/inspection failure becomes a successful receipt with all eight IDs in `notMeasured`; lease/fence loss remains the existing uncertain outcome. Export failure produces no successful receipt.

### 3.8 Cut C — in-transient evidence capture and atomic settlement

Extend `AutomationActionsAdapter` with an optional one-use critic evidence port; existing fixtures remain assignable. The port owns its opaque, process-local baseline capability so another Agent Run observation cannot consume it:

```ts
interface AutomationCriticEvidencePortV1 {
  begin(input: Readonly<{
    documentId: string;
    documentRevision: number;
    leaseId: string;
  }>): Promise<AutomationCriticEvidenceTokenV1 | null>;
  finish(token: AutomationCriticEvidenceTokenV1, input: Readonly<{
    documentId: string;
    documentRevision: number;
    leaseId: string;
  }>): Promise<Readonly<{
    before: AgentImageInspectionV1;
    after: AgentImageInspectionV1;
    diff: AgentCheckpointDiffResultV1 | null;
  }> | null>;
  revoke(token: AutomationCriticEvidenceTokenV1): void;
}
```

The token is unforgeable, one-use, document/revision/lease-bound, nonserialisable, and revoked on every exit. The evaluator import promise begins and settles **before** opening the transient document, so no network fetch holds the lease. Within the existing transient lease:

1. assert the current job/run guard and mutation authority;
2. capture the exact document-scope before inspection and one-use checkpoint-diff baseline;
3. execute the existing adaptive decision or ordinary recipe, unchanged;
4. assert authority again after each awaited observation;
5. capture after inspection and consume the exact diff capability;
6. evaluate with the dynamically imported critic, compact to the receipt, and discard all raw inspections/diff;
7. perform the existing export path and renew its fence;
8. pass the compact receipt into `finishItem` so success plus receipt settle in the same fenced IndexedDB transaction.

Do not add a separate `recordItemCriticReceipt` write. A pre-terminal advisory write could survive on a running/uncertain target and look authoritative. `finishItem` validates before opening its transaction and attaches the receipt only on the exact running → succeeded transition. Ledger item order remains ordinal.

Failure behavior is exact:

- evaluator import unavailable, inspection port absent, capture null, or malformed evaluator output → all eight `notMeasured`; job behavior unchanged;
- missing checkpoint diff only → the two perceptual codes are `notMeasured`; inspection-backed critics still evaluate;
- run guard or transient lease lost after an observation → existing uncertain settlement; no receipt;
- export failure/crash before settlement → existing uncertain recovery; no receipt;
- corrupt stored receipt → exact decoder rejection and existing corrupt-ledger handling; never unsafe resume.

### 3.9 Cut C — unsure-first Jobs digest

Create pure `src/ui/automation/jobs/automationJobCriticDigest.ts` beside, but not importing or editing, `runAwayDigest.ts`. Create `AutomationJobCriticDisclosure.tsx` and mount it immediately after the existing outcome summary and before artifacts in `AutomationJobsDialog.tsx`.

Item ledgers load only when the disclosure opens or when the current live job emits its terminal critic event. Cache by `{jobId, updatedAt}` and invalidate on either change. Missing legacy receipts and corrupt records prevent a clear claim. Skipped targets remain skipped and are not “not measured.” For processed/succeeded targets, categories are mutually exclusive in summary math:

1. any `notMeasured` code → not fully measured (even if findings also exist);
2. otherwise any delta → with findings;
3. otherwise → measured with no findings.

The expanded pile shows at most eight target rows. Sort a copy, never the ledger:

1. not fully measured;
2. clipping findings;
3. other findings by maximum threshold-normalised `salienceBp`;
4. original ordinal.

Expose the exact hidden-row count and corrupt-record count. Do not show clear targets as rows. Final copy:

- terminal mixed: `Pixel-check summary: 2 of 22 processed targets lacked one or more checks · 3 had measured findings · 17 had none of these measured findings.`
- terminal clear: `Pixel-check summary: all 22 processed targets completed the eight local checks · none of those checks reported a finding.`
- running: `Pixel-check summary so far: 2 of 12 processed targets lacked one or more checks · 3 had measured findings · 7 had none of these measured findings.`
- expanded authority: `Advisory only. These checks never kept or put back a target.`
- missing legacy: `Pixel-check summary: this target was not measured by this version.`
- overflow: `<N> more reviewed targets are not shown.`
- corruption: `<N> target records could not be read; this batch is not described as clear.`

Keep the existing succeeded/download-request sentence above this digest. At terminal transition, append only the aggregate critic sentence to the existing status-change narration (`src/ui/automation/jobs/automationJobNarration.ts:105-139`). Never announce per target.

### 3.10 Cut C — `job-critic` is a session notification, not durable waiting work

Extend the Review Inbox source union with `job-critic` and a distinct destination carrying only `{jobId}`. It is emitted when a live job settles with a finding/not-measured aggregate or after a person explicitly loads such a digest. It is keyed by `job-critic:<jobId>:<updatedAt>`, deduplicated in the existing session channel, and consumed when the person opens that exact Jobs detail.

Copy:

- label: `Local Pixel-Check Summary`
- waiting: `Local pixel checks are available for “<job name>”.`
- consequence: `Review is optional; the job result did not change.`
- action: `View in Jobs`

It never changes `automationJobNeedsAttention`, never scans all ledgers at Hub boot, and never persists acknowledgement. After reload, the durable digest remains in Jobs but the session notification does not rehydrate. A durable “review until acknowledged” source is explicitly refused in this cut because it needs a job-level aggregate plus a durable acknowledgement contract. CR9 may consume receipt ordering for Cull, but CR8 does not open Cull or Put Back.

### 3.11 Threshold calibration before exposure

The existing threshold unit tests prove implementation constants, not product calibration. Before non-clipping voices or Guard offers are enabled, add a provider-free calibration corpus driven by real slider/handle input through Chromium DevTools Protocol—not store calls—against deterministic fixtures.

For each critic code, collect at least 30 positive and 30 negative hand-slider moves spanning at least three fixture families and two recorded browser/device sessions. Capture exact document-scope before/after inspection and checkpoint diff. Three blinded reviewers label whether the code's literal condition occurred; majority adjudication becomes the reference. Report TP/FP/TN/FN, precision, recall, false-positive/false-negative rates with Wilson intervals, and reviewer agreement per code and per input family.

Rollout order is fixed:

1. clipping codes may ship first after their calibration report is owner-approved;
2. all other codes stay bench-only until separately approved;
3. Guard candidate offers stay hidden until candidate-improvement measurements are included in the same corpus;
4. threshold changes require mutation tests at threshold − 1 / threshold / threshold + 1 and a dated corpus version; no ad hoc tuning from screenshots.

Proposed acceptance targets for owner decision, not policy assumed here: clipping false-negative rate ≤ 2% and false-positive rate ≤ 5%; each other code ≤ 10% for both. No billed provider call is part of calibration.

## 4. Phone form

CR1's landed nonmodal `peek` state is a hard prerequisite. CR8 does not shrink the current modal sheet by itself: at 375 × 812 that would leave the canvas inert, backdrop-covered, and focus-trapped. While a CR8 frame or Guard candidate is being auditioned:

- the Agent workspace uses CR1's bottom peek strip, with the canvas pointer-accessible above it;
- the strip retains the selected frame chip/critic label plus explicit `Apply` and `Restore` buttons; Apply is an equivalent discoverable commit path, not a required third touch; labels may show `Enter`/`Esc` as keyboard hints but touch never depends on a keyboard;
- every target is at least the existing 44 px house size, text wraps without horizontal page scroll, and safe-area inset is respected;
- for an actionable CR3 critic or Guard offer, first tap auditions and second tap on that same still-current target commits the exact displayed candidate through the checked callback; a changed/stale target starts again at audition;
- a tap on a CR4 history critic selects the history preview only and never rewinds;
- on canvas pointer-down outside the peek, CR1 synchronously revokes the transient preview before handing the event to a canvas tool; if synchronous restoration cannot be proved, consume that dismissal gesture and require a new canvas gesture. It never Keep, Undo, commit, or write suppression;
- `Hide <condition> offers for 7 days` is a labelled button inside the expanded Guard line, never a swipe/dismiss inference;
- the Jobs digest is a normal disclosure in the Jobs sheet: summary first, at most eight target rows that may wrap, exact overflow, and no thumbnail dependency;
- the `job-critic` notification opens the named Jobs detail and is consumed for the session; it never opens CR9 Cull.

Touch acceptance at 375 × 812 must prove: the photo remains visible and operable; the sheet is nonmodal only in peek; first tap auditions without mutation; second tap or visible Apply produces exactly one checked command for an actionable CR3/Guard candidate; a CR4 history activation produces no command; Escape/Restore returns the committed canvas; no horizontal overflow; focus returns to the invoking chip/History row when the list/disclosure closes. At 900 px, the current desktop presentation resumes without a layout shift.

## 5. Keyboard and screen-reader form

### 5.1 Frames and critics

- The frame chip is a `button` with `aria-haspopup="listbox"`, `aria-expanded`, and `aria-controls`.
- The popup is a named `role="listbox"`; each exact frame is a roving-focus `role="option"` with `aria-selected`. An option contains only its frame label and noninteractive critic description linked with `aria-describedby`; no button is nested inside an option.
- Arrow keys move/audition among existing frames. Home/End move to bounds. For CR4 history, Enter/Space selects the focused preview only. Escape restores the prior selected frame, closes, and returns focus to the chip.
- Actionable critic buttons render outside the listbox in a separately named `Frame suggestions` region. A CR3 suggestion's accessible name states the commit, for example: `Apply frame 2 of 4: Highlight clipping increased 2.4%.` Focus auditions; Enter/Space/click commits the same exact frame. A CR4 critic button instead says `Preview history frame 2 of 4…` and can only select the preview.
- A measurement-only critic with no target frame is text, not a disabled mystery button.
- Hover and focus have identical preview behavior. `aria-invalid` is never used for an advisory finding. `aria-pressed` is used only if the critic remains a persistent selection; otherwise the frame option owns `aria-selected`.

### 5.2 Guard

- Guard is a labelled focus-within composite containing one status line plus Apply, Restore, and suppression buttons. It does not use `role="alert"`.
- Focus/hover stages the same candidate. Enter/Space/click on the actionable offer or Apply commits the exact staged candidate; Escape restores only that preview. Moving focus among children does not restore; restore occurs only when focus and pointer both leave the entire composite or Escape is handled.
- The handler is scoped to the Guard/CR1 surface and ignores IME composition, key repeat, editable controls, modal-owned targets, and any active canvas gesture. It calls `preventDefault`/`stopPropagation` only after resolving an actual Guard action.
- Do not add a document/window listener. The current Canvas tool key owner remains authoritative.
- Before Apply, suppression, import failure, or successful commit removes a focused control, return focus to the stable invoking chip/History row and then announce the result.
- Suppression uses the condition, never persona label: `Hide highlight clipping offers for 7 days` announces `Highlight clipping Guard offers are hidden for seven days.` The restore control is `Show All Guard Offers` and announces `Guard offers are available again.`

### 5.3 Announcements

CR8 writes into CR1's single agent-agnostic preview announcement value and adds no live region. Settle/debounce frame movement using CR1/CR3's cadence; announce only when the active frame/critic changes, not for every pointer sample, readback, cached report, or voice-table render. Suggested complete announcements:

- `Previewing frame 2 of 4. Printer: Highlight clipping increased 2.4%. Protect. Enter applies this exact frame; Escape restores.`
- `Guard preview: Darken slightly. Highlight clipping decreased from 2.4% to 0.8%. Enter applies one adjustment; Escape restores.`
- `Guard: this edit was not measured.`

Jobs appends its aggregate only to the existing one-time terminal/status-change narration. Expanded target movement is navigable text; it does not speak eight rows automatically. Individual missing critic evidence says “not measured”; only the existing outcome badge says “Not verifiable.”

`severity` remains a data attribute and never changes label text colour. If caution receives visible styling, use `--warn-border`/`--warn-surface` plus an icon or text label; keep sentences on `--text-primary`/`--text-secondary`. Every custom button/option uses the shared visible focus ring. Pending evaluation mounts no disabled action, moves no focus, and does not repeatedly announce progress; a late result mounts only for the still-current command/frame. Import failure restores any preview before removing controls. Under `prefers-reduced-motion`, frame changes are immediate with no crossfade/auto-cycle. At 200% zoom or an effectively narrow width, rows wrap and all controls/focus rings remain reachable without horizontal scrolling.

## 6. Byte contract

### 6.1 Root choice

- `agentEditCritic.ts` remains in existing `agent-learn-lazy/`; every CR8 evaluator consumer dynamically imports it.
- Request one new non-Agent on-demand root named **`editor-coach-lazy`**, fetched only after an eligible committed edit or explicit Guard interaction. Proposed source modules live under the exact `src/ui/canvas/editor-coach-lazy/` prefix and receive exact source pins to emitted chunk `editor-coach`.
- Frame voice UI stays inside the already-open Agent Run family, but the evaluator is a separate dynamic edge to `agent-learn-lazy`.
- Jobs disclosure modules load from the existing Jobs first-use surface. Hub/Review Inbox receives only the tiny closed `job-critic` session row; item-ledger and evaluator code never become install-precache dependencies.

### 6.2 New-root registration request — orchestrator owned

Reserve `editor-coach-lazy` in one serial orchestrator commit touching exactly:

1. `scripts/chunk-policy.ts`
2. `vite.config.ts`
3. `scripts/sw-build.ts`
4. `scripts/check-bundle-budget.ts`
5. `scripts/chunk-policy.test.ts`
6. `scripts/sw-build.test.ts`
7. `scripts/check-bundle-budget.test.ts`
8. new `scripts/vite.config.chunk-policy.test.ts`

The registration must add the emitted root to optional/on-demand roots, exclude it from install precache, add an exact path mapper and source-pin existence checks, and make precached → `editor-coach-lazy` static imports red. The CR8 implementation lane must not edit these files.

### 6.3 Estimate and stop rule

The evaluator is 18,607 raw bytes but already charged to `agent-learn-lazy`. A focused Guard controller/cache/copy/suppression UI comparable in complexity is estimated at **4–7 kB gzip plus Rollup framing**, with an 8 kB planning ceiling; this is an estimate, not permission. It already exceeds the program's 2 kB escalation threshold, so the orchestrator must approve the measured root before feature enablement. First try deletion/duplication removal and a true first-use boundary; never raise a fence.

Before first CR8 edit and after final CR8 edit, run:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Report all five before → after values: entry, boot, install-precache, on-demand Agent Run family, and non-Agent on-demand. Required result: entry/boot/install-precache byte-identical for CR8; evaluator only in `agent-learn-lazy`; Guard only in `editor-coach-lazy`; no static edge from Canvas/Jobs/Hub; no unclassified `assets/` JavaScript. Any delta over 2 kB gzip pauses landing for the orchestrator.

### 6.4 Icon and precache hazards

Use text initials or a lucide icon already present in the loaded surface; do not add portraits, raster avatars, SVG assets, another icon package, or a package barrel import. No Guard file may be statically imported by `CanvasView`, AppShell, the Jobs store, or Hub. The session-only inbox row must not pull the Jobs disclosure or critic projection into install precache. Dynamic import failure produces “not measured”/no offer and never blocks editing or job settlement.

## 7. Parity

**None.** CR8 does not re-tier an agent command, widen `AGENT_ADJUSTMENT_OPS_V1`, add an automation photo action, or change `agentCommandParityDecisions.ts`. The shipped `darken-subtle`/`brighten-subtle` preset ids and reviewed-local Auto White Balance implementation are reused only as local staged candidates. A Guard commit uses the same checked `add_adjustment` authority tier already owned by CR1/CR3/CR4; critic selection itself is presentation state, not a command.

If implementation discovers it must expose Auto White Balance as a new provider/recipe command or change any parity tier, stop. That is a new parity decision row and likely a broader ADR amendment, not a CR8 deviation.

## 8. Scope — file ownership

Ownership is split into sequential packages. One implementation owner at a time owns each existing file; no parallel writer may overlap it.

### 8.1 Positive list — CR8 may create

Shared projection and frame voices:

- `src/lib/automation/agent/review/agentCriticProjectionV1.ts`
- `src/lib/automation/agent/review/agentCriticProjectionV1.test.ts`
- `src/ui/automation/agentRun/workspace/criticVoiceCopy.ts`
- `src/ui/automation/agentRun/workspace/criticVoiceCopy.test.ts`
- `src/ui/automation/agentRun/workspace/CriticFrameVoices.tsx`
- `src/ui/automation/agentRun/workspace/CriticFrameVoices.test.tsx`

Editor Guard root:

- `src/ui/canvas/editor-coach-lazy/editorGuardTypes.ts`
- `src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.ts`
- `src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.test.ts`
- `src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.ts`
- `src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.test.ts`
- `src/ui/canvas/editor-coach-lazy/editorGuardSuppressionStore.ts`
- `src/ui/canvas/editor-coach-lazy/editorGuardSuppressionStore.test.ts`
- `src/ui/canvas/editor-coach-lazy/EditorGuardLine.copy.ts`
- `src/ui/canvas/editor-coach-lazy/EditorGuardLine.tsx`
- `src/ui/canvas/editor-coach-lazy/EditorGuardLine.test.tsx`
- `src/ui/canvas/editor-coach-lazy/useEditorGuardController.ts`
- `src/ui/canvas/editor-coach-lazy/useEditorGuardController.test.tsx`

Jobs:

- `src/ui/automation/jobs/automationJobCriticDigest.ts`
- `src/ui/automation/jobs/automationJobCriticDigest.test.ts`
- `src/ui/automation/jobs/AutomationJobCriticDisclosure.tsx`
- `src/ui/automation/jobs/AutomationJobCriticDisclosure.test.tsx`

### 8.2 Positive list — CR8 may edit after rebasing all prerequisites

Shared evaluator/copy and sibling integration:

- `src/lib/automation/agent/agentEditCritic.test.ts` — dynamic-consumer allowlist, static-import/authority guards, voice-table lexicon coverage only; not threshold logic.
- `src/ui/automation/agentRun/workspace/copy.ts` and its existing focused copy policy test — closed voice constants only.
- The one CR3 frame renderer and one CR4 chip/history renderer explicitly named by their landed specs — only to mount `CriticFrameVoices`; the orchestrator must replace this sentence with exact paths before implementation. Until then those two edits are **not authorised**.

Guard integration:

- `src/state/editorStore.ts` and its focused history-thumbnail/command tests — add command identity/generation to the ephemeral post-render target and no other store behavior.
- `src/ui/canvas/CanvasView.tsx` and the narrowest existing Canvas test — memoised dynamic Guard loader, exact history target forwarding, and consumption of CR1/CR3 pointer/announcement/preview contracts only.
- `src/ui/canvas/CanvasActionsContext.tsx` only if the landed CR1 contract has not already exposed the exact agent-agnostic stage/inspect/commit port. Any edit must remain type/contract-only; no evaluator import.

Jobs contract/execution/persistence:

- `src/lib/automation/project/jobs/types.ts`
- `src/lib/automation/project/jobs/types.test.ts`
- `src/lib/automation/project/jobs/database.ts`
- `src/lib/automation/project/jobs/database.test.ts`
- `src/lib/automation/project/jobs/projectBatchExecutor.ts`
- `src/lib/automation/project/jobs/projectBatchExecutor.test.ts`
- `src/lib/automation/project/jobs/coordinator.ts`
- `src/lib/automation/project/jobs/coordinator.test.ts`
- `src/lib/automation/recipe/runtime.ts`
- `src/lib/automation/recipe/runtime.test.ts`
- `src/automationRuntime/useAutomationRuntime.ts`
- `src/ui/automation/jobs/automationJobsViewModel.ts`
- `src/ui/automation/jobs/automationJobsViewModel.test.ts`
- `src/ui/automation/jobs/AutomationJobsDialog.tsx`
- `src/ui/automation/jobs/AutomationJobsDialog.test.ts`
- `src/ui/automation/jobs/automationJobNarration.ts`
- `src/ui/automation/jobs/automationJobNarration.test.ts`

Session-only Review Inbox source:

- `src/lib/automation/agent/review/agentReviewInbox.ts`
- `src/lib/automation/agent/review/agentReviewInbox.test.ts`
- `src/lib/automation/agent/review/agentReviewInboxChannel.ts`
- `src/lib/automation/agent/review/agentReviewInboxChannel.test.ts`
- `src/ui/automation/agentRun/AgentReviewInboxPanel.tsx`
- `src/ui/automation/agentRun/AgentReviewInboxPanel.test.tsx`
- `src/ui/automation/agentRun/AgentReviewInboxPanel.authority.test.ts`
- `src/ui/automation/agentRun/agentReviewInboxNavigation.ts`
- `src/ui/automation/agentRun/agentReviewInboxNavigation.test.ts`
- `src/automationRuntime/AutomationWorkspaceHost.tsx`
- `src/automationRuntime/AutomationWorkspaceHost.test.ts`

Documentation and user-visible record:

- `CHANGELOG.md` — one `[Unreleased]` entry.
- `docs/manual/ai-and-automation.md` — critic advisory/Jobs disclosure and no Put Back.
- `docs/manual/accessibility.md` — frame listbox, Guard keyboard, and phone peek behavior.

### 8.3 Orchestrator-owned prerequisite files — named but forbidden to CR8

The eight root-registration files in § 6.2 are orchestrator-owned and must land before the Guard integration. The orchestrator also owns replacing the two unresolved CR3/CR4 integration placeholders above with the exact paths after those specs land. CR8 may not proceed by grabbing those files early.

### 8.4 Negative list — CR8 must not touch

- `PLAN.md`, `.codex/README.md`, this file, any sibling `.codex/cr*.md`, `CLAUDE.md`, `AGENTS.md`, or `docs/adr/**`.
- `src/lib/automation/agent/agentEditCritic.ts`: codes, thresholds, descriptions, order, report shape, and scope sentence remain source authority. Calibration changes need their own approved evidence change.
- `src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx`, `AGENT_OUTCOME_ADVISORY_COPY`, outcome/history verdict copy, and `src/ui/automation/agentRun/run/runAwayDigest.ts` plus test.
- Provider transports/protocols, `agentProviderTurn.ts`, `agentRunProtocol.ts`, `agentOutcomeAssertion.ts`, `agentPolicyFeedback*`, repair modules, trust graduation, operation allowlists, taste ledgers, and command-manifest/parity files.
- CR1's proposal semantics, CR3's handle math/value authorship, CR4's Instant/restore/rolling-window/rewind semantics, and CR7's region/mask semantics except through their public landed contracts.
- CR9's Library-version output, rehearsal compositor, Cull source, Keep, Put Back, target restoration, or ledger prioritisation.
- Jobs ledger ordinal keys/indexes, `automationJobNeedsAttention` status semantics, existing outcome strings, export-count semantics, and report artifact grammar.
- Any asset, avatar, new icon dependency, speech API, provider call, or generic command-string path.

If an implementation requires a file on the negative list, stop and report the need; do not silently widen ownership.

## 9. Out of scope — with reasons

- **Free-form agent personality or first-person narration.** The dropped “Second Shooter” outran evidence and would mix local measurements with provider voice. CR8 permits only closed label/stance copy.
- **A critic-authored numeric counterproposal.** The model and critic never synthesize values. Only already-authored frames, shipped ids, and deterministic local maps may be auditioned.
- **Automatic Keep, Undo, repair, retry, re-scrub, trust graduation, job settlement, or Put Back.** ADR 0067 and the evaluator contract forbid turning advice into authority; CR9 owns Put Back.
- **Replacing `OutcomeVerdictBadge`, its labels, or its advisory sentence.** Those are a distinct expectation verdict and remain byte-identical.
- **Replacing Agent Run's away digest or truthful Jobs download-request summary.** They report different facts and are not made obsolete by critic evidence.
- **Regional critic evidence.** CR7 owns accepted regions/masks. V1 uses document scope to avoid implying mask authority.
- **New outcome metrics or provider-visible critic fields.** ADR 0067 explicitly leaves histogram/chroma diagnosis outside `AGENT_OUTCOME_METRICS`; widening belongs to ADR 0031.
- **Speech input/output.** “Speak” is visual copy; browser recognizers introduce undisclosed egress and synthesized speech would add a competing narration channel.
- **Durable persona choice or taste learning.** A critic label is presentation, not knowledge about the person; nothing writes the taste ledger.
- **Durable Review Inbox acknowledgement.** V1 `job-critic` is session-only. Durable resurfacing needs a job-level aggregate, acknowledgement codec, expiry/reset, migration, and separate owner decision.
- **Arbitrary old-build rollback after receipt writes.** The exact old item decoder rejects new keys. CR8 documents the reader-first rollout; arbitrary rollback requires a sidecar-store design outside this cut.
- **Threshold changes based on intuition.** Calibration uses real pointer/keyboard moves and a versioned labelled corpus; synthetic boundary tests alone do not author product thresholds.
- **A second preview slot, pointer arbiter, or live region.** CR1/CR3 own these shared mechanisms; duplication would create races and inaccessible announcements.

## 10. Acceptance criteria

Acceptance is behavioral and evidence-backed. A green build without the visible/authority cases below is not CR8 completion.

### 10.1 Prerequisite and contract acceptance

- CR1 provides one agent-agnostic preview slot, one named announcement channel, a real nonmodal phone peek state, and an exact clear/revoke contract.
- CR3 provides displayed-frame before/after inspection plus checkpoint diff, exact document/revision/generation/fingerprint, pointer activity, the bounded alternative frame set, and one checked commit callback.
- CR4 provides chip/history-frame identity and selection/rewind separation. A critic selection cannot call rewind.
- The orchestrator has minted the § 2 ADR amendment and registered `editor-coach-lazy` in the eight files from § 6.2.
- The implementation report names the exact landed CR3 and CR4 mount files; no placeholder ownership remains.

Expected negative outcome: if any prerequisite is absent or weaker, the dependent Cut A/B UI does not mount. Pure projection, suppression, and Jobs contract work may land, but CR8 is not called complete.

### 10.2 Shared projection and voice tests

Run:

```sh
npx vitest run \
  src/lib/automation/agent/agentEditCritic.test.ts \
  src/lib/automation/agent/review/agentCriticProjectionV1.test.ts \
  src/ui/automation/agentRun/workspace/criticVoiceCopy.test.ts \
  src/ui/automation/agentRun/workspace/CriticFrameVoices.test.tsx \
  --no-file-parallelism
```

Expected:

- all eight code keys have exactly one closed voice entry and no extra key;
- threshold − 1 / threshold / threshold + 1 is pinned for every code;
- clipping always precedes non-clipping; heterogeneous raw deltas do not override that rule;
- non-clipping is absent from the two-voice row until a non-null approved corpus version exists;
- no finding/unverifiable code is misclassified as clean;
- at most two rows render; stable source order breaks ties;
- every actionable row selects only a frame supplied by CR3/CR4 whose choice is a shipped id;
- no alternative means readable, non-actionable copy—not a synthesised value;
- the expanded taste-free lexicon remains green;
- production evaluator consumers exactly equal the reviewed dynamic-import allowlist, and each contains a literal dynamic import with no static value import.

### 10.3 Guard unit/component tests

Run:

```sh
npx vitest run \
  src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.test.ts \
  src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.test.ts \
  src/ui/canvas/editor-coach-lazy/editorGuardSuppressionStore.test.ts \
  src/ui/canvas/editor-coach-lazy/EditorGuardLine.test.tsx \
  src/ui/canvas/editor-coach-lazy/useEditorGuardController.test.tsx \
  src/lib/automation/agent/layer/agentAdjustmentExecution.test.ts \
  src/lib/automation/agent/run/agentMutationCheckpoint.test.ts \
  src/lib/history/historyVisuals.test.ts \
  --no-file-parallelism
```

Expected:

- opened-state seed, push, undo, redo, branch, coalesce, trim, clear, document replace, tab switch, late lazy load, abort, and missing-diff cases are pinned;
- cache identity follows `Command`, not reused numeric index;
- one committed command produces at most one Guard line;
- active pointer/gesture produces no readback or line; the newest still-current commit may inspect after the idle edge;
- highlight/shadow/WB mappings use only the three closed correction ids;
- a candidate that does not improve the implicated measurement, introduces clipping, has ambiguous white-balance direction, or drifts identity is diagnosis-only;
- hover/focus/first tap stage with zero History/revision change; Escape restores;
- handled Enter/Apply produces exactly one `add_adjustment` History row, revision +1, one commit witness, one active mutation checkpoint, and one ordinary Undo; double Enter produces no second mutation;
- editable/IME/repeat/modal/tool-owned input and provider-seat eligibility do nothing;
- malformed storage causes no offer and no write; suppression is unique, ≤3, seven-day, clearable, and contains no grant-shaped field;
- successful commit, Escape, source change, frame drift, history drift, close, clear, and document replacement synchronously revoke before callback.

### 10.4 Jobs contract/execution/persistence tests

Run:

```sh
npx vitest run \
  src/lib/automation/project/jobs/types.test.ts \
  src/lib/automation/project/jobs/database.test.ts \
  src/lib/automation/project/jobs/projectBatchExecutor.test.ts \
  src/lib/automation/project/jobs/coordinator.test.ts \
  src/lib/automation/recipe/runtime.test.ts \
  src/lib/automation/agent/review/agentReviewInbox.test.ts \
  src/lib/automation/agent/review/agentReviewInboxChannel.test.ts \
  src/ui/automation/jobs/automationJobCriticDigest.test.ts \
  src/ui/automation/jobs/AutomationJobCriticDisclosure.test.tsx \
  src/ui/automation/jobs/automationJobsViewModel.test.ts \
  src/ui/automation/jobs/AutomationJobsDialog.test.ts \
  src/ui/automation/jobs/automationJobNarration.test.ts \
  src/ui/automation/agentRun/AgentReviewInboxPanel.test.tsx \
  src/ui/automation/agentRun/AgentReviewInboxPanel.authority.test.ts \
  src/ui/automation/agentRun/agentReviewInboxNavigation.test.ts \
  --no-file-parallelism
```

Expected:

- exact decoder accepts legacy absence and valid empty/full receipts; rejects unknown keys/codes, duplicate/overlapping/out-of-order ids, >8 combined ids, non-integers, negative or >20,000 deltas, and any authority other than `none`;
- receipts are forbidden on pending/running/skipped/uncertain and atomically attached only to succeeded items;
- before/after/diff capture occurs inside the exact transient lease for both ordinary and adaptive project-batch targets; raw evidence does not persist;
- import/inspection/diff failure never blocks mutation/export/settlement; lease/fence loss still marks uncertain;
- export failure or uncertain settlement has no receipt; successful atomic settlement retains it;
- critic data never enters adaptive decision/verification, goal envelope, outcome grading, repair, trust, `automationJobNeedsAttention`, retry, or CR9 Put Back;
- listItems remains ordinal and the pure digest sorts a copy;
- summary categories sum to processed targets, skipped stays skipped, uncertainty wins its category, rows cap at eight, overflow/corruption are explicit, and raw bp units are not cross-code sorted;
- disclosure item reads are lazy and cached by job id/updatedAt; global Jobs/Hub hydration does not scan ledgers;
- current `Succeeded: … browser download requests initiated …` copy remains exact;
- `job-critic` is session-only, deduplicated by job/update, opens the exact Jobs record, clears for that session, and never claims waiting work or rehydrates authority.

### 10.5 Source, docs, import, and bundle pins

Run targeted source/doc gates for every changed path. `docs:source-pins` takes the changed **source** path whose static readers should be listed; it is not a “validate this spec” command. At minimum run:

```sh
npm run docs:source-pins -- src/lib/automation/agent/agentEditCritic.ts
npm run docs:source-pins -- src/lib/automation/project/jobs/types.ts
npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx
npm run docs:source-pins -- src/ui/automation/agentRun/workspace/copy.ts
npm run lint:imports
npm run docs:check
npm run ui:contract:check
npm run automation:artifacts:check
npm run agent:parity:check
npm run typecheck
npm run lint
```

Then perform the before/after bundle protocol from § 6 and run the registration tests:

```sh
npx vitest run \
  scripts/chunk-policy.test.ts \
  scripts/sw-build.test.ts \
  scripts/check-bundle-budget.test.ts \
  scripts/vite.config.chunk-policy.test.ts \
  --no-file-parallelism
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Expected: no lint warning/error, no type error, all spec source pins resolve, no copy/tailwind contract regression, evaluator in `agent-learn-lazy`, Guard in `editor-coach-lazy`, entry/boot/install-precache byte-identical, no forbidden static edge, no dead pin, and no unclassified JavaScript. A measured delta over 2 kB gzip is a stop/escalation, not a fence increase.

### 10.6 Browser/E2E pins

Extend only these existing specs, preserving their routing suffixes and canonical helpers:

- `tests/e2e/touch-agent-run.browser.spec.ts`: 375 × 812 peek, canvas operability, 44 px targets, first-tap audition, second-tap selection, explicit Apply, Escape/focus return, no swipe consent, no overflow.
- `tests/e2e/agent-run.browser.spec.ts`: frame voice selection, exact existing outcome/advisory copy, dynamic import unavailable, stale frame refusal, one native command, provider seats unchanged. Do not edit the CR4-owned canonical `prepareAndRunAgentGoal` migration except through CR4.
- `tests/e2e/automation-jobs.home-library.spec.ts`: in-transient receipt, lazy disclosure, eight-row pile, unsure-first order, legacy/corrupt copy, existing truthful outcome sentence, session-only `job-critic`, no Needs Attention/Put Back.
- `tests/e2e/ai-treatment.home-library.spec.ts`: retain the two existing Jobs outcome/download-request assertions if shared copy/render order moves.
- new `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts`: provider-free real pointer/keyboard movements and evidence export for the versioned calibration corpus; do not use store mutation as input.

Run the relevant project only after focused unit/component gates are green and no sibling lane is running a browser suite. Expected visual/manual checks: desktop and 375 × 812; mouse, keyboard, and coarse pointer; reduced motion; 200% zoom; evaluator chunk offline; pointer cancel/lost capture; document/tab switch; light/dark is not applicable because this is the fixed pro-dark product theme.

### 10.7 The one serial integration gate

After CR1 → CR3 → CR4 → CR8 are rebased and fast-forwarded, no concurrent test/build process exists, and the byte-measured tree is the exact tree to ship, the orchestrator runs serially:

```sh
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e:agent-run
```

Then run the relevant Home/Library Playwright project containing `automation-jobs.home-library.spec.ts` and `ai-treatment.home-library.spec.ts` once, serially. A focused green suite does not establish full integration; a full green suite does not waive byte, mutation, phone, or manual evidence.

## 11. Verification — the mutation script

The most load-bearing new invariant is **dynamic-only, advisory-only critic consumption**. It has two import/bundle arms and one authority arm. Perform the mutations in a clean disposable implementation worktree, never on a dirty user checkout.

### 11.1 Snapshot and restore discipline

Before mutation, record SHA-256 for every file to be touched:

```sh
shasum -a 256 \
  src/lib/automation/agent/agentEditCritic.test.ts \
  src/lib/automation/project/jobs/projectBatchExecutor.ts \
  scripts/sw-build.ts \
  scripts/sw-build.test.ts \
  > /tmp/cr8-mutation-before.sha256
```

Copy those files to a unique `mktemp -d` backup directory. After each mutation, restore the exact backup bytes, run `shasum -a 256 -c /tmp/cr8-mutation-before.sha256`, and require all entries `OK` before continuing. Finish with `git diff --check` and a diff limited to intended implementation files.

### 11.2 Arm A — source import boundary

Neutralise the reviewed dynamic edge in `projectBatchExecutor.ts`: replace its memoised literal `import('@/lib/automation/agent/agentEditCritic')` with a top-level runtime value import and call the imported evaluator. Do not alter the test.

Run:

```sh
npx vitest run src/lib/automation/agent/agentEditCritic.test.ts --no-file-parallelism
```

Required red: the exact production-consumer/import-form assertion names `projectBatchExecutor.ts` and reports a static runtime import (or missing literal dynamic import). If it stays green, the source guard is not load-bearing and CR8 cannot land.

Restore and verify SHA-256.

### 11.3 Arm B — precache/root boundary

Neutralise the second layer independently: remove `editor-coach-lazy/` from the on-demand/precache-exclusion mapping in `scripts/sw-build.ts`, leaving its test and all chunk/root lists unchanged.

Run:

```sh
npx vitest run \
  scripts/sw-build.test.ts \
  scripts/check-bundle-budget.test.ts \
  scripts/vite.config.chunk-policy.test.ts \
  --no-file-parallelism
```

Required red: at least the exact editor-coach on-demand/precache assertion fails. At serial integration, repeating Arm A followed by `npm run build && npx vite-node scripts/check-bundle-budget.ts` must also red the precached → on-demand static-import boundary if the mutated consumer is precached. The source guard and built-graph guard are independent; neither may be deleted because the other passed.

Restore and verify SHA-256.

### 11.4 Authority arm — findings must not change job state

In a focused Jobs fixture, mutate the critic-bearing success path so any `deltas.length > 0` calls or derives `automationJobNeedsAttention`, or changes the target sort order in the stored ledger. Do not alter tests.

Run:

```sh
npx vitest run \
  src/lib/automation/project/jobs/coordinator.test.ts \
  src/lib/automation/project/jobs/database.test.ts \
  src/lib/automation/agent/review/agentReviewInbox.test.ts \
  src/ui/automation/jobs/automationJobCriticDigest.test.ts \
  --no-file-parallelism
```

Required red: named tests prove success/status/ordinal storage is byte-equivalent for clean, finding, not-measured, and absent receipts; critic-bearing success does not enter Needs Attention; presentation sorting acts on a copy. Restore and verify SHA-256. If any mutation stays green, add the missing independent guard before implementation is accepted.

## 12. Risks / known failure modes

1. **Upstream contracts are absent today.** CR1/CR3/CR4 may land different shapes or files. Consuming stale imagined contracts would duplicate preview/gesture/commit authority; re-falsification and exact path assignment are mandatory.
2. **“Outside any run” has no current trustworthy local-planner fact.** Showing Guard globally could violate provider-seat byte identity; hiding it always misses the product moment. Fail closed pending owner decision.
3. **Correction candidates can worsen the photograph or merely move a metric.** Darken/brighten may introduce opposite clipping; grey-world balance is not prior-state restoration. Stage, re-inspect, disclose, and refuse when no improvement is proven.
4. **History index reuse can misbind evidence.** Branching, coalescing, trimming, and document replacement make index-only caches wrong. Command identity, predecessor binding, abort, and purge tests are load-bearing.
5. **Pointer ownership is fragmented in current source.** Canvas tools, compare divider, handle, touch, and pinch can race Guard readback. CR8 depends on one CR1/CR3 arbiter covering `pointerup`, `pointercancel`, `lostpointercapture`, unmount, and document switch.
6. **Checkpoint-diff capability is one-use and may be overwritten.** Jobs/Agent Run concurrency must be fenced by the existing automation lock or a dedicated capability instance; missing diff degrades only the two perceptual critics to not measured.
7. **Dynamic chunks may be unavailable offline before first use.** Frame voices/Guard must disappear or say not measured without blocking editing; Jobs still succeeds with all codes not measured.
8. **New-root cost likely exceeds 2 kB gzip.** The estimate is 4–7 kB. Root approval and real five-number measurement are prerequisites; no fence increase is allowed.
9. **Install-precache creep can hide in tiny Inbox copy.** A static import from Hub/Review Inbox into the digest/evaluator would violate both bytes and first-use data loading. The session notification carries only closed ids/copy.
10. **Heterogeneous bp fields invite false rankings.** Raw magnitudes must remain evidence, not a universal score. Projection tests pin class/normalised ordering.
11. **Critic language can sound like quality judgment or authority.** Closed clauses, one stance word, standing advisory copy, “not measured,” and the taste-free lexicon prevent “safe/pass/better” drift.
12. **Receipt rollout is not backward-readable.** The current exact decoder in an old tab rejects the new optional key. Use a reader-first/writer-second release; the reader release is the rollback floor. If arbitrary rollback is mandatory, stop for a sidecar-store design.
13. **Ledger reads can explode.** Jobs may retain hundreds of jobs with up to 10,000 items. Load one named job on disclosure and cache by update time; never aggregate every ledger in Hub hydration.
14. **A session Inbox row may be mistaken for durable review.** Copy says nothing is waiting; it clears on opening and does not rehydrate. Durable acknowledgement is a separate design.
15. **Calibration can overfit fixtures.** Require multiple image families/sessions, blinded labels, confusion matrices, confidence intervals, and dated corpus versions. Keep non-clipping bench-only until approved.
16. **Stale AT assumptions can add competing speech.** Current Canvas has five persistent live regions, and CR1 may consolidate them. CR8 targets the named channel, never a numeric count or a new node.
17. **Phone peek can remain visually small but semantically modal.** Tests must verify backdrop, inert/background isolation, focus trap, and canvas pointer behavior—not merely sheet height.
18. **`job-critic` can accidentally become execution pressure.** It must never set Needs Attention, block success, change retry/resume, or route to Cull/Put Back. Authority mutation tests guard this.

## 13. Report

The implementation lane's final message must contain, in this order:

1. `IMPLEMENTED: cr8-the-critics-speak` with commit SHA(s), exact merge base, and whether the ADR/root prerequisite commits were present.
2. `FILES:` every created/edited file grouped by frame voices, Guard, Jobs, Review Inbox, tests, docs; explicitly say no negative-list file changed.
3. `BEHAVIOR:` one paragraph each for desktop, 375 × 812, keyboard/screen reader, dynamic-import failure, and Jobs failure/legacy behavior.
4. `AUTHORITY:` evidence that provider seats/copy are byte-identical; every commit is one checked command/checkpoint/witness; critics never keep/revert/repair/retry/reorder/put-back; durable shapes carry no authority.
5. `TESTS:` exact commands and pass counts, e2e cases, browser/manual evidence, and the one serial integration result. Distinguish source/unit/build proof from real browser proof.
6. `BYTES:` quote the five gate values before → after and deltas; name `agent-learn-lazy` and `editor-coach-lazy`; say whether the >2 kB stop required approval.
7. `MUTATION:` Arm A, Arm B, and authority-arm red results plus successful SHA-256 restoration.
8. `DEVIATIONS:` every implementation deviation in the binding blockquote form, or `none`.
9. `BLOCKERS / OWNER CALLS:` unresolved decisions; do not call the lane complete while one gates enabled behavior.
10. `SIBLING NOTES:` exact CR3/CR4 interface consumption and exact CR9 receipt/ordering handoff.

Return this README row verbatim for the orchestrator:

```md
| [`cr8-the-critics-speak.md`](cr8-the-critics-speak.md) | CR8 — The Critics Speak: measured dissent on frames, Guard, and Jobs |
```

Return this 4-sentence PLAN paragraph with every placeholder replaced by evidence:

```md
CR8 <landed/partially landed/refused> the dynamic-import-only eight-critic projection on <exact CR3 frame surface> and <exact CR4 chip/history surface>, showing at most two clipping-first measured voices without synthesising a value or changing the existing outcome verdict. The editor Guard <status> through the `editor-coach-lazy` root, caches predecessor-bound evidence by command identity, and offers only staged corrections that improve the implicated measurement before one checked `add_adjustment` command. Jobs <status> the optional `AutomationJobCriticReceipt`, in-transient capture, unsure-first eight-row disclosure, and session-only `job-critic` notification; findings never changed settlement, ledger order, Needs Attention, or Put Back. Verification was <focused result>, <browser result>, and <serial integration result>; bundle movement was <five before-to-after values>, with <approval/refusal> for the measured >2 kB rule and remaining owner calls <list or none>.
```

## 14. Open questions for the owner

1. **Any later editor-wide Guard widening:** v1 binds “outside any run” to a retained, explicit, session-only `runSource === 'local-planner'` choice and hides Guard when that fact is absent. Does the owner want a later editor-wide local eligibility fact in every artifact? That widening is not required for CR8 and must not be inferred from missing provider configuration.
2. **ADR form:** approve the § 2 text as an ADR 0009 amendment, or require the orchestrator to mint it as 0070+ because ADR files are append-only policy history? The semantic text must remain narrow/count/revoke either way.
3. **Correction mapping:** approve the evidence-gated mappings highlight → `darken-subtle`, shadow → `brighten-subtle`, and white-balance vector → the opposite `warm-subtle`/`cool-subtle`, with diagnosis-only fallback. If “pull them back” or “neutralise” must guarantee restoration, current source cannot provide it; a new reversible recovery operator/preset is a separate design.
4. **Calibration acceptance:** approve or replace the proposed clipping FNR ≤ 2% / FPR ≤ 5% and non-clipping ≤ 10% targets, corpus minimums, and staged rollout. No non-clipping voice or Guard offer should be enabled before this decision.
5. **Jobs compatibility:** approve reader-first/writer-second rollout and the reader release as rollback floor. If arbitrary rollback to a pre-reader build is mandatory, CR8 must stop and redesign storage rather than write `criticReceipt` on existing items.
6. **Review Inbox lifetime:** approve the session-only `job-critic` notification. A durable row requires a job-level aggregate plus explicit durable acknowledgement and should be a separately owned follow-on.
7. **Bundle spend:** approve reserving `editor-coach-lazy` and the measured delta only after the implementation reports the five budgets. The current 4–7 kB gzip estimate is above the automatic 2 kB stop.
8. **Sibling contract/path ownership:** after CR3 and CR4 specs land, the orchestrator must name the exact two mount files and confirm their frame identity/inspection/selection/commit contracts satisfy § 3 before the implementation lane begins Cut A.
