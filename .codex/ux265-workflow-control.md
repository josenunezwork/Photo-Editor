# UX265 — Workflow Reach and Control

**Current status:** all eight packages are integrated locally through `82a9f240c` after independent
package source review and focused correction readbacks. Combined source review at `4ed633ed1`
found no actionable product issue; its one manual finding is corrected. Earlier pending-review
entries below are chronological. Every runtime acceptance item remains pending; source review
is not qualification or publication.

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

### A — Preview and connect straight native paint strokes

Evidence: beginPaint begins each press at its pointer; Shift is not handled for Brush/Pencil/Eraser.
Native extendBrushStroke already interpolates dabs; finishPaint owns tile/full-backup publication.
Add Shift+primary mouse/pen segment from the last confirmed endpoint, with pointer-transparent
preview and one native Undo per segment. Native brush interpolation, pressure/tip/symmetry/selection/
mask math stay unchanged. Use current pressure, bypass only freehand smoothing. Movement during
the admitted click cannot append freehand points. Quick Mask and touch keep their existing routes.

Own useCanvasInteraction only paint outcome/segment/retirement forwarding, interactionTypes optional
discriminator, new useStraightPaintGesture and overlay/StraightPaintPreview/copy, CanvasView only
gesture wiring/overlay mount, toolHints paint hint. Preserve Zoom and other interactions; Canvas
recovery sections belong to F. Existing store, kernels, resources, drawable admission and tool
registry are read-only. Propagate existing native publication witnesses through local adapters;
cleared refs or labels cannot establish successful publication. Keep anchor only after exact
publication; no-op/refused/uncertain does not advance. Tool/doc/epoch/target/selection/geometry/
foreign edits/replay/departure retire it; camera navigation may preserve document-coordinate anchor.
Escape respects active cancellation precedence then clears idle anchor. Current colors/settings may
change. Cancellation restores through native paths; no new coverage/backup allocation.

Budget: one scalar anchor/previewstate, about2refs/lifecycle, scoped owner observation as needed,
existing pointer/key dispatch. No polling/global listener/pixel preview/storage/URL. Native coverage
Float32(width×height), scratch/full GPU backup/tile pairs or fallback remain real per-stroke costs.
Eager satellite and protected captures require root pricing. Defer exact pressure/symmetry/masks/
transforms/channels/Undo/no-op/cancel/foreign edit/touch/focus/IME/preview/routing acceptance and
paint flush/pressure/QuickMask/source-reader reconciliation. Arbitrary segment keyboard parity must
be honestly recorded rather than claimed.

### B — Find layers by exact type and state

Evidence: current LayerTreeFilter supports text/label only; mixed layerSearchText lets misleading
names match metadata and clipping text match mask terms. Existing Select/Add Matches provides exact
selection after projection. Add typed Type/Visibility/Lock/Mask facets combined with search+label
by AND. Own eye flag differs from ancestor visibility; stored-mask predicates require hasMask;
native layerTypeLabel precedence governs text/vector/Smart Object classification.

Own model/Document filter input/predicate/fast-path only, new lib/layer/layerWorkflowFilters,
panels/LayerWorkflowFilters/copy, LayersPanel filter/projection/reset/empty-state/workflow forwarding,
layerMeta empty-state input, layerSelectionWorkspaceCopy, useLayerDragWorkflow and
useLayerRowActionFocus complete filter identity. Also own narrow origin-field/comparison forwarding
in layerMaskReviewStore/LayerMaskReviewDialogHost and layerUngroupReviewStore/LayerUngroupDialogHost
to complete this same package; preserve MenuBar origins. No store mutation algorithms/Inspector/
History changes. Do not conceal facets in the search DOM attribute; add a complete scalar filter key.
All naming/grouping/selection/mask/ungroup/focus retirement consumers share it. Facets prohibit
reordering just as search does. Filtering never changes selection; actions may remove visible matches
while explicit selection survives. Clear Filters resets all, clear-search resets only query.

Budget: aggregate4enumstate/key; no application observer/ref/timer/resource. Four Select controls
inherit4state/28refs/4IDs/8effects/Radix while mounted. Constant predicates per visitedlayer plus
existing tree/text/group costs; pure model dependency can affect boot. Defer misleading-name/type/
mask/ancestor/context/selection/Undo/filter-retirement/IME/layout/budgets and Document/Layers/
mask/Ungroup origin fixture readers.

