# UX267 — Complete Everyday Workflows

## Read first and baseline

Read AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and the relevant UX255–UX266 records.
Integration begins clean at `7a561c80ce7e2001e3ce4546560c8f18adbf9a56` on codex/agent-engine-ux.
The prior round is complete locally after source review; its runtime and reader debt stays open.
The previous qualified release is `94eb32eaf2e58707d911c5d3901d878ed872cf7e`; main stays there.
All eight reused implementation checkouts are clean at entry. No owned CLI writer, test, build or
browser process remains; the unrelated remote exec-server is outside this package.

## Constraints and ownership

1. Use only GPT-6.1 Sol / GPT-6 Astra leaf CLI agents with service_tier="default" explicitly set.
   No priority routes, recursive agents, global settings changes, Luna or Terra.
2. The owner defers every test, quick/type/lint/docs/whitespace check, build, browser/app execution,
   smoke test, install, scanner, new test material and landing gate. Ordinary Git metadata and
   source search/inspection/independent review are allowed. Never claim runtime qualification.
3. Root owns this spec, PLAN, manuals, CHANGELOG, ADR0068 costs, shared routing and all Git mutations.
   One writer per checkout; require explicit ownership return and integrate serially. Disable
   hooks for local commits. Keep earlier branch histories and unrelated worktrees intact.
4. Preserve native algorithms/pixels, data/Undo/resource accounting, accessibility/focus/IME,
   consent/Stop/provider/Cloud boundaries and approved byte limits. Optional heavy UI stays optional.
   Price protected-parent seams manually before import; measurements remain deferred.
5. Work broadly on coherent complete workflows with evidence. Do not repeat completed features,
   add redundant review steps or make cosmetic churn merely to keep a lane busy. Record material
   falsifications and deviations here. No new authority or implicit retries.
6. No fetch, main integration, push or deployment during this improvement round.

## Discovery

Eight independent lanes inspect navigation/tools, Layers, Properties/effects, Project Hub/Library,
export/save, History/recovery, Agent Run/durable jobs and Ask. Each proposes its strongest useful
bounded package with source evidence, before/after behavior, explicit files, native boundary,
resource/lifecycle/closure/routing costs and pending readers. Root records accepted designs before
implementation. A lane without a strong proposal may decline; useful scope sets concurrency.

## Pending acceptance

All UX255 onward executable and browser qualification remains UNRUN for this combined tree.
On explicit owner closeout, reconcile existing readers without weakening assertions; freeze the
combined tree and run the repository's one shared gate (types/lint/contracts, unit corpus, both
browser suites, UI census, automation/artifacts/docs and emitted/offline budgets), plus authorized
native Undo/pixels/persistence/export, focus/IME/speech and app smoke acceptance. Live providers,
hosted services and publication retain separate evidence. Source reviews are not substitutes.

## Admitted packages

Root admits the following packages from the independent source reports. Reports are retained under
`/private/tmp/photo-editor-ux267/<lane>-discovery.txt`; measured acceptance remains deferred.

### B — Apply a complete style preset to selected layers

Evidence: Inspector applyLayerStylePresetDefinition appends only to activeLayerOf(document), while
the existing selection workspace can collect a complete set. Suggested design: Style Selected
Layers opens an optional review, selects an existing built-in/custom preset, shows complete target
membership/ancestry and appended style metadata, then applies once in one native Undo command.
Preserve append semantics, existing styles/IDs/params/order/enabled flags and fresh IDs per target.
No replacing styles, editing presets, automatic preview or repeated-apply loop. Include filtered,
hidden and collapsed explicit members; group/adjustment refuses the entire set. Preserve existing
style-metadata lock policy (do not import geometry restrictions blindly). Bind exact document,
epoch/revision/History/bridge, selection/edit targets, native methods and preset definition.
Validate exact appended successor with fresh publication witness and legitimate History trimming;
reject unrelated normalization. No-op/cancel write nothing, uncertainty has no blind retry.
Ownership: LayersPanel narrow mount, new useLayerStyleSelectionWorkflow/copy, layer-style-selection-lazy
workspace/model/copy, lib/layer/layerStyleSelection and state/slices/layerStyleSelectionSlice.
Root owns editorStore composition and four-consumer optional routing. Inspector/preset storage/
shaders/Canvas/automation stay read-only. Estimate resident aggregate state/3–4refs/2layouts,
one visit subscription and presentation ownership; optional choice/search states/focus refs.
Retain selected scalar rows plus chosen preset, weak native owners; paginate without dropping
membership. Uncapped native names/stacks/preset lists and O(targets × styles) native work remain.
Price captures/lifecycles before import; all public store, atomic Undo/Redo/style IDs, normalization,
race/focus/IME/speech/layout/residency acceptance and new reader material remain deferred.

