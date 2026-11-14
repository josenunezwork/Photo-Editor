# Steerable image assignments — Fable plan and implementation contract

**READ FIRST:** AGENTS.md, PLAN.md, docs/agents/spec-authoring.md,
 docs/agents/automation-contracts.md and gia-multitask-assignments.md.

**Baseline:** clean main and integration at `40d6fdc76dcc66775a2b95d94d9c3e01c92c3e30`.
**Owner instruction (2026-10-25):** another round for autonomy that is easier to steer
and view, with polished UI/UX; Fable separates concerns and plans, Codex implements
with independent agents. Fable 5.1 completed a read-only Claude CLI consultation
(`claude-fable-5-1`, Read/Glob/Grep, plan mode). Its plan is retained verbatim below.
The available session cap is 36 agents including root; the owner's upper bound of 50
is not a requirement to create redundant lanes. No live provider/image canary is
included: the owner-deferred canary remains deferred. No push or deployment.

## Keep on arrival amendment

[ADR 0107](../docs/adr/0107-engine-result-is-keepable-on-arrival.md) supersedes the held-only Keep
condition and separate human-review label below. A shown browser-valid result offers **Keep This Result**
during work, while held, and after review, using the same human/model receipt basis. Keep cancels
in-flight work through the existing cancellation path before checked native publication. Model review
is advice; it cannot retire a valid editable draft merely because it raises a concern. Hold and Resume
remain scheduling controls before a result appears, with unchanged budgets and deadline.

## Accepted implementation clarifications

The source-validated clarifications below take precedence over suggested mechanics
in the Fable plan. They preserve its selected scope.

1. Hold is browser-only scheduling suspension at the three named safe boundaries.
   It never aborts a worker operation, revokes a grant, resets a counter or extends
   the ten-minute deadline. Stop, expiry, dispose, new Start and proven Keep release
   every suspended waiter. A held Keep may restore the same held state only while
   that exact hold token and epoch are still live; Stop and expiry always win.
   Terminal failed, stale or uncertain publication clears the hold waiter/state.
2. Every accepted direction increments a browser-only intent revision, including
   replacement of a queued direction. Critic requests/verdicts bind to that revision.
   Candidates add nullable reviewRevision; the view adds intentRevision. Model-basis
   Keep requires accepted review at the current revision and no pending direction.
   Changed intent reopens current requirement satisfaction, preserving historical
   receipts. Selecting an older candidate cannot restore stale acceptance or claims.
   Either Keep path refuses while a direction is queued; Withdraw or Resume resolves it.
3. Consume directions after resuming boundary B and before constructing the critic
   request. A stale critic verdict cannot finish as current acceptance. A planner
   proposal is bound to its request revision; before dispatching an unexecuted local
   experiment or image-service request, discard obsolete intent and return to A.
   No stale image-service proposal may reserve allowance, even without an explicit Hold.
   Use a bounded delivery watermark so multiple directions delivered to critics reach
   the next planner exactly once without overwriting a prior unseen direction.
4. Active-request telemetry has an operation identity plus assignment/task/epoch owner.
   An old finally clears only its own operation. Late results update only the matching
   task summary in the same assignment, once, never current counters or journal.
   A new Start cannot resurrect summaries from the previous assignment.
   Decide pending automatic correction before a terminal transition clears hold intent.
   If budget/deadline prevents delivery, retain the direction as undelivered. Delivery
   receipts mean an actual matching model dispatch, not merely appending local context.
5. View-only data never crosses a worker boundary. Keep journal wire payloads empty;
   retain the existing direction/history wire bounds. Retain a local step preview before
   digest/publication, treating encoding failure as null. No fallible awaited work follows
   a proven native commit. No worker protocol or OCI image change.
6. General Image takes ownership of the Ask conversation body and composer. Suppress
   parent Context/Activity navigation while open so it cannot hide the sole task surface.
   Preserve manual-panel/View Photo exits and mounted lifetime. One controller only.
7. Use a fixed available-height task frame with persistent action controls. If a sticky
   footer inside the Ask scroller fails narrow/zoom geometry, use the existing composer
   band through an explicit task slot. Never duplicate controls or composers. Test the
   longest held state at 390 × 844 and a 720 × 400 layout viewport (200% desktop equivalent).
   Review text and counters wrap naturally, never truncate to satisfy geometry.
8. One polite live region announces semantic phase, hold, direction and notice changes.
   Ticking timers/counters are outside it; a final-minute warning is announced once.
   A held pre-critic candidate is described as not yet model-reviewed. Comparison modes
   have named selected controls, a keyboard-operable swipe slider, visible overlay legends,
   checkerboard transparency and a named keyboard-scrollable native-size region.
9. New Assignment confirmation states that it clears in-memory assignment context;
   kept layers and Undo history remain. Restore focus on cancellation and move focus to
   the new goal after confirmation. Refused submissions preserve the unsent direction.
10. Component contracts live in a new browser-only generalImageWorkspaceTypes.ts file so
    isolated UI lanes share exact props without editing each other's files. Lane 0 seeds
    copy and compatibility fixtures only; subsequent behavior belongs to named owners.
    D2 additionally owns generalImageActionCopy.ts for action-only strings, avoiding
    concurrent edits to D3-owned shared copy. Root updates its chunk inventory row.
11. The owner explicitly approved the measured agentic-only bundle limit of **785 kB**
    and local landing after the completed implementation measured 782.32 kB. This supersedes
    the verbatim plan's original 770 kB assumption. The 735 kB standalone/hosted limit and
    all other budgets and structural guards remain fixed; the fence history records the cost.