### E — Review and export a bounded format set

Evidence: ExportSubmission/Run share one format and MenuBar loops common settings, although native
composite export accepts settings per file. Extend selected sizes with PNG/JPEG/WebP companions,
default primary only, in existing Export graph. Plan in full size-queue order then primary/companions;
resolve full-queue names before inclusion. Refuse zero selections, collisions or more than8files;
never truncate. Other formats and native16-bit TIFF retain existing workflow.

Own ExportDialog, exportWorkspaceModel, ExportRunManifest, exportWorkspaceCopy, new
ExportFormatSetPanel/Model/Copy; additionally own MenuBar submitExport forwarding only as part of
this same typed package. Coordinate no generic change to CanvasActions. Each frozen per-file
descriptor carries format/quality applicability/matte/metadata/byte-limit. Primary preview remains
primary and format selection alone performs no encode. Show exact planned filenames/dimensions/
settings. JPEG resolves authored transparency to white; PNG/WebP preserve authored transparency;
native metadata eligibility remains binding. Shared lossy quality appears if any planned companion
uses it. Fresh visits/presets/primary changes reset companions with clear copy.

Run fingerprint/receipts/Remaining index correspondence include frozen per-file settings; changed
format set invalidates Remaining, retained history stays factual. Stop/delivery-uncertain decisions
continue per file; no implicit download on selection. No encoder/naming-helper/store/Library/Save/
authority change. No new command ID.

Budget: one bounded state and derived scalar plan; at most24 temporary fullqueue descriptors and
8admitted files/receipts. No new application ref/observer/timer/resource; native sequential capture/
encode occurs per admittedfile, bytecap does not bound encoding memory. Menu forwarding retains
actions; root prices captures. Defer exact filenames/order/matte/metadata/quality/primarypreview/
reset/Stop/remaining/uncertain/byte refusal/keyboard/TIFF/resources and ExportDialog/MenuBar/QR1/
vectorIO readers; approved caps unchanged.

### G — Reclaim exact Agent recovery checkpoints

Evidence: createInteractiveRunJob refuses at100, deleteInteractiveRunJob(jobId,expectedDigest)
already atomically removes exact checkpoint/job/owned ledgers but has no production caller.
Workspace's missing locator currently keeps refusing future saves. Expose deliberate deletion in
existing checkpoint review and explicit replacement only after typed missing.

Own jobs/useInteractiveRunCheckpointReview, InteractiveRunCheckpointReviewPanel,
interactiveRunCheckpointReviewCopy, AutomationJobsDialog review forwarding/refresh/focus only;
AgentRunWorkspace section9 checkpoint settlement/replacement/settings forwarding only;
hooks/useInteractiveCheckpointScheduler replacementserialization,
run/AgentRunSettingsDisclosure and workspace/copy. Database/schema/parser/accounting/recovery bridge/
coordinator/Ask stay read-only.

Suggested design: inline exact captured checkpoint confirmation; explain metadata/job-history
deletion and preserved document edits. Exclude Refresh/Open Recovery while pending, retain factual
deleted/missing/conflict/corrupt/unconfirmed outcomes. Conflict needs refresh and new confirmation;
explicit post-rejection read can prove currentabsence, never retrospectively claim this attempt's
delete. Refresh Jobs using existing mechanism while keeping terminal review visible.
Foreground typed missing retains owner-bound reason and Save New Recovery Checkpoint action.
Only an explicit one-use non-coalescible replacement uses current safe journal/bindings/counters/
native builder/create. Same physical writer slot serializes all writes. Autosave/Park cannot inherit
replacementintent or silently recreate deleted data. Recheck owner/missing pair at dispatch;
install newlocator only after exact creation/deduplication evidence. Stop/Clear/hydration/owner
replacement/unmount retire intent. Conflict/corrupt/uncertain/overflow never authorize replacement.
Park still requires currentcoverage. No journalcap/schema/provider/execution/consent change.

Budget: scalar deletionresult/attempt and missing/replacementowner; about2refs/1–2states with
existing scheduler/review ownership. No observer/timer/resource addition; native transactions,
hashing/checkpoint serialization remain. Keep100record/48journal bounds. Defer capacity/digestraces/
heldwrites/uncertain/Stop/unmount/Park/quarantine/focus/speech/budget and Jobs/database/Workspace/
settings/copy readers. Price actual captures before import.