### D — Delete one exact saved Library version

Evidence: agentRunRestorePoint tells a full five-slot inventory to delete a version, but the
Projects version menu offers only Open Copy/Restore/Review. Suggested design: Delete Saved Version
reviews one exact dated state and confirms logical removal, retains typed outcome and offers View
Versions. Existing visual review is the pixel-inspection path. No claimed physical byte saving.
Use existing mutateProjectTileReferences, with fresh transaction preimage and detached expectations
binding project incarnation, ref identity, current head, complete inventory and version fields.
Preserve current head/all other versions/metadata/collections/live tabs/Undo. Refuse ambiguous or
changed identity and preserve-head duplicates. Respect existing work/version reservations and
automation isolation; source-inspect every native reservation boundary before coding. No physical
snapshot deletion from UI. Storage exception may follow write: report unconfirmed and observation
separately, never infer this attempt succeeded solely from later absence or replay blindly.
Ownership: libraryVersionActions.ts planner/types; libraryDb.ts narrow facade; libraryStore.ts typed
action/cache acknowledgement; new projects hook/copy and version-review-lazy body; ProjectDetail.tsx
entry/mount/modal/busy/reservation/focus wiring. Writer also corrects agentRunRestorePoint destination
copy only if needed. Root owns docs/costs. No schema/Cloud/provider/native editor changes.
Estimate 2states/3–4refs/lifecycle and attempt-scoped observations/departure listeners; one target
with at most five scalar version records, weak opener. Existing Library whole-row/reference
traversal, cleanup journal and refresh costs stay explicit. Existing version-review optional route.
Defer version/tile/public API readers, native transactions/reservation/race/cleanup/quota/persistence/
focus/IME/speech/layout/offline qualification. If reservation protection cannot be established from
existing native boundaries, return that fact before widening or silently bypassing it.

> **DEVIATION (implementation, 2026-10-03):** selective version deletion is held, with no files
> changed. Same-window work leases and exact Library inventory cannot observe a pending Jobs
> restore intent in another window; refusing current-head duplicates protects only the pre-install
> reservation form. A Jobs intent and Library restore use separate transactions. Root will not
> weaken that reservation contract or add a racy pre-read. An alternative Library workflow is
> under discovery; expanded shared reservation design is outside this batch.

### E — Reusable export delivery presets

Evidence: presetCandidate/fingerprint/Modified omit companions, inclusion and byte limit;
applyPreset clears companions/includes all and preserves ambient byteLimitDraft; saved JPEG-normalized
background loses authored transparency relevant to companion formats. Suggested design: extend
named presets with a versioned bounded delivery record covering companion formats, every retained
size's inclusion, authored background and normalized maxBytes|null. Existing save/replace/apply
flows review and restore the complete setup; validate eight selected file bound and format support
before publication. Invalid extended records refuse intact, no lossy repair. Preserve exact legacy
witnesses until an explicit write; legacy meaning is primary-only/all-sizes/unlimited. Restore byte
limit in Bytes and clear editing/composition state. Coordinate primary reset effect so applying a
preset does not erase restored companions. All fields affect Modified/replacement retirement.
> **DEVIATION (admission, 2026-10-03):** previous rounds intentionally left companions/inclusion/limit
> outside presets. This round includes those settings to make repeat delivery coherent; width sets
> remain relative scales/suffixes, not saved absolute-width intent.
Ownership: lib/export/workspace preset types/factory/parser only; exportPresetInventory;
new exportDeliveryPreset; dialogs ExportDialog narrow wiring, exportWorkspaceModel, ExportPresetPanel,
exportWorkspaceCopy/exportFormatSetCopy and new delivery summary. Existing useExportPresetInventory
may be adjusted only if needed for same bounded persistence contract. No encoders/pixels/source
admission/Save authority changes. Root owns docs. Existing lazy graph, no new family or caps.
Estimate no new lifetime except possible apply-arbitration ref; 12stored+12session records, ≤8flags
and2companions each, retained 65536UTF16-unit inventory-read ceiling. Full naming/format planning/manifest,
Remaining/Stop/source correspondence remain unchanged. Price actual data/lifetimes. Defer schema/
legacy/unknown/conflict/session fallback/reset ordering/transparency/byte limits/selection/IME/
focus/speech/runtime/budget readers and UX266's scoped PSD report canary repair.

