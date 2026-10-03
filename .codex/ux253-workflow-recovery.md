# UX253 — Workflow Recovery and Reuse

## Read first and status

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX251, UX252 and the relevant
subsystem records before editing. Baseline: clean `4de75e3bd15e49315f683d8e067c15fc635e984f`
in `/Users/josenunez/.codex/worktrees/agent-engine-ux/Photo Editor`, branch
`codex/agent-engine-ux`. Main remains `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`.
2026-10-03: six packages implemented, independently source-reviewed and imported locally;
combined architecture SOURCE CLEAR and records RECORDS CLEAR. Saved-selection work remains
architecture-only. Executable qualification remains deferred.

The owner continues broad, substantial, tasteful improvements with many Astra/Sol Fast agents.
Configured routes are GPT-6.1 Sol and GPT-6 Astra with priority/Fast; configuration is not individual
request telemetry. Tests, quick/type/lint/docs/whitespace checks, scanners, builds, browser/smoke
work, dependency installs, new test material and landing gates remain explicitly deferred until
the owner authorizes the end. No main integration, fetch, push or deployment. Git mutations disable
hooks. Source review is not executable qualification; all inherited reader/native/emitted debt stays.

## Coordination and boundaries

Root owns contracts, records, manuals, ADR pricing, Git and serial integration. One whole-checkout
writer per package; other agents may read it. Writers preserve others' changes and return explicit
whole-checkout ownership. Independent actual-source review follows implementation; one combined
review follows the frozen combined tree. No repeated approval rounds for unchanged plans.

Seven independent discovery lanes cover reusable effects, native Save outcomes, checkpoint recovery,
Library version recovery, saved selections, durable-job recovery and Ask local references. Reuse the
seven clean isolated checkouts on `codex/ux253-*` branches from the baseline; preserve prior branches.
Old claims are refreshed: UX243/247 already repaired reference refusal ownership, UX246 already
surfaces unsuccessful version restoration, and UX240 already explains stale Recent fallback.
Those old defects are not new implementation work.

Preserve exact pixel algorithms and native resource/Undo accounting; consent, Stop and provider
boundaries; per-project Cloud opt-in; accessibility, copy modules, lazy boundaries and fixed budgets.
No generic execution, silent retries, schema expansion, timer polling or duplicate operation authority.
Record real capture/import/retention costs and factual premise changes here. No new test material.

## Deferred acceptance

When authorized, repair existing readers without weakening their invariants, then freeze the combined
tree for the shared `npm run gate` per AGENTS (typing, lint, full unit corpus, browser suites, automation,
documentation, census and fixed bundle budgets). Native focus/speech/IME, persistence and outcome
failure paths, Undo/resource disposal, and lazy/retained-memory behavior need their existing relevant
acceptance paths. Nothing in this source-only round establishes runtime, emitted or publication proof.

## Package contracts

Concrete source evidence, exact product ownership, proposed behavior, costs and reader debt follow as
discoveries settle. Root may correct a disproved premise without granting an unsupported package.

### A — Save outcome continuity

Evidence: useDocumentIO.saveProject completes writeFileHandle or calls downloadBlob before Recents,
recent capture, savepoint and notification publication. An observer or cleanup failure then returns
false; SaveProjectAsDialog offers Download Copy again although delivery may already have occurred.
downloadBlob can throw after anchor.click. MRU localStorage errors are already caught, so quota is
not the motivating defect. UX209/245 refusal/cleanup semantics and UX251 admission remain binding.

Sole writer owns seven products: src/lib/project/projectSaveOutcome.ts (new type-only metadata),
src/ui/canvas/hooks/useDocumentIO.ts, src/ui/canvas/CanvasActionsContext.tsx,
src/ui/canvas/CanvasView.tsx, src/ui/layout/MenuBar.tsx,
src/ui/dialogs/SaveProjectAsDialog.tsx and SaveProjectAsDialog.copy.ts. Checkout agent-export-workflow,
branch codex/ux253-save. No other lane owns these products; native source/codec math stays unchanged.