## Integration support

Root registers effect-color-review through Vite's exact source pin/output root/emitted directory,
chunk-policy's exact family, service-worker enumeration/exclusion, and the budget source/asset/
root inventories. It remains a human-triggered non-Agent optional family; no cap changes.
First cold offline use may be unavailable until cached. Existing Library organization routing
already covers the new collection dialog/planner. Routing/source-reader acceptance remains unrun.

## Returned implementation accounting

### F — Recovery batch control

Five owned product files returned frozen and uncommitted for independent source review.
Native false means unconfirmed, without a refusal/rollback distinction. Selected-deletion
presentation preserves prior scalar recovery results; its operation stays unchanged. Closing
retires progress and aggregate completion feedback, while native failure/cleanup notifications
retain existing behavior. Unexpected throws stop further scheduling.

Existing hook1state/1ref/1layout/1effect remains; callbacks9→10. One run/stop field and scalar
results field are added. Dialog4refs/1layout stays. No new observer/listener/frame/timer/native
resource. Admitted session references remain until settlement; O(N) scalar projections per
progress step can total O(N²) work. Native decoding/tab capture/GPU/cleanup costs remain.
Canvas restore callback captures15 external bindings (previous14); adapter12, hookrun12,
Stop2/progress10/continuation4/presentation4. Eager emitted bytes unmeasured.
Deferred reader debt includes new controls/unattempted result fixtures and exact recovery callback/
catch source slices; no tests or new test material ran.

### C — Effect color reuse

Ten files returned frozen for source review. Stored originals require six-digit opaque HEX:
native curveMath.colorParam does not interpret imported shorthand like the draft normalizer does.
Authored candidates may use3/6digits; unsupported originals refuse unchanged. NodeEditor is inline
in PropertiesPanel; no separate PropertiesNodeEditor exists. Its existing composition ref bridges
the launch admission. Native normalization/LUT pruning outside the exact successor yields
unconfirmed. Every Apply consumes review; unchanged normalized colors dispatch nothing.

One resident aggregate state/6refs/8callbacks/2layouts; optional2states/3refs/layout/ID.
Active review owns Editor observation, MutationObserver and4departure listeners. Apply adds one
synchronous verification observer and inherited undo.observeMutation, both finally-disposed.
At most1cancelable focus frame; presented dialog return is Radix. Up to51scalar sources, labels≤80
and excerpts≤120; weak native/DOM witnesses. Native effect/layer/History traversal costs remain
unbounded by source count. Parent mount11locals; render7plusNodeEditor, preview2refs;
param-map6plusParamControl; dispatch3locals+8runtimeimports. No new pixel/GL/Blob/URL/storage/worker.
Four-consumer registration is already root-owned; runtime/type/emitted acceptance remains pending.

### E — Export format sets

Eight files returned frozen for source review. Source falsification: buildExportDownloadTargets
can normalize/drop rows, so the planner uses unchanged exportTargetFileName and
exportTargetDimensions directly with existing dimension/duplicate-scale admission.
The authored matte and metadata controls now consider the complete set: JPEG resolves Alpha to
white while transparent companions retain it, and PNG/JPEG companions can receive metadata when
WebP is primary. Preview uses only primary effective settings. Native encoders remain unchanged.

One bounded state and layout added, one target memo removed. No new application ref/observer/
listener/timer/worker/resource. At most24temporary descriptors;8admitted frozen descriptors and
receipts. Existing quality Slider may mount for a lossy companion; Radix costs remain inherited.
Menu submitExport still captures only actions locally. Each file retains native sequential
capture/encode costs; bytecap is not a memorylimit. Typed submission fixtures/readers remain deferred.

## Package source review and integration

F's independent Sol review found no actionable source issue across its complete diff and native
dependencies. Manual capture and retention accounting agreed. Writer/reviewer returned ownership;
root committed the isolated package as a35d46c9 and serially integrated it as ba550c8fa. Recovery
manuals now describe Stop, retained unattempted choices and unconfirmed outcomes. No runtime
qualification is claimed; all deferred acceptance and readers remain open.

