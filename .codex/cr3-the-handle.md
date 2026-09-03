# cr3-the-handle — Finish the Edit on the Canvas

The handle turns an agent proposal from a paragraph into something the operator can finish with their own hand: the proposed edit appears on the real canvas, a thin strength rail starts at the proposal or the operator's visible usual position, and every drag frame is a parser-validated speculative document. Releasing the handle approves exactly the displayed, fingerprinted value as one ordinary witnessed edit; it does not grant a range, a second use, a provider shortcut, or permission to trust durable taste data. The first cut is keyless and plan-bound, after a narrow ADR 0034 amendment; ADR 0069 is the later, separately minted authority for an unplanned proposal.

## Binding lane rules

1. **READ FIRST**, in this order: `AGENTS.md` in full, especially Directory layout, Session hygiene, and Guardrails; `PLAN.md` § Open work; this spec in full; `.codex/north-star-canvas-reply.md` in full; post-merge `.codex/cr1-canvas-reply.md` in full; post-merge `.codex/cr2-numbers-are-our-job.md` in full; `docs/agents/spec-authoring.md` in full; `docs/agents/bundle-audit.md` § 5; `docs/agents/e2e-discipline.md` §§ 1–3; ADR 0004, 0021, 0027, 0034, 0065, and 0066; then `.codex/imp36-repair-picked-value.md`. If source or an accepted ADR disagrees with this spec, source or the ADR wins. Stop the affected cut, record the disagreement, and implement only the nearest version that remains lawful.
2. **Do not edit `PLAN.md`.** The orchestrator owns the live plan. Return the paste-ready paragraph required by § 13.
3. **Ownership is absolute.** Create or edit only the positive paths in § 8. Do not opportunistically clean a neighbouring module, rename a sibling's symbol, reflow a shared file, or modify a registration point excluded there. Never use `git add -A`; stage owned paths explicitly.
4. **Spec-then-falsify.** Every `file:line` below was freshly read in worktree `cr3-plan` at `1d0926f3` on 2026-09-03 and remains a hypothesis at implementation time. When one fails, add this exact form to § 1 before coding against the replacement:

   > **DEVIATION (implementation, <YYYY-MM-DD>): <assumption>; current source at `<file:line>` instead does <truth>; therefore this lane built/refused <result>.**

5. **Do not weaken a fail-closed test.** In particular, preserve and deliberately re-pin the test named exactly **“the goal proof is never widened by a variant choice”** as specified in §§ 2 and 10. A gesture-authored exception must prove the one exact released proposal while an adjacent value, replay, forged token, stale document, and provider source still fail.
6. **Provider seats remain byte-for-byte behaviourally unchanged.** Gate the entire handle eligibility path on `runSource === 'local-planner'`. Do not edit a provider transport, provider prompt, consent sentence, consent checkbox, segment counter, sharing chip, or provider test expectation. A provider proposal continues to see today's Preview / Compare Options surface.
7. **No direct mutation path.** Dragging and readback are display-only. A release may only stage the exact proposal and enter the existing `resolvePendingProposalReview('approve')` path; the existing executor, mutation checkpoint, commit witness, native History command, policy, budget, and post-commit verification remain mandatory.
8. **Merge order is cr1 → cr2 → cr3.** Rebase onto a tree containing both accepted sibling specs and implementations before this lane starts. Consume cr1's one agent-agnostic transient slot and phone peek contract; do not create a second CanvasView proposal ref. Consume cr2's preset-born keyless one-step plan; do not fork its intent table or preset resolver. If either prerequisite is absent, stop and report it. cr8 rebases after cr3 and alone owns critic hatching.
9. **ADR order is binding.** The orchestrator must mint the narrow ADR 0034 amendment in § 2 before Cut 1 can let a preset-born value depart from the displayed preset. The implementation may prepare inert rendering and UI before that amendment, but it must not enable release-to-approve. ADR 0069 must be accepted before Cut 2 admits an unplanned gesture-authored value.
10. **Bundle placement is part of correctness.** The rail is a first-use decision surface in the already reserved `agent-review-lazy/` family. CanvasView may expose only a small agent-agnostic dynamic seam; it must not statically import the rail, authority module, taste ledger, or critic. Add exact source pins only when the files exist. A new root is not authorized by this spec.
11. **Preserve deliberately large owners.** ADR 0068 applies: changes to `AgentRunWorkspace.tsx` and `CanvasView.tsx` are narrow composition edits around new modules, not line-count refactors. Never delete an `eslint-disable` comment, and never quote a `REGION_MEMBERSHIP` marker in a new module or comment.

## 1. Evidence

### 1.1 The scaling math exists; the continuous caller does not

`src/automationRuntime/proposalPreviewCoordinator.ts:1-19` states the current preview contract: a disposable branch publishes no revision, History entry, checkpoint, witness, or authority. Its closed previewable family set is exactly three members at `:55-61`:

- `manage-effect`;
- `add-adjustment`;
- `set-layer-properties`.

The rejected set at `:63-78` keeps raster transforms, photo actions, local tools, layer transforms, canvas resize, place-document, selection, spatial work, and export outside this design. The current scale vocabulary is the literal tuple `[50, 100, 150]` at `:233-240`. `deriveProposalStrengthVariants` takes only a request at `:597-607`, selects a family-specific scaler at `:612-632`, and iterates that tuple at `:634-666`.

The part worth preserving is already strict. Each candidate is measured from the registry-neutral baseline or fully opaque layer baseline (`:233-237`), canonicalized and deduplicated (`:634-647`), re-parsed through its family parser (`:648-651`), and SHA-256 fingerprinted (`:652-663`). The current tests pin:

- fixed scales and exact adjustment values in `src/automationRuntime/proposalPreviewCoordinator.test.ts:379-400`;
- clamp/deduplication at `:402-410`;
- opacity, adjustment, and effect scaling at `:412-433`;
- identity and non-scalable refusals at `:435-450`;
- deterministic, parser-revalidatable fingerprints at `:466-484`;
- single-use, live-source selection and forged-member refusal at `:565-614`.

The continuous delta is therefore not a new interpolation algorithm. It is a caller-supplied, integer-per-mille scale over the same scaler, with explicit single-scale and 0% semantics, followed by the same clamp, parser, canonical fingerprint, and source witness.

> **DEVIATION (planning, 2026-09-03):** The north-star shorthand says the rail “covers all three previewable families,” which can be read as every proposal in those families. Current source proves only scalar members are adjustable: a visibility-only `set-layer-properties` proposal and a remove/toggle effect return `no-scalable-delta` in `src/automationRuntime/proposalPreviewCoordinator.test.ts:435-450`; the family scalers are at `proposalPreviewCoordinator.ts:401-469`. The design covers scalar `manage-effect` add/update parameters, scalar `add-adjustment` parameters, and `set-layer-properties.opacityBps`; it leaves visibility, blend-mode-only, remove, and toggle proposals on ordinary review.

> **DEVIATION (planning, 2026-09-03):** The accepted 0–200% rail requires an explicit 0% frame, but the current derivation silently skips every registry-neutral `draft.identity` at `src/automationRuntime/proposalPreviewCoordinator.ts:634-640`. It also copies non-slider/angle parameters without treating them as non-identity at `:382-397`, and layer-properties variants copy `visible` and `blendMode` at `:456-467`. CR3 preserves an explicitly requested 0-per-mille candidate, labels it honestly as the registry-neutral baseline (fully opaque for opacity)—not “Original” and not numeric zero—and admits only magnitude-pure proposals with no orthogonal enum/boolean/visibility/blend delta.

### 1.2 Three serial captures are the current cost and contract

`requestStrengthVariantPreviews` captures one source witness at `src/automationRuntime/proposalPreviewCoordinator.ts:938-960`, then renders each surviving variant sequentially through a disposable branch at `:961-1004`. It retains at most three PNGs under a 1,000,000-byte aggregate (`:48-53`, `:988-1003`) and refuses the whole set if any frame, restore, or liveness check fails (`:970-1013`). The component test proves three branches, three restores, one live branch, and unchanged document/History at `src/automationRuntime/proposalPreviewCoordinator.test.ts:509-538`; aggregate-byte and atomic-failure pins are at `:616-659`.

CR3 stops calling this serial renderer for a handle-eligible proposal. During the migration it keeps the method intact for the provider and slow-device fallback. A handle frame instead asks cr1's single transient slot to display one derived `Document`; it neither encodes nor retains a PNG.

### 1.3 CanvasView already renders speculative documents, but not agent proposals

CanvasView holds transient refs for layer-blend, look-preset, effect-solo, and History scrub previews at `src/ui/canvas/CanvasView.tsx:1084-1089`. Effect-solo activation mints a transient render revision and sets a ref without committing the store at `:1566-1594`; analogous look and blend paths occupy `:1648-1705`. On every dirty animation frame, the render loop chooses a speculative document at `:2112-2129` and passes it to the compositor at `:2132-2144`.

The shared revision helper does exactly the transient stamping this design needs: `withTransientRevision` returns a copied document with a fresh negative render revision at `src/state/effectStateHelpers.ts:44-55`, while `committedRevisionAfterPreview` restores an ordinary positive revision only for commit at `:58-62`. The current exact executors also already compute their result as a pure document before mutation: `afterDocument` builds effect results at `src/lib/automation/agent/layer/agentEffectExecution.ts:49-60`, and `buildAfterDocument` builds adjustment results at `src/lib/automation/agent/layer/agentAdjustmentExecution.ts:130-145`. cr1 owns exposing those semantics as the proposal→Document mapper; CR3 must consume that mapper rather than invoke a commit executor during drag.

That is the pattern, not the CR3 API. cr1 owns the new, agent-agnostic transient-document slot and its `document.id` / committed-revision fence. CR3 must consume that slot through the post-cr1 `src/ui/canvas/CanvasActionsContext.tsx` contract and `src/ui/canvas/CanvasView.tsx` implementation. It must not add an `agentProposalPreviewRef` beside the current refs or import an agent proposal type into CanvasView.

### 1.4 The current inspection reads the store document, not the displayed frame

`inspectImage` begins at `src/ui/canvas/CanvasView.tsx:4337`. It obtains `currentDocument` from `useEditorStore.getState().document` (`:4339-4343`), checks exact object/id/revision identity (`:4345-4355`), and builds every active-layer/selection/document sample from that committed object (`:4370-4408`). The contracts at `src/ui/canvas/CanvasActionsContext.tsx:227-241` and `src/lib/automation/agent/canvasPort.ts:223-242` offer no displayed-transient-frame token.

The existing compositor primitive is safe only at the right call site. `captureCompositeSample(document)` calls `composite(document)` at `src/engine/Compositor.ts:2138-2149`; `composite` reuses its accumulator only when exact document id, layer identity, selection identity, revision, variant, and dimensions match at `:981-995`. Ordinary display calls `composite` and then `present` synchronously at `:876-884`. CR3 therefore does not call the sampler later from an arbitrary async callback and does not add a Compositor API: CanvasView queues a bounded one-shot request, repaints the still-current cr1 frame, and captures immediately after that exact `render` returns in the same animation-frame call stack, where the just-presented accumulator is necessarily the matching cache entry.

That gap matters even before cr8 draws hatching: a result labelled as the rail's displayed 170% frame must never silently contain the committed 100% store document or a later recomposite. CR3 adds a token-bound readback port whose only valid source is that same-tick cr1 display/capture. It returns `null`/a closed stale code if the frame is replaced before the one-shot render, during deferred module setup, or before result delivery; it never falls back to `inspectImage`'s store source. CR3 exposes the port and frame hook, but does not run critics or paint hatching.

### 1.5 The current approval override is review-only and deliberately drops plan proof