## Ownership and verification

Root alone writes this integration checkout, ADRs, spec index, PLAN, changelog and manuals.
Lane 0 lands shared types/copy and minimal caller compatibility first. Then sole writers in
isolated worktrees own A controller, C comparison, D1 setup/progress, D2 actions, D3 panel,
E ledger/timeline, G Ask host, H built-agentic proof and I provider/mock qualification.
Each lane reads the plan and clarifications, reports file/symbol evidence, commands, changed
files and risks, and never reverts another lane. Root integrates serially. Historic dirty
scratch worktrees are preserved. No editor command is added or re-keyed.

Run focused unit tests and verify:quick per coherent lane commit. Root runs independent
adversarial lifecycle/privacy review and UX inspection, mutation controls for new gates,
built-agentic real native publication scenarios, narrow/zoom screenshots, both privacy
inspections and the OCI mock arm. Then one frozen npm install and npm run gate on Node 24,
plus dev boot. Browser runs are serialized; full suites run only at the frozen landing.
Archive screenshots outside the gate's cleaned test-results directory before qualification.
Only the owner-approved agentic allowance in clarification 11 changes a byte fence; privacy
checks, capability guards and every other limit remain fixed. Evidence
from mocked providers proves mechanics, not live model edit quality.

## Fable 5.1 plan (verbatim)

Exploration is complete. Below is the plan Codex should implement. I could not write the plan file, because this session has only Read, Glob and Grep, so this message is the deliverable.

## Diagnosis, concern separation, and the selected milestone

**Source-backed diagnosis.** The loop is mechanically sound but gives the person no handle on it while it runs, and shows little of what it is doing.

- **No in-run steering.** `correct()` admits only `ready`, `partial`, `unsupported` and `needs-input` at `src/automationRuntime/generalImage/generalImageTaskController.ts:570`. While `planning`, `experimenting` or `reviewing`, the only control is `stop()` at line 639, which revokes the task and makes Keep impossible, because `keep()` at line 582 refuses `stopped`. Redirecting the model therefore costs one of eight tasks, a recapture and a fresh budget.
- **No pause.** The `run` loop at lines 395 to 507 has no suspension point, and the panel offers only Stop while active at `GeneralImageTaskPanel.tsx:216`.
- **Progress is a raw enum.** The status line prints `view.phase` verbatim at `GeneralImageTaskPanel.tsx:236`, and the browser spec pins that text at `tests/e2e/general-image.agent-run.agentic.browser.spec.ts:120` and `:176`. The deadline is private at controller line 159, nothing says what request is in flight, the counters in the view are mostly unrendered, journal entries carry no time (`types.ts:12`), and the journal is capped at 32 while one task can make 24 model calls plus 8 experiments.
- **Review is thin.** The in-panel comparison is two thumbnails at `GeneralImageTaskPanel.tsx:237`; the full-resolution dialog stacks Source above Candidate at `LocalImageReview.tsx:39`. No swipe, toggle, changed-pixel or protected-area view exists, and kept steps keep no visual (`types.ts:83`).
- **Competing composer and setup clutter.** The entry mounts as `slots.workspaceSwitch` inside the Ask conversation scroller at `AskExperience.tsx:251` via `CreativePartnerWorkspaceHost.tsx:667`. The Ask composer stays pinned beneath it in `AskWorkspaceFrame.tsx:105`, and the "use Agent Run" section follows the task. Both screenshots show this. Setup fields remain rendered but disabled for the whole assignment (`GeneralImageTaskPanel.tsx:188` to `206`), pushing the result below the fold on the narrow capture.
- **Silent hazards.** New Task discards the assignment with no confirmation (`GeneralImageTaskPanel.tsx:175`). Continuation refusals for a changed photo or an uncarryable mask are plain `summary` strings at controller lines 624 and 625; failed retirement and publication uncertainty likewise only set `error` text.

**Concern separation and where each lands.**

| Concern | Decision | Lane |
|---|---|---|
| Execution lifecycle and autonomy controls | Hold at closed boundaries, Resume, pace, Keep from held | A |
| Steering semantics and intent revision | One retained direction, delivered at the next model request | A, D2 |
| Trustworthy progress and costs | Observable in-flight request, elapsed time, deadline, actual counters | A, D1 |
| Comparison, review, requirement status | Compare modes, change and protected overlays, ledger glyphs, step previews | C, E |
| Workspace, mounting, navigation | Ask conversation takeover, setup disclosure, sticky action bar | G, D1, D3 |
| Accessibility and responsive polish | Single live region, named controls, 44 px targets, stacking at 390 px | every UI lane, H |
| Protocol, privacy, authority | No wire change; ADR 0093 and 0092 amendments; browser-only state | 0, Root |
| Verification | Unit, mutation, built-agentic browser, OCI mock, census, gate | H, I, Root |

**Selected milestone: the steerable assignment.** One round that adds real hold and resume at three closed boundaries, an explicit pace, queued directions, honest live progress, a preview-first panel with persistent controls, setup that collapses after Start, first-class comparison, a legible ledger and timeline, and Ask takeover without a second composer. No protocol field changes. The task deadline and worker grant keep running during a hold, which keeps this inside existing time semantics; pausing the clock is excluded below.

**What the person sees and does.**

