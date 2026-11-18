# cr8-the-critics-speak — Measured dissent on the canvas

GIMPshop Web should volunteer where a proposed or completed edit moved the pixels into a known risk, in language short enough to read while looking at the photograph: two measured critics on a candidate frame, one quiet Guard offer after a hand edit, and an unsure-first Jobs digest after a batch. Critics cannot commit changes themselves. They may audition an already-authored frame or stage an evidence-gated local suggestion; only the operator's explicit commit gesture can apply it, and no critic may invent a number, resolve consent, keep or revert an edit, reorder a job ledger, or put a target back.

## Binding lane rules

These rules bind the implementation lane and override convenience, inferred scope, and stale line references.

1. **READ FIRST, in this order:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails, copy conventions, and verification); `PLAN.md` § Open work; `docs/agents/spec-authoring.md` in full; `.codex/north-star-canvas-reply.md` in full — its **§ 11 orchestrator decisions bind and override this spec wherever they disagree**; this spec in full; the landed `.codex/cr1-canvas-reply.md`, `.codex/cr2-numbers-are-our-job.md`, `.codex/cr3-the-handle.md`, `.codex/cr4-undo-is-the-consent.md`, `.codex/cr6-marks-on-the-photo.md`, `.codex/cr7-circle-it.md`, and `.codex/cr5-the-fan.md` in merge order; `.codex/cr9-do-this-to-the-rest.md` (it consumes this spec's job types and decoder); `.codex/ax33-touch-review.md` § 3.5; `docs/agents/bundle-audit.md` § 5; ADRs 0009, 0034, 0042, 0058, 0065, 0066, 0067, and the orchestrator-minted **ADR 0074**. Then re-read every current source and test path named in § 1 before editing.
2. **Do not edit planning authority.** The implementation lane must not edit `PLAN.md`, `.codex/README.md`, this spec, any sibling spec, or any ADR. It returns the README row and the PLAN paragraph from § 13 to the orchestrator. The orchestrator alone mints the ADR amendment and reserves the new lazy root.
3. **Ownership is absolute.** Edit or create only the files positively listed in § 8, after every prerequisite owner has landed. Do not opportunistically reorganise `CanvasView.tsx`, `editorStore.ts`, Jobs, Review Inbox, or Agent Run. If a landed sibling uses a different integration file, stop, append the required planning-deviation text in the implementation report, and ask the orchestrator to revise ownership before touching it.
4. **Spec then falsify.** Treat every `file:line` here as a hypothesis dated 2026-09-03. Re-read it against the implementation checkout. When source disagrees, record this exact form in the implementation report before designing around the truth:

   > **DEVIATION (implementation, <date>): <assumption>; current source is <fact at file:line>; implementation therefore <decision>.**

   Never silently preserve a stale premise.
5. **Rebase and merge order are part of correctness.** CR8 lands **after CR7 and CR5a and before CR9**, in three sub-lanes (§ 8.0): `cr8a` (shared projection + frame voices), `cr8b` (Jobs receipt + digest), `cr8c` (Guard root). Rebase onto the train in order — CR1, CR2, CR3a/CR3b, CR4 Half B, CR4 Half A, the orchestrator RENAME LANE, CR6, CR7, CR5a — then start. Because the rename lane precedes CR8, **this spec calls the new e2e helper names** (`prepareAndRunProviderGoal`, `runInstantLocalGoal`), never the retired `prepareAndRunAgentGoal`. The frame half may not begin until CR1's frame-group host and CR3/CR4's frame identity, measurement, selection, revocation, and commit contracts exist in source. CR9 consumes the final CR8 receipt, decoder, and ordering contract; CR8 never takes CR9's version, Cull, Keep, or Put Back ownership.

   > **REVISION (review, 2026-09-03): merge order restated from north-star § 11 item 10.** The first draft rebased onto CR1/CR3/CR4 only and told the lane to leave `prepareAndRunAgentGoal` alone. The train places CR8 after the orchestrator rename lane and after CR6, CR7 and CR5a, and splits it into 8a/8b/8c.
6. **The critic evaluator is dynamic-import-only.** `src/lib/automation/agent/agentEditCritic.ts` stays pinned to `agent-learn-lazy`. Every production consumer must use a literal `await import('@/lib/automation/agent/agentEditCritic')` (or an equivalent memoised promise containing that literal). A static value import from the boot, Canvas, editor-coach, Jobs, Hub, or Review Inbox graph is a stop condition because it repeats AX30's M8 failure. `import type` is allowed only when the emitted JavaScript is proven empty.
7. **One preview arbiter, one gesture owner, one announcement channel.** Consume CR1's agent-agnostic canvas slot, CR3's displayed-frame evidence, CR4's chip/history contract, CR1/CR3's pointer-activity signal, and CR1's accessibility announcement channel. Do not add a fourth Canvas preview ref, a document/window keyboard listener, or another `aria-live` node.
8. **Critics advise; operators resolve.** A finding can select or audition an existing frame id, an existing shipped scale, or a candidate compiled from the shipped auto-enhance math. It cannot create a value, call Keep, Undo, repair, retry, trust graduation, finish a job, or Put Back. Hover, focus, frame arrival, cache completion, speech, swipe, and pointer release never resolve a decision. For an actionable frame or Guard candidate, click, Enter/Space, the second touch on the same still-current target, and the visible **Approve** button are equivalent explicit commit gestures through the same checked callback. CR4 history critics are the exception: activation selects a history preview only; Rewind remains CR4's separate action.

   The second touch is the **tap twin** north-star § 7 (`.codex/north-star-canvas-reply.md:200-201`: "tap once = audition, tap again = commit") sanctions for every hover this program adds; it is a labelled, still-current, revalidated target press, which is the narrow reading AX33 § 3.5 permits — no swipe, fling, drag, or long press resolves anything. CR8 does not edit `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts`; the lane hands its two new review surfaces (the Guard composite and the `Frame suggestions` region) to the orchestrator integration lane that owns the exhaustive AX33 scan list (north-star § 11 item 11).

   > **REVISION (review, 2026-09-03): the touch contract is stated once, as the tap twin.** The first draft made a second touch a commit here and in § 4 but a selection-only gesture in § 2.1's constraint-12 row, and § 10.6 pinned the weaker reading. § 2.1 and § 10.6 now match this rule, and AX33 § 3.5 is cited rather than left implicit.
9. **Guard corrections are evidence-gated, not promised fixes.** The two closed candidate mappings in § 3.5 are deterministic suggestions compiled from the shipped auto-enhance math. Stage and re-inspect them. If the implicated metric does not improve, another clipping critic appears, evidence is missing, the frame drifts, or any mutation proof is unavailable, show diagnosis only and refuse the shortcut. Do not label Auto Contrast or Auto White Balance as a guaranteed restoration, and never offer a candidate for a critic code § 3.5 leaves diagnosis-only.
10. **Targeted verification first.** Run the named unit/component tests and source guards while implementing. Measure bundle budgets before and after. The one full `npm run verify` belongs to the serial integration gate after all CR lanes are rebased; never run concurrent heavy suites. Do not run a billed live-provider suite for this local feature.

## 1. Evidence

### 1.1 The requested moment is a synthesis of four judged proposals, narrowed by their judges

The current program assigns CR8 dynamic-only critic wiring on handle and chip frames, an editor Guard lazy root with history-cached inspection, and a Jobs critic receipt/digest (`.codex/north-star-canvas-reply.md:193`). It explicitly keeps critics advisory, requires shipped or human-authored values, and requires new surfaces to live behind exact lazy roots (`.codex/north-star-canvas-reply.md:109-147`). Phone, keyboard, byte, parity, and E2E obligations are program-wide (`.codex/north-star-canvas-reply.md:196-218`). The orchestrator's post-review decisions (`:244-315`) bind over both.

> **REVISION (review, 2026-09-03): north-star citations repointed.** The lane read the north-star at `1d0926f3`; commit `ffc3041f` reconciled it and moved § 6/§ 7 down. The three ranges above now resolve to the sections they name in the tree the implementation lane will read.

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

### 1.5 The sibling specs exist; the sibling code does not

All nine CR specs are now committed, so the mount is no longer a guess: CR1 creates `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx` as the single on-canvas chip + listbox host, with listbox id `agent-canvas-reply-frames`, listbox label `Canvas preview frames`, and an explicit invitation for siblings to add frames to that closed presentation model without changing its button/listbox semantics (`.codex/cr1-canvas-reply.md:478-491`). North-star § 11 item 2 makes that host a **composition contract**: callers register frame groups (a label plus an ordered list of frame descriptors `{ id, label, thumbnailUrl?, onAudition, onCommit }`) and the host renders them as option groups in its one listbox. CR3's rail frames and CR4's filmstrip frames both arrive there. **No sibling code has landed yet**, so every shape in § 3 is still a contract to falsify, not source.

The only current candidate-frame implementation is Compare Options: `PROPOSAL_PREVIEWABLE_FAMILIES` at `src/automationRuntime/proposalPreviewCoordinator.ts:56` and fixed scales `[50, 100, 150]` at `:233-243`; each entry carries exact proposal/request/revision/fingerprint data at `:245-328`. Canvas already has mutually exclusive Look/effect-solo/blend previews (`src/ui/canvas/CanvasView.tsx:1548-1708`, speculative render at `:2118-2143`), but no generic CR1 slot and no CR3 displayed-frame receipt.

> **DEVIATION (planning, 2026-09-03):** The north-star describes CR3 handle frames, CR4 chip frames, and CR1's slot as dependencies, not current source. They are absent on this branch. CR8 specifies the exact consumer contract in § 3, blocks frame implementation until the sibling code lands, and does not recreate their preview, selection, or commit semantics.

> **REVISION (review, 2026-09-03): one mount, not two.** North-star § 11 item 2 collapses this spec's two "exact mount paths" into CR1's single frame-group host. § 3.2/§ 3.3 are rewritten around "whichever single frame the host currently displays", and § 8.2's unauthorised placeholder is replaced with that one path.

### 1.6 A safe Guard cache is command-identity keyed, not index keyed

The store exposes an exact post-push `HistoryThumbnailCaptureTarget` with document, entry index, key, and revision at `src/state/editorStore.ts:472-478`; it creates/publishes that target after command publication at `:1087-1103`, `:1602-1613`, and `:1722-1724`. Canvas consumes the current target after render and idle at `src/ui/canvas/CanvasView.tsx:4225-4287`.

However, history indices derive from current stack length; new commands clear redo, coalescing replaces the top command, and trimming removes old commands (`src/state/history.ts:237-334`, `:442-448`, `:641-666`). The existing visual-history code states the invariant directly: command identity survives undo/redo, while index does not survive branching (`src/lib/history/historyVisuals.ts:211-223`).

> **DEVIATION (planning, 2026-09-03):** The raw material says “cached per history index at the `historyRecipeMintWitness` commit site.” The witness is not a universal post-commit observation hook, and a numeric index is unstable. CR8 listens at the existing post-render history-target seam, keys evidence by document session plus command object identity, retains `entryIndex` only as presentation metadata, and handles branch/coalesce/trim explicitly.

### 1.7 The Guard candidates are the shipped auto-enhance maps — and a shipped plan preset is not available to them

The repository ships deterministic `autoLevelsMap` (`src/lib/autoEnhance.ts:62`), `autoContrastMap` (`:78`), and `autoWhiteBalanceGains` (`:84`). Auto Levels stretches per-channel endpoints; Auto Contrast stretches luminance; Auto White Balance is a clamped grey-world neutraliser. The editor exposes them as ordinary reviewed-local commands at `src/state/editorStore.ts:4285-4313` and pins them at `src/lib/automation/recipe/editorCommandCatalogPin.ts:148-150`. That path captures an active-layer histogram (`editorStore.ts:2013`) and appends one `levels` or `channel-mixer` node to that layer through `appendConfiguredNode` (`:1979-2003`, `:2005-2033`); it carries no agent mutation checkpoint or commit witness, and provider `add_adjustment` excludes those map-shaped nodes (`src/lib/automation/agent/agentAdjustment.ts:9-15`).

The four shipped plan presets `brighten-subtle`, `darken-subtle`, `warm-subtle` and `cool-subtle` exist (`src/lib/automation/agent/plan/agentPlanPresets.ts:143`, `:171`, `:186`, `:199`) but **CR8 may not execute one**. ADR 0034 § 4 confines a preset-born value to the ADR 0021 approved-plan channel (`docs/adr/0034-shipped-preset-plan-steps.md:107-118`), north-star § 5 row 1 admits exactly three value channels — typed, a shipped preset *selected by the operator's words* and shown before commit, or a handle release under the 0069 gesture ADR — and north-star § 3's auto-fix row (`:103`) says findings bind to the auto-enhance maps “through a human-activated exact adapter over the shipped math; **no recipe action, plan preset, provider tool or parity re-tier**”. A preset chosen by a *measurement*, outside any plan or run, is none of the three channels.

Neither remaining map is an inverse operator. Endpoint and luminance stretches generally *add* clipping rather than remove it, so introduced-clipping codes get no candidate at all in v1. The white-balance **report** records maximum axis movement without retaining the sign/axis (`agentEditCritic.ts:210-224`), but the before/after inspection pair still carries both red/green and blue/green axes, so the compiler can require a real chromatic drift before offering the grey-world neutraliser and refuse an orthogonal or tint-only vector. CR8 therefore maps `white-balance-drifted` → Auto White Balance and `zone-contrast-collapsed` → Auto Contrast, offers either only after a staged re-inspection proves the implicated finding improved with no new clipping finding, and leaves every other code diagnosis-only.

> **REVISION (review, 2026-09-03): the Guard candidate vocabulary is the shipped auto-enhance math, not shipped plan presets.** The first draft staged `darken-subtle` / `brighten-subtle` / `warm-subtle` / `cool-subtle` while § 2.2 claimed “no new renegotiation row” and § 7 claimed no parity contact. Executing a preset outside ADR 0034 § 4's approved-plan channel is a renegotiation this spec is not scheduled to draft (north-star § 11 item 9 mints exactly one ADR for CR8), so the candidates are now compiled from `autoContrastMap` / `autoWhiteBalanceGains`, which is the channel north-star `:103` already prescribes. § 2.2's “deterministic pixel-derived auto-enhance params” row and § 3.5 now describe the same value source.

> **CONFIRMED (review, 2026-09-03):** the north-star's own auto-fix row now records the tiering correction this lane made — the maps ship as editor/store commands tiered `reviewed-local` (`src/lib/automation/agent/agentCommandParityDecisions.ts:481-485`) and are absent from the closed photo-action recipe vocabulary (`src/lib/automation/recipe/recipeTypes.ts:59-85`), “corrected 2026-09-03 by cr6/cr8”. No deviation remains to record. CR8 widens neither provider nor recipe authority.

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

The exact strings sit at `OutcomeVerdictBadge.tsx:125` (`Matched expectation`), `:128` (`Not verifiable`), and `:145` (the advisory paragraph). They are pinned by `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:1738-1740` (the pass/fail label table) and `:1794-1810` (`Not verifiable`), and by `tests/e2e/agent-run.browser.spec.ts:4903-4913` (the label table) and `:4963` (`AGENT_OUTCOME_ADVISORY_COPY`), plus related History tests. Individual critic absence already says “not measured” in `agentEditCritic.ts:392-418`.

> **REVISION (review, 2026-09-03): outcome-copy pins corrected.** The first draft cited `OutcomeVerdictBadge.tsx:125` for `Not verifiable` (that line is `Matched expectation`) and cited two test ranges that pin only the pass/fail labels. The retention argument below is unchanged; its evidence now points at the lines that hold the strings.

**Current-copy replacement inventory: none.** CR8 adds new copy constants and sibling projections. It does not replace any current source string. The four raw-material deletion candidates are quoted in §§ 1.9–1.10, with their owning tests, and explicitly retained.

> **DEVIATION (planning, 2026-09-03):** The raw material says to remove `Not verifiable` and move the advisory sentence. ADR 0067 and the lane brief require `OutcomeVerdictBadge.tsx:128` and `:145` to remain verbatim. CR8 reserves “Not verifiable” for outcome expectations, says “not measured” for critic evidence, and adds critic presentation as a sibling without moving or rewriting the existing badge.

### 1.11 Review Inbox currently means a decision is waiting

The Review Inbox used a closed set of sources and destinations. The Jobs row projected canonical
`automationJobNeedsAttention` records, and navigation opened Jobs or Agent Run.
[Sources and destinations](https://github.com/josenunezwork/Photo-Editor/blob/a1a77e10d1f3a2247ab4322b11822939b81f9e78/src/lib/automation/agent/review/agentReviewInbox.ts#L9-L34) ·
[Jobs row](https://github.com/josenunezwork/Photo-Editor/blob/a1a77e10d1f3a2247ab4322b11822939b81f9e78/src/ui/automation/agentRun/AgentReviewInboxPanel.tsx#L51-L113) ·
[Navigation](https://github.com/josenunezwork/Photo-Editor/blob/a1a77e10d1f3a2247ab4322b11822939b81f9e78/src/ui/automation/agentRun/agentReviewInboxNavigation.ts#L7-L21)

A succeeded target with an advisory critic finding is not in Needs Attention, and an always-derived durable `job-critic` row would resurface forever without acknowledgement state.

CR8 therefore introduces `job-critic` only as a session notification emitted when a live job completes or when its critic digest is explicitly loaded. Opening the named job consumes that session row. The durable Jobs detail retains the digest; the Review Inbox does not scan every item ledger at boot and does not pretend a decision is blocking.

> **DEVIATION (planning, 2026-09-03):** The brief asks for a `job-critic` Review Inbox source without defining acknowledgement or aggregation. Current Inbox semantics are waiting-work semantics. CR8 supplies a session-only, non-blocking source with no boot scan; a durable resurfacing row is refused until a later spec adds an aggregate and explicit acknowledgement lifecycle.

### 1.12 Phone and screen-reader prerequisites are not current source

Below 900 px, current state has a full-height modal sheet, not CR1's peek: the breakpoint constant `AGENT_WORKSPACE_NARROW_MAX_WIDTH = 899` at `src/lib/shell/agentWorkspaceLayout.ts:39`, then `src/ui/layout/AppShell.tsx:441`, `:634`, `:734-776`, and `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511`, `:583-615`, `:740-766`. The 375 × 812 behavior is pinned at `tests/e2e/touch-agent-run.browser.spec.ts:368`, `:402-413`.

Canvas has **five** persistent polite live regions — guide, effect comparison, Look preview, effect solo, and history scrub (`src/ui/canvas/CanvasView.tsx:7016-7037`) — matching north-star § 7's corrected count (`.codex/north-star-canvas-reply.md:206-208`). CR8 adds none and consumes the single CR1-owned preview announcement channel, which CR1 generalises out of the look-preview node at `CanvasView.tsx:7026-7031` (`.codex/cr1-canvas-reply.md:468-472`). Loading-only regions also exist at `:7351` and `:7453`. Useful keyboard patterns already ship: proposal radios (`src/ui/automation/agentRun/AgentCandidateContactSheet.tsx:86`, inputs at `:92`), the diff slider (`AgentDiffViewer.tsx:302`), replay frame roving focus (`AgentRunReplayDialog.tsx:304`, `:326-369`), a custom listbox (`src/ui/panels/FontBrowser.tsx:200`, options at `:243`), and global keymap yielding inside listboxes (`src/lib/shell/keymap.ts:367`).

> **REVISION (review, 2026-09-03): the four-live-regions deviation is deleted and three pins are repointed.** The north-star already says five, so there was nothing to deviate from. `agentWorkspaceLayout.ts:33` is a mid-comment line, `AgentCandidateContactSheet.tsx:217` is a fieldset above the radio pattern, and `FontBrowser.tsx:195` is the wrapper above the listbox; § 5.1 must copy patterns from the lines that actually carry `role="radiogroup"`, `role="listbox"` and `role="option"`.

### 1.13 The new Guard root requires an orchestrator registration transaction

`docs/agents/bundle-audit.md:77-125` requires before/after measurement, root choice by fetcher, dynamic edges from precached code, exact source pins, and escalation above 2 kB gzip. No `editor-coach` root exists yet. The four registration sources named by the contract are `scripts/chunk-policy.ts`, `vite.config.ts`, `scripts/sw-build.ts`, and `scripts/check-bundle-budget.ts`.

The current tree has three generic registration tests: `scripts/chunk-policy.test.ts:243-293`, `scripts/sw-build.test.ts:156-176`, `:236-238`, `:321`, and `scripts/check-bundle-budget.test.ts:832-892`. `scripts/vite.config.chunk-policy.test.ts` is the fourth, and its subject is narrower than the first draft claimed: **source-pin existence is already covered**, because `scripts/check-bundle-budget.ts:6` imports `MANUAL_CHUNK_SOURCE_PINS` from `vite.config.ts`, exports `evaluateSourcePathPinExistence` at `:546`, and `scripts/check-bundle-budget.test.ts:46-95` already asserts every real pin resolves on disk. The genuinely untested surface is the `manualChunks` chunk-name → emitted-root mapping: no test file imports `vite.config`.

> **CONFIRMED (review, 2026-09-03):** north-star § 4 constraint 9 already reads "the **three** existing registration tests, plus a new fourth test for the Vite manual-chunk map that cr5/cr6/cr8 found missing" (`.codex/north-star-canvas-reply.md:136-139`), and § 11 item 8 names `scripts/vite.config.chunk-policy.test.ts` and reserves `editor-coach`. The first draft recorded a DEVIATION against a "four tests" claim the program document does not make, and pinned it to a range (`:127-133`) that does not contain the sentence. Deleted; § 6.2 now scopes the new test to the chunk-name → emitted-root mapping only.

### 1.14 What was actually measured in this planning lane

- Exactly 8 critic codes, 5 inspection groups, and an 18,607-byte raw evaluator module were confirmed.
- **Seven of eight thresholds are exported; the eighth cannot be derived by an importer.** `TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER = 3` is exported at `agentEditCritic.ts:133`, but the bin span it must be multiplied by, `LUMINANCE_HISTOGRAM_BIN_SPAN_BP = 625`, is declared without `export` at `:136`. 1,875 bp is a derived product, not a shipped constant (review, 2026-09-03).
- **A run-less checked commit is buildable from shipped primitives.** `executeExactAgentDocumentCommand` (`src/lib/automation/agent/execution/agentExactStoreCommand.ts:237`) takes an expected document, a label and a pure `build`, verifies publication with `isExactAgentCommitWitnessV1` (`agentCommitWitness.ts:11`), and hands the caller the exact before/after/published documents and history through `onExactPublication`; `captureAgentMutationCheckpoint` (`agentMutationCheckpoint.ts:119`) consumes exactly that. All three are run-agnostic — no `runId`, and every fence option is optional. `executeAgentAddAdjustmentV1` (`agentAdjustmentExecution.ts:158`) is **not** usable for Guard: it admits only `AGENT_ADJUSTMENT_OPS_V1` (`agentAdjustment.ts:9-15`), which excludes the map-shaped `levels` and `channel-mixer` nodes the auto-enhance math produces (review, 2026-09-03).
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
| 2. One native undo + checkpoint + witness | Guard may commit one staged correction | **Cut A** calls the inherited CR1/CR3/CR4 checked exact-frame commit callback and adds no commit path of its own. **Cut B** has no sibling coordinator, because a Guard correction follows a *hand edit outside any run*: it uses CR8's own `editorGuardCommit.ts` (§ 8.1), a thin local wrapper over `executeExactAgentDocumentCommand` (`agentExactStoreCommand.ts:237`) whose `build` returns the exact staged node, with `captureAgentMutationCheckpoint` (`agentMutationCheckpoint.ts:119`) taken in `onExactPublication` and the publication proven by `isExactAgentCommitWitnessV1` (`agentCommitWitness.ts:11`). Neither cut calls a Zustand mutation, an editor auto-enhance action, or `executeAgentAddAdjustmentV1` directly. One History command, one checkpoint, one witness, one native Undo row. Failure after publication uses the existing uncertain-mutation state; no retry prompt. |
| 3. Model never authors a number | Voices and correction selection | Finding numbers come only from local inspection. A tap selects an existing CR3 scale, an existing CR3/CR4 frame, or a candidate whose params are computed by the shipped auto-enhance math from a locally captured histogram and displayed before commit. **No shipped plan preset id executes** (§ 1.7). No model/provider string or critic prose is parsed into a value. All committed values re-enter the existing clamps and the fingerprint check. |
| 4. Restore point before autonomy | No direct bend | CR8 adds no autonomous posture. A critic never invokes CR4 Instant or substitutes for its restore-point proof. |
| 5. No durable authority | Jobs receipt and Guard suppression persist | Both shapes contain or imply only `executionAuthority: 'none'`. Receipt data cannot rehydrate a choice. Suppression can only withhold one local offer and expires; it cannot grant, accept, arm, keep, or commit. |
| 6. Human owns regions/masks | No contact | CR8 evaluates document-scope frames only in v1. It neither receives nor transmits masks. CR7 owns regional semantics. |
| 7. Critics/verdicts/predictions advise | Central | No keep, revert, re-scrub, repair, retry, policy, trust, settlement, or Put Back branch reads critic output. A tap changes only the currently previewed/selected existing frame. |
| 8. No browser speech | Direct refusal | “Speak” is visual product language only. No recognizer, microphone, dictation API, or speech egress is added. |
| 9. Bundle gates | Direct | Evaluator edges are dynamic into existing `agent-learn-lazy`. Guard enters the new `editor-coach` root (emitted `editor-coach-lazy/`) through a first-use dynamic import. Per north-star § 4.9 as corrected 2026-09-03: **every fence stays green, the boot shape guard and precache root set are unchanged, and the eager delta from the `CanvasView.tsx` / `editorStore.ts` edits is measured and stated**, escalating for orchestrator review above bundle-audit § 5's 2 kB gzip threshold. That eager delta must not be dead code — the Guard loader mounts in this lane (AGENTS.md dormant-code rule). |
| 10. ADR 0068 | Direct | New behavior lives in focused additive modules. No extraction is justified by `CanvasView.tsx` or `editorStore.ts` line count, and no unrelated large-file reorganisation occurs. |
| 11. ADR 0066 narrow/count/revoke | Direct | An existing choice is narrowed to one exact displayed frame, counted as one explicit selection/commit gesture, and revoked on every identity or lifecycle change listed in § 3. Nothing ambient deletes a decision. |
| 12. No ambient gesture resolves | Direct | Hover/focus only auditions. First touch auditions. **A second touch on the same still-current target is one explicit commit gesture through the same checked callback as click, Enter/Space and the visible Approve button** — the tap twin north-star § 7 (`:200-201`) sanctions, which is the narrow reading AX33 § 3.5 permits for a labelled, revalidated target. Swipe, fling, drag, long press, pointer release, frame arrival, cache hydration and speech never consent or commit. A drifted or replaced target starts again at audition. |

> **REVISION (review, 2026-09-03): constraint-12 row rewritten to the tap twin.** It previously said a second touch "selects an existing frame, not an edit", contradicting binding rule 8, § 4 and § 10.6. One reading now stands across the spec.

### 2.2 North-star § 5 renegotiation rows

CR8 introduces no new renegotiation row, and § 1.7's correction is what makes that claim true: a critic-selected shipped plan preset would have been a fourth value channel, so the Guard candidates were moved onto the auto-enhance adapter north-star § 3 already prescribes. CR8 consumes the following rows without widening them:

| § 5 row | CR8 posture |
|---|---|
| Value authorship | The only executable values are typed values inherited from an already-authored frame, a shipped scale id CR3 already admits, a human handle release already admitted by CR3, or deterministic pixel-derived auto-enhance params computed by the shipped math and shown before commit. A shipped **plan preset id is not among them** (§ 1.7): ADR 0034 § 4's approved-plan channel is untouched and none of north-star § 5 row 1's three channels is widened. Critic text is never a value channel. |
| Keyless consent | CR8 neither removes nor recreates consent. CR4 owns the keyless ask-as-consent bend; provider seats remain unchanged. |
| Instant posture | A finding cannot mint, extend, spend, or revoke the session allowlist. Guard uses the current posture's checked commit callback; it does not bypass it. |
| Rolling window | Evaluation consumes zero authority units. A Guard commit, if admitted by CR4, is counted exactly like the underlying native edit; the critic does not reset or extend the window. |
| Spatial adjustment | Untouched. V1 critic evidence is document scope; CR7 owns accepted-region behavior. |
| Counted batch grant | A Jobs receipt is retrospective evidence only. It cannot mint or spend the canary grant and cannot substitute for CR9's Library-version prerequisite. |
| Taste ledger | CR8 writes no taste row and never reorders by learned preference. Persona selection is session presentation, not a fact about the person. |

### 2.3 Existing ADR boundary

ADR 0067 separates an exact local record from its advisory verdict and forbids verdicts from approving, keeping, undoing, repairing, or granting (`docs/adr/0067-numeric-verification-evidence.md:68-105`). ADR 0058 requires durable non-authority records to make that property type-level (`docs/adr/0058-agent-assignment-record.md:58-79`). ADR 0065 permits durable track records to make an offer visible but never a grant live, with explicit expiry/revocation (`docs/adr/0065-durable-trust-graduation.md:52-83`). ADR 0066 requires narrow/count/revoke and forbids silent deletion (`docs/adr/0066-centaur-turn-human-step.md:72-115`). ADR 0042 allows closed local preference facts but rejects synthesised free text about the person (`docs/adr/0042-brand-kit-and-reference-board-assets.md:43-55`).

> **DEVIATION (planning, 2026-09-03):** The raw brief calls ADR 0009 a “no-persona doctrine.” ADR 0009 contains no literal persona ban; it governs bounded model narration, closed local status, provider correlation, feedback consent, and receipt exclusion (`docs/adr/0009-legible-agent-runs.md:20-55`, `:136-157`). Because CR8 deliberately adds named local voices adjacent to that narration boundary, the orchestrator mints the narrow clarification below.

### ADR draft — ADR 0074

North-star § 5 and § 11 item 9 assign CR8 exactly one ADR: **0074, “Critic voices as closed local copy, clarifying ADR 0009's narration boundary.”** It is a **new ADR**, not an amendment to ADR 0009; the orchestrator appends only a one-line pointer to ADR 0009 and mints the text below as `docs/adr/0074-*.md`. CR8 drafts no second ADR. It grants no mutation authority.

> **REVISION (review, 2026-09-03): the ADR number and form are settled, not open.** The first draft asked for an ADR 0009 amendment "or a 0070+ clarification" in three places and closed with "a new authority ADR numbered 0070 or later" — the exact collision the north-star's schedule resolved (0070 belongs to CR4). The number is 0074, the form is a new ADR, and the closing escape clause names no number at all. § 14's question 2 is reduced accordingly.

```md
# ADR 0074 — Critic voices as closed local copy

Clarifies the narration boundary drawn by ADR 0009. It permits one local
presentation exception beside, but never inside, bounded model narration:
a repository-authored critic voice table over the eight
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
one shipped scale, or one candidate compiled from the shipped auto-enhance math. One
explicit Approve gesture — click, Enter/Space, the visible Approve control, or a second touch
on the same still-current target — may then commit the exact displayed correction
through the ordinary checked one-command path. Hover,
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
keyed by a closed critic code, and suppression-only: it can hide one Guard line and any
offer attached to it, but cannot hide the underlying History record, select a value,
grant a command, or revive state after expiry. The operator can clear it, and Erase Local Data removes it through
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
covered. It requires a new authority ADR.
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

`AgentCriticCalibrationStateV1` has exactly one owner: new `src/lib/automation/agent/review/agentCriticCalibrationV1.ts` (§ 8.1), a frozen build-time constant with no runtime read, no storage, no config file, and no provider input. Its shipped v1 value is:

```ts
export const AGENT_CRITIC_CALIBRATION_V1: AgentCriticCalibrationStateV1 = Object.freeze({
  clipping: 'approved',
  nonClipping: 'bench-only',
  corpusVersion: null,
});

/** Guard candidate offers are enabled only by a dated, owner-approved corpus. */
export const AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1 = false;
/** Minimum measured chromatic vector before the grey-world candidate may be offered. */
export const GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP = 250;
/** Minimum proven decrease in the implicated magnitude before an offer is actionable. */
export const GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP = 100;
```

A later approved corpus changes exposure by editing this one module — set `nonClipping: 'approved'`, set `corpusVersion` to the dated corpus id, flip `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1` — in a one-line commit, never at runtime. Both floors carry § 3.11's threshold − 1 / threshold / threshold + 1 test obligation and are chosen to match shipped triggers: the directional floor equals `WHITE_BALANCE_DRIFT_TRIGGER_BP` (`agentEditCritic.ts:120`), so the compiler never claims a direction the evaluator would not call a drift, and the improvement floor equals the clipping trigger (`:115`), the smallest movement any critic in this tree calls real. Both are proposals for the owner (§ 14 question 4), not policy this lane assumes.

> **REVISION (review, 2026-09-03): the calibration gate now has an owner, a shipped value and numbers.** The first draft declared `AgentCriticCalibrationStateV1` and then used it to decide whether six of eight voices and every Guard offer render, while no module created it and the two "calibrated floors" had no values or source. Nothing that decides visibility may be left to the implementer to invent.

Projection rules:

1. Findings only; `unverifiable` never becomes clean and never receives a persona stance.
2. `highlight-clipping-introduced` and `shadow-clipping-introduced` sort before every other code.
3. Non-clipping findings are display-eligible only when `nonClipping === 'approved'`; before then they remain available in the expanded measurement detail and Jobs receipt but not in the two-voice frame row.
4. The consumer constructs `thresholdBpByCode` from the constants on the literal dynamically imported module. For an ordinary threshold, `salienceBp = clamp(round(10_000 * max(0, magnitudeBp - thresholdBp) / thresholdBp), 0, 10_000)`. For `perceptual-change-negligible`, reverse the distance with the same shape: `salienceBp = clamp(round(10_000 * max(0, PERCEPTUAL_NEGLIGIBLE_CEILING_BP - magnitudeBp) / PERCEPTUAL_NEGLIGIBLE_CEILING_BP), 0, 10_000)`. The formula is presentation-only; no threshold copy lives outside the dynamically loaded authority module.

   **Tone banding is the one code whose threshold no importer can build today.** `TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER = 3` is exported (`agentEditCritic.ts:133`), but its bin span `LUMINANCE_HISTOGRAM_BIN_SPAN_BP = 625` is module-private (`:136`), so 1,875 bp is a **derived product, not a shipped constant**, and hard-coding either factor in `agentCriticProjectionV1.ts` would break this same rule. The resolution is the single narrow edit § 8.2 authorises on the evaluator: add `export const TONE_BANDING_TRIGGER_BP = TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER * LUMINANCE_HISTOGRAM_BIN_SPAN_BP;` (or add `export` to the existing bin-span constant) — no value, code, order, severity, description or scope-sentence change, and the evaluator's own tests must stay green byte-for-byte. If the orchestrator refuses that edit, the fallback is fixed: `tone-banding-suspected` leaves salience ranking entirely and renders only in expanded measurement detail and the Jobs receipt, and § 10.2's per-code threshold pinning excludes it.

   > **REVISION (review, 2026-09-03): the tone-banding threshold had no compliant derivation.** The first draft said the consumer "converts its three-bin threshold to the shipped 1,875 bp"; no such constant ships, the bin span is not exported, and both workarounds were forbidden by this spec's own rules. One narrow export is now authorised, with a stated fallback.
5. Ties use the source-declared code order, never object enumeration or locale order.
6. The top two eligible rows render. A missing second row renders nothing in its place.

The production dynamic-consumer allowlist is exact: `CriticFrameVoices.tsx`, `useEditorGuardController.ts`, `projectBatchExecutor.ts`, and `AutomationJobCriticDisclosure.tsx`. Each owns a memoised literal dynamic import; no barrel re-export hides it. The first three evaluate; the disclosure imports only the description/threshold adapter for expanded copy and ordering. Any fifth consumer, any missing literal, or any runtime `import`/`require` declaration is a contract-test failure — `editorGuardCommit.ts` in particular commits and proves, and must never touch the evaluator.

The closed voice table lives with user-facing copy in `src/ui/automation/agentRun/workspace/copy.ts`, with a pure formatter in new `criticVoiceCopy.ts` and tests importing the constants. The lookup is literally `(code, magnitudeBp)`: it validates an integer `magnitudeBp` in that code's source-supported range, creates the existing measured clause from that exact integer, and looks up only the fixed label/stance pair below. It introduces no second threshold or qualitative magnitude adjective:

```ts
type CriticVoiceCopyV1 = Readonly<{
  label: 'Printer' | 'Colourist' | 'Kid' | 'Minimalist' | 'Archivist';
  stance: 'Protect.' | 'Neutralise.' | 'Push.' | 'Ease.' | 'Separate.' | 'Contain.' | 'Smooth.';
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
| `zone-contrast-collapsed` | Archivist | `Separate.` |
| `chroma-gamut-clipped` | Colourist | `Contain.` |
| `tone-banding-suspected` | Printer | `Smooth.` |

Rendered form is `<Label> — <measured clause> <stance word>`, for example:

- `Printer — Highlight clipping increased 2.4%. Protect.`
- `Minimalist — Mean perceptual change measured 14.00 ΔE00 across the image. Ease.`
- `Printer — Highlight clipping: not measured (no before/after inspection).` only in expanded generic detail, without a stance word.

Every clause above is **rendered** by `describeAgentEditCriticFindingV1` / `describeAgentEditCriticUnverifiableV1` (`agentEditCritic.ts:376-423`) and never retyped; the examples are illustrations, not strings to paste into a snapshot test.

> **REVISION (review, 2026-09-03): the perceptual example silently truncated the shipped clause.** `perceptual-change-large` ends "ΔE00 **across the image**." (`agentEditCritic.ts:387`); a lane copying the old example would have pinned a string the evaluator never emits. The stance word for `zone-contrast-collapsed` also changed from `Restore.` to `Separate.`: north-star § 11 item 3 makes "Restore" a retired program string, and a stance word that collides with a program verb reads as an offered action.

The taste-free lexicon test expands to the voice table, and the table may not use `safe`, `pass`, `all clear`, `better`, `worse`, `good`, `bad`, `quality`, or an adjective about the operator/photo. “Printer,” “Colourist,” “Kid,” “Minimalist,” and “Archivist” are fixed interface labels, not model-authored characters and not stored.

### 3.2 Cut A — critics on whichever frame the one host displays

There is **one mount**, not two. CR1's `AgentCanvasReplyControls` is the single on-canvas chip + listbox host and a composition contract: callers register frame groups and it renders them as option groups in its one listbox (north-star § 11 item 2). CR3's rail frames and CR4's filmstrip frames arrive there as frame descriptors, so CR8 mounts `CriticFrameVoices` **once**, inside that host, and speaks about **whichever single frame the host currently displays** — never two frames, never two hosts, never a second listbox. Actionable suggestions live outside the listbox in CR8's own named `Frame suggestions` region (§ 5.1). CR8 changes none of the host's semantics: not the button/listbox roles, not the frame-group registration shape, not `onAudition`/`onCommit`.

The evidence a voice needs is per frame, and the lane that owns a frame group owns supplying it: CR3 for rail frames, CR4 for filmstrip/history frames. Both must expose the same read-only descriptor keyed by the host's `frameId` before CR8 mounts:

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

CR8 must not capture the committed canvas and call it frame evidence: current `inspectImage` inspects the exact installed document, not a transient frame. The owning lane supplies frame-local before/after/diff evidence from the displayed speculative document and revokes it with the frame.

New `CriticFrameVoices.tsx` consumes the host's currently displayed frame plus the bounded alternatives already registered in the **same frame group**. It memoises the evaluator dynamic import and computes up to two rows. For each row it identifies an alternative already present in that group:

1. same document/revision/generation and proposal fingerprint;
2. `choice.kind` is `shipped-scale` or `shipped-preset` (never a newly synthesised scale);
3. the implicated code is absent or has lower `salienceBp`;
4. no new clipping finding is introduced;
5. nearest choice in the owning lane's existing deterministic ordering; stable `frameId` tie-break.

If no such alternative exists, the critic remains readable but is not tappable. Hover/focus/first touch auditions the exact alternative through the host's own `onAudition`, which reaches CR1's single canvas slot. A mouse click after hover, Enter/Space after focus, a second touch on the same still-current target, or the visible **Approve** button calls that frame's own `onCommit` — the owning lane's explicit checked commit gesture for that exact existing frame. Those gestures share one revalidation/consumption callback; none may commit twice. The current audition is revoked on any descriptor field change, missing report, dynamic-import failure, Escape, close, source/posture change, or selection consumption.

### 3.3 Cut A — the history frame group is the one non-committing exception

Frames registered by CR4's run-history filmstrip group carry a predecessor-bound critic evidence descriptor: the comparison is always frame-after versus that frame's real predecessor, never recomputed against whichever frame happens to be selected later. CR8 renders up to two noninteractive description rows linked from the host's listbox option with `aria-describedby`; no button is nested inside an option, and any actionable control lives in the `Frame suggestions` region outside the listbox.

A critic activation on a history frame selects and auditions that **history frame** only. It never calls rewind, Undo, Keep, or re-scrub, and it never turns a history preview into a new edit — the frame group's `onCommit` is absent for history frames, so there is no commit path to reach. CR4 retains sole ownership of its explicit rewind gesture and live-run proof. If predecessor evidence is missing, the option says `<N> checks not measured` and preserves ordinary frame navigation.

> **REVISION (review, 2026-09-03): §§ 3.2–3.3 rewritten around one host.** They previously described two separate mounts (a CR3 frame renderer and a CR4 chip/history renderer) whose exact paths § 8.2 could not name. Voices now attach to whichever single frame CR1's frame-group host displays, and the CR3/CR4 difference is a property of the frame group, not of a second surface.

### 3.4 Cut B — the editor-side Guard evidence cache

Create the exact source root `src/ui/canvas/editor-coach-lazy/`. The orchestrator's registration pins that prefix to chunk id **`editor-coach`**, which emits as the `editor-coach-lazy/` family — the same convention `agent-learn` → `agent-learn-lazy/` already uses (`vite.config.ts:300`, `scripts/sw-build.ts:205-208`). One name per layer, used consistently in §§ 6.1–6.3. Guard mounts only while the session retains an explicitly selected `runSource === 'local-planner'`; in v1, “outside any run” means a hand edit made while that eligible local-planner session selection remains, even though no run is live. Clearing/changing the source synchronously restores any preview and removes the line before provider UI mounts. `CanvasView` (or CR1's landed canvas host) reaches its controller only through a memoised literal dynamic import after an eligible committed history target is published. The controller then dynamically imports the evaluator from `agent-learn-lazy`; there is no static value edge between the roots.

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

The controller selects at most one line per committed command, in this fixed order: highlight clipping, then shadow clipping, then white-balance drift, then zone-contrast collapse. The first two are diagnosis-only in v1 (§ 3.5); the last two are the only codes that can carry a candidate. Other codes remain in expanded measurement detail. A suppressed code produces neither a line nor an offer, and non-clipping lines render only while `AGENT_CRITIC_CALIBRATION_V1.nonClipping === 'approved'` (§ 3.1).

### 3.5 Cut B — two deterministic correction candidates over the shipped auto-enhance math, each verified before it is offered

Create a closed local compiler in `editorGuardCorrectionV1.ts`. Its whole vocabulary is the shipped auto-enhance math (§ 1.7); it never resolves a plan preset id:

```ts
type EditorGuardCorrectionIdV1 =
  | 'auto-white-balance-for-drift'
  | 'auto-contrast-for-zone-collapse';

type EditorGuardCorrectionV1 = Readonly<{
  id: EditorGuardCorrectionIdV1;
  criticCode: 'white-balance-drifted' | 'zone-contrast-collapsed';
  source: {
    kind: 'shipped-auto-enhance-map';
    map: 'autoWhiteBalanceGains' | 'autoContrastMap';
    /** The shipped editor command label this node is byte-identical to. */
    commandLabel: 'Auto White Balance' | 'Auto Contrast';
  };
  node: AdjustmentNode;
  nodeFingerprint: string;
}>;
```

- **White-balance drift** stages the grey-world neutraliser: capture the active layer's histogram exactly as the shipped path does (`useEditorStore.getState().resourceBridge?.captureHistogram(layer)`, `editorStore.ts:2013`), build a `channel-mixer` node from `autoWhiteBalanceGains` (`src/lib/autoEnhance.ts:84`) with the same `rr`/`gg`/`bb` assignment the shipped command uses (`editorStore.ts:4306-4313`). Refuse unless the before/after `redGreen` and `blueGreen` axes agree on a real chromatic vector at or above `GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP`; a tied, orthogonal or tint-only vector is diagnosis-only.
- **Zone-contrast collapse** stages a `levels` node from `autoContrastMap` (`src/lib/autoEnhance.ts:78`), matching `editorStore.ts:4299-4305`.
- **Every other code, including both clipping codes, is diagnosis-only.** `autoLevelsMap` and `autoContrastMap` stretch endpoints and generally *add* clipping; no shipped map is an inverse for introduced clipping, so CR8 offers nothing there rather than dressing a plausible action in measurement language.
- A histogram that is unavailable or empty is diagnosis-only. Guard never surfaces the store's own auto-enhance refusal toast (`editorStore.ts:2016-2032`), because Guard performed no command.

The mapping never claims these are mathematical inverses. Before a Guard line becomes actionable, stage the exact node through CR1's slot, inspect it, and require: the implicated magnitude strictly decreases by at least `GUARD_CANDIDATE_IMPROVEMENT_FLOOR_BP`; the implicated finding clears or crosses that floor; no new highlight/shadow clipping appears; the exact document/layer/revision/fingerprint remains current; `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1` is true (§ 3.1, § 3.11); and all normal target/selection/lock checks pass. If not, render the diagnosis without an action: `Guard · <measured clause>` followed by `Available suggestions did not reduce this measurement without introducing new clipping.` If identity/evidence went stale instead, say `A correction preview is unavailable because the document or measurement changed.`

The commit is CR8's own, because no sibling coordinator covers a hand edit outside any run. `editorGuardCommit.ts` (§ 8.1) reaches `executeExactAgentDocumentCommand` (`agentExactStoreCommand.ts:237`), `captureAgentMutationCheckpoint` (`agentMutationCheckpoint.ts:119`) and `isExactAgentCommitWitnessV1` (`agentCommitWitness.ts:11`) through memoised literal dynamic imports, so no static value edge crosses from `editor-coach` into the agent family; types come from `import type` only. It passes `expectedDocument` (the exact document the staged preview was derived from), the shipped `commandLabel`, and a pure `build` that appends the identical staged node to the same active layer the shipped command would target — the transformation `appendConfiguredNode` performs (`editorStore.ts:1979-2003`). It captures the checkpoint inside `onExactPublication`, refuses any result code other than `committed`, and returns the existing uncertain-mutation state on `commit-state-uncertain` without a retry prompt. The History row therefore reads exactly like the hand-invoked menu command, and the staged pixels and committed pixels are the same node.

Final Guard copy is centralized in `EditorGuardLine.copy.ts`. Control labels use cr1's program verbs (north-star § 11 item 3: approve what the canvas is showing (pre-commit) = **Approve**; post-commit verdict on an applied edit = **Keep**, never a pre-commit control; return-to-committed = **Back to Review**), and every candidate label segment is read from the shipped command label, never retyped:

- status: `Guard · Highlight clipping increased 2.4%.` — no control
- status: `Guard · Shadow clipping increased 1.8%.` — no control
- status: `Guard · The gray-world white-balance ratio moved 3.2% of its scale.`; commit control: `Approve Auto White Balance`
- status: `Guard · The highlight-to-shadow zone spread narrowed 12.0%.`; commit control: `Approve Auto Contrast`
- staged: `Guard preview · <command label>. Approve applies one adjustment; Back to Review returns the committed canvas.`
- return control: `Back to Review`

There is exactly **one** actionable control per candidate, and its accessible name is the commit, never the audition: focus or hover on `Approve <command label>` stages the preview, and activating it commits. No control is labelled "Preview", because AX33 § 3.5 requires the press that resolves a decision to carry the action in its accessible name.
- no-improvement: `Available suggestions did not reduce this measurement without introducing new clipping.`
- stale: `A correction preview is unavailable because the document or measurement changed.`
- authority disclosure: `These checks measure how pixels moved between committed states. They do not measure the photograph. A preview does not commit an edit.`
- missing evidence: `Guard · This edit was not measured.`

Hover/focus/first touch stages. Treat the status line, `Approve <command label>`, `Back to Review`, and the suppression control as one focus-within/pointer-within composite; moving among its children does not return to the committed canvas. A mouse click after hover, Enter/Space after focus, or a second touch on the same still-current control commits only while the exact staged node remains current, through `editorGuardCommit.ts`: exactly one History command, one mutation checkpoint, one commit witness, one native Undo row. Escape or leaving the whole composite returns the committed canvas. Before successful commit/suppression/failure removes a focused child, focus returns to the stable invoking History row/chip. Successful commit consumes and clears the offer before the callback can run again.

> **REVISION (review, 2026-09-03): the candidate vocabulary, the commit owner and the control verbs all changed.** Plan presets are out (§ 1.7); the commit path is a named CR8-owned module instead of an "inherited coordinator" no sibling was contracted to provide; `Apply`/`Restore` are replaced by the program verbs `Approve` and `Back to Review` ("Restore" is not a string); and the button labels no longer retype shipped labels in the wrong case (`Preview Darken Slightly` for a command labelled `Darken slightly`).

> **REVISION (verb pass, 2026-09-03): the program verb for a pre-commit act is Approve, not Keep.** An earlier north-star draft said "commit = Keep" and this spec copied it. North-star § 11 item 3 was corrected on 2026-09-03, and cr1 § 3.6 now carries two rows: **Approve** is the pre-commit act of applying what the canvas is showing, and **Keep** is only a verdict on an edit that has already been applied. Pre-commit occurrences of Keep in this spec now read Approve; post-commit Keep is unchanged, and no existing Approve control is relabelled. Every CR8 pre-commit control therefore reads Approve (`Approve Auto White Balance`, `Approve Auto Contrast`, `Approve <command label>`, `Approve frame 2 of 4`); the sentences that forbid a critic from calling Keep, Undo, repair or Put Back still name the shipped post-commit verbs and are unchanged.

### 3.6 Cut B — suppression is keyless, tightening-only, expiring, and revocable

Follow the storage posture at `src/lib/automation/agent/trust/agentTrustGraduationStore.ts:5-29`, `:89-182`, but create a separate store; do not import Guard state into trust graduation.

```ts
interface EditorGuardSuppressionDocumentV1 {
  readonly version: 1;
  readonly rows: readonly Readonly<{
    code:
      | 'highlight-clipping-introduced'
      | 'shadow-clipping-introduced'
      | 'white-balance-drifted'
      | 'zone-contrast-collapsed';
    suppressedUntil: number;
  }>[]; // unique, canonical order, at most 4
}
```

Storage key: `gimpshop:editor-guard-suppressions-v1`. `Hide <condition> notices for 7 days` writes only the implicated code with a seven-day expiry. `Show All Guard Notices` clears the key. Malformed/unreadable storage fails toward **no Guard line and no offer** while leaving ordinary editing and the ordinary History record untouched.

> **REVISION (review, 2026-09-03): four codes, and the copy says "notices".** The line set gained `zone-contrast-collapsed` with § 3.5's candidate mapping, and the clipping lines are diagnosis-only, so a control labelled "offers" would name something those lines never show. Reads never repair/write. Never persist acceptance, frame id, params, report, run source, posture, grant, or authority. Provider-seat code must neither read nor write this key.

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

1. the two clipping codes ship enabled (`clipping: 'approved'` in § 3.1's constant): their literal condition — a pixel is clipped or it is not — is the one class whose synthetic boundary tests match the physical event, and their corpus report lands as a follow-on that may only tighten thresholds, never widen them;
2. all other codes stay `bench-only` until a dated corpus is separately approved;
3. Guard candidate offers stay hidden (`AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1 = false`) until candidate-improvement measurements are included in the same corpus, so v1 Guard is a diagnosis line;
4. threshold changes require mutation tests at threshold − 1 / threshold / threshold + 1 and a dated corpus version; no ad hoc tuning from screenshots.

**Build completion and exposure are separate gates.** The implementation lane lands the *whole* behaviour of §§ 3.1–3.10 behind § 3.1's frozen constant at the shipped v1 value; it is not asked to produce a corpus, blinded reviewers, or owner approval, and its inability to produce them never makes the lane incomplete. Every visible case § 10.3 and § 10.6 demand is proven with the constant overridden to `{ clipping: 'approved', nonClipping: 'approved', corpusVersion: '<test corpus id>' }` and offers forced on **in tests only** — injected through the component/controller props the tests already construct, never by a runtime read, storage flag, query parameter, or dev-only global. Owner approval later flips the shipped constant in a one-line commit with no other code change.

> **REVISION (review, 2026-09-03): § 3.11 and § 10 no longer disagree about "complete".** The first draft kept every voice and every offer hidden until an owner-approved corpus that no implementation lane can produce, while § 10 said a build without the visible cases is not completion. Completion is now the landed behaviour plus forced-constant proofs; exposure is an owner switch.

Proposed acceptance targets for owner decision, not policy assumed here: clipping false-negative rate ≤ 2% and false-positive rate ≤ 5%; each other code ≤ 10% for both. No billed provider call is part of calibration.

## 4. Phone form

CR1's landed nonmodal `peek` state is a hard prerequisite. CR8 does not shrink the current modal sheet by itself: at 375 × 812 that would leave the canvas inert, backdrop-covered, and focus-trapped. While a CR8 frame or Guard candidate is being auditioned:

- the Agent workspace uses CR1's bottom peek strip, with the canvas pointer-accessible above it. That strip is CR1's composition contract, not a fixed row: CR8 supplies the identity/summary slot (the selected frame or Guard candidate plus its critic label) and the primary commit label; the secondary return control is CR1's fixed **Back to Review**; the optional third control is Guard's suppression button. CR8 asserts no strip height and reads the strip's published measured inset;
- the primary commit control uses the program verb **Approve** (`Approve Auto White Balance`, `Approve frame 2 of 4`); it is an equivalent discoverable commit path, not a required third touch. Labels may show `Enter`/`Esc` as keyboard hints but touch never depends on a keyboard;
- every target is at least the existing 44 px house size, text wraps without horizontal page scroll, and safe-area inset is respected;
- for an actionable frame or Guard offer, first tap auditions and second tap on that same still-current target commits the exact displayed candidate through the checked callback; a changed/stale target starts again at audition;
- a tap on a history-group critic selects the history preview only and never rewinds;
- canvas pointer-down outside the peek is **not CR8's behaviour to define**: it is a named row in CR1's § 3.2 render-precedence matrix (north-star § 11 item 5), and CR8 only consumes it — the transient proposal document is revoked before the event reaches a canvas tool, and CR8 treats the revocation as it treats any other frame drift. It never keeps, undoes, commits, or writes suppression;
- `Hide <condition> notices for 7 days` is a labelled button inside the expanded Guard line, never a swipe/dismiss inference;
- the Jobs digest is a normal disclosure in the Jobs sheet: summary first, at most eight target rows that may wrap, exact overflow, and no thumbnail dependency;
- the `job-critic` notification opens the named Jobs detail and is consumed for the session; it never opens CR9 Cull.

In effective peek the sheet is genuinely nonmodal — CR1 drops `role=dialog`, `aria-modal` and the focus trap, and AppShell drops the backdrop and canvas isolation in the same render (north-star § 11 item 4) — and focus on peek entry lands on CR1's peek host region, never on a commit control.

Touch acceptance at 375 × 812 must prove: the photo remains visible and operable; the sheet is nonmodal only in peek; first tap auditions without mutation; second tap or the visible **Approve** control produces exactly one checked command for an actionable frame or Guard candidate; a history-frame activation produces no command; Escape or **Back to Review** returns the committed canvas; no horizontal overflow; focus returns to the invoking chip/History row when the list/disclosure closes. At 900 px, the current desktop presentation resumes without a layout shift.

> **REVISION (review, 2026-09-03): § 4 restated against CR1's landed contracts.** The peek strip is a composition contract with caller-supplied labels rather than a fixed row of `Apply`/`Restore` buttons; the canvas-pointer-down revocation is CR1's precedence-matrix row, not a behaviour CR8 negotiates; and the verbs are the program's (`Approve`, `Back to Review`).

## 5. Keyboard and screen-reader form

### 5.1 Frames and critics

- The frame chip, the listbox and their roles are **CR1's**, not CR8's: the existing `button` with `aria-haspopup="listbox"`, `aria-expanded` and `aria-controls="agent-canvas-reply-frames"`, and the listbox labelled `Canvas preview frames` (`.codex/cr1-canvas-reply.md:478-491`). CR8 adds no chip, no second listbox, and no new roles to them.
- Each exact frame remains a roving-focus `role="option"` with `aria-selected`, grouped by its registering lane. CR8 contributes only a noninteractive critic description linked with `aria-describedby`; no button is nested inside an option.
- Arrow keys move/audition among existing frames. Home/End move to bounds. For a history-group frame, Enter/Space selects the focused preview only. Escape returns to the prior selected frame, closes, and returns focus to the chip.
- Actionable critic buttons render outside the listbox in CR8's own separately named `Frame suggestions` region. A committing suggestion's accessible name states the commit, for example: `Approve frame 2 of 4: Highlight clipping increased 2.4%.` Focus auditions; Enter/Space/click commits the same exact frame. A history-frame button instead says `Preview history frame 2 of 4…` and can only select the preview.
- A measurement-only critic with no target frame is text, not a disabled mystery button.
- Hover and focus have identical preview behavior. `aria-invalid` is never used for an advisory finding. `aria-pressed` is used only if the critic remains a persistent selection; otherwise the frame option owns `aria-selected`.

### 5.2 Guard

- Guard is a labelled focus-within composite containing one status line plus, when a candidate is actionable, exactly one `Approve <command label>` button with `Back to Review` and the suppression button. It does not use `role="alert"`.
- Focus/hover stages the candidate; the button's accessible name still states the commit. Enter/Space/click on `Approve <command label>` commits the exact staged candidate; Escape or `Back to Review` returns the committed canvas for that preview only. Moving focus among children does not return; the return occurs only when focus and pointer both leave the entire composite or Escape is handled.
- The handler is scoped to the Guard/CR1 surface and ignores IME composition, key repeat, editable controls, modal-owned targets, and any active canvas gesture. It calls `preventDefault`/`stopPropagation` only after resolving an actual Guard action.
- Do not add a document/window listener. The current Canvas tool key owner remains authoritative.
- Before a commit, suppression, import failure, or successful publication removes a focused control, return focus to the stable invoking chip/History row and then announce the result.
- Suppression uses the condition, never a persona label: `Hide highlight clipping notices for 7 days` announces `Highlight clipping Guard notices are hidden for seven days.` The clearing control is `Show All Guard Notices` and announces `Guard notices are available again.`

### 5.3 Announcements

CR8 writes into CR1's single agent-agnostic preview announcement value — the channel CR1 generalises out of the existing look-preview node at `CanvasView.tsx:7026-7031` — and adds no live region; the persistent count stays at five. Settle/debounce frame movement using CR1/CR3's cadence; announce only when the active frame/critic changes, not for every pointer sample, readback, cached report, or voice-table render. Suggested complete announcements:

- `Previewing frame 2 of 4. Printer: Highlight clipping increased 2.4%. Protect. Approve applies this exact frame; Escape returns to the committed canvas.`
- `Guard preview: Auto White Balance. The gray-world white-balance ratio moved 3.2% of its scale before, 0.8% after. Approve applies one adjustment; Escape returns to the committed canvas.`
- `Guard: this edit was not measured.`

Jobs appends its aggregate only to the existing one-time terminal/status-change narration. Expanded target movement is navigable text; it does not speak eight rows automatically. Individual missing critic evidence says “not measured”; only the existing outcome badge says “Not verifiable.”

`severity` remains a data attribute and never changes label text colour. If caution receives visible styling, use `--warn-border`/`--warn-surface` plus an icon or text label; keep sentences on `--text-primary`/`--text-secondary`. Every custom button/option uses the shared visible focus ring. Pending evaluation mounts no disabled action, moves no focus, and does not repeatedly announce progress; a late result mounts only for the still-current command/frame. Import failure restores any preview before removing controls. Under `prefers-reduced-motion`, frame changes are immediate with no crossfade/auto-cycle. At 200% zoom or an effectively narrow width, rows wrap and all controls/focus rings remain reachable without horizontal scrolling.

## 6. Byte contract

### 6.1 Root choice

- `agentEditCritic.ts` remains in existing `agent-learn-lazy/` (pinned at `vite.config.ts:293-300`); every CR8 evaluator consumer dynamically imports it.
- One new non-Agent on-demand root, named once and used at every layer: **chunk id `editor-coach`**, **emitted family `editor-coach-lazy/`**, **source prefix `src/ui/canvas/editor-coach-lazy/`**. It is fetched only after an eligible committed edit or an explicit Guard interaction. North-star § 11 item 8 confirms the orchestrator reserves it.

  > **REVISION (review, 2026-09-03): one root, one name per layer.** The first draft called it `editor-coach-lazy` in § 6.1/§ 6.2 and `editor-coach` in its pin sentence; an ambiguous name in the reservation commit produces a dead pin, which the budget gate fails.
- Frame voice UI stays inside the already-open Agent Run family, but the evaluator is a separate dynamic edge to `agent-learn-lazy`.
- Jobs disclosure modules load from the existing Jobs first-use surface. Hub/Review Inbox receives only the tiny closed `job-critic` session row; item-ledger and evaluator code never become install-precache dependencies.

### 6.2 New-root registration request — orchestrator owned

Reserve chunk id **`editor-coach`** (emitted `editor-coach-lazy/`) in one serial orchestrator commit touching exactly:

1. `scripts/chunk-policy.ts`
2. `vite.config.ts`
3. `scripts/sw-build.ts`
4. `scripts/check-bundle-budget.ts`
5. `scripts/chunk-policy.test.ts`
6. `scripts/sw-build.test.ts`
7. `scripts/check-bundle-budget.test.ts`
8. new `scripts/vite.config.chunk-policy.test.ts`

The registration must add the emitted root to optional/on-demand roots, exclude it from install precache, add the exact path mapper, and make precached → `editor-coach-lazy/` static imports red. The new fourth test's subject is narrow: **source-pin existence is already covered** by `scripts/check-bundle-budget.test.ts:46-95` over `evaluateSourcePathPinExistence` (`scripts/check-bundle-budget.ts:546`), so `scripts/vite.config.chunk-policy.test.ts` covers only the untested `manualChunks` chunk-name → emitted-root mapping. The CR8 implementation lane must not edit any of these files (§ 11 states the one temporary exception, inside a disposable mutation worktree).

### 6.3 Estimate and stop rule

The evaluator is 18,607 raw bytes but already charged to `agent-learn-lazy`. A focused Guard controller/cache/commit/copy/suppression UI comparable in complexity is estimated at **4–7 kB gzip plus Rollup framing**, with an 8 kB planning ceiling; this is an estimate, not permission. The root itself is reserved by the orchestrator (north-star § 11 item 8), but the estimate already exceeds the program's 2 kB escalation threshold, so the **measured** delta must be approved before Guard is enabled. First try deletion/duplication removal and a true first-use boundary; never raise a fence.

Before first CR8 edit and after final CR8 edit, run:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Report all five before → after values: entry, boot, install-precache, on-demand Agent Run family, and non-Agent on-demand. Required result, per north-star § 4.9 as corrected 2026-09-03: **every fence stays green; the boot shape guard and precache root set are unchanged; the eager delta from the `CanvasView.tsx` and `editorStore.ts` edits is measured and stated**; the evaluator appears only in `agent-learn-lazy/`; Guard only in `editor-coach-lazy/`; no static edge from Canvas/Jobs/Hub; no unclassified `assets/` JavaScript. Any measured delta over 2 kB gzip pauses landing for the orchestrator; no fence is ever raised. Nothing eager may be dead: the Guard loader mounts in this lane.

> **REVISION (review, 2026-09-03): the byte contract was unsatisfiable as written.** "Entry/boot/install-precache byte-identical" appeared in § 2.1 row 9, here, and in § 10.5 while § 8.2 authorises editing two eager files — the exact impossibility north-star § 4.9 was corrected to retire. All three occurrences now state the measured rule.

### 6.4 Icon and precache hazards

Use text initials or a lucide icon already present in the loaded surface; do not add portraits, raster avatars, SVG assets, another icon package, or a package barrel import. No Guard file may be statically imported by `CanvasView`, AppShell, the Jobs store, or Hub. The session-only inbox row must not pull the Jobs disclosure or critic projection into install precache. Dynamic import failure produces “not measured”/no offer and never blocks editing or job settlement.

## 7. Parity

**None.** CR8 does not re-tier an agent command, widen `AGENT_ADJUSTMENT_OPS_V1`, add an automation photo action, add a plan preset step, or change `agentCommandParityDecisions.ts`. The shipped `autoContrastMap` / `autoWhiteBalanceGains` math is reused only to compile a local staged candidate that a human explicitly commits — exactly the `reviewed-local` tier those commands already carry (`agentCommandParityDecisions.ts:481-485`), reached by a human gesture, never by a provider or a plan. The ordinary Image ▸ Auto ▸ … menu path is untouched. Critic selection itself is presentation state, not a command.

If implementation discovers it must expose Auto White Balance as a new provider/recipe command, execute a shipped plan preset outside ADR 0034 § 4's approved-plan channel, or change any parity tier, stop. That is a new parity decision row and a broader ADR amendment, not a CR8 deviation.

## 8. Scope — file ownership

Ownership is split into sequential packages. One implementation owner at a time owns each existing file; no parallel writer may overlap it.

### 8.0 Three lanes, in this order

North-star § 11 item 12 sizes CR8 **XL** and splits it, and § 11 item 10 places the halves in the train as `cr8a/8b/8c`:

| Lane | Scope | Depends on | Owns |
|---|---|---|---|
| **8a** | Shared projection, calibration constant, voice copy, frame voices (Cut A) | CR1's frame-group host, CR3 and CR4 frame descriptors in source | `agentCriticProjectionV1.ts`, `agentCriticCalibrationV1.ts`, `criticVoiceCopy.ts`, `CriticFrameVoices.tsx`, the one narrow `agentEditCritic.ts` export, `agentEditCritic.test.ts`, `copy.ts` + `copy.policy.test.ts`, `AgentCanvasReplyControls.tsx` mount |
| **8b** | Jobs receipt, in-transient capture, digest, session inbox row (Cut C) | Nothing outside CR8; may run concurrently with 8a (disjoint file sets) | the Jobs contract/execution/persistence and Review Inbox lists in § 8.2, plus the Jobs creates in § 8.1 |
| **8c** | Guard root, commit module, CanvasView/editorStore integration (Cut B) | 8a's projection; the orchestrator's `editor-coach` registration | everything under `src/ui/canvas/editor-coach-lazy/`, `CanvasView.tsx`, `editorStore.ts`, `CanvasActionsContext.tsx` |

Merge order is `8a → 8b → 8c`, all after CR5a and before CR9. 8a and 8b touch disjoint files and may run concurrently; 8c is serial because it edits two eager files the rest of the train also touches. CR9 consumes 8b's `AutomationJobCriticReceipt` type and decoder and 8b's digest ordering — neither may change after 8b lands without telling CR9.

> **REVISION (review, 2026-09-03): "sequential packages" is now three named lanes.** The delivered design is 20 new files and ~33 edited files across four subsystems plus a root-registration transaction, five e2e specs and a calibration programme — XL, not the north-star's original M. § 11 item 12 records the resize; this table records the split and merge order so the work can be staged against a moving base.

### 8.1 Positive list — CR8 may create

Shared projection and frame voices:

- `src/lib/automation/agent/review/agentCriticProjectionV1.ts`
- `src/lib/automation/agent/review/agentCriticProjectionV1.test.ts`
- `src/lib/automation/agent/review/agentCriticCalibrationV1.ts` — the frozen build-time calibration constant and the two Guard floors (§ 3.1).
- `src/lib/automation/agent/review/agentCriticCalibrationV1.test.ts`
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
- `src/ui/canvas/editor-coach-lazy/editorGuardCommit.ts` — the out-of-run checked commit (§ 3.5): memoised literal dynamic imports of `executeExactAgentDocumentCommand`, `captureAgentMutationCheckpoint` and `isExactAgentCommitWitnessV1`; no other module in this root may commit.
- `src/ui/canvas/editor-coach-lazy/editorGuardCommit.test.ts`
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

- `src/lib/automation/agent/agentEditCritic.ts` — **one narrow edit only**: add `export const TONE_BANDING_TRIGGER_BP = TONE_BANDING_EMPTY_INTERIOR_BIN_TRIGGER * LUMINANCE_HISTOGRAM_BIN_SPAN_BP;` (or add `export` to the existing bin-span constant), so § 3.1 rule 4 has a compliant derivation. No code, value, order, severity, description, report shape or scope-sentence change, and the module's own tests must stay green byte-for-byte. If the orchestrator refuses, take § 3.1's stated fallback instead; everything else about this file stays on the § 8.4 negative list.
- `src/lib/automation/agent/agentEditCritic.test.ts` — dynamic-consumer allowlist, static-import/authority guards, voice-table lexicon coverage, and one assertion pinning the added export's derived value; not threshold logic.
- `src/ui/automation/agentRun/workspace/copy.ts` and **`src/ui/automation/agentRun/workspace/copy.policy.test.ts`** — closed voice constants only. The other four sibling policy tests (`copy.byoKey.policy.test.ts`, `copy.centaur.policy.test.ts`, `copy.checkpoint.policy.test.ts`, `copy.repair.policy.test.ts`) stay untouched; the orchestrator's integration lane owns the final `copy.policy.test.ts` pass (north-star § 11 item 11).
- `src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx` and its test — the **single** Cut A mount (§ 3.2): render `CriticFrameVoices` for whichever frame the host currently displays and the sibling `Frame suggestions` region. No change to the host's button/listbox semantics, frame-group registration shape, `onAudition`/`onCommit` contracts, or CR1 copy.

> **REVISION (review, 2026-09-03): the two unauthorised placeholders are gone.** The first draft left "the one CR3 frame renderer and one CR4 chip/history renderer … the orchestrator must replace this sentence with exact paths", which meant a lane handed this document could not build Cut A at all. North-star § 11 item 2 collapses both into CR1's one host, named above. The evaluator's one-line export and the exact copy-policy test are likewise named rather than implied.

Guard integration:

- `src/state/editorStore.ts` and its focused history-thumbnail/command tests — add command identity/generation to the ephemeral post-render target and no other store behavior.
- `src/ui/canvas/CanvasView.tsx` and the narrowest existing Canvas test — memoised dynamic Guard loader, exact history target forwarding, and consumption of CR1/CR3 pointer/announcement/preview contracts only.
- `src/ui/canvas/CanvasActionsContext.tsx` only if the landed CR1 contract has not already exposed the exact agent-agnostic stage/inspect port. Any edit must remain type/contract-only, with no evaluator import and no commit path — Guard's commit lives in `editorGuardCommit.ts` (§ 3.5).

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

The eight root-registration files in § 6.2 are orchestrator-owned and must land before lane 8c. The orchestrator also owns `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` (the exhaustive AX33 scan list, north-star § 11 item 11), every `vite.config.ts` exact source pin for CR8's new modules (§ 11 item 7 — the lane hands its module paths up in § 13), and minting ADR 0074. CR8 may not proceed by grabbing those files early. § 11 states the single temporary exception: a mutation edit inside a disposable worktree, restored by sha256, never staged.

### 8.4 Negative list — CR8 must not touch

- `PLAN.md`, `.codex/README.md`, this file, any sibling `.codex/cr*.md`, `CLAUDE.md`, `AGENTS.md`, or `docs/adr/**`.
- `src/lib/automation/agent/agentEditCritic.ts`: codes, thresholds, descriptions, order, severity, report shape, and scope sentence remain source authority — the **only** permitted change is the one derived-threshold export § 8.2 names. Calibration changes need their own approved evidence change.
- Shipped plan presets and their execution channel: `src/lib/automation/agent/plan/agentPlanPresets.ts`, the ADR 0021 approved-plan path, and `agentPresetPlanActMatchesV1`. CR8 resolves no preset id (§ 1.7).
- `src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx`, `AGENT_OUTCOME_ADVISORY_COPY`, outcome/history verdict copy, and `src/ui/automation/agentRun/run/runAwayDigest.ts` plus test.
- Provider transports/protocols, `agentProviderTurn.ts`, `agentRunProtocol.ts`, `agentOutcomeAssertion.ts`, `agentPolicyFeedback*`, repair modules, trust graduation, operation allowlists, taste ledgers, and command-manifest/parity files.
- CR1's proposal semantics, CR3's handle math/value authorship, CR4's Instant/restore/rolling-window/rewind semantics, and CR7's region/mask semantics except through their public landed contracts.
- CR9's Library-version output, rehearsal compositor, Cull source, Keep, Put Back, target restoration, or ledger prioritisation.
- Jobs ledger ordinal keys/indexes, `automationJobNeedsAttention` status semantics, existing outcome strings, export-count semantics, and report artifact grammar.
- Any asset, avatar, new icon dependency, speech API, provider call, or generic command-string path.

If an implementation requires a file on the negative list, stop and report the need; do not silently widen ownership.

## 9. Out of scope — with reasons

- **Free-form agent personality or first-person narration.** The dropped “Second Shooter” outran evidence and would mix local measurements with provider voice. CR8 permits only closed label/stance copy.
- **A critic-authored numeric counterproposal.** The model and critic never synthesize values. Only already-authored frames, shipped scale ids, and the deterministic shipped auto-enhance maps may be auditioned.
- **Executing a shipped plan preset.** ADR 0034 § 4 confines a preset-born value to the ADR 0021 approved-plan channel, and north-star § 5 row 1 admits no critic-selected preset. Widening that channel is a renegotiation CR8 is not scheduled to draft (§ 1.7).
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

- CR1 provides one agent-agnostic preview slot, one named announcement channel, a real nonmodal phone peek state, the frame-group host with its `{ id, label, thumbnailUrl?, onAudition, onCommit }` descriptors, the render-precedence matrix row for canvas pointer-down, and an exact clear/revoke contract.
- CR3 provides displayed-frame before/after inspection plus checkpoint diff, exact document/revision/generation/fingerprint, pointer activity, the bounded alternative frame set within its group, and one checked commit callback per frame.
- CR4 provides history-frame identity, predecessor-bound evidence, and selection/rewind separation. A critic selection cannot call rewind.
- The orchestrator has minted **ADR 0074** and registered chunk id `editor-coach` in the eight files from § 6.2.
- The implementation report names the exact host mount it edited; no placeholder ownership remains.

Expected negative outcomes, stated so the lane never invents a mechanism:

- if a sibling contract is absent or weaker, the dependent Cut A UI does not mount, and lanes 8b/8c still land;
- **if `editorGuardCommit.ts` is refused, or no run-less checked commit can be proven, Guard ships diagnosis-only** — lines and expanded measurement detail with no actionable control — rather than reaching for a Zustand mutation, an editor auto-enhance action, or `executeAgentAddAdjustmentV1`;
- if the orchestrator refuses the evaluator's one derived-threshold export, `tone-banding-suspected` leaves salience ranking (§ 3.1 rule 4).

Pure projection, calibration, suppression, and Jobs contract work may land in any of those cases, but CR8 is not called complete until the report says which outcome applied.

### 10.2 Shared projection and voice tests

Run:

```sh
npx vitest run \
  src/lib/automation/agent/agentEditCritic.test.ts \
  src/lib/automation/agent/review/agentCriticProjectionV1.test.ts \
  src/lib/automation/agent/review/agentCriticCalibrationV1.test.ts \
  src/ui/automation/agentRun/workspace/criticVoiceCopy.test.ts \
  src/ui/automation/agentRun/workspace/CriticFrameVoices.test.tsx \
  --no-file-parallelism
```

Expected:

- all eight code keys have exactly one closed voice entry and no extra key;
- threshold − 1 / threshold / threshold + 1 is pinned for every code (excluding `tone-banding-suspected` if § 3.1's fallback applies);
- the shipped calibration constant is exactly `{ clipping: 'approved', nonClipping: 'bench-only', corpusVersion: null }` with offers disabled, is frozen, and is read from no storage, config or environment;
- clipping always precedes non-clipping; heterogeneous raw deltas do not override that rule;
- non-clipping is absent from the two-voice row at the shipped constant, and present when the constant is overridden to approved in the test;
- no finding/unverifiable code is misclassified as clean;
- at most two rows render; stable source order breaks ties;
- every actionable row selects only a frame already registered in the host's current frame group, whose choice is a shipped scale/frame id;
- no alternative means readable, non-actionable copy—not a synthesised value;
- the expanded taste-free lexicon remains green;
- production evaluator consumers exactly equal the reviewed dynamic-import allowlist, and each contains a literal dynamic import with no static value import.

### 10.3 Guard unit/component tests

Run:

```sh
npx vitest run \
  src/ui/canvas/editor-coach-lazy/editorGuardHistoryCache.test.ts \
  src/ui/canvas/editor-coach-lazy/editorGuardCorrectionV1.test.ts \
  src/ui/canvas/editor-coach-lazy/editorGuardCommit.test.ts \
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
- only the two closed correction ids exist; both clipping codes and every other code produce a diagnosis-only line with no control, at any magnitude;
- a candidate that does not improve the implicated measurement by the improvement floor, introduces clipping, has ambiguous or sub-floor white-balance direction, finds no usable histogram, or drifts identity is diagnosis-only;
- the staged node is byte-identical to the node the shipped editor command would build from the same histogram, and the committed node is byte-identical to the staged one;
- hover/focus/first tap stage with zero History/revision change; Escape or `Back to Review` returns the committed canvas;
- a handled commit gesture produces exactly one History row carrying the shipped command label, revision +1, one commit witness, one active mutation checkpoint, and one ordinary Undo; double Enter produces no second mutation; a `commit-state-uncertain` result reaches the existing uncertain-mutation state with no retry prompt;
- offers are absent at the shipped calibration constant and present only when the test forces it;
- editable/IME/repeat/modal/tool-owned input and provider-seat eligibility do nothing;
- malformed storage causes no line, no offer and no write; suppression is unique, ≤4, seven-day, clearable, and contains no grant-shaped field;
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

Expected: no lint warning/error, no type error, all spec source pins resolve, no copy/tailwind contract regression, evaluator in `agent-learn-lazy/`, Guard in `editor-coach-lazy/`, every fence green with the boot shape guard and precache root set unchanged, the eager `CanvasView.tsx` / `editorStore.ts` delta measured and stated, no forbidden static edge, no dead pin, and no unclassified JavaScript. A measured delta over 2 kB gzip is a stop/escalation, not a fence increase.

### 10.6 Browser/E2E pins

Extend only these existing specs, preserving their routing suffixes and canonical helpers:

- `tests/e2e/touch-agent-run.browser.spec.ts`: 375 × 812 peek, canvas operability, 44 px targets, first-tap audition, **second-tap commit through the checked callback** (the tap twin), the visible `Approve` control, Escape/`Back to Review` and focus return, no swipe consent, no overflow.
- `tests/e2e/agent-run.browser.spec.ts`: frame voice selection, exact existing outcome/advisory copy, dynamic import unavailable, stale frame refusal, one native command, provider seats unchanged. CR8 lands **after** the orchestrator rename lane, so new and edited cases call `prepareAndRunProviderGoal` / `runInstantLocalGoal`; the retired `prepareAndRunAgentGoal` name must not reappear.
- `tests/e2e/automation-jobs.home-library.spec.ts`: in-transient receipt, lazy disclosure, eight-row pile, unsure-first order, legacy/corrupt copy, existing truthful outcome sentence, session-only `job-critic`, no Needs Attention/Put Back.
- `tests/e2e/ai-treatment.home-library.spec.ts`: retain the two existing Jobs outcome/download-request assertions if shared copy/render order moves.
- new `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts`: provider-free real pointer/keyboard movements and evidence export for the versioned calibration corpus; do not use store mutation as input. The `editor-canary` suffix routes it to the `chromium-desktop` project (`playwright.config.ts:15-16`), which § 10.7 must therefore name.

Every visible case above runs with the § 3.1 calibration constant overridden to approved and Guard offers forced on through test-only injection (§ 3.11); the shipped-constant behaviour — clipping voices only, no Guard offer — is pinned as its own case.

Run the relevant project only after focused unit/component gates are green and no sibling lane is running a browser suite. Expected visual/manual checks: desktop and 375 × 812; mouse, keyboard, and coarse pointer; reduced motion; 200% zoom; evaluator chunk offline; pointer cancel/lost capture; document/tab switch; light/dark is not applicable because this is the fixed pro-dark product theme.

### 10.7 The one serial integration gate

After the train through CR5a plus 8a/8b/8c is rebased and fast-forwarded, no concurrent test/build process exists, and the byte-measured tree is the exact tree to ship, the orchestrator runs serially:

```sh
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e:agent-run
```

Then, once each and serially: the `chromium-desktop` project (it contains both the Home/Library specs `automation-jobs.home-library.spec.ts` and `ai-treatment.home-library.spec.ts` and the new `cr8-critic-calibration.editor-canary.spec.ts`):

```sh
npx playwright test --project=chromium-desktop
```

> **REVISION (review, 2026-09-03): the new calibration spec would never have run.** `editor-canary` routes to `chromium-desktop`, which the first draft's serial gate never named. A focused green suite does not establish full integration; a full green suite does not waive byte, mutation, phone, or manual evidence.

## 11. Verification — the mutation script

The most load-bearing new invariant is **dynamic-only, advisory-only critic consumption**. It has two import/bundle arms and one authority arm. Perform the mutations in a clean disposable implementation worktree, never on a dirty user checkout.

Mutation edits to orchestrator-owned registration files (Arm B touches `scripts/sw-build.ts`) are permitted **only inside that disposable mutation worktree** and must be restored by sha256 before any commit; they are never staged, and they do not transfer ownership of those files to the lane (§ 8.3).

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
3. **Correction candidates can worsen the photograph or merely move a metric.** Grey-world balance is not prior-state restoration, and a luminance stretch can trade zone spread for new clipping. Stage, re-inspect, disclose, and refuse when no improvement is proven. The clipping codes deliberately carry no candidate at all: no shipped map inverts introduced clipping, and a plausible-looking action there would be the most persuasive wrong offer in the product.
4. **History index reuse can misbind evidence.** Branching, coalescing, trimming, and document replacement make index-only caches wrong. Command identity, predecessor binding, abort, and purge tests are load-bearing.
5. **Pointer ownership is fragmented in current source.** Canvas tools, compare divider, handle, touch, and pinch can race Guard readback. CR8 depends on one CR1/CR3 arbiter covering `pointerup`, `pointercancel`, `lostpointercapture`, unmount, and document switch.
6. **Checkpoint-diff capability is one-use and may be overwritten.** Jobs/Agent Run concurrency must be fenced by the existing automation lock or a dedicated capability instance; missing diff degrades only the two perceptual critics to not measured.
7. **Dynamic chunks may be unavailable offline before first use.** Frame voices/Guard must disappear or say not measured without blocking editing; Jobs still succeeds with all codes not measured.
8. **New-root cost likely exceeds 2 kB gzip, and two eager files move too.** The root estimate is 4–7 kB, and the `CanvasView.tsx` / `editorStore.ts` edits are eager by definition. Measure and state the eager delta, escalate above 2 kB, keep every fence green and the boot shape guard and precache root set unchanged, and never let the eager addition be dead code.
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
19. **The Guard commit is CR8's own and has no sibling to blame.** `editorGuardCommit.ts` is the only module in the product that commits a document command outside a run. Its checkpoint/witness proof is the whole safety argument for Cut B: if the proof cannot be written, § 10.1's negative outcome (diagnosis-only Guard) is the correct landing, not a looser commit path.

## 13. Report

The implementation lane's final message must contain, in this order:

1. `IMPLEMENTED: cr8-the-critics-speak` with commit SHA(s) per lane (8a/8b/8c), exact merge base, and whether the **ADR 0074** and `editor-coach` registration commits were present.
2. `FILES:` every created/edited file grouped by projection/calibration, frame voices, Guard (including `editorGuardCommit.ts`), Jobs, Review Inbox, tests, docs; explicitly say no negative-list file changed, and hand the orchestrator the **new-module path list for `vite.config.ts` exact source pins** (north-star § 11 item 7) plus the two new review surfaces for the AX33 `touchConsentInvariant` scan list (§ 11 item 11).
3. `BEHAVIOR:` one paragraph each for desktop, 375 × 812, keyboard/screen reader, dynamic-import failure, and Jobs failure/legacy behavior.
4. `AUTHORITY:` evidence that provider seats/copy are byte-identical; every commit is one checked command/checkpoint/witness; critics never keep/revert/repair/retry/reorder/put-back; durable shapes carry no authority.
5. `TESTS:` exact commands and pass counts, e2e cases, browser/manual evidence, and the one serial integration result. Distinguish source/unit/build proof from real browser proof.
6. `BYTES:` quote the five gate values before → after and deltas; name `agent-learn-lazy/` and `editor-coach-lazy/`; state the measured eager `CanvasView.tsx`/`editorStore.ts` delta and confirm the boot shape guard and precache root set are unchanged; say whether the >2 kB stop required approval.
7. `MUTATION:` Arm A, Arm B, and authority-arm red results plus successful SHA-256 restoration.
8. `DEVIATIONS:` every implementation deviation in the binding blockquote form, or `none`.
9. `BLOCKERS / OWNER CALLS:` unresolved decisions; do not call the lane complete while one gates enabled behavior.
10. `SIBLING NOTES:` exact CR1 frame-group host consumption (and proof its semantics are unchanged), exact CR3/CR4 frame-descriptor consumption, and the exact CR9 receipt/decoder/ordering handoff.

Return this README row verbatim for the orchestrator. It matches the row already landed at `.codex/README.md:239`, so the index needs no edit:

```md
| [`cr8-the-critics-speak.md`](cr8-the-critics-speak.md) | CR8 — The critics speak: measured dissent on frames, Guard, and Jobs |
```

Return this 4-sentence PLAN paragraph with every placeholder replaced by evidence:

```md
CR8 <landed/partially landed/refused> in lanes 8a/8b/8c after CR5a: the dynamic-import-only eight-critic projection speaks on whichever frame CR1's one `AgentCanvasReplyControls` frame-group host displays, showing at most two clipping-first measured voices — non-clipping voices bench-only behind the frozen `AGENT_CRITIC_CALIBRATION_V1` constant — without synthesising a value or changing the existing outcome verdict. The editor Guard <status> through the `editor-coach` root (emitted `editor-coach-lazy/`), caches predecessor-bound evidence by command identity, offers only the two shipped auto-enhance candidates and only after a staged re-inspection proves the implicated measurement improved, and commits through CR8's own out-of-run `editorGuardCommit.ts` as one History command with one mutation checkpoint and one commit witness; no shipped plan preset executes. Jobs <status> the optional `AutomationJobCriticReceipt`, in-transient capture, unsure-first eight-row disclosure, and session-only `job-critic` notification; findings never changed settlement, ledger order, Needs Attention, or Put Back. Verification was <focused result>, <browser result>, and <serial integration result>; bundle movement was <five before-to-after values> with the eager CanvasView/editorStore delta at <value> and every fence green, plus <approval/refusal> for the measured >2 kB rule, and remaining owner calls <list or none>.
```

## 14. Open questions for the owner

1. **Any later editor-wide Guard widening:** v1 binds “outside any run” to a retained, explicit, session-only `runSource === 'local-planner'` choice and hides Guard when that fact is absent. Does the owner want a later editor-wide local eligibility fact in every artifact? That widening is not required for CR8 and must not be inferred from missing provider configuration.
2. **ADR text, not number:** the number and form are settled — north-star § 5 assigns **ADR 0074**, minted as a new ADR clarifying ADR 0009's narration boundary (§ 11 item 9). Only the § 2 draft's wording is open for owner comment; it must stay narrow/count/revoke.
3. **Correction mapping:** approve the evidence-gated mappings white-balance drift → **Auto White Balance** and zone-contrast collapse → **Auto Contrast**, compiled from the shipped auto-enhance math, with every other code — both clipping codes included — diagnosis-only. If the owner wants a clipping candidate, current source cannot provide one honestly: a reversible recovery operator is a separate design, and a shipped plan preset is closed to this surface by ADR 0034 § 4 (§ 1.7).
4. **Calibration acceptance:** approve or replace the proposed clipping FNR ≤ 2% / FPR ≤ 5% and non-clipping ≤ 10% targets, corpus minimums, and staged rollout. No non-clipping voice or Guard offer should be enabled before this decision.
5. **Jobs compatibility:** approve reader-first/writer-second rollout and the reader release as rollback floor. If arbitrary rollback to a pre-reader build is mandatory, CR8 must stop and redesign storage rather than write `criticReceipt` on existing items.
6. **Review Inbox lifetime:** approve the session-only `job-critic` notification. A durable row requires a job-level aggregate plus explicit durable acknowledgement and should be a separately owned follow-on.
7. **Bundle spend:** the `editor-coach` root is reserved (§ 11 item 8); what remains is approving the **measured** delta after the implementation reports the five budgets and the eager CanvasView/editorStore movement. The 4–7 kB gzip estimate is above the automatic 2 kB stop.
8. **Calibration exposure:** confirm that v1 ships clipping voices enabled and everything else — non-clipping voices and every Guard offer — behind the frozen constant, so the first release is measurement without suggestion (§ 3.11).

> **NOTE (orchestrator RENAME lane, 2026-09-04): the rename this spec is written against has LANDED. `prepareAndRunProviderGoal` is defined in `tests/e2e/agent-run.browser.spec.ts` with eleven provider call sites, and `runInstantLocalGoal` is defined in `tests/e2e/instant-local.agent-run.browser.spec.ts` and used by every admitted-window scenario there. `prepareAndRunAgentGoal` no longer exists anywhere in `tests/`; a rebased tree that still shows it is the wrong rebase point, exactly as this spec says.**

> **DEVIATION (e2e fixer, 2026-09-04):** §10.4 lists "current `Succeeded: … browser download requests initiated …` copy remains exact" among the expectations, and §11.13's Jobs browser scenario asserted that sentence on the `large-artifacts` card. It cannot appear there. `automationJobOutcomeSummary` emits the metric form only for a record that carries a `report` artifact with `metrics` (`src/ui/automation/jobs/automationJobsViewModel.ts:516-541`), and `seedV3Jobs` gives `large-artifacts` fifty-one `file-export` artifacts and no report (`tests/e2e/automation-jobs.home-library.spec.ts:495-503`), so the card truthfully renders the non-metric fallback `Project batch succeeded with 1 selected target.` The exact-copy criterion is met by its existing unit pin (`automationJobsViewModel.test.ts:619`, green), and the Jobs browser scenario now asserts the sentence that fixture actually produces plus the adjacency the scenario's comment only claimed in prose (`p:has-text(…) + details > summary`). Nothing in the product changed; the pre-existing outcome sentence is correct for a record with no report artifact.

## CR8b implementation deviations (2026-09-04; pasted by the orchestrator — the spec's rule 2 forbids the lane)

> **DEVIATION (implementation, 2026-09-04):** §3.8 requires the evidence port to own "its opaque, process-local baseline capability"; current source has exactly one checkpoint-diff capability slot, `agentCheckpointCapabilityRef` at `src/ui/canvas/CanvasView.tsx:5372`, shared with Agent Run's own observation loop, and no port-private alternative exists; implementation therefore ships the port with `diff: null` in v1 — the two perceptual critics report "not measured", which is §3.8's own stated degradation — keeps `diff` in the contract so a private capability drops in without a shape change, and leaves that capability to the lane owning `CanvasActionsContext.tsx` (cr8c, north-star §11.34).

> **DEVIATION (implementation, 2026-09-04):** §3.8's port signature carries only `{documentId, documentRevision, leaseId}`; the inspection metric groups live in `AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1` (`agentEditCritic.ts:79-87`) and the production port is built in `src/automationRuntime/useAutomationRuntime.ts`, which may neither name that module nor take a static value edge into `agent-learn-lazy`; implementation therefore adds `metrics` to `AutomationCriticEvidenceIdentityV1`, flowing from the collector that holds the dynamically imported evaluator.

> **DEVIATION (implementation, 2026-09-04):** §3.8 orders export (step 7) after evaluation (step 6); for an *ordinary* project-batch target the mutations ARE the recipe and its export step is inside it (`runAutomationBatchUnlocked`, `src/lib/automation/recipe/runtime.ts:686-704`), so the after-state can only be read once the recipe has completed; implementation therefore captures the after-state at the lease's closing edge for ordinary targets and exactly at step 5 for adaptive targets, with both inside the one transient lease and the receipt still settling atomically at `finishItem`.

> **DEVIATION (implementation, 2026-09-04):** §3.9 rule 3 ranks other findings by threshold-normalised `salienceBp`, which needs the evaluator's per-code triggers; `AutomationJobCriticDisclosure.tsx` is on §3.1's four-consumer allowlist but the landed scan allowlist admits only `projectBatchExecutor.ts` until the cr8a evidence-feed lane lands; implementation therefore makes `thresholdBpByCriticId` an injected optional input to the pure digest — supplied it ranks exactly as specced and is tested that way; absent, the findings band keeps ordinal order rather than cross-code sorting incomparable bp.

> **DEVIATION (implementation, 2026-09-04):** binding rule 8 and §8.2 assign `agentEditCritic.test.ts` to lane 8a and assign `AutomationJobLiveRegion.tsx` to no lane; 8b needed both — the allowlist entry for its one production dynamic consumer, and the last hop for the aggregate narration sentence; the orchestrator granted both on 2026-09-04, making the allowlist edit itself on `main` (9c4aaf5b) and extending 8b's ownership to one optional `criticSummary` prop on the live region.

> **DEVIATION (implementation, 2026-09-04):** §8.2's documentation group (`CHANGELOG.md`, `docs/manual/ai-and-automation.md`, `docs/manual/accessibility.md`) is outside cr8b's brief and cr5a held the manuals concurrently; the orchestrator confirmed those belong to the CR8 integration landing; no documentation file changed in this lane.

## CR8a-feed implementation deviations (2026-09-04)

> **DEVIATION (implementation, 2026-09-04):** the lane brief's premise that a displayed frame's evidence can be produced "from the run's before/after inspection pair (the sole pair lives there, ~:5923 and ~:6243)" is false for every frame this feed serves. That pair is `expectationBaseline` (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:6034-6053`) and `afterInspection` (`:6355-6371`): both are captured **after** the review has resolved, around the approved mutation, and only when an outcome expectation exists with a non-empty metric-group list — so while a proposal or plan frame is on the canvas the pair does not exist yet, and after it exists the frame is gone. Implementation therefore builds `CanvasReplyMeasuredFrameV1` from the two ports that already ship and adds no capability: the committed half through the store-bound `inspectImage` against the review's own source document (cached by document identity, so scrubbing the rail re-reads only the half that moved), and the speculative half through cr3b's displayed-frame readback `inspectDisplayedTransientFrame` (`src/ui/canvas/CanvasView.tsx:5271-5300`), whose module docblock names CR8's critic as the consumer it exists for. Both are fenced by a monotonic generation and the live lease's owner token; the metric groups are the evaluator's own `AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1`, fetched across the same memoised dynamic edge the voices use, so the workspace names no threshold, metric or critic code.

> **DEVIATION (implementation, 2026-09-04):** § 3.2's `choice` for a rail-scrubbed frame cannot be `shipped-scale`, because the percentage is not available where the frame is measured. `showStrengthFrame` is cr3's published contract and carries `(ownerToken, previewDocument, affectedEffectNodeIds, announceShown)` only (`src/ui/automation/agentRun/proposal/agentProposalStrengthSession.ts`, consumed at `AgentProposalStrengthRail.tsx:367-380`); the workspace never sees the per mille, and inventing a number for a record whose whole purpose is to say which pixels were measured would be the exact dishonesty this feed exists to prevent. Implementation therefore records the unscrubbed frame as `{ kind: 'shipped-scale', scalePercent: 100 }` — cr3a's own proposed position — and a scrubbed one as `{ kind: 'human-handle', fingerprint: <lease>:<frameSequence> }`, which is both true (it is where the hand is) and correct in effect: § 3.2's alternative rule admits shipped scales and presets only, so a hand position is never offered to anybody as an alternative.

> **DEVIATION (implementation, 2026-09-04):** `checkpointDiff` is `null` for every measured frame, so the two perceptual critics report "not measured" — the same reading cr8b recorded for the same reason. There is one checkpoint-diff capability slot (`agentCheckpointCapabilityRef`, `src/ui/canvas/CanvasView.tsx:5372`), it belongs to Agent Run's own observation loop, and a speculative frame has no diff receipt of its own. The field stays in the record so a private capability drops in without a shape change.

> **DEVIATION (implementation, 2026-09-04):** the run-history host site (`AgentInstantCanvasReplyHost`, `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx:283-310`) is **not** supplied with measurements, and 8a's deviation 3 ("readings, no control") is therefore unrealised in this lane. § 3.3 requires predecessor-bound evidence, and the only pair that could supply it is the run loop's — which, per the first deviation above, exists only under an outcome expectation and carries that expectation's metric groups rather than the critics'. Making it honest means unioning `AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1` into both capture sites and keying the result by the marked History command (`markInstantCommand`, `AgentRunWorkspace.tsx:7570`), which changes a capture gate inside the run loop's authority path and is a lane of its own. Supplying two-null records instead would have rendered "8 checks not measured" under every history frame as the shipped state, which reads as a defect rather than as § 3.3's stated degradation; the narrower landing was taken.

> **DEVIATION (implementation, 2026-09-04):** Look's host mount (`src/ui/automation/agentRun/look/AgentLookFindings.tsx:239-256`) is **not** given the prop. Its frame group registers Look's *findings* — regions of the committed photograph — not before/after frames of an edit, and the one thing there that is a speculative frame (the staged correction) is admitted, held and revoked inside `AgentLookController.tsx:441-473`, a cr6-owned file this lane does not own. Threading an optional prop through the presentational component with no caller able to fill it would have landed dead code. Recorded for the orchestrator as a follow-up: with the controller in scope, a Look audition is measurable by exactly the mechanism this lane built.

> **DEVIATION (implementation, 2026-09-04):** § 3.1's dynamic-consumer allowlist is exactly four files, so the workspace may not import the evaluator to learn which metric groups a frame's evidence must carry. Implementation adds one exported loader, `loadAgentCriticInspectionGroupsV1`, to `CriticFrameVoices.tsx` (already the allowlisted dynamic consumer) over the *same* memoised `criticModulePromise`; the workspace imports that function, not the evaluator. The allowlist stays at four, and the alternative — retyping the five group names in the capturing file — would have been a second source of truth for what the critics read.

> **DEVIATION (implementation, 2026-09-04):** wiring cr8b's `thresholdBpByCriticId` made opening the Jobs disclosure await the memoised trigger import alongside the ledger read, which is one microtask turn later than cr8b's five settled-render assertions expected. The disclosure's own suite gained a `beforeAll` that warms the memo once and one extra flush in its `openDisclosure` helper; no assertion changed, and the two reads are issued together rather than in series, so the disclosure's latency is `max(ledger, chunk)` rather than their sum. The first cut kept § 3.1's "one place that maps a code to its threshold constant" literally, by loading `agentCriticRuntimeFromModuleV1` on the same dynamic edge — and that cost **2.03 kB of install precache**, measured: the Jobs surface is precached, so a dynamic edge from it emits the projection module into a chunk the service worker warms at install, which is precisely what § 6.4 forbids ("must not pull the Jobs disclosure or critic projection into install precache"). The disclosure therefore names the eight constants inside its own dynamic callback, and the drift that creates is closed by an equality assertion in its sibling test against the projection adapter's map (which is why that test joins the isolation-scan allowlist). Re-measured: install precache +0.81 kB and the precached URL count unchanged at 64.

## CR8c implementation deviations (2026-09-04; pasted by the CR8c-wire lane — the spec's rule 2 forbids the lane that found them)

> **DEVIATION (implementation, 2026-09-04):** §2.1 constraint 2 requires the Guard commit to be "proven by `isExactAgentCommitWitnessV1` (`agentCommitWitness.ts:11`)", and the exact publication the executor performs carries no `DocumentCommitWitness` for a caller to re-evaluate. The binding proof is therefore the executor's own: `executeExactAgentDocumentCommand` gates its `committed` code on that witness internally, and `commitEditorGuardCorrectionV1` refuses every other code (`src/ui/canvas/editor-coach-lazy/editorGuardCommit.ts:145-159`). Two fences of the Guard's own sit either side of it — the staged node must still fingerprint as the node the operator saw, and `captureAgentMutationCheckpoint` must bind the published document to exactly one fresh History command inside `onExactPublication`. A re-evaluated witness would have been a fourth read of a value the executor already refused to publish without.

> **DEVIATION (implementation, 2026-09-04):** §3.4's `EditorGuardEntryV1` carries a `generation`, and the spec does not say what mints it. It is a monotonic per-mint sequence on the store's ephemeral post-render target (`historyThumbnailTargetGeneration`, `src/state/editorStore.ts:1108-1127`), incremented once per target, so "a newer command supersedes the pending target" is decided by comparing two integers rather than by comparing history indices — which §3.4's own preamble says do not survive branching.

> **DEVIATION (implementation, 2026-09-04):** §3.4 binds the Guard to "a session in which the operator has explicitly selected the keyless local planner", and that fact lives inside `AgentRunWorkspace`, a graph the canvas may not import. It is declared instead as an authority-free session publication in the eager, agent-agnostic contract file both sides already share — `publishEditorCoachKeylessSessionV1` / `useEditorCoachKeylessSessionV1` (`src/ui/canvas/CanvasActionsContext.tsx:519-570`), which fails closed to `false`. cr8c shipped it with **no production publisher**, so the Guard was inert on landing; lane CR8c-wire supplies the publisher (north-star §11.37).

> **DEVIATION (implementation, 2026-09-04):** the Guard's own `checkpointDiff` is `null`, so the two perceptual critics report "not measured" — the same reading cr8b and cr8a-feed recorded for the same reason. The one checkpoint-diff capability an editor surface could reach is Agent Run's own observation baseline, and consuming it would silently steal that baseline; §3.8 forbids exactly that in the Jobs direction. The field stays in the entry so a private capability drops in without a shape change.

> **DEVIATION (implementation, 2026-09-04):** §3.5 stages a correction "through CR1's slot", and cr1's landed transient-document slot is `{ owner, lease }`-keyed. The Guard holds no owner token and minting a second slot is what binding rule 7 forbids, so the two offer-half ports are refused at the seam (`inspectStaged: async () => null`, `showStagedDocument: () => false`, `src/ui/canvas/CanvasView.tsx:5325-5336`). It is unreachable in this build — `AGENT_CRITIC_GUARD_OFFERS_ENABLED_V1` is `false` by north-star §11.19 item 4, so the verification pass that would need those ports never runs — and the controller's own tests drive both halves through injected ports. Wiring them to a real registration belongs to the lane that owns cr1's slot registration.

> **DEVIATION (implementation, 2026-09-04):** §5.3's suggested staged announcement narrates a before-and-after pair ("moved 3.2% of its scale before, 0.8% after"). Only one of those two numbers — the committed finding — is a measurement the evaluator published; the other would be Guard copy about a number no bench authored. `editorGuardStagedAnnouncementV1` therefore carries the shipped command label and the bench's own measured clause once (`src/ui/canvas/editor-coach-lazy/EditorGuardLine.copy.ts:126-136`).

> **DEVIATION (implementation, 2026-09-04):** §8.2 grants the Jobs group for Cut C, and closing cr8b's `diff: null` reading needed one file beyond it: `src/automationRuntime/useAutomationRuntime.ts` (plus `automationCriticEvidencePort.test.ts` and `projectBatchExecutor.test.ts`), where the evidence port is built. The port now mints a checkpoint-diff baseline store nobody else holds, so a Jobs run yields a real ΔE receipt and the digest's clear-batch copy is reachable outside tests. It is deliberately absent from `AutomationCanvasActions`.

> **DEVIATION (implementation, 2026-09-04):** §8.2's documentation group (`CHANGELOG.md`, `docs/manual/ai-and-automation.md`, `docs/manual/accessibility.md`) was left to the CR8 integration landing, as cr8b's own deviation records; no documentation file changed in the cr8c lane.

## CR8c-wire implementation deviations (2026-09-04)

> **DEVIATION (implementation, 2026-09-04):** the eligibility expression is the literal `runSourceChoice === 'local-planner'`, and the two nearby candidates the lane brief offered are both wrong for it. `effectiveRunSource === 'local-planner'` resolves `'auto'` through `resolveAgentRunSourceV1` (`src/lib/automation/agent/local/agentLocalPlanner.ts:149-155`), so it reads an unanswered provider probe, or a build with no provider compiled in, as a keyless *choice* — the default and the absent companion, both named in §2.1 constraint 1's list of forbidden inferences. `instantAvailability !== null` is cr4 Half A's PROVEN-keyless seat and proves a different proposition: that no provider transport exists in this session. It is the right gate for offering a keyless posture and the wrong one for a fact about what the operator selected, and it additionally carries policy and Library conditions the coach has no business reading. `runSourceRef.current` is the live run's locked source, and the Guard speaks about a hand edit made outside any run. The publication is a `useLayoutEffect`, not the brief's `useEffect`, because §3.4 requires that changing the source "synchronously restores any preview and removes the line before provider UI mounts": a passive effect runs after paint and would leave one painted frame carrying a provider intake and a keyless coach together (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:1081-1127`).

> **DEVIATION (implementation, 2026-09-04): the choice §2.1 constraint 1 requires is unreachable on a keyless-only build, and that is a real narrowing of who can see the Guard.** `AgentRunSourceSelector` renders each radio `checked` from the EFFECTIVE source, not from the retained choice (historical predecessor selector, retired by [ADR 0130](../docs/adr/0130-retire-unused-creative-session-gateway.md)). On a build offering no provider — the free/offline static artifact — the local-planner radio is the only option and is already checked, so pressing it fires no change event and `runSourceChoice` can never leave `'auto'`. The Guard is therefore reachable on companion, hosted and BYO-key artifacts, where "explicitly selected" has meaning, and not on the artifact where there is nothing else to select. The lane did not widen the predicate to cover it, because every expression that would have done so is one of the four inferences constraint 1 forbids; the honest fix is a one-line change in the selector (render `checked` from the choice, defaulting to the effective source) and it belongs to whoever owns that provider-seat file. Recorded for the orchestrator.

> **DEVIATION (implementation, 2026-09-04): the Guard could not be reached in ANY browser session, and the fix is one line in cr8c's controller (granted by the orchestrator, 2026-09-04).** The seeding effect set its one-shot latch — `seededRef.current = observation.documentSessionId` — before awaiting the evaluator import, and its cleanup set `cancelled = true` without releasing that latch. React StrictMode's development mount → unmount → mount (the app mounts under `StrictMode`, `src/main.tsx:53`) therefore cancelled the only seed that would ever be attempted: `cache.baseline` stayed `null`, `moduleRef`/`runtimeRef` stayed `null`, and every committed command was dropped by the capture effect's `if (!cache || !module || !runtime || cache.baseline === null) return;`. An instrumented probe over five hand edits recorded `seed-start` once and `seed-inspect` / `seed-done` never. A production build strips the double-invoke, but the same interleaving — any change to `documentSessionId` / `eligible` / `pointerActive` / `document !== null` while the import is in flight — silences the Guard for the rest of that document session there too. The cleanup now reads `return () => { cancelled = true; seededRef.current = null; };`, and a StrictMode-wrapped unit case requires the seed to complete on the remount.

> **DEVIATION (implementation, 2026-09-04): a clean report claimed it had not been measured, and now says it was (granted by the orchestrator, 2026-09-04).** The controller fell through to `EDITOR_GUARD_COPY_V1.missingEvidence` whenever no line code was selected, which is three different facts wearing one false sentence. Driven in Chromium, every hand edit — Auto Levels, Auto Color, Auto Contrast, Equalize, Exposure, Levels, Threshold, Invert — rendered `Guard · This edit was not measured.` while six of the eight critics had returned `clean` and only the two perceptual ones were `notMeasured` (the checkpoint diff is `null` by design). That is §1.2's fail-closed rule inverted: missing evidence must never read as clean, and a clean measurement must never read as missing. The three cases are now separated on the projection, which carries every valid finding in `rows` and every absent code in `notMeasured`: findings that this build does not speak as a line → `Guard · Measured. The readings are below.`; every code unmeasured → the original sentence, unchanged; otherwise → `Guard · Measured. No check reported a movement.` The suppressed-condition case in `useEditorGuardController.test.tsx` moved with it — suppression still produces neither a line about the condition nor an offer, which is what §3.6 requires, but the sentence in its place is no longer a false claim about whether the edit was checked.

> **DEVIATION (implementation, 2026-09-04):** the detail list is de-duplicated. Both perceptual critics describe the same absent ΔE receipt, so a measured edit rendered "Perceptual change: not measured (no ΔE receipt)." twice — and, because `EditorGuardLine` keys detail rows by their text, React logged a duplicate-key warning on every Guard render, which `collectBrowserErrors` fails a browser scenario on. Each distinct reading is now stated once, which is also what the orchestrator's grant asked for ("names the two unmeasured checks once").

> **DEVIATION (implementation, 2026-09-04):** §8.3 assigns `touchConsentInvariant.test.ts` to the orchestrator; the CR8c-wire brief grants it to this lane for one addition. Clause 16 scans `src/ui/canvas/editor-coach-lazy/EditorGuardLine.tsx` — the first surface the AX33 scan reads from outside `src/ui/automation`, because a hand edit outside any run is an editor event — and holds three things: the composite is a labelled `role="group"` and never `role="alert"`; the status line interpolates the copy module and names no program verb of its own (the verb list is applied after the copy module's own call names are stripped, so `editorGuardApproveLabelV1` does not launder one in); and every pointer or focus path reaches `stage`, with exactly one call to the caller's commit behind the click handler's staged check.

> **DEVIATION (implementation, 2026-09-04):** §10.6 names `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts` as a new spec. This lane wrote no new spec file: the two scenarios it owns extend `tests/e2e/agent-run.browser.spec.ts` (the positive half, in the one project whose build offers a provider option to select away from — see the reachability deviation above) and `tests/e2e/editor-canary.spec.ts` (the negative half, an ordinary editing session that never opens Agent Run, asserting both that no Guard composite exists and that `editor-coach-lazy` is never fetched). The calibration corpus spec §10.6 describes is a separate deliverable and remains unwritten.

> **DEVIATION (implementation, 2026-09-04):** §8.2 gives `CHANGELOG.md` "one `[Unreleased]` entry" for CR8, and the critic voices already have theirs — the cr8a-feed lane wrote it when it landed. This lane added one row covering the two surfaces that had none, the Jobs readings and the editor Guard, rather than a second row restating the voices.

> **DEVIATION (implementation, 2026-09-04): the reachability defect recorded above is fixed, and the fix is in the selector's `checked`, not in the Guard's predicate.** `AgentRunSourceSelector` rendered `checked={effective === option.value}` (predecessor selector at 23e01b0a, retired by [ADR 0130](../docs/adr/0130-retire-unused-creative-session-gateway.md)); it now renders `checked={choice === option.value}`. Nothing about §2.1 constraint 1 moved: the publication still reads the literal retained `runSourceChoice === 'local-planner'`, and `'auto'` still publishes nothing. What changed is that `'auto'` no longer *renders* as a selection — the effective source is a resolution, and a resolution painted into a radio both claimed a choice nobody made and swallowed the press that would have made it (a press on an already-checked radio changes no checkedness, so it fires no `change` event and `onChoose` never ran). On the free/offline static artifact, where the local planner is the only card, that was the whole difference between a reachable Guard and a dead one. `'auto'` now checks nothing: this selector has no `auto` radio to check, its visible form is the existing "Chosen automatically…" sentence on the seats that can fall back, and the collapsed summary still names the source in use, so no seat loses the answer to "what would a run use". Every explicit choice renders byte-identically, because `resolveAgentRunSourceV1` returns a non-`'auto'` choice unchanged and choice and effective therefore already agreed wherever the operator had chosen. Proven by mutation in three places: restoring the old expression turns `AgentRunSourceSelector.test.tsx`'s two new cases red, turns `AgentRunWorkspace.test.tsx`'s "registers a keyless choice pressed on the source that was already effective" red (and, with its `checked` assertion neutralised as well, leaves the publication `false` after the press — jsdom reproduces the swallowed event exactly), and makes the Chromium Guard scenario fail on its `editor-coach-lazy` / evaluator fetch gates, which is the shipped defect itself: the coach is never asked for.

> **DEVIATION (implementation, 2026-09-04): the Chromium proof runs on the seat this project can boot, not on the static artifact.** §10's Guard scenario lives in `tests/e2e/agent-run.browser.spec.ts` under `chromium-agent-run`, whose dev server sets `GIMPSHOP_LOCAL_AI=1`; `__LOCAL_AI_COMPANION__` is therefore true and the picker always offers the companion card, so a selector rendering local-planner ALONE cannot be produced there. The scenario instead reproduces the exact code path — `'auto'`, an unanswered companion, the local planner already effective, and ONE press on it — which is the static artifact's entire interaction, and it now asserts the pre-press state (no radio checked, summary already reading `Local planner`) that the old rendering violated. The scenario's Gemini detour, which existed only to manufacture a change event, is gone. A selector with a single card still belongs to `agent-run.shipped.browser.spec.ts` (built standalone preview), which this lane did not run.

> **DEVIATION (implementation, 2026-09-04): twelve unit cases in two files this lane does not own encode the old rendering as a settle gate, and are red until their one-line signal is changed.** `AgentRunWorkspace.localPlanner.test.tsx` (5 cases; gates at `:406`, `:424`, `:471`, `:515`, `:926`) and `AgentRunWorkspace.hostedSource.test.tsx` (7 cases; gates at `:225`, `:249`, `:323`, `:364`, `:415`, `:450`, `:495`) each wait on `await waitFor(() => expect(<radio>.checked).toBe(true))` as a proxy for "the workspace has resolved its transport", with `runSourceChoice` still `'auto'`. That proxy was only ever the effective source wearing a radio; the element that states the effective source is the summary, so the honest replacement in each is `await waitFor(() => expect(screen.getByTestId('agent-run-source-summary').textContent).toBe('<label>'))`. Verified as collateral, not as a product regression: both files are green at 23e01b0a and green with the fix reverted, no assertion about behaviour fails (every failure is the 5 s timeout on that gate), and the full `chromium-agent-run` suite — including every scenario that presses the local-planner radio and now genuinely retains the choice — is 134 passed with the fix. The edit belongs to whoever owns those two files.

## CR8-evidence implementation deviations (2026-09-05)

> **DEVIATION (implementation, 2026-09-05):** §3.3 says the run-history frames "carry a predecessor-bound critic evidence descriptor" and does not say who captures it; cr8a-feed's fourth deviation established that no such pair exists in source, because the run loop's only before/after inspection is gated on an outcome expectation and carries that expectation's metric groups. Implementation widens that gate rather than adding a readback: both capture sites take ONE inspection with the union of `expectationGroups` and `AGENT_EDIT_CRITIC_INSPECTION_GROUPS_V1` (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:6299-6360` and `:6650-6694`), which is what the evaluator's own docblock asks a capture host to do ("a capture host unions these with whatever the outcome expectation already requests, so the critics ride the same single readback rather than adding one", `agentEditCritic.ts:74-78`). The outcome halves are still assigned under their original conditions exactly — `expectationBaseline` only when `expectationForEvaluation && expectationGroups.length > 0`, `afterInspection` only when `expectationGroups.length > 0` — so no verdict moves and no unverifiable outcome becomes graded; the critic half is asked for only while a live Instant grant could mark the edit about to execute, so every provider seat and every window-less run issues zero extra work.

> **DEVIATION (implementation, 2026-09-05):** §3.3's "never recomputed against whichever frame happens to be selected later" needed a mechanism, and the capture is taken several awaits before the mark. Implementation binds the pair at `markInstantCommand` through a pure, total fence in the frames module — `agentInstantRunHistoryReadingV1` (`src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.tsx:110-152`) — which requires the after to BE the published revision, the before to be exactly the revision below it, and both to name the published document; anything else carries no reading at all. Each half therefore travels with the identity it read (`AgentInstantRunHistoryEvidenceHalfV1`), because "the last capture" is not evidence that it belongs to the next mark. The record lives on the witnessed-edit entry, so every path that clears `instantEdits` retires the readings with the window and there is no second lifetime to keep in step; nothing is written to the Library, a receipt, a recipe, or a project file.

> **DEVIATION (implementation, 2026-09-05):** §3.3 and cr8a-feed's fourth deviation both assume the run-history frames are rendered by one seat. They are rendered by two, and only one of them was reachable: `AgentCanvasReplyHost` (the pending-review seat) already forwarded `frameMeasurements`, while `AgentInstantCanvasReplyHost` — the seat `agentInstantCanvasReplyHostV1` selects precisely when nothing is pending, which is the state an ordinary Instant window is in — took no such prop, and `AgentCanvasReplyFrameGroup` has no measurement slot to reach it through. The two forwarding lines were made by the orchestrator on `main` (1876e880) because `AgentRunDecisionRegion.tsx` is a concurrent lane's file; this lane supplies the array through the workspace's existing prop, concatenating the history readings after cr8a-feed's speculative one. Concatenation rather than a merge: a proposal frame and a history frame have different ids, only one frame is ever displayed, and there is no id for which both exist.

> **DEVIATION (implementation, 2026-09-05):** the checkpoint diff stays `null` for a history frame, so the two perceptual critics report "not measured" — the fourth lane in this program to record it, and the first with a different reason. Here the run's own ADR 0031 diff receipt is in reach (`checkpointDiffResultsRef`), and it is refused on purpose: it is computed at the NEXT turn's observation edge and therefore describes the previous mutation, so handing it over would attribute one command's ΔE to another. The field stays in the record so a per-command capability drops in without a shape change.

> **DEVIATION (implementation, 2026-09-05):** the lane brief's discriminating case — a capture whose lease is replaced by a DIFFERENT owner token mid-flight — cannot be driven through the component today: every reachable path that replaces a frame also bumps the measurement generation, which is why the conjunct survived 116 workspace tests as an equivalent mutant. It is not redundant (the admission effect installs a new offer's lease synchronously and bumps no generation; the bump happens later, when that offer's own frame is presented), so implementation extracts the fence as the exported pure predicate `canvasReplyMeasurementIsLiveV1` (`src/ui/automation/agentRun/AgentRunWorkspace.tsx:966-999`) — a third edit region in that file beyond the brief's "mark-time capture and two supplies" — and pins all four of its terms directly. Neutralising the owner-token conjunct now turns `AgentRunWorkspace.instant.test.tsx`'s "discards a capture whose lease was replaced by a DIFFERENT owner" red. Reported rather than hidden: the component's use of the predicate is proven structurally and by cr8a-feed's existing feed cases, not by a case that discriminates the conjunct end to end.

> **DEVIATION (implementation, 2026-09-05):** §10.6 assigns Look's browser proof to `touch-agent-run.browser.spec.ts`, which a concurrent lane owns this wave. Look's chip host is peek-only by `AgentLookFindings`'s own rule — on the desktop column the findings region already IS the accessible twin of the canvas pins — so the reading can only render at phone width. Implementation puts the scenario in `tests/e2e/agent-run.browser.spec.ts` inside a `test.describe` with its own `test.use({ hasTouch, isMobile, viewport: 375 x 812 })`, which scopes the viewport to that block and leaves every other scenario in the file on the project's desktop viewport. It also needs its own fixture: the shipped Look fixture is flat white and therefore already clipped everywhere, so no correction can INTRODUCE clipping over it and the critic would have nothing true to say.

> **DEVIATION (implementation, 2026-09-05):** §3.11 requires three blinded reviewers whose majority label becomes the corpus reference. For the two clipping codes that ceremony would measure human agreement about a question that is not a matter of opinion — §3.11 rollout item 1 says so itself ("a pixel is clipped or it is not — is the one class whose synthetic boundary tests match the physical event"). `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts` therefore adjudicates each trial by an EXHAUSTIVE per-pixel count of the same two frames, written in the spec from the encoded-threshold definition rather than imported, so the reference is a second opinion rather than a second call to the same function; what the corpus then measures is the two things that can actually go wrong between the physical event and the voice, the inspection's stride sampling and the trigger's rounding. The corpus covers the two clipping codes only and calibrates no other code, which is exactly the rollout order §3.11 fixes. Its input is ninety real `Shift+Arrow` presses on the shipped Brightness handle across three fixture families in three browser sessions; no store call is used as input, and the spec's last assertions are that `AGENT_CRITIC_CALIBRATION_V1` is byte-identical to the shipped value, so measuring a rollout can never become approving one.

### CR8-evidence — the clipping calibration measurement (2026-09-05)

`tests/e2e/cr8-critic-calibration.editor-canary.spec.ts`, corpus version
`cr8-clipping-2026-09-05`, run under `--project=chromium-desktop` on a dev build of
`cr8evidence-impl` at `81ebd6e2`. **390 trials** — 130 real `Shift+Arrow` presses on the shipped
Contrast handle over each of three bimodal fixture families, each family in its own browser
session. Adjudication is an exhaustive per-pixel count of the same two frames, written in the spec
from the encoded-threshold definition rather than imported (see the deviation above on why the
clipping class does not need three blinded human reviewers).

| code | TP | FN | FP | TN | FNR (95% Wilson) | FPR (95% Wilson) |
|---|---:|---:|---:|---:|---|---|
| `highlight-clipping-introduced` | 40 | 0 | 350 → 0 | 350 | **0.00** (0 – 0.0876) | **0.00** (0 – 0.0109) |
| `shadow-clipping-introduced` | 40 | 0 | 350 → 0 | 350 | **0.00** (0 – 0.0876) | **0.00** (0 – 0.0109) |

Read honestly, for the owner's § 3.11 rollout decision:

- **The point estimates meet § 11.19 item 4's approved targets** (clipping FNR ≤ 2 %, FPR ≤ 5 %)
  with no error of either kind in 390 trials. The shipped stride sampler and the trigger's rounding
  agreed with the exhaustive physical event on every single frame pair.
- **The false-negative interval does not yet.** With 40 positives the 95 % Wilson upper bound is
  8.76 %, above the 2 % target; tightening it below 2 % needs roughly 150 positive trials per code,
  which is more sweep legs and more fixture families, not a different method. The false-positive
  interval is already inside its 5 % target at 1.09 %.
- **Nothing was enabled.** The run's last three assertions are that
  `AGENT_CRITIC_CALIBRATION_V1` is byte-identical to the shipped value — `clipping: 'approved'`,
  `nonClipping: 'bench-only'`, `corpusVersion: null` — and no non-clipping voice or Guard offer is
  calibrated by this corpus at all. Enabling either remains the one-line owner commit § 3.11 rollout
  items 2 and 3 describe, with these numbers as its evidence.