### G — Recoverable settled-run recipe handoff

Evidence: ordinary ApplyRunToProject uses forgiving inventory/void persistence, generates another
recipe ID per press and repeats addCurrentDocument when navigation fails. Suggested design:
Save Recipe & Open Automate Project retains one detached attempt, uses strict inventory/append
acknowledgement and separates recipe persistence, photo-addition report and project navigation.
Explicit Check Saved Recipe reads exact ID/full content. A deliberate storage retry preserves
identity and never replaces unreadable/conflicting inventory. Parent returns typed known project
identity/navigation status; navigation-only recovery never adds the document or remints a recipe.
If no project identity is obtained, retain recipe details and ordinary Hub navigation. Existing
Library append discards durable acknowledgement: describe this honestly rather than claiming photo
durability. Bind settled run/ledger and current visit, retire Stop/Clear/departure/replacement/
Undo invalidation; issued native work settles. Preserve UX220 monotonic close/reopen, project
target locking, canary/explicit queue, all-or-refuse provenance/expression and no automatic retry.
Ownership: workspace ApplyRunToProject ordinary ADR0028 bridge only; new handoff hook/types/copy/
result; AgentRunWorkspace typed parent handler/navigation-only seam and run/AgentRunDecisionRegion
forwarding. Root owns docs/ADR cost. Recipe native storage/minting, addCurrentDocument, Library,
Jobs/coordinator, Ask and CR9/Series stay read-only. Existing Agent residency, no new family/cap.
Estimate1state/~3refs/retirement layout, reuse pending close observation. ≤64Ki UTF16 aggregate
detached recipe/comparison text, checked before copy; no pixels/native graph/handle/URL retention.
Native inventory parsing/serialization and snapshot cost remain separate. Price parent captures.
Defer strict storage/conflict/duplicate stages/late settlement/retirement/native resource/focus/IME/
speech/residency readers, including old tests expecting void writes and a second save per choice.

### H — Edit saved written questions and vetoes

Evidence: Context inspection can reuse/stage/resolve records but cannot revise saved words, while
native saveProjectContextRecordV1 already supports revision-bound updates; three question slots
make delete/recreate harmful. Suggested design: Edit Saved Words shows original and proposed text,
240code-unit native limit, exact kind/reference/origin/resolved status preserved. Save changes one
record; cancel and unchanged Save do not write or invalidate context. Refusal/drift keeps inert
authored words and requires explicit re-review, no merge or retry. Use controller's existing write
path and preserve original assignmentId. It invalidates installed context before storage settles:
disclose withdrawal after refusal and do not promise candidate preservation/reinstallation.
Bind exact controller/project/record and project/dependency revisions/digest/payload; revalidate
ownership, inventory and competing operations; pass captured revisions to native transaction.
Storage acknowledgement differs from refresh. Departure retires UI/actions, not issued IDB work.
Ownership: context ProjectContextWorkspaceAdapter launcher/mount/form predicates;
projectContextController narrow update/acknowledgement; new useSavedContextWordsReview/
SavedContextWordsReview/copy. Storage/parser/inclusion/composer/host/Activity/runtime/regions/
Series/provider stay read-only. Root owns records/manuals/capture price. Existing Agent graph.
Estimate1aggregate state/2refs/layout and dialogID/compositionref, reuse controller observation
without new subscriber. ≤480textunits original+proposal plus scalar IDs; old refresh preview-URL
cost remains. Price actual counts. Defer controller/Adapter/Context/Activity/native CAS/capacity
readers and persistence/no-op/refusal/race/IME/Undo/Escape/focus/speech/budget acceptance.

### A — Positioned geometric selections