Keep Promise<boolean> conservative, especially Save and Close. Add an optional observational terminal
callback after existing cleanup/in-flight retirement. A frozen receipt contains captured filename,
delivery (download-requested, download-unconfirmed, on-disk), editor completion (complete/needs-review)
and optional existing refusal reason; no document/handle/archive/resource. Latch unconfirmed before
download helper, requested only after return, on-disk only after writeFileHandle resolves including
close. Emit once; callback exceptions cannot change native result. Do not fake successful delivery
after a rejected close, or claim that publication failures necessarily left the document unsaved.

Save As keeps pre-delivery name/error retry. Any delivery reaches a readable terminal receipt with
captured name, browser-arrival caveat, exact secondary reason and Done/Return to Editor. Repeating
Download Copy requires a new explicit visit; no implicit retry. Preserve unlink disclosure and
pending dismissal refusal. Own visit/submission synchronously; obsolete callbacks cannot overwrite
a reopened dialog. Retire presentation without pretending to cancel admitted Save. Use stable focus
seats and event-owned terminal handoff; no asynchronous focus theft.

Cost: bounded metadata and request refs/state, no additional Blob/archive, timer/listener/persistence,
codec import or authority. Type-only bridge stays erased; existing lazy dialog graph remains.
Root prices actual CanvasView/MenuBar/native captures in ADR0068 before import. Existing save IDs
stay manual-only. Reader debt: SaveProjectAsDialog, MenuBar.lazyDialogs, useDocumentIO Boolean and
cleanup/refusal readers, CanvasActions/adapter signatures; retain exact native handle/close fences.
Root updates saving-and-export, documents-and-files and Unreleased. Post-dispatch throw, cleanup
failure, stale visit, duplicate submit, native focus/speech and emitted acceptance all remain deferred.

### B — Interactive Recovery Review in Jobs

Evidence: saveInteractiveCheckpoint retains at most 48 redacted journal records and settlement
evidence within 48 KiB. Interrupted Jobs rows expose only generic recovery advice and cannot open
Agent Run. Existing loadInteractiveRunJob already reads a validated job/checkpoint pair coherently.

Sole writer owns src/ui/automation/jobs/AutomationJobsDialog.tsx and four new siblings:
useInteractiveRunCheckpointReview.ts, InteractiveRunCheckpointReviewPanel.tsx,
interactiveRunCheckpointReview.ts and interactiveRunCheckpointReviewCopy.ts. Checkout
agent-intake-clarity, branch codex/ux253-jobs. No schema/loader/writer/bridge/Workspace/native changes.

Add explicit Review Recovery Checkpoint for interactive rows including interrupted/acknowledged.
Parent-owned single review loads only on demand; expose captured time, recorded counters, chronological
journal, All/Needs Review, uncertain operation, recorded reload prerequisites, Refresh and existing
eligible recovery handoff. Proven mutations are receipt counts, never edits kept; omit the misleading
external-effect headline. No goal/pixels/document locator exist; invent no live-source correspondence.

Retain bounded scalar projection plus jobId/updatedAt/digest, not native job/resource objects. Fence
settlements by exact visit/session/request/job. Close/replace/refresh retires publication; the existing
non-abortable native read may finish. Row reparenting is valid. Refresh can keep older capture labelled
honestly; missing/corrupt is unavailable. Timestamp drift marks stale but absence is no freshness proof.
Target Results and Recovery Review are mutually exclusive. DOM connection serves focus only.

Review handoff rereads and requires exact reviewed digest, eligible paused status and no recovery/
quarantine evidence before existing digest/foreground bridge. Changed checkpoint requires explicit
refresh. Existing row handoff remains. No Retry/Resume/automatic read/new authority. Small operation
copy mapping avoids importing protocol/catalog/Agent Run UI merely for labels.

Cost: two native reads and existing validation per explicit load; one compact projection, transient
old/new during refresh, small request refs/state, no timers/new subscriptions/resources/persistence.
Target component <=8 ports where honest; actual costs recorded later. Root updates automation-recipes
and architecture/Unreleased. Debt: Jobs recovery, focus, dependency/artifact readers; native digest/schema
readers remain exact. Held reads, digest drift, unavailable records, modal exclusivity, focus/speech
and emitted fit remain unrun.

### C — Choose recovery checkpoints

Evidence: UX251 RecoveryReviewDialog offers whole-list Restore All/Discard. Current native restoration
accepts arrays in newest-first inventory order and can hit tab/memory caps before a wanted older
checkpoint. Let users restore chosen checkpoints and retain unchosen ones for later review.

