# General image assignments — Fable plan and implementation contract

**READ FIRST:** AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
 docs/agents/automation-contracts.md.

**Baseline:** clean main and integration at `75555d7adf2b7d1e95716e77e5b7c885b7bf08e2`.
**Owner instruction (2026-10-25):** “ask fable if it could improve this agentic engine
for multiple tasks. it plans you then implement”. Fable 5.1 planned this milestone
through Claude CLI (`claude-fable-5-1`, read-only Read/Glob/Grep). The raw planning
receipt remains under `.artifacts/test-results/general-image-assignments-20261025/fable/`
in the primary checkout. Codex owns implementation, independent review and qualification.
The previous OpenAI live canary remains explicitly deferred; no live image/model
qualification or image-service call is included here. This Fable consultation is the
separately requested planning action.

## Accepted implementation clarifications

The Fable plan below is the design baseline. These source-backed corrections take
precedence over its suggested shapes and mechanics; they do not substitute a new roadmap.

1. Assignments are memory-only and survive successive explicitly submitted tasks in the
   same open session, not reloads. Keep remains explicit for each step. No automatic batch
   scheduler, new files, collection authority, or native instruction grammar is added.
2. The assignment admits at most eight tasks. Existing per-task ceilings remain unchanged:
   24 model calls, eight experiments, four inspections, six candidates and ten minutes.
   Copy discloses 24 requests per task and at most 192 per assignment. Each Continue is an
   explicit new task grant and fresh task id; the task count is independent of Keep count.
3. Image-service reservations belong to the assignment. Reserve before dispatch. Failed,
   aborted and unknown outcomes retain their full reservation. Only a live matching
   response may settle its own reservation; a late old-task result cannot refund or change
   a new task. Continuation gets only the original allowance's remaining amount. Retire
   the prior worker grant before dispatching a new one.
4. Continue owns a synchronous in-flight reservation, fresh AbortController and epoch
   before capture. Stop/dispose/new assignment invalidate it. Refused capture cannot
   consume a task, change directions/source, or dispatch a worker request. Start/Continue
   stay blocked while capture or publication settles, even if Stop changes visible phase.
   Publication uncertainty is latched and cannot be cleared through Stop/Continue. The view
   exposes transitionPending so New Task cannot replace the controller while a capture or
   publication is still settling after Stop.
5. Hash the full candidate before publication, then recheck cancellation/currentness.
   After proven commit, recording the historical step has no fallible awaited operation.
   Reconcile a proven commit before late cancellation; Stop cannot erase actual history.
6. Add browser-only source continuity evidence to capture and proven publication. A
   sourceKey is issued by the canvas host from exact document object, replacement epoch,
   history object, renderer generation/bridge and compositor resource witness. Capture
   reuses it only while those match; post-Keep gets a fresh key. Controller input carries
   sourceKey (null only for explicit test/legacy callers), and step receipts retain the
   proven publication key. It never enters provider or worker payloads. Continuation on
   changed state reopens current completion marks while preserving historical receipts.
   With a retained protection mask, changed or unverifiable source continuity refuses
   Continue and asks for a fresh task/mask, because matching dimensions do not preserve
   the mask's meaning. A different document id always refuses continuation.
7. Every critic sees ALL requirement ids/texts and the complete goal/direct user directions,
   never statuses or author evidence. A later unmet requirement revokes current satisfaction
   even if it was kept earlier. Historical step receipts remain. Selecting another candidate
   derives current met claims from that candidate; status is not a cumulative success flag.
   Missing attribution remains explicitly unattributed. If no plan arrives, a bounded default
   requirement represents the original request; plan admission may replace that initial
   placeholder once before any candidate or Keep, then only append within the six-item limit.
8. Overlay derivation copies only changed fully opaque pixels and writes exact transparent
   zeros elsewhere. The layer appends at absolute top, normal blend, opacity one, unclipped,
   unmasked and without effects. Preserve the entire existing visibility vector, including
   roots already hidden by an earlier replacement. Any changed alpha below 255 selects the
   existing replacement path. Source-sized/no-geometry authority remains unchanged.