- **Before.** Opening the task from Ask replaces the conversation body and hides the Ask composer. The panel shows the goal field, then three setup steps: pair the local worker, choose the photo and assets, decide what is shared. The sticky action bar holds Start with a one-line reason while it is disabled.
- **During.** Setup collapses to one summary strip with Show Setup. The progress card shows a status sentence, the in-flight request with its real elapsed seconds, time left in the task, and used counts: model calls of 24, experiments of 8, close-ups of 4, candidates of 6, image allowance reserved and remaining, task N of 8. A pace toggle offers Until Accepted or Pause at Each Candidate. The action bar shows Hold at Next Step, Stop, and a direction field with Send Direction. A sent direction appears as a queued chip with Withdraw until the next model request consumes it. The activity timeline lists observable events with timestamps and compact action summaries. No indeterminate progress bar is drawn anywhere.
- **Held.** The status reads which boundary was reached: before the planner's next step, before model review of candidate N, or before an image-service request of up to a stated amount. The candidate, if any, is in the compare view. Controls are Resume, Resume With Direction when text is typed, Keep After My Review when a hard-valid candidate is selected, and Stop. The time-left readout keeps counting.
- **Review.** The compare view has Side by Side, Swipe, Toggle and Changes modes, a Protected Area overlay when a mask exists, and the full-resolution dialog with the same modes plus Fit and 1:1. The review basis and browser checks stay on one line. The ledger shows each requirement with a state glyph and border, and each kept step with its preview, basis, form and changed-pixel count.
- **After.** Keep publishes as today, the step card gains its preview, and the action bar switches to the direction field with Continue Assignment and Continue With Remaining Requirements. New Task asks for confirmation when candidates or steps exist.
- **Stop.** Phase becomes Stopped, the activity gets a stop entry, Keep disappears, Continue is offered, and a late worker result is recorded as ignored on that task's summary.
- **Failed retirement.** A notice card states that the previous worker task could not be retired, Continue stays blocked, and Pair Again is the offered action.
- **Deadline.** Under 60 seconds the time-left frame turns warn. Expiry shows the time-limit notice with evidence still viewable and Continue offered.
- **Denied or unavailable.** An image-edit proposed while services are off is journaled as declined and the planner redirected. A worker that changed provider, a 426 update-required pairing, or an unreachable worker shows a notice with the exact next action.
- **Masked current-source change.** Continue after an outside edit with a retained mask shows a refusal notice naming the cause and offering New Task; without a mask the met and kept marks reopen and the activity says why.
- **Publication uncertainty.** A latched notice says the publication result is uncertain, points to History, and offers only New Task.

## Semantics and contracts

**Phases and boundaries.** Add phase `held`. The loop may suspend only at:

- **A, before a planner request**, at the top of the `run` loop before `reserveModelCall()`.
- **B, before a critic request**, after `addCandidate()` returns a hard-valid candidate and `sharePreviews` is true.
- **C, before an image-service dispatch**, before the reservation at controller line 458.

Rules, in order of evaluation:

1. `hold()` sets `holdRequested` only while phase is `planning`, `experimenting` or `reviewing`; otherwise it returns false. Calling `resume()` while `holdRequested` and not yet held clears the request.
2. At A, if `holdRequested`, suspend. After resume, consume the pending direction into `userDirections`, journal it as delivered, and prefix the planner feedback with it.
3. At B, first consume a pending direction into `userDirections` so the critic sees it as a direct direction, then suspend if `holdRequested` or `pace === 'each-candidate'`. On resume the critic runs; the direction is still marked unseen by the planner and is added to the next planner feedback once.
4. At C, suspend only if `holdRequested`, retaining the proposal. On resume with a pending or planner-unseen direction, do not dispatch: journal that the proposed image-service request was not sent because a new direction arrived, and continue to A. Otherwise reserve and dispatch as today.
5. Suspension sets `running = false`, `phase = 'held'`, `holdPoint`, clears `activeRequest`, and awaits a deferred. Resume sets `running = true` and restores the prior phase. Every existing `epoch` increment becomes `bumpEpoch()`, which also resolves the deferred; the loop then observes `!live(run)` and returns with no side effects. Stop, expiry, dispose, a new Start, and a proven Keep all bump the epoch.
6. `steer(text)` returns `queued` or `replaced` while running or held, `started` in `ready`, `partial`, `unsupported` and `needs-input` where it behaves exactly like `correct()`, and `refused` otherwise. At most one pending direction exists; a new one replaces it and the journal records the replacement. `withdrawDirection()` clears an undelivered one.
7. When the loop reaches `ready`, `partial` or `unsupported` with a pending direction, it consumes it and continues as a correction turn within the same budget, which is the gesture the person already made. In `needs-input` the direction is retained and delivered with `answer()`. In `stopped`, `expired`, `failed` and `published` it stays in the view, the panel prefills the Continue field with it, and `start()` or `continueAssignment()` clears it.
8. `keep(review)` admits `held`. A candidate held at B is `pending` review, so only the explicit human Keep path applies. A published result bumps the epoch and ends the deadline; a `cancelled` or `invalid` result restores `held`, not `ready`.
9. `selectCandidate` works while held. `continueAssignment` still refuses `held`. `setPace` applies immediately, survives Continue, and is cleared by `start()` only when the panel resets it.
10. A hold never leaves a worker operation in flight, never calls `worker.cancel`, and never changes counters, deadline, reservation or grant. Expiry while held fires the existing timer path.