Writer owns only src/ui/canvas/hooks/useRecoveryReview.ts,
src/ui/canvas/overlay/RecoveryReviewDialog.tsx and src/ui/canvas/recoverySessionCopy.ts in
agent-crop-workflow, branch codex/ux253-recovery. Root owns the minimal CanvasView JSX forwarding
after A returns and is imported; C never edits CanvasView. No native restore/persistence/cleanup edits.

Add checkboxes, Select All/Clear Selection/count and Restore Selected, fresh visit initially empty.
Keep Restore All and explicitly name existing destructive action Discard All. Selection belongs to
exact review/row identity; clear on new review/close/unmount. Capture selected eligible sessions once
before await, keep stable pending controls and dispatch through existing native callback only.
Completed selections disappear; failed selected rows remain checked; unchosen rows stay unchecked.
Never count unchosen as failed. Restore return retained means failed attempts, not the entire offer
inventory: merge unchosen controller offers with returned failures, exclude open/handled identities,
deduplicate and preserve review order, also after thrown completion. Closed review never revives.

Retention: keep unchosen payloads only in controller.offered during await; Close releases them at once.
Only admitted chosen array may remain with native work. Metadata O(n); current writers cap24 but merged
loader does not slice, so no unconditional reader bound24. No pixel/archive copies, module/dependency,
timer/listener/subscription/schema. Native restoration, limits, Undo, precision, handled cache and
checkpoint deletion unchanged. Selective discard is excluded: delete-by-tab lacks exact version
freshness for every legacy offer. Root records actual priced hook/Canvas seam in ADR0068, updates four
existing recovery manual sections, architecture's stale eight-tab/archive prose and Unreleased.
Existing recovery dismissal/Hub/tab/gateway/partial-result readers plus new chosen-set acceptance are
deferred; no test material now. Native retention, subset/partial outcomes, focus/speech/fit and emitted
proof remain unrun.

### D — Reviewed portable Looks

Evidence: Properties Save Look captures IDs only and submits the live entire stack, silently excluding
unsupported/LUT nodes; void save closes even if persistCustomPresets swallowed a storage refusal.
Delete has equivalent reappearance risk. applyLookPreset announces success after a void native call
without using the existing effect browser's publication proof.

Sole writer owns src/ui/panels/PropertiesPanel.tsx, three new properties satellites
useSaveLookWorkflow.ts, SaveLookWorkspace.tsx, saveLookCopy.ts, new src/lib/effect/lookPresetCapture.ts,
src/state/slices/presetSlices.ts, src/engine/ops/presets.ts and only public type/composition wiring in
src/state/editorStore.ts. Checkout agent-inspector-ux, branch codex/ux253-effects. Native effect draft,
applyPresetDefinition and History/resource algorithms stay exact. Saved-selection native design is
held separately and receives no overlapping writer grant.

Use existing effectBrowser admission after blur settlement. Capture detached ordered portable params,
node IDs/indices/strength/enabled; show excluded rows/reasons without cloning LUT/unsupported payloads.
Default all portable nodes included; permit explicit subset without source reorder/mutation. Save exact
reviewed capture. Same-owner source edits show stale guidance with explicit Refresh Capture; refresh
selects all portable nodes from the new capture and says it replaced the selection. Permanent owner
departure retires old presentation, including away/back. Preserve UX251 recovery and isolation gates.

Typed save/delete outcomes publish only after successful existing-key storage write. Reserve one
candidate identity across Retry; avoid duplicate append. After notification throw, use exact attempted
candidate/list evidence; never roll back a newer list or assume no write. Refused/uncertain save retains
name/subset/capture and honest explicit retry; failed Delete remains open. No stronger disk-durability
claim than successful browser storage write. Successful result exposes actual ID/deduplicated label
outside filtered chips; Show Saved Look explicitly reveals existing Looks and clears query, without
audition/application. Apply uses existing admit + undo.observeMutation for truthful success/Undo.

