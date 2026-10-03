# UX264 — Everyday Editing Reach

## Read first and baseline

Read AGENTS.md, PLAN.md's working agreement, docs/agents/spec-authoring.md and the current
subsystem specifications. This batch starts at clean local
`ff421b4bab90caedf8d963ea4dcf1a0396bbfb0d` on `codex/agent-engine-ux`. UX263 is complete locally
after independent package and combined source review. Preserve UX255–UX263 and all deferred
acceptance. The qualified UX43–UX254 main remains `94eb32eaf2e58707d911c5d3901d878ed872cf7e`;
its gate and separate publication boundaries are recorded in the UX254 shared receipt.
Initial Git/process inspection found clean primary and integration checkouts and no owned
implementation, test, build or browser process left running.

## Owner constraints

Use only GPT-6.1 Sol and GPT-6 Astra leaf agents with explicit `service_tier="default"`.
Do not use priority-only collaboration routes, Luna/Terra, recursion or global settings changes.
The owner requests broad useful workflow improvements and many independent lanes, without routine
permission questions. Root owns Git, shared specifications/manuals/PLAN/ADR, routing and integration.
One writer per isolated checkout; explicit ownership return, source review and serial integration.

Testing remains deferred by the owner. No tests, quick/type/lint/docs/whitespace checks, builds,
browser/smoke actions, dependency installs, scanners, automated qualification, new test material
or landing gates. Source searches/reads and ordinary Git metadata/diffs are allowed. Disable hooks
for local commits. Keep main unchanged; no fetch, push or deployment. Source review is not runtime
qualification. Existing failed or stale reader expectations must be reconciled at the authorized
closeout without weakening assertions.

Preserve user data, Undo, accessible keyboard/focus/IME behavior, consent and Stop revocation,
provider/Cloud boundaries, exact native algorithms, resource accounting and approved byte caps.
No generic execution or new implicit authority. Price new protected parent captures in ADR0068
before import, and route heavy/optional bodies through all existing policy consumers.

## Discovery and admission

Eight distinct read-only lanes inspect document/tool navigation, Layers, Properties/effects,
Hub/Library, export/save, History/recovery, Agent Run/durable jobs and Ask/creative continuity.
Each proposes one coherent user workflow with concrete current source evidence, or declines if
only speculative changes remain. Prefer capability, direct manipulation and continuity over
cosmetic churn or another defensive wrapper. Do not repeat the completed UX255–UX263 packages.

Root records evidence, before/after behavior, precise ownership, shared native seams, resource and
residency costs, and deferred acceptance before admitting an implementation. Material discoveries
must be recorded before integration. Writers may adapt routine details within the accepted
workflow without a second planning cycle, but must report actual costs and scope changes.

## Acceptance when authorized

Freeze the complete UX255 onward tree and run the repository's shared landing gate once testing
is authorized. Keep separate receipts for static/unit/contracts, editor/Agent browser acceptance,
keyboard/IME/speech, Undo/persistence/native resources, emitted/offline budgets, live providers and
publication. These checks remain unrun in this improvement batch.

## Selected packages

### A — Frame a region with the Zoom tool

Zoom currently steps the scale on pointer-down; Shift-drag has no area-framing behavior. Add
Shift+primary drag to frame the intersection of a temporary rectangle with the document while
preserving the active selection. Reuse normalizedRect and navigatorFitRectViewport unchanged.
Empty/off-document drags do nothing. Preserve ordinary/Alt-click, wheel/pinch and Space/middle pan.

Own hooks/useZoomRegionGesture.ts, overlay/ZoomRegionOverlay.tsx and focused copy, toolHints.ts
Zoom copy, useCanvasInteraction.ts only Zoom begin/move/release/cancel/Escape forwarding, and
CanvasView.tsx only mount/overlay/pointer-loss forwarding. These two protected seams belong to the
same isolated writer; root prices their returned captures before import. Preserve annotation,
provenance, ruler, touch/pan and busy-tab precedence; keep this camera gesture outside document-edit
state. Native geometry/viewport/tabs/selection/IO/automation are read-only.