9. The host rechecks exact predecessor document, bridge, replacement epoch and resources
   after installation and before commit. Prove publication using the exact published command
   witness, not label/revision heuristics. History receipt ids are unique, not revision-only.
10. Native publication admits predicted durable document/history byte growth before GPU
    installation, including full-size overlay textures and retained redo buffers. Refusal
    cannot create history or update requirements.
11. No-op results must not create invisible history layers or be claimed as completed edits.
    Refuse Keep for zero changed pixels with a factual status; plan/question/finish can still
    describe an already-satisfied or unsupported request without fabricating a mutation.

## Ownership and integration

Root owns this spec, ADR amendments, documentation, integration, final browser scenarios and
qualification. One contract builder first owns types/protocol/pixels/client/service and the
minimal caller/fixture plumbing needed for a green API transition; no other builder writes
until that contract lands. Then isolated builders own: controller and its tests; canvas host
and safety/tests; panel/ledger/copy/tests; provider/schema/tests; and qualification fixtures/
harness/qualifyTask. Integrate serially. Preserve historical dirty scratch worktrees.

Required interface clarifications to Fable's shapes: sourceKey is browser-only on capture,
task input, proven publication and step records; sourceKey may be null only where no native
continuity proof is available, causing conservative invalidation/refusal. The publication
form and returned layerId are mandatory. transitionPending exposes capture/publication
settlement to UI controls without inferring it from a stopped phase. Model requests carry requirements and step, and
exact parsers reject statuses on critic entries. New fields on wire proposals may normalize
absent/null attribution lists; they do not authorize unknown ids or grow a ledger. Protocol
is general-image-v3; v1/v2 callers get the existing update-required response.

Implementation refinements: critique wire attribution is spelled metRequirementIds and
unmetRequirementIds to distinguish it from free-text finish.unmet. Independent browser evidence
uses an optional, exact numeric browserMeasurement field (absent normalizes to null); the critic
never receives generic author/repair feedback. Planner requests cannot supply that measurement.
Document/history identities are weakly retained, while a document-keyed ephemeron cache keeps its
resource witness alive for normal asynchronous review without pinning retired history. Close,
New Task and Continue cannot replace the controller during capture/publication settlement.

## Verification and completion

Apply the Fable acceptance matrix below, plus the eleven corrections above. Include mutation
controls for new authority checks. Strengthen continuation timing tests by advancing near
the original deadline before a within-task answer/correction. Explicit Continue starts a
new bounded task; answer/correct does not. Run focused tests and verify:quick per coherent
commit, one frozen full gate at landing, built-agentic native scenarios, both privacy
inspections, actual OCI mock compound qualification and dev boot. No live provider test.
The existing six-fixture manifest and OCI image digest remain unchanged; compound fixtures
have a separate digest. Record results and material limits before local main integration.

## Fable 5.1 plan (verbatim)

## 1. Assessment

**Highest-leverage limitation.** The engine models every request as one opaque goal string with one monolithic, source-sized raster answer, and it ends the loop at the first critic acceptance. Compound requests therefore have no per-requirement evidence, follow-ups after Keep cannot continue the assignment, and each kept result is a flattened copy that hides the originals. Those three gaps share one root and one fix.

The evidence in current source:

- `GeneralImageTaskInput.goal: string` and free-text `finish.unmet` at `src/lib/automation/generalImage/types.ts:50` and `:74`. Nothing binds a candidate or a verdict to a requirement.
- The run returns on `critique.verdict === 'accept'` at `src/automationRuntime/generalImage/generalImageTaskController.ts:417`. Multi-part work only happens if the critic keeps answering "revise", which conflates "good progress" with "goal unmet".
- `correct()` refuses the `published` phase at `generalImageTaskController.ts:468`, and `start()` wipes the admitted program, directions and candidates at `:455`. The New Task handler at `src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx:175` also discards the paired worker and all assets, so the user re-pairs and re-captures for every follow-up. The e2e helper at `tests/e2e/general-image.agent-run.agentic.browser.spec.ts:98` documents that friction.
- Publication always hides every root layer and installs a full composite at `src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts:67`. A second step would hide the first step's layer too.

