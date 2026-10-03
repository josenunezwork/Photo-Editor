# UX256 — Workflow Depth Across the Editor

## Read first and current status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, the completed local UX255 receipt and
the relevant subsystem specifications before implementation. Starting integration commit is
`4b8d7b5d9b17fdd13bc0e781963ce280a43a4772`; published main remains qualified at
`94eb32eaf2e58707d911c5d3901d878ed872cf7e`. UX255 is source-reviewed but unqualified.
Its eight packages and recorded end-of-round reader migrations remain commitments.

UX256 is implemented and source-reviewed locally. Eight isolated packages, consolidated manuals
and two combined-review corrections are retained. Final product commit is `8aa3e9451`; all executable
qualification, test-material changes and publication remain deferred. Preserve this batch on the
next heartbeat instead of repeating it.

The owner requests substantial tasteful improvements across many independent areas, using only
GPT-6.1 Sol and GPT-6 Astra with explicitly normal/default service. The app-bundled CLI leaf route
uses service_tier="default". No priority-only route, Luna/Terra, global setting change or delegation
from a leaf is allowed. Discovery is read-only and does not authorize implementation by itself.

All tests, checks, scanners, types/lint/docs tooling, builds, browsers, smoke runs, installs,
new test material and landing gates remain deferred until explicit authorization. Source reads,
searches, ordinary Git metadata and independent source review are allowed. Root commits coherent
local packages with hooks disabled for that invocation. No main integration or publication.

## Work and ownership

Eight returned clean worktrees are reused on codex/ux256-* branches from the combined baseline.
Root alone owns specification, PLAN/index, manuals, CHANGELOG, ADR pricing, Git and serial
integration. An accepted implementation owns one checkout and an explicit file set, returns both,
then receives independent source review. Distinct product packages may run concurrently. A final
combined source review addresses integration and corrections without repeating unchanged reviews.

Discovery lanes: canvas/document navigation; layer masks and stack operations; effect workflow;
Library organization; layered export/save; History bookmarks and recovery; durable-job operator
controls; Ask activity and Agent Run decisions. UX255 finder/drag/Curves/New Project/export receipt/
Clear History/notification/context work is retained, not duplicated. Prefer complete workflows
with clear user benefit and source evidence over decorative churn or generalized guard frameworks.

Accepted packages below must state concrete source evidence and trigger, visible result, ownership,
native contracts, retained resources and source-price estimates, and deferred acceptance. A lane
may decline a package when no justified improvement fits. No authority, pixel algorithm, shader,
native Undo/disposal/accounting, provider/Cloud/Stop/consent or approved-budget widening is implied.
Optional UI stays within existing lazy/on-demand boundaries. ADR0068 captures are priced manually
before integration where needed; formal closure and emitted-byte results stay unmeasured.

## Deferred closeout

When testing is authorized, adapt the specifically identified existing readers, preserve all safety
assertions, exercise native focus/IME/speech and asynchronous failure paths, freeze the combined
tree and run the shared repository gate and required artifact acceptance. No source-only result
qualifies publication. UX255 and UX256 both remain included in that combined acceptance scope.

## Accepted packages and receipts

### D — Recoverable project renaming

ProjectDetail.commitTitle discards the requested name after rejection; ProjectPanel.submitRename
closes before settlement. Native renameProject drops mutateProject's changed/no-op/missing result,
and its cache publication can throw after the durable write. Preserve explicit draft, pending and
uncertain states across both existing hosts. Untouched Detail text still follows canonical updates;
Enter/blur submits only real edits and Escape/IME/text Undo retain their established behavior.

Own ProjectDetail title/lifecycle/inline outcome regions, ProjectPanel rename regions (exclude
UX255 creation), libraryStore renameProject declaration/returned native result only, and new
projects/useProjectRenameWorkflow.ts, ProjectRenameDialog.tsx, projectRenameCopy.ts. Reserve one
submission per host synchronously; hold submitted text read-only while pending. Expose existing
native result without changing transaction/cache order. Rejection retains requested text and an
explicit Check Stored Name through loadProjectStrict. Matching stored text proves a match, not
which writer caused it; different text permits separate Rename Again or Use Stored Name. A native null result means no readable row (missing or invalid); thrown reads have separate
feedback. Never hydrate broadly, recreate projects or retry on blur/render.
Permanently retire presentation on relevant host/project/section/Cull/automation departure and
unmount, including away/back. Admitted writes may finish; late results cannot reopen or navigate.