`resolvePendingProposalReview` clears the pending review and tears down preview state at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:1950-1966`; it preserves a staged override only for an approve decision (`:1958-1959`). The pending review already carries a preview request at `:1969-2003`. On approval, the run loop consumes `approvedProposalOverrideRef` exactly once (`:4654-4657`) and chooses it as `approvedProposal` at `:4724-4732`.

Today a different variant is explicitly not plan-authorized. `selectStrengthVariant` creates a fresh tool-call proposal, drops the expectation, marks a matched plan as `departed`, and stores the override at `:7154-7185`. Importantly, the preset comparator runs on the provider/local-planner response **before** review at `:4548-4577`; the override is read only after `awaitProposalReview` returns at `:4640-4732`. The later `proposalWasSwapped` block—not the earlier preset comparator—then tears down the plan, removes `approvedPlanStep`, restores ordinary budgets, and revokes standing preview consent at `:4759-4787`. The model's expectation is also dropped for every swapped proposal at `:4817-4829`. The ADR 0034 amendment must therefore leave cr2's original-response comparator exact and narrowly govern that post-review teardown.

The ordinary journal is not a private CR3 receipt. `AgentJournalEntryV1` is a closed provider protocol row at `src/lib/automation/agent/agentRunProtocol.ts:171-174`, and `AgentTurnRequestV1` sends the journal on the wire at `:234`. The workspace itself warns that journalling plan drift would create provider-visible content at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:4583-4589`. CR3 adds no strength journal kind or exact-value row: the existing execution journal, checkpoint, witness, and History provenance remain unchanged, while the only new durable strength data is the bounded local aggregate in § 3.5.

Plan identity is likewise concrete rather than invented. `AgentRunPlanStateV1` has exact steps, cursor, document id, run id, timestamps, and in-memory durability—but no `planId`—at `src/lib/automation/agent/run/agentRunPlan.ts:215-234`. A match captures `steps[cursor]` and produces a new state with `cursor + 1` at `:744-762`. The plan-bound release therefore seals the exact pre-evaluation state/step object and the exact returned post-evaluation state/cursor transition; it never fabricates a string plan id or rewinds a cursor.

The relevant tests are:

- exact selected variant reaches the executor only after a separate Approve in `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:2136-2205`;
- the current unprovable value fails closed at `:2458-2503`;
- a plan variant loses plan proof and relief at `:3048-3168`;
- the real-browser branch/selection flow is pinned in `tests/e2e/agent-run.browser.spec.ts:5128-5304`.

> **DEVIATION (planning, 2026-09-03):** The north-star and held IMP36 note point to `AgentRunWorkspace.test.tsx:1821-1866` for “the goal proof is never widened by a variant choice.” The live test moved to `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:2458-2503`, and its current title is “keeps the goal-value proof literal for a swapped variant: an unprovable strength is rejected fail-closed.” § 10 re-pins it under the required exact title while preserving its refusal arm and adding the narrow exact-release arm.

### 1.6 ADR 0021 supplies a clamp floor, while ADR 0034 forbids the cr2 departure

ADR 0021 deliberately omits parameters, coordinates, handles, and free text from plan steps at `docs/adr/0021-plan-scoped-step-authority.md:47-66`. For an exact matching tool/operation/target, `approvedPlanStep` waives parameter mention only as far as existing closed parser clamps allow (`:81-100`). It describes this authority honestly as “parameter choice within parser clamps inside a matched approved step” at `:140-150`.

That general rule is not enough for cr2's preset-born step. ADR 0034 says the plan card shows every concrete preset value and the operator approves those displayed values at `docs/adr/0034-shipped-preset-plan-steps.md:86-105`; its strict comparator treats any args departure as plan drift at `:107-118`. It then says no one picks a runtime value and explicitly leaves that work to the held IMP36 ADR at `:141-151`. Current workspace behavior agrees (§ 1.5).

> **DEVIATION (planning, 2026-09-03):** The north-star and judged “Scrub, Don't Approve” refine line assume Cut 1 needs no ADR because ADR 0021 already makes parser clamps the floor. Current ADR 0034 is more specific and wins: a preset-born act must equal the values shown on the approved plan card (`docs/adr/0034-shipped-preset-plan-steps.md:101-118`), and runtime value choice is explicitly excluded at `:141-151`. CR3 therefore refuses release-to-approve for cr2 proposals until the orchestrator mints the narrow ADR 0034 amendment drafted in § 2; inert auditioning may land first, but execution may not.

### 1.7 The held IMP36 note is requirements evidence, not authority

`.codex/imp36-repair-picked-value.md:9-24` records why a Compare Options pick has no independent numeric proof and why a repair re-attempt cannot borrow a consumed plan step. Its proposed third channel requires exact args identity, one execution, the closed preview families, and document/revision/run invalidation at `:26-46`. It also requires an explicit expectation decision and unchanged repair accounting.

ADR 0028 cannot be used: `docs/adr/README.md:47-55` shows it is the settled-run-to-Jobs bridge, and the ADR index currently ends at 0068 (`:68-77`). The north-star correctly reserves 0069 at `.codex/north-star-canvas-reply.md:152-155`. The IMP36 repair feature remains held and out of scope; ADR 0069 below borrows its exact one-use proof shape only for an ordinary keyless proposal release.

### 1.8 Current copy and test pins being replaced on the eligible path

The current card at `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx:49-107` renders these exact strings:

- aria label: `Local proposal preview`;
- button: `Preview`;
- button: `Compare Options`;
- busy status: `Rendering local preview…`;
- image alt: `Uncommitted local preview of this proposal` (declared in `src/ui/automation/agentRun/workspace/copy.ts:1045-1046`);
- caption: `Uncommitted preview: <width> × <height> px. Approving above is still the only way to apply this edit.`

The authority sentence is `Previews render locally in a disposable branch that is restored before anything else happens. They apply nothing and consume no run budget.` at `src/ui/automation/agentRun/workspace/copy.ts:1021-1022`. The component test pins both buttons and the exact caption at `src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx:25-50`; `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:2100-2133,2300-2310` pins the alt/region in composition, and `tests/e2e/agent-run.browser.spec.ts:5180-5198` pins them in Chromium.

The strength sheet at `src/ui/automation/agentRun/AgentCandidateContactSheet.tsx:147-359` renders these exact strings that the eligible handle path replaces:

- `Compare Options`;
- `Choose how strong this edit should be. Every option was rendered locally and rolled back. Previewing or choosing changes nothing; approval stays separate.`;
- `Target: <target>`;
- image alt: `Uncommitted local preview: <tier>, <exact values>`;
- `<tier> option`;
- `Edit options`;
- `Selected`;
- `Exact proposed values` or `<N>% of the proposed change`;
- aria label: `Selected option exact values`;
- `Exact values for <tier>`;
- `This keeps the reviewed plan unchanged.`;
- `If you approve this different value, the reviewed plan will end and ordinary one-at-a-time limits will apply.`;
- `These values are outside the reviewed plan. Any approval ends that plan and uses ordinary one-at-a-time limits.`;
- `Use <tier> · <exact values>`;
- fallback button: `Use This Option`;
- `Back to Proposal`;
- `Choosing returns to proposal review. Approve remains the only way to apply the edit.`

`src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx:130-263` pins its Proposed default, one-hero image, exact hand-back, plan/departed copy, focus, Escape, and radio-key behavior. `tests/e2e/agent-run.browser.spec.ts:5180-5304` pins the same controls, one hero, 50/100/150 labels, no mutation before approval, focus restoration, 44 px phone targets, no overflow, exact staged value, and unchanged provider request count.

The separate active-layer opacity candidate sheet in the first half of `AgentCandidateContactSheet.tsx` is not this feature. Its radiogroup and container behavior remain pinned at `AgentCandidateContactSheet.test.tsx:265-280` and must not be deleted.

### 1.9 The taste ledger is bounded, local, and currently forbidden from choosing a default

`src/lib/automation/agent/operation/agentTasteLedger.ts:1-17` defines the current ledger as integer-only, closed-class, local data that may withhold copy but never reorder, preselect, propose, or touch authority. It has a 255 counter cap and a five-sample reporting floor at `:28-46`. A row is `kept`, `undone`, `picks50`, `picks100`, and `picks150` at `:50-67`; recording accepts only the fixed triple at `:196-214`; strict plurality derives a coarse lean at `:232-247`; and its exact parser rejects extra fields at `:259-317`.

Persistence is one `gimpshop:agentTasteLedger` localStorage key at `src/lib/automation/agent/operation/agentTasteLedgerStore.ts:1-52`. Reads do not repair malformed data (`:104-134`), writes return closed failures (`:136-155`), explicit reset removes the key (`:157-175`), and current durable strength recording accepts only 50/100/150 (`:217-227`). No production UI currently imports the ledger outside these modules.

AX27 deliberately forbids redefaulting Compare Options at `.codex/ax27-taste-ledger.md:120-143` and `:346-370`. North-star § 5 renegotiates only that point: a bounded per-mille history may set a visible starting position, never a commit. § 3 specifies the V2 migration and the reset affordance; a ledger read never mints or satisfies the release grant.

### 1.10 Phone, keyboard, and announcements have shipped contracts

Below roughly 900 px, `AgentWorkspaceShell` is a full-height dialog over the canvas by contract at `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-519`. It retains modal focus behavior at `:543-556` and renders a fixed right-side dialog with stable DOM identity at `:740-766`. The touch e2e proves a 323 px-wide modal, `aria-modal="true"`, and no viewport overflow at 375 × 812 in `tests/e2e/touch-agent-run.browser.spec.ts:399-413`. cr1 owns the replacement peek state; CR3 consumes it and adds no second sheet mode.

The existing keyboard increment vocabulary is `0.01` and Shift `0.1` in `src/lib/effect/effectComparison.ts:6-8`; its key helper maps arrows, Home, and End at `:372-390`. The shared Radix slider exposes value, change, commit, and `aria-valuetext` at `src/ui/primitives/Slider.tsx:8-22` and `:73-112`, but it is horizontal and commits arrow changes. CR3 reuses Radix and the numeric constants in its lazy vertical control; it does not change the shared primitive or make every arrow an approval.

> **DEVIATION (planning, 2026-09-03):** North-star § 7 says to extend “the four live regions CanvasView already exposes” at `CanvasView.tsx:7016-7032`. Current `src/ui/canvas/CanvasView.tsx:7013-7037` contains five `aria-live` regions: guide, before/after comparison, look-preset preview, effect-solo preview, and History scrub preview. CR3 uses the generic transient-preview announcement state cr1 adds to one existing region; it adds no sixth region and coalesces drag announcements.

### 1.11 The slow-device rule exists, but its current fuse is ghost-specific

The shipped ghost constants are exactly 24 megapixels and 4,000 ms at `src/lib/automation/agent/ghost/agentGhostStage.ts:23-25`. The current session fuse records a duration and refuses later ghost offers only when it is greater than 4,000 ms at `:189-216`. Unit pins cover 4,001 ms and 6,001 × 4,000 pixels at `src/lib/automation/agent/ghost/agentGhostStage.test.ts:390-421`; the real-browser 6,000 × 4,000 measurement is `tests/e2e/ghost-agent-run.browser.spec.ts:208-236`.

CR3 reuses those exact thresholds, not the ghost's global `lastRenderDurationMs`. Its own session-only handle fuse measures request-to-cr1-displayed-frame settle time. More than 24,000,000 source pixels withholds the rail before import; any handle frame taking more than 4,000 ms clears the transient slot, revokes the pending release token, and returns that proposal to Compare Options for the rest of the tab session. Exactly 24 MP and exactly 4,000 ms remain eligible, matching source comparisons.

### 1.12 Bundle routing uses an existing family root

