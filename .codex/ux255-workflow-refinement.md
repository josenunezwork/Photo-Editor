# UX255 — Workflow Refinement After Qualification

## Read first and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and the relevant subsystem records.
The qualified baseline is `94eb32eaf2e58707d911c5d3901d878ed872cf7e`, published on main.
The shared UX43–UX254 closeout at the end of ux254-owned-workflows.md supersedes its
historical opening deferral. New integration work uses the clean attached agent-engine-ux
checkout on `codex/agent-engine-ux`; published main remains unchanged.

2026-10-03: eight independent discovery/design lanes are active. The owner requests broad,
substantial, tasteful improvements using only GPT-6.1 Sol and GPT-6 Astra at normal/default
processing. Leaf agents use the app-bundled CLI with `service_tier="default"`; the selected
model is recorded by each launch. No priority-only route, Luna or Terra is admitted.

The owner again defers all tests, quick/type/lint/docs checks, scanners, builds, browser and
smoke checks, dependency installs, new test material and landing gates. Ordinary source and
Git metadata inspection and independent source review are allowed. Scoped Git mutations
bypass hooks so that commits do not violate this deferral. No main integration or publication
is authorized for this round. Source review does not establish runtime or emitted-size results.

## Ownership and coordination

Root owns this specification, PLAN, indexes, manuals, CHANGELOG, ADR pricing, Git and serial
integration. Eight returned clean checkouts are reused on new codex/ux255-* branches from the
qualified baseline, preserving their earlier branches. Each implementation grant owns its whole
checkout and a precise file set; the writer returns both explicitly. Read-only review follows a
frozen package. Material findings receive corrections; unchanged plans do not receive repeated
approval cycles. One combined source review follows serial integration.

Discovery domains are navigation/Search Commands; Layers; Properties/effects; Hub/Library;
save/export; History/recovery; agent reliability/durable jobs; and Ask/Agent Run. A discovery is
not an implementation grant. Accepted packages below must establish current source evidence,
visible behavior, file ownership, native boundaries, source costs and deferred acceptance before
product editing. A domain with no justified improvement may return no package.

## Preserved boundaries

Preserve user data, exact pixel algorithms, undo/history and resource accounting, native admission,
consent and Stop revocation, provider-recipient/Cloud boundaries, accessibility, copy conventions,
existing loading boundaries and approved size budgets. No generic execution, new authority,
automatic external action, hidden retry, broad restructuring or decorative churn. Added retained
state and large-file captures are priced in the package and ADR0068 where applicable. No formal
scanner or emitted-cost measurement runs during this deferred round.

## Deferred acceptance

After explicit authorization, migrate affected existing readers without weakening their safety
assertions; exercise each recorded native/manual acceptance case; freeze the combined tree and
run the repository shared landing gate and relevant distinct-artifact checks. Keep typing, unit,
browser/native focus/IME/speech, persistence/reentry/failure, resource lifetime and emitted costs
as separate evidence classes. Earlier qualified main remains available while this work is local.

## Accepted packages

Eight source-backed packages are accepted for isolated implementation. Discovery used six Sol
and two Astra leaf agents with explicit default service. These are source findings, not runtime
reproductions. Each writer reads this contract and its discovery report. Root retains all Git and
documentation ownership. MenuBar contributions have distinct regions below and integrate serially.

### A — Find and switch documents

DocumentNavigator's search has no result keyboard handling; Window and its derived palette have
no finder launcher. Add Window → Open Documents… and a lazy host usable from editor, Hub and
Zen. Search arrows inspect stable tab identities and Enter activates only an explicitly current
selection; query/filter changes establish selection deliberately. Bare Home/End remain text keys,
modified Home/End navigate, and IME is protected. Disappearance invalidates Enter until explicit
navigation. Keep full names/ordinals/current/dirty metadata and concise status announcements.
Only confirmed native activation closes the finder. Refusal retains state; close, departure,
unmount and Hub away/back permanently retire a pending presentation owner.