No schema, Cloud consent/sync, native editor History, resource/byte or other project-field changes.
No atomic cross-tab conflict claim. Retain only scalar IDs/names/phase and opener/generation;
native operations transiently hold project rows. Mutation enforces the 4 MiB cap, while strict
reads validate shape without re-running that cap; no universal read-byte bound is claimed. Names have no dedicated
character cap, so fixed string count is not a byte bound. Scoped Library/editor observation only,
no polling/timer; existing lazy hosts retained. Estimate callbacks 6–10 outer reads; actual costs
and relevant ADR0068 seams reported before integration. Deferred: real write/publication failure,
reconcile match/difference/missing/unreadable, late/newer canonical state, duplicate/IME/Undo/focus/
speech, host departure, native privacy and size. Detail refusal reader and dock void-return/early
close fixtures require later migration. Root manuals: Project Hub, accessibility, architecture.

### F — Find and reveal named History snapshots

History search only receives command/kind labels; snapshot names never match and the full snapshot
list ignores filters. A snapshot's main action jumps immediately, and search is disabled for a
baseline-only timeline even if it has a named snapshot. Own HistoryPanel.tsx discovery/reveal
regions, historyPanelCopy.ts and new historySnapshotDiscovery.ts. Join resolved snapshot names
with existing kind-constrained results; name matches include the exact timeline state once.
Keep newest-first snapshot matches and separate matching counts from retention/cap counts.

Add explicit Show State in Timeline: re-resolve the live anchor, require exact rendered document/
epoch/History and a connected visible matching row, then focus/reveal it through the timeline and enclosing dock scrollports without mutation, preview
or capture. No saved numeric index authority or asynchronous focus continuation. Preserve existing
snapshotWorkflow.jump as the explicit confirmed return, effect-draft refusal and reconciliation.
Enable search for named baseline snapshots, retain keyboard/IME and one roving seat. Copy Summary
still describes actual visible timeline rows. UX255 Clear History and native commands/storage/
resource accounting/thumbnail keys remain untouched. Session snapshots are not pixel archives.

Projection estimate O(N+B), B≤24; retain name/ID references and matching membership, no earlier
History owner, image or new listener/subscription/timer. Reveal estimate 10–12 outer reads; report
actual costs, stay in lazy panels. Deferred: names/kinds/duplicates/baseline, trim/branch/delete/
replacement/index reuse, focus-only behavior, native return/Undo/resources, accessibility/size and
existing HistoryPanel/copy/QR1 readers. Root manuals: History/Undo, accessibility, architecture.

### G — Retained Resume outcomes in Jobs

JobRow.resume stores pending/result locally, but database.requestControl can publish Queued and
move/unmount the row before the promise settles. UX254 retained control outcomes exclude Resume.
Own only Jobs/AutomationJobsDialog.tsx Resume/control binding regions,
useAutomationJobControlOutcomes.ts, automationJobControlOutcomes.ts and
automationJobControlOutcomeCopy.ts. Extend the existing dialog-owned outcome mechanism to Resume:
pending survives section movement, successful return is historical Resume saved, typed refusals
stay precise and rejection remains unconfirmed. Explicit Check Saved State uses the existing
single-job read and preserves uncertainty, including when the row is hidden or absent.

Preserve successful Resume handoff and exactly one acknowledgement. Retire earlier presentation
before admitting the new focus token; newer gestures may retire focus without erasing saved
evidence. Missing focus capture cannot veto native Resume. Presentation callback errors cannot
rewrite confirmed native settlement. Cancel stays independently available while Resume is pending.
Close/unmount retire presentation only, never replay admitted work. No native store/provider/DB/
lease/attempt/checkpoint/consent/interactive-run/Stop changes. UX255 notifications remain intact.