Consume before setViewport and confirm exact camera publication, without retry or restoring an old
camera. Escape/lost capture/cancel/pinch/tool/document/foreign camera/unmount retire the gesture.
Use a pointer-transparent outline and quiet completion feedback, not live coordinate speech.
Existing keyboard camera controls remain; arbitrary rectangle entry has no keyboard equivalent
in this bounded pointer addition and must remain an explicit deferred accessibility item.
Budget one aggregate state, roughly two refs/lifecycle, one gesture-scoped observation plus justified
departure listeners, scalar corners and weak owners. No pixel/mask/texture/URL/storage/polling.
Small existing Canvas residency; no new optional family expected. Defer modifier/geometry/capture/
touch/refusal/focus/selection/History and viewport/interaction/copy/routing reader acceptance.

### B — Rename selected layers together

The complete selection inventory exposes hidden/collapsed members, while naming edits remain
single-layer commands. Add Rename Selected Layers… beside that inventory. Review all explicitly
selected group/child members in top-to-bottom order with ancestry, original and proposed names.
An optional Number from Base Name action fills inert drafts; individual editing remains. Apply
one exact changed-name set in one native Undo step. Keep filters, collapse, selection and existing
single-layer Rename intact; selecting a group does not implicitly rename its children.

Own LayersPanel.tsx narrow launch/mount, useLayerNamingWorkflow.ts/copy, new layer-naming-lazy
workspace/model/copy, and editorStore.ts only an additive typed batch-name action/type. This batch
has no other native-store writer, so its isolated owner may implement the complete native seam;
root still prices/integrates it serially. Validate the whole ID/name set, blank/missing/duplicate
IDs and name-only projection before dispatch. Trim as existing naming does; retain its duplicate-
name and locked-layer policy. Skip unchanged sets. Use updateLayerSet/runDocumentCommand and native
publication witness, not a loop of setLayerName or a generic callback. No automation capability.

The review binds exact document/epoch/History/selection/edit target and presentation, retains inert
drafts on foreign change, and confirms the full name-only successor. No retry/compensating Undo or
reselection. Preserve input/IME/Escape and current focus. Budget roughly two resident states,
three/four refs, scoped observation and one optional draft state/ref; O(selected members) scalar
names/IDs and weak witnesses, uncapped native name/stack policy. Native History/thumbnail work
remains; no new pixels/GPU/URLs/persistence. Root registers layer-naming-lazy in all four consumers.
Defer exact-member/order/locks/no-op/reentry/Undo/target/persistence/IME/offline/routing acceptance.

### D — Continue a photo's linked editing session from Library

Tile Open always enters hydration/new-tab admission even if an origin-linked session exists.
Use the existing exact project/ref linkage to show Continue Editing with current/unsaved state;
one match continues directly, multiple matches offer an explicit chooser in tab order. Keep Open
Saved Source separate. Origin association is not equality with the current Library head; no name-
based guessing, alias inference or new link creation. Active identity comes from live editor,
inactive identity from each session. Continuing needs no new tab and works at existing capacity.

Own ProjectDetail.tsx linked-session projection/mount/tile action only and new projectOpenSession
model/workflow/actions/copy satellites. Native IO/tabs/link producers/Library/codecs/selected opening/
culling/version/export/recovery remain read-only. Revalidate tab/document/link/project membership
before native switchDocumentTab, and close Hub only after confirmed activation with live presentation
ownership; Promise<void> alone is not proof. Refusals remain visible; no auto-open/retry/save/Cloud
or compensating close. Departure/navigation claimant/Cull/automation/unmount retire late UI effects.

Budget O(project refs + at most24 tabs) scalar projection, one pending/result and chooser record,
roughly two states/three-four refs/lifecycle with attempt-scoped existing-store observations. No
pixel/thumbnail/URL/worker/timer/storage; native switch capture/restore costs remain. Small existing
ProjectDetail residency. Report if a missing linkage notification requires a shared seam rather
than widening ownership silently. Defer active/multiple/dirty/capacity/removed-link/refusal/rollback/
departure/focus and ProjectDetail/link/Hub/native-tab reader acceptance.

### E — Export a chosen subset of prepared sizes