**Defects, narrowly.** Two small ones worth fixing in the same slice:

- A planner `finish` with `outcome: 'complete'` is always downgraded with "No reviewed candidate was accepted" at `generalImageTaskController.ts:362`, even in a correction run where a critic-accepted candidate already exists.
- Admission violations that parse correctly, such as an image-edit proposal while image services are off, fail the whole task through `proposalError` at `generalImageTaskController.ts:347`. A model that tries the wrong tool once ends the task instead of being redirected.

**Design limits that remain after this milestone.** Source-sized outputs only at `runtime/general-image-worker/bootstrap.py:97` and `generalImageTaskController.ts:312`, so crops, resizes and layout variations are unsupported. The container library set is numpy plus Pillow at `runtime/general-image-worker/requirements.lock`. The worker and runner admit one operation at a time at `scripts/generalImageWorker/service.ts:108` and `dockerRunner.ts:67`. The task deadline keeps running while a human reviews, so a slow reviewer loses Keep at `generalImageTaskController.ts:475`. The client and service both time a single turn out at ninety seconds at `client.ts:27` and `service.ts:113`. Text-model cost is disclosed as a request count only. Collections are absent and ADR 0094 stays reserved.

**Missing live evidence.** No live model turn has ever produced a candidate at any source. The canary was deferred by the owner after a rejected key, with the original six-request and USD 0.70 allowance partly consumed, and nothing in this plan changes that allowance or schedules a live call. The four built browser cases mock worker HTTP, and the six frozen full-chain fixtures contain their own expected bytes, so both prove mechanics only. The image-service model identifier and padding geometry in `scripts/generalImageWorker/provider.ts:26` and `:196` are still unverified against primary documentation.

## 2. Roadmap and the implement-now milestone

**Dependency-ordered roadmap.**

1. **Now: Assignments.** A typed requirement ledger, per-step continuation after Keep, Stop or expiry, overlay publication that keeps originals visible, and step lineage. Details below.
2. **Worker library expansion.** Pin scipy, scikit-image and opencv-python-headless in the lock file, rebuild the OCI image, re-run the Docker qualifier, and list the libraries in the planner prompt. Small and independent. It changes the qualified image digest, so it must not ride along with this slice.
3. **Native layered composition.** Amend ADRs 0091 and 0093 for a closed append-only layer grammar: place a reference as its own layer with offset, scale or quad, upload a candidate mask as a layer mask, add adjustment nodes, and preview exactly before Keep. This is the handoff already recorded in `.codex/gia-feedback-investigation.md` and it builds on the step lineage from milestone 1.
4. **Geometry-changing outcomes.** Crops, resizes and canvas extension need document-geometry authority and a new ADR amendment. Depends on milestone 3's preview machinery.
5. **Review-time pause.** Amend ADR 0093 and the worker grant so a task's deadline pauses while a candidate waits for human review. Small, but it changes an authority boundary and needs its own record.
6. **Live quality evidence.** Owner-gated only. The existing live arm of the qualifier keeps the prior allowance accounting and may later add the compound fixture from milestone 1.
7. **Collections, GIA-E, ADR 0094.** Manifests, per-target binding, representative trials, verified reuse of a step's admitted program, resumable item outcomes and explicit delivery. Milestone 1's step records and per-task bindings are the substrate. Scheduled only after milestone 6 shows varied single-image quality, as already recorded.

**Alternatives considered.**

- Keep single-goal tasks and only stop New Task from discarding the pairing. Cheap, but no compound evidence, no retained method or directions, and still flattened output.
- Auto-continue through every requirement inside one task before any Keep. Fewer gestures, but one eight-experiment budget for everything, one flattened result, and a critic whose "accept" no longer means the goal is met.
- Ship the native layered grammar now. Highest editability, but it is a new proposal grammar plus large canvas work, and it is already scoped as the next milestone.
- Parallel candidate workers or a task scheduler. Rejected per the owner's instruction and the single-slot worker.