Reuse the 32 completed outcomes plus latest summary, existing pending map and explicit read; pending
jobs across distinct IDs remain inherited uncapped work. Retain scalars, not job graphs/targets/
pixels/handles. No new observer/timer/automatic I/O/import boundary. Bridge estimate 6 outer values;
count actual captures. Deferred: movement before resolve, post-write rejection, repeated input,
Cancel precedence, latest-result/read/focus/speech, close/reentry, native refusal and size; existing
control/focus/cancel/provider/DB/browser/QR1 readers remain unmodified. Root manual: automation recipes.

### E — Revise layered export in place

Source discovery: LayeredExportDialog fixes format to request.mode and makes filename read-only
once ready; Prepare Again immediately prepares the same format/name. A user responding to actual
OpenRaster fidelity warnings must close and reopen a different menu entry, losing the name draft.
Complete choose → prepare → review → revise → download inside the same existing lazy dialog.
Keep all three current menu launch modes and command IDs/classification/parity unchanged.

Own only LayeredExportDialog.tsx, useLayeredExportWorkflow.ts and layeredExportCopy.ts. Expose
the existing OpenRaster, flattened OpenRaster and Photoshop choices with honest broad tradeoffs;
returned encoder warnings remain the exact fidelity report. Format/name edits do no preparation.
Capture submitted mode/name together, preserve IME and synchronous duplicate admission. Download
remains explicit over the reviewed bytes. Change Export Settings discards the prepared decision,
revokes delivery and waits for that native attempt's settlement before returning to editable
settings; a separate Prepare uses the current document. Keep the release-promise serialization
barrier across revision. Requested/unconfirmed delivery stays terminal until a new visit.

Native useDocumentIO, codecs, prepared-Blob cap, signals/review callbacks/final delivery fence,
straight-alpha pixels, cleanup, resource accounting and UX255 raster receipts remain unchanged.
Do not silently rewrite custom filename text on format changes; native returned filename wins.
Estimated UI cost: draft mode, submitted settings and a release reference; one existing prepared
Blob, O(warnings) metadata, no extra artifact, image, cache, subscription, timer or global listener.
Preparation outer reads may rise from about 11 to 13–15; report actual manual cost and use a local
seam if that clarifies ownership. No eager codec import. All byte/closure/native results unmeasured.

Deferred: three initial routes and revised formats, release-before-reprepare, late completion,
close/reopen/duplicate/IME, failure and terminal receipt, filename handling, keyboard/focus/speech/
responsive/touch, native bytes/resource life and emitted budgets. Existing vector-io editor canary
may need presentation-reader migration while retaining its byte oracle. Manuals: saving/export,
documents/files and accessibility. Root will reconcile the manual's stale PSD layer-style claim
against native capability metadata; no new codec capability is implied.

### A — Remember and return to a Navigator view

Accepted source-backed workflow gap: Fit/Actual Size/selection/layer framing replace the camera,
with no explicit return to an earlier detail. Add one temporary Remember View → explore → Return
to View workflow with deliberate replacement and Forget. Own NavigatorPanel.tsx mounting only,
and new NavigatorViewMemory.tsx, useNavigatorViewMemory.ts, navigatorViewMemoryModel.ts and
navigatorViewMemoryCopy.ts in panels. Show remembered zoom and document-coordinate destination;
keep continuously changing coordinates out of live speech. Preserve a stable Return button.

Capture only finite scalar camera/document ID/epoch/dimensions/canvas geometry; reconstruct centre
against the current measured canvas. Use native setViewport once, keeping its fence/clamp/manual
view semantics. Read actual post-state before claiming return because publication can throw or
reenter; never compensate over newer navigation. Permanently retire on previous/live document,
epoch, dimension or presentation departure, including Hub/Zen, collapse/unmount and away/back.
Ordinary same-size edits may retain coordinates, with no content-identity promise. No pixels,
History, dirtiness, selections, persistence, thumbnail sampling or automation changes.