Evidence: Marquee supports fixed dimensions but not document-space X/Y, leaving positioned shape
creation pointer-only. Suggested design: Create Shape Selection in Marquee opens optional numeric
geometry/rectangle-or-ellipse/combine/feather review; seed native options and current bounds or
bounded origin box, explaining a new shape rather than reconstructing irregular coverage. Refuse
nonfinite/out-of-document values rather than silently clamp. Draft/open/cancel allocate no mask.
Apply once uses exact native rasterizeRectangle/rasterizeEllipse → feather → applySelection sequence.
Bind document/epoch/revision/selection/History/tab/bridge/native method and full private activity
predicate; install retirement synchronously before import. Preserve native identical-coverage
History semantics; exact publication witness including legitimate trimming confirms, uncertainty
does not retry/Undo automatically. Selection is document-wide, with no invented layer lock fence.
Ownership: new layout ShapeSelectionHost/useShapeSelectionWorkflow/shapeSelectionCopy and
shape-selection-lazy dialog/model. Root owns ToolOptionsBar one Marquee mount using existing
actions.isCanvasEditActive and four-consumer non-Agent family. Canvas/interaction/store/math/resource
billing stay read-only. Estimate1state/~4refs/≤8callbacks,≤2visit store observers/presentationobserver/
~5departurelisteners, optional draftstate/compositionref/focuslayout. Native full masks cost4WH
each plus feather/combine allocations, no preview loops. Defer all raster/AA/feather/combine/null/
Undo/resources/late-load/IME/focus/speech/routing/budget qualification and reader changes.

### C — Curate an extracted image palette

Evidence: ColorPanel Extract immediately adds all eight native median-cut colors to Saved, which
may displace prior colors at its24cap; existing palette review does not support extracted subsets.
Suggested design: Extract Image Palette captures the same native eight-color result, then shows
labelled source/revision and subset toggles (all selected initially), exact resulting Saved order
and displaced colors. Add Selected Colors invokes existing runPaletteMutation/addSavedColors once.
Cancel has no palette write. Once captured colors are historical detached values: image edits need
not invalidate them; Saved changes retire merge admission until explicit Recalculate preserving
subset. No automatic sample/retry/rollback. Preserve existing single palette Undo and persistence
outcomes; no document History. Current-request ownership must retire queued work on departure and
reject late publication; native synchronous quantization cannot be interrupted.
Ownership: ColorPanel Extract binding/host; color/ExtractedPaletteLauncher/useExtractedPaletteWorkflow/
extractedPaletteCopy; palette-extraction-lazy review/model/copy. Root owns CanvasActionsContext/
CanvasView human-only facade and shared exact capture helper, plus four-consumer optional routing.
Facade contract: optional captureImagePalette(options:{isCurrent:()=>boolean}) returns Promise of
CapturedImagePalette|null, where CapturedImagePalette has colors:readonly string[], documentId,
documentName (≤256UTF16), revision. Null means capture unavailable/retired; empty colors means no
opaque sample. Root checks exact source/epoch/compositor/currentness before deferred work and result,
using existing complete edit predicate. Existing extractImagePalette behavior for other callers
remains, sharing identical readback/median-cut/HEX conversion. No automation/provider/catalog port.
Estimate1state/~6refs/2layouts, visitstore observation/presentationobserver/departurelisteners;
optional subset/focus/ID, ≤8colors and24merge/displacementarrays; no retainedpixels/URL/Blob.
Existing fullimage readback/copy/quantized output/histogram and native deferral frames/timer remain.
Price protected Canvas/Color captures. Defer capture/departure/opacity/parity/subset/stale merge/
paletteUndo/persistence/IME/focus/speech/coarse-pointer/offline/budget readers.

### F — Preserve named selections through crash recovery

Evidence: tiled-v2 crash checkpoints persist active selection but omit document-keyed named
saved-selection records; native setLoadedDocument already accepts initialSavedSelections for project
opening. Suggested design: optional additive payload of ≤8descriptors with immutable coverage Blobs.
Capture exact per-document array for active/parked tabs with same document/currentness ownership;
retain identity in unchanged cache weakly so saved metadata edits trigger save. Missing payload
means an older checkpoint. Present malformed/over-capacity payload refuses restore and preserves
checkpoint; validate descriptor/bounds/aggregate before Blob materialization and native records
afterward. Restore via existing complete-set transition-token hydration, preserving IDs/names/order/
bounds/feather/encoding/bytes. Native Undo after restore remains normal; History starts empty.
> **DEVIATION (admission, 2026-10-03):** recovery formerly documented omission of named selections.
> New tiled checkpoints preserve them. Library tile snapshots remain outside this package.
Ownership: platform sessionRecovery.ts payload/options/capture/accounting/cache, new
recoverySavedSelections.ts validation/capture/hydration, recoverySessionCopy narrow capability text.
Root owns CanvasView exact-array autosave forwarding/currentness and restore hydration forwarding.
Writer report precise exported helper/options/signatures for those seams. Native store/selection
math/History/tileStore/project codecs/Library and recoveryreview/deletion/batch remain read-only.
Keep8records/32MiBrecord/64MiBdoc/256MiBlive+replay,256MiBcheckpoint/512MiBrecovery aggregate. Charge
Blob bytes explicitly; adding records may exceed cap and must preserve priorcheckpoint. Metadata
inventory uses getAll so no eager Uint8Array materialization; restore alone may overlap64MiBbytes
and immutableBlobs. No full float masks merely to hydrate. No addedReactlifetime/resources/authority.
Defer old/new/parked/cache/byteexact/malformed/quota/capacity/transition/Stop/cleanup/persistence/
nativeUndo/offline/resource acceptance and existing readers; preserve all current budgets.