Active queue row changes only preview; Export submits all targets. Removing other sizes destroys
prepared rows and changes the final filename's suffix. Add per-row inclusion independent of preview,
Include All and selected/queued count. Fresh visits, preset/width-set replacements and new rows
default included. Zero inclusion explains refusal. Preserve full-queue validity and resolve all
filenames before filtering in queue order, so a one-file subset keeps its reviewed full filename.

Own ExportDialog.tsx derivation/admission/footer, ExportQueuePanel.tsx inclusion controls,
exportWorkspaceModel.ts ephemeral row/action/run metadata, exportWorkspaceCopy.ts and
ExportRunManifest.tsx selected/queued summary. Existing delivery adapter/native encoding/byte
limits/type seams/Save/Library/preset persistence are read-only. Capture the exact subset with the
existing fingerprint; only admitted files belong to receipts. Inclusion changes invalidate Export
Remaining correspondence, preserve historical outcomes and require a fresh gesture/disclosure.
Recovery/restart wording must identify the selected subset. Presets store the entire queue without
ephemeral flags. Inclusion must not trigger preview encoding or retire encoded comparison.

Budget at most eight booleans in existing row state, O(8) target projection, optional queued-count
scalar; no new hooks/observers/listeners/timing/pixel/URL/handle resources. Existing lazy Export
residency. Preserve checkboxes/Space/focus/IME and native Stop between admitted files, honest download
request outcomes, unchanged success-close behavior. Defer suffix/order/zero/reset/TIFF/recovery/
uncertain/Stop/source/input/bytes/resource and existing queue/dialog/delivery reader acceptance.

### F — Name any retained History state without replay

Current snapshot creation captures only the current Undo position, although bookmark anchors and
reconciliation already support the retained timeline. Extend the existing Create History Snapshot
dialog with a state chooser defaulting to Current, labeled by state number, bounded command title
and Current/Undo/Redo phase. Choosing and naming a state never previews/replays it. Keep current
creation API default and existing explicit Return, search, Show State, rename and removal behavior.

Own HistoryPanel.tsx snapshot dialog/bindings only, useHistorySnapshotWorkflow.ts, historyPanelCopy.ts,
and lib/history/historyBookmarks.ts additive exact-target creation. Native store/menu/Undo/Redo and
recovery remain read-only. Bind selection to exact rendered document/epoch/History and weak command
identity; indices alone do not authorize after trim/branch/replacement. Stale review retains name;
explicit refresh retains the same surviving command, while missing target requires explicit choice,
never silent Current fallback. Preserve baseline guard, tokens, normalization, persistence results
and reconciliation. Session-only bookmark metadata is not a durable archive or image snapshot.

Budget one target witness plus O(retained states) scalar options, existing160-character label bound;
no strong retained command/document arrays, new listeners/timers/pixels/thumbnail capture/URL. The
default History depth is not an absolute bound. Keep existing lazy panel/helper routing; report
actual captures/growth. Defer past/current/redo/baseline/trim/coalesce/branch/stale/input/focus and
existing HistoryPanel/bookmark/target/dependency reader acceptance.

### H — Adapt saved written context into an Ask draft

Saved written veto/choice inspection currently offers immediate Use for This Edit or persistent
brief promotion. Add Use as Draft for these text-bearing records, preserving direct Use. Copy its
exact words (at most240 characters) into an empty current composer, return to Conversation, allow
ordinary editing and require separate Send. Do not include/install context, resolve a choice,
dismiss a candidate, copy references/evidence or transfer historical authority.

Own context/ProjectContextWorkspaceAdapter.tsx inspected-record launch/result, contextCopy.ts,
optional SavedContextDraftAction.tsx, and narrow draft/navigation/composition/focus bridges in
host/CreativePartnerWorkspaceHost.tsx, AskExperience.tsx and askPresentationTypes.ts. Controller,
database/coordinator/runtime/provider/canvas resources are read-only. Reuse existing request-draft
admission and source binding; validate exact current project/controller/inspected record at action,
refuse changed text instead of substituting it. Preserve nonempty text, ingress/source-check work
and composition. Navigation/focus require confirmed staging and live gesture ownership; inspection
closure leaves staged words. Clear Unsent Words, candidate/kept state and Undo/Stop remain unchanged.