C's independent Sol review found no concrete actionable issue. Routing and prices were recorded
before import; the isolated fec962f3 package integrated as b32d3cb78. No runtime/type claim.
E's complete independent review found no product issue but added missing ExportDialog capture
accounting: submit gains two net outer bindings; reset reads two locals and companion change seven.
B's review found no product issue and confirmed known fixture debt: Ungroup origin/panel fixtures
need the complete default filterKey/attribute during authorized closeout. Preserve the required
production field and focus assertions; do not weaken them or edit tests during deferral.

### B — Exact layer filter implementation price

Thirteen files returned; one four-enum state and complete scalar key, no new application ref,
effect, observation or timer. Four Selects inherit four states,28refs,fourIDs,eight effects/Radix.
Mask/Ungroup origins and inline rename focus receive the key; raw punctuation query still refuses
drag as before. Satellite options capture value/onChange plus their table. Layers parent local/
including-helper captures: facet change4/4, projection4/5, clear7/8, mask-retire1/2, rename-layout7/10,
rename capture7/8 and arm4/5, mount2/3. Model predicate costs add constant work per visitedlayer;
native traversal/resources remain. Label chips wrap inside the expanded disclosure.

### G — Checkpoint lifecycle implementation price

Eight files returned. Native deletion racing after an update's preliminary read can classify corrupt,
not missing; this never grants replacement. Explicit replacement requires an idle physical writer
and consumes intent even on failure/unconfirmed settlement. It cannot queue behind occupied work or
silently retry. Three new refs include missing owner and two confirmation-focus owners.
One scheduler state, five callbacks and one layout are added; no new observations/listeners/timers/
native resources/schema. Existing state gains scalar deletion facts/captureowner. Workspace writer
still captures14, replacement locator2, click1, settings forwarding3; Jobs refresh2/confirm1;
scheduler ordinary request9/replacement11. Native absence read/delete/hash/create costs remain;
100record/48journal caps and deferred scheduling acceptance stay.

### D — Collection append implementation and scope correction

> **DEVIATION (implementation, 2026-10-03):** lifetime "never Cloud-enabled" provenance is not
> available. projectSyncSidecars.clearConsents removes sidecars and installRemoteProjectLocalOnlyV1
> removes sync metadata while creating a fresh incarnation. Root accepts current local eligibility:
> no sync metadata and no matching project-sync sidecar at the guarded transaction, with copy
> "no recorded Cloud backup history." This replaces the lifetime claim above. It grants no upload,
> Cloud opt-in, provider sharing or historical proof, and adds no persistence ledger.

Eight product files returned frozen. The resident dialog owns a separately loaded optional body.
Exact destination membership is captured along with selected IDs; strict uncertain-write recovery
temporarily retains inserted references/versions/thumbnails/handles, then releases them for scalar
terminal evidence. No write retry. Recovery may call isSameEntry once per copied handle.
Source/destination incarnations, selected membership and destination membership are transaction-bound.

Resident2states/3refs/project lifecycle; optional2states/4refs/ID/layout. Attempt owns3store
subscriptions and pagehide/visibilitychange listeners, all retired on departure/close/unmount.
O(selected)request/evidence, O(project count)choices, O(destination members)IDs; shown choices may
survive through settlement. Existing getAll/clones/native rows/incarnation sidecars/tile locks/
metadata validation and strictreads remain real costs;4MiB is perproject, not aggregate memory.
No pixel/Blob/URL/worker/schema/ledger/History allocation. Captures: ProjectDetail launch9/mount4/
dialognotify14; DBadapter7/nested6/projection2; storeaction4/cache4; hookbegin17/choose7/submit9/
Open9; optionalfocus4. Existing organization routing applies. Pending DB/Cloud/concurrency/quota/
uncertain/cache/reservation/focus/tile-retention/offline and public-store/toolbar fixture debt remain.

### H — Saved open question implementation

Six product files returned frozen. The native controller lacks a separate refresh-in-progress
signal and retains older operation failure text after successful refresh. The bridge recognizes a
new ready inventory and native selection-array invalidation as current read evidence; this coupling
is explicit reader debt. Existing AskExperience focuses a general heading; parent layout refines the
same gesture to exact visible inspection/chooser with focus/composition checks.