Keep existing portable {id,label,nodes}, key, loader, deterministic instantiation, native append/Undo,
legacy saveCurrentLayerAsPreset compatibility and last-writer cross-window limitations. Capture is
proportional supported params + metadata + included IDs, no strong Document/Command/pixels/LUT/GPU.
Use weak owner witness and one scoped observer if needed, release on retirement. Existing lazy panel
residency; no full manager/import/export/cross-layer binary semantics, new routing or budget changes.
Root prices actual native/Properties seam and docs. Existing preset persistence, slices/store, panel
Save Look/footer residency, audition/Undo/admission and public-surface readers require later migration;
do not edit them. Storage failures/reentry/Retry, capture refresh/departure, focus/speech/emitted costs
remain unverified. Snapshot API shape may be refined with a recorded source-backed explanation.

### E — Fresh Library version recovery

Evidence: UX246's always-mounted Restore ConfirmDialog retains the error from V after Cancel and
shows it when opening W; new Confirm is its only reset. UX252 work reservation remains mandatory.
Add a fresh target-owned confirmation and direct observational View Versions after refusal/uncertainty.

Sole writer owns src/ui/projects/ProjectDetail.tsx, projectDetailCopy.ts and new
ProjectVersionRestoreDialog.tsx. Checkout agent-reference-lifecycle, branch codex/ux253-versions.
No libraryStore/DB/planner/chosen-set/shared Dialog changes. Capture scalar project/ref/version/title
and existing immutable description. Mount only for explicit target; four typed ports target, restore,
matching close, View Versions. Preserve alertdialog, safe initial Cancel, blocked outside/Escape,
no X and pending disabled actions. Changed closes; no-op/missing says not restored while mounted;
rejection says unconfirmed, may already have changed. Offer View Versions/Close, no direct automatic
or same-visit mutation retry. Reopening an available version starts fresh.

View Versions checks same current project and snapshot-backed ref, explicitly reveals filtered ref
without clearing chosen IDs, opens existing controlled Versions popover including empty state.
Unavailable/busy keeps truthful result. This observes current displayed cache, not a fresh durable
read: no hydrateLibrary (maintenance side effects), new strict loader or rollback. Keep stable original
Versions trigger for Close; guarded close restoration yields to connected Versions focus owner.
Retire on unmount/navigation; admitted native restore may settle but cannot close a replacement visit.
Use existing shared document-work reservation. One bounded navigation observer only if needed.

Cost: small phase/attempt/lifetime state, popover-ID state/trigger ref and scalar target (five-version
native list bound); no pixel/tile copies, schema/network/timer/persistence. Report actual captures;
ProjectDetail outside ADR0068 seven. Root updates project-hub/Unreleased. Deferred Detail interaction/
source/satellite, offline/culling and UX246 changed-mock readers preserve exact IDs/native semantics.
Focus handoff/speech, publication throws, persistence timing and emitted proof remain unrun.

### F — Ask reference selection guidance and local recovery

Evidence: shared ReferenceTray comparison-purpose copy conflicts with Ask inspection-only scope.
Typed admission failures become generic Context feedback, which can appear inside an unrelated open
Save form while the usable reference picker has no pending/refusal guidance. UX243/247 lifecycle is
already correct for its documented boundaries; preserve exact owners, resources, URLs and returns.

Writer owns four existing products in src/ui/automation/agentRun/creative: partner/context/
projectContextController.ts, ProjectContextWorkspaceAdapter.tsx, contextCopy.ts and
references/ReferenceTray.tsx. Checkout agent-layers-ux, branch codex/ux253-references.

Add localReferencePending derived from existing ReferenceOwner.pending at every existing snapshot
write, and localReferenceFailure (capacity-refused/invalid-input/unavailable/null). No second owner.
Fresh select/retirement/removal clears local refusal. Map only exact-current admission/URL/publication
failures here; selection failures no longer use unrelated general failure. Ordinary Context failures
retain their existing channel and cannot erase local refusal. Keep derived global busy and all
UX247 notification, teardown, Strict reconnect and exact release fences intact.

Adapter shows pending, local refusal, published reference+URL readiness, or empty in that priority.
Supply inspection-only purpose before/after selection, remove duplicate withheld paragraph, and use
existing admission constants for PNG/JPEG/WebP, <=8 MiB encoded and <=2,097,152 pixels decoded guidance.
Capacity cannot identify which bound failed; invalid-input does not diagnose a specific decode error.
Same picker gives explicit choose-again/another recovery; same-file reset remains. Never infer ready
from returned Boolean. Tray accepts optional purpose/guidance/status and described-by IDs; defaults
keep CreativeReferencesPanel comparison behavior/actions unchanged. No autofocus effect.