Budget reuse composer state/controller subscription, roughly one refusal state and existing or
small composition/focus refs/lifecycle; copy≤240 characters without record graphs/pixels/URLs/tokens.
Existing Agent residency, no new optional root. Report actual bridge captures and any added owners.
Defer exact text/occupied/IME/pending/stale/focus/candidate/zero staging side effects and existing
Context/Host/Experience/Composer/Conversation/UX252/UX262/UX263 reader acceptance.

### C — Edit color adjustments by range

NodeEditor renders each registry parameter independently; ArraySliderControl renders all indices
in a parameter block. Selective Color therefore separates four controls for one color across 36
rows; Hue-Saturation separates three controls across 21, and Color Balance separates three across
nine. Provide a range selector followed by the related three/four controls. Hue-Saturation's
Overlap, Color Balance's Preserve Luminosity and Selective Color's Method stay visible and clearly
effect-wide. Switching ranges changes only presentation; edits retain native live preview and Undo.

Own PropertiesPanel.tsx NodeEditor dispatch/settlement only, properties/ParamControl.tsx extraction
of the existing indexed-array control, and new properties/RangeAdjustmentEditor.tsx plus small
copy/config module. Reuse exact registry bounds/defaults/order and existing input/scrub/gesture
behavior. Keep generic fallback for unsupported shapes. Native store/registry/shaders/algorithms,
automation and UX263 Levels remain read-only. Settle active text/gesture through existing Inspector
admission before switching; composition/refusal must preserve the current fields. Key fields by
range/parameter in the exact existing document/layer/effect owner. Replace only the chosen array
index; preserve all other ranges and node fields. No extra Apply or confirmation dialog.

Suggested budget one range state, at most nine choices, three/four existing entry controls, copies
of at most nine numbers per edit. No new global subscription/listener/timer/pixel/persistence
machinery. Keep in the existing lazy Properties graph unless actual scope becomes heavy. Disclose
all actual parent/satellite captures before import. Runtime range/Undo/untouched-array/switching/
IME/Escape/scrub/focus/owner/departure/narrow-layout and existing ParamControl/Properties readers
remain deferred. Root owns manuals, ADR prices, routing, Git and integration.

### G — Retain newer safe checkpoint progress

saveInteractiveCheckpoint rejects while checkpointWritingRef is true, yet its successful write
explicitly leaves appended journal entries in memory. A later safe autosave request can therefore
be lost during an earlier write; clearing the writing ref does not retrigger the autosave effect,
and existing success copy can overstate coverage. Preserve one coalesced pending request for newer
safe progress. After successful settlement, re-evaluate exact current ownership and safety through
the existing writer. Do not automatically retry failed/refused writes or retain checkpoint graphs.

Own a new focused hooks/useInteractiveCheckpointScheduler.ts (name may follow existing conventions),
AgentRunWorkspace.tsx section 9 checkpoint/autosave/Park forwarding only, and checkpoint status copy
in workspace/copy.ts. Preserve UX258 recovery outcomes/listener, exact captured-prefix removal,
epoch/binding checks, native builder/create/update APIs and Park's current-coverage requirement.
Database/schema/parser/journal accounting/execution/Jobs/Ask/provider boundaries remain read-only.
Stop/Clear/source change/hydration/unmount retire pending work; late completion cannot revive it or
overwrite newer status. Recheck safe-boundary admission at actual dispatch, never capture execution.
Success wording describes confirmed saved coverage honestly without adding focus or confirmation.

Budget one in-flight writer and one O(1) pending scalar/identity marker, a current callback ref and
bounded completion signal only if necessary. No second journal/document/command/checkpoint graph,
polling/timer/listener/worker/pixel/Blob/schema. Existing serialization/digest/storage costs remain.
Small satellite stays in existing Agent family; root records actual protected closure costs before
integration. Defer held-write/coalescing/counters/journal/refusal/epoch/Stop/unmount/Park/consent/
status and existing Workspace Park/checkpoint/database/dependency-reader acceptance.