One scalar record, approximately two state cells/three refs/one scoped observer; no image/capture,
timer, polling, global listener or new eager edge. Estimate 8–11 return captures,5–8 lifecycle,
report actual. Existing lazy panel; no protected parent change. Deferred acceptance: resize/zoom/
centre/physical touch/keyboard/focus/speech, invalid geometry, publication refusal/reentry and
permanent retirement, native navigation/History/pixel invariants, existing Navigator readers and
emitted budgets. Root manuals: canvas/view, accessibility and architecture.

### B — Owned mask finishing review

Source gap: row/menu Apply/Delete Mask reviews retain only IDs and recompute against live state;
mask removal/Undo can revive an old dialog. Review omits disabled-mask Apply and effects/clipping/
group consequences. Own only LayersPanel mask regions; MenuBar mask state/selectors/openers/
confirmations/menu/host/dependency regions; menuBarDialogs export; and new dialogs/
layerMaskReviewStore.ts, LayerMaskReviewDialogHost.tsx, layerMaskReviewCopy.ts and
LayerMaskReviewLoadBoundary.tsx. One shared lazy mask-specific host, stable command IDs and manual
confirmation authority. Freeze one target with document/name/path/kind/mask state and relevant
stack facts. Explain disabled stored coverage is applied; enabled effects may change appearance;
group/clipping scope is metadata, not a pixel preview. No appearance-preservation promise.

Bind confirmation to exact document/revision/epoch/History/resource bridge/selection/edit target.
Consume before one native dispatch. Permanently retire on previous/live divergence and away/back;
explicit Review Current Mask mints a fresh decision only. Cancel initially focused. No filter
clearing, group expansion or reselection to complete old authority. Use checked native publication
witnesses, distinguish unconfirmed outcomes, never retry a dispatched mutation automatically.
Recognized lazy-load failure retires owner and remains dismissible. Preserve native action,
backup/disposal/Undo/Redo/edit-target/resource accounting and exact algorithms.

Inherited native debt remains explicit: Apply Mask ignores Boolean copyLayer/restoreLayer results,
and optional resource bridges/compositor early returns can leave GPU success unproven. A History
witness establishes publication, not correct coverage/copy. Do not claim native success/Undo
qualification from this UI slice. Record this debt for the authorized closeout rather than
silently expanding to pixel/resource code.

One weak owner and scalar facts/copied selected IDs, O(selection) retention with uncapped names;
no pixels/commands/Blobs/URLs. Fact ancestry/base traversal may be quadratic. One scoped observer,
small lifecycle/focus state, at most one cancellable focus-return frame. Target 8–12 captures;
report actual MenuBar ADR0068 pricing before integration. Lazy dialog boundary preserved. Deferred:
both entry families, disabled/group/clipping/effects, divergence/revival/reentry, duplicate/late/
lazy failure, focus/speech/layout, GPU copy/context-loss/native exact Undo and accounting, existing
mask/menu/pin/canary readers and emitted budgets. Root manuals: layers, History, accessibility.

### C — Control the selected effect in context

Source gap: filtering hides the selected disabled effect's only enable control while its editor
remains mounted and says to enable it. Solo can temporarily show a stored-disabled effect. Own
PropertiesPanel selected-state binding only, properties/useEffectStackBrowser.ts selected-toggle
and outcome branch, effectWorkspaceCopy.ts and new SelectedEffectStateControls.tsx. Add stable
Enable/Disable Effect beside selected editing, with distinct accessible name and Enabled/Disabled
in stack state. Explain Solo's temporary visibility; preserve existing Solo/Reveal/Back controls.
Do not clear search or unmount editor to change enabled state.

Recheck exact live document/layer/selected node, unique ID membership and unavailable operation/
LUT eligibility before dispatch. Use native draft settlement, toggleEffect and contextual Undo
observation. Confirmed publication offers existing Undo; uncertainty invites inspection, never
claims no change or retries automatically. Preserve parameter/order/opacity/LUT/History/renderer
and disabled custom-Look semantics. No new state/ref/subscription/listener/timer/persistence or
snapshot intended, only stateless satellite plus existing feedback. O(stack) uniqueness at gesture;
approximately six presentation inputs, parent callback two bindings and existing mutation seam.
Actual Properties ADR0068 captures required before integration; lazy panel graph retained.
Deferred: hidden/repeated/disabled Look effects, Solo transitions, Undo/Redo/refusal/publication
throw/draft/IME/replacement/duplicate IDs/LUT, focus/speech/touch/layout, existing effect/admission/
Solo/Inspector readers and emitted budgets. Root manuals: adjustments, presets/Looks.

