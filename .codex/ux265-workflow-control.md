# UX265 — Workflow Reach and Control

## Read first and baseline

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and relevant current subsystem specs.
Start from clean integration `f65a809b6925077fd5fec7a35cd142fd819a1a35` on
`codex/agent-engine-ux`. UX255–UX264 are locally integrated with source review only.
Qualified published main remains `94eb32eaf2e58707d911c5d3901d878ed872cf7e`; UX254 records
its shared gate. Primary and integration trees are clean; no owned agent/test/build/browser
process remains. The unrelated remote exec-server is outside this batch.

## Owner constraints and coordination

Only GPT-6.1 Sol and GPT-6 Astra leaf agents, explicit `service_tier="default"`, no recursive
dispatch, priority routes, Luna/Terra or global setting changes. Work broadly on complete useful
workflows. One writer per isolated checkout with explicit file ownership and return; root owns
Git, specs, PLAN, manuals, ADR0068, routing and serial integration.

All testing and new test material remain deferred by the owner: no tests, quick/type/lint/docs/
whitespace checks, builds, browser/app execution, smoke, dependency installs, automated scanners
or landing gates. Source searches/reads/diffs and ordinary Git metadata are allowed.
Disable hooks for local commits. Main remains unchanged; no fetch, push or deployment.
Source review is not runtime qualification.

Preserve user data, Undo, exact pixel algorithms, accessibility, focus/IME, consent, Stop,
provider/Cloud boundaries, native resource accounting and approved size caps. No generic
execution or implicit authority. Protected-parent capture costs must be recorded in ADR0068
before import; optional heavy surfaces require the existing routing policy consumers.

## Discovery and admission

Eight independent source-only specialist lanes cover navigation, Layers, Properties/effects,
Hub/Library, export/save, History/recovery, Agent Run/durable jobs and Ask. Each must identify
one substantial coherent workflow with concrete source evidence, native-operation reuse,
before/after behavior, precise ownership, costs, reader debt and deferred acceptance, or
decline if only speculation/churn remains. Inspect UX255–UX264 and avoid repeating completed work.
Root admits packages below before implementation and records falsified assumptions and
material deviations. Suggested designs may adapt with evidence; no repeated planning loop for
routine details.

## Pending acceptance

At the next owner-authorized closeout, freeze the combined UX255 onward tree and run one
shared repository gate, including typecheck/build/unit/contracts, both browser suites,
automation/artifact/docs checks, native Undo/resource/persistence/export and accessibility
acceptance, and emitted/offline budgets. Keep live-provider and publication receipts separate.
No acceptance is run or claimed in this batch.

## Admitted packages

### C — Reuse retained colors in effect parameters

Evidence: ParamControl's color branch exposes a platform picker and read-only HEX; registered
Tritone, Color Fill, Photo Filter and Split Toning already accept scalar colors. ColorPanel has
existing working colors, Saved colors and captured/pinned readouts. UX264 range controls and
UX260 Gradient Map editing do not connect these retained colors to scalar effect parameters.

Suggested design: one coordinator per selected effect opens a detached color review from a
parameter row. Preserve the native picker. Allow normalized opaque HEX and explicit copied
Foreground/Background/Saved/latest/pinned sources, original/candidate comparison, Restore Original,
Apply and Cancel. Existing Inspector settlement/admission and exact native parameter/command
publication apply. No-op dispatches nothing; uncertain publication cannot offer a blind retry.
Unsupported imported originals remain unchanged and unavailable, rather than coerced or stripped.
No working color, palette or readout mutation and no image resampling.

Ownership: PropertiesPanel selected-effect bindings, properties/ParamControl color launcher,
properties/useEffectStackBrowser reviewed color dispatch; new properties/EffectColorReviewLauncher,
useEffectColorReview, effectColorReviewOwner, effectColorReviewCopy; new
panels/effect-color-review-lazy/EffectColorReview, effectColorReviewModel and copy.
PropertiesNodeEditor may receive narrow launcher prop forwarding if needed; no numeric control
refactor. Store/registry/shaders/ColorPanel stay read-only. No command ID or agent authority.
Root owns four-consumer optional routing and protected-parent prices before integration.

Budget: one resident aggregate state, about4–6refs/two lifecycles; optional two states/2–3refs.
One active-review editor observation, justified departure/focus ownership only; at most51 scalar
sources with bounded excerpts, weak native/DOM owners. No new pixel/Blob/URL/storage/worker.
Inherited native History/document/rendering work remains. Actual costs and emitted bytes pending.
Defer exact one-Undo/persistence/source freeze/unsupported imports/no-op/refusal/departure/IME/
focus/keyboard/offline/routing acceptance and ParamControl/Inspector source-reader reconciliation.

### D — Add selected photos to an existing local collection

Evidence: ProjectDocumentSelectionToolbar offers Create Project from Selected but no existing
destination; createProjectSubset refuses an existing destination. appendProjectDocument is
one-reference, while createProjectSubsetWithTileIntegrity supplies exact multi-member/incarnation
patterns. UX258 complete selection and UX259 shortlist creation remain intact.