**Chosen milestone: Assignments.** One assignment is the persistent record beside the canvas: the goal, a requirement ledger, user directions, the admitted program, and a lineage of kept steps. One task is what the controller runs today: a bounded budget cycle that ends in Keep, Stop, expiry or finish. After a step is kept, Continue captures the current photo again and starts the next task of the same assignment with the ledger carried forward. Each Keep stays one explicit native transaction, now published as a sparse overlay layer whenever every changed pixel is opaque.

**Before and after, three families plus a compound request.**

- **Compound branding and restoration.** "Replace the old badge with the attached logo and repair the scratched corner." Before: one goal, the critic must reject until both parts are done, one flattened layer hides the originals, and Keep ends everything. After: the planner records two requirements, the badge placement is accepted and kept as step one, Continue starts step two from the kept composite, the repair is kept as a second layer, and the ledger shows both as kept with the step and review basis. Undo removes step two, then step one.
- **Tone correction with a follow-up.** "Warm the photo and soften the shadows," then after Keep the user types "a little less warm." Before: New Task, re-pair, re-capture, retype the goal, and the planner starts from nothing. After: Continue with that direction starts a new task on the current photo, the same paired provider receives the previous program and the retained directions, and the adjustment is kept as another reversible layer.
- **Investigation-first retouching with a protected region.** "Remove the dust spots on this scan but do not touch the signature," with a mask. Before: the loop works but the kept result is a full copy with the originals hidden. After: the observation reports the spot census locally, the candidate changes only spot pixels inside the mask, and Keep adds a sparse overlay whose transparent pixels leave every original pixel visible and untouched.
- **Catalogue normalization.** "Make the background pure white and keep the product centered." After: two requirements, each step kept and attributed, with the second step's critic seeing only the open requirement and the goal.

**Contract changes, `src/lib/automation/generalImage/`.** Bump the protocol to `general-image-v3`; a v1 or v2 status or request yields the existing update-required path on both client and service, because `readExactDataRecord` at `src/lib/automation/core/exactData.ts:32` rejects unknown keys. Proposed shapes:

```ts
// types.ts
export const GENERAL_IMAGE_PROTOCOL = 'general-image-v3' as const;
// GENERAL_IMAGE_LIMITS adds: maxRequirements: 6, maxRequirementCharacters: 300, maxAssignmentTasks: 8

export type GeneralImageRequirementStatus = 'open' | 'met' | 'kept' | 'declined';
export interface GeneralImageRequirementInfo { readonly id: string; readonly text: string; readonly status?: GeneralImageRequirementStatus }
export interface GeneralImageRequirement extends GeneralImageRequirementInfo {
  readonly status: GeneralImageRequirementStatus; readonly step: number | null; readonly basis: 'model' | 'human' | null;
}
export type GeneralImagePublicationForm = 'overlay' | 'replacement';
export interface GeneralImageStep {
  readonly step: number; readonly taskId: string; readonly candidateId: string; readonly candidateDigest: string;
  readonly requirementIds: readonly string[]; readonly basis: 'model' | 'human'; readonly form: GeneralImagePublicationForm;
  readonly historyEntryId: string; readonly layerId: string; readonly binding: GeneralImageSourceBinding; readonly changedPixels: number;
}
// GeneralImageModelRequest adds: requirements: readonly GeneralImageRequirementInfo[]; step: number
// GeneralImageProposal adds:
//   | { kind: 'plan'; requirements: readonly string[]; summary: string }
//   experiment and image-edit gain optional requirementIds: readonly string[]
//   critique gains optional met: readonly string[]; unmet: readonly string[]
// GeneralImagePublication 'published' adds: form: GeneralImagePublicationForm; layerId: string
// GeneralImageCanvasPort.publish input adds: form: GeneralImagePublicationForm
// GeneralImageCandidate adds: requirementIds: readonly string[]; metRequirementIds: readonly string[]
// GeneralImageTaskView adds: assignmentId: string | null; step: number; requirements; steps; source: GeneralImageAsset | null; canContinue: boolean
// GeneralImageTaskController adds: continueAssignment(direction: string | null): Promise<void>
```