Ownership: DocumentNavigator.tsx, documentNavigatorCopy.ts, new navigation/host siblings,
SearchInput optional forwarding, shell/menuCommands.ts, agentCommandParityDecisions.ts; MenuBar
only launcher state, Window item, dependency and lazy host. No I/O mutation implementation changes.
The reviewed-local launcher grants no cross-document execution. Retain at most 24 summaries and
IDs, no extra sessions; O(24) selection reconciliation. Keep the new host lazy. Formal closures and
bytes unmeasured. Deferred readers include catalog pin regeneration, primitive forwarding and
document-tabs/Hub activation behavior. Manuals: documents/files, shortcuts, Hub, accessibility.

### B — Owned layer dragging

LayersPanel accepts arbitrary non-file text drags and restores transferred selection into the live
document at drop. Bind drag to the originating document/revision/epoch, History, selection/edit
target, panel visit and filter state after sanctioned start-selection. Use an opaque private MIME
token and local owner; never restore DataTransfer IDs at drop. Retire synchronously on divergence,
departure, filter/lifecycle cancellation. Show only legal destinations, recompute at drop, consume
once and reuse performLayerMove's native publication proof and outcome copy. Preserve file drops,
keyboard Move, treegrid focus and existing clipping/Undo/resource behavior.

Ownership: LayersPanel.tsx, new useLayerDragWorkflow.ts and layerDragCopy.ts only. Existing Move
helpers remain dependencies. One owner, bounded IDs/metadata and hover feedback; no timer, pixels,
native store or provider changes. Cache destination membership once per drag. Existing private MIME
array assertions require later token migration; ordering/Undo/focus expectations remain. Manual: Layers.

### C — Curves editing continuity

ToneWidgets previews Number('') as zero, commits every repeated arrow key separately and can
normalize a full 64-point channel into an invalid 65-point map. Admit every candidate through the
unchanged normalization and full-map validation before native preview/mutation. Preserve text drafts,
finite complete live preview, native text Undo and IME. Blank/invalid completion cancels only its
owned draft. Hold one stable point-bound gesture across movement keys; finish once on release/blur,
cancel on Escape, and consume document Undo if settlement refuses. Settle before channel/point/mode
changes; no concealed unfinished editor. Add/Delete/Reset use result-aware validated admission.

Ownership: properties/ToneWidgets.tsx, ParamControl.tsx Curves binding, toneWidgetsCopy.ts, new
useCurvePointEditing.ts and curvePointEditModel.ts. Curve algorithms, registry, native store and
gesture contracts remain unchanged. One text/session state, at most four movement keys, bounded
geometry and no pixels/resources; satellites remain panel-local. Existing keydown-only and onSet
readers need later adaptation while preserving identity, Escape and History assertions. Manuals:
adjustments and accessibility. Closure/byte estimates remain unmeasured.

### D — Owned New Project workflow

ProjectPanel closes before create settles; ProjectsSection unconditionally selects after await and
conflates persisted creation with destination publication errors. Share a draft/pending/outcome
workflow: synchronously reserve a trimmed explicit submission, protect IME and pending dismissal,
and retain submitted name on uncertainty. Permanently retire navigation on host departure/unmount,
including away/back. Separate actual returned ID/name from destination success. Repair opening with
that exact ID, never another creation. A rejected creation may already exist; show View Projects/Close
with no automatic or same-outcome retry. Hub keeps its successful destination; dock stays in editor.

Ownership: ProjectsSection.tsx, ProjectPanel.tsx creation regions only, new projects/
useProjectCreationWorkflow.ts, ProjectCreateDialog.tsx and projectCreateCopy.ts. No DB/store API,
Cloud opt-in, native document, History or provider changes. Retain bounded strings/scalars/refs and
at most two scoped subscriptions; no document arrays. Shared code must not import the panel graph.
Estimated 2–4kB gzip is unmeasured. Dock failure/settlement readers need later migration. Manuals:
Project Hub and accessibility.

### E — Per-file export delivery recovery

Composite export can throw before download, inside the browser handoff, or after successful handoff;
MenuBar currently increments only after its entire promise, while ExportDialog retains a completed
prefix. Track not-requested, requested and request-unconfirmed per target, with canonical filename
and bounded reason. Preserve the generic automation Promise<void> failure behavior and external
beforeDownload fence; add a narrow human result adapter. A post-handoff publication error retains
requested evidence. At most eight metadata-only records support explicit retry or omission of an
uncertain file, then a separate explicit resume under exact source/settings correspondence. No choice
alone starts work. Omission stays visible and never claims delivery. Restart All warns of duplicates;
Stop remains between files. No encoder, download helper, pixel or saved-mark changes.