`docs/agents/bundle-audit.md:84-92` requires before/after build measurements and stops a lane above 2 kB gzip. Its routing rule says decision surfaces reached after Agent Run opens belong to `agent-review-lazy/` (`:93-105`), and exact source paths are pinned only when files exist (`:107-115`). A genuinely new root is an orchestrator transaction across four registration modules and four tests (`:116-119`).

The root is already reserved: `scripts/chunk-policy.ts:120`, `vite.config.ts:499-506`, `scripts/check-bundle-budget.ts:651-675`, and `scripts/sw-build.ts:198,243` all know `agent-review-lazy/`. Current hard budgets—not fresh measurements—are entry 340 kB, boot 524 kB, install-precache 1,126 kB, Agent on-demand 355 kB, and non-Agent on-demand 220 kB at `scripts/check-bundle-budget.ts:125-126`, `:202-240`, `:261-284`, `:285-334`, and `:335-343`. The north-star records the last program-level Agent measurement as 331.42/355 kB at `.codex/north-star-canvas-reply.md:127-133`; this planning lane did not run the forbidden concurrent build, so implementation must remeasure rather than treating 331.42 as current.

> **DEVIATION (planning, 2026-09-03):** North-star § 4.9 says every new surface lands in its own exact-named lazy root. The newer, more specific bundle playbook routes an after-open decision surface to the already reserved `agent-review-lazy/` family (`docs/agents/bundle-audit.md:93-99`) and prohibits casual root proliferation. CR3 requests no new root; it adds exact `MANUAL_CHUNK_SOURCE_PINS` entries in `vite.config.ts` for new files only after they exist.

### 1.13 What was accepted from the five judged proposals

The raw synthesis's CR3 block is `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-synthesis.md:46-51`. This spec keeps:

- **The Live Dial** (`fleet-proposals.md:118-127`): a 0–200% canvas-edge strength axis, full-canvas speculative render, clamp/reparse/fingerprint, and one History entry;
- **Scrub, Don't Approve** (`:243-252`): rAF drag, displayed-frame inspection seam, and plan-bound first cut;
- **Dial It Back, step 1** (`:379-388`): continuous per-mille learning and a visibly remembered starting point;
- **Mood Dial, strength axis only** (`:197-206`): a gesture over pixels, without heterogeneous anchor blending;
- **Aim, parked dial only** (`:162-171`): the handle may start at a supplied/learned position, without an autonomous search loop.

The critic's corrections are honoured: phone peek and keyboard/AT forms are mandatory (`fleet-critic.md:6-12`); pointer-down remains owned by tools except on the rail itself (`:22-24`); layer-target coverage is a prerequisite to retiring the old primary path (`:25-27`); and ADR 0028 is occupied (`:35-38`). Claims of 60 fps, quarter-second search, or 0.8 ms recomposite were not independently measured in this lane and are not acceptance criteria.

> **DEVIATION (planning, 2026-09-03):** The lane map says CR3 “retires Compare Options,” but north-star § 4.1 simultaneously requires provider seats to remain byte-identical, and this lane is required to retain a slow-device fallback. Deleting the sheet or its fixed renderer would break both constraints. CR3 retires Compare Options as the primary UI only for eligible keyless proposals after all three scalar families pass; it preserves the current component and serial path for provider, non-scalable, oversized, slow, missing-slot, and pre-ADR cases. Literal source deletion is deferred until a later owner decision removes every fallback consumer.

### 1.14 Keyless is an exact source value, never a default-build guess