Cost: two snapshot scalars, three optional strings, one ID/text association, bounded copy/branches;
no new request/ref/effect/subscription/timer/image/DB/provider authority. Four products outside ADR0068.
Root updates Ask manual/Unreleased. Existing controller/adapter Strict/form/default tray/comparison
browser readers remain deferred; no mandatory migration currently identified. Native selection,
capacity/decode/URL failures, open Save forms, reentry, retry/removal, focus/speech/fit and fixed emitted
limits remain unqualified.

## Implementation refinements and actual costs (2026-10-03)

A adds an eighth granted product, src/ui/canvas/hooks/projectSaveCopy.ts, for native refusal copy.
This avoids a native-to-dialog runtime edge; projectSaveOutcome stays type-only. Two post-delivery
tab-change reasons now describe observed delivery and request editor review without asserting an
unproven unsaved state. Boolean authority and refusal ordering stay. Actual candidate is eight
products +154/-51. Native save keeps22 dependency ports and reads approximately38 runtime outer
bindings, with one new copy formatter; four scalar attempt fields plus one immutable receipt after
cleanup. Canvas adapter still reads1. Menu adds1ref/1state; manual open7, predicate2, close3, submit2.
Dialog6refs/3states/1layout replace3refs/2states/1effect; manual submit14, ownership5, close4, outside
focus3. Stable mounted readOnly/aria-disabled controls preserve focus instead of async focus movement.
No new Blob/document/resource/timer/subscription. Candidate is returned for independent source review;
formal counts, typing, native accessibility, observer/cleanup failures and emitted costs are unrun.

A independent native/UX actual review is SOURCE CLEAR. Closed mounted Save As retains its last
compact receipt until next keyed visit/unmount; no file bytes or resources are retained. This
refines the initial close-release expectation. Required reader migrations also include the visit
predicate, stable-seat focus/disabled assertions and native tab-change copy. No checks were run.

A imported from 1b9e5299 as 0b171fc98 after source clearance; eight products +154/-51.