**Races.** Hold requested as the critic accepts: `holdRequested` is cleared at every terminal transition and the UI only shows Hold while running. Two `resume()` calls: the second finds no deferred. `steer()` during suspension: queued, delivered on resume. `steer()` between B's consumption and the critic send: queued for A. Keep during held then Resume: Resume is refused while `keeping` or `transition !== null`, and a proven publication has already bumped the epoch. Late planner or experiment responses after Stop: dropped by epoch as today, now counted on the task summary. Start from held: `ACTIVE_PHASES` excludes `held` and `running` is false, so Start proceeds through retirement and the bumped epoch releases the loop.

**Type deltas in `src/lib/automation/generalImage/types.ts`, all view-only.** The wire types `GeneralImageJournalEntry`, model and experiment requests, `GENERAL_IMAGE_PROTOCOL` and `GENERAL_IMAGE_LIMITS.maxHistory` do not change. `protocol.ts`, `client.ts`, `service.ts` and the OCI image are untouched.

```ts
export type GeneralImageTaskPhase = /* existing */ | 'held';
export type GeneralImagePace = 'until-accepted' | 'each-candidate';
export type GeneralImageHoldPoint = 'before-planner' | 'before-critic' | 'before-image-edit';
export type GeneralImageActiveRequest = Readonly<{ kind: 'worker-status' | 'retire' | 'planner' | 'critic' | 'experiment' | 'image-edit' | 'capture' | 'publish'; startedAt: number; candidateId?: string; reservedMicros?: number }>;
export type GeneralImageActivityEvent = 'task-started' | 'worker-checked' | 'plan' | 'inspect' | 'experiment-started' | 'candidate' | 'observation' | 'refused' | 'image-edit-reserved' | 'image-edit-skipped' | 'verdict' | 'question' | 'answer' | 'correction' | 'direction-queued' | 'direction-replaced' | 'direction-delivered' | 'hold' | 'resume' | 'finish' | 'failure' | 'stop' | 'expired' | 'late-result-ignored' | 'publish' | 'continue' | 'refusal';
export interface GeneralImageTaskJournalEntry extends GeneralImageJournalEntry { readonly at: number; readonly event: GeneralImageActivityEvent; readonly taskId: string; readonly step: number; readonly requirementIds?: readonly string[] }
export interface GeneralImageTaskSummary { readonly taskId: string; readonly step: number; readonly outcome: GeneralImageTaskPhase; readonly startedAt: number; readonly endedAt: number; readonly modelCalls: number; readonly experiments: number; readonly inspections: number; readonly candidates: number; readonly keptStep: number | null; readonly lateResultsIgnored: number }
export type GeneralImageTaskNotice = Readonly<{ kind: 'continuation-refused' | 'retirement-failed' | 'publication-uncertain' | 'worker-changed' | 'worker-unavailable'; text: string }>;
export const GENERAL_IMAGE_VIEW_LIMITS = Object.freeze({ maxActivityEntries: 96, maxTaskSummaries: 8 });
// GeneralImageStep adds: readonly previewDataUrl: string | null
// GeneralImageTaskView adds: pace, holdRequested: boolean, holdPoint: GeneralImageHoldPoint | null,
//   pendingDirection: Readonly<{ text: string; queuedAt: number }> | null, activeRequest, startedAt: number | null,
//   deadlineAt: number | null, tasks: readonly GeneralImageTaskSummary[], notice: GeneralImageTaskNotice | null,
//   activeRequirementIds: readonly string[]; journal becomes readonly GeneralImageTaskJournalEntry[]
// GeneralImageTaskController adds: steer(text): 'queued' | 'replaced' | 'started' | 'refused';
//   withdrawDirection(): void; hold(): boolean; resume(): Promise<void>; setPace(pace: GeneralImagePace): void
```

Invariants Codex must pin with tests: `sourceKey`, `holdPoint`, `pendingDirection`, `pace`, `tasks`, `notice`, `previewDataUrl` and journal timestamps never appear in any `worker.propose`, `worker.experiment` or `worker.imageEdit` payload. The critic still receives requirement ids and texts without statuses plus `userDirections`, which already carries corrections. `maxHistory` still bounds `userDirections` and the wire journal. The step preview is created before the digest, inside the same pre-publication window, and a preview failure yields `null` rather than refusing Keep; after the proven commit no awaited operation remains, exactly as clarification 5 requires.

**Component contracts.** Defined by the contract lane so UI lanes build in parallel.

