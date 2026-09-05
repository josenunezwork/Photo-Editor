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
8. **Merge order is cr1 → cr2 → cr3a → cr3b → cr4**, the train in north-star § 11.10. Rebase onto a tree containing both accepted sibling specs and implementations before **cr3b** starts. Consume cr1's one agent-agnostic transient slot, its single on-canvas chip/listbox host, and its **non-modal** phone peek contract; do not create a second CanvasView proposal ref, a second chip host, or a second peek modality. Consume cr2's preset-born keyless one-step plan; do not fork its intent table or preset resolver. If either prerequisite is absent for cr3b, stop and report it. cr1 also edits `AgentRunDecisionRegion.tsx`, so rebase before touching it. cr8 rebases after cr3 and alone owns critic hatching.

   > **REVISION (review, 2026-09-03): the lane splits in two, and its order against cr4 is now stated.** Per north-star § 11.10, **cr3a** is the pure half — the caller-supplied per-mille scaler in `proposalPreviewCoordinator.ts`, the taste-ledger V2 codec/store, the extracted speculative-render limits, and the release-token module — and **may run before cr1/cr2 land**, because its file set is disjoint from theirs. **cr3b** is the surface half — the rail, its session, the displayed-frame readback seam, the decision-region mount, and the run-loop handoff — and requires both siblings merged. **cr3 lands before cr4; cr4 rebases onto cr3.** cr4 owns the Instant posture inside `AgentRunWorkspace.tsx`, the agent History rows, `src/engine/Compositor.ts`, `src/lib/effect/effectComparison.ts` and `pushProjectDocumentVersionIfCapacityV1`, and it inherits this lane's per-mille ledger V2 rather than the reverse. The orchestrator's RENAME LANE (`prepareAndRunAgentGoal` → `prepareAndRunProviderGoal`, plus `runInstantLocalGoal`) runs after cr4 Half A, so every CR3 test calls today's helper unchanged (§ 8, § 10). Effort is XL across the two halves; each half is separately verifiable and separately landable.