Parser rules in `protocol.ts`: `plan` carries one to six non-empty texts within the character limit; `requirementIds`, `met` and `unmet` accept absent, null or an id list of at most six and never grow the ledger; a critic request's requirement entries must omit `status`, and a planner request's entries must carry it; `step` is one through the assignment task limit. Add `deriveGeneralImageOverlay(source, candidate)` to `pixels.ts`: returns a same-size frame that is transparent where the candidate equals the source byte for byte and copies the candidate pixel elsewhere, or null if any changed pixel has alpha below full opacity or dimensions differ. Typed-array loop, no per-pixel allocation.

**Controller changes, `src/automationRuntime/generalImage/generalImageTaskController.ts`.**

- Assignment state beside the task state: assignment id, durable requirement list with kept markers, step list, step index, image cost spent across tasks, and the admitted program. `start()` creates a new assignment and clears all of it, exactly as today.
- `plan` proposal: admitted at most once per task; it appends ids assigned by the controller as `req-N`, never removes or renames, and continues with feedback instead of spending an experiment. A second plan in the same task is fed back, not failed.
- Experiment and image-edit `requirementIds` are filtered to known ids and stored on the candidate as the planner's claim. On critic `accept`, `met` is filtered to open ids and stored as `metRequirementIds`; an absent list means every open requirement, an explicitly empty list after filtering means an accepted but unattributed candidate, which is shown honestly. On `revise` or `reject`, feedback includes the unmet ids with their texts. `finish` marks the open ids declined for this task only, and `complete` with a critic-accepted candidate yields `ready` instead of the wrong "no reviewed candidate" message.
- Admission violations for image-edit while services are off, or unknown admitted asset ids, journal the refusal and feed it back under the existing model-call budget. Role confusion and program-limit violations keep failing as today.
- `keep(review)`: derive the overlay from the current task's source and the selected candidate; publish with `form: 'overlay'` when derivation succeeds and `'replacement'` otherwise, named "General image step N". On success, compute the candidate digest with `sha256Bytes` from `@/lib/automation/core`, mark requirements kept using the critic's list for a model Keep or the planner's claimed ids for a human Keep, push the step record, and journal the form. A human Keep with no claimed ids keeps nothing attributed.
- `continueAssignment(direction)`: admitted only from `published`, `stopped` or `expired`, never while running or keeping, and never beyond the assignment task limit. It bumps the epoch, captures through the injected canvas port, refuses a capture whose document id differs from the assignment's binding with a clear message, refuses a mask whose dimensions no longer match, carries over the ledger, directions, kept steps and the admitted program, resets per-task counters, candidates, declined marks and deadline, passes the remaining image allowance as the new task's maximum, appends the direction to user directions when present, and runs the existing `begin()` with either the direction or a fixed continuation sentence from the copy module.
- Planner requests carry the full ledger with statuses and the step number. Critic requests carry only the open requirements' ids and texts, no statuses, no step history, nothing else new.

**Canvas host changes, `src/ui/canvas/agent/generalImage/generalImageCanvasHost.ts`.** Branch on `form`: `replacement` keeps today's hidden-roots draft; `overlay` appends the layer with no visibility change. Both remain one `commitCompletedDocumentResourceCommand` transaction with the same binding, generation, ABA and uncertainty checks. The published result adds `form` and `layerId`. `CanvasView.tsx` needs no edit because its wrapper at `src/ui/canvas/CanvasView.tsx:5518` passes the typed input through.

**UI changes, `src/ui/automation/agentRun/generalImage/`.** Add a satellite `GeneralImageAssignmentLedger.tsx` that renders the requirement list with status as border or icon, the kept-step list with form and review basis, and the continue form with a direction field plus "Continue Assignment" and, when open requirements remain, "Continue With Remaining Requirements". The panel shows it whenever a view exists, prefers `view.source` for the comparison and full-resolution review, offers Continue only in the three admitted phases, keeps New Task, and makes New Task re-run the pairing status check with the retained address instead of forcing a manual re-pair. New copy goes in `generalImageCopy.ts`: the sharing fieldset gains one sentence that Continue captures the current photo again under the same choices, and the publish journal entry states whether originals stayed visible or were hidden until Undo. Register the new file in the exact inventory at `scripts/vite.config.chunk-policy.test.ts:721`.