```ts
// src/ui/automation/agentRun/generalImage/GeneralImagePreviewImage.tsx  (extracted from the panel's GeneralImageThumbnail)
export function GeneralImagePreviewImage(props: Readonly<{ pixels: GeneralImagePixels; assetId: string; role: 'source' | 'reference' | 'candidate'; className?: string; alt?: string }>): JSX.Element;
// GeneralImageSetup.tsx
export interface GeneralImageSetupProps { readonly mode: 'edit' | 'summary'; readonly goal: string; readonly onGoalChange: (text: string) => void; readonly pairingAddress: string; readonly onPairingAddressChange: (text: string) => void; readonly onPair: () => void; readonly pairing: boolean; readonly worker: GeneralImageWorkerStatus | null; readonly assets: readonly GeneralImageAsset[]; readonly onCapture: () => void; readonly onAddFile: (role: GeneralImageAssetRole, event: ChangeEvent<HTMLInputElement>) => void; readonly onRemoveAsset: (id: string) => void; readonly loadingAsset: boolean; readonly sharePreviews: boolean; readonly onSharePreviewsChange: (value: boolean) => void; readonly allowImageServices: boolean; readonly onAllowImageServicesChange: (value: boolean) => void; readonly maxCostMicros: number; readonly onMaxCostMicrosChange: (micros: number) => void; readonly costDisclosure: string; readonly locked: boolean; readonly goalInputRef: RefObject<HTMLTextAreaElement> }
// GeneralImageProgress.tsx
export interface GeneralImageProgressProps { readonly view: GeneralImageTaskView; readonly worker: GeneralImageWorkerStatus | null; readonly allowanceMicros: number | null; readonly onPaceChange: (pace: GeneralImagePace) => void; readonly now: () => number }
// GeneralImageActionBar.tsx
export interface GeneralImageActionBarProps { readonly view: GeneralImageTaskView | null; readonly selected: GeneralImageCandidate | null; readonly direction: string; readonly onDirectionChange: (text: string) => void; readonly startDisabledReason: string | null; readonly onStart: () => void; readonly onStop: () => void; readonly onHold: () => void; readonly onCancelHold: () => void; readonly onResume: (direction: string | null) => void; readonly onSendDirection: () => void; readonly onWithdrawDirection: () => void; readonly onKeep: (review?: 'human') => void; readonly onContinue: (remainingOnly: boolean) => void; readonly onNewTask: () => void; readonly onAnswer: (text: string) => void; readonly busy: boolean }
// GeneralImageCompareView.tsx
export interface GeneralImageCompareViewProps { readonly source: GeneralImagePixels; readonly candidate: GeneralImagePixels; readonly candidateId: string; readonly mask: GeneralImagePixels | null; readonly measurement: GeneralImageMeasurement; readonly size: 'preview' | 'native'; readonly fit?: boolean }
// GeneralImageActivityTimeline.tsx
export interface GeneralImageActivityTimelineProps { readonly entries: readonly GeneralImageTaskJournalEntry[]; readonly tasks: readonly GeneralImageTaskSummary[]; readonly requirements: readonly GeneralImageRequirement[]; readonly now: () => number }
// GeneralImageAssignmentLedger.tsx adds: readonly activeRequirementIds: readonly string[]; readonly candidates: readonly GeneralImageCandidate[]
// pixels.ts additions (lane C): deriveGeneralImageChangeOverlay(source, candidate, rgba: [r,g,b,a]) , deriveGeneralImageProtectedOverlay(mask, rgba), createGeneralImageOverlayPreview(overlay, assetId)  // block-OR downsample so single changed pixels survive
// AskExperience.tsx adds prop: readonly taskWorkspaceActive?: boolean   // renders slots.workspaceSwitch only, no AskConversation, no advanced details, composer band empty
// GeneralImageTaskEntry.tsx adds prop: readonly onOpenChange?: (open: boolean) => void
```

Panel data attributes for browser proof: `data-general-image-phase`, `data-general-image-hold` with `none`, `requested` or `held`, `data-general-image-direction` with `none` or `queued`, and `data-general-image-action-bar`.

**Copy.** The contract lane seeds every new key in `generalImageCopy.ts`, including `GENERAL_IMAGE_STATUS_COPY: Record<GeneralImageTaskPhase, string>` and `GENERAL_IMAGE_REQUEST_COPY: Record<GeneralImageActiveRequest['kind'], string>`, so tests import constants and no lane quotes a sentence. Buttons are Title Case: Hold at Next Step, Cancel Hold, Resume, Resume With Direction, Send Direction, Withdraw, Show Setup, Hide Setup, Pair Again, Start New Assignment. Pace labels: Until Accepted, Pause at Each Candidate. Compare modes: Side by Side, Swipe, Toggle, Changes, Protected Area. Counts go through `countNoun`, dimensions through `dimensionText`, money through the existing formatter. Lanes C, D1 and E own their own new copy modules and never edit `generalImageCopy.ts` after the contract lands; lane D3 owns later edits to it.

**ADR amendments, no new numbers.** Root writes these before implementation:

- **0093, hold and steering amendment.** A task may be held only at the three boundaries above. A hold is browser-only: no worker operation is in flight, the worker is not notified, the deadline, grant, counters and reservations continue unchanged. The person may resume, stop, select, or keep a hard-valid candidate under the existing explicit human-review rule. "Pause at each candidate" is an automatic hold at the critic boundary only. One direction is retained at a time, delivered to the next model request as a direct user direction and to the next planner request as feedback, never resetting budget; a direction pending at resume from the image-service boundary cancels that dispatch. Epoch revocation releases every hold. Hold, resume, delivery, late-result rejection and refusals are timestamped journal receipts.
- **0092, one paragraph.** Mid-task directions travel to the same paired provider under the task's fixed sharing choices exactly as corrections do; no new recipient, payload class or allowance. Kept-step previews retained for display never leave the device.
- **0091, one sentence.** A candidate held before model review is presented as unreviewed and keepable only through the explicit human-review path.

