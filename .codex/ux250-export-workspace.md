# UX250 — Export Workspace

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md, UX195/205/214/219/239/245.
Date 2026-10-02; baseline344cebcf. Root owns records/manual/Git; one isolated Export
writer owns the connected package below. Astra/Sol Fast only. Owner defers all tests,
checks, scanners, builds, browser/server/install work, new test material and landing.

## Evidence and goal

Independent UX discovery and architecture inspect ExportDialog/workspace/native paths:
- Dialog renders canonical deduplicated downloadTargets while row actions index raw
  sizeTargets. Editing [100%,50%,200%] to [100%,100%,200%] hides a row; subsequent visible
  row actions address a different target. Existing add/remove helpers also normalize.
- Scoped capture can leave dimensions null while editable Width/Height display1 and
  conversion returns scale1; unchanged failed preview has no Retry action.
- Saving a thirteenth preset discards an older one, and matching names replace silently.
- Deep TIFF exports one native target but preset saving persists an undisclosed retained
  8-bit queue. The effective export validation can conceal invalid retained drafts.
- Partial recovery has counts, but no inspectable admitted file outcomes. Native export
  can throw after requesting a download; disk arrival is never proven.
Create reliable draft editing, deliberate preset decisions, recoverable preview and
an honest admitted-run manifest. Native timing/visual experience remains unobserved.

## File ownership

src/ui/dialogs/ExportDialog.tsx; src/lib/export/workspace.ts; new dialog siblings
exportWorkspaceModel.ts, ExportQueuePanel.tsx, ExportPresetPanel.tsx,
ExportRunManifest.tsx, exportWorkspaceCopy.ts. Keep native MenuBar submit, useCompositeExport,
encoding/download helpers, reviewed APIs and pixel algorithms outside ownership.
Root updates existing saving-and-export manual sections and ARCHITECTURE paragraph.

## Suggested implementation contract

1. Replace sizeTargets/activeSizeIndex state with one ExportQueueDraft: nextId, activeId,
   items of scale/suffix/id. IDs are monotonic dialog-local values, absent from presets,
   fingerprints and submission. Edit/select/remove by ID and render EVERY raw draft,
   including invalid duplicates with associated row errors. Reducers retain other rows,
   preserve cap8/clamp/quickadd/custom suffix behavior and clear last-row suffix on removal.
   Apply preset seeds fresh IDs. Deep TIFF shows one synthetic native row, retaining
   the real8-bit queue and active identity. No index operation normalizes away drafts.
2. Factor one shared single-target filename resolver in workspace; canonical builder
   calls it after UNCHANGED normalization, raw row projection calls it per raw row with
   raw count. Preserve canonical output helpers and old public add/remove semantics.
   Submit only canonical targets after existing guards and matching effective raw count.
3. Unknown dimensions show disabled fields with Unavailable and factual visible reason;
   handlers refuse conversion when source dimension missing. Scale remains usable.
   Retry Preview for capture/unexpected measurement errors uses one retry-generation,
   clears cache and retires request before advancing. After snapshotComposite resolves,
   check cancellation/request identity BEFORE cache write and before encode/publication.
   Keep220ms debounce,960px fallback,16MP limit,URL cleanup and exact[open]init boundary.
   Expected TIFF/PDF source previews and intentional skips do not need retry errors.
4. Export existing MAX_EXPORT_PRESETS. New name below12 saves existing schema; at12
   refuse with capacity/delete guidance rather than evicting. Matching name requires
   inline Replace Preset/Cancel review before persistence. Capture candidate, existing
   preset/list identity and candidate fingerprint; changes to name/settings/queue/list
   invalidate review; confirm rechecks fresh identity. All actions type=button; preserve
   UX214 form="", composition/keyCode229, ordinary Enter through same Save flow.
   Show candidate scope/format/matte/quality/backdrop/scales/suffixes. No new schema.
5. Deep TIFF preset UI explicitly exposes retained8-bit queue/scales/suffixes and explains
   bit depth is not stored; validate retained queue separately. Invalid preset draft
   blocks save while valid native deep export remains available. Applying presets uses
  8-bit posture; never persist synthetic deep row. Filenames/metadata/bitdepth exclusion
   remains clear. No existing presets are deleted implicitly by this dialog.