Two states,four refs,five declared layouts,two callbacks,oneID; chooser registration is conditional
and selected bridge reuses the observed snapshot. No new subscription/observer/listener/frame/timer/
controller/read/pixel/Blob/URL/worker. At most3descriptors≤240characters and scalar project identity;
one existing snapshot pointer remains until retirement, no inventorycopy. Host invocation7,
forward1,mount4; Context chooser4/projection12/destinationlookup1; satellite chooser4/lifetime3/
projection8/currentness4/inspection7/registration2/focus3/open5. Hidden Context lifetime stays.
Pending repeated read-failure/recovery, exact navigation/focus/drafts and Context/controller readers
remain; source review is underway.

B integrated from229020e5 as b38121105; E from5c25f629 as dbfb424dc. Their product source reviews
are complete with the known deferred fixture debt above. Root updated Layers, adjustments and
export manuals to describe exact criteria, retained color reuse and per-file format settings.

## Material source-review corrections

- D: an equivalent cache clone can let native append succeed while the cache-publication guard
  skips it. Ordinary Library reopening does not hydrate that cache. Add explicit Refresh Library
  and exact recheck using existing hydration under the owned reservation; never repeat append.
  The lifetime-Cloud admission mismatch is resolved by the current-record deviation above.
  Review also identified a flattened all-reference collision set/source index and four native
  full-row transactions per ordinary first attempt; price or reduce those projections explicitly.
- H: clearing an unrelated Context failure after a failed refresh can wrongly make retained
  inventory actionable. Latch unavailability for that inventory until a new ready inventory
  appears; unrelated prepare/cancel failure text cannot prove recovery. Keep the correction inside
  the owned satellite and record hidden projection/host-update costs over at most24records.
- G: exact-checkpoint deletion exposes an inherited unchanged-digest update that returns success
  from a preliminary read without a transaction. Root expands G ownership only to
  lib/automation/project/jobs/database.ts updateInteractiveRunCheckpoint: unchanged candidates
  must recheck the current pair/digest transactionally, return missing for both absent and retain
  corrupt for partial/invalid pairs. No schema, limits, parser, authority or unrelated DB changes.
  Preserve no-op job metadata semantics. Also retain an ordinary pending update marker when newer
  safe progress arrives during explicit replacement; dispatch it only after confirmed locator
  installation, discard on failed/uncertain/retired replacement. Never let it recreate storage.
  Record deletion-triggered full Jobs getAll/decode/sort/cache work;100checkpoint cap does not
  bound the full Jobs inventory. All correction acceptance remains deferred.

### A — Straight paint implementation price

Seven files returned frozen. Native command lookup follows synchronous store notifications;
observer captures a candidate and settlement validates the returned witness against exact current
document/top command. Participating paint focuses canvas after native inline-text settlement,
then rechecks context/settings. Local blur/key-release hides preview; actual source/tab/presentation
departure retires owner. Pointer leave/settings focus preserves the anchor. Out-of-document
endpoints retire. Full-backup fallback retains native publication semantics without added pixel
equality capture. Arbitrary segment placement remains mouse/pen only, explicitly unqualified for
keyboard equivalence.

Satellite1state/2refs/2layouts/7callbacks/1memo, at most2scopedstore observations while anchor or
candidate exists, scalar geometry/ownership and weak native identities. No global listener/DOM
observer/timer/frame/pixel/URL/storage/GPU addition. Canvas intake11locals through3ports,
overlay4, blur/key-up1each, captureloss2(+1). beginPaint8(+1), continue6 unchanged, finish12(+1),
cancel4. Existing dispatch adds pointerdown3, move/end/touchcancel/cursorclear1each, keyboard2.
Native coverage/scratch/backup/symmetry/tilepairs or fullfallback remain. Eager bytes unmeasured;
browser hide/return without a local blur stays explicit acceptance. Review pending.

A's independent Astra review returned five concrete corrections before integration:
preflight both native segment endpoints with nullable transforms/bounds before allocation;
include settled foreground color in post-focus freshness; retire on actual window/page departure;
exclude existing transient checkpoint comparison; suppress stale preview during Space-pan.
Root admits three owner-scoped departure listeners (window blur/pagehide, document visibilitychange)
or reuse of equivalent existing native lifecycle forwarding. Remove them on retirement; no polling.
This replaces the estimated zero-listener allowance because sampling current focus cannot detect
away-and-back. Existing keyboard dispatch may forward preview hiding before its default-prevented
return without changing keyboard mutation authority; retain text/IME gates. No paint math changes.
Also avoid unchanged hidden-preview state updates and record native DOM geometry reads.