**Visual composition.** Panel order top to bottom: header with title, status pill and Close; setup, full in `edit` mode and one summary strip with a disclosure in `summary` mode; progress card with the status sentence, the Now line and elapsed seconds, time left, pace toggle built on `ToggleGroup` with `coarse="floor"`, and a counters strip of small used-of-limit meters labeled as used, not progress; result card with a candidate strip of `aria-pressed` thumbnails carrying review glyphs, the compare view, the review-basis line and Inspect Full Resolution; requirements ledger and kept steps; activity timeline, newest first, eight shown with Show Earlier Activity; the question card and any notice card; the sticky action bar with `sticky bottom-0 z-10 bg-panel border-t border-border` inside the panel. State hues ride on borders, glyphs and `-surface` washes only: accent for the selected candidate and held frame, success for accepted and kept, warn for revise and the final minute, danger for rejected and failures. Icons from `lucide-react`. New cards use `animate-pop-in`; the live dot uses `animate-pulse`; reduced motion is already global in `src/index.css`. At 390 px the compare grid becomes one column, the counters wrap to two rows, and nothing uses ellipsis truncation so the census `truncated` counter cannot rise.

**Ask integration.** `CreativePartnerWorkspaceHost.tsx` lifts `generalImageOpen` state from `GeneralImageTaskEntry` through `onOpenChange`, passes `taskWorkspaceActive` to `AskExperience`, and omits the legacy Agent Run section while open. `AskExperience` keeps its header and body tabs, renders only `slots.workspaceSwitch` in the conversation body when active, and passes `null` to the composer band. Composer focus paths are already null-guarded at `AskExperience.tsx:152` and `CreativePartnerWorkspaceHost.tsx:336`. Neither file is in ADR 0068 §2, whose seven files are listed at `docs/adr/0068-deliberate-largeness.md:10`.

## Lanes, acceptance, and exclusions

**Lane table, dependency ordered.** Lane 0 lands first and alone. Lanes A through I then run in parallel worktrees. D3 rebases as satellites land. H finalizes after D3, E and C are integrated. Root integrates serially. Ten writers plus root fits the 36 slots; optional reviewers per lane use more.

| Lane | Concerns | Owns exactly | Depends on | Must not touch |
|---|---|---|---|---|
| 0 Contract | protocol boundary, shared copy | `types.ts` view deltas; `generalImageCopy.ts` seeded keys; `GeneralImagePreviewImage.tsx`; stub updates in `GeneralImageTaskPanel.test.tsx`, `generalImageTaskController.test.ts` fixtures, `scripts/generalImageWorker/qualification/harness.ts` step records; chunk inventory rows in `scripts/vite.config.chunk-policy.test.ts` for every new file named here; minimal controller shims so typecheck is green | none | behavior, `protocol.ts`, `client.ts`, `service.ts` |
| A Controller | lifecycle, steering | `generalImageTaskController.ts`, `generalImageTaskController.test.ts` | 0 | UI, pixels, canvas host |
| C Compare | review | `pixels.ts` overlay helpers and `pixels.test.ts`; `GeneralImageCompareView.tsx` and test; `generalImageCompareCopy.ts`; `LocalImageReview.tsx`, `localImageReviewCopy.ts`, `LocalImageReview.test.tsx` | 0 | panel, ledger |
| D1 Setup and progress | disclosure, trustworthy progress | `GeneralImageSetup.tsx`, `generalImageSetupCopy.ts`, `GeneralImageSetup.test.tsx`, `GeneralImageProgress.tsx`, `GeneralImageProgress.test.tsx` | 0 | panel, action bar |
| D2 Action bar | persistent controls, steering UI | `GeneralImageActionBar.tsx`, `GeneralImageActionBar.test.tsx` | 0 | panel |
| D3 Panel | composition, confirm, notices | `GeneralImageTaskPanel.tsx`, `GeneralImageTaskPanel.test.tsx`, later edits to `generalImageCopy.ts` | 0, then C, D1, D2, E | satellites' files |
| E Ledger and timeline | requirement status, activity | `GeneralImageAssignmentLedger.tsx`, new `GeneralImageAssignmentLedger.test.tsx`, `GeneralImageActivityTimeline.tsx` and test, `generalImageLedgerCopy.ts` | 0 | panel |
| G Ask host | mounting, navigation | `AskExperience.tsx`, `AskExperience.test.tsx`, `CreativePartnerWorkspaceHost.tsx`, `GeneralImageTaskEntry.tsx` | 0 | panel internals |
| H Browser proof | verification | `tests/e2e/general-image.agent-run.agentic.browser.spec.ts` | 0 for copy and attributes; final pass after D3, E, C, G | source |
| I Worker prompt and OCI | verification, provider | `scripts/generalImageWorker/provider.ts` one sentence on mid-task directions plus `provider.test.ts`; `qualifyTask.ts` hold and steer arm | 0, A for behavior | `service.ts`, `dockerRunner.ts`, fixtures, OCI image |
| Root | authority, docs, integration | ADR 0091, 0092, 0093 amendments; `.codex/gia-steerable-assignment.md` and its README row; `PLAN.md`; `CHANGELOG.md`; `docs/manual/automation-recipes.md`; `docs/ARCHITECTURE.md`; `docs/GLOSSARY.md` rows for image task hold and pace; serial integration; gate; qualification record | all | lane files during their lanes |

**Acceptance matrix.** Per commit `npm run verify:quick`; per lane the focused files below; one frozen `npm install` then `npm run gate`; built-agentic spec; both privacy inspections; OCI mock; dev boot. No live provider call.