Suggested design: capture complete selected order (including hidden/missing members); choose an
existing other project in the existing organization optional family; review destination and scope
then append all references atomically. Source membership/selection/query stay unchanged. Preserve
saved heads/versions/handles via native tile integrity and fresh IDs, no decoding or permissions.
Only destinations proven never Cloud-enabled are eligible: absent sync plus existing durable
consent/operation sidecars checked at dispatch. Uncertain classification refuses; no Cloud behavior
or consent broadening. Destination-current membership/incarnation, all source members, ID collisions,
maintenance and existing byte limits must hold in one closed transaction. Never loop singleton adds.
Preallocated IDs support strict exact outcome recovery; mere destination existence is insufficient.
No automatic retry after an uncertain write. Opening destination is a separate owned action.

Ownership: ProjectDetail launch/mount/reservation/modal seams, ProjectDocumentSelectionToolbar
launcher, new useProjectCollectionAppendWorkflow/projectCollectionAppendCopy,
organization-lazy/ProjectCollectionAppendDialog,
lib/library/organization-lazy/projectCollectionAppendActions,
libraryDb narrow transaction/recovery facade and libraryStore additive typed action/cache publication.
No changes to selection/query, subset creation, native tabs, culling, export, tiles or hosted transport.
Root owns docs/routing/integration; report a material unsupported transaction premise before broadening.

Budget: about2residentstates/3–5refs/lifecycle; optional search/destination/page state. Up to3
attempt-scoped store observers with justified departure ownership. O(selected IDs) scalar request,
O(project count) projection and at most50 rendered choices; native getAll/structured clones/versions/
handles still cost memory. Existing4MiB per-project cap is not an aggregate bound. No new schema,
ledger/pixel/URL/worker/timer. Defer atomicity/Cloud/incarnation/quota/concurrency/uncertain outcomes/
tile-retention/focus/IME/offline and Library transaction/store/source-reader acceptance.

### F — Control native recovery batches between checkpoints

Evidence: Canvas restoreSessions sequentially restores every admitted session without progress or
continuation; useRecoveryReview's operation fence supplies only aggregate settlement. Native
runAsNewDocumentTab already owns each exact transaction. UX253 subset selection, UX259 deletion and
UX261 inventory recovery have no control between admitted restores.

Suggested design: focused serial coordinator reports scalar waiting/current/restored/skipped/
unconfirmed states. Stop After Current latches synchronously, lets the admitted native transaction
settle, and prevents later dispatch. Retain unattempted separately from failed admitted attempts,
merge both with untouched offers in original review order using existing handled suppression.
Successful rows leave actionable inventory but keep visit-scoped scalar outcomes. Explicit retry
is fresh; no background restart. Unexpected throw is unconfirmed and stops later work.
Closing presentation preserves already-authorized work as currently documented; unmount retires
future dispatch and late presentation. Stale stop/progress callbacks cannot retarget a new run.
Keep cleanup ordering, checkpoint bytes and restoration algorithms unchanged.

Ownership: hooks/useRecoveryReview, overlay/RecoveryReviewDialog, recoverySessionCopy;
new canvas/recoveryRestoreBatch; CanvasView restoreSessions adapter and recovery-dialog forwarding
only. Navigation may touch distinct Canvas regions, integrated serially by root. Native IO,
restoreTiledSession, checkpoint cleanup/storage/writers, selected deletion and History stay read-only.
Root prices Canvas captures before import.

Budget: run record in existing ref with stop/current scalars, O(N) scalar progress in existingstate,
admitted session refs until settlement; no new subscription/global listener/timer/resource/pixel.
Inventory is not universally capped24. Inherited decoding/tile/GPU/tab/cleanup costs remain;
small eager satellite must be priced honestly. Defer held work/Stop/races/departure/partial capacity/
cleanup/focus/announcements/native pixels/budgets and recoverySessionDismissal/browser readers.

### H — Return to saved open questions from Ask Activity

Evidence: AskActivityBridge projects assignment and Series work only; selected Context already
observes unresolved-choice records and supplies exact inspect/resolve. UX264 Use as Draft already
admits those words, so it is reused. Keep notes out of job/outcome card types.

Suggested design: selected Context project's open questions appear in a dedicated Activity section.
No selected project offers navigation to its existing chooser. Review Question rechecks the mounted
controller, project/record revisions/digest/status and competing forms, confirms existing inspection,
then navigates/focuses the exact destination. Failed/loading inventory differs from empty.
Existing draft staging and resolution stay explicit; Activity grants no install/include/write/send/
provider authority. Context stays mounted and reuses its controller and observation. Do not remount,
refresh storage or invalidate installed context just to navigate. Preserve composer and form drafts.

Ownership: context/ProjectContextWorkspaceAdapter projection/inspection forwarding only;
host/CreativePartnerWorkspaceHost projection/Activity/navigation; new
context/useProjectOpenQuestions, activity/AskOpenQuestions, openQuestionsCopy/openQuestionTypes.
Controller/database/SavedContextDraftAction/AskExperience/assignment-Series bridge remain read-only.
Root handles docs/capture pricing. No new command IDs.

Budget: one host aggregate state, about2–3refs/projection lifecycle/focus layout; reuse subscription.
At most3 unresolved-choice descriptors, ≤240characters each, scalar identities, no inventorygraphs.
No new observer/listener/timer/frame-loop/controller/storage read/image/URL/pixel. Existing hidden
Context lifetime remains. Defer exact stale/deleted/resolved/project/draft/navigation/focus/IME/
zero-mutation/provider/routing acceptance and Context/Host/Activity source readers.