F actual independent review is SOURCE CLEAR, four products +45/-13. No mandatory reader migration
identified. Selection startup now preserves unrelated general failure along with later local
failures; this deliberate channel isolation refines the discovery packet's old startup-clear
suggestion. Native lifetime remains unchanged. Two snapshot scalars/three optional props/one extra
useId; bounded suffix-ID array per render. Disposal directly reads referenceOwner, so its manual
outer count grows16→approximately17 (correcting writer's unchanged-count estimate). No new request,
effect/subscription/timer/image/persistence. All native/typing/emitted acceptance remains unrun.

C independent review cleared controller/native semantics and found the three-action footer needs
wrapping. Root adds component-local flex-wrap after whole-checkout return; no shared style/native
change. Actual lexical prices supersede the writer's narrower local-only count: whole seam18→19,
inventory review10→11, select4, eligible4, runner10, settlement10; callback hooks4→6. State/ref and
lifecycles unchanged, dialog props7→9/no hooks. Metadata O(n), no unconditional reader cap24, no
new payload copies. Root's two Canvas callbacks integrate only after A has returned/imported.

C wrap correction is SOURCE CLEAR. Root imported 106a7408 as 10e0fda57 (three products +137/-36)
and added the one-line Canvas prop forwarding in d670c538 after A; combined review covers that seam.
F imported ac9d9db9 as deae1234f. B is independently SOURCE CLEAR and imported 29bd3071 as f7443ea3f,
five products +578/-9. Native database/digest/bridge remain unchanged. B projection retains11 scalar
fields and at most48 journal rows of10 scalar fields; the presentation48 bound deliberately matches
the native limit and must be revisited with any native change. Hook3refs/1state/1layout/9callbacks,
view6props/1filterstate/1effect/1memo, parent4callbacks. One capture with temporary replacement;
native non-abortable reads may finish. No new resources, polling, subscriptions or persistence.

Saved-selection follow-up architecture confirms additional source constraints: raw slice set/get
bypasses native document transitions, allowing map changes during native Save's document-only fence;
oldest-key eviction does not consult open tabs or retained per-tab History. A prospective repair
needs atomic target-only document/map/History publication, separate compressed-buffer billing and
byte/key reservations across live and replay-retained data. Recommend fixed256 MiB over deduplicated
live+retained union and no eviction of open/replay-owned keys, with explicit capacity refusal. These
are design recommendations, not adopted native behavior. Full recovery/Library persistence requires
separate additive format/cap decisions. No product writer/grant or completion claim for G.

E independent actual review found and closed one trigger-witness gap: controlled View Versions can
reveal/remount a filtered tile without clicking its trigger. Parent now captures the exact controlled
project/ref trigger on mount, so a following Restore visit returns to the fresh connected trigger.
One Boolean and one two-binding callback; no added lifecycle/native change. Final three-product
candidate +180/-34 is SOURCE CLEAR. Parent adds one popover state, two refs, two layouts and one
scoped Library subscription; satellite has four ports, one phase state, three refs and one layout.
Targets are scalar; error reasons capped 1,024 characters. Manual native adapter3, View Versions8,
begin7, close2, close-focus4, popover approximately5, satellite confirm7 (review convention includes
runtime imports, excludes intrinsic globals). Native restore/store/chosen-set data remains unchanged.
Reveal/remount focus joins the existing deferred Detail/source/interaction/offline/culling debt.

E imported fd9b43ac as e350dc7ee. D returns eight products +384/-159 for independent architecture
and UX actual review. Public saveLookPreset(candidate) returns typed results; legacy void save is
source-compatible, delete returns typed result. One reserved candidate survives Retry; explicit
Refresh starts a new capture/candidate with uncertainty warning. Hook has four semantic arguments,
one state, five refs, two layouts and one capture-scoped store observer. Workspace seven ports,
one ref/ID. Parent removes two states, one ref, one passive effect and save selector. Retention is
detached supported params, metadata, included IDs and candidate subset references, weak Document
witness, temporary old/new capture overlap. Actual manual module reads: hook11, Workspace15;
open9/save9/refresh8, observer setup7/callback6, close3/current3/show5, render guard4/cleanup3,
slice save6/legacy6/delete3, parent apply10/native2/owner4/reveal4/delete4, row map8. Formal counts
and emitted costs remain unmeasured. Required public-surface JSON and Save review/footer/readers
remain deferred along with all previous UX249/251 native debt.

D actual reviews hold integration for one consolidated correction pass: detach both public
saveLookPreset input and returned objects from mutable stored preset data; wrap the three-action
footer; guard implicit submission during IME composition; show Save/Refresh admission refusal in
the review rather than only the obscured parent; and reveal the exact saved Look with event-owned
scroll/focus and no audition/application. Existing native apply/draft/History code remains unchanged.
Actual retention and capture prices above are preliminary until the writer returns these repairs.

D correction writer returned all eight products and whole checkout. The root's staged Git receipt
is +469/-161, superseding the writer's textual-diff estimate +470/-162. Focused native review is
SOURCE CLEAR: public ingress and receipt each deep-copy portable node parameters, and success
requires the exact attempted list plus matching contents. The source capture, stored selected-node
copy and detached receipt coexist; candidate/result share that receipt. Retry temporarily adds new
ingress/receipt copies. Whole-list persistence and selected-content identity comparison serialize
their respective data. No document/pixel/LUT/Command/GPU retention is introduced. Native save6,
legacy7, delete3 and detach1 are manual outer-binding counts excluding intrinsic globals. Hook now
has one state/six refs/two layouts and one scoped observer; Workspace two refs/one ID; parent adds
one layout to consume the exact-ID reveal on its first commit. No timer or additional subscription.
Focused UX review also returns SOURCE CLEAR for IME, modal refusal, no-audition exact result reveal
and footer wrapping. Alias mutation, retry identity, reentry, native focus/IME and all existing reader/emitted
qualification remain unrun. Presets-and-Looks manual now distinguishes these Look outcomes from
unchanged Layer Styles/Type Styles storage-error suppression; those families remain follow-up work.

Final manual D prices: module11, open9/save10/refresh8, observation setup8/callback7, show7/consume4,
close4/current3, render guard4/cleanup4, parent first-commit consumer5, Workspace module15/props7,
row map8/form submit3. Native reviewer counts seven bindings in legacy Save (activeLayerOf, get,
captureLookPreset, includedLookNodes, customPresetLabel, createId, saveLookPreset), superseding the
writer's six. Presentation modules total 312 lines; the capture helper adds 43. D imported from
a9ab29b1 as 5447c72b4, eight products +469/-161, with explicit whole-checkout return before staging.

## Combined source freeze

Product freeze `5447c72b44c1c6931e09e5195e8b490f6bb36a9f` contains 31 products +1564/-304 against
`4de75e3bd15e49315f683d8e067c15fc635e984f`. Every A–F package has independent actual-source clearance;
root integrated serially, with A before C's shared Canvas wiring. Combined architecture and records
review are clear. Products remain unchanged from the freeze.

| Package | Isolated product commit | Imported product commit |
| --- | --- | --- |
| A — Save outcome continuity | 1b9e5299 | 0b171fc98 |
| B — Interactive recovery checkpoint review | 29bd3071 | f7443ea3f |
| C — Chosen crash-recovery checkpoints | 106a7408 | 10e0fda57 plus Canvas wiring d670c538 |
| D — Reviewed reusable Looks | a9ab29b1 | 5447c72b4 |
| E — Fresh Library version recovery | fd9b43ac | e350dc7ee |
| F — Ask local reference guidance | ac9d9db9 | deae1234f |

No test/check/scanner/build/browser/install/new test material, main integration or publication has
occurred. UX244–252 and earlier debt remains open in addition to this package's recorded reader,
native, persistence, resource, formal-capture and emitted-budget obligations. Source clearance is
not qualification. The broader Astra/Sol Fast improvement loop remains active.

### Final local checkpoint

Combined architecture review returns SOURCE CLEAR for the complete 31-product freeze. It confirms
A/C Canvas forwarding, conservative Save and Close authority, Jobs/Target Results mutual retirement
and exact recovery handoff, detached Look ingress/receipt ownership and existing admission/Undo,
Library work reservations and fresh target visits, and isolated Ask reference failure channels.
No required product correction or additional reader migration emerged beyond the recorded debt.

Independent records review returns RECORDS CLEAR after three small manual corrections: checkpoint
filter uses All, failed restores remain checked, and failed discards remain available to retry.
PLAN, index, Unreleased, architecture, ADR pricing and nine changed manuals align with A–F.
The source freeze remains `5447c72b44c1c6931e09e5195e8b490f6bb36a9f`; final changes are records only.
All seven isolated checkouts and integration HEAD were clean before these final manual/receipt
edits. Primary main remains clean `b2ddd3c18cad99ff3353c9f11f2af382e8aff411`; the final process
inspection found no matching Photo Editor execution job. No remote refresh or publication occurred.

All executable and native acceptance remains deferred: existing reader repairs, type/lint/docs
checks, full tests, browser/native focus and IME, failure/reentry/publication evidence, persistence,
resource accounting, formal captures and fixed emitted budgets. No new test material was created.
The loop remains active; this checkpoint does not declare the owner's improvement round finished.

### G — Saved-selection metadata, architecture follow-up only

Discovery confirmed Save/Replace/Delete changes only the session-global savedSelections map, without
document dirty/revision/History. Native .gimpshop Save serializes it, but clean Close can skip prompting,
so later saved-region changes can be omitted from the file. Cold lazy dialog intent captures only mode,
allowing a different live document to become its source. Existing irreversible replacement/deletion
copy is honest; no implemented Undo repair is claimed here.

A full reversible repair needs exact atomic document+target-map publication and byte/key reservations
across per-tab History and global caps (8 entries,32 MiB/entry,64 MiB/document,24 keys,256 MiB/session).
Whole-map Undo could overwrite another tab; undoing deletion after another consumes capacity can
overflow. Existing retainedSelectionBuffers is overwritten by native billing, so compressed-record
accounting cannot be casually added there. Tiled recovery/Library snapshots also omit this map.
No writer is granted while these native accounting/replay decisions remain unresolved. Record as a
substantive follow-up, not a completed persistence fix or a reason to substitute cosmetic work.
Preserve existing Save reviewed-local/Delete manual-only/Load agent-run tiers and command IDs.