### D2 — Project archive delivery details and source recovery

The selective-deletion proposal stays held. Source evidence in ProjectDetail.handleExportProject
shows complete exports discard native manifest into a toast; partial/empty dialogs lose metadata
on close. Suggested design: retain one factual scalar archive receipt for the current Detail visit,
with View Archive Details, captured manifest name/filename/bytes/included source types/exclusions
and browser-request status. Complete retains immediate request; partial/empty retains explicit
choice. An explicit retry may reuse the same attempt-owned prepared bytes; do not label a browser
request as disk save or interpret throws as definite nondelivery. Close/departure releases bytes;
detached receipt then offers explicit existing project-level Recover Sources or Export Project Again.
Preserve previous receipt until a replacement has an outcome. Builder remains sequential and no
atomic checkpoint claim: versions/Undo/live-tab unsaved edits are excluded. Bind result to returned
manifest, preserve duplicate titles, never map exclusions to a ref by title.

Ownership: ProjectDetail narrow launch/settlement/modal/busy/recovery/focus; ProjectArchiveResultDialog
request status/receipt handoff; new useProjectArchiveWorkflow/projectArchiveReceiptModel/copy/
ProjectArchiveReceiptNotice and organization-lazy/ProjectArchiveReceiptDialog; copy-only
agentRunRestorePoint full-slot refusal. Native archive builder/codecs/permission/download/limits,
Library stores, Cloud and Jobs stay read-only. Correct impossible Delete-a-version guidance to
existing File → Save Project As… for a separate project file, explicitly not freeing version space.

Receipt bound: one detached record, at most512 rows and65536UTF16 units across retained strings.
Do not truncate a record and claim full detail: if full exact metadata cannot fit, retain captured
counts/status/filename within bounded limits and disclose unavailable details. No native metadata
graph/handles/pixels retained. Exact counts are from native report, never inferred from visible rows.
Prepared bytes remain attempt-owned only; existing native512MiB compressed output plus encoding/
download copies remain material costs. Release on dismissal/departure and before replacement.
Estimate receipt/presentation states,3–4refs/lifecycle and narrowparenthandlers; reuse existing
organization optional family, no new caps. Price actual captures/lifetimes. Defer archive permissions,
partial/empty/request uncertainty/rename/departure/retry/release/roundtrip/focus/speech/layout/offline
and native/ProjectDetail/resultmodel/restorepoint/routing readers, preserving every prior debt.

## Source handoffs and deviations

A/B/C/E/F writers have returned ownership. Their actual lifecycle, retention and protected-parent
prices are recorded in ADR0068 before serial import. All qualification remains deferred.

- A: launcher eligibility needs two host-scoped subscriptions. Native identical coverage still
  records History; confirmation allows native depth/memory trimming. Verification scans scalar
  coverage twice, without allocating a prediction mask. Only initial origin seeding is bounded;
  authored geometry refuses intact.
- B: native style metadata permits locked layers and ancestors; this is preserved. Whole-set
  review additionally refuses adjustments, matching the Inspector's raster-family presentation.
  Complete retained stacks/preset lists remain uncapped; pagination limits mounted presentation.
- C: median-cut returns up to eight colors and skips alpha-zero pixels only. Smaller results are
  accepted. Capture starts after successful optional loading, with ownership already installed.
  The existing planner's internal sample category is reused without claiming picker provenance.
- E: the inherited inventory ceiling is65536UTF16units, not64KiB; writes also respect it. Legacy
  witness fields stay absent on untouched records. Independent Astra review found no actionable
  source issue; exact new byte-limit copy is root-owned integration work.
- F: absent payload alone means legacy; present undefined/null is malformed. Recovery sums Blob
  bytes rather than deduplicating shared native buffers, so shared collections can be refused
  intact at64MiB. Library tile snapshots still omit named selections. Independent Sol review found
  no blocking persistence issue and one copy-module defect; root moved the sentence to a neutral
  sibling module after ownership return. Native Canvas forwarding remains root-owned.

