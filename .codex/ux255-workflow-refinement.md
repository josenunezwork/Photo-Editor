# UX255 — Workflow Refinement After Qualification

## Read first and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and the relevant subsystem records.
The qualified baseline is `94eb32eaf2e58707d911c5d3901d878ed872cf7e`, published on main.
The shared UX43–UX254 closeout at the end of ux254-owned-workflows.md supersedes its
historical opening deferral. New integration work uses the clean attached agent-engine-ux
checkout on `codex/agent-engine-ux`; published main remains unchanged.

2026-10-03: eight independent discovery/design lanes produced the accepted packages below. The owner requests broad,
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
The new `editor.window.open-documents` command is `reviewed-local` in
`src/lib/automation/agent/agentCommandParityDecisions.ts`: it opens navigation input and a person
chooses the working document. The launcher grants no cross-document execution. Retain at most 24 summaries and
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
Cloud opt-in, native document, History or provider changes. Retain strings/scalars/refs and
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
dialog, Cancel initial focus and guarded restoration. Existing `editor.edit.clear-history` stays
`manual-only` in the parity decisions because it irreversibly discards native recovery history; destructive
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

## Implementation and source-review receipt

### G — Jobs (returned and integrated locally)

Sol returned the three-file checkout; independent Astra source review found no blockers. Root
read the complete diff/helper and integrated `103b6730` as `fb74aa85a`. All service requests were
explicitly default. The coordinator owns a replaceable observation generation; urgent/coalesced
delivery contains only synchronous IDs-only observer throws. The provider attaches/retires that
observer, schedules local work before peer publication, guards retired hydration/pumps and keeps
the existing eight-second fallback poll. The helper retires channel identity before teardown and
attempts close once. No durable/execution observer is contained or replayed.

Manual outer-value counts: helper factory4 plus one callback port, nested closures at most4;
provider publish8/flush6/lifecycle17 including globals. Added retention is one observer/generation,
one channel owner and one active flag; existing sets/timers/polling remain. Helper imports only the
resource-scope module under the existing lazy AutomationRoot. No emitted or formal measurement.
The production observer is synchronous; arbitrary asynchronous observers remain outside this
containment contract. Existing reader expectations have no source-confirmed mandatory migration.
Fault injection, StrictMode/teardown, cross-tab fallback, real-error preservation, typing/contracts,
accessibility and emitted-budget acceptance remain unrun. No tests/checks/new test material ran.

### D — New Project (returned, corrected and integrated locally)

Sol returned five files and independent Sol source review found one P2: hydration can leave a
selected project ID whose record disappeared, while ProjectsSection already renders the grid.
Root corrected isCreationSurface to admit that displayed grid and still retire its owner if the
record reappears. No store API changed. The rest of the review found no source blockers. Root
read the complete hook/dialog/host diff; `43e34ea1` integrated as `bfac99f4f`. Combined review
will also inspect the correction. Creation/persistence and destination publication stay separate;
dock View Projects explicitly opens the Hub, ordinary dock success stays in the editor.

Manual cost: largest new async closure about9 outer values, host launchers1, dialog2props;
two workflow refs/two dialog refs and two scoped subscriptions per mounted host. Exact-ID cache
checks are O(project count). No arrays/pixels/handles/thumbnail ownership is added. A pending write
retains its continuation until settlement, and a remount can admit another explicit write. Native
name length and pending duration remain uncapped inherited limits, not bounded-byte guarantees.
Shared code imports existing stores/primitives/focus/Hub facade, no panel graph or new persistence
module. Size estimate remains unmeasured. Dock failure/settlement readers require later migration;
IME/double-submit/dismissal/departure/remount/publication/focus/speech/typing/bundle checks are unrun.

> **DEVIATION (source review, 2026-10-03):** literal-null Hub selection did not describe every
> rendered grid. Admission now matches absent selected records as well as no selected ID, while
> existing synchronous observation retires the owner when that selected record returns.

### E — Export (returned and integrated locally)

Astra returned nine files; independent Sol source review found no blockers. Root read the native
handoff, MenuBar, dialog, manifest and model changes. `0afba6dd` integrated as `20420a040`.
Both encoding paths track delivery around the unchanged browser helper. Human receipts preserve
post-handoff warnings, while generic automation still rejects and awaits its external fence.
Requested counts, subset-local indices and original queue positions are independent. Retry/omission
requires a separate Export Remaining gesture; repeated attempts retain historical uncertainty.
Single/first/final failures and all-omitted summaries remain inspectable. Stop/source/settings
correspondence and native pixel algorithms stay unchanged.

ADR0068 records MenuBar1, dialog submit37 (previous33), progress8/delivery9/recovery9,
manifest4props/10runtime imports, human adapter6 manual outer reads. One obsolete count ref leaves;
no new hooks. Eight receipts cap reasons at240characters and retain bounded decisions/indices only.
The new shared module is import-free; no pixels/Blobs/documents/timers/persistence are added.
Native-receipt/progress/callback mocks and prefix-recovery readers need end-of-round migration;
generic rejection/source/quick-export assertions remain. Native failures/fences/reentry, repeated
uncertainty, source/settings/Stop, focus/speech/touch, formal types/closure and emitted fit are unrun.