H's correction latches unavailable retained inventory until a newly published ready inventory.
Independent focused Sol readback cleared the reported issue across refresh, prepare, capture and
cancel transitions. The guard adds no hook/ref/capture/resource or traversal. Hidden projection
still visits up to24native records, emits at most3descriptors, allocates a bridge and publishes host
state on each observed snapshot/form change; cleanup also queues conditional host clearing.
React batching/render cost remains unmeasured. Preserve this controller-identity/read-evidence
coupling and its repeated-failure/StrictMode acceptance debt.

H integrated from1be921f8 as f3601f367 after focused correction readback. Its manual now explains
the selected-project questions, exact inspection and separate drafting/resolution.

D's correction adds explicit guarded hydration and exact storage/cache recheck, preserving
reserved ownership and separate Open Project. The existing hydrate action gains optional guards:
same live owner/reservation, unchanged project/recent cache owners and deletion revision; refusal
or failure leaves previous hydration presentation intact. Ordinary hydration remains unchanged.
The planner now streams whole-Library collision inspection against requested IDs and indexes only
selected source members. Optional refs4→5; guarded hydration holds two temporary weak cache owners.
No new observer/listener/timer/native resource. Four full-row transactions on ordinary first append
plus one exact destination read; every destination choice adds identity transaction+exact read.
Uncertain append/Open each add one exact read. Refresh reads projects/recentassets/pendingcleanup,
then exact destination; nonblocking native tile maintenance remains. Focused source readback pending.

G's correction transactionally validates same-digest updates with zero puts, preserving current job
metadata. Both absent now means missing, superseding the earlier corrupt-race deviation; partial/
invalid stays corrupt. Full parse hashes asynchronously and IDB lacks keepalive, so successful
transactional paths synchronously compare canonical content against the validated preliminary
snapshot. Changed-digest validation can classify refusal but cannot write or succeed.
Same-digest success adds one transaction/two gets (total2transactions/4gets/0puts); advancing stays
2transactions/4gets/2puts. Two added bounded canonical serializations use existing depth6/nodes512/
string16384/UTF8 48KiB limits; changed-digest race adds one full validation. DB closure adds4captures.
Scheduler reuses ordinary pending metadata for newer sameowner requests during replacement and only
updates after confirmed success; failure/uncertain/retirement discards it. No added hooks/lifetimes.
Deletion refresh reads/decodes/sorts the complete Jobs inventory and triggers existing section/
summary/provenance/receipt/history presentation.100checkpoints does not bound that cost. Focused
readback and all runtime acceptance remain pending.

### Correction readbacks and final source prices

D and G returned writer ownership and passed independent focused source readback, with no remaining
concrete product finding in the reviewed corrections. All runtime acceptance remains deferred.
D's final optional body owns five refs; its focus layout reads five local bindings. Open Project now
reads ten external bindings, Refresh Library nine, and its nested hydration guard three. The exact
visibility witness costs O(K × (Ds + Dc)) plus project lookup for K inserted IDs and stored/cached
destination lengths Ds/Dc. Each refresh/Open attempt pays that cost. Hydration's three inventory
reads include two whole-project-store getAll reads plus recent assets, and load/publication sorting
and copies can occur before guarded publication is refused. Native tile maintenance inventories
snapshots, reconciles records and may drain up to1000 fenced deletions after publication. It is
nonblocking and outlives presentation; a cache refresh result does not claim maintenance completion.
These actual costs supersede D's earlier four-ref and Open9 estimates.

G's readback confirms same-digest proof uses the current transactional pair and zero puts, including
preserving valid concurrent job metadata. The added readwrite transaction locks both stores even for
a no-op, so overlapping transaction contention is an additional cost. Newer ordinary requests wake
only after replacement installs its exact locator and confirms the journal prefix. Failure,
uncertainty or retirement discards that owner's pending request; no automatic recreation is added.