The workspace initializes its live source to Gemini whenever the companion is compiled and to the local planner otherwise at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:706-714`; its long-lived ref repeats that exact distinction at `:736-738`. Hosted and BYO-key choices then resolve through the explicit source selector at `:739-762`. CR3 therefore tests the already resolved pending review/run binding for the literal `local-planner` value at both mount and release. It does not infer keyless from build mode, companion readiness, absence of a network request, or the user's last source choice. Any source change is already represented in `effectivePreviewBindingKey` (`:756-763`) and must revoke the handle session before a frame or release crosses the boundary.

## 2. Authority

### 2.1 North-star § 4 constraints

| Constraint | CR3 treatment |
|---|---|
| 1 · Provider seats byte-identical | Eligibility begins with the literal `runSource === 'local-planner'`. Provider preview UI, transfer/consent copy, transport, arming, counts, and sharing state are untouched. |
| 2 · One native undo + checkpoint + witness | Drag frames are transient. Release stages one exact proposal into the existing approve/executor path. The mutation remains one ordinary command and must satisfy `agentMutationCheckpoint` plus `agentCommitWitness`; no rail function calls the editor store's mutation actions. |
| 3 · The model never authors a number | The base value is a shipped cr2 preset or already-admissible proposal. The only new number is integer `strengthPermille` from a human-operated slider. Scaling is clamped, re-parsed, canonicalized, and fingerprinted before it can be granted. |
| 4 · Restore before autonomy | CR3 is reviewed, not autonomous. No edit lands until a release/Enter gesture; no restore-point exception is requested. If cr4 later auto-commits a rail result, cr4's restore-first rule must wrap it. |
| 5 · Durable data carries no authority | The taste ledger may choose only the initial visible position. The grant is an opaque in-memory one-use object; it is never serialized, reconstructed, or inferred from taste. |
| 6 · Human controls regions | No mask, selection, or regional proposal enters the rail. The existing rejected family list stays closed. |
| 7 · Critics advise | CR3 exposes exact displayed-frame inspection. It does not import a critic, render hatching, change the handle, approve, or reject from a metric. cr8 owns that consumer. |
| 8 · No browser speech | No speech API or microphone path. |
| 9 · Bundle gates | The UI and readback helper are dynamically reached in reserved Agent roots; CanvasView remains agent-agnostic. Before/after five-number measurements and the 2 kB stop are acceptance gates. |
| 10 · ADR 0068 | New controller/model/overlay modules contain the work. Shared large files receive only wiring and lifecycle hooks. |
| 11 · Narrow / count / revoke | The amendment and ADR draft below each identify the narrow source/family/value range, count exactly one use, and enumerate revocation. Existing refusal paths stay visible. |
| 12 · No swipe/ambient consent | Only pointerdown originating on the 44 px rail/thumb followed by its captured pointerup, or focused-slider Enter, can commit. Hover, focus, wheel, canvas drag, pointercancel, pointerleave before capture, and an ambient swipe never resolve review. |

### 2.2 North-star § 5 renegotiations

Two rows apply.

1. **ADR 0027 + ADR 0034 value authorship.** Cut 1 narrowly amends ADR 0034 for an explicitly released value inside one already-approved, matching keyless preset step. Cut 2's ADR 0069 admits the same exact release for an unplanned keyless proposal. Neither path admits model-authored numbers, a new tool/op/target, a non-previewable family, a value outside parser bounds, or a standing range.
2. **AX27 § 1D.3.** The ledger may record `strengthPermille` and set the next rail's visible starting position after five valid samples. It may never resolve a proposal, pre-mint a grant, suppress the release gesture, alter the base proposal, or cross a provider boundary.

The consent, Instant, rolling-budget, regional-selection, and batch-canary renegotiation rows do not apply. CR3 leaves them byte-identical.

### 2.3 Two authority steps, with the honest gate between them

**Cut 1 — approved keyless preset step.** cr2 supplies a one-step local plan carrying a shipped `presetId`. Plan approval authorizes the displayed starting preset; CR3 intentionally adds a second, narrower value-review moment before execution. After the ADR 0034 amendment below is accepted, an exact handle release may retain the live step's tool/operation/target proof while replacing only that step's displayed params. The parser remains the range floor. The grant is one proposal, one use, and one exact plan-state/step/cursor transition. A nonmatching or stale release remains ADR 0013 plan drift.

**Cut 2 — unplanned keyless proposal.** Only after ADR 0069 is accepted, an ordinary keyless proposal in the same scalar family set may use the exact gesture grant to satisfy numeric authorship without manufacturing a plan. Every other execution-policy term stays unchanged. Provider and repair paths remain excluded unless a later ADR explicitly adds them.

### ADR draft

#### Required narrow amendment to ADR 0034 before Cut 1

The orchestrator must append the following accepted amendment to `docs/adr/0034-shipped-preset-plan-steps.md` and update the ADR's index metadata in its own commit. CR3 must not edit either file.

> **2026-09-03 amendment — one released strength inside one approved keyless preset step.**
>
> ADR 0034 Decision 4's exact displayed-act comparator remains the default. It gains one narrow exception for `runSource === 'local-planner'`: after the operator has approved a preset-bearing plan card, and before that exact pending step executes, the UI may ask the operator to author a replacement magnitude with the Canvas Reply strength handle. The starting preset remains displayed and is the 1000-per-mille reference. The handle may preview and release 0–2000 per mille of the preset delta. A release preserves the same tool, operation, target, and proposal family, passes the same closed parser clamps, and carries a canonical fingerprint over the exact resulting args. Zero means the operation registry's neutral baseline (fully opaque for opacity), never an unscaled numeric zero or a promise to restore the current document.
>
> This is a second explicit review of the value, not authority inherited from the preset and not model authorship. The existing ADR 0034 comparator remains exact and continues to evaluate the original response proposal before review; this amendment does not change preset resolution or `pinAgentPresetPlanEvaluationV1`. After review returns an approved changed proposal, the later swapped-proposal teardown may retain the captured `approvedPlanStep` only when the run loop atomically validates and consumes the staged one-use `AgentProposalStrengthReleaseV1` for the current run, action, original step/plan cursor transition, document object/id/revision/generation, source proposal fingerprint, released proposal fingerprint, and integer strength. A mismatch takes the existing post-review plan-drift teardown; there is no fallback from failed gesture proof to the preset or to ordinary numeric proof.
>
> **Narrow:** local planner only; one already-approved preset step; the magnitude-pure scalar portions of `manage-effect`, `add-adjustment`, and `set-layer-properties.opacityBps`; no new tool, operation, target, class, or range. **Count:** one release, one pending proposal, one plan step, and at most one ordinary mutation/checkpoint/witness/History entry; the existing executor no-op outcome produces zero. **Revoke:** Escape, pointercancel, Stop, source change, pending-review replacement, exact plan/step object or before→after cursor transition mismatch, document object/id/revision/generation change, base or released fingerprint change, slot replacement before the displayed-frame proof is sealed, slow-device withdrawal, unmount before handoff, first consume, or any failed admission. The normal slot teardown after a successful sealed handoff does not revoke the staged token; that token remains usable only by the already-resumed review promise and is consumed before its plan-proof exception.
>
> The plan's original magnitude expectation is not reused. For a positive scalar release, only an `increase`/`decrease` assertion's metric and direction may survive, with its magnitude widened to the valid direction-only band `[1, 10000]`; `within`, `unchanged`, diff-only, empty, and 0% expectations are dropped. No pre-authorized repair grant is minted for a changed strength.
>
> This amendment supersedes ADR 0034's sentence “no one picks a value at run time” only for the exact keyless plan-bound gesture above. Shipped preset resolution, card display, ordinary exact matching, provider plans, budgets, preview consent, checkpoints, witnesses, repair arithmetic, and every non-handle step are unchanged. Durable taste data may choose where the visible handle starts but may never satisfy, recreate, or extend the token.

#### Normative amendment to AX27 § 1D.3

North-star § 5 already authorizes this non-ADR preference renegotiation; the implementation lane must cite CR3 as the superseding decision and must not edit the historical `.codex/ax27-taste-ledger.md` spec.

> AX27 § 1D.3's rule that strength memory may only withhold is narrowed for the Canvas Reply handle. The local closed-class ledger may record one bounded integer-per-mille aggregate after one successfully witnessed handle commit and, after five samples, may set the next handle's visible starting position. **Narrow:** no free text, exact proposal, frame, goal, person, provider, timestamp, or reusable grant is stored; the aggregate cannot change the proposal, policy, plan, token, execution, ordering, or visibility of the 100% reference. **Count:** at most one aggregate update per valid commit witness; preview, decline, failure, undo without a witnessed commit, read, hydration, and initial positioning write nothing. **Revoke:** Reset clears that operation class's strength aggregate, malformed/unavailable storage falls back to 100%, and removing the V2 reader restores AX27's old behavior without changing execution. A displayed usual value is preference evidence only and never a commit.

#### ADR 0069 — Gesture-Authored Strength for One Keyless Proposal

**Status:** Proposed. Owner acceptance and an orchestrator-minted `docs/adr/0069-gesture-authored-proposal-strength.md` are required before Cut 2. This draft does not itself grant authority.

**Context.** The execution policy currently proves numeric mutation arguments from literal goal text or from a matching ADR 0021 approved step. Compare Options can derive, clamp, parse, fingerprint, and display a different proposal, but selecting one grants nothing. `src/lib/automation/agent/local/agentLocalPlanner.ts:34-43` therefore says a value the operator never typed can never execute, and `AgentRunWorkspace.test.tsx:2458-2503` pins the refusal. The operator-held handle is a third authorship source: the operator directly chooses a bounded multiplier while looking at the exact speculative pixels. That source is stronger than model prose for the chosen magnitude but must not become permission for any neighbouring number.

**Decision.** Add one in-memory admission channel named `operatorReleasedProposal`, represented by an opaque `AgentProposalStrengthReleaseV1`. A release counts as operator authorship for the exact resulting numeric args and only for the call bound into that token. The policy may use it solely to replace the `locallyBindsNumericValue` term for those exact args; policy Block/Ask decisions, tool declaration, operation/target proof, parser validation, side-effect class, run budgets, document/resource bindings, execution gate, checkpoint, witness, and result review remain unchanged.

The grant has this semantic shape; the concrete implementation may use private fields/WeakSet identity so callers cannot construct it:

```ts
type AgentProposalStrengthReleaseV1 = Readonly<{
  kind: 'agent-proposal-strength-release-v1';
  source: 'local-planner';
  family: 'manage-effect' | 'add-adjustment' | 'set-layer-properties';
  authority:
    | Readonly<{ // admitted only by the ADR 0034 amendment
        kind: 'approved-plan-step';
        planBefore: AgentRunPlanStateV1;
        planAfter: AgentRunPlanStateV1;
        step: AgentPlanStepV1;
        cursorBefore: number;
        cursorAfter: number;
      }>
    | Readonly<{ kind: 'unplanned-keyless' }>; // admitted only by ADR 0069
  runId: string;
  actionId: string;
  documentId: string;
  expectedDocument: Document;
  expectedRevision: number;
  documentGeneration: number;
  sourceProposalFingerprint: Sha256Hex;
  releasedProposalFingerprint: Sha256Hex;
  strengthPermille: number; // safe integer, 0..2000; 0 is registry-neutral
  displayedFrameProof: object; // opaque cr1 proof sealed from the exact live lease/frame
}>;
```

The shared token shape does not merge the authorities: the ADR 0034 amendment is the sole reader of `authority.kind === 'approved-plan-step'`, while ADR 0069's policy option accepts only `authority.kind === 'unplanned-keyless'`. Either reader rejects the other member. The exact plan objects are in-memory identity witnesses, never serialized plan authority.

**Narrow.** Admission requires all of the following:

1. `runSource === 'local-planner'`; no Gemini companion, hosted proxy, BYO-key browser provider, reviewed procedure, job, recipe, or external-command path may supply it.
2. The base proposal already passed normal correlation, proposal parsing, family classification, and every nonnumeric preflight check. The token cannot turn a refusal into a proposal.
3. Family is one of the three current previewable families, and the concrete change is magnitude-pure: manage-effect add/update numeric registry slider/angle params and optional opacity, add-adjustment numeric registry slider/angle params and optional opacity, or layer opacity alone. A proposal mixing those fields with an enum, boolean, visibility, blend-mode, remove/toggle, selection, raster, spatial, export, destructive, or external delta refuses.
4. `strengthPermille` is an uncoerced safe integer from 0 through 2000. The implementation scales the delta from its registry-neutral baseline using `strengthPermille / 1000`; 1000 is the proposed value, while 0 is the registry-neutral value rather than numeric zero or the current document. The same family parser must accept the complete result after clamps.
5. The output has the same family, tool, operation, target, and bindings as the source. Only scalable numeric fields may differ. Canonical SHA-256 fingerprints cover `{ family, proposal }` after reparse. A clamped collision is the same concrete proposal, not two grants.
6. At mint, the source object/fingerprint, pending review/action, run id, document object/id/revision/generation, and cr1 slot lease/frame all still match. At consume, the source/released fingerprints, approved review handoff, run/action, and document identities still match. The exact displayed-frame proof was sealed while the slot was live, so ordinary successful slot cleanup after handoff need not keep a UI lease mounted; replacement, loss, or context failure before sealing refuses.

**Count.** One pointer-release or focused Enter gesture mints at most one token and stages one atomic `{ proposal, release }` handoff object. `resolvePendingProposalReview('approve')` resumes the owning run loop; that loop reads and clears the one handoff ref, validates the token, and consumes it immediately before the plan-proof exception (Cut 1) or exact numeric-authorship policy option (Cut 2), before any baseline read or executor attempt. Consumption happens successful or not and authorizes one exact call, which may produce at most one native History command and follows the same mutation-unit accounting as the base call. CR3 adds no journal kind, protocol field, or exact-value provenance row: the existing execution journal, mutation checkpoint, commit witness, History entry, and result review remain the provenance chain. If no commit witness is minted, no taste sample is written.

**Revoke.** Before sealing, the token cannot exist; Escape, pointercancel, slot/frame replacement, context loss, slow-device withdrawal, or unmount simply refuses minting. Once staged, the nonserializable token dies on Stop/Clear/Revise; source/profile change; approved-review handoff mismatch; document object/id/revision/generation drift; run/action/plan transition drift; base/released fingerprint mismatch; execution-owner conflict; first consume; or any failed assertion. The successful handoff's ordinary transient-slot cleanup is not a second consent event and does not revoke the sealed proof. Revocation restores ordinary policy and never falls through to a looser proof.

**Displayed-frame proof.** The released fingerprint is not mintable until cr1 reports that exact frame as displayed and seals an opaque proof tied to its live lease, sequence, source revision, transient revision, and fingerprint. A readback/critic result may advise the operator but is not a term of admission. A missing or stale displayed frame refuses the release and leaves the review open; it never substitutes the committed store document. After a successful seal and review handoff, UI teardown may clear the speculative slot while the run loop consumes that proof; document/run/action drift still revokes it.

**Expectation.** A changed-strength proposal does not inherit the model/preset's magnitude band. At 0 per mille, drop every expectation because registry-neutral may move the current document in either direction. Above 0, when every retained assertion is an inspection-sourced `increase` or `decrease`, keep metric and direction only and use `[1, 10000]`; drop all other assertions. This is outcome evidence, not admission. Pre-authorized repair is always off for a changed-strength release. ADR 0026's 3-per-target / 8-refund arithmetic and destructive/external exclusions are byte-unchanged.

**Taste.** A successful witnessed commit may best-effort record the released per-mille value under the existing closed operation class. Taste is local preference evidence only. It may move the next handle's visible starting position after the minimum sample and may be reset by the operator. It never enters a provider request, proposal, policy option, token, plan, checkpoint, or witness.

**Supersession.** This ADR narrowly supersedes the absolute sentence at `agentLocalPlanner.ts:37-38` and the old refusal-only interpretation of the pinned workspace test. The replacement invariant is: *a model-authored number remains insufficient; an exact number typed by the operator, a displayed shipped preset under its plan rule, or an exact one-use keyless handle release may satisfy numeric authorship.* The test is re-pinned as “the goal proof is never widened by a variant choice”: only the exact tokenized release is admitted, never a neighbouring variant or reusable range.

**Not decided / not granted.** This ADR does not cover provider proposals, repair re-attempts, automatic search/Aim, critic-selected values, taste-selected commits, centaur edits, persistent grants, a generic numeric picker, or a new command. `.codex/imp36-repair-picked-value.md` remains held; a repair-specific ADR must separately handle consumed plan cursors and convergence accounting.

**Alternatives rejected.** A workspace-minted one-step plan launders an unplanned value and misuses cursor semantics. Editing goal text destroys the reviewed request and resets run identity. Treating all parser-clamped values as approved grants a range instead of one hand-authored point. Committing through Properties instead of the executor loses Agent Run's checkpoint/witness/provenance chain. Letting a critic stop or select the handle converts advice into authority. Keeping fixed thumbnails avoids the authority decision but does not create the Canvas Reply moment.

**Consequences and rollback.** The authority increase is one literal policy option plus one closed, exact consumer. Removing the option/member restores the former refusal without migrating durable data. The per-mille ledger may remain as inert preference history because it never grants authority. Provider behavior and bytes-on-wire remain unchanged. Any implementation that cannot prove exact token consumption must leave Cut 2 disabled.

## 3. The decision

### 3.1 Cut 1A — make scaling a caller-supplied per-mille operation

Generalize `deriveProposalStrengthVariants` in `src/automationRuntime/proposalPreviewCoordinator.ts`; do not write a second scaler. Replace the closed output type's 50/100/150 union with a safe-integer per-mille value and pass a bounded caller list:

```ts
export const PROPOSAL_STRENGTH_MIN_PERMILLE_V2 = 0;
export const PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2 = 1_000;
export const PROPOSAL_STRENGTH_MAX_PERMILLE_V2 = 2_000;
export const PROPOSAL_STRENGTH_MAX_REQUESTED_VARIANTS_V2 = 3;

type ProposalStrengthScaleRequestV2 = Readonly<{
  strengthsPermille: readonly number[]; // 1..3 exact safe integers, each 0..2000
}>;

interface ProposalStrengthVariantV2 {
  readonly strengthPermille: number;
  readonly family: ProposalPreviewableFamilyV1;
  readonly exactValues: readonly ProposalStrengthVariantExactValueV1[];
  readonly fingerprint: Sha256Hex; // canonical reparsed { family, proposal }
  readonly proposal: unknown;
  readonly request: ProposalPreviewableRequestV1;
  readonly atNeutralBaseline: boolean;
}
```

`deriveProposalStrengthVariants(request, scales)` remains pure. It validates the scale list before classifying or hashing: dense array, length 1–3, no symbols/extra keys, uncoerced safe integers, bounds inclusive. It also proves magnitude purity: `manage-effect` / `add-adjustment` may carry only numeric registry slider/angle fields and optional opacity as mutable magnitude; `set-layer-properties` must carry opacity and no `visible` or `blendMode`. A non-slider/angle parameter, even one that looks harmless, refuses because an update cannot prove its document-relative neutrality from this registry-only function. It multiplies the existing delta by `permille / 1000`, applies existing clamps, re-parses, canonicalizes the **reparsed** proposal, and fingerprints it. Canonically identical clamp collisions deduplicate. An unknown family, invalid proposal, invalid scale list, mixed-magnitude proposal, or source with no scalar delta returns a closed code and no partial results.

0 per mille is a previewable neutral-baseline endpoint only when the source proposal has a genuine magnitude-pure scalar delta. It must not be dropped merely because derived numeric fields reach registry defaults. It is marked `atNeutralBaseline: true`, rendered through cr1 as the reparsed scaled proposal, and may differ from the current document—for opacity, 0% means fully opaque. Releasing it follows the same exact approve/token/executor path as every changed value. If the checked mapper/executor proves that concrete proposal is a document no-op, it returns the existing no-op outcome and creates no synthetic History entry or taste sample. A source proposal already at its neutral baseline still returns `no-scalable-delta`.

During the interim, `requestStrengthVariantPreviews` passes `[500, 1000, 1500]` and preserves today's aggregate cap, serial lifecycle, and sheet output. The rail passes one current value. Keep the old exported percent tuple as a deprecated compatibility constant only until every fallback call site has moved; do not silently change its numeric unit.

### 3.2 Cut 1B — one rAF-governed handle session

Create `src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts` for pure geometry, integer quantization, key handling, state transitions, and copy-ready exact-value projection. Create `src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx` as the only painter/controller. Load it with `React.lazy`/`import()` only when an eligible pending review exists; do not statically import it from CanvasView.

The session state is explicit:

```ts
type AgentProposalStrengthSessionV1 =
  | { state: 'idle' }
  | { state: 'preparing'; identity: ReviewIdentity; desiredPermille: number; sequence: number }
  | { state: 'active'; identity: ReviewIdentity; desiredPermille: number;
      displayed: ProposalStrengthVariantV2; frame: DisplayedTransientFrameV1; sequence: number }
  | { state: 'settling'; identity: ReviewIdentity; desiredPermille: number; sequence: number }
  | { state: 'unavailable'; identity: ReviewIdentity; reason: HandleUnavailableReasonV1 };
