# UX252 — Workflow Continuity Across the Editor

## Read first and status

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, UX251 and the relevant earlier
subsystem specs. Baseline is `a0b5df45cd41e22953be5f288e2687fe4931c419` in the attached
agent-engine-ux checkout. The qualified main stays `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.
This is a local implementation round under the continuing owner request; UX251 and all earlier
unqualified work and reader debt remain intact.

**Current status:** all seven packages implemented, independently source-reviewed and imported
locally. Product freeze `63390bd8d011e039134fd43c5c549d6cf14f5c5f` contains 43 products +2613/-355.
Combined source and records reviews are clear at `cd9216d4e2d165401a7bca3b76b9fbf8b787b929`.
No executable qualification or publication.

Owner instructions override per-commit verification: no tests, quick/type/lint/docs/whitespace
checks, scanners, builds, browser/smoke runs, dependency installs, new test material or landing gates
until the owner authorizes the end. Source inspection and independent review are the available
method. Git mutations disable hooks. No main integration, fetch, push or deployment.

Only GPT-6.1 Sol and GPT-6 Astra routes are used, with Fast/priority configured. Configuration was
read before dispatch; it does not constitute per-request telemetry. Root inspected clean primary
main and integration, current records and active processes; no matching Photo Editor execution job
was observed. Reuse clean isolated checkouts, preserve prior branches and unrelated worktrees.

## Coordination and discovery ownership

Root owns the integration checkout, contracts/index, PLAN, manuals, Unreleased, ADR pricing and Git.
Each implementation package gets one sole whole-checkout writer with exact non-overlapping products.
Writers must explicitly return that whole checkout. Root integrates serially after a proportionate
independent review; one combined source review follows the frozen set. This is not the landing gate.

Seven independent read-only discovery lanes cover:

- Layers selection and bulk edit workflows.
- Export/save workflow continuity, complementary to UX250 and UX251.
- Library/Hub organization, excluding document Open already handled in UX251.
- Durable-job target outcomes and recovery clarity.
- Ask conversation/context activity and recovery.
- Viewport/selection/transform tool feedback, excluding prior effect/Crop mechanics.
- Command Palette, menus, preferences and help navigation.

Discovery must provide concrete source chronology and a complete user workflow, exact ownership,
native dependencies, cost and existing-reader debt. An unsupported or cosmetic-only idea is declined.
No writer is admitted until its evidence-backed package appears below. A changed factual premise
requires a dated deviation here; unchanged plans need no repeated approval cycle.

## Shared invariants and deferred acceptance

Preserve exact pixels, GIMP/GEGL algorithms, reversible native commands, document/session identity,
resource ownership and accounting, accessibility and user focus, consent and Stop revocation,
provider/client-only boundaries, Cloud opt-in and all fixed bundle limits. No new generic execution
or command authority, schema/backend or automatic retry is implied. Small new UI belongs with its
existing residency; new costly optional work remains on-demand. Price protected-file seams in ADR0068
before import using honest manual source counts, with formal measurement explicitly deferred.

At the authorized end, perform all recorded reader migrations without weakening existing assertions,
then run the repository's one shared gate on the combined frozen tree: install, type/lint/unit/build,
both browser suites, automation/artifact/docs/UI/import/bundle checks and the recorded native smoke
paths. Hosted acceptance applies only if a package actually changes that boundary. Preserve inherited
UX251 and UX244–250 debt separately. Source clearance cannot establish runtime, typing, emitted fit,
GPU/persistence behavior, native accessibility, durability or publication.

Every implementation/review return includes outcome, exact paths/symbol evidence, changes and costs,
source commands used, all unrun acceptance and unknowns. Only root closes PLAN with a warning status
for an unqualified local checkpoint. The broader heartbeat remains active until the owner says stop.

## A. Durable Target Results review

Evidence: jobs coordinator marks an after-dispatch target uncertain (`coordinator.ts:1012`), while
`database.ts:1693` retains exact item evidence but clears activeOrdinal. Jobs view-model recovery
copy cannot name the target; CSV is the only per-target handoff, and Pixel Checks requires processed
> 0. A first-target interruption asks users to inspect the project without identifying the photograph.

Deliver a reachable readonly Target Results review for ordinary batches and a consistent CSV handoff.
Add one readonly IndexedDB transaction across jobs/items returning available/missing/corrupt-job/
unsupported. Project only compact captured name, ordinal, state/reason/download-request count and
explicit missing/corrupt/mismatched evidence; match job ID, ordinal, attachment and document ref before
naming an outcome. Unavailable evidence never implies pending/skipped/success. Keep serializers'
formula neutralization and requested-download honesty. Direct CSV stays direct and uses the same
snapshot reader with originating visit/job/request ownership; departure must retire late downloads.

Review opens explicitly even with zero processed targets, provides All/Needs Review with stable
ordinals and at most fifty rendered rows/page. A changed durable updatedAt marks a captured snapshot
stale; explicit Refresh replaces it. Never poll/reread on each progress event. Own reads by exact
job/request/open/mount lifetime; close releases compact metadata. Keep Resume, Cancel, Open Project,
uncertainty/leases/Stop/consent/native admission unchanged. No target retry/skip/mark-safe authority,
source/file/provider access, schema/backfill, pixels/critic payload/recipe/output-byte retention.

Sole products: `src/lib/automation/project/jobs/database.ts`, new sibling
`targetResultsSnapshot.ts`; `src/ui/automation/jobs/AutomationJobsDialog.tsx`, existing
`automationJobTargetResults.ts`, new siblings `AutomationJobTargetResultsPanel.tsx`,
`useAutomationJobTargetResults.ts`, `automationJobTargetResultsCopy.ts`. Reuse current lazy Jobs graph.
Metadata projection is bounded by existing 10,000-target ceiling; price actual retained arrays,
transactions, hooks and closure bindings. No new polling/timer/listener or hydration scan.

Deferred: database ledger/corruption/lease/uncertain export readers, target CSV order/reason/formula
readers, Jobs focus/source and automation-jobs.home-library direct-CSV readers, CR8 and UX120–129
refresh ownership. Preserve UX244 copy and UX251 append-feedback debt. Root updates automation-recipes
Jobs recovery/reports guidance. Rollback is product removal, with no durable repair/backfill.

## B. Ask request revision and explicit navigation

Evidence: Host.recordSubmission (baseline289) records accepted/queued words then clears its matching
composer, while AskConversation46 renders requests read-only. AskExperience171 intentionally keeps
its scrollable body/read position but offers no latest-request destination. The manual says send or
clear unsent words before ingress, but AskComposer33 lacks an explicit Clear action.

Deliver find request → Use as Draft → revise → explicitly Send. Show stable session request ordinals
and exact text; use only captured wording, never historical authority/context/resources. Reuse refuses
any nonempty composer with an accessible explanation. Stage through a host-owned callback, capture
current input context as fresh typing does, and synchronously mark occupation using askWorkspaceDraft.
The existing checkingRef blocks reuse while asynchronous initial source admission is pending, so older
same-word completion cannot clear a newly reused draft. An already pending palette ingress takes
precedence. Ordinary typing remains available. Live guards must agree with visible disabled reasons.

Add a mounted Clear Unsent Words control, unavailable when empty/IME, explicit gesture returns to the
same textarea while focus ownership holds. Clearing does not cancel admitted input or discard pending
ingress. Latest Request navigates only by explicit gesture in the existing Conversation container to
a meaningful request destination. Append/completion/context/activity returns retain scroll and focus.
Preserve Show Me/Change Direction/Reply, stale-context/source eligibility and Use on Current Draft.
No onInput/provider/Keep/Stop/context install/resource cleanup may run from draft or navigation controls.

Sole products in `src/ui/automation/agentRun/creative/partner/`: AskConversation.tsx, AskComposer.tsx,
AskExperience.tsx, askCopy.ts, askPresentationTypes.ts and host/CreativePartnerWorkspaceHost.tsx.
No new store/schema/dependency/timer/global listener. Reuse message/draft/textarea/composition state;
linear retained-message rendering and one request action per user entry. Report actual props/captures
and any new ref/hook cost. Root owns ask.md, changelog and records. Deferred existing readers:
AskConversation/Composer/Experience/Host suites and cp-host-context-actions browser case, preserving
exact words, clause withdrawal, textarea/caret/IME, source admission, ingress and scroll continuity.
No test material now; possible prop adapters and native focus/speech/layout remain unqualified.

## C. Owned zoom entry in both editor surfaces

Evidence: ToolOptionsBar1686 applies each onChange immediately, so typing the first digit of 125
clamps it to 2% and replaces controlled input before remaining digits; its tooltip promises Enter.
CanvasViewBar172 creates a draft on focus, then blur reapplies old zoom after wheel or Zoom-tool
navigation changed the view without blurring. Neither should overwrite the user's later navigation.

Sole products: `src/ui/layout/ToolOptionsBar.tsx`, `src/ui/canvas/overlay/CanvasViewBar.tsx`, new
`src/ui/hooks/useViewportZoomDraft.ts` and sibling `viewportZoomDraftCopy.ts`. Shared lifecycle only:
focus selects text without creating a draft; first edit captures exact element, doc ID/replacement
epoch/live numeric zoom and parser. Buffer until Enter/blur; exact active edited record only. A narrow
synchronous store observer permanently retires on document/epoch or numeric zoom change, including
away-and-back; pan-only changes remain valid. Disabled/unmount/retired blur never invoke native zoom.
Enter applies once through existing fence then blurs; Escape cancels/consumes/blurs; native text Undo
and focus stay. No automatic retry or focus transfer on external navigation. Local feedback explains
retired/refused input without claiming success from a void mutation; inspect actual native post-state.

Preserve parser differences: Tool Options finite valueAsNumber/100 allows fractional percentages;
Canvas uses parseZoomPercentInput whole-percent rounding/clamping. No viewportSlice/math/pan/keymap/
steppers/Fit/ActualSize/History/native admission changes. At most two mounted input records and
subscriptions; no timer/global keyboard listener/persistence/resource. Report actual captures/hooks.
ToolOptionsBar is not one of ADR0068's seven protected files; price this seam in the spec without
claiming an unnecessary protected-file exception. Root updates canvas-and-view guidance.

Deferred readers: ToolOptionsBar immediate change→settlement expectations preserving clamp/external
updates; CanvasViewBar HTML baselines; CanvasView.viewChrome control/overflow/coarse-seat contracts;
viewportZoom math; existing vector-io and screenshots fill+Enter paths. No material now; native number
input/IME/blur/zoom navigation, source refusal, speech, layout and emitted cost remain unqualified.

## D. Prepared layered export review

Evidence: existing ORA/flattened ORA/PSD actions in useDocumentIO2539/2579/2614 capture source before
codec-loading awaits without Save's native edit/tab/transition fence. ORA reads/encodes layers over
awaits then composites from current resources. Codec loss warnings appear only after download, while
Recents/notification errors can relabel an already requested file as failed.

Deliver one consistent prepared artifact followed by explicit review/download. Keep the three action
keys/IDs/manual-only parity and external confirmation. Add optional second options.reviewPrepared
callback returning download/discard and typed terminal metadata. Omitted callback retains direct
caller delivery. No public Blob/artifact registry/download token. Reserve one native attempt before
await, refuse active effect/raster/deferred edits and tab work, acquire existing tab-busy+transition,
and bind doc object/tab/compositor through import/readback/encode. Preserve codec math/filename/limits.
Release every owned fence even after observer failures; failed cleanup cannot publish a ready review.
Preparation returns only immutable Blob + compact details into the review wait, no source session or
readback buffers. Callback receives captured doc name/id/revision, mode, filename/dimensions/bytes,
fidelity and complete warnings; rejection/retired UI/discard requests no download.

Named Layered Export dialog: editable name, Prepare Export, preparation status, frozen ready settings,
captured source/size/fidelity/full scrollable warnings, Download Export/Prepare Again/Cancel/Done and
retained failures. Prepare Again retires old review before fresh capture. Source edits after preparing
do not change held bytes. Exact UI attempt/open/mode/mount lifetime; close/unmount resolves discard,
never late download/reopen/overwrite. Ordinary Dialog focus and coarse targets. Latch browser request
before downloadBlob: prior failure=not requested; request throw=unconfirmed; returned request stays
requested despite Recents/toast failure. Retry never automatically downloads or reuses unconfirmed bytes.

Sole products: useDocumentIO.ts and layeredExportCopy.ts in canvas/hooks; CanvasActionsContext.tsx;
new `src/lib/project/layeredExportWorkflow.ts` lightweight contracts/cap; MenuBar.tsx; three requiresInput
flags only in `src/lib/automation/recipe/editorCommandCatalogPin.ts`; new dialog products
LayeredExportDialog.tsx, useLayeredExportWorkflow.ts, layeredExportCopy.ts in ui/dialogs. MenuBar is
D-owned before Command Palette implementation can begin. The palette lane must inherit D's MenuBar
integration; no concurrent MenuBar writers. Other packages have disjoint products.

Own dynamic import/mount latch, outside idle-prefetched menuBarDialogs. Preserve menu labels/IDs,
sideEffect external, confirmations and manual-only parity; set three opensDialog/requiresInput flags.
No new command or parity promotion. One native attempt, one held Blob, one UI attempt. Reviewed artifact
cap 512 MiB matches existing PSD ceiling and intentionally adds a reviewed-ORA cap; direct callers keep
codec limits. PSD512MiB output/1GiB working cap unchanged. No added pixels/preview/worker/upload/storage/
handles/permissions. Report held bytes and actual MenuBar/native closures for ADR0068 before import.

Deferred: vector-io PSD direct-download expectation gains prepare/review/download while retaining byte
oracle; menuTreePin and three catalog input flags, typed action mocks, source/lazy exports and UX232
unavailable sentence. Native held-import/between-layer/replacement/contextloss/activeedit/cleanupthrow,
reviewteardown, sourceafterprepare, cap, requestuncertainty and notificationfailures await end gate.
Root updates saving-and-export/interchange docs, architecture, Unreleased. Rollback removes native/dialog
supplement and returns three routes/flags together; no schema/backfill.

## E. Library document working set

Evidence: Project Detail exposes per-tile actions, filtered Cull/Export and whole-project Remove
Rejects, but no explicit chosen set retained across sorting and filtering. Native rating/flag/removal
already return changed/no-op/missing results; libraryStore discards them and reject removal treats
every resolved call as removed. Deliver Select Documents, accessible tile checkboxes, Select Shown,
Clear, total/hidden counts and explicit Reveal Hidden. Selection is project-scoped ref IDs, survives
sorting/filtering and never adds later imports implicitly. Selected actions always include hidden
selected entries and capture current IDs/names/source kinds before work.

Cull Selected uses current sorted order and the existing cull path. Export Selected captures refs
through existing project export/download sequence. Set/Clear Rating and Pick/Reject/Clear Flag use
native mutations. Remove Selected confirms exact targets and honestly distinguishes deletion of
stored snapshot bytes from detaching device-file references. Successful metadata work retains the
chosen set; absent/removed IDs drop and failed targets remain useful for explicit retry.

Sole products: ProjectDetail.tsx, projectDetailCopy.ts, ProjectRejectRemovalResultDialog.tsx and new
useProjectDocumentSelection.ts, ProjectDocumentSelectionToolbar.tsx,
ProjectDocumentSelectionResults.tsx, projectDocumentBatch.ts in src/ui/projects; libraryStore.ts.
Root owns documentation/Git. Return existing results from three store actions after existing publish.
Adapt Remove Rejects locally to resolve only proven changed; no mutation of the shared removal helper.
No DB/CullMode/Canvas/native IO/batch-export/codec/hosted/catalog ownership.

One synchronous request latch joins existing document work. Sequential metadata/removal batch,
captured project and target IDs, membership reread before each mutation. Departure retires presentation
and prevents the next entry after the admitted mutation settles; no rollback of completed work.
Changed means confirmed commit, no-op may mean already absent, missing stops the remainder, rejection
means unconfirmed rather than untouched. Retry only original failed IDs still available, never expand
to the new selection. Existing export executor has no Stop: closing is not cancellation or proof of
disk arrival. Preserve per-document permission requests, denial, filenames and download sequencing.
IDs-only native mutations remain best effort against same-ID replacement between UI check and native
transaction; this package does not claim incarnation fencing or widen persistence authority.

One local ID set plus bounded request/result metadata; no pixel copy, durable selection, Cloud consent,
new subscription/timer/observer/schema. Full-project archive and automation scope remain unchanged.
Report actual props/captures in this spec. Deferred readers: Detail visible Cull/filter/ingest pins,
rename/notes/project departure interactions; libraryStore missing/no-op results; reject-removal result
model and ProjectPanel/CullMode mock adapters; filtered export/archive. Preserve UX229 debt separately.
Root updates project-hub and saving-and-export. Rollback has no schema/backfill; completed native
mutations remain completed. No tests or new test material during this round.

## F. Keyboard layer destinations

Evidence: existing keyboard reorder actions stay among siblings; row drag is the only reparenting
route and Ungroup destroys the group. Deliver a panel-local Move Layer/Move Selected Layers dialog
with full destination paths/ordinals and Above/Below/Inside Group options. Browsing is inert. Selected
groups carry their children through native structural normalization. Put the opener outside the seven
existing footer controls. Keep the filtered reorder refusal; never clear filters automatically.

Sole products: src/ui/panels/LayersPanel.tsx and new sibling LayerMoveDialog.tsx,
layerMoveCopy.ts and layerMoveWorkflow.ts. Use existing reorderLayer exactly once; native/helper
files remain unchanged. Root owns manuals/spec/Git. Preserve UX248 row-action focus ownership,
UX197 rename, UX227 mixed locks, range anchor, clipping repair, collapsed-group expansion and Undo.

Opening captures exact document object/revision/replacement epoch, active layer/edit target and
ordered selection. Extend the existing confirmation store subscription to permanently retire on
context changes, including away/back. Filter-change handlers retire before changing local filters;
dismiss/unmount releases owner. No selection, active-layer or History mutation while browsing.
Final confirmation rechecks live context and consumes owner synchronously before dispatch.

Project once on confirmation using operationLayerIdsForRequestedLayer and reorderLayerSet; no full
projection per destination option. Invalid self/descendant/nongroup-Inside destinations refuse.
Projection equal to source is no-op. Publication proof compares ordered structural metadata (IDs,
types, parents, collapse, clipping and adjustment scope), expected active/normalized post-selection,
same ID/epoch and revision +1. commandPublishedForDocument must resolve the exact newest fresh native
Reorder layer command: fresh against both prior stacks, sole new command, empty redo, retained undo
prefix identity-equal to a suffix of prior undo (ordinary trimming permitted).

Proven publication means applied; an outward throw with proof means applied despite an additional
update failure, not necessarily notification-only. Exact unchanged source/history/context means not
applied. Other changed state is uncertain and offers inspection without automatic retry. Native
executeCommand already recovers some subscriber throws; do not claim to diagnose those. Existing
pure projection allocates arrays/model wrappers without copying pixels or acquiring resources.
One admission owner and existing observer; price dialog state/captures after implementation. No new
native API, schema, provider/external authority, listener or timer.

Deferred readers: seven footer controls/row width, third filtered refusal control count, set-aware
reorder and group drop, selection normalization/clipping/Undo, context departure and ambiguous native
publication. Root updates Layers Reordering and Nesting (replace drag-only guidance) and corrects
the existing color-label single-target description to match includeSelection behavior. No test
material now and no claim of native accessibility or visual qualification.

## G. Command Palette search continuity (after D MenuBar integration)

Evidence: asynchronous alias loading rebuilds the corpus and resets activeIndex to the first runnable
match, changing the intended command before Enter. Missing groups fall back to All and closing loses
query/group/page/inspection. Preserve semantic command identity through corpus refresh, disabled-row
inspection and sixty-row paging. User typing, clearing, choosing a suggested query or group are new
intents and retain intentional reset. A page gesture selects its first inspectable row; a corpus
refresh reconciles the selected ID and page together before activation. Missing selections announce
their disappearance and require explicit navigation before another command can run. Missing groups
remain an empty exact scope with an explicit Show All route, never implicit broadening.

Deliver optional Resume Previous Search on ordinary reopening; normal home/autofocus stays. Capture
only eligible query/group/page/ordinary command ID on close/dispatch. Resume re-evaluates fresh commands,
restores exact scope and surviving identity, focuses search and dispatches nothing. Forget clears the
snapshot and returns focus before its button leaves. Keep one parent ref, no persistence; query cap
2,048 UTF-16 units for retention only, longer searches work and are not silently truncated. Synthetic
Ask offers retain no executable synthetic ID; resumed text regenerates the current offer and consent.

Sole products: src/ui/layout/CommandPalette.tsx, new sibling commandPaletteNavigation.ts;
src/lib/command/commandPalette.ts, commandPaletteCopy.ts and new commandPaletteSearchSnapshot.ts
(shared type-only contract); minimal parent snapshot bridge in MenuBar.tsx. D exclusively owns MenuBar
first. Start G only after D returns and root imports it, then prepare G's isolated checkout from that
combined head. Do not rewrite D's export wiring. Root owns ADR/manual/spec/Git.

No ranking/alias/IDs/catalog/command predicates/actions/dispatch/favorites/MRU changes. Preserve IME,
combobox/listbox, arrow wrapping, modified Home/End, disabled-row inspection, UX204 visibility and
existing polite announcement region. Derive current identity/page synchronously, without an effect
gap that binds an old row index to a new command. Resume/Forget wrap with existing coarse target
rules; full query remains accessible. One bounded scalar snapshot, one O(n) identity lookup per
refreshed scope, no second corpus, timers, provider, storage or dependency. Price MenuBar closure
and local state costs in ADR0068 before import.

Deferred readers: intentional query/group resets, pages/arrows/disabled sixty-row active descendant,
missing group behavior, announcements and focus, synthetic Ask and delayed aliases, MenuBar corpus and
lazy boundary. Root updates shortcuts-and-command-palette, architecture and Unreleased. No new test
material; native focus/speech/responsive behavior, runtime races and emitted cost remain unqualified.

## Implementation refinements (2026-10-03)

- A preserves valid legacy batches without batchSummary; only a present conflicting total is corrupt.
  The coherent readonly transaction checks one request AbortSignal before and between native item
  reads so a retired review stops holding up writers after its current read settles. No timer/listener.
- D uses an optional AbortSignal alongside reviewPrepared to prevent a resolved download choice from
  surviving UI retirement before its native continuation. This adds no artifact registry or authority.
- E's Detail remains mounted under Cull. One narrow synchronous subscription to the existing Library
  navigation store permanently retires departure, including away/back; mount cleanup alone is
  insufficient. This replaces Section E's no-new-subscription assumption, without a new navigation
  epoch or durable state. Implementation must price this observer.

## Imported source receipts (2026-10-03)

### A — Target Results

Seven products +643/-48 imported from 86a4314f as 8a6242f46. Independent Astra actual-source review
closed three findings: missing required IndexedDB failureMessage; a disconnected row trigger wrongly
retiring valid same-visit CSV after section reparenting; and thrown browser delivery wrongly claiming
no request. Delivery now belongs to visit/session/request/job, with DOM connection only for focus.
A local delivery latch distinguishes preparation failure from unconfirmed request; check downloads
before retrying. Review is SOURCE CLEAR, not runtime/type/persistence/accessibility qualification.

One readonly jobs/items transaction per explicit read, one job plus at most 10,000 serial exact-key
item reads; abort observed between reads. One frozen metadata array (six fields per row), names capped
at 256 and reasons at existing 1,000 CSV limit. Paging holds up to fifty row references; refresh may
hold old and replacement snapshots together and CSV temporarily holds strings. Hook has 3 refs,
4 states, 1 layout lifecycle, 10 callbacks. Region has 7 ports; parent adds 4 callbacks and a 3-input
hook call. Largest manually counted lifecycle reads 8 outer bindings, async callbacks 4 local
bindings excluding imports; DB callback reads 5. Formal/emitted measurements and large-ledger
latency remain deferred. Home-Library browser getAll observation must migrate to coherent snapshot
reads while retaining the no-hydration-read assertion. CSV six-column/evidence readers and all
inherited CR8/UX120–129/244/251 obligations remain pending.

### B — Ask request reuse

Six products +132/-16 imported from b566368e as bf671f1f1. UX actual-source review closed the empty
composer/stale occupation refusal with one Boolean selector subscription to the existing draft store.
Existing exact submitted-word cleanup and live staging guards remain. SOURCE CLEAR; native focus,
speech, textarea Undo/caret/IME, nested scrolling, keyboard and emitted acceptance are deferred.

One added Boolean state, four refs and one existing-store selector subscription; no new effect,
timer/global listener/store/schema/dependency. Composer props 10→13, Conversation 3→7, Experience
22→24; message gains optional request ordinal. Rendering/counting/lookup remain linear. Manual
closure prices: host refusal 6, reuse 4, changeDraft 3; Experience focus 1, clear 4, reuse 7, latest 3,
composition 2; Composer clear 3/composition 2; Conversation map 10 and row action 2. Three required
Composer factory adapters remain unedited: onClear, composing, onCompositionChange. Host/Experience
and cp-host-context-actions readers remain pending. Ask manual updated by root.

### C — zoom entry

Four products +251/-61 imported from eb6ba180 as eccd5ef56. Independent actual review corrected
equal-value native refusal: thrown recovery now needs changed viewport identity plus exact owner,
post-zoom and reentry evidence. Normal returned equality remains accepted. SOURCE CLEAR; native
subscriber ordering and input/IME/blur/focus/speech/layout acceptance remain deferred.

Five hook options; Tool Options wiring manually reads 3 bindings and Canvas 4. Per mounted field:
5 refs, 2 states, 2 layout effects, 1 ID, 1 synchronous subscription and at most one eleven-field
record. At most two instances. Record holds compact identifiers/numbers/text/element/parser/callback,
no document or pixels. Throw correction adds only call-local references/Boolean. Helper is eager
through CanvasViewBar; optional subsystem imports absent. Existing Tool Options immediate-update
reader must use explicit settlement; Canvas HTML/coarse/overflow/source and viewport/vector readers
are unrun. Root updated canvas-and-view; no native math, resource or admission change.

### F — keyboard layer destination candidate and correction

Four-product returned candidate is +367/-0. Independent native and UX reviews agree the projection,
single dispatch and exact publication proof are source-consistent. One shared feedback finding was
corrected: result text now retains its exact post-action document/revision/epoch/History/active/edit
target/selection witness and permanently clears via the existing observer on departure. A stable
empty status host receives explicit results/retirement; destination browsing adds no completion
announcement. Native files remain unchanged. The UX correction is SOURCE CLEAR; native focused
correction closure and import follow.

Panel: 2 states and now 2 refs, existing observer extended, no new subscription. Dialog: 3 states,
1 ref, 1 memo, 1 ID and three props. Manual request/confirm closure counts are 10 each; observer
effect approximately 14 and callback 13, including imported runtime identifiers. Dialog reads 11
runtime imports (12 including HTMLButtonElement); execution helper 10 (11 including Set). These
exceed small-seam guidance and are priced explicitly here. LayersPanel is outside ADR0068's seven
protected files, so no protected-file exception is claimed. Formal and emitted measurement deferred.

Admission retains one existing document and ordered selection; notice retains document and History
references plus context metadata until departure/reopen/unmount. Projection and proof temporarily
allocate model wrappers, History identity arrays/set and normalized selections; no pixel copy or
resource acquisition. Paths/maps/sets remain until dialog unmount. Added opener consumes at least
32px fine/44px coarse chrome plus gaps/notice; short-window fit remains unqualified. Deferred reader
debt includes filtered refusal count 2→3 and unscoped status/absence assertions near LayersPanel
reader886/893: scope to the existing filtered-view notice while preserving its content/disappearance.
Native group/clipping/Undo and all ownership/publication/notification acceptance remain unrun.

F native focused correction review is SOURCE CLEAR. Imported 72f4ad2b as c291a3af8, +367/-0.
The filter-notice status migration above remains required despite UX review's narrower statement
that its own focused correction adds no further readers. Native and UX actual-source review are
both complete; all execution remains deferred.

### D — prepared layered exports, returned source candidate

Nine products returned. Independent UX review closed focus continuity with stable mounted action
seats, aria-disabled plus guarded click/form activation, and readOnly filename while frozen. No
asynchronous autofocus. Native review corrected full-session over-fencing: scheduled thumbnails or
viewport/picker updates cannot invalidate an unchanged source document. Preparation now captures
exact document object and scalar replacement epoch plus existing tab/compositor/context guards;
Save/restoration comparisons remain. Origin-classified preflight refusal preserves silent direct
no-document and informational renderer refusal; codec/cleanup failure remains error. Typed reasons
still reach review. Final native focused closure/import follow.

Native preparation 18 outer runtime bindings, nested source assertion 14, delivery 8 and wrappers 1
each; Menu opener3/closer1; UI preparation approximately11 including nested work. One native attempt
ref; Menu two states/two callbacks; hook two states/two refs/one layout lifecycle/one retirement
callback and one AbortController per attempt; dialog context consumer/input ref/ID. Focus correction
adds two booleans and two guarded handlers capturing two bindings each, no hook growth. ADR0068
records actual Menu/native costs. No timer/polling/global listener/upload/storage/permission change.

One native-private Blob plus O(warnings) frozen metadata waits for review. 512 MiB is a held-artifact
cap after encoding, not a peak codec working-memory cap. Existing PSD limits remain. Source/session/
readback scope ends before review wait. An arbitrary external review callback must settle its promise;
signal abortion alone cannot settle it. The shipped hook aborts and resolves discard together.
Deferred typed result mocks, native source/lazy/UX232 readers, menu-tree and three catalog input flags,
and explicit PSD prepare/review/download browser route retain their byte oracle. Native cleanup/
thumbnail publication/source drift/focus/speech/layout/cold-load and emitted acceptance remain unrun.

D native correction is SOURCE CLEAR, with separate presentation SOURCE CLEAR. Nine products
+438/-120 imported from b300d155 as d3a1804ab. G's isolated writer starts from d3a1804ab, inheriting
D's MenuBar and catalog unchanged before adding the separate search snapshot bridge. No overlapping
MenuBar writers or reader material were introduced.

### E — Library working set, corrected returned candidate

Eight products +532/-33. Independent native review closed a deterministic stop gap in the existing
Remove Rejects adapter: first missing-project return latches termination before later callbacks can
invoke native mutation; React unmount timing is no longer the stop mechanism. Shared helper/DB stay.
Private execute Boolean reports result-presentation publication only, not success of every mutation.
Native focused review is SOURCE CLEAR. UX correction keeps idle-off/empty controls to Select Documents,
adds event-owned Clear/Dismiss focus return to its persistent trigger, and matches exact captured
targets/current view/unchanged focus before confirmation's result-heading handoff. UX closure follows.

Selection hook: 3 refs, 4 states, 2 layout effects and one scoped synchronous Library subscription.
Detail adds document-work and persistent-trigger refs plus one reservation callback. Toolbar has
15 props and one rating state. Results has 11 props, 3 refs, one memo and one event-gated layout
effect; each target list has one page state, at most fifty visible rows. Captured metadata scales
within existing 4 MiB project metadata ceiling; failure text capped1,024. Pending focus holds two
DOM refs and an existing target-array reference, no second copy; completion compares target identity
linearly. Export temporarily holds source refs through the existing executor, no added pixel copy.

Manual outer reads before the focused repair: hook10, execute11 (supersedes initial15 after shared
reservation consolidation), Toolbar3, Results8, batch runner2; Detail runtime delta+4, store delta0.
Correction adds one adapter-local Boolean, local focus callbacks and one layout effect; formal
closure/emitted measurements remain deferred. These products are outside ADR0068's seven protected
files. No schema/backfill/Cloud/provider authority, timers or global focus state added.

Deferred native-return adapters include libraryStore readers244–265/288–368, Detail interaction
mutation mocks and navigation fixtures, CullMode persistence mocks61–69 and ProjectPanel229–243.
Keep visible Cull/filter/ingest, notes/departure, reject-removal and export/archive readers and
UX229/246/251 debt. IDs-only persistence remains best effort against same-ID replacement between UI
check and native transaction. Rejected updates can already have committed; admitted exports continue
after departure and cannot prove disk arrival. All runtime, native focus/permission, persistence,
formal and emitted acceptance remains unrun. Root manuals cover these selected-set boundaries.

E focused native and UX reviews are SOURCE CLEAR. Eight products +532/-33 imported from 75b7c0e6
as 77a570969. No executable/native acceptance was performed.

### G — command search continuity, returned source candidate

Six products returned from d3a1804ab for independent state and UX review. MenuBar adds an erased type
import, one four-scalar ref, one callback reading that ref and two JSX props; D's export wiring is
unchanged. Palette state8→9, refs5→8, effect/layout lifecycles5→4, memos+1. Existing announcement/
dispatch timers stay, no new timer/subscription/listener. Manual outer runtime counts: capture5,
close4, layout cleanup3, inspect5, page6, reset4, move-to9, arrow4, Resume9, Forget5, Root close2;
existing dispatch12 and open-reset effect16. Pure helper has one runtime import and four parameters,
with one identity lookup per refreshed scope. ADR0068 records these actual costs before import.

One session-only query/group/page/ordinary-ID snapshot, query cap2,048 UTF-16 units for retention.
Longer searches remain complete and clear retention; synthetic Ask IDs are omitted. Cleanup captures
only scalar search values, no retained command/action/document/second corpus. Missing selections stay
inert and missing groups retain exact scope. Resume may reveal blank-query inspected results in
Essentials; ordinary opening still shows home. Mandatory existing stale-group-fallback reader at
commandPalette.test768 changes to exact scope while retaining group/availability behavior. All focus,
announcement, paging, Ask-offer, MenuBar corpus/lazy and browser readers remain deferred. State and
UX actual review, followed by one frozen combined-tree review, remain pending.

G state/retention and UX reviews are SOURCE CLEAR. UX correction made the visible notice, live
announcement and footer agree with available recovery: arrows/pointer when rows remain, Show All
for exact empty group, Clear Search/new query for empty results. Two derived scalars and four copy
strings, no navigation/hook changes. Six products +250/-77 imported from 4b51ef20 as 63390bd8d.

## Combined source freeze (2026-10-03)

All seven whole-checkout writers returned ownership. Root committed and imported each package
serially with hooks disabled. D→G MenuBar dependency was respected. Product freeze is
63390bd8d011e039134fd43c5c549d6cf14f5c5f: 43 products +2613/-355 against a0b5df45. Root manuals,
architecture, Unreleased and ADR0068 describe the composed workflows, coupling and unrun obligations.
Combined architecture and records/manual review now inspect this frozen product tree; no writer
retains product ownership. Main remains clean b2ddd3c18 and no matching execution job was observed.
No test/check/build/browser/install/reader material or publication ran. This checkpoint is part of
the active autonomous round; it does not mark the owner's overall improvement round done.

## Final local checkpoint (2026-10-03)

Combined architecture review is SOURCE CLEAR at record HEAD
`cd9216d4e2d165401a7bca3b76b9fbf8b787b929`, with the unchanged product freeze
`63390bd8d011e039134fd43c5c549d6cf14f5c5f`. No additional source correction or reader migration
emerged beyond the recorded obligations. The review covered Jobs snapshot/visit ownership, fresh
Ask ingress, zoom settlement, prepared export cleanup and D→G MenuBar composition, Library work
reservation and retirement, layer mutation/History proof, semantic command selection, and preserved
UX251 Crop/effect/recovery behavior. This is source composition evidence only.

Independent records/manual review is clear at the same record HEAD: package counts, imported
ancestry, seven manuals, architecture, Unreleased, ADR0068 prices and deferred obligations agree.
All seven isolated checkouts were clean after return and import. The integration checkout was clean
at the reviewed HEAD. Root owns this final documentation receipt; no further product edit follows
the freeze. Primary main remains clean at `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.

No tests, checks, scanners, builds, browser work, dependency installs, new test material, main
integration or publication ran. Existing reader repairs, native keyboard/focus/IME and accessibility,
Undo/publication evidence, IndexedDB cancellation, large-ledger behavior, held-Blob cleanup, download
outcomes, GL/resource failures, formal captures, fixed emitted budgets and the shared end gate remain
unrun. All inherited UX244–251 and earlier obligations remain open. The broader improvement loop
stays ACTIVE; this checkpoint does not mark the owner's overall round done.