**Worker, provider and harness changes.** `service.ts` parses the v3 request and answers v1 and v2 with the existing 426 record; grant identity stays goal plus asset info, so a continuation is simply a new grant. `provider.ts` adds `plan` to the planner schema only, nullable id arrays on experiment, image-edit and critique, `requirements` and `step` to request metadata, and prompt text that explains requirements, the once-per-task plan, continuation steps, that kept requirements are already in the source, and that the critic attributes open requirements without weakening the goal. Update the literal version strings in `qualifyDocker.ts`, `dockerRunner.test.ts`, `service.process.test.ts`, `service.test.ts` and the panel test to the constant. `bootstrap.py`, the Dockerfile and the lock file are untouched, so the qualified OCI digest stays valid. In `scripts/generalImageWorker/qualification/`, add a separately digested compound fixture built from the existing placement source: step one places the artwork, step two recolors a masked band of that result, with exact expected bytes for both. Extend the canvas stub so capture returns the last published pixels at the next revision and publication is admitted once per revision. Add a compound run to `qualifyTask.ts` mock mode that asserts the critic metadata carries no statuses, the step-two planner metadata carries the kept requirement, step and previous program, and both publications match their oracles.

**Ownership partitions, integrated serially in this order.**

| Lane | Files |
|---|---|
| Contract and worker | `src/lib/automation/generalImage/*` with tests; `scripts/generalImageWorker/{service,dockerRunner,qualifyDocker}.ts` and their tests |
| Provider | `scripts/generalImageWorker/provider.ts` and `provider.test.ts` |
| Loop, canvas and UI | `src/automationRuntime/generalImage/*`; `src/ui/canvas/agent/generalImage/*`; `src/ui/automation/agentRun/generalImage/*`; chunk inventory row; the agentic e2e spec |
| Qualification | `scripts/generalImageWorker/qualification/*`; `qualifyTask.ts` |
| Root | ADR amendments, new `.codex/gia-multitask-assignments.md` with its index row, PLAN.md, CHANGELOG, `docs/manual/automation-recipes.md`, `docs/ARCHITECTURE.md`, glossary rows for assignment and step |

**Budgets.** Per-task limits are unchanged. New assignment limits:

| Scope | Limit |
|---|---|
| Requirements per assignment | 6 |
| Characters per requirement | 300 |
| Tasks per assignment, including the first | 8 |
| Plan proposals per task | 1 |
| Image allowance | Fixed at Start; each continuation receives only the unspent remainder |

Each continuation gets a fresh deadline, model-call, experiment, candidate and inspection budget. Human review time of a published step counts against nothing. Review time of an unpublished candidate still counts against the task, as today.

**Stop, cancellation and partial completion.** Stop and expiry behave exactly as today for the running task. A later explicit Continue is a new task with a new epoch and abort controller; the stopped task's late results stay rejected. Stop during the continuation capture leaves the phase at stopped and never reaches the worker. Kept steps are real history entries and are never rolled back by the engine; Undo is the way back. A finish, Stop or expiry with open requirements leaves the ledger visible with those requirements open or declined, and Continue remains offered.

**Lineage.** Every step records the task id, candidate id, candidate byte digest, requirement ids, review basis, publication form, history entry id, layer id, the source binding it was published against, and the changed-pixel count. The step-two source is by construction the composite captured after step one, and the journal notes when the captured revision is not the previous publication plus one because the user edited in between.

**Consent and preservation.** Sharing choice, image-service recipient and allowance are fixed at Start for the whole assignment and cannot widen on Continue. The re-captured source is the same document's current composite taken on an explicit gesture and shared under the same choices; new assets or a different document still require New Task. The planner receives the ledger, step and admitted program to the same paired provider. The critic receives open requirement texts only, never statuses, verdicts, reports, journal or program. Overlay publication leaves every original pixel visible and untouched; replacement hides originals until Undo; mask containment is measured per step against that step's source, so protection carries across steps.