6. Replace partialBatch state with richer transient run record; preserve progress/ref/
   abort ownership. Before onSubmit capture copied targets, format/matte/quality/scope/
   bitdepth/copiedmetadata, doc identity/revision and existing fingerprint, outcome and
   latched completed count. Pass fresh target copies through unchanged onSubmit API.
   These are admitted SETTINGS, not immutable pixels; native recaptures each target.
7. Keep controls editable during run as Next export settings with explicit explanation.
   Manifest shows submitted names, planned dimensions and admitted settings separately.
   Completed prefix: Download requested. Current running: Encoding…/finishing after Stop.
   Failed current: Completion not confirmed; later: Not attempted. Stopped remainder:
   Not requested. Advise checking browser downloads before retrying an uncertain file.
   Preserve Remaining admitted suffix, Restart All current draft, fingerprint invalidation,
   UX239 single Stop/Stopping…/polite status/file-boundary cancellation/final-file close.
   Whole success still closes; no disk-confirmed wording or extra native requests.
8. Keyboard selection/removal keeps exact row identity. Consume removal focus intent
   only for its surviving document/dialog/user intent; nearest surviving Edit control
   or stable fallback, never a Remove button that silently changes target. Full names
   inspectable, error/selection/dimensions described, no changing row-live-region chorus.
   Preserve focus/touch floors and existing numeric draft Enter/Escape behavior.

## Costs and boundaries

Expected root states19→20: combine queue states -1, add Retry/replacement review +2,
run record replaces partial state. Inventory actual hooks/refs/captures after source.
At most8 draft/manifest rows and12 presets. Retry incurs existing bounded capture;
no extra native pixel buffer, batchwide capture, worker, dependency, provider/network,
filehandle, permission, schema/backfill or automation authority. Existing lazy dialog
entry remains; MenuBar retains type-only imports. Fixed emitted budgets unchanged.
Small typed satellite boundaries; do not move orchestration just to reduce line count.

## Source process, readers and deferred acceptance

Owner asks broad parallel implementation and less coordination delay. UX discovery and
independent architecture establish this exact package; grant follows indexing, with
independent architecture/adversarial/UX review consolidated on the actual frozen result.
Do not require repetitive approval rounds for unchanged prose. Material false premises
still require a dated DEVIATION before reliance; root alone amends records. Explicit
whole-checkout return, hook-disabled coherent commit and serial integration remain.
Combined architecture and final records precede local checkpoint; main b2ddd3c1 fixed.

Mandatory deferred reader: ExportDialog duplicate invalid queue expects collapsed
Export file; migrate to raw count without weakening blocked submission. Review section,
dimension/deepqueue/preset/ledger locators. Preserve workspace canonical/add/remove/upsert
readers, QR1 exact openingeffect, native MenuBar batch, vector-io canary, touch/sticky/
progress/announcement/focus readers. No reader/newtest edits now. Root updates preview,
queue,deepTIFF,preset and recovery manual sections plus architecture: fixed settings/target
list, EACH native target captures current scoped compositor; export never resizesdoc or
entershistory. Existing immutable-capture prose is false; do not change engine to match.

At authorized end: duplicate repair/delete/selection/suffix identity; preview failures/
heldoutdated capture/cache retry; capacity/replace/stale review/IME; deep retained invalid
queue; full/partial/uncertain/finalStop/Remaining/Restart settings; genuine downloadpolicy,
GPU/deepTIFF, focus/zoom/speech/narrow layout; fixed bundle/type/lint and one combined
frozen npm run gate (typecheck/build/vitest/bothPlaywright/automation:check/
automation:artifacts:check/docs:check). Rollback source/docs as one package; compatible
preset schema needs no migration, prior downloads/replacements remain external outcomes.

> **DEVIATION (implementation, 2026-10-02): Actual architecture finds preview loading
> relabels old capture dimensions with a new requested scope; preset application can
> therefore expose wrong dimensions before capture. Preserve settled capture scope on
> loading and bind scoped dimensions to captured document ID/revision as scalar fields
> of existing preview state; stamp only actual publication. Same-source quality/scale
> refreshes retain valid dimensions, current Document dimensions still use document
> props. Actual partial eligibility also expanded to single/zero-completed failures;
> retain the former stopped-incomplete OR failed-multifile-positive-prefix eligibility
> while showing the richer manifest independently. No native export change.**