### H — Ask Activity returns to live Series review

Top-level Activity currently includes saved Series only and always routes to inert saved review,
while nested Series Activity has retained live controllers. Own partner/creativePartnerSeriesHost.ts
non-creating lookup; series/SeriesWorkspace.tsx retained lookup/external Activity navigation/shared
projection; seriesReviewController.ts result-bearing live-only admission; activityProjection.ts,
activityCopy.ts; new activity/AskActivityBridge.tsx; and host/CreativePartnerWorkspaceHost.tsx
Activity composition/routing/external navigation bindings only.

Merge existing assignment, exact live Series and saved-only cards; deduplicate exact ID. Live Open
Review returns to exact retained controller/ordered selection/choices; busy current remains
inspectable, another busy switch refuses. Revalidate retained binding and exact ID synchronously;
lost destination remains Activity with honest refusal. Eligible live Stop uses existing exact-ID
Stop; saved-only cards stay inert and bind the displayed provenance even if availability changes.
Ask-mounted Series Activity uses the unified list; standalone Series retains its local list.
Observing Activity never creates runtime/controller, prepares/decodes/inspects/saves, renews grant,
includes context or contacts provider. No native Keep/Put Back/manifest/CAS/consent/Stop/pagehide/
resource changes; unmount/navigation do not dispose admitted work.

One mounted retained-controller subscription; no new child-runtime registry, polling or timer.
Reference existing snapshots/controller only while mounted plus scalar route/refusal metadata;
no new pixels/Blobs/documents/persisted records. Work proportional to retained/saved card sets;
inherited retained live-chain aggregate has no explicit ceiling (23-photo per-set is not global).
Estimate 6–10 routing,3–5 projection,10–13 navigation captures; report actual. Agent on-demand graph
only, no protected large parent change. Deferred: exact original/remaining selection continuity,
busy/refusal/Stop, provenance/dedup/read failure/reload/remount/retirement, zero native/provider/
preparation effects, focus/speech/layout/subscription/resource/typing and budget evidence. Existing
host mocks need non-creating lookup; preserve no-runtime and saved-only assertions. Root manual: Ask.

## Source review corrections and boundary findings

- E: independent review found no blocker. The UI's generic catch was traced through actual native
  export actions: download throws become download-unconfirmed, while Recents/toast failures cannot
  rewrite issued delivery. Both outcomes remain terminal for the visit. This is source evidence.
- G: concurrent Resume results could overwrite the single deferred focus receipt and suppress
  an acknowledgement. Correction separates per-request acknowledgement from current-owner focus,
  coalesces consecutive successes through the existing polite channel, and keeps retired requests
  from replacing a newer focus receipt. One numeric counter is added to the existing announcement;
  no new state cell, timer or registry. Manual announcement/updater/bridge/handoff/settlement
  captures are 3/4/4/11/10. Both settlement orders remain native acceptance obligations.
- C: selected-toggle originally captured intent after settling unfinished parameters. Correction
  captures five scalar owner/epoch/node/enabled values before settlement and revalidates them after
  settlement and immediately before dispatch. Legitimate parameter settlement remains allowed;
  changed owner or enabled state refuses. Existing shared and nested seams remain sixteen captures.
- F: reveal originally scrolled only the timeline, which can be clipped by the outer dock. It now
  rechecks correspondence after focus and synchronously reveals through the native scroll ancestors
  and existing sticky-header padding. Successful rename that removes a row from the filter now
  returns within discovery via the existing focus mechanism. Reveal remains twelve captures;
  snapshot submission rises from twenty to twenty-four. Rename adds transient reconciliation,
  whose inherited time can be O(N×B), B≤24, rather than claiming all work is linear. No new observer.