**Compatibility.** Every grammar addition is optional on the browser side, so the existing four built browser cases, six frozen fixtures and controller tests pass with only the version constant and view literal updates. The harness stub remains valid for single fixtures. `GeneralImageTaskHost` is unchanged apart from the controller interface growing one method.

**ADR amendments, no new numbers.** 0090: protocol v3, v1 and v2 pairing refused. 0091: two publication forms, both one transaction, originals preserved in both, step naming and lineage fields. 0092: sharing scoped to the assignment, continuation re-capture under the same choice, remainder-only allowance. 0093: assignment, task and step vocabulary; plan proposal; requirement attribution; continuation from published, stopped or expired with fresh per-task limits; program retained within an assignment and cleared by a new one; critic receives open requirement texts only. ADR 0094 stays reserved and unminted.

## 3. Acceptance, risks, exclusions, completion

**Pure unit logic.**

- Protocol: plan bounds, null and absent id arrays, unknown ids never grow the ledger, critic entries with a status rejected, planner entries without one rejected, v2 request rejected by the v3 parser, v2 status raises update-required in the client, service answers v2 with 426.
- Pixels: overlay derivation for identical, opaque-change, semi-transparent-change and mismatched inputs.
- Controller: plan assigns ids and a second plan is fed back; a plan from the critic is role-failed; a two-requirement assignment runs plan, accept with met, overlay Keep, Continue, step-two request with step two, kept status and retained program and directions, second accept, second Keep. Continue refused for a different document id, a mismatched mask, a null capture, while running, and beyond the task limit, each leaving the phase and worker untouched. Two concurrent Continue calls capture once; Keep during Continue is invalid; Stop during capture yields stopped and the late capture is ignored; a late proposal from the previous epoch is ignored. Accept with unknown ids filtered to empty yields an unattributed ready state. Finish declines open ids, and complete with an accepted candidate yields ready. Image-edit while disabled feeds back and continues. Allowance remainder flows into the continuation request. Human Keep attributes the planner's claimed ids only. A semi-transparent candidate publishes as replacement. A step-two candidate violating the retained mask is rejected before the critic. `start()` still clears the program while Continue retains it.
- Canvas host with the mocked bridge: overlay keeps root visibility, replacement hides it, two sequential publications undo and redo in order, and a stale binding after publication is refused until re-capture.
- Panel: ledger statuses render, Continue controls appear only in the three phases, direction and remainder buttons call the controller correctly, New Task re-checks pairing.
- Provider: plan is planner-only in the schema, critic metadata carries no statuses, planner metadata carries step and ledger, null arrays normalize, prompts mention the new fields.

**Browser and native proof, in the existing agentic spec.** One compound case with previews on: plan with two requirements; step one tints a half opaque green, Keep, assert layer count two and hidden count zero through the status API; Continue With Remaining Requirements; assert the step-two planner request and critic requests as above; step two makes a quarter transparent, Keep, assert layer count three and hidden count two; readback of the step-two source equals the step-one candidate within one level; Undo twice returns to one visible layer; Redo twice restores. One Stop case: after a kept step, Continue, Stop before the delayed planner answers, assert undo count unchanged and phase stopped, then Continue again proceeds. Then the full-chain mock harness compound run through the real HTTP service and OCI runtime with exact byte oracles for both steps.

**Risks.** A live model may ignore plan and the ledger degenerates to one requirement, which still works. A planner could phrase requirements leniently to ease the critic; the goal and directions stay in the critic prompt, the ledger is visible to the user, and human Keep remains explicit. The overlay readback tolerance relies on the same one-level bound the existing replacement case already proves. The provider's eight-thousand-token output cap and the ninety-second turn timeout remain unaddressed.

**Explicit exclusions.** No library expansion, no native layered grammar, no geometry changes, no review-time deadline pause, no collection execution, no browser-only planning, no live provider or image-service calls, no cost estimates beyond today's disclosure, no change to any existing limit or fail-closed guard.