### F — Clear History (returned, corrected and integrated locally)

The initial five-file implementation was returned. Independent Astra source review found two
blocking paths: ignoring the notification's previous state could miss reentrant Hub departure or
replacement of the detached empty History, and refusing autofocus alone could allow a delayed lazy
modal to open after presentation ownership was lost. Sol returned both corrections: previous/live
evidence latches departure/staleness/uncertain publication, and explicit presentation admission
precedes the modal effects. Competing interaction or departure before presentation retires it.
Root found an additional missing local lazy-import boundary. The returned six-file package adds
HistoryClearLoadBoundary to both hosts, contains only recognized module failures, retires the exact
review and observers and shows a dismissible non-modal notice. Genuine app faults still propagate.
No retry/reload or native clear occurs on load failure. Root read both corrected lifetimes and
host bindings, then committed `ebce25d6` and integrated it as `e7fc8ea2c`. Combined review is recorded below.

Manual pricing: capture12/confirm8/admission5/pending-dismissal3; failure9/failure-focus6/dismissal4/
failure-retirement2/shared-retirement5, excluding globals. Each host retains two states/four refs,
weak document/History/opener evidence and bounded160-character name/scalars. Active review uses one
store observer/two gesture listeners and one return frame; failure removes the observer/listeners
and retains only weak document/opener metadata with a separate cancellable frame. The lazy dialog
uses seven workflow members plus one admitted-visit state/layout pass. No command/pixel/thumbnail
arrays, native store/disposal or authority changes. ADR0068 prices the eager workflow/copy/boundary
and lazy dialog. Existing confirmation readers, nested publication, native cleanup failures,
delayed/import failure/competing focus, speech, typing and emitted/resource acceptance remain unrun.

### B — Layers (returned, corrected and integrated locally)

Sol returned three files. Independent Astra review found a reentrant departure could remain hidden
when only the live Zustand notification state was read. Root independently read the hook/host and
corrected it to retire on either live or previous-state correspondence loss. The start-selection
transition precedes owner admission, so it remains valid. No other source blocker was reported.
`17437a84` integrated as `e119a7348`; combined review includes the two-state correction.

Native selection can replace Document identity without revision; the hook narrowly permits that
start transition, then binds the exact result. Ask can show manual panels with showPanels false;
mounted ancestry/focus-surface visibility admits them, with showPanels still a visit witness. These
are recorded implementation refinements, not authority changes. Eight explicit ports; manual outer
reads: publisher4/capture12/admission5/drop9/lifecycle12/observer8/current-owner10/start12/hover9/
drop-wrapper10/retire5/clear1. Seven hook calls replace two panel states and add two panel hooks.
One subscription/nine listeners, six weak refs, selected IDs/moving membership and one feedback
string; existing terminal notice retains strong Document/History evidence until retirement.
Repeated native scans and final proof allocations are not described as linear. No timers/pixels/
new resources or dependencies. Existing MIME/plain-text readers and foreground panel fixtures must
migrate later; native drag/Ask/file/focus/Undo/reentry/typing/speech/size acceptance remains unrun.

### A — Navigation (returned, corrected and integrated locally)

Sol implementation and independent Sol review found three blockers: lazy-load failure containment,
reopening-selection reconciliation and palette opener restoration. Returned correction contains
recognized module failures locally, rethrows genuine application faults, makes initialization and
disappearance reconciliation mutually exclusive, and uses the existing palette focus handoff.
Root read the corrected launcher/boundary/finder/host and serially integrated `d6b6303e` as
`909aeab76`. Ten package files; the added `DocumentNavigatorLoadBoundary` is a documented
ownership extension to contain the new lazy entry. It adds no automatic retry or reload.

Manual outer reads: launcher open9/close3/failure5/dismissal3/observer5; host4/owner3, keyboard11.
Two visit states/four refs, one store subscription and one cancellable focus-return frame; a pending
activation can retain the visit/opener until settlement. Finder adds semantic selection/composition,
list identity and one cancellable350ms announcement timer. At most24 summaries, no extra sessions.
Copy/boundary/launcher are eager and host stays lazy. Formal closure and bytes are unmeasured.
Catalog pin regeneration, existing Hub/tab/forwarding readers, keyboard/IME/focus/speech, failed
imports and departure/activation races remain deferred. No test material was changed.

### C — Curves (returned, corrected and integrated locally)

Sol returned five files; independent Sol review found rejected numeric-candidate completion could
leave an owned edit unfinished, and late composition events could reacquire an edit after retirement.
Returned correction separates candidate rejection from native refusal, cancels invalid completion,
clears rejection after an admitted candidate and binds composition to its existing owner. Blur during
composition defers completion to that owner's composition end; late retired events cannot acquire.
Root read the corrected hook/model and native binding diff. `3c6c53f5` integrated as `afd9ee8ab`.