> **DEVIATION (implementation, 2026-10-02): Actual UX review finds valid scoped capture
> gaps still show Open a document/Fix retained queue errors beside honest Unavailable
> fields. Present factual pending/capture-unavailable guidance throughout, preserving
> duplicate/oversize errors and blocked submission. User copy uses Export details and
> chosen/current settings, not internal admission terminology or incorrect below/above
> wording. Removal focus must retire permanently on intervening intent/foreground loss,
> prove connected dialog/panel/destination and consume before focus; the passive effect's
> final body-focus check alone cannot establish that. Repair within existing seven-file
> scope; report actual pending-listener/closure costs. Renew actual review after return.**

Actual UX review also requires the new settings summary to describe lossless formats
accurately rather than append Quality: 92% to PNG/TIFF/BMP/transparent PDF. The same
consolidated repair aligns new Retry and Replace/Cancel controls with the existing
coarse-pointer 44px floor. These are presentation corrections; encoders stay unchanged.

Final capture-boundary inspection finds that the existing snapshot API accepts documentId
and expectedRevision, but the preview call does not pass them. Bind that request to the
same ID/revision used by its preview cache and provenance. The native helper already
fences its actual captured document; these existing request fields also reject a
store/React interleaving that would otherwise tag a different capture with the render's
identity. This is defensive source hardening, not an executed timing failure. Native API,
pixel capture and its existing byte limits remain unchanged; the exact snapshot-call
reader requires deferred migration with these request fields.

> **DEVIATION (implementation, 2026-10-02): Adversarial inspection falsifies the
> two-field request binding premise. The native helper's resident-tab fallback can
> accept current document B for requested ID A when revisions match. Capture the current
> editor document in the caller, require its ID/revision to match the preview request,
> and pass it through the existing expectedDocument field as well. No native change.
> Price one lazy UI-to-store import and a transient existing-document reference across
> capture; no document or pixel copy. Existing ExportDialog preview fixtures must supply
> matching native store state at authorized end, and exact request expectations must
> include that object. No fixture/new test material is written now. Renew actual source
> reviews on the corrected fence; earlier two-field receipts do not prove this boundary.**

## Source checkpoint, 2026-10-02

Independent UX discovery and architecture established the indexed package; root granted
sole Astra export_workspace_implementation the isolated Export checkout. Whole-checkout
returns preceded each frozen actual review. One consolidated repair addressed the initial
capture/recovery/copy/focus findings. Final native tracing found the scalar-only document
request insufficient; the exact-object correction above received final SOURCE CLEAR from
export_save_discovery, native_controls_review and export_workflow_design. Earlier scalar
receipts are superseded for that boundary. Root committed 2ed26b6a and imported serially
as e47cdba68. Seven products +691/-350; five new satellites total 488 lines.

Actual dialog inventory: 20 states, 8 refs, 8 effects and 2 memos. Queue has 2 refs and
2 layout effects. A removal intent temporarily owns five listeners, one MutationObserver
and exact DOM references, all retired on supersession/consumption/unmount. The observer
watches body subtree only while pending; native cost is unmeasured. Manual layout-effect
outer reads: 7. Draft projection is O(N squared) under the eight-row cap. Presets stay at
12. Preview gains two scalar provenance fields; the exact-document preflight adds one
lazy store import and a transient existing-document reference, no snapshot/pixel copy.
Format-aware copy reuses the existing export summary graph. No native API, encoder,
worker, timer, provider, permission or schema change. Formal/emitted costs remain unknown.

Mandatory deferred readers: ExportDialog raw duplicate primary count (retain refused
submission), five exact Edit labels (427/447/462/576/614), preset/deep-queue copy, and
preview fixture native-state alignment across defaults, variants and rerenders. Its
exact request assertion (404) must include the exact seeded document object, ID and
revision; cleanup must restore native state. qr1ExportHookFiring.behavior.test.tsx must
seed its qr1-export-hook-pin revision 1 document. The scope-only objectContaining reader
remains compatible. vector-io.editor-canary.spec.ts:425 must use quoted preset feedback;
idle five-section layout remains, with run/partial locators reviewed separately at end.
No reader/test material changed. Existing manual and architecture paragraphs align
fixed settings/file list with per-target native capture and uncertain download accounting.

All actual native timing, focus/speech/touch, preview encoding, downloads, GPU/deep TIFF,
types, emitted budgets and shared gate remain unrun. Combined source and final records
follow integration. Published main stays unchanged; no release qualification is claimed.