**Complete means.** All lanes integrated serially with `npm run verify:quick` green per commit; the focused suites above green; the agentic browser spec green on the built artifact; the mock full-chain run green with the compound receipt and an empty container namespace; standalone and agentic privacy inspections green; `npm install` then one `npm run gate` on the frozen tree green with unchanged bundle limits; dev boot clean; the spec receipt recording the new compound fixture digest beside the unchanged six-fixture manifest. Local integration is authorized by the owner's instruction; push, deploy and any live call are not.

**Smallest source checks before coding.** Confirm `hiddenLayerCount` is exposed to the page through the status API used by the spec, as it is in `src/lib/automation/recipe/status.ts:219`. Confirm `Parameters<GeneralImageCanvasPort['publish']>` is the only type the CanvasView wrapper uses, so no edit lands in that large file. Confirm the agentic Playwright config collects the existing spec name so the new cases need no new file. Run the chunk inventory test once after adding the satellite to learn its exact chunk pair.


## Qualified assignment milestone — 2026-10-25

The Fable-planned assignment milestone is implemented and qualified locally. Product
implementation is frozen at `fe4c8b45e`; the final full gate is at `04a94d5ca`, whose only
additional change corrects an HTTP test expectation for normalized `browserMeasurement: null`.
The qualification record and retained screenshots live in the primary checkout under
`.artifacts/test-results/general-image-assignments-20261025/`.

- Node 24.19.0 dependency install and quick verification passed. No dependency or lockfile change.
- Full landing gate: **GREEN, 17m38s**. All 1,616 unit files passed: **20,695 passing tests,
  32 existing skips**. All **212 default browser cases** and **282 Agent Run browser cases**
  passed, followed by all five UI-census contexts and unchanged bundle/WASM/precache limits.
- Six built-agentic general-image browser cases passed on the final frozen source. They exercise
  repair, explicit human review, late-result Stop, independent evidence, successive overlay and
  alpha-replacement Keeps, actual current-source recapture, two native Undo/Redo entries, and
  stopped-task continuation with fresh task identity. Desktop and narrow viewport images retained.
- Both final standalone and agentic artifact privacy inspections passed. Development startup
  returned HTTP 200, exposed the New Document control, and reported no page errors.
- Actual local OCI qualification passed all six original fixtures, the new compound fixture,
  explicit-Keep and active-Stop controls. Every pixel oracle passed with zero RGB, alpha,
  protected-pixel and artifact errors. The original six-fixture digest remains
  `9461464f08efc0bd44c285920d6794b33e27cf8b209f97c1f3a7f82acbc6b332`; compound digest is
  `5f075d22d2d172a2f83692f9f725430f9dfd0b9b12c5de2e9c249822507be23a`. The unchanged OCI image is
  `sha256:56e44c811de72bcd77a1c1d726f2aa3e907ff0f1e3301638cd4c42e931bc0e4e`.
  Worker containers were empty afterward, the dedicated Colima profile stopped, and Docker
  context remained `default`.
- Mutation controls detected removal of Start's post-retirement cancellation fence, critic
  status rejection, opaque-only overlay derivation, and the typed-direction UI guard. Source
  restoration was verified. Provider metadata isolation was additionally checked in an offline,
  source-extracted pure harness. The final controller has 39 passing focused cases, including
  late digest rejection after Stop, failed retirement, stale cost responses and requirement
  regression. Independent controller, canvas and visual reviews have no remaining findings.
- The first full gate caught one stale HTTP expectation for the new null normalization. It
  reproduced in isolation, did not reproduce on clean baseline `75555d7adf2`, and passed after
  the test-only correction. The complete gate was then rerun without skips or weakened limits.

This proves bounded mechanics and native integration. Model responses in qualification are
controlled; live model reasoning, aesthetic quality and observed provider cost remain unqualified.
The owner-deferred live canary stays deferred. Assignments are memory-only, cover at most eight
successive tasks on the same photo, retain existing source-size/geometry limits, and require Keep
for each publication. Fable's later library, native composition, geometry, review-pause and
collection milestones remain roadmap items. No remote push or deployment is part of this closeout.