A's five corrections are frozen for focused readback. Actual ownership adds three scoped departure
listeners and one departure callback per owner, plus one satellite ref port. Its state/ref/store
observation counts stay fixed; no timer/frame/pixel buffer is added. ownerMatches performs at most
one getClientRects read per eligible hover/Shift/store/publication/settlement validation; preparation
can validate twice when replacing an old owner. Departure and leave read no geometry, Space-held
hover bypasses validation, and unchanged hidden previews reuse their state identity. This supersedes
the original zero-global-listener estimate. Pointer-only placement, full-backup no-op proof and GPU
rollback limitations remain acceptance debt; no stronger runtime claim follows from source review.

## Serial integration ledger

| Package | Isolated commit | Integration commit |
| --- | --- | --- |
| A · Straight native paint | bce4e632 | 82a9f240c |
| B · Exact layer criteria | 229020e5 | b38121105 |
| C · Retained effect colors | fec962f3 | b32d3cb78 |
| D · Existing local collection | b1903f4d | 97c4e6c95 |
| E · Export format sets | 5c25f629 | dbfb424dc |
| F · Recovery batch control | a35d46c9 | ba550c8fa |
| G · Exact checkpoint lifecycle | e410086e | d689b7435 |
| H · Saved Ask questions | 1be921f8 | f3601f367 |

Each writer returned frozen ownership before root committed and serially imported its exact file
set. CanvasView's A/F changes merged into separate native paint and recovery seams; root inspected
the combined diff. The root owns four-consumer effect-color optional routing, ADR0068 prices and
all manuals/PLAN/architecture/change records. No package changed approved byte caps or native pixel
algorithms. D's current-record Cloud eligibility is an explicit accepted deviation.

All eight complete package reviews and A/D/G/H focused readbacks are source-only. Combined frozen
review follows; it does not satisfy type/runtime/native/browser/a11y/persistence/emitted/offline
acceptance. Preserve the known Ungroup fixture filterKey debt and other package reader expectations
for the owner's closeout. Tests and new test material remain deferred; published main is unchanged.

### A focused correction readback

Independent Astra readback cleared all five concrete findings on the frozen seven-file package.
Final Canvas intake reads13locals through4ports, replacing11/3 before checkpoint and Space guards;
the keyboard handler also captures spacePressedRef. These prices supersede the earlier estimates.
The full package is449added/21removed lines including new modules. The writer's35net correction
delta is a report only, not independently reconstructed without a pre-correction snapshot.
All typing, browser, native Undo/resource, geometry and emitted/offline acceptance remains pending.

## Combined source receipt

Frozen tree: `4ed633ed14caccdb227d0f3d008ef181bcb7a622`, compared with
`f65a809b6925077fd5fec7a35cd142fd819a1a35`. Independent normal/default GPT-6 Astra reviewed native
editing, storage, authority, shared Canvas integration and four-consumer optional routing. It found
no concrete actionable issue. Independent normal/default GPT-6.1 Sol reviewed the eight workflows,
copy, documentation, UX ownership and recorded costs. It found no actionable product issue and one
P3 manual overstatement: when layer type/state criteria are active, empty-state prose is general,
not query/label-specific. Root inspected layerListEmptyState and its caller, corrected that paragraph,
and kept product source frozen. No additional material source-cost omission was found.

All isolated writers and reviewers returned ownership. The eight isolated trees were clean after
their exact commits; the integration tree was clean at the shared review. Only source/Git operations
and documentation work ran. Leaf routing explicitly used service_tier="default" with Sol or Astra;
no priority, Luna, Terra, recursive agent or global setting change was used. Temporary reports live
under /private/tmp/photo-editor-ux265; the decisions and evidence are retained in this receipt.

No test, quick check, type/lint/docs/whitespace check, build, browser/app run, automated scanner,
dependency install, new test material or landing gate was run or created. Native race behavior,
Undo/pixels/GPU rollback, persistence/export, focus/IME/screen readers, performance and emitted/offline
budgets remain unqualified. Preserve all UX255–UX265 acceptance and reader debt, including the
required Ungroup filterKey fixtures. At the next authorized closeout, freeze the combined tree and
run the shared gate; live-provider and publication evidence stay separate.

This package batch is complete locally after source review. It does not end the broader improvement
round or authorize main integration. The heartbeat remains active, with the owner's testing deferral
and normal/default Sol/Astra routes unchanged. Primary main remains at the last qualified
`94eb32eaf2e58707d911c5d3901d878ed872cf7e`; no fetch, push or deployment occurred.