9. **ADR order is binding.** Per north-star § 11.9 the orchestrator mints, in this order: the **ADR 0034 second amendment** (opening by naming cr2's own amendment date), the **ADR 0027 § 3 narrowing**, and the **AX33 § 3.5 narrowing** — all three drafted in § 2 — and only then **ADR 0069**. All three amendments must exist before Cut 1 may let a preset-born value depart from the displayed preset **or** let a captured pointer release resolve a review; the implementation may prepare inert rendering and UI before them, but it must not enable release-to-approve. ADR 0069 must be accepted before Cut 2 admits an unplanned gesture-authored value, and the ADR 0027 § 3 narrowing is part of that same gate. The consolidated **AX27 § 1D.3** amendment is orchestrator-owned and covers cr3, cr4 and cr5 together; this lane cites it and drafts none of its own.

   > **REVISION (review, 2026-09-03): three amendments gate Cut 1, not one.** The first draft named only ADR 0034; it left the ADR-altitude rule Cut 2 replaces (ADR 0027 § 3) unamended and the shipped gesture invariant Cut 1 bends (AX33 § 3.5) unnamed, and it wrote a private AX27 amendment the orchestrator now owns.

10. **Bundle placement is part of correctness.** The rail is a first-use decision surface in the already reserved `agent-review-lazy/` family. CanvasView may expose only a small agent-agnostic dynamic seam; it must not statically import the rail, authority module, taste ledger, or critic. A new root is not authorized by this spec, and **north-star § 4.9 (`.codex/north-star-canvas-reply.md:128-142`) is the only byte rule this lane cites**.

   > **REVISION (review, 2026-09-03): `vite.config.ts` leaves this lane's ownership.** North-star § 11.7 gives the orchestrator that file from cr2 onward: CR3 adds no `MANUAL_CHUNK_SOURCE_PINS` entry itself, hands its new-module path list up in § 13, and the orchestrator pins them in one post-merge commit per wave.
11. **Preserve deliberately large owners.** ADR 0068 applies: changes to `AgentRunWorkspace.tsx` and `CanvasView.tsx` are narrow composition edits around new modules, not line-count refactors. Never delete an `eslint-disable` comment, and never quote a `REGION_MEMBERSHIP` marker in a new module or comment.

## 1. Evidence

### 1.1 The scaling math exists; the continuous caller does not

`src/automationRuntime/proposalPreviewCoordinator.ts:1-19` states the current preview contract: a disposable branch publishes no revision, History entry, checkpoint, witness, or authority. Its closed previewable family set is exactly three members at `:55-61`:

- `manage-effect`;
- `add-adjustment`;
- `set-layer-properties`.

The rejected set at `:63-78` keeps raster transforms, photo actions, local tools, layer transforms, canvas resize, place-document, selection, spatial work, and export outside this design. The current scale vocabulary is the literal tuple `[50, 100, 150]` at `:233-240`. `deriveProposalStrengthVariants` takes only a request at `:597-607`, selects a family-specific scaler at `:612-632`, and iterates that tuple at `:634-666`. It then refuses any derivation with fewer than two survivors: `if (variants.length < 2) return frozen({ code: 'no-scalable-delta' as const });` at `:665`.

> **REVISION (review, 2026-09-03): the minimum-two survivor guard is now named.** A caller-supplied list of length 1 — the rail's normal call — would otherwise return `no-scalable-delta` from the shipped function unchanged, and the lane would discover it at its first red test. § 3.1 states the replacement rule.

The part worth preserving is already strict. Each candidate is measured from the registry-neutral baseline or fully opaque layer baseline (`:233-237`), canonicalized and deduplicated (`:634-647`), re-parsed through its family parser (`:648-651`), and SHA-256 fingerprinted (`:652-663`). The current tests pin:

- fixed scales and exact adjustment values in `src/automationRuntime/proposalPreviewCoordinator.test.ts:379-400`;
- clamp/deduplication at `:402-410`;
- opacity, adjustment, and effect scaling at `:412-433`;
- identity and non-scalable refusals at `:435-450`;
- deterministic, parser-revalidatable fingerprints at `:466-484`;
- single-use, live-source selection and forged-member refusal at `:565-614`.

The continuous delta is therefore not a new interpolation algorithm. It is a caller-supplied, integer-per-mille scale over the same scaler, with explicit single-scale and 0% semantics, followed by the same clamp, parser, canonical fingerprint, and source witness.

> **DEVIATION (planning, 2026-09-03):** The north-star shorthand says the rail “covers all three previewable families,” which can be read as every proposal in those families. Current source proves only scalar members are adjustable: a visibility-only `set-layer-properties` proposal and a remove/toggle effect return `no-scalable-delta` in `src/automationRuntime/proposalPreviewCoordinator.test.ts:435-450`; the family scalers are at `proposalPreviewCoordinator.ts:401-469`. The design covers scalar `manage-effect` add/update parameters, scalar `add-adjustment` parameters, and `set-layer-properties.opacityBps`; it leaves visibility, blend-mode-only, remove, and toggle proposals on ordinary review.

> **DEVIATION (implementation, 2026-09-03): the interim `requestStrengthVariantPreviews(request, [500, 1000, 1500])` hand-over in § 3.1 was not built.** § 3.1 assumed the shipped serial sheet could move onto the V2 path unobserved. Current source at `src/automationRuntime/proposalPreviewCoordinator.ts:1153-1180` (post-edit) proves it cannot: V2 adds a **magnitude-purity refusal** that the fixed tuple does not have, and a real shipped proposal fails it — `channel-mixer` with `{ rr, monochrome }` derives three options today and returns `not-magnitude-pure` under V2, so an eligible provider proposal would silently lose its Compare Options sheet. Binding lane rule 6 (provider seats byte-for-byte behaviourally unchanged) and § 3.1's own promise to preserve "today's aggregate cap, serial lifecycle, and sheet output" both forbid that. Therefore cr3a made `scales` an **optional second parameter** on the one shared scaler (TypeScript overloads; one `resolveStrengthScaler`, one family scaler set) and left `requestStrengthVariantPreviews` on the no-argument fixed-tuple mode. Every shipped `scalePercent` pin at `proposalPreviewCoordinator.test.ts:379-673` stays green unedited, and the hand-over becomes a one-line change for the lane that retires the sheet.

> **DEVIATION (implementation, 2026-09-03): the V2 refusal vocabulary needed two codes § 3.1 did not name.** § 3.1 says an "invalid scale list" and a "mixed-magnitude proposal" return "a closed code" without naming them, and the V1 union has no member for either. cr3a added `invalid-scale-request` and `not-magnitude-pure` to a separate `ProposalStrengthVariantDerivationV2` union; `ProposalStrengthVariantDerivationV1` is untouched, so the fallback route's exhaustive switches keep compiling. A scaled candidate the family parser refuses returns `invalid-proposal` for the **whole** request rather than V1's per-variant `continue`, because § 3.1 requires "no partial results" and a caller asking for one position must never receive a different one.

> **DEVIATION (implementation, 2026-09-03): V2 fingerprints carry their own digest domain.** § 3.1 requires V2 to canonicalize the **re-parsed** proposal while the shipped V1 path canonicalizes the pre-parse draft (`:649-653` at entry). Two different statements hashed under one domain would collide into one digest, so cr3a minted `PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2 = 'gimpshop.proposal-strength-variant.v2'` beside the unchanged V1 domain. It also exports `fingerprintProposalStrengthSourceV2(request)` — not named in § 3.1 — so a release can state its `sourceProposalFingerprint` without re-deriving the 1000-per-mille variant; the two are pinned equal by test.

> **DEVIATION (planning, 2026-09-03):** The accepted 0–200% rail requires an explicit 0% frame, but the current derivation silently skips every registry-neutral `draft.identity` at `src/automationRuntime/proposalPreviewCoordinator.ts:634-640`. It also copies non-slider/angle parameters without treating them as non-identity at `:382-397`, and layer-properties variants copy `visible` and `blendMode` at `:456-467`. CR3 preserves an explicitly requested 0-per-mille candidate, labels it honestly as the registry-neutral baseline (fully opaque for opacity)—not “Original” and not numeric zero—and admits only magnitude-pure proposals with no orthogonal enum/boolean/visibility/blend delta.

> **DEVIATION (implementation, 2026-09-03): Cut 1's pending review does not exist for the step it targets — the blocker cr3b could not lawfully clear.** § 2.3 assumes that after `Approve Plan`, cr2's preset-born mutating step reaches a proposal review at which the rail can offer a second, narrower value decision. Current source proves it does not. `evaluateAgentRunPlanProposalV1` returns `timing: 'defer-to-milestone'` for any matched step whose tool mutates and whose class is in `AGENT_PLAN_DEFERRABLE_CLASS_IDS_V1` (`src/lib/automation/agent/run/agentRunPlan.ts:118-126`, `:768-772`) — and **both** classes the handle covers, `non-destructive-effects` and `layer-properties`, are in that list. The workspace then composes that into `deferredToMilestone` as a disjunction (`AgentRunWorkspace.tsx:4894-4915`), so `awaitProposalReview` is never called for that step and no `pendingProposalReview` exists for the rail to bind to. Making it pause would mean removing ADR 0021 Decision 4's plan-approval re-timing relief for exactly these steps — a change to cr2's landed deferral contract and to the plan card's "This approval authorizes N listed edits" promise, in a shared hotspot, that neither this spec nor the ADR 0034 second amendment authorizes. **cr3b therefore built the lawful version and stopped:** the rail mounts on any eligible keyless proposal review, a changed release is admitted only when the run loop captured an approved plan transition for that exact action (`strengthReleasePlanCaptureRef`), and that capture exists whenever the matched step is reviewed rather than deferred — today, when an Agent Operation Policy or another gate forces `deferredToMilestone` false. Cut 1 is therefore lawful and reachable, but narrower than § 2.3 describes. **Orchestrator/owner decision needed:** whether a handle-eligible keyless plan step should be re-timed to `review-now`, and under whose authority.

> **DEVIATION (implementation, 2026-09-03): the plan seat is closed by the SAME guard at two altitudes, so no shipped setting opens it.** The deviation above named one closure and left "force the review with an Agent Operation Policy" as the obvious way round it. It is not: driving that route end to end in the browser proves the policy is a leading guard at plan **admission** as well as at review timing. `admitAgentRunPlanV1` consults `input.policy` per step and refuses the whole plan with `plan-step-policy-review-required` for any class carrying an opinion (`src/lib/automation/agent/run/agentRunPlan.ts:509-511`), so setting `non-destructive-effects` to Ask through the shipped policy editor means the plan card is never offered at all — the run ends at `local planner plan declined` with no card, no approved step, and therefore no capture. Reaching the seat requires `deferredToMilestone` false with `policyDecision === 'no-policy-opinion'` (`AgentRunWorkspace.tsx:4894-4915`), and `planEvaluation.timing` is `defer-to-milestone` for every matched deferrable step, so the disjunction is true whenever the proposal consumes a mutation. Both exits are therefore shut, and the changed plan-bound release stays unreachable until the orchestrator's plan-seat decision. The e2e arm carries this citation in its own scope note so the route is not re-attempted.

> **DEVIATION (implementation, 2026-09-03): two product defects the two browser arms found, each fixed here and pinned by a mutation-proved case.** Both were invisible to the jsdom suite and to every review that read the code rather than ran it. (1) **The mounted latch was one-way.** `useRef(true)` with a cleanup-only effect is silently fatal under the dev build's `React.StrictMode` (`src/main.tsx:53`): the first cleanup clears it and the second mount never restores it, so `fingerprintProposalStrengthSourceV2`, the derive/display pump and the settle all returned early forever. The rail then painted **nothing** — not even a notice, because `markAgentProposalStrengthUnavailableV1` is a no-op on an idle session — which is exactly what both never-run arms saw. It is now armed in the effect body (`AgentProposalStrengthRail.tsx:194-208`), and `survives the StrictMode setup → cleanup → setup remount the dev build performs` goes red when that is reverted. (2) **A grab moved no focus.** `onPointerDown` must `preventDefault()`, which also suppresses the browser's own focus move, so § 4.5's "Escape cancels a live gesture" reached whatever held focus before the grab and did nothing. The grab now focuses the rail's one tab stop (`:628-637`), which is also what lets the arrow keys continue the value the hand just set; § 3.8's ordered chain is unchanged, so a canvas-focused Escape stays editor-owned.

> **DEVIATION (implementation, 2026-09-03): at the proposed position the rail announces cr1's sentence, not a strength reading.** § 5 specifies the `Previewing <N>% strength …` form and cr1 specifies `Showing <title> on <target> … Nothing has been applied`; nothing said which wins. Once the rail actually worked, mounting it re-displayed the same proposal and replaced the NAME of the edit with a reading of a value nobody had moved, which broke cr1's landed pin `shows the exact local proposal on the live canvas` (`tests/e2e/agent-run.browser.spec.ts:5953`) — a pin that could only pass while the rail was dead. `AgentProposalStrengthBindingV1` therefore carries `proposedAnnouncement` (the workspace passes `agentCanvasReplyShownSentenceV1(offer.title, offer.target)`, `AgentRunWorkspace.tsx:7920`) and the rail announces it whenever the displayed position is the proposed 1000 per mille. Only a value the operator moved to earns the strength form. Same live region, same politeness, still one sentence per displayed frame — and returning to 100% honestly returns to cr1's sentence.

> **DEVIATION (implementation, 2026-09-03): a withdrawn rail must withdraw from the peek strip too.** § 3.7 says every fallback "keeps today's exact controls and copy", but the published presentation was gated on `railLive` alone — the SESSION state — not on whether the rail actually mounted. On a phone the order is: the short-band geometry arrives at registration, the band effect marks the session unavailable while it is still `idle` (which `markAgentProposalStrengthUnavailableV1` correctly treats as a no-op), and the session then opens on the fingerprint — so a rail that had already refused to draw went on to relabel cr1's `Approve` as `Apply 100%` and rewire the strip's primary to its own release path. Found by the landed pin `keeps the canvas reachable in phone peek` (`tests/e2e/touch-agent-run.browser.spec.ts:752`), which is why that arm is left unedited. The publish is now gated on `railMounted` — the exact condition the paint uses — and `withdraws from the peek strip too when the band is under 160 px` goes red when it is relaxed back to `railLive`.

> **DEVIATION (implementation, 2026-09-03): the phone arm needs a zoom precondition, because § 4's 160 px floor is real.** At 375 × 812 the layered sample opens fit to the window: the visible document is ~164 px tall inside a 323 × 672 canvas box, so after the two 16 px gaps the usable band is ~132 px and the rail correctly withdraws with `rail-too-short`. That is the specified behaviour, not the subject of AC-13, so `keeps the proposal strength handle operable at 375 by 812` now zooms to 100% through the editor's own `actualSize()` action first. Two related facts the arm also pins: the vertical CENTRE of the band is exactly the proposed 100%, so a centred tap would take the unchanged approval path instead of moving the value (the tap is a quarter down), and a captured tap release with no plan capture resolves into Cut 1's stated refusal rather than a mutation.

> **DEVIATION (implementation, 2026-09-03): AC-16's static-import scan is already false at baseline, so the delta rule was pinned instead.** AC-16 asks a source scan to prove `CanvasView.tsx` "imports nothing from `src/lib/automation/agent/**`". It has twelve such static imports today, including `captureAgentImageInspectionV1` / `captureAgentRectInspectionV2` at `src/ui/canvas/CanvasView.tsx:219`. North-star § 4.9's rule is a **delta** rule — "CanvasView gains no import from…" — and that is what `CanvasView.agentCapability.test.ts` now pins: no static import from `@/automationRuntime/**` or `@/ui/automation/agentRun/**` at all, and no occurrence of the rail, the release token, the taste ledger, or the critic.

> **DEVIATION (implementation, 2026-09-03): the displayed-frame descriptor carries no proposal fingerprint, and the readback seam is split in two.** § 3.3's `DisplayedTransientFrameV1` includes `proposalFingerprint`, but `CanvasView` is handed a `Document`, never a proposal, and cr1's `TransientDocumentPreviewRequest` (`src/lib/shell/transientDocumentPreview.ts:34-47`) — which this lane may not edit — carries no field to pass one through. The Canvas therefore mints `{ lease, ownerToken, leaseToken, frameSequence, documentId, sourceRevision, transientRenderRevision }`, one frozen record per lease, and the caller that asked for the frame binds its own fingerprint to it. Every semantic § 3.3 names survives: identity (`lease` object), sequence, revisions, and a fingerprint-bound proof — the release token's `displayedFrameProof` is that frozen record. The port is also split: `awaitDisplayedTransientFrame(ownerToken, leaseToken)` proves presentation and `inspectDisplayedTransientFrame(frame, request)` reads it back, because a caller needs the first without ever needing the second.

> **DEVIATION (implementation, 2026-09-03): the `canvasPort.ts` extension was not built.** § 3.3 asks for the readback on the automation-facing type too. `AgentRunWorkspace` reaches the Canvas through `useCanvasActions()` (`AgentRunWorkspace.tsx:761`), which is the full `CanvasActions` contract, so nothing needs it on `AutomationCanvasActions` — and adding an unconsumed method there would put dormant automation surface on the agent tool boundary. cr1 set the same precedent: `previewTransientDocument` is on `CanvasActionsContext.tsx` only. cr8 should add it when it has a consumer.

> **DEVIATION (implementation, 2026-09-03): the rail's slider is hand-rolled, and `@radix-ui/react-slider` is not used.** § 3.4 says to use Radix inside the lazy module. Radix owns pointer capture internally and fires `onValueCommit` for keyboard changes (the shipped primitive even commits from `onKeyUp` at `src/ui/primitives/Slider.tsx:88-101`, and § 12 risk 10 names the hazard). Under the AX33 § 3.5 narrowing this lane declares, "a pointer THIS rail captured from a pointerdown inside its own ≥ 44 px lane" is the load-bearing clause, and through Radix it is not provable. The rail renders its own `role="slider"` with the same ARIA surface and the shared primitive's token treatment; `src/ui/primitives/Slider.tsx` is untouched, and `AgentProposalStrengthRail.test.tsx` proves the carve-out directly.

> **DEVIATION (implementation, 2026-09-03): a frame descriptor's `onCommit` auditions; it does not release.** § 3.8 says `onCommit` is "the same settle-and-release path as a captured pointerup". cr1's host reaches `onCommit` from Enter or Space inside its listbox (`AgentCanvasReplyControls.tsx:135-140`), and AC-13 separately requires that Enter on the frames chip must not approve. A listbox selection is neither of the two gestures the AX33 narrowing authorizes, so selecting a rail frame moves the rail to that position and nothing more. Approval stays with the captured release, focused-slider Enter, and the labelled `Apply <N>%` twin.

> **DEVIATION (implementation, 2026-09-03): settling is admitted from `preparing`, not only from `active`.** § 3.2 step 1 reads as though only an acknowledged frame may settle. § 12 risk 4 says the opposite and is right: a pointerup between capturing a desired value and displaying it is the normal case, and refusing there would drop a real release. `beginAgentProposalStrengthSettleV1` therefore accepts `preparing` and `active`. What protects the operator is unchanged — settling always re-derives, re-displays, and waits for that exact acknowledgement before it can approve.

> **DEVIATION (implementation, 2026-09-03): the taste sample is gated on the proven revision change, not on a witness object.** § 3.5 requires "a valid commit witness". The witness is minted inside the executor; the run loop's own handle on the same fact is `mutationApplied` — `api.getStatus().document?.revision !== status.document?.revision` (`AgentRunWorkspace.tsx:5352-5355`) — which is the signal it already uses to decide History and receipt accounting, and which is false for every executor no-op. The sample is written there and nowhere else, so a refused, declined, stale, failed, or no-op release still records nothing.

> **DEVIATION (implementation, 2026-09-03): the family → operation-class map is new, because no shipped resolver exists at this altitude.** § 3.5 needs an exact `AgentOperationClassV1` for the ledger row and none of the three previewable families carries one. `agentProposalStrengthOperationClassV1` states three entries once — `manage-effect` and `add-adjustment` → `non-destructive-effects` (the catalog's own description covers "adjustment and filter effects", `agentCapabilityCatalog.ts:112`), `set-layer-properties` → `layer-properties` (`:115`) — and returns `null` for anything else, which withdraws the rail rather than guessing a class.

> **DEVIATION (implementation, 2026-09-03): CanvasView publishes `bottomInsetPx: 0` and the rail supplies the measured strip inset.** § 3.8's struct has the Canvas publishing cr1's measured peek inset. The Canvas cannot see it: `AgentWorkspacePeekContext` is Agent Run UI, and importing it would break the static-import boundary § 3.8 exists to protect. The rail — which already consumes that context — measures `peekHost` and passes the inset into the pure band function, where the `max(strip, safe-area)` rule is unit-tested.

> **DEVIATION (implementation, 2026-09-03): three § 1 line pins moved.** § 1.15's document-rect derivation is at `src/ui/canvas/CanvasView.tsx:2596-2606` (inside `drawPixelGrid`), not `:2444-2455`; the `pointer-events-none` overlay canvas and `AnnotationOverlayLazy` mount are at `:7554-7565`, not `:7056-7058`; and § 1.10's five persistent `aria-live` regions are at `:7516-7543`, not `:7013-7037`. The claims themselves all held.

> **DEVIATION (implementation, cr3c, 2026-09-03): the amendment's *ordering* clause describes a moment that does not exist, so the plan seat was built strictly narrower — and it bends AX33 § 3.5 not at all.** The ADR 0034 second amendment says the UI may ask for a replacement magnitude "after the operator has approved a preset-bearing plan card, and before that exact pending step executes" (`docs/adr/0034-shipped-preset-plan-steps.md:199`). cr3b proved that window is empty and closed at two altitudes by the same policy guard (its blocker-1 deviations above), and cr3c re-read it unchanged. cr3c therefore mounts the rail on the plan card **before** `Approve Plan`: a release authors and displays a magnitude and **resolves no decision at all**, and the card's own labelled `Approve Plan` press is what ratifies it. Every substantive clause of the amendment is honoured and one is strengthened — the rail's readout supersedes the card's displayed values, the released values are re-displayed on the step row before any commit, the preset values remain as the labelled 100% reference, the tool/operation/target/family and parser clamps are unchanged, the token is one-use, and every revocation term applies. The strengthening: because no gesture resolves a decision on this seat, the AX33 § 3.5 narrowing cr3b declared is **not used here**. That invariant holds absolutely on the plan card.

> **DEVIATION (implementation, cr3c, 2026-09-03): the release token needed a second plan-bound authority member, because at release time the plan is not approved yet.** § 2's `AgentProposalStrengthReleaseV1` has one plan authority, `approved-plan-step`, carrying `planBefore`/`planAfter`/`step`/`cursorBefore`/`cursorAfter`. On the plan seat none of those exist: `Approve Plan` has not happened and no cursor has advanced, and sealing a reconstructed transition would prove something the token built rather than something that happened. `agentProposalStrengthRelease.ts` therefore admits a second member, `proposed-plan-step` (`planProposed`, `step`, `stepIndex`), and `AGENT_PROPOSAL_STRENGTH_RELEASE_AUTHORITY_KINDS_V1` is now a two-member list. Both members are halves of the same ADR 0034 second amendment; ADR 0069's `unplanned-keyless` remains absent at compile time, with the pinned list asserting exactly the two.

> **DEVIATION (implementation, cr3c, 2026-09-03): plan-step OBJECT identity cannot cross the plan-seat gap, because `freezeState` clones every step.** The first cut of the plan seat proved the live approved transition against the sealed card by array and object identity, on the assumption that `approveAgentRunPlanV1` carries `state.steps` forward. It does not: `freezeState` maps every step through `Object.freeze({ ...step })` on approval **and on every cursor advance** (`src/lib/automation/agent/run/agentRunPlan.ts:448`), so the frozen object the card rendered is provably not the object the executing turn holds. Found by the workspace arm, which executed the shipped preset values with the token silently unbound. The proof is now: the plan's `proposedAtMs` (carried unchanged), `runId`/`documentId`, step count, the step's exact three-field shape, the cursor advancing across exactly the sealed index, the live plan's own step identity **within that turn** — and, decisively, `planActionId`.

> **DEVIATION (implementation, cr3c, 2026-09-03): `consumeAgentProposalStrengthReleaseV1` gained `planActionId`, and the run loop is the only thing that may supply it.** A plan-seat token is sealed to the plan card's action, but it executes on a later turn under a different action id, so the existing `actionId` equality check cannot be the one that binds it. The consume request now carries `planActionId`, compared against the token's own `actionId` for the `proposed-plan-step` member only; the workspace states it from `approvedPlanActionIdRef` (`AgentRunWorkspace.tsx:1207`, written at the plan decision at `:4712`, cleared on decline, Stop/Clear/unmount, and document change), never from the token being validated. A run may propose only one plan (`plan-already-proposed`), so that record identifies the card uniquely.

> **DEVIATION (implementation, cr3c, 2026-09-03): admission gained a released *resolution*, not a widened matcher.** The brief asked for `presetPlanAdmission` to "admit an approved-plan step whose values are the released ones". Widening `agentPresetPlanActMatchesV1` to accept either the shipped or the released values would weaken ADR 0034's exact comparator for every preset step. Instead `agentPresetPlanReleasedResolutionV1(resolution, released)` returns a resolution identical in every term that carries authority — same preset id, same `planStep` object, same tool, same closed arg shape, same expectation template — with only the scalable numbers and the displayed rows replaced, and only when the release is a token this build minted, bound to a `proposed-plan-step`, agreeing with the strength it claims, and differing from the preset in numbers alone. The workspace then swaps the act **only after** proving the planner emitted exactly the preset act the operator scrubbed from, and the pin compares the released act against the released resolution — the amendment's "the executor's exact-values check compares against the released values now displayed", literally. A staged release that cannot be honoured never falls back to the preset: it tears the plan down to review (`AgentRunWorkspace.tsx:5070`), because the card is displaying released values and executing the shipped ones would be a lie.

> **DEVIATION (implementation, cr3c, 2026-09-03): the released row relabels the preset block and adds a 100% reference line.** The brief sketched the row as "Warm slightly — shipped preset values · temperature 0.31 · tint 0.07 · released at 170%", which would keep the words "shipped preset values" above values that are no longer the preset's. The amendment demands both halves at once, so the block now reads `— released values` with the released rows and a `released at <N>%` marker, and carries a second line, `100% reference · temperature 0.18 · tint 0.04`. One cosmetic difference is deliberate and recorded here: the released rows use the operation registry's own labels (`Temperature`), because those are the words the rail's readout showed at the moment of release, while the reference line keeps the card's existing lower-case `displayName` rendering.

> **DEVIATION (implementation, cr3c, 2026-09-03): the rail outlives its own release on this seat, so `settling` could not stay terminal.** § 3.2's settle is terminal by design, which is correct on the proposal seat: the review resolves in the same breath and the rail unmounts. On the plan seat the card stays up, and a released value is precisely the value the operator may now want to compare against — so leaving the session in `settling` froze the handle at the number it had just staged (`requestAgentProposalStrengthV1` refuses to move a settling value). A plan-seat release now returns the session to `active` at the settled frame (`AgentProposalStrengthRail.tsx:615`). Caught by the rail's own arm, not by review.

> **DEVIATION (implementation, cr3c, 2026-09-03): on the plan seat the token's ownership transfers to the workspace, and the rail's unmount revocation does not apply.** cr3b's rail revokes any staged token on unmount. On the plan seat that would destroy the grant the operator just authored: `Approve Plan` unmounts the card and the rail together, and the run loop reads the staged release afterwards. The rail therefore records only the staged per-mille for its own presentation, and `discardPlanStrengthRelease` in the workspace is the sole revoker — called by Decline, by Stop/Clear/unmount, by a document change, and by the rail itself through `discardReleasedStrength` whenever the handle moves off the released value.

> **DEVIATION (implementation, cr3c, 2026-09-03): the published strip primary is nullable, so `Approve Plan` can stand.** § 3.4 has the rail always publishing `Apply <N>%` into cr1's caller-supplied primary. On the plan seat that would be wrong twice: `Apply` is not what the press does there, and once the displayed value IS the released one the phone's only control must be the labelled `Approve Plan`. `AgentProposalStrengthPresentationV1.primaryLabel` and `onPrimary` are now `string | null` / `(() => void) | null`; a `null` label means the caller's own primary stands. The proposal seat is unchanged — it always publishes `Apply <N>%`.

> **DEVIATION (implementation, cr3c, 2026-09-03): the fold needed no strength parameter, and the workspace must not import the rail model.** § 8 allowed editing `agentPlanPreviewDocument.ts` "only if the fold needs a strength parameter". It does not: the caller substitutes the scaled request at its index and folds the unchanged list, so that module is untouched. Separately, the plan card's released row needs the rail's percentage text, and importing `agentProposalStrengthRailModel.ts` into `AgentRunWorkspace.tsx` would drag `agent-review-lazy` into the eagerly-fetched `agent-run` graph (the model carries an exact `agent-review` pin, `vite.config.ts:341`). The rail therefore states its own settled readout in the handoff (`percentText`), which is also the more honest record: the row says exactly what the operator was looking at.

> **DEVIATION (implementation, cr3c, 2026-09-03): only a plan with EXACTLY ONE mutating step gets the seat, and the composite recipes are handed up.** The rail is a single-value control; a handle that silently scaled one step of several would misdescribe what `Approve Plan` grants. `PendingPlanCanvasStagingV1.strength` is therefore non-null only for one mutating preset-born step in one of the three scalar previewable families, with a class the closed family map knows. cr2's direction-only plans are exactly that shape. The composite recipes stay out for the same reason they have no staged frame — their act mapping is private to the ghost planner (cr2b's ninth deviation) — and that remains an orchestrator hand-off, not a refusal this lane can lift.

> **DEVIATION (implementation, cr3c, 2026-09-03): the seat rule is now mutation-proved, and it is stated exactly once.** The orchestrator's audit found the guard unprotected: widening `requests.length === 1` to `>= 1` left `AgentRunWorkspace.localPlanner.test.tsx` and `AgentRunWorkspace.test.tsx` at 106 green, because no test in `src/ui/automation/agentRun/` ever built a plan view with two mutating steps. It also sat behind a second, identical count guard on `seatClass`, so neutralising the index line alone changed no observable output — an equivalent mutant over layered guards. The rule is therefore extracted into one exported pure function, `agentPlanRailSeatStepIndexV1(requests, mutatingStepIndices)` in `src/ui/automation/agentRun/AgentRunWorkspace.tsx`, which `seatClass` now reads through (`seatStepIndex >= 0`) instead of re-testing the count; `agentPlanCanvasStagingV1` is exported alongside it. Behaviour is unchanged. `src/ui/automation/agentRun/AgentRunWorkspace.planSeat.test.ts` holds the rule by behaviour over a really-admitted plan: one mutating step seats the rail at that step's plan index with the exact frozen step object, two previewable mutating steps keep cr2b's per-plan frame while `strength` stays null, and a mutating step whose act needs the observed active-layer handle (or resolves to no preset at all) refuses the whole frame. The `>= 1` mutation now turns two of its cases red.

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

> **DEVIATION (planning, 2026-09-03):** The north-star and judged “Scrub, Don't Approve” refine line assume Cut 1 needs no ADR because ADR 0021 already makes parser clamps the floor. Current ADR 0034 is more specific and wins: a preset-born act must equal the values shown on the approved plan card (`docs/adr/0034-shipped-preset-plan-steps.md:101-118`), and runtime value choice is explicitly excluded at `:141-151`. CR3 therefore refuses release-to-approve for cr2 proposals until the orchestrator mints the narrow ADR 0034 second amendment drafted in § 2 — and, per binding lane rule 9, its companion AX33 § 3.5 narrowing, without which the release gesture itself is unlawful; inert auditioning may land first, but execution may not.

### 1.7 The held IMP36 note is requirements evidence, not authority

`.codex/imp36-repair-picked-value.md:9-24` records why a Compare Options pick has no independent numeric proof and why a repair re-attempt cannot borrow a consumed plan step. Its proposed third channel requires exact args identity, one execution, the closed preview families, and document/revision/run invalidation at `:26-46`. It also requires an explicit expectation decision and unchanged repair accounting.

ADR 0028 cannot be used: `docs/adr/README.md:47-55` shows it is the settled-run-to-Jobs bridge, and the ADR index currently ends at 0068 (`:68-77`). The north-star's ADR schedule assigns 0069 to cr3 at `.codex/north-star-canvas-reply.md:161-168` — `| 0069 | cr3 | Gesture authorship: a handle release over an admissible proposal (keyless first) |`. The IMP36 repair feature remains held and out of scope; ADR 0069 below borrows its exact one-use proof shape only for an ordinary keyless proposal release.

> **REVISION (review, 2026-09-03): the ADR-reservation pin moved.** `:152-155` is the § 5 renegotiation table in the binding copy; the ADR numbering paragraph and per-spec schedule are at `:161-168`. The substance of the claim was correct; only the pointer was stale.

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

Below roughly 900 px, `AgentWorkspaceShell` is a full-height dialog over the canvas by contract at `src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511-519`. It retains modal focus behavior at `:543-556` and renders a fixed right-side dialog with stable DOM identity at `:740-766`; the sheet branch is literally `fixed inset-y-0 right-0 … w-[min(520px,calc(100vw-var(--toolbar-w)))]` at `:744-747`, and `aria-modal` (`:743`), `role="dialog"` (`:753`) and `tabIndex` (`:754`) are applied only while `modalActive`. The touch e2e proves a 323 px-wide modal, `aria-modal="true"`, and no viewport overflow at 375 × 812 in `tests/e2e/touch-agent-run.browser.spec.ts:399-413`. cr1 owns the replacement peek state; CR3 consumes it and adds no second sheet mode.

> **REVISION (review, 2026-09-03): the shipped modality above is today's source, not the state CR3 inherits.** North-star § 11.4 is binding: in effective peek the sheet **drops** `role=dialog`, `aria-modal` and the focus trap, and AppShell drops the backdrop and canvas isolation in the same render; focus on peek entry lands on the peek host region, never on Approve. § 4 is written against that non-modal peek.

The existing keyboard increment vocabulary is `0.01` and Shift `0.1` in `src/lib/effect/effectComparison.ts:6-8`; its key helper maps arrows, Home, and End at `:372-390`. The shared Radix slider exposes value, change, commit, and `aria-valuetext` at `src/ui/primitives/Slider.tsx:8-22` and `:73-112`, but it is horizontal and commits arrow changes. CR3 reuses Radix and the numeric constants in its lazy vertical control; it does not change the shared primitive or make every arrow an approval.

`src/ui/canvas/CanvasView.tsx:7013-7037` contains exactly five persistent `aria-live` regions — guide (`:7016`), before/after comparison (`:7019`), look-preset preview (`:7026`), effect-solo preview (`:7032`), and History scrub preview (`:7035`) — which is what north-star § 7 requires be extended, never added to (`.codex/north-star-canvas-reply.md:206-210`). CR3 uses the generic transient-preview announcement state cr1 adds to one existing region; it adds no sixth region and coalesces drag announcements.

> **REVISION (review, 2026-09-03): the four-live-regions DEVIATION is deleted.** The binding north-star already says **five** at `:206-210` and forbids a sixth; the "four" phrasing survived only in the superseded copy carried in this planning worktree, so the recorded disagreement no longer exists. The affirmative rule above is unchanged.

### 1.11 The slow-device rule exists, but its current fuse is ghost-specific

The shipped ghost constants are exactly 24 megapixels and 4,000 ms at `src/lib/automation/agent/ghost/agentGhostStage.ts:23-25`. The current session fuse records a duration and refuses later ghost offers only when it is greater than 4,000 ms at `:189-216`. Unit pins cover 4,001 ms and 6,001 × 4,000 pixels at `src/lib/automation/agent/ghost/agentGhostStage.test.ts:390-421`; the real-browser 6,000 × 4,000 measurement is `tests/e2e/ghost-agent-run.browser.spec.ts:208-236`.

CR3 reuses those exact thresholds, not the ghost's global `lastRenderDurationMs`. Its own session-only handle fuse measures request-to-cr1-displayed-frame settle time. More than 24,000,000 source pixels withholds the rail before import; any handle frame taking more than 4,000 ms clears the transient slot, revokes the pending release token, and returns that proposal to Compare Options for the rest of the tab session. Exactly 24 MP and exactly 4,000 ms remain eligible, matching source comparisons.

### 1.12 Bundle routing uses an existing family root

`docs/agents/bundle-audit.md:84-92` requires before/after build measurements and stops a lane above 2 kB gzip. Its routing rule says decision surfaces reached after Agent Run opens belong to `agent-review-lazy/` (`:93-105`), and exact source paths are pinned only when files exist (`:107-115`). A genuinely new root is an orchestrator transaction across four registration modules and four tests (`:116-119`).

The root is already reserved, at two altitudes. `scripts/chunk-policy.ts:120` reserves the **chunk name** `agent-review` inside `AGENT_EXPERIENCE_ON_DEMAND_CHUNK_NAMES` (`:118-123`), from which the emitted root `agent-review-lazy/` is derived; `scripts/sw-build.ts:198,243`, `scripts/check-bundle-budget.ts:651,673` and `vite.config.ts:165` know the **root** literal, and `vite.config.ts:499-506` routes a pinned source to the chunk. Current hard budgets—not fresh measurements—are entry 340 kB, boot 524 kB, install-precache 1,126 kB, Agent on-demand 355 kB, and non-Agent on-demand 220 kB at `scripts/check-bundle-budget.ts:125-126`, `:202-240`, `:261-284`, `:285-334`, and `:335-343`. The north-star records the last program-level Agent measurement as 331.42/355 kB at `.codex/north-star-canvas-reply.md:127`, inside the corrected § 4.9 at `:128-142`; this planning lane did not run the forbidden concurrent build, so implementation must remeasure rather than treating 331.42 as current.

> **REVISION (review, 2026-09-03): the chunk-name/root distinction is corrected.** `scripts/chunk-policy.ts` contains no `agent-review-lazy` literal at all; grep proves it. The earlier sentence claimed all four registration files knew the root.

> **DEVIATION (implementation, 2026-09-03): cr3a's one new module needs an orchestrator pin to keep the precache fence green, and the lane could not write it.** § 6 forecast "0.3–0.6 kB in `agent-learn-lazy/`" for the extracted limits. Measured: `src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts` is imported only by `agentGhostStage.ts`, which carries an EXACT `MANUAL_CHUNK_SOURCE_PINS` entry (`vite.config.ts:280`). Rollup therefore cannot fold the unpinned module into that manual chunk and emits it as a standalone **install-precached** `assets/agentSpeculativeRenderLimits.js` of 0.17 kB gzip — the exact silent landing the AX3 dispatch comment at `vite.config.ts:491-504` was written to stop. Post-cr1 precache headroom is 0.03 kB (north-star § 11.14), so the gate goes RED at 1126.15 / 1126.00 kB. Adding the one-line pin `{ chunk: 'agent-learn', match: 'exact', path: 'src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts' }` was measured locally and turns every fence green (precache 1126.00, Agent on-demand 337.26 with `agent-learn-lazy` 8.16); the edit was then reverted byte-identically, because north-star § 11.7 and § 8 give `vite.config.ts` to the orchestrator and a concurrent byte-runway lane is editing the same file. cr3a therefore lands with that ONE pin outstanding and hands it up in § 13.

> **DEVIATION (implementation, 2026-09-03): § 11's Arm B could only be run on its cr3a half.** Arm B mutates the run-loop consumption point beside `approvedProposalOverrideRef` in `AgentRunWorkspace.tsx:4654-4657`, which does not exist until cr3b wires the handoff — that file is untouched by cr3a and was not snapshotted or mutated. The lane ran the arm's cr3a-owned mutations instead: the pre-seal live-frame check at mint, the one-use spend, the document/generation/frame-proof drift checks, and the plan-transition checks in `agentProposalStrengthRelease.ts`, all neutralised together. cr3b owes the workspace half of both Arm B and AC-8's `AgentRunWorkspace.test.tsx` case.

> **DEVIATION (implementation, 2026-09-03): Arm A's coordinator mutation was an equivalent mutant until the test was strengthened.** As first written, dropping the V2 re-parse (`proposal = draft.raw`) left every assertion green: for all three families the canonical JSON of the pre-parse draft equals that of the re-parsed proposal, so neither the fingerprint nor the values move. The lane added an assertion that every V2 variant's `proposal` is the family parser's own FROZEN output — an object literal is not frozen — after which the mutation goes red on its own, and the two Arm A mutations are each independently load-bearing rather than jointly.

> **DEVIATION (planning, 2026-09-03):** North-star § 4.9 says every new surface lands in its own exact-named lazy root. The newer, more specific bundle playbook routes an after-open decision surface to the already reserved `agent-review-lazy/` family (`docs/agents/bundle-audit.md:93-99`) and prohibits casual root proliferation. CR3 requests no new root.

> **REVISION (review, 2026-09-03): CR3 no longer writes the pins itself.** North-star § 11.7 and § 11.8 keep `vite.config.ts` with the orchestrator from cr2 onward, and reserve only `agent-look` (cr6) and `editor-coach` (cr8). CR3 hands its new-module paths up in § 13 for the post-merge pin commit; § 4.9's measured rule (`:128-142`) — fences green, boot shape guard and precache root set unchanged, eager delta measured, stated and capped by bundle-audit § 5's 2 kB escalation — is the only byte rule this lane applies.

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

### 1.15 The rail has exactly one render/route site and no shipped mount over the image

> **REVISION (review, 2026-09-03): this subsection is new.** The first draft described an overlay with a `pointer-events-none` root positioned on the *visible document bounds* and named neither the component that renders it nor where its geometry comes from, and it never named the one file that routes today's Preview/Compare Options block.

`src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` is the sole render/route site for both surfaces the rail replaces. It imports `ProposalStrengthVariantEntryV1` at `:63`, lazily imports `ProposalPreviewControls` and `ProposalOptionsSheet` at `:71-75`, declares the `selectStrengthVariant` prop at `:161-162` and destructures it at `:227`, and renders the options sheet and preview controls at `:317-341`. Mounting the rail, gating it on eligibility, and hiding the Preview/Compare Options block are impossible without editing this file, so § 8 must own it.

The shipped way to draw over the image is the opposite direction of travel: **CanvasView owns its own overlays and lazily mounts them itself**. `src/ui/canvas/CanvasView.tsx:395` declares `AnnotationOverlayLazy`, and it is mounted inside the canvas stack at `:7057-7058`, immediately after the `pointer-events-none` overlay canvas at `:7056`. The Agent Run shell cannot do this: its root is `fixed inset-y-0 right-0 … w-[min(520px,calc(100vw-var(--toolbar-w)))]` in sheet mode and `contents` in column mode (`AgentWorkspaceShell.tsx:740-755`), so it has no access to the image rect without a portal and a viewport→document transform.

The transform itself is already computed in source and does not need inventing. `src/ui/canvas/CanvasView.tsx:2444-2455` derives the document's on-screen rect from `viewport.panX/panY`, `viewport.zoom`, `document.width/height` and `canvasSize`: `left = viewport.panX`, `top = viewport.panY`, `right = panX + document.width * zoom`, `bottom = panY + document.height * zoom`, then clamps to `[0, canvasSize.width]` / `[0, canvasSize.height]`. § 3.8 turns exactly that arithmetic into the rail's geometry contract.

### 1.16 AX33 § 3.5 is a shipped, source-pinned consent invariant that Cut 1 bends

> **REVISION (review, 2026-09-03): this subsection is new.** The spec previously contained zero occurrences of "AX33" or "touchConsentInvariant" while designing a captured pointer release that resolves a pending review — the one user-protecting rule in the program that this lane actually bends.

The invariant, verbatim at `.codex/ax33-touch-review.md:307-310`:

> **A gesture may never resolve a decision. Keep, Undo, Approve, Decline, Revert and Stop are reachable only by a press on a labelled `type="button"` control that carries the action in its accessible name. No swipe, fling, long-press, drag, or double-tap on any review surface keeps, undoes, approves, declines, reverts, or stops anything — at any width, on any pointer type.**

It is pinned by a source-text guard now living at `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` (AX33 § 3.5 names the pre-move `runWorkspace/` path). Its docblock at `:1-35` states the escalation rule in terms this lane must obey: a lane that wants a gesture which resolves a proposal "must therefore STOP and escalate for an ADR, never weaken this file." Its `REVIEW_SURFACES` list at `:61-86` is a closed enumeration of six components — `DeferredMilestoneReview.tsx`, `AgentConversationThread.tsx`, `AgentRunDecisionPresentation.tsx`, `PlanReviewCard.tsx`, `AgentRepairOfferCard.tsx`, `AgentDiffViewer.tsx` — and the rail is not among them, so without a declared narrowing the bend would ship while the invariant's text still read as absolute and no test went red. § 2 drafts that narrowing; § 8 hands the `REVIEW_SURFACES` edit to the orchestrator's integration lane, which owns the exhaustive scan list (north-star § 11.11).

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
| 9 · Bundle gates (§ 4.9, `:128-142`) | The UI and readback helper are dynamically reached in reserved Agent roots; CanvasView remains agent-agnostic and gains only an empty overlay host plus generic wiring. Every fence stays green, the boot shape guard and precache root set are unchanged, and the eager delta is measured, stated, and capped by bundle-audit § 5's 2 kB escalation — not asserted as zero. `vite.config.ts` and every root registration are orchestrator-owned (§ 11.7, § 11.8). |
| 10 · ADR 0068 | New controller/model/overlay modules contain the work. Shared large files receive only wiring and lifecycle hooks. |
| 11 · Narrow / count / revoke | All four drafts below — the ADR 0034 second amendment, the ADR 0027 § 3 narrowing, the AX33 § 3.5 narrowing, and ADR 0069 — identify the narrow source/family/value range, count exactly one use, and enumerate revocation. Nothing is deleted; existing refusal paths stay visible. |
| 12 · No swipe/ambient consent → **AX33 § 3.5** | The shipped invariant, verbatim (`.codex/ax33-touch-review.md:307-310`): *"A gesture may never resolve a decision. Keep, Undo, Approve, Decline, Revert and Stop are reachable only by a press on a labelled `type="button"` control that carries the action in its accessible name. No swipe, fling, long-press, drag, or double-tap on any review surface keeps, undoes, approves, declines, reverts, or stops anything — at any width, on any pointer type."* **CR3 bends this and declares the bend.** A release on the `role="slider"` rail resolves exactly one `approve`, under the narrowing drafted in § 2's `### ADR draft`. Only pointerdown originating on the 44 px rail/thumb followed by its **captured** pointerup, or Enter while that slider holds focus, can commit; the peek strip's labelled `Apply <N>%` button remains a first-class twin. Hover, focus, wheel, canvas drag, pointercancel, pointerleave before capture, and an ambient swipe never resolve review, and every other decision — Keep, Undo, Decline, Revert, Stop — stays a labelled `type="button"` press. |

> **REVISION (review, 2026-09-03): row 12 now quotes AX33 § 3.5 instead of the north-star's one-line paraphrase**, and states plainly that CR3 bends it under a drafted narrowing rather than asserting compliance.

### 2.2 North-star § 5 renegotiations

Two rows apply.

1. **ADR 0027 § 3 + ADR 0034 value authorship.** Cut 1 narrowly amends ADR 0034 for an explicitly released value inside one already-approved, matching keyless preset step. Cut 2's ADR 0069 admits the same exact release for an unplanned keyless proposal, and that path needs the **ADR 0027 § 3 narrowing** drafted below, because § 3 states at ADR altitude the very rule `operatorReleasedProposal` replaces — argument values are extracted from the operator's goal text at act time, and approval of a plan's shape never invents a number (`docs/adr/0027-local-planner-clause-synthesis.md:87-95`). Neither path admits model-authored numbers, a new tool/op/target, a non-previewable family, a value outside parser bounds, or a standing range.
2. **AX27 § 1D.3.** The ledger may record `strengthPermille` and set the next rail's visible starting position after five valid samples. It may never resolve a proposal, pre-mint a grant, suppress the release gesture, alter the base proposal, or cross a provider boundary. **The amendment text is the orchestrator's consolidated AX27 § 1D.3 amendment** (north-star § 11.9), which covers this lane's per-mille starting position together with cr4's kept/undone verdicts and cr5's pairwise counter and names both storage keys `gimpshop:agentTasteLedger` and `gimpshop:agentFanTaste:v1`. CR3 cites it; it does not draft or edit it.

A third, non-ADR bend is declared alongside them: **AX33 § 3.5**, narrowed so one captured release on the rail may resolve one `approve` (§ 1.16, and the draft in § 2's `### ADR draft`).

The consent, Instant, rolling-budget, regional-selection, and batch-canary renegotiation rows do not apply. CR3 leaves them byte-identical.

> **REVISION (review, 2026-09-03): row 1 is re-titled to ADR 0027 § 3 + ADR 0034** to match north-star § 5 row 1, row 2 now defers to the orchestrator-owned consolidated AX27 amendment, and the AX33 § 3.5 bend is declared instead of implied.

### 2.3 Two authority steps, with the honest gate between them

**Cut 1 — approved keyless preset step.** cr2 supplies a one-step local plan carrying a shipped `presetId`. Plan approval authorizes the displayed starting preset; CR3 intentionally adds a second, narrower value-review moment before execution. After the ADR 0034 second amendment **and** the AX33 § 3.5 narrowing below are accepted, an exact handle release may retain the live step's tool/operation/target proof while replacing only that step's displayed params, and the rail's readout becomes the authoritative statement of what will run. The parser remains the range floor. The grant is one proposal, one use, and one exact plan-state/step/cursor transition. A nonmatching or stale release remains ADR 0013 plan drift.

**Cut 2 — unplanned keyless proposal.** Only after ADR 0069 **and** its ADR 0027 § 3 narrowing are accepted, an ordinary keyless proposal in the same scalar family set may use the exact gesture grant to satisfy numeric authorship without manufacturing a plan. Every other execution-policy term stays unchanged. Provider and repair paths remain excluded unless a later ADR explicitly adds them.

### ADR draft

#### Required narrow amendment to ADR 0034 before Cut 1 — the second amendment

The orchestrator must append the following accepted amendment to `docs/adr/0034-shipped-preset-plan-steps.md` and update the ADR's index metadata in its own commit. CR3 must not edit either file.

> **2026-09-03 second amendment — one released strength inside one approved keyless preset step.**
>
> This is the **second** amendment to ADR 0034 and it stands on the first: the **2026-09-03 amendment "keyless direction-only preset routing"** minted for cr2, which lets a uniquely matched local-planner intent plus one direction word place an existing `AgentPlanPresetIdV1` on an inert first-turn plan proposal. This amendment applies **only** to a plan step created under that first amendment, and it changes nothing about how that step is routed, resolved, or displayed before `Approve Plan`.
>
> ADR 0034 Decision 4's exact displayed-act comparator remains the default. It gains one narrow exception for `runSource === 'local-planner'`: after the operator has approved a preset-bearing plan card, and before that exact pending step executes, the UI may ask the operator to author a replacement magnitude with the Canvas Reply strength handle. The starting preset remains displayed and is the 1000-per-mille reference. The handle may preview and release 0–2000 per mille of the preset delta. A release preserves the same tool, operation, target, and proposal family, passes the same closed parser clamps, and carries a canonical fingerprint over the exact resulting args. Zero means the operation registry's neutral baseline (fully opaque for opacity), never an unscaled numeric zero or a promise to restore the current document.
>
> **What the operator is shown, and in what order.** Once the rail is live for that step, **the rail's exact-value readout supersedes the plan card's displayed preset values as the authoritative statement of what will run**, and the released values are **re-displayed before commit** — the settled readout states the concrete parameters of the exact proposal that is about to be approved, and no commit may occur while the card's superseded numbers are the only values on screen. The preset values remain visible as the labelled 100% reference so the operator can see what they moved away from; they no longer describe the act.
>
> **Gesture.** The release gesture this amendment authorizes is the narrowed AX33 § 3.5 gesture described in the companion AX33 narrowing of the same date: one captured pointer release inside the rail's own 44 px hit area, or Enter while that `role="slider"` holds focus, resolving only `approve`, with the phone strip's labelled `Apply <N>%` button as a first-class twin. Without that companion narrowing this amendment authorizes nothing.
>
> This is a second explicit review of the value, not authority inherited from the preset and not model authorship. The existing ADR 0034 comparator remains exact and continues to evaluate the original response proposal before review; this amendment does not change preset resolution or `pinAgentPresetPlanEvaluationV1`. After review returns an approved changed proposal, the later swapped-proposal teardown may retain the captured `approvedPlanStep` only when the run loop atomically validates and consumes the staged one-use `AgentProposalStrengthReleaseV1` for the current run, action, original step/plan cursor transition, document object/id/revision/generation, source proposal fingerprint, released proposal fingerprint, and integer strength. A mismatch takes the existing post-review plan-drift teardown; there is no fallback from failed gesture proof to the preset or to ordinary numeric proof.
>
> **Narrow:** local planner only; one already-approved preset step; the magnitude-pure scalar portions of `manage-effect`, `add-adjustment`, and `set-layer-properties.opacityBps`; no new tool, operation, target, class, or range. **Count:** one release, one pending proposal, one plan step, and at most one ordinary mutation/checkpoint/witness/History entry; the existing executor no-op outcome produces zero. **Revoke:** Escape, pointercancel, Stop, source change, pending-review replacement, exact plan/step object or before→after cursor transition mismatch, document object/id/revision/generation change, base or released fingerprint change, slot replacement before the displayed-frame proof is sealed, slow-device withdrawal, unmount before handoff, first consume, or any failed admission. The normal slot teardown after a successful sealed handoff does not revoke the staged token; that token remains usable only by the already-resumed review promise and is consumed before its plan-proof exception.
>
> The plan's original magnitude expectation is not reused. For a positive scalar release, only an `increase`/`decrease` assertion's metric and direction may survive, with its magnitude widened to the valid direction-only band `[1, 10000]`; `within`, `unchanged`, diff-only, empty, and 0% expectations are dropped. No pre-authorized repair grant is minted for a changed strength.
>
> This amendment supersedes ADR 0034's sentence “no one picks a value at run time” only for the exact keyless plan-bound gesture above. Shipped preset resolution, card display, ordinary exact matching, provider plans, budgets, preview consent, checkpoints, witnesses, repair arithmetic, and every non-handle step are unchanged. Durable taste data may choose where the visible handle starts but may never satisfy, recreate, or extend the token.

#### Required narrow amendment to ADR 0027 § 3 before Cut 2

> **REVISION (review, 2026-09-03): this draft is new.** ADR 0069 previously superseded only a source comment (`agentLocalPlanner.ts:37-38`) and a test's old reading, while the ADR-altitude rule Cut 2 actually replaces stands in ADR 0027 § 3. Binding lane rule 1 would then stop Cut 2 against an ADR this spec never amended.

The orchestrator must append the following accepted amendment to `docs/adr/0027-local-planner-clause-synthesis.md`. CR3 must not edit that file.

> **2026-09-03 amendment — one gesture-released magnitude may satisfy § 3's argument-authorship term.**
>
> ADR 0027 § 3's sentences hold **byte-unchanged** for clause synthesis: a synthesized plan still unions only individually-admissible intents, introduces no new operation, argument, class, or authority, and a clause that states no value still refuses `no-safe-action` at its step. They also hold byte-unchanged for **every** path on which no `AgentProposalStrengthReleaseV1` has been minted and consumed.
>
> § 3 is narrowed in exactly one place. Where it says argument values are extracted from the operator's goal text at act time and that approval of a plan's shape never invents a number, it is narrowed so that, on `runSource === 'local-planner'`, an **exact, one-use, operator-released magnitude** over an already-admissible proposal in the three scalar previewable families may satisfy the numeric-authorship term the execution policy otherwise proves from goal text. The released number is authored by the operator's hand on a displayed frame, not by the planner, the model, a preset, or durable taste data; nothing about clause matching, intent admission, operation/target proof, class, budget, or the ADR 0021 `approvedPlanStep` channel changes.
>
> **Narrow:** local planner only; magnitude-pure scalar `manage-effect` / `add-adjustment` parameters and `set-layer-properties.opacityBps`; one already-admissible proposal; no new operation, argument class, tool, target, or range; a refusal never becomes a proposal. **Count:** one release satisfies the numeric term for exactly one call, which may produce at most one mutation, checkpoint, witness and History entry. **Revoke:** every revocation term of ADR 0069 applies unchanged; on any failure the policy reverts to demanding the full explicit command phrasing, and there is no fallback to a looser proof.

#### Required narrow narrowing of AX33 § 3.5 before Cut 1

> **REVISION (review, 2026-09-03): this draft is new.** § 1.16 records the invariant CR3 bends; this is the narrow/count/revoke text that makes the bend declared rather than silent.

AX33 § 3.5 is a spec-level invariant with a source-text guard, not an ADR, so the orchestrator mints it as a dated narrowing recorded alongside the ADR 0034 second amendment (north-star § 11.9) and hands the guard edit to the integration lane that owns the exhaustive scan list (north-star § 11.11). CR3 must not edit `.codex/ax33-touch-review.md` or the guard.

> **2026-09-03 narrowing — one captured release on one strength rail may resolve one `approve`.**
>
> AX33 § 3.5's sentence holds byte-unchanged everywhere else, in both halves: a gesture may never resolve a decision, and Keep, Undo, Decline, Revert and Stop remain reachable only by a press on a labelled `type="button"` control carrying the action in its accessible name — at any width, on any pointer type.
>
> **Narrow:** on `runSource === 'local-planner'` only, one `role="slider"` Canvas Reply strength rail, bound to one pending proposal in the three scalar previewable families, may resolve **only** the `approve` decision, and only from (a) a pointer captured by that rail from a pointerdown inside its own ≥ 44 px hit area, or (b) `Enter` while that slider holds focus. The rail carries the action in its accessible name and its settled exact values in `aria-valuetext`, and the phone peek strip's labelled `type="button"` control `Apply <N>%` is a first-class twin of the same act. No swipe, fling, long-press, double-tap, wheel, hover, focus change, canvas drag, or ambient gesture resolves anything, on the rail or anywhere else.
>
> **Count:** one release resolves one review of one proposal. It authorizes no second use, no neighbouring value, no other decision, and no other surface.
>
> **Revoke:** pointercancel, lost pointer capture, a pointerdown that began outside the hit area, Escape, transient-slot or displayed-frame loss, run source change, document/run/action drift, slow-device withdrawal, and unmount each cancel without resolving. Removing the rail restores the invariant's absolute reading with no migration.
>
> The guard file `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` gains the rail in its `REVIEW_SURFACES` list under this carve-out, retaining every clause for every other surface and proving that no gesture other than the two named above resolves any decision on the rail.

#### AX27 § 1D.3 — cite the orchestrator's consolidated amendment

> **REVISION (review, 2026-09-03): CR3's private AX27 amendment is deleted.** North-star § 11.9 makes one **consolidated AX27 § 1D.3 amendment** orchestrator-owned, covering this lane's per-mille starting position, cr4's kept/undone verdicts and cr5's pairwise counter, and naming both storage keys `gimpshop:agentTasteLedger` and `gimpshop:agentFanTaste:v1`. Three lanes writing three overlapping amendments to one AX27 clause was the contradiction it exists to prevent.

CR3 cites that consolidated amendment as the authority for § 3.5 and drafts none of its own. The behaviour this lane needs from it is exactly: the local closed-class ledger may record one bounded integer-per-mille aggregate after one successfully witnessed handle commit and, after five samples, may set the next handle's **visible starting position** — no free text, exact proposal, frame, goal, person, provider, timestamp, or reusable grant; at most one aggregate update per valid commit witness; Reset clears that operation class's strength aggregate; malformed or unavailable storage falls back to 100%; and a displayed usual value is preference evidence only, never a commit. If the consolidated amendment as minted is narrower than that, the minted text wins and § 3.5 is reduced to match (binding lane rule 1); the implementation lane must not proceed on this spec's paraphrase where the two differ.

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

**Supersession.** This ADR narrowly supersedes three things together, and is inert without all three: **ADR 0027 § 3's** argument-authorship sentences, exactly as narrowed by the companion 2026-09-03 ADR 0027 § 3 amendment above; the absolute sentence at `agentLocalPlanner.ts:37-38`; and the old refusal-only interpretation of the pinned workspace test. The replacement invariant is: *a model-authored number remains insufficient; an exact number typed by the operator, a displayed shipped preset under its plan rule, or an exact one-use keyless handle release may satisfy numeric authorship.* The test is re-pinned as “the goal proof is never widened by a variant choice”: only the exact tokenized release is admitted, never a neighbouring variant or reusable range.

**Gesture.** The release this ADR admits is authorized as a gesture only by the companion **AX33 § 3.5 narrowing** of the same date: one captured pointer release inside the rail's own ≥ 44 px hit area, or Enter while that `role="slider"` holds focus, resolving only `approve`, with the phone strip's labelled `Apply <N>%` button as a first-class twin, and every other decision left a labelled `type="button"` press. If that narrowing is not accepted, this ADR grants numeric authorship for a gesture that may not lawfully occur, and Cut 2 stays disabled.

> **REVISION (review, 2026-09-03): supersession named a source comment, not the ADR.** ADR 0027 § 3 and the AX33 § 3.5 gesture rule are now both named as dependencies of this ADR.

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

**The shipped minimum-two refusal is re-scoped, not deleted.** `if (variants.length < 2) return frozen({ code: 'no-scalable-delta' as const });` at `src/automationRuntime/proposalPreviewCoordinator.ts:665` exists because the legacy fixed-tuple caller has nothing to compare with one survivor. After V2 it applies **only to the legacy fixed-tuple call path**: a caller-supplied list of length 1 succeeds with exactly one survivor, and `no-scalable-delta` is reserved for its honest meaning — a source proposal with no magnitude-pure scalar delta (including a source already at its neutral baseline), or a list every member of which canonically collapses to nothing derivable. Pin both arms: a one-element request succeeds, and the legacy three-element request still refuses when it yields fewer than two distinct survivors.

During the interim, `requestStrengthVariantPreviews` passes `[500, 1000, 1500]` and preserves today's aggregate cap, serial lifecycle, and sheet output. The rail passes one current value. Keep the old exported percent tuple as a deprecated compatibility constant only until every fallback call site has moved; do not silently change its numeric unit.

`ProposalStrengthVariantEntryV1` is imported as a type by `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx:63` and flows through its `selectStrengthVariant` prop (`:161-162`, `:227`, `:323`). Keep that entry type's shape intact for the fallback path: V2's `ProposalStrengthVariantV2` is an **additional** exported type, not a redefinition, so the decision region needs no import change for Cut 1A and the contact sheet's fallback contract stays compiling. If measurement shows the two cannot coexist without a signature change there, that edit is inside § 8's narrow grant for that file — record it as a deviation and keep the fallback route byte-behavioural.

> **REVISION (review, 2026-09-03): the length-1 caller would have hit a shipped refusal**, and the entry-type question at the single route site was unanswered.

### 3.2 Cut 1B — one rAF-governed handle session

Create `src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.ts` for pure geometry, integer quantization, key handling, state transitions, and copy-ready exact-value projection. Create `src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.tsx` as the only painter/controller. Load it with `React.lazy`/`import()` only when an eligible pending review exists; do not statically import it from CanvasView. **§ 3.8 names where that lazy element is mounted, where its geometry comes from, and which component owns the `pointer-events-none` root** — the eligibility branch and the lazy import live in `AgentRunDecisionRegion.tsx`, the single route site § 1.15 identifies.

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

On pointerup from a pointer the rail **captured** from a pointerdown inside its own ≥ 44 px hit area, or Enter while the slider owns focus — the two gestures, and the only two, that the AX33 § 3.5 narrowing in § 2 authorizes to resolve `approve`; the peek strip's labelled `Apply <N>%` button is their twin:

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

The painter is a DOM overlay, not a 2D compositing surface. Use `@radix-ui/react-slider` inside the lazy module, copying the themed track/thumb treatment from `src/ui/primitives/Slider.tsx`; do not expand the shared horizontal primitive. The overlay root — owned by CanvasView's slot, per § 3.8 — is `pointer-events-none`. Only the 44 px rail/thumb/readout region is `pointer-events-auto`, and it captures only a pointer that starts there. The visible track is 2 px, the proposed 100% point is a persistent tick, the initial/usual point is a subtler tick when different, and the thumb/readout use existing tokens—no icon or image asset.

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

The authority for all of this is the orchestrator's **consolidated AX27 § 1D.3 amendment** (§ 2; north-star § 11.9), whose operative sentence for this lane is: *the ledger may record an integer per-mille strength aggregate and set a visible starting position after five samples; it may never choose, approve, execute, reorder, hide, or persist authority, and it carries no free text about a person.* Where the minted text is narrower, it wins and this section is reduced to match.

### 3.6 Cut 1F — slow/oversized refusal and fallback

Extract the two ghost thresholds into a small pure module, `src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.ts`, and re-export them from `agentGhostStage.ts` so AX29 callers remain source-compatible. The handle keeps a distinct module-memory duration fuse. It checks source pixel count before importing/mounting the rail and measures monotonic time from accepted desired value to cr1's displayed acknowledgement.

At `width * height > 24_000_000`, no slot lease is opened. At any measured settle `> 4_000` ms, cancel pending rAF/derivation work, clear the slot, revoke input/token state, mark handle slow for this tab, and show existing fixed Compare Options. Do not store device classification, user-agent data, or duration. Do not run a hidden warm-up. A failure or timeout never commits.

### 3.7 Cut 1G — staged retirement, not a misleading deletion

The migration has three observable states:

1. **Foundation/interim:** until cr1 covers document and layer targets and CR3 browser tests cover all three scalar families, leave Preview and Compare Options unchanged everywhere. The new rail may be test-mounted but is not the primary control.
2. **Cut 1 complete:** for an eligible, plan-bound `local-planner` proposal on a non-slow device, mount the live rail through § 3.8's host, automatically display its initial frame, hide the Preview/Compare Options block and strength contact sheet from `AgentRunDecisionRegion.tsx`'s eligible branch, and route release through the ADR 0034 second amendment under the AX33 § 3.5 narrowing. Provider, non-scalable, oversize/slow, unavailable-slot, unavailable-host, and pre-amendment paths keep today's controls and copy.
3. **Cut 2 complete:** after ADR 0069, unplanned eligible keyless proposals join the rail path. The fallback component still remains because provider behavior and the device refusal are binding. Literal deletion requires a later owner decision and replacement fallback; do not delete the unrelated opacity candidate sheet.

No “Agent predicts” line is deleted by CR3. A displayed exact readout is better immediate feedback, but prediction copy remains in the explanation/card until its owning lane deliberately moves it.

### 3.8 Cut 1H — where the rail mounts, and where its geometry comes from

> **REVISION (review, 2026-09-03): this sub-section is new and closes a blocker.** The spec described a `pointer-events-none` overlay on the *visible document bounds* with a 160 px minimum-length refusal, but named no mount host, no geometry source, and no owner of the pointer-routing root — so the implementer had to invent the mechanism, and either invention broke a different rule in this spec.

**Eligibility and the lazy import live at the one route site.** `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` (§ 1.15) gains the eligibility branch, the `React.lazy` import of `AgentProposalStrengthRail.tsx`, and the conditional that hides the Preview / Compare Options block for an eligible proposal. Its existing lazy `ProposalPreviewControls` / `ProposalOptionsSheet` route stays intact and is what every fallback in § 3.7 renders. That file is the only place the rail's existence is decided.

**CanvasView publishes an inert host; the rail portals into it.** CanvasView adds one **agent-agnostic canvas-edge overlay host**: an always-empty, `pointer-events-none`, absolutely positioned element inside its existing canvas stack, adjacent to the overlay canvas at `src/ui/canvas/CanvasView.tsx:7056`, carrying `data-canvas-edge-overlay-host="true"` and, on the portaled rail root, `data-automation-workspace-host="true"` (cr1 § 1.9: keyboard ownership is DOM-based, not React-tree-based, so a portaled Agent surface must carry that marker wherever its DOM lands — the shipped marker is applied at `src/ui/layout/AppShell.tsx:341,:1177` and `src/ui/layout/PanelDock.tsx:493`). It is exposed through the post-cr1 `CanvasActionsContext` together with its measured geometry. The rail — in the Agent Run lazy tree, where its session state, copy and context live — renders with `createPortal(host)`. This is deliberately cr1's own peek-host pattern (`AgentCanvasReplyControls` portals into a Shell-published `peekHost`), applied one layer down.

CanvasView therefore imports nothing from `src/lib/automation/agent/**`, `src/automationRuntime/**`, or Agent Run UI (north-star § 4.9's static-import boundary): the host is an empty div and a rect. The host and the readback port of § 3.3 together are **CR3's one additive `CanvasView.tsx` seam** under north-star § 11.10, added by this lane rather than requested from cr1 — the precedent is § 11.6, where cr7 adds its own transient resource plane and cr1 is not amended post hoc.

**Geometry is the arithmetic already in source.** The published value is:

```ts
interface CanvasEdgeOverlayGeometryV1 {
  readonly documentRect: Readonly<{ left: number; top: number; right: number; bottom: number }>; // CSS px in the canvas element's box
  readonly canvasSize: Readonly<{ width: number; height: number }>;
  readonly zoom: number;
  readonly bottomInsetPx: number; // the phone peek strip's measured published inset, 0 on desktop
}
```

`documentRect` is exactly `CanvasView.tsx:2444-2455`'s derivation — `left = viewport.panX`, `top = viewport.panY`, `right = panX + document.width * zoom`, `bottom = panY + document.height * zoom`, each clamped into `[0, canvasSize.width]` / `[0, canvasSize.height]` — recomputed whenever viewport, canvas size, or document dimensions change, never per animation frame and never from a DOM measurement of the image. `bottomInsetPx` is cr1's measured strip inset consumed as published (§ 4); CR3 asserts no fixed strip height.

Create `src/ui/canvas/agent/agentCanvasEdgeOverlayGeometry.ts` as the pure module that turns that value into the rail band: right edge of `documentRect`, 16 px below its top, ending 16 px above `max(bottomInsetPx, safe-area inset)`, an interactive lane ≥ 44 px wide over a 2 px painted line, and the closed refusal when the usable length is `< 160` px (§ 4). It is pure arithmetic over the struct above, unit-tested without a canvas, and it is the only place those constants live.

**One host, one occupant, no authority.** Registration is `{ owner, lease }`-keyed exactly as cr1's slot is: at most one occupant at a time, a second registration returns a closed refusal rather than replacing, unregistering is idempotent, and a lost lease cancels the session (§ 12 risk 7). Registration mints nothing — it cannot display a document, approve, or reach an executor; it only asks for a rectangle to draw in. Pointer routing is unchanged for tools because the host root is `pointer-events-none` and only the rail's own ≥ 44 px lane sets `pointer-events-auto` (§ 3.4, § 4). Escape inside the portaled root follows cr1's ordered chain — the rail's own cancel resolves before the shell's close — and canvas-focused Escape stays editor-owned.

**Frames go to cr1's chip host, not to a second chip.** North-star § 11.2 is binding: `AgentCanvasReplyControls` is the single on-canvas chip + listbox host and a composition contract. The rail publishes a **frame group** of frame descriptors `{ id, label, thumbnailUrl?, onAudition, onCommit }` into it — at minimum the registry-neutral 0% frame and the proposed 100% reference, plus the current released position — and renders no chip, no listbox, and no second identity affordance of its own. `onAudition` displays a frame through the same path a drag frame uses; `onCommit` is the same settle-and-release path as a captured pointerup, subject to every § 3.2 fence. The rail must not change that host's semantics, and focus or hover inside it never selects a commit (cr1's closed presentation model).

## 4. Phone form

At 375 × 812, CR3 inherits cr1's peek state; it does not close or remount `AgentRunWorkspace`. **Peek is non-modal.** In effective peek the sheet drops `role="dialog"`, `aria-modal` and the focus trap, and AppShell drops the backdrop and canvas isolation in the same render (north-star § 11.4); the workspace contracts to cr1's bottom strip while a handle-eligible proposal is displayed. Focus on peek entry lands on the peek host region — never on Approve. Modal ownership is restored on peek exit through cr1's ordered restoration path, which preserves the run and proposal and never calls reject, Stop, close, or Undo.

> **REVISION (review, 2026-09-03): the modal claim is deleted.** This section previously said "the modal sheet remains the owning dialog and focus trap", which cr1's peek state and four other siblings contradict — and with a live focus trap and backdrop the rail could not be dragged over the canvas at all.

The strip is cr1's composition contract, not a fixed row (north-star § 11.3). CR3 supplies: the caller identity/summary slot (proposal identity plus the live exact-value text), the primary commit control whose **label CR3 supplies as `Apply <N>%`**, and the secondary return control whose label **cr1 fixes as `Back to Review`**. Both are labelled `type="button"` controls of at least 44 × 44 px; they are the touch/focus twins of Enter and Escape, and `Apply <N>%` is the AX33 § 3.5-compliant twin of the release gesture. CR3 claims no strip height and consumes the strip's **measured published inset** (§ 3.8's `bottomInsetPx`). `Cancel Strength Preview` is not a string — the program verbs are cr1's: approve what the canvas is showing (pre-commit) = **Approve**; post-commit verdict on an applied edit = **Keep**, never a pre-commit control; return-to-committed = **Back to Review**; cancel-and-close = **Cancel**; reopen-a-saved-version = **Put Back**.

> **REVISION (verb pass, 2026-09-03): the program verb for a pre-commit act is Approve, not Keep.** An earlier north-star draft said "commit = Keep" and this spec copied it. North-star § 11 item 3 was corrected on 2026-09-03, and cr1 § 3.6 now carries two rows: **Approve** is the pre-commit act of applying what the canvas is showing, and **Keep** is only a verdict on an edit that has already been applied. Pre-commit occurrences of Keep in this spec now read Approve; post-commit Keep is unchanged, and no existing Approve control is relabelled. CR3's caller-supplied primary label `Apply <N>%` stands unchanged because it carries the value.

The rail is vertical on the right edge of the **visible document bounds** published by § 3.8's geometry, not the viewport edge and not under the toolbar. Its interactive lane is at least 44 px wide; the painted line remains 2 px. It begins 16 px below the visible document top and ends at least 16 px above the measured strip inset or safe-area inset, whichever is larger. If that leaves less than 160 px of usable rail, the handle refuses with the same fixed-options fallback rather than covering the image with a cramped control. The readout sits immediately to the left, clamps within the viewport, uses tabular numerals, and never introduces horizontal page overflow.

Touch behavior is direct and explicit:

1. pointerdown must originate inside the rail/thumb's 44 px hit area;
2. the rail captures that pointer and ignores every other pointer;
3. movement updates at most once per animation frame and the canvas follows;
4. captured pointerup settles and approves exactly the displayed value;
5. pointercancel, lost capture, context loss, orientation/viewport geometry loss, or Escape cancels and restores the proposal without approval;
6. touching or dragging anywhere else remains the active canvas tool's input and never changes strength.

A tap on a specific rail position is an explicit slider gesture and may commit on its captured release. Hover is never required. The 100% and usual ticks are decorative and `aria-hidden`; the slider/readout exposes the information. No long-press, swipe, wheel, pinch, or ambient canvas gesture resolves consent.

Required phone browser proof uses 375 × 812 with touch enabled and asserts: the canvas remains visible above the strip; **the sheet is non-modal in peek — no `role="dialog"`, no `aria-modal`, no focus trap, no backdrop, no canvas isolation — and modal ownership is restored on peek exit**; focus on peek entry is on the peek host region and not on Approve; the rail, `Apply <N>%`, and `Back to Review` targets are each at least 44 px; no viewport or workspace overflow at the strip's measured inset; a drag changes the real canvas without document revision/History change; release creates exactly one revision and one undo entry; pointercancel creates none; focus returns to the invoking proposal/next result control; and the provider seat still opens the old full sheet with Compare Options.

## 5. Keyboard and screen-reader form

The Radix thumb exposes one `role="slider"` with `aria-label="Proposal strength"`, `aria-valuemin="0"`, `aria-valuemax="2"`, `aria-valuenow` in normalized strength, and an `aria-valuetext` built from the exact derived values. It is the only rail tab stop. Visual ticks and readout are not duplicate accessibility nodes.

The rail's discrete frames — registry-neutral 0%, the proposed 100% reference, and the current released position — are exposed as a **frame group inside cr1's one chip/listbox host** (north-star § 11.2), never as a second chip or a second listbox. CR3 does not change that host's button/listbox semantics: arrow keys move the active option, Enter/Space selects, Escape closes the listbox and returns focus without closing the preview, and **Enter must not approve while the frames chip holds focus** — approval by keyboard belongs to the focused slider alone. Selecting a frame auditions it; only the rail's own release, the strip's `Apply <N>%` button, or a frame descriptor's explicit `onCommit` commits, each through § 3.2's fences.

> **REVISION (review, 2026-09-03): frames are published into cr1's single host.** The earlier draft implied the rail owned its own presentation of alternatives.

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

**The byte rule is north-star § 4.9 (`.codex/north-star-canvas-reply.md:128-142`), and only that.** Every fence stays green, the boot shape guard and the precache root set are unchanged, and the eager delta this lane necessarily adds — the empty canvas-edge overlay host and the generic readback wiring in `CanvasView.tsx` (§ 3.8) — is **measured, stated, and capped by `docs/agents/bundle-audit.md` § 5's 2 kB escalation threshold**. AGENTS.md's dormant-code rule still applies: the host lands with cr3b, the lane that mounts it, never earlier with cr3a.

> **REVISION (review, 2026-09-03): the private "0.00 kB" landing gate is deleted.** North-star § 11.1 makes § 4.9's measured rule the only byte rule, precisely because literal boot/entry byte identity is impossible for a change that adds a slot to `CanvasView`.

**Primary root:** existing `agent-review-lazy/`, because the handle is a proposal-decision surface reached only after Agent Run is open (`docs/agents/bundle-audit.md:93-99`). `AgentProposalStrengthRail.tsx`, its model/session helper, and the displayed-frame inspection helper belong to chunk `agent-review`. **CR3 does not write their `MANUAL_CHUNK_SOURCE_PINS` entries**: north-star § 11.7 keeps `vite.config.ts` with the orchestrator from cr2 onward, so this lane hands the exact path list up in § 13 and the orchestrator pins them in one post-merge commit per wave. The import from the proposal region is dynamic.

**Learning root:** existing `agent-learn-lazy/` for the newly mounted taste-ledger V2 codec/store and the extracted speculative-render thresholds, pinned by the same orchestrator commit. A dynamic rail import may fetch this root on first eligible proposal; it remains one of the roots summed under the same 355 kB Agent fence.

**No new root is requested.** Do not edit `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, or `vite.config.ts`. If post-cr1 source topology makes the rail reachable before Agent Run opens or requires an eager static import of the rail from CanvasView, stop: that violates the chosen boundary rather than justifying a root or budget increase.

**Forecast, not measurement:** 1.4–1.9 kB gzip in `agent-review-lazy/`, 0.3–0.6 kB in `agent-learn-lazy/`, and a small stated eager delta in the entry/boot graph for the overlay host and readback wiring. Gross Agent on-demand risk is therefore 1.7–2.5 kB. The implementation must measure; if the summed Agent delta, or the eager delta, is greater than 2.00 kB, stop and report attribution before landing per bundle-audit § 5. First remove duplication and keep optional code behind first use; never raise a fence. The fallback contact sheet cannot be counted as a deletion while it remains reachable.

**Five required before→after numbers:** entry, boot, install-precached JS, summed on-demand Agent Run, and non-Agent on-demand. Quote the gate line and per-root `agent-review-lazy/` / `agent-learn-lazy/` figures. The non-Agent target is unchanged; entry, boot and install-precache are reported as measured numbers with attribution for every byte, not asserted as zero, and a content-hash-only change still requires attribution.

**Assets and precache:** no icon import, bitmap, font, WASM, shader, model, or PNG preview is added. The rail is CSS/Radix DOM. Both roots are already excluded from install precache. `CanvasView.tsx` may contain only the empty overlay host, the small generic method/lease/geometry wiring, and an `import()` of `src/ui/canvas/agent/agentDisplayedTransientFrameInspection.ts`; no static agent dependency may cross into the eager graph.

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
- `src/ui/canvas/agent/agentCanvasEdgeOverlayGeometry.ts` and its co-located test — the pure § 3.8 geometry/band module; despite its directory it imports nothing from `src/lib/automation/agent/**`.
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
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` and `AgentRunDecisionRegion.membership.test.ts` — **only** the eligibility branch, the lazy `AgentProposalStrengthRail` import, and the conditional that hides the Preview / Compare Options block for an eligible keyless proposal. The existing lazy route to `ProposalPreviewControls` and `ProposalOptionsSheet`, the `selectStrengthVariant` plumbing (`:161-162`, `:227`, `:323`), and the `ProposalStrengthVariantEntryV1` import (`:63`) are preserved for every fallback in § 3.7. cr1 also edits this file: rebase first.

  > **REVISION (review, 2026-09-03): added.** This is the sole render/route site for both surfaces the rail replaces (§ 1.15); without it binding rule 3 stopped the lane on its first cut.

- `src/ui/automation/agentRun/workspace/copy.ts`
- `src/ui/automation/agentRun/workspace/copy.policy.test.ts` — add this lane's own rows only; the **final** `copy.policy.test.ts` pass belongs to the orchestrator's integration lane (north-star § 11.11).
- `src/ui/canvas/CanvasActionsContext.tsx`
- `src/ui/canvas/CanvasView.tsx`
- `src/ui/canvas/CanvasView.agentCapability.test.ts`
- `src/lib/automation/agent/canvasPort.ts`
- `src/lib/automation/agent/operation/agentTasteLedger.ts` and `.test.ts`
- `src/lib/automation/agent/operation/agentTasteLedgerStore.ts` and `.test.ts`
- `src/lib/automation/agent/ghost/agentGhostStage.ts` and `.test.ts` — threshold extraction/re-export only.
- `src/lib/automation/agent/agentExecutionPolicy.ts` and `.test.ts` — Cut 2 only, after ADR 0069 **and** the ADR 0027 § 3 narrowing; the new option may replace only exact numeric-goal binding.
- `tests/e2e/agent-run.browser.spec.ts` — new test bodies and the `:5128-5304` Preview/Compare proof only. **`prepareAndRunAgentGoal` (`:442-453`) is orchestrator-owned** for the RENAME LANE (north-star § 7 § E2E discipline, § 11.10) and must not be edited, forked, renamed, or copied into a near-duplicate local driver; CR3 lands before that lane and therefore calls it unchanged (§ 10).
- `tests/e2e/touch-agent-run.browser.spec.ts`
- `docs/AUTOMATION.md`
- `docs/manual/agent-run.md`
- `docs/manual/accessibility.md`
- `CHANGELOG.md` — append one `[Unreleased]` entry without reordering neighbours.

The post-cr1 versions of `CanvasActionsContext.tsx` and `CanvasView.tsx` are shared inherited files. CR3 owns only two additive things there after rebasing — the displayed-frame readback extension (§ 3.3) and the agent-agnostic canvas-edge overlay host with its published geometry (§ 3.8), which together are this lane's one additive seam on each file — and it must preserve cr1's slot, phone peek, data attributes, and AT semantics exactly. The post-cr2 workspace/preset integration is likewise inherited; CR3 owns only the handle review/override path.

### Negative ownership — files the lane must not touch

- `PLAN.md`, `.codex/README.md`, `AGENTS.md`, `CLAUDE.md`, and every `.codex/cr*-*.md` other than this spec.
- `docs/adr/**`, including the ADR 0034 second amendment, the ADR 0027 § 3 narrowing, new ADR 0069, and `docs/adr/README.md`; the orchestrator owns ADR minting. `.codex/ax33-touch-review.md` and `.codex/ax27-taste-ledger.md` are likewise historical specs the lane never edits — the AX33 narrowing and the consolidated AX27 amendment are minted by the orchestrator from the drafts and citations in § 2.
- cr1's pure proposal→Document mapper and core transient-slot module except through the public contract cr1 exposes. Do not rename, relocate, duplicate, or weaken them. If cr1 places the displayed-readback method in one of those modules, request a serial ownership handoff and record it before editing.
- cr2's `src/lib/automation/agent/local/agentLocalPlanner*.ts`, preset/intent table, preset plan admission/resolver, and their tests. CR3 consumes the emitted preset proposal and does not change word routing.
- cr8's `src/lib/automation/agent/agentEditCritic.ts`, its tests/copy, critic voice table, and any clipping-hatch painter. CR3 supplies only the frame hook.
- cr4's files, by path: `src/ui/automation/agentRun/run/agentRunRestorePointMint.ts` (+ its test), `src/lib/automation/agent/run/agentRunRestorePoint.ts`, `src/lib/automation/agent/run/agentRunRollback.ts`, `src/ui/automation/agentRun/run/AgentRunRestorePoint.tsx`, `src/ui/panels/HistoryPanel.tsx`, `src/engine/Compositor.ts`, `src/lib/effect/effectComparison.ts`, and cr4's yet-to-exist Instant-posture, agent-edit-chip and `pushProjectDocumentVersionIfCapacityV1` modules (no such symbol exists in the tree today; do not create one). CR3 lands first and cr4 rebases onto it (binding rule 8); CR3 imports `EFFECT_COMPARISON_ARROW_STEP` / `EFFECT_COMPARISON_LARGE_ARROW_STEP` from `effectComparison.ts` and edits nothing there.
- `src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts` — the AX33 guard. The orchestrator's integration lane owns the exhaustive `REVIEW_SURFACES` scan list (north-star § 11.11), so CR3 **hands up** the rail's path and the carve-out text drafted in § 2 rather than editing this file; the rail's own test file carries the local proof required by AC-13.
- `vite.config.ts`, and every `MANUAL_CHUNK_SOURCE_PINS` entry — orchestrator-owned from cr2 onward (north-star § 11.7). Hand the module path list up in § 13.
- `src/ui/primitives/Slider.tsx` and its tests; the vertical release semantics stay local to the lazy rail.
- `src/lib/automation/agent/agentRunProtocol.ts`, provider-turn/protocol files, provider transports, consent modules, repair ledger, repair grant, hosted control plane, and every live-provider fixture/pin. The release token and exact strength must not enter provider-visible journal DTOs; the existing execution row stays unchanged.
- `src/lib/automation/agent/agentCommandParityDecisions.ts`, command manifest/catalog, recipe command declarations, and tool surface.
- `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, and their tests; no new root/fence is requested.
- `src/ui/panels/PropertiesPanel.tsx`, manual effect sliders, editor store mutation actions, compositor/shaders, selection/spatial modules, and `assets/`.

If an excluded path is genuinely required, stop that cut and return the exact need to the orchestrator. Do not expand ownership silently.

## 9. Out of scope — with reasons

1. **Unplanned release before ADR 0069 and its ADR 0027 § 3 narrowing.** It has no lawful numeric-authorship channel while ADR 0027 § 3 stands unamended. Cut 2 remains compiled off/absent until both are accepted.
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
- **AC-8 — the goal-proof pin.** Rename/rewrite the current test at `src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:2458-2503` to the exact title `the goal proof is never widened by a variant choice`. **Preserve, do not delete, its shipped numeric-refusal case** — ADR 0069 re-pins that refusal, it does not remove it, and the case must still prove an unprovable strength fails closed. `src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts` must additionally carry a `describe`/`it` whose name contains the exact phrase `the goal proof is never widened by a variant choice`, so § 11's `-t`-filtered mutation command actually collects tests from both files rather than resting entirely on the component test. Its first arm preserves today's unplanned/provider rejection. Its second arm proves one exact plan-bound release after the amendment. Its negative arms try a one-per-mille neighbour, same-family forged object, second consume, stale document, stale plan cursor transition, stale displayed frame before sealing, provider source, and simultaneous rail/fixed-option override refs; every one reaches no executor. A positive assertion proves ordinary slot cleanup after a valid seal does not accidentally discard the only handoff. After ADR 0069, add the unplanned keyless exact-success case without weakening those negatives.
- **AC-9 — expectation honesty.** A changed release above 0 retains only inspection `increase`/`decrease` directions widened to `[1, 10000]`; a 0 release drops every expectation, and magnitude, `within`, `unchanged`, diff-only, and invalid/empty assertions always drop. Repair preauthorization remains absent. 1000 uses the original proposal/expectation path unchanged.
- **AC-10 — taste is preference, not authority.** V1 migrates in memory without a read write; V2 exact parse/serialize and bounds pass. Five witnessed releases—including valid 0-per-mille commits—reveal the rounded usual value; fewer than five, malformed, or unavailable storage starts at 100%. Starting at usual performs no approval/mutation. Reset clears only that class's strength aggregate. Failed, unwitnessed, and executor-no-op releases write nothing. Saturating `255 / 510_000` with another 2000-per-mille release decays to a valid bounded `128 / 256_000`, and a nonuniform saturation preserves its rounded mean within one per mille.
- **AC-11 — device fuse.** 24,000,000 pixels and 4,000 ms remain eligible; 24,004,000 pixels and 4,001 ms fall back. A slow settle clears/revokes and never commits. The fuse is tab-memory only and independent from ghost's last-duration state.
- **AC-12 — staged retirement.** All three scalar families pass real-canvas tests before the eligible local path hides Preview/Compare Options. The provider, non-scalable, slow, oversized, missing-slot, and pre-ADR paths retain today's exact controls/copy. The separate opacity candidate sheet remains.
- **AC-13 — phone, AT, and the declared gesture bend.** § 4's 375 × 812 assertions pass, including the **non-modal** peek (no `role="dialog"`, no `aria-modal`, no focus trap, no backdrop) and restored modal ownership on exit. § 5's slider role, value text, steps, Enter/Escape, focus, and coalesced announcement pass, and Enter on the frames chip does not approve. No sixth CanvasView live region exists. Canvas tool pointer events outside the rail are unchanged. **The AX33 § 3.5 carve-out is proved, not assumed:** the rail's own test proves that only a captured pointerup from a pointerdown inside its ≥ 44 px hit area, Enter on the focused slider, or a press on the labelled `Apply <N>%` button resolves a decision — swipe, fling, long-press, double-tap, wheel, hover, focus change, an uncaptured pointerup, and a pointerdown that began outside the hit area all resolve nothing — and that no other decision (Keep, Undo, Decline, Revert, Stop) is reachable from the rail at all. The lane hands the `REVIEW_SURFACES` addition and carve-out text to the orchestrator's integration lane (§ 8, § 13).
- **AC-14 — privacy/parity.** No network/provider call, new tool declaration, editor command, parity row, raw pixels outside Canvas, or durable authority field is introduced. Existing provider request count/copy assertions are byte-identical.
- **AC-15 — bytes.** Five before→after numbers are recorded and every changed byte is attributed. The Agent on-demand increase is ≤ 2.00 kB or the lane stops; the eager delta from the overlay host and readback wiring is measured, stated, and likewise capped by bundle-audit § 5's 2 kB escalation threshold (north-star § 4.9) — it is **not** asserted to be 0.00 kB. Non-Agent on-demand is unchanged. Every fence stays green, the boot shape guard and precache root set are unchanged, `agent-review-lazy/` contains the rail/readback helper, `agent-learn-lazy/` contains learning/limits, neither is precached, and CanvasView's sourcemap contains no static rail/taste/critic import.
- **AC-16 — the mount is real.** The rail renders through CanvasView's agent-agnostic overlay host and CR3 creates no second host, no second chip, and no second listbox: a source scan proves `CanvasView.tsx` imports nothing from `src/lib/automation/agent/**`, `src/automationRuntime/**`, or Agent Run UI, and that the host root is `pointer-events-none` with only the rail's ≥ 44 px lane `pointer-events-auto`. Geometry unit tests over `agentCanvasEdgeOverlayGeometry.ts` prove the band tracks `documentRect` under pan/zoom/resize, sits inside the visible document bounds rather than the viewport edge, respects the measured strip inset, and returns the closed refusal below 160 px of usable rail. A second registration against the occupied host refuses instead of replacing, and a lost lease cancels the session without approving. The rail's frames appear as one frame group in cr1's single chip host.

### Targeted unit/component commands during implementation

Run these after their owned slice, never concurrently with another heavy suite:

```sh
npx vitest run src/automationRuntime/proposalPreviewCoordinator.test.ts
npx vitest run src/ui/automation/agentRun/proposal/agentProposalStrengthRailModel.test.ts src/ui/automation/agentRun/proposal/agentProposalStrengthSession.test.ts src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.test.tsx
npx vitest run src/ui/canvas/agent/agentDisplayedTransientFrameInspection.test.ts src/ui/canvas/agent/agentCanvasEdgeOverlayGeometry.test.ts src/ui/canvas/CanvasView.agentCapability.test.ts
npx vitest run src/lib/automation/agent/operation/agentTasteLedger.test.ts src/lib/automation/agent/operation/agentTasteLedgerStore.test.ts src/lib/automation/agent/ghost/agentSpeculativeRenderLimits.test.ts src/lib/automation/agent/ghost/agentGhostStage.test.ts
npx vitest run src/ui/automation/agentRun/proposal/ProposalPreviewControls.test.tsx src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx src/ui/automation/agentRun/workspace/copy.policy.test.ts src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
npx vitest run src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts src/lib/automation/agent/agentExecutionPolicy.test.ts
```

The last policy command is Cut 2 only. `touchConsentInvariant.test.ts` is **run, not edited** (§ 8): it must stay green against the tree CR3 lands, and its `REVIEW_SURFACES` extension arrives with the orchestrator's integration lane. Every command must report zero failed tests and zero unhandled errors.

### E2E pins touched

Update, do not weaken, the current `tests/e2e/agent-run.browser.spec.ts:5128-5304` Preview/Compare proof. Keep it as the provider/fallback pin and add a separate keyless plan-bound test titled `renders and releases one exact plan-bound strength on the displayed canvas`. It must exercise a real WebGL canvas, all three scalar families across subcases, no store/History mutation during drag, exact final release, one undo, stale-frame refusal, and fixed fallback.

**The canonical helper is not this lane's to touch.** `prepareAndRunAgentGoal` (`tests/e2e/agent-run.browser.spec.ts:442-453`) is reserved for the orchestrator's RENAME LANE, which runs after cr4 Half A (north-star § 7 § E2E discipline, § 11.10). CR3 lands before it, so the new keyless test **calls the helper unchanged** for the open → goal → prepare → consent → ask → approve path and adds only its own rail interactions afterwards; it must not edit, fork, rename, or hand-inline a near-duplicate of it. § 13 hands the exact new call sites up so the rename lane can re-point them to `runInstantLocalGoal` in one commit.

> **REVISION (review, 2026-09-03): the helper guard is now carried into the lane's binding text.** The spec owned the file the helper lives in and never named it.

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
npm run docs:source-pins -- src/ui/automation/agentRun/proposal/
npm run docs:source-pins -- src/ui/canvas/agent/
npm run docs:source-pins -- src/lib/automation/agent/ghost/
```

Expected: build and gate exit 0, with the five numbers and per-root attribution captured. `npm run build` is what fails a dead `MANUAL_CHUNK_SOURCE_PINS` entry (`evaluateSourcePathPinExistence`), so the dead-pin expectation belongs to the build/gate step, not to the inventory CLI. The three inventory runs are read-only confirmations that, once the orchestrator's pin commit has landed (§ 6), each new module appears with a `chunk-pin` dependent; before that commit they legitimately list nothing.

**Manual step, required and not automatable:** re-read every `file:line` in § 1 against the rebased tree and record a `> **DEVIATION (implementation, <YYYY-MM-DD>): …**` for each that moved, per binding lane rule 4. No script performs this.

> **REVISION (review, 2026-09-03): `npm run docs:source-pins -- .codex/cr3-the-handle.md` was a vacuous gate.** `docs:source-pins` builds an inventory of **source** paths that scripts, tests and chunk pins depend on and takes one path filter over it (`scripts/list-source-pins.ts:972-987`, `:1030-1050`); a `.codex/*.md` argument matches nothing, prints an empty inventory, and exits 0. It cannot read markdown, cannot validate this spec's pins, and cannot detect a dead chunk pin.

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

Before each arm, save byte-identical originals and hashes. **All three mutated files are snapshotted**, including the shared workspace hotspot where the run-loop consumption point lives:

```sh
cr3_mutation_dir="$(mktemp -d)"
cp src/lib/automation/agent/trust/agentProposalStrengthRelease.ts "$cr3_mutation_dir/release.ts"
cp src/automationRuntime/proposalPreviewCoordinator.ts "$cr3_mutation_dir/coordinator.ts"
cp src/ui/automation/agentRun/AgentRunWorkspace.tsx "$cr3_mutation_dir/workspace.tsx"
shasum -a 256 \
  src/lib/automation/agent/trust/agentProposalStrengthRelease.ts \
  src/automationRuntime/proposalPreviewCoordinator.ts \
  src/ui/automation/agentRun/AgentRunWorkspace.tsx
```

> **REVISION (review, 2026-09-03): the script mutated a file it never snapshotted, and restored one it never mutated.** Arm B's consumption checks live beside today's `approvedProposalOverrideRef` at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:4654-4657` (§ 3.2), so a neutralised authority check could have been left behind in that shared hotspot; symmetrically `proposalPreviewCoordinator.ts` was restored by both arms and mutated by neither. Arm A now carries a real coordinator mutation, and the workspace is snapshotted and restored.

**Arm A — exact fingerprint/parser proof.** Two mutations, applied together so a layered guard cannot survive as an equivalent mutant:

1. in `agentProposalStrengthRelease.ts`, change the release matcher so same family/tool/operation/target is enough even when `releasedProposalFingerprint` or exact reparsed args differ; if the implementation has two guards (token matcher and policy option matcher), neutralize both;
2. in `proposalPreviewCoordinator.ts`, make the V2 derivation fingerprint and return the **requested** scaled proposal without re-parsing it through the family parser, so a clamped or invalid concrete proposal keeps the requested identity.

Run:

```sh
npx vitest run src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx -t "the goal proof is never widened by a variant choice"
```

Required red: the one-per-mille neighbour or forged exact-args case reaches the acceptance branch/executor. A red caused only by changed copy/type shape is not proof; strengthen the fixture until the wrong proposal would execute absent the guard.

Restore Arm A before Arm B:

```sh
cp "$cr3_mutation_dir/release.ts" src/lib/automation/agent/trust/agentProposalStrengthRelease.ts
cp "$cr3_mutation_dir/coordinator.ts" src/automationRuntime/proposalPreviewCoordinator.ts
shasum -a 256 \
  src/lib/automation/agent/trust/agentProposalStrengthRelease.ts \
  src/automationRuntime/proposalPreviewCoordinator.ts
```

The restored hashes must equal the first recorded hashes and the targeted command must return green.

**Arm B — one-use and drift revocation.** In `src/ui/automation/agentRun/AgentRunWorkspace.tsx`, at the run-loop consumption point that succeeds today's `approvedProposalOverrideRef` read (`:4654-4657`), temporarily stop consuming the token and bypass the exact document/plan-transition/approved-review-handoff checks. Also neutralize the live slot/frame check at pre-seal mint in `agentProposalStrengthRelease.ts`; do not mutate the intentional post-seal slot-cleanup exception. If mint and consume independently validate the same liveness fact, neutralize both copies so this is not an equivalent mutant. Run the same targeted command.

Required red: the second consume, stale-document/plan-transition, or stale-pre-seal-frame subcase is admitted. Again, the intended authority assertion—not a null dereference—must fail; the valid sealed-handoff case stays green until the guard is restored.

Restore and verify:

```sh
cp "$cr3_mutation_dir/release.ts" src/lib/automation/agent/trust/agentProposalStrengthRelease.ts
cp "$cr3_mutation_dir/coordinator.ts" src/automationRuntime/proposalPreviewCoordinator.ts
cp "$cr3_mutation_dir/workspace.tsx" src/ui/automation/agentRun/AgentRunWorkspace.tsx
shasum -a 256 \
  src/lib/automation/agent/trust/agentProposalStrengthRelease.ts \
  src/automationRuntime/proposalPreviewCoordinator.ts \
  src/ui/automation/agentRun/AgentRunWorkspace.tsx
npx vitest run src/lib/automation/agent/trust/agentProposalStrengthRelease.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx -t "the goal proof is never widened by a variant choice"
```

All three hashes must match their originals and the restored tests must pass. Both files in that command carry a case matching the filter (AC-8), so a green run is evidence from both altitudes rather than from the component test alone. Remove the temporary directory after recording the evidence. If either neutralization stays green, do not claim the guard: the test is observationally equivalent or the supposed guard is not load-bearing.

**Displayed-frame companion mutation.** Separately, make `inspectDisplayedTransientFrame` fall back to `useEditorStore.getState().document` when its frame token is stale. `agentDisplayedTransientFrameInspection.test.ts` AC-3 must go red by returning committed-100% metrics where the fixture's displayed frame is 170%. Restore by saved sha256. This proves the cr8 hook cannot label the wrong pixels, but it is not a substitute for both authority arms above.

## 12. Risks / known failure modes

1. **ADR prerequisite.** Without the ADR 0034 amendment, cr2's displayed preset comparator makes changed release plan drift. Shipping an enabled control before the amendment creates an attractive dead end; keep it audition-only with explicit copy or do not mount it.
2. **Sibling contract drift.** cr1 and cr2 are not present in this planning worktree. Their actual post-merge APIs may differ from the north-star rows. Rebase, cite, and adapt; never create a competing slot or preset route. Four inherited contracts are load-bearing for CR3 and must be re-read at rebase rather than assumed: cr1's **transient document slot**, its **single chip/listbox host** and frame-descriptor composition model (north-star § 11.2), its **non-modal peek strip** with a caller-supplied primary label and a measured published inset (§ 11.3, § 11.4), and cr1's edits to `AgentRunDecisionRegion.tsx`. If cr1 ships the peek strip still modal, or the chip host without frame groups, stop cr3b and report it: § 3.8, § 4 and § 5 are written against those contracts and the rail cannot be dragged over a trapped, backdropped sheet at all.
3. **Async reordering.** WebCrypto fingerprints may resolve out of sequence. A stale derivation that paints after a newer pointer position makes the canvas lie; sequence and slot-ack checks are mandatory.
4. **Approximate release.** Pointerup can occur between desired-value capture and frame display. Approval must wait for a final exact derive/render acknowledgement, even if that creates a brief `Finishing…` state.
5. **Neutral is not original.** At 0%, numeric fields use registry defaults and opacity uses fully opaque; an update can visibly differ from the current document, and adding a neutral node can still change structure. Copy and tests must never call it Original. The checked executor's existing no-op result—not the rail's percentage—decides whether a History entry exists.
6. **Clamp collisions.** Different per-mille positions can clamp to identical args. Authority fingerprints the concrete proposal, while UI/taste may retain requested strength. Exact-value readout must reveal the clamp; never imply the numeric params kept moving.
7. **Single-slot contention.** A look hover, effect solo, History scrub, a cr4 run-checkpoint comparison, or a cr8 canvas-pointer-down revocation may replace the handle. cr1 § 3.2's **render-precedence matrix** (north-star § 11.5) names every occupant of the canvas's one speculative source and decides; a lost lease cancels, never silently reacquires after release. The § 3.8 overlay host is a separate, non-exclusive concern from that matrix — losing the document slot still cancels the session even though the host element survives.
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
20. **Large-file conflict, and cr4 in particular.** `AgentRunWorkspace.tsx`, `CanvasView.tsx`, `CanvasActionsContext.tsx` and `AgentRunDecisionRegion.tsx` are shared merge hotspots; `vite.config.ts` is no longer this lane's at all (§ 6, § 8). The sibling that provably collides is **cr4**: it owns the Instant posture inside `AgentRunWorkspace.tsx`, the agent History rows, `Compositor.ts` / `effectComparison.ts`, and it inherits this lane's taste-ledger V2 — and the orchestrator's RENAME LANE rewrites `prepareAndRunAgentGoal` in the very e2e file CR3 appends a keyless test to. The order is fixed by binding rule 8: **cr3 lands before cr4, cr4 rebases onto cr3**, and the rename lane runs after cr4 Half A, so CR3 calls today's helper unchanged. Rebase after siblings, make one additive seam per shared file (north-star § 11.10), and never overwrite unrelated changes.

## 13. Report

The implementation lane's final message must contain, in this order:

1. **Outcome and commits:** implementation commit(s) **per half (cr3a, cr3b)**, whether Cut 1 and/or Cut 2 is enabled, and the accepted authority commit(s) it is legally downstream of — the ADR 0034 second amendment, the ADR 0027 § 3 narrowing, the AX33 § 3.5 narrowing, the consolidated AX27 § 1D.3 amendment, and ADR 0069 where applicable.
2. **PLAN paragraph:** the exact 3–6 sentence paragraph below with placeholders replaced.
3. **Deviations:** every dated deviation added to § 1, including current source lines and what changed/refused.
4. **Authority evidence:** the exact-release test result, staged-token consume point, plan/policy refusal matrix, provider unchanged proof (including no new journal/protocol field), checkpoint/witness/one-undo evidence, and whether ADR 0069 remained gated.
5. **UX evidence:** desktop and 375 × 812 browser results, focus/announcement behavior, all three scalar-family cases, 0/Escape/pointercancel, and every fallback route.
6. **Taste evidence:** migration/reset/sample-floor results and proof that reading/starting wrote and authorized nothing.
7. **Byte evidence:** all five before→after numbers, `agent-review-lazy/` and `agent-learn-lazy/` attribution, precache/static-boundary result, and the 2 kB decision.
8. **Verification:** targeted commands, exact e2e titles and counts, serial integration sweep, baseline-attributed failures, and all mutation red/restore hashes.
9. **Parity:** state verbatim: `CR3 registers and re-tiers no editor command; agentCommandParityDecisions.ts is unchanged.` Or stop and report the owner decision needed if that became false.
10. **Hand-ups the orchestrator needs** (north-star § 11.7, § 11.11), each as an exact list:
    - **New-module path list for `vite.config.ts`:** every created source file and the chunk it belongs to (`agent-review` for `AgentProposalStrengthRail.tsx`, its model/session modules and `agentDisplayedTransientFrameInspection.ts`; `agent-learn` for the taste-ledger V2 codec/store and `agentSpeculativeRenderLimits.ts`). CR3 writes no pin itself.
    - **AX33 guard extension:** the rail's repo-relative path plus the § 2 carve-out text, for the integration lane that owns `touchConsentInvariant.test.ts`'s `REVIEW_SURFACES` list.
    - **E2E call sites:** every new use of `prepareAndRunAgentGoal`, so the RENAME LANE can re-point them to `runInstantLocalGoal` in one commit.
    - **Docs paragraph:** the lane's paragraph for `docs/manual/agent-run.md`, `docs/manual/accessibility.md` and `docs/AUTOMATION.md`, for the orchestrator's end-of-program docs lane.
    - **`copy.policy.test.ts` rows** added by this lane, for the integration lane's final pass.
11. **Follow-ons:** cr8 displayed-frame hook, held repair path, provider scope owner call, and literal Compare Options deletion conditions.

Paste-ready PLAN template:

> CR3 makes the keyless proposal visible on the real canvas and lets the operator finish its strength from `<minimum>%` to `<maximum>%`; the accepted release is parser-revalidated, fingerprinted, and committed through the existing checkpoint/witness path as one native undo entry. The lane shipped as two halves — `cr3a` (per-mille scaler, taste-ledger V2, extracted speculative-render limits, release token) at `<commit>` and `cr3b` (canvas-edge rail, session, displayed-frame readback, decision-region mount, run-loop handoff) at `<commit>`, landing before cr4. The plan-bound cut is legally downstream of `<ADR 0034 second amendment commit>`, `<ADR 0027 §3 narrowing commit>` and `<AX33 §3.5 narrowing commit>`, while unplanned gesture authorship is `<disabled pending ADR 0069 | enabled after ADR 0069 commit>`; taste rows sit under the consolidated AX27 §1D.3 amendment and change the visible starting position but never authorize a commit. All three scalar preview families are covered, the phone peek is non-modal with a labelled `Apply <N>%` twin for the release gesture, and Compare Options remains only for `<provider/non-scalable/slow/oversized/other fallbacks>`. Verification: `<targeted tests and e2e counts>`; bundle: entry `<before→after>`, boot `<before→after>`, install-precache `<before→after>`, Agent on-demand `<before→after>`, non-Agent on-demand `<before→after>` — all measured and attributed under north-star §4.9, with `<mutation red/restore summary>`.

README row to return unchanged (it is already the live row in `.codex/README.md:234`):

```md
| [`cr3-the-handle.md`](cr3-the-handle.md) | CR3 — The handle: finish the edit on the canvas |
```

> **REVISION (review, 2026-09-03): the README row is corrected to the shipped one.** The spec previously returned `| Finish the Edit on the Canvas |`, which is not the row in `.codex/README.md`; returning it would have rewritten a row the orchestrator owns.

## 14. Open questions for the owner

1. **Accept the ADR 0034 second amendment and its companion AX33 § 3.5 narrowing?** Together they are the blocker to Cut 1 release-to-approve for cr2's preset-born plan: the first admits a released value inside an approved preset step, the second makes the release gesture itself lawful on a review surface. Accepting only one ships nothing — an authorized value with no lawful gesture, or a lawful gesture with no authorized value. Without both, CR3 can ship only inert audition plus the existing approval path at 100%.

   > **REVISION (review, 2026-09-03):** the AX33 § 3.5 narrowing is now an owner question in its own right, because it is the one user-protecting consent rule this lane bends.

2. **Accept ADR 0069 and its companion ADR 0027 § 3 narrowing, and later extend them beyond keyless?** This spec recommends accepting the keyless-only draft and leaving companion/hosted/BYO-key proposals unchanged. Provider extension is a separate owner decision with new provider/consent evidence, not a CR3 implementation judgment.
3. **When, if ever, may Compare Options be deleted globally?** Current hard constraints require it for provider seats and the mandated slow/oversized fallback. Literal deletion needs an owner-approved replacement fallback and a revision of the provider-byte-identical requirement; CR3 otherwise retires it only from the eligible keyless primary path.

> **NOTE (orchestrator RENAME lane, 2026-09-04): the canonical e2e helper this spec calls by its pre-rename name no longer exists — `prepareAndRunAgentGoal` is now `prepareAndRunProviderGoal` (provider seats, unchanged body and assertions), and the keyless seat has `runInstantLocalGoal` in `tests/e2e/instant-local.agent-run.browser.spec.ts`. This spec landed before the rename and its `file:line` citations are correct for the tree it landed on; a lane rebasing onto main today calls the new names.**

## CR3d — Cut 2 implementation deviations (2026-09-05)

> **DEVIATION (implementation, 2026-09-05): the rail's authority is a three-way answer the session module owns, and the "Cut 2 is absent at compile time" language throughout this spec is now historical.** The spec, § 8's positive list, and `agentProposalStrengthRelease.ts`'s own header all said ADR 0069's member must be *unrepresentable* until the ADR was accepted. It was accepted 2026-09-03 (keyless-only), so CR3d adds it: `unplanned-keyless` joins `AGENT_PROPOSAL_STRENGTH_RELEASE_AUTHORITY_KINDS_V1`, carries its `kind` and nothing else (an authority object with any extra own property refuses `release-authority-invalid` at mint), and `consume` refuses it whenever a plan transition is stated — the negative half of the ADR's "either reader rejects the other member". The consume request's five plan fields therefore became optional, and the `proposed-plan-step` branch gained an explicit presence guard so an absent transition is drift rather than a throw. **What the spec did not anticipate is where the authority is chosen.** `AgentProposalStrengthRail.tsx:551-556` computed it inline as a two-arm fallback ending in `null`; a Cut 2 that could not edit the rail could not be reached from any surface. The decision moved to `agentProposalStrengthReleaseAuthorityV1` in `agentProposalStrengthSession.ts` (owned by this lane) and the rail now calls it. Ownership of `AgentProposalStrengthRail.tsx` + its test was granted by the orchestrator, dated 2026-09-05, for exactly that expression.

> **DEVIATION (implementation, 2026-09-05): `AGENT_PROPOSAL_STRENGTH_AUTHORITY_PENDING_COPY` is now the second of two layered guards, not a surface an operator can reach — do not read it as dead code.** The grant that admitted the rail edit assumed the copy would stay reachable through "a non-keyless run source still shows the authority-pending sentence". It does not, and the reason is one guard earlier: `agentProposalStrengthIdentityIsCurrentV1` (`agentProposalStrengthSession.ts:300`) refuses any run source but the literal `local-planner`, so a release on a provider binding never reaches the authority question and produces the STALE-FRAME copy instead. Beyond it, the workspace never builds a binding for a provider seat and `mintAgentProposalStrengthReleaseV1` refuses a non-keyless source outright. The branch and the copy are kept as defence in depth under north-star § 11.35 (a property held by a pair, each layer pinned where it is observable): the resolver's own refusal is pinned directly in `agentProposalStrengthSession.test.ts` across five seats including `auto` and the empty string, and `AgentProposalStrengthRail.test.tsx` pins that a `gemini` binding stages nothing. A future mutation audit that neutralises the resolver's seat check will see the SESSION test go red, not the rail's.

> **DEVIATION (implementation, 2026-09-05): the execution policy option replaces the MAGNITUDE, never the mention — § 2's "replace the `locallyBindsNumericValue` term" needed a finer cut than one call site.** The naive reading (replace the whole `goalExplicitlyAllows*` term) would have let a release admit a parameter, an opacity, or a target the operator's request never named, because those helpers prove far more than the number. `operatorReleasedProposal` therefore threads a `releasedMagnitude` flag into `goalExplicitlyAllowsLayerProperties`, `goalExplicitlyAllowsAdjustment`, `goalExplicitlyAllowsEffect` and `effectParameterIsExplicit`, and inside them it substitutes only the numeric LITERAL: `RELEASED_MAGNITUDE_NUMERIC_PATTERN` stands in for `numericLiteralPattern(value)` in the clause regexes, and the `locallyBindsNumericValue` calls for scalar params and opacity are skipped while `hasWholeToken` naming survives. Boolean, enum, colour, array, visibility and blend-mode terms are deliberately left unguarded — a proposal carrying one is not magnitude-pure and cannot mint a token, so those lines are a second, independent statement of the same fence. `AGENT_OPERATOR_RELEASE_KEYLESS_SOURCE` is a separate constant from CR7's `AGENT_REVIEWED_REGION_KEYLESS_SOURCE` despite the identical literal: they are two different rules, either could be narrowed alone, and sharing the constant would make one lane's edit silently move the other lane's fence.

> **DEVIATION (implementation, 2026-09-05): `AgentRunWorkspace.tsx` needed three regions, not the one the lane brief allowed — an unplanned release has no plan step to prove it with.** The consume point is the first; but an `unplanned-keyless` call reaches `classifyAgentExecutionCall` with `approvedPlanStep === undefined`, so the consumed token must travel to the policy. It does so as an explicit parameter on `executeProposal` (region 2) and one field in its options object (region 3), not through a ref — the orchestrator's instruction, dated 2026-09-05, was that a ref "would hide the authority's path from the reader, which is what the parity and AX33 scans exist to see". The run source passed beside it is `runSourceRef.current`, the run's RECORDED locked source, never the provisional `effectiveRunSource`, which resolves `'auto'` and would read an unanswered companion probe as a keyless choice (the distinction cr4 Half A's fixer established, restated in `AgentRunWorkspace.tsx:1093-1108`).

> **DEVIATION (implementation, 2026-09-05): a shipped CR3b defect, found by the first test that ever drove a proposal-seat release to EXECUTION.** On the proposal seat the rail set `stagedReleaseRef.current = minted.release` and then called `live.releaseStrength(...)`, which resolves the review — which unmounts the rail — whose unmount cleanup revokes the staged token. Every proposal-seat release therefore died in the run loop as `release-already-consumed` and tore the run down as plan drift, in the shipped tree, since cr3b. CR3c had already written the ownership-transfer rule for the plan seat and expressed it by never staging there; the proposal seat never got the same sentence. Fixed by clearing the ref once the handoff is made, with the reasoning stated at the site. It survived because no test at any altitude drove that path to execution: the rail's own tests assert the handoff array, and both e2e arms asserted CR3b's refusal. Both gaps are now closed — `AgentRunWorkspace.localPlanner.test.tsx` drives release → consume → executor, and the two browser arms below assert the applied edit. The mutation is exact: restore the un-cleared ref and the localPlanner arm's execution assertion goes red.

> **DEVIATION (implementation, 2026-09-05): four e2e/unit pins asserted CR3b's refusal on the seat ADR 0069 covers, so they are re-pinned rather than added to.** § 10 and the lane brief expected ONE added e2e arm. In fact the refusal was pinned at four altitudes and every one of them describes the unplanned keyless proposal review: `agentProposalStrengthRelease.test.ts`'s "an unprovable strength is rejected fail-closed" (its unplanned-mint half became an unadmitted-KIND half; the provider-seat half is byte-unchanged and is now the sentence that says the new authority did not leak), `AgentProposalStrengthRail.test.tsx`'s "Cut 1 is plan-bound, and says so when it is not", `tests/e2e/agent-run.browser.spec.ts`'s "renders and releases one exact plan-bound strength on the displayed canvas", and `tests/e2e/touch-agent-run.browser.spec.ts`'s "keeps the proposal strength handle operable at 375 by 812". The two browser arms were RUN, not handed up unrun (`node_modules` is a copy in this worktree and the program's finishing plan makes every remaining lane browser-enabled): both pass in `chromium-agent-run`, at 6.6 s and 15.1 s. `AgentRunWorkspace.localPlanner.test.tsx` was granted, dated 2026-09-05, for the keyless positive arm, because `AgentRunWorkspace.test.tsx` is the Gemini-seat file and ADR 0069 is keyless-only, so a positive arm cannot exist there — its case keeps the refusal and gains an explicit negative (no strength rail exists on a provider seat at all).
