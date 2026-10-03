# UX256 — Workflow Depth Across the Editor

## Read first and current status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, the completed local UX255 receipt and
the relevant subsystem specifications before implementation. Starting integration commit is
`4b8d7b5d9b17fdd13bc0e781963ce280a43a4772`; published main remains qualified at
`94eb32eaf2e58707d911c5d3901d878ed872cf7e`. UX255 is source-reviewed but unqualified.
Its eight packages and recorded end-of-round reader migrations remain commitments.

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
which writer caused it; different text permits separate Rename Again or Use Stored Name. Missing
and failed reads remain distinct. Never hydrate broadly, recreate projects or retry on blur/render.
Permanently retire presentation on relevant host/project/section/Cull/automation departure and
unmount, including away/back. Admitted writes may finish; late results cannot reopen or navigate.

No schema, Cloud consent/sync, native editor History, resource/byte or other project-field changes.
No atomic cross-tab conflict claim. Retain only scalar IDs/names/phase and opener/generation;
native operations transiently hold their existing capped project rows. Names have no dedicated
character cap, so fixed string count is not a byte bound. Scoped Library/editor observation only,
no polling/timer; existing lazy hosts retained. Estimate callbacks6–10 outer reads; actual costs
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
epoch/History and a connected visible matching row, then focus/reveal it without mutation, preview
or capture. No saved numeric index authority or asynchronous focus continuation. Preserve existing
snapshotWorkflow.jump as the explicit confirmed return, effect-draft refusal and reconciliation.
Enable search for named baseline snapshots, retain keyboard/IME and one roving seat. Copy Summary
still describes actual visible timeline rows. UX255 Clear History and native commands/storage/
resource accounting/thumbnail keys remain untouched. Session snapshots are not pixel archives.

Projection estimate O(N+B), B≤24; retain name/ID references and matching membership, no earlier
History owner, image or new listener/subscription/timer. Reveal estimate10–12 outer reads; report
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

Reuse the32 completed outcomes plus latest summary, existing pending map and explicit read; pending
jobs across distinct IDs remain inherited uncapped work. Retain scalars, not job graphs/targets/
pixels/handles. No new observer/timer/automatic I/O/import boundary. Bridge estimate6 outer values;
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
Preparation outer reads may rise from about11 to13–15; report actual manual cost and use a local
seam if that clarifies ownership. No eager codec import. All byte/closure/native results unmeasured.

Deferred: three initial routes and revised formats, release-before-reprepare, late completion,
close/reopen/duplicate/IME, failure and terminal receipt, filename handling, keyboard/focus/speech/
responsive/touch, native bytes/resource life and emitted budgets. Existing vector-io editor canary
may need presentation-reader migration while retaining its byte oracle. Manuals: saving/export,
documents/files and accessibility. Root will reconcile the manual's stale PSD layer-style claim
against native capability metadata; no new codec capability is implied.