- D: IME Escape must be protected at Dialog's capture-phase dismissal boundary. Composition now
  sets/removes the existing draft marker. Previous/delivered/live dock conditions retire reentrant
  departure. Root also reconciled AppShell's visible manual-panel override: showPanels=false does
  not refuse a mounted dock; a preference transition still retires the visit. Final lifecycle and
  editor-observer captures are eleven/five. Other costs: four refs, two state cells, three layout
  effects and two scoped subscriptions per host; Library notifications scan current project names.
  Strict loader null conflates missing/invalid rows and does not reapply mutation's 4 MiB cap. The
  copy states no readable row and no fixed read-byte bound is claimed. Native write order is intact.
- H: hidden Ask body slots remain mounted. The first implementation added Activity's listener while
  hidden Series still listened. Correction passes subscription ownership through the existing
  mount, detaches hidden Series and reads the current snapshot on return. Chooser/runtime retention
  and standalone subscription defaults remain. One optional Boolean/no-op subscription, no new
  persistent state or registry. Review routing has eleven captures, one above its estimate.
- A: source review found the narrow Inspector drawer keeps its dock mounted when closed. Root
  admits a scoped observer of that exact ancestor's open/closed attribute, with prior-value evidence
  and synchronous gesture draining, to retire close/reopen before delayed observer delivery.
  This additional DOM observer is an explicit cost refinement, not a global visibility framework.
  No AppShell ownership or native viewport behavior is expanded.
- B: delayed presentation now owns an opening intent before loading; newer gestures, focus layers,
  focus destinations, hidden-page state and window blur retire it. Menu and row close-focus yield
  only to their captured handoff. Visit identity also reaches the failed-load boundary, so a
  replacement cannot remain stranded behind an unchanged Boolean. Initial Cancel focus yields to
  an interaction inside the review. Product copy describes consequences and factual History
  publication; native GPU qualification debt remains in this receipt.

## Implementation receipt and combined source review

All eight implementation assignments used explicit default-service Sol/Astra leaf processes.
No product tests, checkers, scanners, builds, browser work, installations or test-material edits
were performed. Root alone writes this receipt and integrates returned packages serially.

Final manual costs supplement the accepted estimates:

- A: one nine-field camera record, two state cells, four refs, one layout effect, one editor-store
  listener and at most one observer of the exact narrow-sheet ancestor. Remember/Return/Forget
  capture 12/11/7; retire/refresh 5/8; store/drawer observers 7/6; gesture/visibility checks 3/3;
  lifecycle 11. The attribute-record queue is transient O(writes until delivery/drain), not fixed.
- B: one weak native owner, selected IDs and scalar facts; one store listener, four host refs/two
  layout effects, one presented-visit state, one Layers cleanup effect, two load-boundary Booleans
  and one possible focus frame. An opening-intent record owns weak DOM references/close flags,
  one body-subtree MutationObserver, four document listeners and one window-blur listener until
  close, replacement, failure, retirement or guarded focus return. Mutation queues/traversal have
  no fixed bound. Confirmation 15, lazy host 22, shared request 10, opening setup 5 and DOM callback 4
  are priced in ADR0068; no GPU correctness is inferred.
- C: stateless selected-state control, five synchronous intent scalars and transient O(stack)
  membership arrays. Existing mutation/native-dispatch captures 16/16 are priced in ADR0068.
- D: scalar rename state, four refs/two states/three layout effects/two subscriptions per host;
  lifecycle 11, editor observer 5, Library observer 5. New Detail commitTitle captures 2 versus prior 10.
  Names, pending duration, aggregate hosts and strict-read bytes have no new fixed bound.
- E: Prepare 14, nested native call 12, revise 6; one draft mode state, synchronous phase ref and
  release-promise ref. One existing native prepared Blob at a time; UI holds O(warnings) metadata.
- F: discovery O(N+B) with B≤24, a weak rendered-document witness, reveal 12 and renamed submission 24.
  Existing reconciliation may be O(N×B); existing rename-focus frame/listeners remain unchanged.
- G: reuse 32 completed outcomes plus latest and existing pending map. One scalar success counter
  joins existing speech state; no new cell/ref/timer/registry. Distinct pending job count is uncapped.