```

`ReviewIdentity` holds the pending review object, action id, source proposal fingerprint, document object/id/revision/generation, the exact captured plan/step objects plus expected before→after cursor transition for Cut 1, and the cr1 slot lease. It is compared by exact identity as well as scalar ids; no ABA replacement survives.

On pointer or key movement, store only the newest desired integer. One `requestAnimationFrame` callback at a time derives it. If SHA/parser work resolves after a newer sequence, discard it. If current, send the derived proposal/Document through cr1's existing slot and await its displayed-frame acknowledgement, including the reparsed registry-neutral proposal at 0%. Do not call `withRevertedDocumentState`, acquire document isolation, encode PNG, write Zustand document state, push History, or mint an execution token. A new request while one is resolving coalesces to the newest desired value; it does not build a FIFO of stale frames.

On pointerup from a pointer that began on the rail/thumb, or Enter while the slider owns focus:

1. freeze `desiredPermille` and enter `settling`;
2. derive/revalidate the final value again, even if a visually identical cached frame exists;
3. require cr1 to acknowledge that exact variant fingerprint and frame sequence as displayed;
4. require every `ReviewIdentity` field still live;
5. for 1000 whose concrete proposal matches the source, keep the original proposal object and call `resolvePendingProposalReview('approve')`;
6. for any changed Cut 1 value, including 0, mint the plan-bound amendment token, stage one atomic `{ proposal, release }` value in a new `approvedProposalStrengthHandoffRef`, and call `resolvePendingProposalReview('approve')` without consuming the token in the UI callback; leave the existing `approvedProposalOverrideRef` solely to the fixed-options fallback;
7. for Cut 2, stage the same exact pair for ADR 0069's later `operatorReleasedProposal` option;
8. immediately close rail input and release the transient slot through the sealed-handoff path; the staged token—not the UI lease—now belongs only to the resumed run loop.

Immediately after `awaitProposalReview` returns, the run loop must read and clear that single handoff ref before separately consuming the legacy fixed-options override. Both refs being non-null is an invariant breach: clear both, tear down/refuse, and reach no executor. It validates and consumes the token before using its proposal for a plan-proof exception, policy option, baseline read, or executor call. A valid Cut 1 token bypasses only the current post-review `proposalWasSwapped` teardown, retains the captured `approvedPlanStep`, and derives the lawful direction-only expectation; the original ADR 0034 comparator remains untouched. A valid Cut 2 token supplies only exact numeric authorship to policy. A missing, mismatched, already-consumed, or partially staged token follows the current teardown/refusal path and reaches no executor. Normal slot cleanup after sealing does not kill this one resumed-review handoff, but Stop, source/run/action/document drift, or any failed check does.

Every non-approve decision and every run reset/teardown clears the handoff ref just as current code clears the legacy override. A token is never retained for a later review, retry, or repair.

Any failed final derive, display acknowledgement, fence, token mint, or authority check leaves the review open at its original proposal, clears the speculative slot, and announces a closed failure. It never approves the last approximately displayed frame. If a valid released proposal later returns the executor's existing `no-op` outcome, no fake History entry or taste write is manufactured.

### 3.3 Cut 1C — display and read back the same transient frame

Consume cr1's slot; do not fork it. After rebase, extend its generic contract in `src/ui/canvas/CanvasActionsContext.tsx` and the automation-facing type in `src/lib/automation/agent/canvasPort.ts` with an opaque displayed frame reference and one local inspection method. Names may follow cr1's established vocabulary, but the semantics are fixed:

```ts
interface DisplayedTransientFrameV1 {
  readonly lease: object;
  readonly frameSequence: number;
  readonly documentId: string;
  readonly sourceRevision: number;
  readonly transientRenderRevision: number;
  readonly proposalFingerprint: string;
}

type InspectDisplayedTransientFrame = (
  frame: DisplayedTransientFrameV1,
  request: Pick<AgentImageInspectionRequest, 'metrics'> & Readonly<{
    scope: 'document' | 'rect';
    rect?: AgentDocumentPixelRectV2;
  }>,
) => Promise<AgentImageInspectionV1 | null>;
```

CanvasView records a frame as displayed only after the compositor returns from rendering that exact cr1-derived `Document`. The inspection method validates the lease, sequence, document id/source revision/transient revision/fingerprint, loads the existing bounded inspection helper, then validates again and queues one one-shot repaint for that same frame. In the render loop, after `compositor.render(renderDocument, …)` returns and before yielding to another task, CanvasView rechecks the token and calls the existing `captureCompositeSample` or `captureCompositeRectSample` with that exact `renderDocument`. The call reuses the accumulator that was just presented; it is never allowed to initiate a later recomposite of a merely associated document. After CPU evaluation it validates the current token once more before returning.

Only document and document-rect scopes are exposed in V1 because those are pixels from the displayed composite. Active-layer sampling is a different render, and selection sampling adds a mask that was not itself the displayed frame; both remain on ordinary `inspectImage`. Existing max-edge / 65,536-pixel rect bounds remain unchanged. The method must not call the store-bound `inspectImage` as a fallback. When another preview wins the single slot, the canvas context is lost, the committed source changes, or the request misses its exact render tick, the old request resolves null and no cached pixels are reused.

The rail receives `onDisplayedFrame(frame)` for each settled frame. That hook is the only cr8 seam. CR3 renders no finding, warning, color, hatch, or automatic motion from it.

### 3.4 Cut 1D — rail presentation and final copy

The painter is a DOM overlay, not a 2D compositing surface. Use `@radix-ui/react-slider` inside the lazy module, copying the themed track/thumb treatment from `src/ui/primitives/Slider.tsx`; do not expand the shared horizontal primitive. The overlay root is `pointer-events-none`. Only the 44 px rail/thumb/readout region is `pointer-events-auto`, and it captures only a pointer that starts there. The visible track is 2 px, the proposed 100% point is a persistent tick, the initial/usual point is a subtler tick when different, and the thumb/readout use existing tokens—no icon or image asset.

All user-facing strings live in `src/ui/automation/agentRun/workspace/copy.ts`, imported by render sites and tests. Final copy:

- title / region label: `Proposal Strength`;
- instruction: `Drag to choose strength. Release to apply the displayed edit.`;
- slider aria label: `Proposal strength`;
- value text template: `<N>% strength. <Exact value rows>. Not applied.`;
- active announcement: `Previewing <N>% strength. <Exact value rows>. Not applied.`;
- settling status: `Finishing the displayed strength…`;
- zero endpoint: `0% uses this setting’s neutral value. It may differ from the current edit.`;
- usual chip: `Starting at your usual <N>% — Reset`;
- reset success: `Usual strength reset to the proposed 100%. Nothing was applied.`;
- reset failure: `The usual strength could not be reset on this device. Nothing was applied.`;
- source-too-large/slow fallback: `Live strength is unavailable for this document. Compare fixed options instead.`;
- stale frame: `The document changed, so the strength handle closed. Nothing was applied.`;
- authority unavailable before ADR: `You can preview strength here, but applying a different value still needs the gesture-authorship decision.`

Exact parameter rows come from `ProposalStrengthVariantExactValueV1`; never recompute or round values from the visual thumb. Percentage formatting is deterministic: integer percentages have no decimal, otherwise one decimal (`657` per mille → `65.7%`). State hues appear on the border/tick/thumb, never label text.

### 3.5 Cut 1E — per-mille taste, starting position only

Version the strict ledger rather than adding optional fields to V1. Preserve V1 parsing for migration; a read of V1 creates an in-memory V2 view and performs no write. The next explicit successful record writes V2 to the same `gimpshop:agentTasteLedger` key.

```ts
interface AgentTasteStrengthAggregateV2 {
  readonly samples: number;       // 0..255
  readonly sumPermille: number;   // 0..510_000
}