| Scenario | Proof | Mutation control |
|---|---|---|
| Hold at A: hold during planner wait, verdict revise, loop suspends before the next planner request with `holdPoint 'before-planner'` and no model call spent | A unit | remove the A check; test fails |
| Hold at B: hold during an experiment; candidate measured; phase `held`, critic not called, candidate `pending` | A unit, H browser case 1 | remove the B check |
| Hold at C: image-edit proposed while held; resume without direction dispatches once; resume with direction skips dispatch, journals, planner feedback carries it, reservation untouched | A unit | remove the pending-direction guard at C |
| Pace each-candidate: two candidates, held before each critic request, Resume runs the critic, Keep After My Review from held publishes with basis `human`, epoch bumped, loop exits | A unit, H case 2, I OCI | remove the pace clause at B |
| Steer while running replaces a prior pending direction; delivered once to `userDirections` and once in planner feedback; critic request contains it; never in experiment payload | A unit, H case 1 | remove consumption at A |
| Steer in `ready` behaves as `correct`; pending direction on reaching `ready` starts a correction turn in-loop; in `needs-input` it rides with `answer()`; in `stopped` it stays and prefills Continue | A unit, D3 panel test | |
| Stop, expiry, Start and dispose while held release the loop with no further worker call and no journal entry after the terminal one | A unit with fake timers | replace `bumpEpoch` by a bare increment in `stop()` |
| Late experiment result after Stop increments the task summary's `lateResultsIgnored` and never adds a candidate | A unit | |
| `activeRequest`, `startedAt`, `deadlineAt` set and cleared around every await; `tasks` gains a summary on Continue; journal capped at 96 with timestamps and events; wire requests still send `journal: []` | A unit | |
| Step preview retained on Keep; preview failure still publishes; no awaited operation after proven commit | A unit | |
| Notices: continuation refused for a different document, changed continuity with a retained mask, failed retirement, publication uncertainty each set a typed `notice` and the panel renders the matching action | A unit, D3 panel test | |
| Overlays: change overlay marks exactly the changed pixels, protected overlay marks alpha-zero mask pixels, block-OR preview keeps a single changed pixel visible after downsampling | C unit | remove the OR fold |
| Compare view: four modes, slider named and keyboard operable, Toggle is `aria-pressed`, dialog reuses the view at native size with Fit and 1:1 | C unit, H case 4 viewport | |
| Setup collapses to a summary strip after Start; Show Setup reveals read-only fields; Start reason sentences match copy | D1 unit | |
| Progress shows status copy per phase, request copy per kind with elapsed seconds, time-left text, warn frame under 60 s, counters through `countNoun` | D1 unit | |
| Action bar renders the exact control set per phase listed above, disables everything during `transitionPending`, keeps IME composition on Enter | D2 unit | remove sticky classes; H in-viewport assertion fails |
| Ledger glyphs per status, Attempting badge from `activeRequirementIds`, step cards with preview, basis, form and count | E unit | |
| Timeline newest first, eight shown, Show Earlier Activity, task summaries with outcome and counters | E unit | |
| Ask takeover: with `taskWorkspaceActive`, no `AskConversation`, no composer textbox, no advanced details; host hides the legacy section; Close restores all and focuses the launch button | G unit, H case 3 | remove the composer suppression |
| Existing six browser cases pass with status copy instead of raw phase text | H | |
| Screenshots at 1280×800 and 390×844 of the held state with the action bar in viewport, retained in the qualification folder | H | |
| OCI mock: compound step two with pace each-candidate, assert `held` with `holdPoint 'before-critic'`, zero worker containers during the hold, steer then resume, critic metadata `userDirections` contains the direction, both oracles unchanged, fixture digests unchanged | I | |
| Census five contexts unchanged, bundle fences unchanged at 735 kB Agent on-demand and 770 kB agentic | Root gate | |

**Smallest source checks before coding.** Verify `view.journal` is never serialized, since both request builders send `journal: []`. Verify `sticky bottom-0` behaves inside `[data-ask-conversation-scroll]` at 390×844; if not, lane G adds a `slots.taskComposer` rendered in the composer band instead. Confirm `playwright.agentic.config.ts` collects the existing spec file so no new file is needed. Run the chunk inventory test once after the contract lands to learn each new file's chunk pair. Confirm `lucide-react` icons already ship in the agent-run graph so the agent-image-task chunk grows only by the icons used.

**Excluded follow-up scope.** Pausing the task deadline or worker grant during a hold, which needs 0090 and 0093 time amendments and a worker change. A per-call confirmation before image-service spend, which is a consent-model change. More than one pending direction. A separate Ask body tab for the task. Persisting pace or assignments across reload. Typed capture-refusal reasons from the canvas host. Worker-side progress streaming or any protocol field. Text-model cost figures. Library expansion, native layered composition, geometry changes, collections under the reserved 0094, and the owner-deferred live canary.


## Implementation and qualification checkpoint — 2026-10-25

The implementation is complete at `de1498e5e86bd51bbc75c6a6d7aaa50629ce78e8`.
Fable 5.1 (`claude-fable-5-1`, Claude CLI 2.1.258, read-only plan mode) supplied the
concern-separated plan above. A shared contract and nine isolated implementation lanes,
followed by independent lifecycle/privacy, UX and mutation review, delivered the accepted
clarifications. The final native comparison uses an outline so its frame preserves exact
1:1 dimensions; timeline prose uses the admitted contrast tokens.

**Qualified for the owner-approved local landing.** The agentic-only limit is **785 kB**;
the policy constant and its exact-threshold and one-byte-over tests enforce that approved
limit. The final combined gate at `a991540e6` and the separate agentic artifact check are
green. No application source changes accompany the policy update or this documentation
closeout. All other limits, routing categories, privacy boundaries and execution guards
remain fixed. No push or deployment is included.