- H: one visible controller subscription, one refusal state, one mounted ref; hidden Series detaches
  its listener while preserving chooser state. Routing 11/Stop 7/projection 3/live admission 11/host 5.
  Inherited retained live-Series chains have no aggregate cap. No new draft pixels or runtime owner.

These are manual source counts, not executed scanner results. Actual emitted size, lifecycle cost,
keyboard/focus/speech, asynchronous race behavior and native pixels/resources remain unmeasured.
Approved limits remain installed 1220 kB, Agent standalone/hosted 675 kB, Agentic 710 kB, entry 340 kB,
boot 700 kB and non-Agent 356/357 kB. No fence, build policy or dependency changed.

Existing-reader migrations remain part of the next authorized closeout: Navigator mounts need real
Pro/open-panel/canvas context; mask row/menu lazy-host/memo/catalog readers must follow the shared
review; selected-effect/admission/Solo readers preserve exact row-eye names; rename Detail refusal
windows and dock void-return/early-close/toast mocks follow scalar outcomes; History copy/QR1/dialog
readers follow named discovery and filtered rename; Ask host/workspace mocks expose non-creating
lookups and preserve inert saved-record assertions. Export's filename/Prepare/Download labels and
prepared row order remain; preserve the PSD byte oracle. Jobs correction needs both Resume orderings
and current-owner focus. No existing reader was changed or run. UX255's prior obligations also remain.

### Local integration ledger

| Package | Returned source commit | Integration commit |
| --- | --- | --- |
| E — Layered export revision | 9c6f3b6bc | 818360741 |
| G — Retained Resume outcomes | 95f481b4f | ae7ab7c30 |
| C — Selected effect controls | 079b5508c | ca7ebb4ce |
| F — Named History discovery | 9ce34ab4c | 39b84d2ca |
| D — Rename recovery | ccdb05bc6 | a1c3031ec |
| H — Exact live Series return | 0662e719b | 1220ae708 |
| A — Navigator view memory | a99d0e174 | 9bcd74ee8 |
| B — Exact mask finishing review | 316f8a5b0 | f853f29cc |

All eight writers returned ownership. Initial product integration ends at `f853f29cc`, with
consolidated documentation at `65ce7234a97a40a874acc20ae2fd25c66b8062d8`. Two independent default-service
leaf reviewers inspected that frozen combined tree:

- GPT-6 Astra reviewed correctness, native ownership/reentry, asynchronous recovery and host
  lifetime. It reported no new actionable source findings in its assigned scope, including the
  corrected effect intent, rename ownership, export release, concurrent Resume, exact Series
  provenance, Navigator retirement and mask publication witness.
- GPT-6.1 Sol reviewed focus, IME, presentation, lazy boundaries, copy/manuals and existing reader
  implications. It found two P2s: mask Cancel could lose focus after Search Commands, and Check
  Stored Name unmounted its focused button during the read.

Root corrected both in `8aa3e9451dbc172ea7a2ee4a879fb76c0c15f363`. Mask opener capture excludes body/html;
guarded Cancel returns to a viable opener or canvas while Inspect Layer keeps its row destination.
The rename read control remains mounted and focusable with aria-disabled/busy through checking and
settlement; the existing synchronous reservation still prevents repeated reads. No new state,
observer, listener, timer, native operation or capture boundary was added by these corrections.
A bounded independent GPT-6.1 Sol source readback reported both findings resolved and no new source
blocker in the three-file correction. All reviewers returned ownership without edits or tooling.

A tentative History focus concern was rejected after source inspection: New uses aria-disabled
and remains focusable at capacity. No extra History correction was made. This adjudication avoids
confusing disabled activation with a disabled native focus target.

Native Search Commands → mask Cancel focus and pending stored-name read focus join the deferred
acceptance list above. Reviewers used only source reads/searches and ordinary Git metadata/diffs.
No tests, checks, scanners, builds, browser work, installations or test-material changes ran.
Source review does not qualify native behavior, emitted sizes, accessibility or publication.
Primary main and its locally recorded origin/main remain `94eb32eaf`; this round performed no push.