interface AgentTasteClassRowV2 {
  readonly operationClass: AgentOperationClassV1;
  readonly kept: number;
  readonly undone: number;
  readonly strength: AgentTasteStrengthAggregateV2;
}
```

Migrate legacy picks deterministically: treat each 50/100/150 pick as 500/1000/1500 per mille; if their sum exceeds 255, floor-half all three counts together until it does not, then compute `samples` and `sumPermille`. Do not infer order or attach timestamps. V2's exact parser rejects unknown keys, nonintegers, out-of-range sums, `sumPermille > samples * 2000`, duplicates, symbols, and malformed classes wholesale. Its serializer retains canonical class order. At saturation, set `decayedSamples = Math.floor(samples / 2)` and `decayedSumPermille = Math.min(decayedSamples * 2000, Math.round(sumPermille * decayedSamples / samples))`, then add the successful new sample. Never floor-half the two counters independently: `255 / 510_000` would become the invalid `127 / 255_000`. Pin that all-2000-per-mille boundary as well as a nonuniform average before calling the bounded decay correct.

`usualStrengthPermille` is unavailable below `AGENT_TASTE_MIN_SAMPLE_V1` (five). Otherwise it is `Math.round(sumPermille / samples)`, clamped 0–2000. It seeds only the displayed rail position; it does not rewrite the pending proposal, pre-approve, mint a token, or skip the final revalidation/display fence. Show the usual chip only when a valid usual position differs from 1000. Reset clears only this operation class's strength aggregate, retains its kept/undone evidence and other classes, writes by explicit gesture, moves the current rail to 1000, and renders the 100% speculative frame. A malformed/unavailable ledger yields 1000 and no chip.

Record once, best effort, only after the exact released proposal has a valid commit witness. A rejected, declined, stale, failed, unwitnessed, undone-before-witness, preview-only, or executor-no-op release records nothing; a witnessed 0-per-mille commit is a valid sample. Storage failure cannot affect the run and gets only the local reset/record status copy; no retry loop or provider telemetry.

This is the exact AX27 amendment: *the ledger may record an integer per-mille strength aggregate and set a visible starting position after five samples; it may never choose, approve, execute, reorder, hide, or persist authority, and it carries no free text about a person.*

### 3.6 Cut 1F — slow/oversized refusal and fallback

Extract the two ghost thresholds into a small pure module, `src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts`, and re-export them from `agentGhostStage.ts` so AX29 callers remain source-compatible. The handle keeps a distinct module-memory duration fuse. It checks source pixel count before importing/mounting the rail and measures monotonic time from accepted desired value to cr1's displayed acknowledgement.

At `width * height > 24_000_000`, no slot lease is opened. At any measured settle `> 4_000` ms, cancel pending rAF/derivation work, clear the slot, revoke input/token state, mark handle slow for this tab, and show existing fixed Compare Options. Do not store device classification, user-agent data, or duration. Do not run a hidden warm-up. A failure or timeout never commits.

### 3.7 Cut 1G — staged retirement, not a misleading deletion

The migration has three observable states:

1. **Foundation/interim:** until cr1 covers document and layer targets and CR3 browser tests cover all three scalar families, leave Preview and Compare Options unchanged everywhere. The new rail may be test-mounted but is not the primary control.
2. **Cut 1 complete:** for an eligible, plan-bound `local-planner` proposal on a non-slow device, mount the live rail, automatically display its initial frame, hide the Preview/Compare Options block and strength contact sheet, and route release through the ADR 0034 amendment. Provider, non-scalable, oversize/slow, unavailable-slot, and pre-amendment paths keep today's controls and copy.
3. **Cut 2 complete:** after ADR 0069, unplanned eligible keyless proposals join the rail path. The fallback component still remains because provider behavior and the device refusal are binding. Literal deletion requires a later owner decision and replacement fallback; do not delete the unrelated opacity candidate sheet.

No “Agent predicts” line is deleted by CR3. A displayed exact readout is better immediate feedback, but prediction copy remains in the explanation/card until its owning lane deliberately moves it.

## 4. Phone form

At 375 × 812, CR3 inherits cr1's peek state; it does not close or remount `AgentRunWorkspace`. The modal sheet remains the owning dialog and focus trap, but while a handle-eligible proposal is displayed it contracts to cr1's bottom strip. The strip keeps the proposal identity chip, the live exact-value text, and two 44 × 44 minimum controls labelled `Apply <N>%` and `Cancel Strength Preview`; those are the touch/focus twins of Enter and Escape.

The rail is vertical on the right edge of the **visible document bounds**, not the viewport edge or under the toolbar. Its interactive lane is at least 44 px wide; the painted line remains 2 px. It begins 16 px below the visible document top and ends at least 16 px above the peek strip/safe-area inset. If that leaves less than 160 px of usable rail, the handle refuses with the same fixed-options fallback rather than covering the image with a cramped control. The readout sits immediately to the left, clamps within the viewport, uses tabular numerals, and never introduces horizontal page overflow.

Touch behavior is direct and explicit:

1. pointerdown must originate inside the rail/thumb's 44 px hit area;
2. the rail captures that pointer and ignores every other pointer;
3. movement updates at most once per animation frame and the canvas follows;
4. captured pointerup settles and approves exactly the displayed value;
5. pointercancel, lost capture, context loss, orientation/viewport geometry loss, or Escape cancels and restores the proposal without approval;
6. touching or dragging anywhere else remains the active canvas tool's input and never changes strength.

A tap on a specific rail position is an explicit slider gesture and may commit on its captured release. Hover is never required. The 100% and usual ticks are decorative and `aria-hidden`; the slider/readout exposes the information. No long-press, swipe, wheel, pinch, or ambient canvas gesture resolves consent.

Required phone browser proof uses 375 × 812 with touch enabled and asserts: the canvas remains visible above the strip; dialog/modal ownership survives peek and restore; the rail, Apply, and Cancel targets are each at least 44 px; no viewport or workspace overflow; a drag changes the real canvas without document revision/History change; release creates exactly one revision and one undo entry; pointercancel creates none; focus returns to the invoking proposal/next result control; and the provider seat still opens the old full sheet with Compare Options.

## 5. Keyboard and screen-reader form

The Radix thumb exposes one `role="slider"` with `aria-label="Proposal strength"`, `aria-valuemin="0"`, `aria-valuemax="2"`, `aria-valuenow` in normalized strength, and an `aria-valuetext` built from the exact derived values. It is the only rail tab stop. Visual ticks and readout are not duplicate accessibility nodes.

Keyboard behavior is local to the rail and does not use Radix's ordinary `onValueCommit` as approval:

- Left/Down: −0.01 normalized strength (−10 per mille, one percentage point).
- Right/Up: +0.01 normalized strength (+10 per mille).
- Shift+Left/Down: −0.1 (−100 per mille, ten percentage points).
- Shift+Right/Up: +0.1 (+100 per mille).
- Home: 0% registry-neutral preview.
- End: 200%.
- Enter: settle and approve the exact currently displayed value, including registry-neutral 0%.
- Escape: clear the slot, revoke any pending grant, restore 100% proposal review, expand cr1's sheet/column state, and apply nothing.
- Space, Page Up/Down, wheel, and bare character shortcuts do not approve.

The normal and coarse increments reuse `EFFECT_COMPARISON_ARROW_STEP` / `EFFECT_COMPARISON_LARGE_ARROW_STEP` from `src/lib/effect/effectComparison.ts`; pointer values are still stored as integer per mille. Keys clamp, never wrap.

Every focus action has the same audition behavior as pointer movement. Announcement text uses cr1's generic transient-preview live state in an existing CanvasView live region. It is atomic, polite, and coalesced after the most recent displayed frame—never one announcement per raw pointer event and never before that frame is visible. It says, for example, `Previewing 70% strength. Amount −0.15. Not applied.` Settling announces once; successful commit uses the existing mutation/result narration; cancellation or stale refusal announces the relevant final copy once.

If visual exact-value rows truncate, `aria-valuetext` still includes every changed parameter up to the existing proposal-detail bounds, followed by the count of additional settings. The control never uses color, hatching, position, or animation as its only state signal. cr8's future clipping hatch must add measured text to the same value/readout and must remain advisory.

## 6. Byte contract

**Primary root:** existing `agent-review-lazy/`, because the handle is a proposal-decision surface reached only after Agent Run is open (`docs/agents/bundle-audit.md:93-99`). `AgentProposalStrengthRail.tsx`, its model/session helper, and the displayed-frame inspection helper receive exact `MANUAL_CHUNK_SOURCE_PINS` entries for chunk `agent-review` in `vite.config.ts` when they exist. The import from the proposal region is dynamic.

**Learning root:** existing `agent-learn-lazy/` for the newly mounted taste-ledger V2 codec/store and the extracted speculative-render thresholds. Pin only source modules that the build otherwise assigns outside the intended Agent family. A dynamic rail import may fetch this root on first eligible proposal; it remains one of the five roots summed under the same 355 kB Agent fence.

**No new root is requested.** Do not edit `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, or `scripts/check-bundle-budget.ts` to register one. `vite.config.ts` is in scope solely for live exact source pins, not root/fence changes. If post-cr1 source topology makes the rail reachable before Agent Run opens or requires an eager static import from CanvasView, stop: that violates the chosen boundary rather than justifying a root or budget increase.

**Forecast, not measurement:** 1.4–1.9 kB gzip in `agent-review-lazy/`, 0.3–0.6 kB in `agent-learn-lazy/`, and a target rounded delta of 0.00 kB to entry/boot/install-precache. Gross Agent on-demand risk is therefore 1.7–2.5 kB. The implementation must measure; if the summed Agent delta is greater than 2.00 kB, stop and report attribution before landing. First remove duplication and keep optional code behind first use; never raise a fence. The fallback contact sheet cannot be counted as a deletion while it remains reachable.

**Five required before→after numbers:** entry, boot, install-precached JS, summed on-demand Agent Run, and non-Agent on-demand. Quote the gate line and per-root `agent-review-lazy/` / `agent-learn-lazy/` figures. Entry, boot, install-precache, and non-Agent targets are 0.00 kB delta; a content-hash-only change still requires attribution.

**Assets and precache:** no icon import, bitmap, font, WASM, shader, model, or PNG preview is added. The rail is CSS/Radix DOM. Both roots are already excluded from install precache. `CanvasView.tsx` may contain only the small generic method/lease wiring and an `import()` of `src/ui/canvas/agent/agentDisplayedTransientFrameInspection.ts`; no static agent dependency may cross into the eager graph.

## 7. Parity

None. CR3 registers no editor command, changes no command id, exposes no new agent tool, and re-tiers no existing command. The handle selects exact args for an already-declared tool call and uses the current executor. `src/lib/automation/agent/agentCommandParityDecisions.ts` and command reachability tables receive no row. If implementation discovers it needs a “strength” command or a new tool declaration, stop and return that as a scope/authority change instead of editing parity data.

## 8. Scope — file ownership

### Positive ownership — files the implementation lane may create

- `src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx`
- `src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.test.tsx`
- `src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts`
- `src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.test.ts`
- `src/ui/automation/agentRun/proposal/agentProposalStrengthSession.ts`
- `src/ui/automation/agentRun/proposal/agentProposalStrengthSession.test.ts`
- `src/ui/canvas/agent/agentDisplayedTransientFrameInspection.ts`
- `src/ui/canvas/agent/agentDisplayedTransientFrameInspection.test.ts`
- `src/lib/automation/agent/trust/agentProposalStrengthRelease.ts` and its co-located test; Cut 1 may contain only the plan-bound token, and the unplanned policy option must remain absent until ADR 0069 is accepted.
- `src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts` and its co-located test.

Create fewer modules if post-cr1 primitives make one redundant. Do not create a parallel slot, scaler, or inspection implementation just to match these suggested names; record a deviation and reuse the inherited one.

### Positive ownership — existing files the lane may edit narrowly