Manual outer reads: finish7/acquire4/preview9/key9/numericProps8/numericOwner2/changeNumeric4.
Four state cells/four refs, one window-blur listener, two CurveMap handles and at most four held
keys; text fields cap at64characters. Existing native effect-token identity is read only to detect
external settlement. No curve/LUT/native store changes, pixels, timers, dependency or loading changes.
Coordinate fields use text/decimal input instead of native spinners to retain incomplete text and
text Undo. Existing onSet/key-only/status readers require later migration; native refusal, 64-point
endpoint admission, IME/blur/late events, Undo/focus/speech/type/size checks are unrun.

### H — Ask (returned, corrected and integrated locally)

Astra returned five files; independent Astra review found inventory inequality was not a successful
read receipt, a failed later read could leave readiness active, empty-selection Fresh advice pointed
to an unavailable control, and successful inclusion removed its focus seat. Returned correction owns
an explicit successful inventory read/generation, retires it on later publication or failure, adds a
separate native Start Fresh with acknowledged completion, and keeps the inclusion button mounted.
Initial null inventory is loading unless failure is known. Root read both adapters and the satellite;
`bbd5e82b` integrated as `b3779245c`. Native controller/DB/handoff/provider APIs remain unchanged.

The correction adds one existing inventory read after each explicit controller refresh. This is
an accepted cost deviation: its successful path uses3+2N readonly transactions (at most9 for three
examples), validates up to three sequential previews (≤1MiB encoded/512px longest edge each) and
closes decoded bitmaps through the native reader. UI retains one additional metadata inventory
receipt (≤24 records), generation/failure/Fresh scalars and one scoped controller subscription.
No UI-owned images/Blobs/URLs/timers/persistence. The reader's whole-store getAll scans have no
strict total scan-memory bound, and an admitted read cannot cancel; retired results are discarded.
Origin reads remain serialized with two scoped subscriptions and focus/visibility refresh listeners.
Manual handler captures approximately8–12; formal closure/emitted costs unmeasured. Every later
inventory publication conservatively invalidates staged review, including unchanged revisions.
Races/reader failure/native acknowledgement/focus/speech, existing readers, typing and size/resource
acceptance remain deferred. Source review is not executable qualification.

## Combined source review and local handoff

Independent Astra reviewed clean frozen `e592ccbca76aa8071b72f22d3d8de76d1a16144d` across all
eight packages, their prior reviews/corrections, native callers and consolidated documentation.
It found one P2: MenuBar remains mounted inside display:none in Zen, so the document finder's
ordinary fixed-position failure notice was hidden there. Root confirmed the AppShell ancestry
and changed only the notice to a document.body portal, matching the History failure notice.
Root inspected that four-line mechanism change directly. It adds one existing react-dom runtime
binding with no new state, listener, timer, retained payload or authority. No repeated broad review
was run for this prescribed correction. No additional source blockers were reported.

The combined review covered MenuBar A/E/F integration, eager/lazy presentation and focus,
Layers previous/live retirement, New Project missing-record grid admission, Curves rejection/IME,
History exact publication/presentation/import failures, Ask read receipts/Fresh/acknowledgement,
job observation containment and shared primitive behavior. All reviewers returned ownership;
all isolated implementation checkouts are committed and clean. Root retains the integration
checkout, including the final portal correction. All leaf routes used explicit default service
and GPT-6.1 Sol or GPT-6 Astra. No priority-only route or global configuration change was used.

| Package | Isolated commit | Local integration commit |
|---|---|---|
| Navigation | `d6b6303e1` | `909aeab76` plus final portal correction |
| Layers | `17437a84d` | `e119a7348` |
| Curves | `3c6c53f5d` | `afd9ee8ab` |
| New Project | `43e34ea1a` | `bfac99f4f` |
| Export | `0afba6dd1` | `20420a040` |
| Clear History | `ebce25d63` | `e7fc8ea2c` |
| Jobs | `103b67304` | `fb74aa85a` |
| Ask | `bbd5e82b3` | `b3779245c` |

**Qualification is deferred.** No tests, checks, scanners, type/lint/docs tooling, builds, browser
or smoke runs, installs, gates or new test material ran. Hook-free commits honor that deferral.
Existing-reader migrations named per package remain required when testing is authorized. Native
focus/IME/speech and fault/reentry/persistence/resource cases, formal typing/contracts and every
approved emitted-size budget remain unmeasured/unrun. Source review is not a substitute for any
of them. Published-main checkout remains clean at `94eb32eaf`; no main integration or push occurred.

The continuing heartbeat remains active. Later work must start from this combined local branch,
read this receipt, preserve its package commitments and keep all acceptance deferred until the
owner authorizes the next closeout. The native controller/reader constraints documented under H,
uncapped inherited creation-name/pending duration under D, and observational-only containment
under G remain explicit limits, not claims of new bounds or cancellation support.