### Recorded checks

All commands use Node **24.19.0**, zlib **1.3.2.1-motley-3246f1b**. Evidence is retained in
the primary checkout under `.artifacts/retained/general-image-steering-20261025/`.

- `npm install` succeeded without tracked dependency changes. The final `npm run gate`
  at `a991540e6` is **GREEN** in **17m42s**: static verification/build; **1,622 unit files,
  20,760 passed and 32 existing skips**; **212** editor browser cases; **282** Agent Run browser
  cases; all **five** UI-census contexts; and the standalone bundle, shape, precache and WASM
  checks. `gia-steering-approved-gate.log` records this combined policy tree. The earlier
  17m41s application-source qualification at `de1498e5e` remains retained separately.
- The approved policy change passed `verify:quick` with **140 tests** across four files,
  including exact-threshold admission and one-byte-over refusal. Independent review found
  no issues in the six-file policy/test/documentation change. The official agentic checker
  passes at **782.32 / 785.00 kB**; `gia-steering-budget-approved.log` retains all size,
  source-shape, precache and WASM checks. It checks the retained `de1498e5e` artifact because
  application source, dependencies and build routing are unchanged at `a991540e6`.
- The final built-agentic image-task arm passes **9/9** in **39.4s**. It covers exact native
  pixels and Undo/Redo, compound Keeps, Stop and late responses, held directions and pacing,
  Ask takeover/focus, keyboard comparison, and persistent controls at **1280 × 800**,
  **390 × 844**, and **720 × 400**. Final captures are in `browser-qualified/`.
- Both standalone and agentic artifact privacy inspections pass. A separate development
  boot at `127.0.0.1:5317` returns HTTP 200, opens New Document, creates the default
  1600 × 1000 document, and records **zero console/page errors**; its server is stopped.
- Actual OCI mock qualification at `751dadf6c` passes the six frozen fixtures, the two-step
  compound task with a held/resumed direction, and mechanical control probes. Its runtime,
  worker and harness sources are unchanged in the final implementation. Both compound
  pixel oracles pass, the held worker namespace is empty, and cleanup leaves no labeled
  containers, the dedicated Colima profile stopped, and Docker context `default` unchanged.
  Fixture manifest: `9461464f08efc0bd44c285920d6794b33e27cf8b209f97c1f3a7f82acbc6b332`;
  compound digest: `5f075d22d2d172a2f83692f9f725430f9dfd0b9b12c5de2e9c249822507be23a`.
- **Nine temporary mutation controls were killed**, covering hold/pacing, stale image dispatch,
  queued-direction Keep, publication/Resume, request ownership, late-result isolation, sparse
  publication and overlay OR downsampling. `mutations/mutation-receipt.json` records the
  earlier exact source hashes used; these are targeted guard evidence, not a claim that the
  entire final tree was mutation-tested. The temporary sources were restored.
- The independent runtime recheck found no remaining actionable finding in its bounded
  scope; the screenshot-only UX review found no blocking defect in the five supplied frames.
  Neither review substitutes for OS assistive-technology or physical-device testing.

### Bundle finding and approved decision

The final combined gate reports standalone Agent-family code at **718.44 / 735.00 kB**,
entry **270.70 / 340.00 kB**, boot **632.28 / 700.00 kB**, install precache
**1436.10 / 1460.00 kB**, and non-Agent on-demand **487.14 / 510.00 kB**.
The original agentic result was **782.32 / 770.00 kB**, **12.32 kB over**. That red receipt
is retained; the approved **785 kB** limit now passes the official artifact check.

A fresh same-runtime agentic rebuild of baseline `40d6fdc76` measures **771.20 kB** under
the same official checker. This round adds **11.12 kB**: the image-task chunk grows from
19,406 to 29,455 gzip bytes, and the main Agent Run chunk from 676,334 to 677,380 bytes,
with small content-hash variations in the remaining chunks. The baseline itself is already
1.20 kB over the cap. The feature remains behind its existing explicit first-use gesture.

Independent source/map inspection found no exact source duplicated across the Agent-family
maps and no supported bounded removal large enough to close the gap. Diagnostic interning
of repeated strings increased gzip size; the discovered unused exports are negligible.
A broader optimization is possible work, not a demonstrated saving. Moving these bytes to
another budget would only relocate cost. Under `docs/agents/bundle-audit.md` §5, growing
the total is an owner-level decision. The owner approved a **785 kB** agentic cap, leaving
**2.68 kB** of headroom and retaining the complete implemented scope. The existing 735 kB
standalone cap and every other limit remain in force. The measured rationale is recorded in
`docs/plan/18-bundle-fence-history.md` section 7 and beside the executable constant.

The first standard gate attempt stopped after 37s on three real UI-token violations before
unit/browser suites. Correcting `text-muted` on raised cards to `text-secondary` and the
invalid swipe `border-text-primary` token to `border-primary` produced the final green gate.
The earlier native-size browser failure exposed a two-pixel border-box shrink; the frame
fix preserves the original exact-size assertion. Failure logs remain with the passing evidence.

The live provider canary remains owner-deferred. These checks establish deterministic
mechanics, native history, local worker confinement and artifact boundaries; they do not
establish live-model image quality, observed provider cost, or success on arbitrary tasks.
Cross-platform worker qualification, native layered composition and GIA4 collection/reuse/
delivery work remain outside this round.