## Routing and integration record

All eight discovery reports returned concrete independent packages, assigned to eight isolated
writers. A owns both narrow Canvas/interaction seams; B owns its additive native naming seam;
the remaining product ownership sets do not overlap. Root registers the new layer-naming-lazy
family across Vite pins/emission, chunk resolver, service-worker enumeration/exclusion and
boot/source/precache/non-Agent budget policies. Existing caps remain unchanged. No test fixture
or generated file is changed; routing readers and actual emitted/offline acceptance stay deferred.

### First ownership returns

C, E and F returned frozen local implementations and entered independent source review. Actual
protected captures, inherited control lifetimes and resource costs are recorded in ADR0068 before
import. C adds a local composition guard because existing Inspector admission does not track numeric
composition, retaining generic fallback for partial/unsupported shapes. E's width-set projection
accepts pre-seeding rows without flags, while editable rows require booleans; root updates the
adjacent width-set recovery sentence from Restart All to Restart Selected. F follows weak command
identity across explicit refresh and adopts the first command as an empty-baseline guard.

Deferred reader debt includes export/restart labels and required queue/run fields, the History
refresh expectation that previously moved to newer Current, and the already-stale dialog action
count. No reader or new test material is changed. Existing UX255–UX263 acceptance remains pending.

### Review corrections and further returns

C source review found a separate Radix click activation path outside the composition guards. Root
added the same local capture-phase guard for click after writer ownership return and read back the
changed block. E review found only the adjacent recovery-copy mismatch already corrected by root.
F's independent Astra review found no actionable changed-scope defect. These three packages were
committed with testing deferral and imported serially as `0e917c449`, `91e804e47` and `5781149fa`.

A, B, G and H also returned frozen. A needs two gesture-scoped observers because tab busy state is
independent of Editor, plus a retired-pointer scalar/stable port. B retains weak command witnesses
proportional to History depth and uncapped ancestry/name text; its new typed setLayerNames action
requires public-surface reader reconciliation at closeout. G adds exact capped-journal prefix and
post-goal-await Park coverage, synchronous stage/generation admission, and existing transient review
branch exceptions. Its native database/accounting/schema stay unchanged. H adds host composition
state and bounded owned focus handoff. Actual protected costs are priced in ADR0068 before import.
These packages then entered independent review while D finished implementation.

D has now returned its five-file package and entered independent review. Its four resident selectors
and three scoped observers/four departure listeners exceed the initial estimate and are priced in
ADR0068. Origin-link registry producers rely on their existing later publications; no new registry
notification seam is introduced. H's source review found no actionable defect and it was imported
as `d02583793`.

B review caught reverse flat-storage order differing from visible tree order for selected groups
and children. Its correction reuses native top-down traversal with collapsed groups expanded in a
temporary projection, retaining original metadata and refusing incomplete traversal. Root read the
correction and priced its temporary storage/superlinear traversal cost before import. A review found
touch capture could be released while native pinch still retained the first finger. G review identified
lost fresh-owner requests behind retired writers and lost pending requests during temporary source
isolation. Their writers made focused lifecycle corrections without
retrying failed/refused work. Runtime reproduction remains deferred for every finding.

A correction restricts framing to mouse/pen at both interaction admission and the hook's first
entry, before allocation/cancellation/capture. Touch retains native map/capture ownership and pinch
handling. Product hints/manual disclose this boundary. Two pointer-type guards and copy add no new
state/lifecycle/resource cost; root read both guarded paths. B's corrected package was imported
as `55f307fb4`. A/B corrections remain included in the final frozen combined source review.

D review found that reactivating an open Continue Editing trigger replaced its visit before Radix
could close it. Root preserves that existing chooser visit on trigger reactivation, leaving Radix's
exact-token close/focus path intact, and read back the handler. No new hook/resource is added.

G correction preserves a distinct fresh request behind a physically occupied retired writer, and
retains a still-owned pending marker across temporary source isolation. Existing document-driven
Workspace renders wake only retained idle requests; no new observer/timer/state is added. Failed,
refused or unconfirmed exact requests are removed, while a distinct explicitly queued request may
continue. Park overlapping retired A may return unavailable while B autosaves. The request closure
now reads seven external bindings; ADR0068 records the extra admission work. Focused Astra source
readback found no remaining actionable finding in the correction scope. The inherited 48-entry
journal capacity is unchanged and remains an explicit recovery limitation.