Do not infer runtime, type, persistence, rendering, keyboard or emitted-size qualification from
any source handoff. Prior UX255–UX266 reader and acceptance debt remains open.

## Integration and source corrections

A/B/C/E/F/H are integrated locally, including root Marquee, style-slice, palette-capture, exact
recovery-array and Ask foreground/Stop forwards. All three new optional UI families have allfour
routing consumers. A's Cancel/Dismiss accessible-name override was removed. B's command label now
contains preset so native History classifies it as Adjust, preserving the exact-label witness.
F's user-visible validation sentence is in a UI-neutral copy module. C/E reviews found no source
blocker. H's owned code cleared; its documented host forward has now been supplied.

G's first review found Hub/Zen departure, same-turn Undo→Redo retirement and retry-focus defects.
The writer corrected them with synchronous endpoint observation, one scalar retirement generation,
an additional editor subscription and a stable recovery button. Focused independent Astra readback
cleared all three corrections. Issued native operations remain allowed to
settle while UI/currentness ownership retires.

D2's review found returning from Cull/Studio left the still-mounted Detail unable to export. Its
fresh-owner correction keeps the old attempt permanently retired. Independent Sol readback cleared
re-entry, native reservation ownership and late settlement. D's selective
deletion proposal stays held without product changes. No native reservation redesign is admitted.

## Completed local package receipt

All eight packages are committed and serially integrated. Each isolated writer and reviewer has
returned ownership. The isolated package commits below retain their original branch history;
root forwarding, cost records and documentation are separate coherent commits on integration.

| Package | Isolated commit | Review outcome |
| --- | --- | --- |
| A — Shape selection | `4ec9fd056ce79ba214be32564a8d49a823a73133` | Accessible-name correction; final combined review cleared the seam |
| B — Selected layer styles | `d104db0e182eb314f9c91d1da5e757b9c1cfcc1d` | History classification corrected; native composition cleared |
| C — Palette curation | `0d00934693d2f7d0faa0041943dd83b029397010` | No blocking source issue; weak-retention accounting clarified |
| D2 — Archive receipts | `5a98024eb` | Fresh-visit correction cleared by focused readback |
| E — Delivery presets | `2d99d6ed5535d2afdf7119e908e5296b52226910` | No actionable source issue; exact legacy semantics retained |
| F — Named recovery selections | `352598b718d0440f6c95bb3e80fb6b190f420adb` | Copy module corrected; exact-array/restore forwarding cleared |
| G — Recipe handoff | `3126fdaf469987e0ea9ffb47e03cb1b3e2a5345c` | Departure, Undo and focus corrections cleared by focused readback |
| H — Saved Ask words | `fbfeae895fb0f4baeadefff7f74947fada516a2e` | Owned code and final foreground/Stop forwarding cleared |

Independent Astra native/data/authority review and Sol UX/docs review used the frozen combined
tree `9adfbb068ea7dc770fb3dba412530571141e88eb`. Neither found a functional integration blocker.
Four documentation findings were corrected at `222d588a`: distinguish early recovery payload
validation from native capacity admission after GPU uploads; document the palette review; name
the keyboard shape-selection route; and qualify archive exclusion lists by the detail limit.
Product source remains unchanged after the combined freeze. Review reports and route evidence
remain in `/private/tmp/photo-editor-ux267/`; this receipt preserves the material results.

All eight isolated checkouts and integration are clean at handoff. Main and its cached origin/main
remain at `94eb32eaf2e58707d911c5d3901d878ed872cf7e`; no fetch, main integration, push or deployment
occurred. Only normal/default Sol/Astra leaf routes were used. No test, quick/type/lint/docs check,
build, browser/app run, scanner, install, landing gate or new test material was performed.

### Remaining work

- Preserve all UX255–UX267 reader reconciliation and runtime acceptance for explicit owner closeout.
  Source review does not establish type correctness, runtime behavior, accessibility, native
  persistence/Undo/resources, offline reachability or emitted-size compliance.
- A future selective-version deletion design must protect pending cross-window restore intents
  in the native transaction boundary. A UI pre-read or same-window lease is insufficient.
- Existing archive delivery uncertainty, nontransactional preset inventory writes, unconfirmed
  native photo-append acknowledgement and native recovery/upload costs remain documented limits.
- The improvement loop remains active. Continue broad normal/default Sol/Astra packages on later
  heartbeats, keeping new work local and testing deferred until the owner authorizes closeout.