Ownership: useCompositeExport.ts, CanvasActionsContext.tsx export type; MenuBar submitExport only;
ExportDialog.tsx, exportWorkspaceModel.ts, ExportRunManifest.tsx, exportBatchCopy.ts,
exportWorkspaceCopy.ts and new lib/export/exportDeliveryOutcome.ts. No retained Blob/document/
pixels, new persistence or timers. Estimated 1–3kB gzip is unmeasured. Deferred readers: export batch
void mocks/progress, prefix recovery, source fences and generic rejection; no reader edits now.
Manual: saving/export. ADR0068 must price changed MenuBar captures before integration.

### F — Exact Clear History review

HistoryPanel/MenuBar capture only a Boolean then clear live History. Native clear may throw after
detaching stacks, making generic confirmation's retry misleading. Capture exact document/epoch,
weak document/History witnesses, bounded name, counts and retained-byte accounting. Review identifies
the irreversible effect and named snapshot consequences without promising GPU bytes. Timeline change
makes review stale; explicit Review Current History renews it. Departure/replacement permanently
retires it. Recheck/consume synchronously and call native clear once. Classify current empty stacks,
unchanged or divergent publication with return/throw; never restore, compensate or auto-retry.

Ownership: HistoryPanel.tsx, MenuBar clear opener/dialog/dependency regions only, new
useHistoryClearWorkflow.ts, ClearHistoryDialog.tsx and lib/history/historyClearCopy.ts. Keep lazy
dialog, Cancel initial focus and guarded restoration. Existing command ID, destructive/manual-only
policy, disposal, thumbnails, quarantine and saved-selection accounting stay native. Weak evidence,
scalars and one scoped observer; no strongly retained command arrays. Existing native/source/focus
readers retain their safety expectations; any adaptation deferred. Manual: History/Undo; ADR0068 pricing.

### G — Jobs observation cannot interrupt execution

coordinator.changed invokes optional IDs-only onChanged inside claim/renewal/terminal paths. A
notification exception can prevent run start or falsely become lease failure. Contain only that
observational channel, independently deliver urgent/coalesced IDs, and isolate local refresh/pump
from peer publication. Optional BroadcastChannel construction/post/teardown must preserve cleanup
ownership and existing fallback polling. Retire pending notification work without cancelling admitted
execution. Persisting execution observers, DB errors, real lease loss and uncertain effects still
fail closed; no replay, mutation retry, lease extension or outcome rewriting.

Ownership: jobs/coordinator.ts, AutomationJobCoordinatorProvider.tsx, optional provider-local
automationJobNotifications.ts. Schema/store/execution/receipts/UI remain unchanged. Reuse existing
sets/timers; at most small lifecycle flags, no job snapshots/pixels, no new network or persistence.
Existing coalescing, close-once, Resume, import-authority and Library-writer readers stay authoritative;
fault injection and multi-tab qualification deferred. Manual: automation recipes fallback discovery.

### H — Recoverable saved-context handoff into Ask

The Project return card has no explicit refresh after read failure, while the workspace repeatedly
submits stale queued revisions after refreshing inventory. Add owned read generations and truthful
origin states with Refresh Context; observe existing matching ID hints and brief changes. Historical
display cannot create a fresh handoff while refreshing. Compare queued identity/revisions to current
inventory, explain changed/removed records, and explicitly Review Updated Selection restricted to
the original eligible IDs. New records remain individual choices. A separate inclusion gesture uses
unchanged controller admission; later change invalidates again. Empty replacements never mean Fresh.
Show success only for the same request and installed manifest; distinguish inclusion from consumption.

Ownership: context/ProjectContextReturnAdapter.tsx, ProjectContextReturnCard.tsx,
ProjectContextWorkspaceAdapter.tsx, contextCopy.ts, new ProjectContextHandoffReview.tsx. Controller,
DB, handoff store and provider/runtime remain untouched. At most 24 records, one staged identity set
and pending owner, scoped subscriptions and no timers/pixels/persistence. Preserve lazy context boundary,
keyboard/focus, acknowledged Fresh, exact controller checks and recipient consent. Existing adapter/
card/acknowledgement readers may need later presentation migration; native stale refusal stays.
Manual: Ask. Formal cost, speech/focus and race acceptance deferred.