## Frozen combined source-review handoff

All eight product packages are integrated serially and all writers returned ownership. Root holds
the only integration checkout. Local product integration ends at `eb551cd02`; no main or remote
publication occurs. A new frozen combined source review covers cross-package/native/routing seams
and UX/manual consistency, including the focused A/B/C/D corrections. Source review is not a gate.

| Package | Integrated commit | Independent source result |
|---|---|---|
| A — Zoom region | `d46a45cb6` | Sol touch-ownership finding corrected by mouse/pen admission |
| B — Batch names | `55f307fb4` | Astra tree-order finding corrected with native traversal |
| C — Color ranges | `0e917c449` | Sol composition click-path finding corrected locally |
| D — Library continuation | `95f66006f` | Sol chooser toggle finding corrected without replacing visit |
| E — Export subset | `91e804e47` | Sol adjacent recovery copy finding corrected by root |
| F — Retained History names | `5781149fa` | Astra found no actionable changed-scope defect |
| G — Checkpoint requests | `eb551cd02` | Astra findings corrected; focused Astra readback cleared |
| H — Saved Ask draft | `d02583793` | Sol found no actionable changed-scope defect |

Temporary leaf reports live in `/private/tmp/photo-editor-ux264/`; this record preserves their
material findings/corrections and costs beyond that scratch lifetime. Every leaf route explicitly
selected GPT-6.1 Sol or GPT-6 Astra and `service_tier="default"`. No recursion, global configuration
change or priority-only collaboration route was used.

### Unrun acceptance and practical limits

No tests, quick/type/lint/docs/whitespace checks, builds, browser/app execution, installs, scanners,
new test material or landing gates ran. Existing reader changes are deferred, including Zoom copy,
public store-surface membership, export inclusion/run fields and labels, History refresh expectations,
and the previously stale dialog action count. Preserve all UX255–UX263 acceptance as well.

At closeout, exercise real mouse/pen capture and native pinch; layer group/child order, names/Undo
and large stacks; color-range numeric/scrub/IME/refusal; Library active/multiple/dirty/full-capacity
sessions and delayed focus; export suffix/subset/preset/recovery/Stop/bytes; History trim/branch/
baseline/Redo/metadata persistence; held checkpoint writes, source isolation, fresh owners, failures,
capped journals and Park; Ask exact text, composition, ingress, focus and zero staging authority.
Then run the shared frozen-tree gate with separate runtime, accessibility, persistence/resources,
emitted/offline, provider and publication receipts. Arbitrary Zoom rectangles remain pointer-only;
Library link freshness still relies on existing producer publication; History names are session
anchors, not image archives. No emitted/runtime success is claimed.

## Combined source-review receipt

The combined product, routing and documentation tree was frozen clean at
`1561ab4ad507432ba433baab6880bfbf23bfc59a`. Independent normal/default Astra integration/routing
review found no actionable finding, including explicit readback of A/B/C corrections and all four
optional naming consumers. Independent normal/default Sol UX/manual review found one P3: three
Export manual passages still called admitted files queued files. Root changed those passages to
selected files, including the selected uncaptured remainder, and read them back. Complete-queue
validation remains documented separately. No product source changed after the shared freeze.

Both reviewers returned the same unchanged clean tree. All eight isolated writer checkouts are
committed and clean, and every owned leaf process has exited. Final ordinary process inspection
found no owned test/build/browser process; the unrelated existing exec-server was left alone.
The primary checkout remains clean on main at `94eb32eaf2e58707d911c5d3901d878ed872cf7e`.
Nothing was fetched, pushed or deployed. All executable acceptance, reader reconciliation and new
test material remain deferred. This package is complete locally after source review and remains
unqualified at runtime. Preserve UX255–UX264 for the next authorized shared closeout. The owner's
normal/default Sol/Astra improvement heartbeat remains active.