- `.codex/cr3-the-handle.md` — implementation deviations only.
- `src/automationRuntime/proposalPreviewCoordinator.ts`
- `src/automationRuntime/proposalPreviewCoordinator.test.ts`
- `src/ui/automation/agentRun/AgentRunWorkspace.tsx`
- `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx`
- `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx`
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.tsx`
- `src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx`
- `src/ui/automation/agentRun/AgentCandidateContactSheet.tsx` and `.test.tsx` — only the `AgentProposalVariantContactSheet` symbol/fallback contract; the active-layer opacity sheet is preserved.
- `src/ui/automation/agentRun/workspace/copy.ts`
- `src/ui/automation/agentRun/workspace/copy.policy.test.ts`
- `src/ui/canvas/CanvasActionsContext.tsx`
- `src/ui/canvas/CanvasView.tsx`
- `src/ui/canvas/CanvasView.agentCapability.test.ts`
- `src/lib/automation/agent/canvasPort.ts`
- `src/lib/automation/agent/operation/agentTasteLedger.ts` and `.test.ts`
- `src/lib/automation/agent/operation/agentTasteLedgerStore.ts` and `.test.ts`
- `src/lib/automation/agent/ghost/agentGhostStage.ts` and `.test.ts` — threshold extraction/re-export only.
- `src/lib/automation/agent/agentExecutionPolicy.ts` and `.test.ts` — Cut 2 only, after ADR 0069; the new option may replace only exact numeric-goal binding.
- `vite.config.ts` — live exact pins only; preserve order and comments around sibling pins.
- `tests/e2e/agent-run.browser.spec.ts`
- `tests/e2e/touch-agent-run.browser.spec.ts`
- `docs/AUTOMATION.md`
- `docs/manual/agent-run.md`
- `docs/manual/accessibility.md`
- `CHANGELOG.md` — append one `[Unreleased]` entry without reordering neighbours.

The post-cr1 versions of `CanvasActionsContext.tsx` and `CanvasView.tsx` are shared inherited files. CR3 owns only the displayed-frame readback extension after rebasing; it must preserve cr1's slot, phone peek, data attributes, and AT semantics exactly. The post-cr2 workspace/preset integration is likewise inherited; CR3 owns only the handle review/override path.

### Negative ownership — files the lane must not touch

- `PLAN.md`, `.codex/README.md`, `AGENTS.md`, `CLAUDE.md`, and every `.codex/cr*-*.md` other than this spec.
- `docs/adr/**`, including the ADR 0034 amendment, new ADR 0069, and `docs/adr/README.md`; the orchestrator owns ADR minting.
- cr1's pure proposal→Document mapper and core transient-slot module except through the public contract cr1 exposes. Do not rename, relocate, duplicate, or weaken them. If cr1 places the displayed-readback method in one of those modules, request a serial ownership handoff and record it before editing.
- cr2's `src/lib/automation/agent/local/agentLocalPlanner*.ts`, preset/intent table, preset plan admission/resolver, and their tests. CR3 consumes the emitted preset proposal and does not change word routing.
- cr8's `src/lib/automation/agent/agentEditCritic.ts`, its tests/copy, critic voice table, and any clipping-hatch painter. CR3 supplies only the frame hook.
- cr4's restore-point, Instant, live rewind, History row, and agent-edit chip files.
- `src/ui/primitives/Slider.tsx` and its tests; the vertical release semantics stay local to the lazy rail.
- `src/lib/automation/agent/agentRunProtocol.ts`, provider-turn/protocol files, provider transports, consent modules, repair ledger, repair grant, hosted control plane, and every live-provider fixture/pin. The release token and exact strength must not enter provider-visible journal DTOs; the existing execution row stays unchanged.
- `src/lib/automation/agent/agentCommandParityDecisions.ts`, command manifest/catalog, recipe command declarations, and tool surface.
- `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, and their tests; no new root/fence is requested.
- `src/ui/panels/PropertiesPanel.tsx`, manual effect sliders, editor store mutation actions, compositor/shaders, selection/spatial modules, and `assets/`.

If an excluded path is genuinely required, stop that cut and return the exact need to the orchestrator. Do not expand ownership silently.

## 9. Out of scope — with reasons

1. **Unplanned release before ADR 0069.** It has no lawful numeric-authorship channel. Cut 2 remains compiled off/absent until the ADR is accepted.
2. **Provider proposals.** North-star § 4.1 requires the provider seats to stay unchanged; the owner has not decided whether ADR 0069 should ever extend there.
3. **Repair re-attempt values.** IMP36 has a consumed cursor and convergence-accounting problem the ordinary proposal path does not. `repair-value-picked` and its expectation semantics remain held.
4. **Automatic Aim/search.** No bisection, autonomous dial movement, outcome-target grammar, or repeated render/readback loop. The handle only starts at an explicit proposal/usual position and follows the operator.
5. **Mood-anchor blending.** Heterogeneous preset node bundles have no defined union. CR3 is one scalar axis over one admitted proposal.
6. **Critic hatching and thresholds.** cr8 owns dynamic critic wiring. CR3's displayed-frame hook carries no verdict or authority.
7. **Learning from later Properties edits.** The source cannot reliably attribute an arbitrary manual slider correction to one agent-created parameter; CR3 records only its own witnessed rail release.
8. **Non-scalable proposals.** Visibility, blend-mode-only, remove/toggle, destructive, spatial, selection, export, and raster work remain ordinary review/refusal.
9. **Instant/commit-first or skipping result review.** That is cr4 and needs restore-first authority. CR3 changes the value-review instrument, not durability or review timing beyond the approved plan step.
10. **A synthetic no-op History command.** Zero is a real registry-neutral scaled proposal, not “Original.” If the checked executor finds that any released value already equals the current document, its existing no-op outcome stands; CR3 never manufactures a command merely to satisfy the one-command story.
11. **Literal deletion of Compare Options.** Provider and slow-device fallbacks still consume it. CR3 removes it only from the eligible keyless primary path.
12. **A new lazy root, icon, asset, or compositor cache.** Existing roots and cr1's slot are sufficient. Cache-thrash measurement is a risk/gate, not permission to redesign the engine.
13. **A 60 fps claim.** Frame rate and 0.8 ms recomposite were raw-material observations, not remeasured acceptance evidence. The implementation reports actual settle/coalescing behavior without marketing it as a guaranteed rate.

## 10. Acceptance criteria

### Functional and authority criteria

- **AC-1 — continuous derivation.** A single caller-supplied integer at 0, 1, 657, 1000, 1700, and 2000 per mille yields the expected neutral-delta-scaled values for every scalar family, after clamp/reparse; an explicitly requested registry-neutral 0 is retained and fingerprinted rather than skipped. −1, 2001, floats, `NaN`, coercible strings, sparse arrays, too many scales, non-scalable proposals, and proposals mixing a scalar with enum/boolean/visibility/blend deltas refuse. Fingerprints are deterministic over reparsed concrete proposals; clamp collisions deduplicate.
- **AC-2 — no serial rail captures.** A drag across at least ten positions makes zero calls to `withRevertedDocumentState`, zero PNG encodes, zero History/store mutations, and at most one outstanding rAF derivation/display. The final canvas frame corresponds to the newest sequence.
- **AC-3 — displayed-frame readback.** With the committed document at 100% and cr1 displaying a distinguishable 170% frame, the new port queues the exact 170% token, repaints it, captures in the same render callback immediately after presentation, and reports 170% metrics. A spy proves `captureCompositeSample` receives the exact render-loop `Document` and its `composite` lookup hits the just-presented cached accumulator without a second layer replay; replacing the slot/source before the one-shot tick or during deferred evaluation returns null/closed stale. Another spy proves it never calls store-bound `inspectImage` as fallback. Active-layer/selection scopes refuse.
- **AC-4 — release settles exact pixels.** Pointerup/Enter cannot call approval until the exact final fingerprint is acknowledged displayed. A delayed older hash/frame cannot win. Final derive/display failure leaves review open and applies nothing.
- **AC-5 — one ordinary commit.** Any changed accepted release stages one exact proposal/token pair and calls `resolvePendingProposalReview('approve')` once; exact 1000 uses the existing original-proposal approval path. The resumed run loop atomically clears, validates, and consumes a staged pair before plan proof/policy/execution, then either returns the existing no-op outcome or produces one native History command/revision, passes the existing mutation checkpoint and commit witness, consumes one mutation unit, and leaves no transient slot. Undo removes a committed result.
- **AC-6 — 0/cancel semantics.** Home displays the exact registry-neutral values and never labels them Original. Releasing at 0 stages and consumes the same exact one-use token as another changed value; it creates one witnessed History row and one taste sample only when the checked executor reports a real mutation, otherwise the existing no-op outcome creates neither. Escape/pointercancel/lost capture restore the proposal review and 100% canvas, approve nothing, and revoke all session state.
- **AC-7 — planned authority.** After the ADR 0034 amendment, the original preset response still passes the unchanged exact comparator before review. One matching local release may then bypass only the post-review swapped-proposal teardown, accept only its exact live released proposal, and retain only the allowed captured plan proof. Stale/adjacent/forged/replayed releases tear down/refuse exactly as plan drift. Without the amendment feature flag/accepted record, changed release remains disabled.
- **AC-8 — the goal-proof pin.** Rename/rewrite the current test to the exact title `the goal proof is never widened by a variant choice`. Its first arm preserves today's unplanned/provider rejection. Its second arm proves one exact plan-bound release after the amendment. Its negative arms try a one-per-mille neighbour, same-family forged object, second consume, stale document, stale plan cursor transition, stale displayed frame before sealing, provider source, and simultaneous rail/fixed-option override refs; every one reaches no executor. A positive assertion proves ordinary slot cleanup after a valid seal does not accidentally discard the only handoff. After ADR 0069, add the unplanned keyless exact-success case without weakening those negatives.
- **AC-9 — expectation honesty.** A changed release above 0 retains only inspection `increase`/`decrease` directions widened to `[1, 10000]`; a 0 release drops every expectation, and magnitude, `within`, `unchanged`, diff-only, and invalid/empty assertions always drop. Repair preauthorization remains absent. 1000 uses the original proposal/expectation path unchanged.
- **AC-10 — taste is preference, not authority.** V1 migrates in memory without a read write; V2 exact parse/serialize and bounds pass. Five witnessed releases—including valid 0-per-mille commits—reveal the rounded usual value; fewer than five, malformed, or unavailable storage starts at 100%. Starting at usual performs no approval/mutation. Reset clears only that class's strength aggregate. Failed, unwitnessed, and executor-no-op releases write nothing. Saturating `255 / 510_000` with another 2000-per-mille release decays to a valid bounded `128 / 256_000`, and a nonuniform saturation preserves its rounded mean within one per mille.
- **AC-11 — device fuse.** 24,000,000 pixels and 4,000 ms remain eligible; 24,004,000 pixels and 4,001 ms fall back. A slow settle clears/revokes and never commits. The fuse is tab-memory only and independent from ghost's last-duration state.
- **AC-12 — staged retirement.** All three scalar families pass real-canvas tests before the eligible local path hides Preview/Compare Options. The provider, non-scalable, slow, oversized, missing-slot, and pre-ADR paths retain today's exact controls/copy. The separate opacity candidate sheet remains.
- **AC-13 — phone and AT.** § 4's 375 × 812 assertions pass. § 5's slider role, value text, steps, Enter/Escape, focus, and coalesced announcement pass. No sixth CanvasView live region exists. Canvas tool pointer events outside the rail are unchanged.
- **AC-14 — privacy/parity.** No network/provider call, new tool declaration, editor command, parity row, raw pixels outside Canvas, or durable authority field is introduced. Existing provider request count/copy assertions are byte-identical.
- **AC-15 — bytes.** Five before→after numbers are recorded. Entry/boot/install-precache/non-Agent deltas round to 0.00 kB; the Agent increase is ≤2.00 kB or the lane stops. `agent-review-lazy/` contains the rail/readback helper, `agent-learn-lazy/` contains learning/limits, neither is precached, and CanvasView's sourcemap contains no static rail/taste/critic import.

### Targeted unit/component commands during implementation

Run these after their owned slice, never concurrently with another heavy suite:

```sh
npx vitest run src/automationRuntime/proposalPreviewCoordinator.test.ts
npx vitest run src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.test.ts src/ui/automation/agentRun/proposal/agentProposalStrengthSession.test.ts src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.test.tsx
npx vitest run src/ui/canvas/agent/agentDisplayedTransientFrameInspection.test.ts src/ui/canvas/CanvasView.agentCapability.test.ts
npx vitest run src/lib/automation/agent/operation/agentTasteLedger.test.ts src/lib/automation/agent/operation/agentTasteLedgerStore.test.ts src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.test.ts src/lib/automation/agent/ghost/agentGhostStage.test.ts
npx vitest run src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx src/ui/automation/agentRun/workspace/copy.policy.test.ts
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
npx vitest run src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts src/lib/automation/agent/agentExecutionPolicy.test.ts
```

The last policy command is Cut 2 only. Every command must report zero failed tests and zero unhandled errors.

### E2E pins touched

Update, do not weaken, the current `tests/e2e/agent-run.browser.spec.ts:5128-5304` Preview/Compare proof. Keep it as the provider/fallback pin and add a separate keyless plan-bound test titled `renders and releases one exact plan-bound strength on the displayed canvas`. It must exercise a real WebGL canvas, all three scalar families across subcases, no store/History mutation during drag, exact final release, one undo, stale-frame refusal, and fixed fallback.

Extend `tests/e2e/touch-agent-run.browser.spec.ts` with `keeps the proposal strength handle operable at 375 by 812`; preserve the existing containment assertions at `:399-413`. Do not create a new filename that misses Playwright's routing regex.

Targeted browser commands, after confirming collection:

```sh
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run --list
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run tests/e2e/agent-run.browser.spec.ts --grep "renders and releases one exact plan-bound strength on the displayed canvas"
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run tests/e2e/touch-agent-run.browser.spec.ts --grep "keeps the proposal strength handle operable at 375 by 812"
```

Expected: each exact title is collected once and passes with no page/console errors, no timeout sleeps, one worker, and a quiet checkout.

### Byte and source-shape commands

Record before and after:

```sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
npm run docs:source-pins -- .codex/cr3-the-handle.md
```

Expected: build and gate exit 0; five numbers and per-root attribution are captured; every source pin in this spec resolves or is explicitly a proposed new file; no dead `MANUAL_CHUNK_SOURCE_PINS` entry.

### One serial integration gate

Only after all implementation lanes are merged onto quiet integration `main`, run this sequence with no concurrent editor or test process:

```sh
npm run verify
npx vite-node scripts/check-bundle-budget.ts
npx vitest run --no-file-parallelism
npm run test:e2e:agent-run
npm run test:e2e:agent-run:shipped
```

Expected: every command exits 0; lint has zero warnings/errors; all unit/component tests pass; the full `chromium-agent-run` project passes; the shipped standalone artifact remains provider-free/offline and keeps every Agent root out of install precache. Attribute any failure against a clean pre-CR3 baseline before changing code or tests.

## 11. Verification — the mutation script

The load-bearing guard is **one exact displayed release, never a range**. It is layered: the derivation/fingerprint arm proves which proposal the operator saw; the consume/revocation arm proves only that proposal can borrow numeric authorship once. Both mutations must fail the test named exactly `the goal proof is never widened by a variant choice`.

Before each arm, save byte-identical originals and hashes:

```sh
cr3_mutation_dir="$(mktemp -d)"
cp src/lib/automation/agent/trust/agentProposalStrengthRelease.ts "$cr3_mutation_dir/release.ts"
cp src/automationRuntime/proposalPreviewCoordinator.ts "$cr3_mutation_dir/coordinator.ts"
shasum -a 256 src/lib/automation/agent/trust/agentProposalStrengthRelease.ts src/automationRuntime/proposalPreviewCoordinator.ts
```

**Arm A — exact fingerprint/parser proof.** Temporarily change the release matcher so same family/tool/operation/target is enough even when `releasedProposalFingerprint` or exact reparsed args differ; if the implementation has two guards (token matcher and policy option matcher), neutralize both so this is not an equivalent mutant. Run:

```sh
npx vitest run src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx -t "the goal proof is never widened by a variant choice"
```

Required red: the one-per-mille neighbour or forged exact-args case reaches the acceptance branch/executor. A red caused only by changed copy/type shape is not proof; strengthen the fixture until the wrong proposal would execute absent the guard.

Restore Arm A before Arm B:

```sh
cp "$cr3_mutation_dir/release.ts" src/lib/automation/agent/trust/agentProposalStrengthRelease.ts
shasum -a 256 src/lib/automation/agent/trust/agentProposalStrengthRelease.ts
```

The restored hash must equal the first recorded hash and the targeted command must return green.

**Arm B — one-use and drift revocation.** Temporarily stop consuming the token and bypass the exact document/plan-transition/approved-review-handoff checks at run-loop consumption. Also neutralize the live slot/frame check at pre-seal mint; do not mutate the intentional post-seal slot-cleanup exception. If mint and consume independently validate the same liveness fact, neutralize both copies so this is not an equivalent mutant. Run the same targeted command.

Required red: the second consume, stale-document/plan-transition, or stale-pre-seal-frame subcase is admitted. Again, the intended authority assertion—not a null dereference—must fail; the valid sealed-handoff case stays green until the guard is restored.

Restore and verify:

```sh
cp "$cr3_mutation_dir/release.ts" src/lib/automation/agent/trust/agentProposalStrengthRelease.ts
cp "$cr3_mutation_dir/coordinator.ts" src/automationRuntime/proposalPreviewCoordinator.ts
shasum -a 256 src/lib/automation/agent/trust/agentProposalStrengthRelease.ts src/automationRuntime/proposalPreviewCoordinator.ts
npx vitest run src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx -t "the goal proof is never widened by a variant choice"
```

Both hashes must match their originals and the restored tests must pass. Remove the temporary directory after recording the evidence. If either neutralization stays green, do not claim the guard: the test is observationally equivalent or the supposed guard is not load-bearing.

**Displayed-frame companion mutation.** Separately, make `inspectDisplayedTransientFrame` fall back to `useEditorStore.getState().document` when its frame token is stale. `agentDisplayedTransientFrameInspection.test.ts` AC-3 must go red by returning committed-100% metrics where the fixture's displayed frame is 170%. Restore by saved sha256. This proves the cr8 hook cannot label the wrong pixels, but it is not a substitute for both authority arms above.

## 12. Risks / known failure modes

1. **ADR prerequisite.** Without the ADR 0034 amendment, cr2's displayed preset comparator makes changed release plan drift. Shipping an enabled control before the amendment creates an attractive dead end; keep it audition-only with explicit copy or do not mount it.
2. **Sibling contract drift.** cr1 and cr2 are not present in this planning worktree. Their actual post-merge APIs may differ from the north-star rows. Rebase, cite, and adapt; never create a competing slot or preset route.
3. **Async reordering.** WebCrypto fingerprints may resolve out of sequence. A stale derivation that paints after a newer pointer position makes the canvas lie; sequence and slot-ack checks are mandatory.
4. **Approximate release.** Pointerup can occur between desired-value capture and frame display. Approval must wait for a final exact derive/render acknowledgement, even if that creates a brief `Finishing…` state.
5. **Neutral is not original.** At 0%, numeric fields use registry defaults and opacity uses fully opaque; an update can visibly differ from the current document, and adding a neutral node can still change structure. Copy and tests must never call it Original. The checked executor's existing no-op result—not the rail's percentage—decides whether a History entry exists.
6. **Clamp collisions.** Different per-mille positions can clamp to identical args. Authority fingerprints the concrete proposal, while UI/taste may retain requested strength. Exact-value readout must reveal the clamp; never imply the numeric params kept moving.
7. **Single-slot contention.** A look hover, effect solo, History scrub, or later critic frame may replace the handle. cr1's priority/lease contract decides; a lost lease cancels, never silently reacquires after release.
8. **Canvas context loss/readback mismatch.** A displayed token without live compositor state is invalid. Clear and fall back; never reuse a previous inspection.
9. **Pointer theft.** An overlay with `pointer-events-auto` across the canvas would break brush/selection tools. Only the 44 px rail zone may accept input, and it must release capture on every terminal path.
10. **Accidental keyboard approval.** Radix `onValueCommit` fires for keyboard changes. The rail must distinguish pointer sessions and reserve approval for captured pointerup or Enter; arrow keyup is preview-only.
11. **Announcement flood.** Sixty polite live updates are unusable. Announce settled displayed values, coalesced, and reuse an existing region.
12. **Wrong prior.** An average can be stale or unrepresentative. Its cost is one visible starting position, with 100% tick and Reset always present; it never commits itself.
13. **Storage migration.** V1 is exact-key strict. A careless optional-field edit will mark every existing document malformed. Parse both versions explicitly, migrate in memory, and write only on a human-triggered record/reset.
14. **Provider regression through shared files.** Workspace changes can accidentally hide Compare Options or change expectation/consent behavior for Gemini. Run the existing provider e2e unchanged and key eligibility first.
15. **Slow fallback quality.** A 4,001 ms frame is already a broken interaction. The session fuse must stop further work quickly and leave the old fixed path usable; do not show an endless spinner.
16. **Bundle overage.** The rail, V2 codec, and generic Canvas seam may exceed 2 kB. Exact family pins do not shrink the summed fence. Measure and stop; do not move code merely to make one root look smaller.
17. **Fallback prevents deletion savings.** Net size cannot assume the contact sheet is gone while provider/device routes import it. Report it as retained, not “dead” or “retired” globally.
18. **Expectation laundering.** Rescaling an old magnitude band would turn a model/preset prediction into a claim about a human value. Direction-only is the maximum retained evidence and remains advisory.
19. **Repair crossover.** Reusing a normal release token after a failed/undone edit would bypass IMP36's consumed-cursor and refund rules. Repair state must make the handle ineligible.
20. **Large-file conflict.** `AgentRunWorkspace.tsx`, `CanvasView.tsx`, and `vite.config.ts` are shared merge hotspots. Rebase after siblings, make additive minimal edits, and never overwrite unrelated user changes.

## 13. Report

The implementation lane's final message must contain, in this order:

1. **Outcome and commits:** implementation commit(s), whether Cut 1 and/or Cut 2 is enabled, and the accepted ADR commit(s) it is legally downstream of.
2. **PLAN paragraph:** the exact 3–6 sentence paragraph below with placeholders replaced.
3. **Deviations:** every dated deviation added to § 1, including current source lines and what changed/refused.
4. **Authority evidence:** the exact-release test result, staged-token consume point, plan/policy refusal matrix, provider unchanged proof (including no new journal/protocol field), checkpoint/witness/one-undo evidence, and whether ADR 0069 remained gated.
5. **UX evidence:** desktop and 375 × 812 browser results, focus/announcement behavior, all three scalar-family cases, 0/Escape/pointercancel, and every fallback route.
6. **Taste evidence:** migration/reset/sample-floor results and proof that reading/starting wrote and authorized nothing.
7. **Byte evidence:** all five before→after numbers, `agent-review-lazy/` and `agent-learn-lazy/` attribution, precache/static-boundary result, and the 2 kB decision.
8. **Verification:** targeted commands, exact e2e titles and counts, serial integration sweep, baseline-attributed failures, and all mutation red/restore hashes.
9. **Parity:** state verbatim: `CR3 registers and re-tiers no editor command; agentCommandParityDecisions.ts is unchanged.` Or stop and report the owner decision needed if that became false.
10. **Follow-ons:** cr8 displayed-frame hook, held repair path, provider scope owner call, and literal Compare Options deletion conditions.

Paste-ready PLAN template:

> CR3 makes the keyless proposal visible on the real canvas and lets the operator finish its strength from `<minimum>%` to `<maximum>%`; the accepted release is parser-revalidated, fingerprinted, and committed through the existing checkpoint/witness path as one native undo entry. The plan-bound cut landed after `<ADR 0034 amendment commit>`, while unplanned gesture authorship is `<disabled pending ADR 0069 | enabled after ADR 0069 commit>`. All three scalar preview families are covered; Compare Options remains only for `<provider/non-scalable/slow/oversized/other fallbacks>`, and the per-mille taste ledger changes the visible starting position but never authorizes a commit. Verification: `<targeted tests and e2e counts>`; bundle: entry `<before→after>`, boot `<before→after>`, install-precache `<before→after>`, Agent on-demand `<before→after>`, non-Agent on-demand `<before→after>`, with `<mutation red/restore summary>`.

README row to return unchanged:

```md
| [`cr3-the-handle.md`](cr3-the-handle.md) | Finish the Edit on the Canvas |
```

## 14. Open questions for the owner

1. **Accept the narrow ADR 0034 amendment?** This is the only blocker to Cut 1 release-to-approve for cr2's preset-born plan. Without acceptance, CR3 can ship only inert audition plus the existing approval path at 100%.
2. **Accept ADR 0069, and later extend it beyond keyless?** This spec recommends accepting the keyless-only draft and leaving companion/hosted/BYO-key proposals unchanged. Provider extension is a separate owner decision with new provider/consent evidence, not a CR3 implementation judgment.
3. **When, if ever, may Compare Options be deleted globally?** Current hard constraints require it for provider seats and the mandated slow/oversized fallback. Literal deletion needs an owner-approved replacement fallback and a revision of the provider-byte-identical requirement; CR3 otherwise retires it only from the eligible keyless primary path.
