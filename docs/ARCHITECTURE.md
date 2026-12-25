# Architecture

This guide maps the current source tree and the main runtime paths from a user action to rendered pixels. The binding product contract remains [../AGENTS.md](../AGENTS.md); use this guide to find an owner, then verify implementation details in the named module and its tests. Dated ADRs and evidence records retain their own historical claims and are not current-release assertions.

Application source is rooted at `src/`: `src/main.tsx` applies startup preferences and hosted/offline policy
before React mounts, while `src/App.tsx` composes the hosted access gate with the editor shell.

## Design Goals

GIMPshop Web is a single-page, offline-capable image editor. Its main constraints are:

- The document model is non-destructive by default.
- Pixel compositing and filters run through WebGL2, not Canvas2D.
- Color operations must respect the linear/perceptual distinctions documented in [../GIMP_ALGORITHMS.md](../GIMP_ALGORITHMS.md).
- UI behavior should feel like a professional desktop editor while staying accessible through React, Tailwind, and Radix primitives.

## Runtime Surfaces

[![Pro workspace showing the WebGL canvas, layer stack, and selected-layer inspector](./screenshots/pro-workspace.jpg)](./screenshots/pro-workspace.jpg)

<sub>One runtime frame: WebGL canvas, model-backed stack, history, and Inspector · click for full resolution</sub>

The Pro workspace makes the major runtime boundaries visible in one frame: the WebGL canvas owns presentation in
the center, the model-backed layer stack and history occupy the upper dock, and selected-layer controls feed
non-destructive state into the Inspector. Essentials uses the same model, commands, and renderer with a focused
single-panel dock, as shown in the manual's [Essentials and Pro workspaces](./manual/overview.md#essentials-and-pro-workspaces) section.

[![Export for Web dialog showing a compositor-backed active-layer preview](./screenshots/export-for-web.jpg)](./screenshots/export-for-web.jpg)

<sub>Readback boundary: active-layer compositor preview, measured encoding, and size queue · click for full resolution</sub>

Export is intentionally a separate readback path. The dialog previews compositor output for the requested scope,
measures the encoded result, and derives queued dimensions without mutating document geometry or history.

## Main Data Types

The document model lives under `src/model/`.

- Document: canvas dimensions, DPI, ordered layer list, active layer, persistent ruler guides, pinned review
  annotations, selection mask metadata, explicit working-color/profile metadata, and revision tracking. Annotations
  are `.gimpshop`-only document metadata: `CanvasView` renders them in an interactive DOM overlay, and compositor
  readback/export code never receives overlay pixels.
- Layer: raster/group/adjustment layer metadata, visibility, lock state, opacity, blend mode, transform, mask state,
  effect stack, style stack, text content, group parent/collapsed state, clipping membership, explicit adjustment scope,
  and optional immutable raster-source provenance. Text content carries one layer-level default style plus optional
  per-character `runs` — sorted, non-overlapping spans in UTF-16 code units, each overriding some of the twelve
  character-level fields; an absent `runs` key is exactly the pre-rich-text document
  ([ADR 0039](./adr/0039-rich-text-run-project-format.md)). It also carries optional `paragraphs` — ordinal-addressed
  entries into `content.split('\n')` with their own alignment (including `justify`), space before/after and first-line
  indent — plus layer-level defaults for those and for baseline shift, underline, strikethrough and caps
  ([ADR 0044](./adr/0044-paragraph-typography-project-format.md)).
- AdjustmentNode: a non-destructive operation with type, params, and enabled.
- Selection: document-wide mask data and bounds, with helpers for combine, feather, grow, shrink, invert, and border operations.
- HistogramData: histogram readback data used by panels and auto-enhance actions.

The model intentionally stores metadata and command state, not raw WebGL handles. GPU resources are owned by the engine/canvas layer and addressed by layer ids.

Because layers are addressed by id, use the two helpers in
`src/model/Layer.ts` rather than a fresh `.find()`:

- `findLayerById(layers, layerId)` → `Layer | undefined`. Both arguments tolerate `null`/`undefined`,
  so an optional document needs no ternary. Returns `undefined`, matching the `Array.prototype.find`
  it replaces, so a caller's own `?? null` still decides the shape.
- `activeLayerOf(document)` → `Layer | null`. Takes a structural `{ layers, activeLayerId }` rather
  than `Document` — `Document.ts` imports `Layer.ts`, so the reverse import would close a cycle.

The `undefined`/`null` asymmetry is deliberate: `activeLayerOf`'s callers overwhelmingly feed a prop
typed `Layer | null`, so it absorbs the coalesce that 53 sites were writing by hand. **Preserve the
shape when repointing a site** — swapping one helper for the other silently changes `undefined` to
`null`, and `tsc` will not always catch it because many consumers accept both.

One trap worth knowing: `state.activeLayerId` (the store-level mirror at `editorStore.ts`) and
`document.activeLayerId` are populated separately. `activeLayerOf(document)` reads the latter, so a
component holding the former must use `findLayerById` instead — collapsing it would swap the id
source.

### Creative Studio grammar (pre-release)

`src/lib/automation/studio/` provides a parser-only, local data grammar for
bounded briefs, references, directions, candidate specifications, preview metadata,
reviews, task graphs, decisions, receipts, and sessions. Its records are canonicalized
and domain-separated-digested, but do not carry document identifiers, paths, bytes,
ports, credentials, or mutation authority. The only publish transition requires an
exact, capability-free receipt linked to the selected candidate and source generation.
That inert grammar remains separate from the Canvas-owned materializer and transaction.

`src/ui/creativeStudio/` is a separately lazy full-stage planner over that zero-authority
grammar. Its eager layout seam only opens and restores focus; while open the editor canvas
and Ask stay mounted but inert. The shell owns local draft text and object URLs for
PNG/JPEG/WebP reference previews only and requires a person to choose and explicitly approve
one of three directions. A separate **Create Editable Document** gesture hands the review's
opaque one-use intent to the lazy Canvas transaction. Under the shared Web Lock and an editor
transition token, that transaction installs exact prepared pixels and opens one fresh dirty,
unsaved revision-1 tab with empty History and no saved destination. The source tab is retained
unchanged; uncertain rollback enters a non-dismissable reload-required quarantine. Receipts
remain volatile and nothing is stored, synced, uploaded, or exposed to automation/provider
surfaces.

## Optional Hosted Control Plane

The normal build remains an offline-capable single-page editor. A production
build can opt into `HostedAccessGate`, which blocks the editor until Supabase
Auth and the atomic lease service grant access. The hosted database holds
account, subscription, short-lived lease, rate-limit, configuration, and audit
metadata. It also holds one further, strictly **opt-in** payload: per-project
**Cloud backup**. A signed-in hosted user may back an individual project up to
the owner-scoped `public.projects` table (its metadata plus per-document
metadata and ≤48 KB thumbnails) and the private `project-files` Storage bucket
(one lossless `.gimpshop` archive per snapshot-source document, ≤50 MiB each).
Nothing crosses that boundary without an explicit per-project opt-in;
handle-source (on-disk) files, analytics counters, recents, undo, recovery data,
and file handles never leave the device in any build. Standalone builds ship no
cloud UI and load no Supabase code, so their upload path does not exist.

The authoritative schema, RLS policy, 10-seat algorithm, Stripe webhook flow,
and failure model live in [DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md).
Deployment and vendor configuration live in
[HOSTED_DEPLOYMENT.md](./HOSTED_DEPLOYMENT.md). The opt-in backup boundary — its
storage model, last-write-wins reconciliation, real-delete and account-deletion
cascade, and the reasons it uses direct supabase-js under RLS rather than a new
Edge Function — is recorded in
[adr/0002-hosted-project-backup.md](./adr/0002-hosted-project-backup.md); widen
the boundary further only through a similar recorded decision covering
encryption, retention, privacy, and threat model.

### Raster source pixels and display geometry

Raster layers keep two deliberately separate sizes:

- `sourceSize` is the canonical pixel/texture grid. Layer textures, masks, effect passes, native-project
  assets, readback, and memory estimates use this size.
- `size` is displayed layer geometry in document coordinates. Offset, rotation, Fit, Fill, and transform
  previews may change it repeatedly without replacing or resampling the source texture.

`createRasterLayer` initializes both sizes together unless a caller supplies an explicit source size.
`createDocument` and `replaceLayers` migrate older in-memory layers by falling back to `size`, and the
version-1 `.gimpshop` parser uses the same fallback when a legacy manifest has no `sourceSize`. The native
manifest writes both values, so a saved non-destructive scale round-trips without changing the pixel asset.

`ResourceManager.createLayerSourceTexture` and `ensureLayerSourceTexture` are the model-aware allocation
entry points. The compositor executes effects at the texture's real source resolution, then maps normalized
source UVs onto `size` during document composition; scaled or rotated sources use linear sampling. The
document-aligned style source goes through that same mapping, so layer styles follow the displayed transform
without changing source pixels.

`src/lib/layer/layerTransform.ts` preserves the existing display-coordinate APIs (`layerToDocumentPoint` and
`documentToLayerPoint`) and adds explicit source mappings (`sourceToLayerPoint`, `layerToSourcePoint`,
`sourceToDocumentPoint`, `documentToSourcePoint`, and selection-grid conversions). Callers must choose the
coordinate space rather than treating displayed points as pixel indices. The explicit destructive layer-crop
command converts its local display rectangle with `layerRectToSourceRect`, resamples only that source region, and
replaces `sourceSize`. Document quarter-turns rotate pixels and therefore swap both sizes. Metadata-only layer
rotation leaves `sourceSize` unchanged. Reset Transform restores displayed `size` from the canonical source dimensions.

CanvasView follows the same invariant end-to-end. Drawable targets expose source dimensions; brush, eraser,
clone, gradient, liquify, bucket, wand, picker, selection coverage, clipboard, and CPU fill paths map through
explicit source/document helpers. Brush radius remains circular in displayed space under non-uniform scale.
Free Transform and canvas Crop change metadata only, preserving hidden source pixels and masks; Image Size is
the explicit resampling boundary and updates both the source and display dimensions. Project load allocates from
`sourceSize`, and history memory estimates use the bytes actually retained by the GPU resources.

### Document color metadata

Every `Document` records the fixed working contract—linear sRGB, float16 requested precision, sRGB display,
relative-colorimetric intent—and the assigned source-profile summary. PNG iCCP/sRGB, JPEG APP2 ICC, and WebP
ICCP metadata are inspected before decode. Browser image decode explicitly requests browser-managed conversion into
sRGB bytes; the renderer then converts those normalized bytes to linear sRGB. The original ICC bytes and a compact
fingerprint/description are retained in the native project under `profiles/source.icc`. Older projects migrate to
explicit sRGB defaults. This is an honest normalized-sRGB import and metadata boundary, not a claim that arbitrary
working-space transforms or profile-preserving PSD conversion are already implemented.

On the way out, every raster export is tagged truthfully as sRGB: TIFF and PDF embed the generated sRGB profile,
and the 16-bit TIFF deep path reads the composite back through the same sRGB-encoding shader into a float target
before quantizing to Uint16 — the retained source profile is provenance and is never embedded in a raster export.
The full output policy is [ADR 0017](./adr/0017-color-managed-output.md).

## State And Commands

Core editor state is split between `src/model/`, which defines documents, layers, selections,
adjustments, tools, and value types, and `src/state/`, whose central Zustand stores and focused
`src/state/slices/` own live session state and reversible actions. Shared UI-neutral policy begins
under `src/lib/`: `src/lib/document/` covers presets, statistics, tabs, and byte admission;
`src/lib/layer/` and `src/lib/effect/` provide validated metadata operations and render-only
previews; and `src/lib/history/` projects bookmarks, summaries, and visuals over command history.

Command-palette ranking and aliases live in `src/lib/command/`, while `src/lib/shell/` owns
editor-shell navigation, keymaps, presentation metadata, and workspace policy. `src/lib/recent/`
tracks recent files, colors, and commands, and `src/lib/library/` owns device-local Project Hub
records and persistence; both are reached through stores and UI façades rather than imported into
the document model.

`src/state/editorStore.ts` is the central Zustand store. It owns:

- The current Document.
- Tool options and active tool.
- Active edit target, workspace experience, panels, rulers, guide and annotation visibility, guide snapping, viewport,
  canvas size, effects-comparison view state, cursor position, colors, thumbnails, dirty state, custom presets, and
  recent-file metadata.
- A LayerResourceBridge supplied by the canvas implementation.

Every meaningful mutation should be a named history command. The command helpers in src/state/history.ts keep undo and redo reversible. For model-only changes, commands usually store before/after document snapshots or targeted inverse operations. For pixel changes, the bridge captures/restores affected GPU resources as needed.

Stored selection Save, Replace and Delete use the same native History publisher. Their commands
retain the exact before/after record arrays and compressed-buffer descriptors through
`src/state/savedSelectionHistory.ts`; memory accounting deduplicates their backing buffers with
selection masks. Admission reserves current, parked, rollback and replay owners under the existing
per-allocation, per-document and session limits. Native project initialization installs decoded
records atomically. Save captures the exact Document and record array and rechecks both before
marking the document saved. Recovery and Library snapshot formats retain their existing coverage.


#### What the undo budget can see

`history.ts` trims the undo stack against a device-sized budget (256 MiB to 4 GiB) by summing each command's optional
`memoryBytes`. A command that omits it is counted as **free**, so anything retained only by its
closures is invisible to the budget. The trim is no longer silent: `HistoryTrimSignal.evictedForMemory`
counts what the memory loop dropped — the depth ceiling's drops are deliberately excluded — and the
store names it once per document on the `historyMemoryWarning` channel.

Selection masks used to be exactly that. A `Selection` holds a full-resolution `Float32Array`
(4 bytes per pixel — 96 MB on a 6000 × 4000 document), and every selection op captures a
before/after document pair, so a stack of them could hold gigabytes against a budget that believed
it had spent nothing.

The accounting lives at the store's **two history push points** (`executeCommand` and
`pushCompletedCommand`), not at the individual call sites, so a new selection op is billed by
construction rather than by remembering to opt in;
A third push point must bill too. The rule is *bill the mask a command introduces* — `after.selection` when it
differs from `before.selection`. Commands chain (`after_i` is `before_{i+1}`), so billing `before`,
or billing both, would charge the same mask twice on every ordinary paint command. See
`documentPairSelectionBytes` in `src/model/Selection.ts` for the full argument, including the one
mask the rule deliberately leaves unbilled.

Layer-mask coverage is stored in **RGBA8 GPU textures**, not R8: both
`ResourceManager.createMaskTexture` and the allocation branch of `uploadMaskData` use four
bytes per pixel of texel storage. `maskToRgba8` clamps float coverage to 0..1, rounds it to an
8-bit value, repeats that value in RGB, and sets alpha to 255. The document-memory estimate in
`src/lib/document/documentStats.ts` bills that storage at `MASK_BYTES_PER_PIXEL = 4` to match.
Do not confuse this path with `maskToR8`, which serves the *selection* texture from
`uploadSelection`. The document-wide selection has an authoritative CPU `Float32Array` and is
counted separately from `data.byteLength`.

### Live document sessions and tabs

`EditorDocumentSession` captures the document-specific state retained for one open tab: `Document`, dirty/saved-name
state, viewport, active layer/edit target, Quick Mask active state, channel paint target, history
(including its live GPU-resource closures), thumbnails, drafts, comparison state, and contextual start state.
Channel visibility returns to the full composite on a tab switch. Global tool preferences live outside the captured session.
`CanvasView` keeps these sessions in memory and switches them directly; ordinary tab
changes do not serialize through PNG or `.gimpshop`, so source precision, hidden pixels, and undo/redo remain live.
GPU resources stay in the shared compositor and are keyed by runtime ids. Every imported document, layer, guide,
selection, effect, and style id is remapped before installation so two source archives cannot alias each other's
textures or history backups.


### Home and Library data layer

The Project Hub and Pro Projects panel share `src/state/libraryStore.ts`. It keeps library view state and a hydrated
cache separate from editor session state, so Hub, Project, and automation surfaces can use it without widening
`editorStore`. Library writes go through `src/lib/library/libraryDb.ts`; the store then reflects the durable result.

Product-owned ambient Web Locks and BroadcastChannels resolve their registered names through `src/lib/platform/resourceScope.ts`, with a caller-selected bootstrap namespace and byte-identical empty-scope production names ([ADR 0086](adr/0086-namespaced-process-coordination.md)).

The `gimpshop-library` IndexedDB database is at schema version 11. The `projects` store holds project metadata and
document references, with limits of 5,000 photos and 16 MiB of metadata per project. The `documentThumbnails` store
holds each photo's thumbnail, and screens resolve the visible thumbnails on demand. Sets of at least 128 linked-file
handles are stored together in `projectFileHandles`. The project row and its referenced records are updated in a
single transaction. Apply, bulk Keep, and Undo can reuse a loaded project after checking its stored revision and, when
present, its linked-file record's revision. Keep and Undo can move a handle between the current photo and its retained
original while reusing the same handle record.

Older rows with inline thumbnails or handles remain readable. The next eligible project write moves those values
into their separate stores. Earlier editor versions cannot reopen a database upgraded to version 11. A placeholder
document can represent a cloud-backed photo whose source bytes are unavailable on this device. The `recentAssets`
store holds thumbnails and optional re-grantable handles for the recents strip. The localStorage MRU
`gimpshop.recentFiles.v1` remains the ordered list for its JSON-safe metadata.

The project model includes three optional ref fields. `LibraryDocumentRef` carries `rating?: number` (integer
1–5), `flag?: 'pick' | 'reject'`, and `versions?: readonly LibraryDocumentVersion[]`
(`src/lib/library/types.ts`). The `isLibraryDocumentRef`/
`isLibraryProject` guards get new clauses in the existing `isOptionalFiniteNumber` style, and per the house
rule an invalid value (non-integer/out-of-range rating, unknown flag, malformed version entry) drops that
field on load rather than throwing. The keyboard model for culling is a pure, unit-tested mapper
(`src/lib/shell/cullKeys.ts`, the `toolbarNav.ts` precedent): `cullKeyAction(key)` returns a typed `CullAction`
union and `cullActionAdvances(action)` pins the auto-advance invariant, so `CullMode` only interprets
actions and the intent is testable in the Node vitest env with no DOM.

Four pure engines carry the IMP9 pillars, each reached only from the already-lazy hub/detail surfaces and
kept out of the entry chunk so the tight bundle budget holds. `src/lib/library/bulkIngest.ts` (pillar 1) is
CPU-only: it decodes dropped/picked files through the sanctioned GL-free paths (`openImageFile`,
`parsePhotoshopBuffer`/`parseGimpshopProject`/`parseOpenRasterArchive`, and `decodePngToPixels`) and appends
`LibraryDocumentRef`s — a Chromium handle becomes a cheap `{ kind: 'handle' }` ref plus a ≤192px thumbnail
with no tile writes, while the no-handle fallback saves a durable snapshot with real per-layer pixels. It
must never import `ResourceManager`/`Compositor` and is dynamic-import-only, which is the concrete reversal of
IMP7's "bulk import is a decoder coupled to the live GL compositor" rejection. It also accepts an
`AbortSignal` and stops at a file boundary, so a stopped batch never leaves a half-written ref; the returned
`IngestSummary` carries `total` and `stopped` so the caller's single toast can say how much actually landed.
`src/lib/library/hubSearch.ts`
(pillar 4) is a pure `searchLibrary()` over the already-hydrated in-memory store, reusing the command-palette
`fuzzyMatch`/`MatchRange` machinery and ranking
project-name > document-title > notes with recency tiebreak. `searchLibraryPage()` is the primary entry
point, returning the capped page and the uncapped match total from one scan; `searchLibrary()` delegates to
it, so the twenty-result cap is applied in exactly one place and the announced total can never be measured
against a different scan than the rendered rows. `src/lib/project/projectArchive.ts` (pillar 5)
is the portable `.gimpshoproj` codec: an outer fflate ZIP of `manifest.json` (metadata including
`rating`/`flag`, and the optional parts named in `projectArchiveDetails.ts`) plus a full-fidelity `.gimpshop` archive per snapshot document and original bytes per handle
document; all IndexedDB/DOM contact is injected so the round-trip is node-unit-testable, `versions[]` and
placeholder docs are excluded (placeholders reported in `manifest.excluded`), and import routes through
`openFileByMode` (dispatched before `.gimpshop` so its sniff can't be shadowed) to mint a fresh Local project
and jump the hub to it. `src/ui/projects/CullMode.tsx` (pillar 2) is a `React.lazy`, **propless** full-bleed
lightbox mounted by `CanvasView` **directly under `#canvas-workspace` as a sibling of `ProjectHub`** — the
same mount tier whose full-coverage guarantee the hub proves (AppShell unmounts the Toolbar/ToolOptions/
PanelDock/StatusBar in hub mode). It is gated on `hubOpen && cullRequest`, reads its target off
`libraryStore.cullRequest` (`{ projectId, initialIndex } | null`, opened/closed via `openCull`/`closeCull`)
rather than props, follows `ProjectHub`'s `absolute inset-0` + root `onPointerDown` `stopPropagation` pattern
(and adds focus restore to the trigger on close, a strict editable-target keydown guard, Escape-yield when a
Radix dialog is open above it, and swallowing of digits 6–9), and is opaque `bg-app` — NOT a Radix Dialog —
so the `#canvas-workspace > canvas` direct-child contract survives. The `[data-cull-mode|open|close|counter]`
contract is byte-stable. It is no longer a child of `ProjectDetail`'s scroll pane (which lost its local
`cullOpen` state), so the overlay reliably covers the whole workspace at every width.

`useCullPreviewWorkflow` owns exact source and visit identity independently of the bounded preview
cache. Navigation retires publication synchronously; matching cache contents do not revive a stale
callback. Snapshot retry uses the existing composite loader. Explicit linked preview enters the
first-use `cull-preview-lazy` family, whose adapter calls public File parsers for saved composites
and the browser decoder for ordinary raster files. No layer synthesis or document publication is
admitted. One module-scoped linked decode slot remains held until settlement across unmounts.
The 96 MiB cache limit excludes visible buffers, prefetch, file/parser allocations and canvas copies.
Vite, chunk policy, service-worker exclusion and bundle guards all register the optional family;
emitted/offline acceptance remains deferred with UX268.

Per-document versions (pillar 3) store **numbers and ids only** in the ref (`LibraryDocumentVersion` =
`{ id, tileDocumentId, savedAt, estimatedBytes, revisionAtSave }`, no per-version thumbnail so five versions
across ten docs cannot blow the 4 MiB per-project metadata budget). The pixels are **full tile copies** in
the durable `gimpshop-library-tiles` store (never crash-recovery's database), deduped per-`documentId` only,
capped at `MAX_DOCUMENT_VERSIONS = 5` with oldest-`savedAt` LRU eviction that cascades
`deleteProjectDocumentSnapshot`; budget errors surface rather than silently swallow. `cascadeSnapshotDeletions`
walks `versions[]` (and a cross-project tile refcount check for duplicated projects, since `duplicateProject`
ref-shares tiles) so no version bytes orphan when a project or document is deleted. Versions are
**local-only**: history-class data never leaves the device, so unlike `rating`/`flag` they are never part of
any upload.

`useProjectSubsetWorkflow` captures ordered selected references for an explicit collection review.
The first-use `organization-lazy` dialog and planner create a local project through
`createProjectSubsetWithTileIntegrity`: source incarnation, complete membership, metadata and every
shared head/version's maintenance state are checked inside the existing transaction. Fresh project
and reference identities share sources without inheriting project-level notes, decisions or sync.
Uncertain creation reads the preallocated destination identity once; it never repeats insertion.

`useProjectVersionSaveWorkflow` owns assessment, separately consented flattened capture and attachment
presentation. A changed native row pointing at the captured tile is the success witness; missing,
refused and uncertain outcomes remain distinct. A scalar work lease survives dock remount until
the exact admitted owner settles; presentation and confirmation focus claims retire on departure.
Subscriber failures cannot interrupt lease transfer or suppress other notifications.
`projectVersionInspectionRequest` is a one-use,
current-cache navigation handoff to ProjectDetail, preserving selection while disclosing cleared
filters. It grants no capture, restore, provider or Cloud authority. Native version attachment retains
its existing concurrency limits; the UI does not add an expected-head transaction.

The sync-boundary widening is deliberate and confined to `src/lib/hosted`. `rating` and `flag` are editorial
metadata exactly like `notes`/`colorTag`, so culling decisions survive a device move; the allowlist types
(`SyncableProjectDocument`/`RemoteDocumentMeta`) and the `remoteRowFromProject`/`validateRemoteDocument`
projection carry the two fields, the AGENTS.md upload-contract sentence is amended to match, and the former
privacy-contract browser spec asserted that analytics, handles, pixels, and `versions[]` never appear in a
remote row. No SQL migration is needed — the row is `jsonb`. `versions[]` stay local-only for the reasons
above.

A Pro project document is either a re-grantable file handle (Chromium) or a durable tile snapshot. Snapshots live in
`src/lib/library/projectDocuments.ts`, which reuses the content-addressed `IndexedDbTileStore` primitive pointed at a
second database, `gimpshop-library-tiles` — separate from crash recovery's `gimpshop-tile-checkpoints`, keyed by a
stable generated tile-document id, and persisted until its project deletes it. Snapshot byte budgets mirror
`src/lib/platform/sessionRecovery.ts` exactly (256 MiB per record, 512 MiB aggregate). `src/lib/library/batchExport.ts` holds the pure,
unit-tested "Export all documents" planner (safe de-collided filenames, order preservation, per-document failure
aggregation, and summary copy); the File-resolution and download side effects are injected so the Project panel stays
UI-only.

Since IMP8 the project grid is the **Projects** section of the Project Hub (see **Project Hub shell** under
**UI Composition**) rather than a standalone overlay. `src/ui/hub/ProjectsSection.tsx` renders the IMP7 grid + cards
on the eager hub entry path and defers only `ProjectDetail` (with `SyncControls` + `detailModel`) behind its own
`lazy()` boundary loaded on card-open. Which project is expanded is `hubProjectId` view state in `useLibraryStore`;
the grid never unmounts the canvas (the IMP6 e2e-safe contract survives: `#canvas-workspace` and its direct `canvas`
child stay mounted while the hub is a full-bleed sibling layer). The pure grid/detail logic lives in unit-tested
sibling modules — `browserModel.ts` (grid filtering/sort, cover-thumbnail selection), `detailModel.ts`
(metadata/analytics presentation), and `syncModel.ts` (sync-state label derivation).
The analytics are **honest and local**: `src/lib/library/projectStats.ts` derives every strip figure (`projectRollup`
for document/megapixel/layer/source-kind counts, `editsSinceAdded`, and the megapixel/byte formatters) purely from
`documents[]`, the tile store's `estimatedBytes`, and the `revisionAtAdd` captured on add, and
`src/lib/library/storageUsage.ts` feature-detects `navigator.storage.estimate()` for the device-storage meter (whose
markup mirrors the HistoryPanel memory meter), and in the same never-throwing four-hop shape exposes
`browserStoragePersisted()` (`null` when the API is absent) and `requestBrowserStoragePersistence()`. The request
is CLICK-ONLY and must never run from an effect — Firefox raises a permission prompt. It also owns
`LIBRARY_STORAGE_COPY`, the single sentence every Library surface says about its own storage, replacing the
"durable" claim the app never asked the browser to honour (H8-3). None of these counters is ever uploaded.

Cloud backup keeps its transport out of `useLibraryStore` behind a seam. The store owns the hub view state
(`hubSection`, `hubProjectId`), per-project `sync` meta, an ephemeral `syncBusy` label map, and a `remoteProjects`
list, and exposes
`registerProjectSyncBackend(backend)` — a narrow structural interface (`refresh`, `enableBackup`, `disableBackup`,
`backupNow`, `downloadRemoteProject`, `downloadRemoteDocument`, `deleteRemoteProject`) the browser UI calls. The
engine that implements it (`src/lib/hosted/syncEngine.ts`) and the direct-supabase-js client
(`src/lib/hosted/projectSync.ts`) live inside the hosted lazy chunk and are mounted by
`src/ui/hosted/ProjectSyncController.tsx` only when `useHostedAccess().enabled`; in a standalone build nothing here is
imported. Reconciliation is **last-write-wins by client `updatedAt`** at project granularity, with a server-owned
`rev` counter detecting that the remote advanced since the last pull. The upload artifact is produced by the CPU-only
codec `src/lib/library/syncArchive.ts`, which packs a rehydrated tile snapshot into the existing `.gimpshop` ZIP
extended with a `composite.png` entry (so a backup archive is a strict superset of a saved project) and refuses to
build one over the 50 MiB per-object cap. Analytics, sync bookkeeping, recents, undo/recovery, and
`FileSystemFileHandle`s are never part of that payload. The full design is
[adr/0002-hosted-project-backup.md](./adr/0002-hosted-project-backup.md); the server schema and RLS live in
[DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md).

`src/lib/document/documentTabs.ts` enforces the product bounds: at most 24 tabs, a conservative 512 MiB retained-memory
estimate per tab, and 1 GiB across live tabs. Estimates include float16 raster sources, masks, selection storage, and
history's tracked GPU snapshots. Opening, switching, closing, and asynchronous save paths preserve tab-local dirty
state; closing dirty work requires confirmation, and a save marks a tab clean only if its document id and revision
still match the bytes that were written.

Crash recovery is a lossy safety net. Dirty tabs receive best-effort tiled-v2 IndexedDB checkpoints;
the loader also accepts legacy archive records. Clean or closed tabs remove their own checkpoint.
Recovery restores visible 8-bit raster data, masks, selection and model metadata, without Undo history
or full float precision. The review can restore an explicitly chosen subset while retaining unchosen
offers; native results contain failed attempts only, so its controller merges them with untouched
offers. Closing releases unchosen payloads immediately; admitted restoration may finish. This is
separate from live tab switching and its full session state.
The startup inventory read never opens the review: `useRecoveryReview` presents a non-modal notice
(the Hub's line above Start, or the editor's toast when the Hub is not on screen). Its Restore opens
the review, or restores a single offer directly through the same restore path; a failed or
unconfirmed read is stated in the notice. Dismiss hides the notice and releases held offers
without deleting the stored checkpoints; the existing review remains reachable later.

Selected and all-offered recovery deletion share one review that captures scalar per-write witnesses
from the displayed modern records. Bulk review does not modify checkbox selection or call tab-wide
cleanup. Legacy records without exact identity remain restorable and unsupported for deletion.
`selectedRecoveryDeletion.ts` never adopts newer storage identities or falls back to tab-wide
deletion. The guarded `clearRecoverySessionIfCurrent` overload rechecks same-window admission at
the synchronous conditional tile-transaction decision and distinguishes confirmed, protected,
superseded and failed outcomes. Cross-window owner probing remains best effort, not a held lock.
Unsupported legacy rows and untouched offers remain; dismissal cannot cancel already admitted work.

`src/lib/history/historyBookmarks.ts` adds named, per-document bookmarks over retained command identity. They follow
undo/redo and front trimming, but are deliberately not independent raster snapshots; divergent/coalesced/cleared
history prunes anchors that can no longer be reached. Pinned picker readouts follow the same honesty boundary:
`src/lib/color/colorSamplers.ts` persists the sampled HEX/position/source/document revision as a static reference and
never claims to re-sample changed pixels.

`src/ui/panels/useHistoryBookmarkWorkflow.ts` captures weak exact Document/History identity before
the naming dialog opens. Drift stays stale until explicit refresh, which renews the visit while
preserving the name. Departure retires it. Bookmark return resolves the live anchor and confirms
only a normal native return at that state in the same document epoch. It neither retains Commands
nor replaces the native History transaction or resource accounting.

`src/model/LayerClipping.ts` owns the clipping-stack invariant. A clipped layer resolves only through
same-parent siblings and must terminate at a raster or group base; adjustment layers cannot anchor a run
because they do not contribute independent source alpha. `createDocument` and `replaceLayers` normalize
this metadata, so project migration, reorder, reparent, ungroup, and delete operations cannot leave a
dangling clip. Adjustment scope is canonical with that structure: `clipping-base` implies membership in a
valid run, `group` requires a real parent group, and every other adjustment defaults to `backdrop`.

`src/lib/layer/layerUngroup.ts` supplies the structural projection for native Ungroup, and
`src/lib/layer/layerUngroupLoss.ts` says from it what would look different or be lost: the group's own
treatment, layers a hidden group was hiding, and repaired clipping or scope. With nothing to say,
Ungroup runs at once and Undo is the way back. Otherwise `src/ui/dialogs/layerUngroupQuestion.ts` asks
once in those words, read again from the live document, so the question never outlives its group.

Blend-mode exploration is deliberately outside that mutation path. `src/lib/layer/layerBlendPreview.ts` validates a
document/layer/mode candidate and derives a shallow render-only `Document`; `CanvasView` keeps that metadata in a ref
and passes the derived document only to the on-screen compositor frame. Every distinct candidate receives a unique
safe negative revision (`-2`, `-3`, ...) so both the composite cache and isolated-group effect cache recompute, while
`-1` remains reserved for `Compositor.invalidate()`. The canonical Zustand document never changes until Select's
`onValueChange` calls `setLayerBlendMode`, so hover/focus cannot enter history, dirty state, recovery, serialization,
export, snapshots, scopes, handoff copy, or automation status. Closing the menu or changing the document/active layer
clears the ref and redraws the canonical positive revision. Adjustment layers are excluded because their compositor
path mixes the effected backdrop at opacity and does not apply raster/group blend math.

Two sibling modules reuse that same render-only mechanism through the shared `isTransientRenderRevision` predicate.
`src/lib/shell/lookPresetPreview.ts` (Live Look Audition, PT68) auditions an op-preset "look" — the adjustment nodes it would
add — on the active raster layer while the preset menu is open, and `src/lib/effect/effectSoloPreview.ts` (Live Effect Solo
Audition, PT69) previews a single effect in isolation by temporarily enabling it and bypassing the layer's other active
effects. Both derive a shallow render-only document keyed to a safe transient render revision (`-2`, `-3`, ...), so the
compositor recomputes without the canonical Zustand document changing; neither can enter history, dirty state, recovery,
serialization, export, snapshots, scopes, handoff copy, or automation status. Pressing Escape (or clearing the target)
discards the audition and redraws the canonical positive revision.

The IMP2 effect-parameter and effect-opacity drags reuse the same transient-revision convention from inside
`editorStore`: while an `effectDraft` is active, `previewEffectParam`/`previewEffectOpacity` stage each intermediate value
through `withTransientRevision`, which stamps a monotonically decreasing negative revision so committed-state consumers
(such as the layer-thumbnail readback) skip synchronous GPU work until the drag ends. `committedRevisionAfterPreview`
then restores a real positive revision on commit, and only that committed value pushes a single history command.

Before/After effects comparison is another render-only boundary, but it deliberately does not manufacture a second
`Document`. The session-only store fields describe whether the split or momentary Before peek is visible and retain a
normalized document-space divider position. They are absent from `Document`, history, local persistence, recovery,
and `.gimpshop` manifests. The compositor's internal `effects-bypassed` traversal skips adjustment layers, layer/group
adjustment stacks, and layer styles without calling the normal zero-effect executor path, so it cannot evict canonical
effect caches. Pixels, text, masks, selection clipping, visibility, opacity, transforms, hierarchy, and blend modes
remain identical on both sides; this is why the UI says **Before**, never **Original**, and the control's tooltip says
what Before leaves out.

The bypassed frame is presented once and copied from the drawing buffer into a canvas-sized RGBA8 screen texture.
The canonical full frame is then presented, and a small overlay shader restores the captured Before pixels only inside
the document and to the left of the split. Divider-only movement therefore re-presents instead of recompositing, while
the capture key follows render-document identity/revision, GPU content invalidations, viewport, drawing-buffer size,
DPR, and theme backdrop. Normal rendering releases the comparison texture. Public composite readback, save/export,
snapshots, Scopes, Navigator, automation, and handoff paths remain full/After-only.

The shared Radix `Select` keeps live preview opt-in. A preview-enabled control associates explicit instructions with
its trigger, announces the focused candidate, keeps the canonical item checkmark intact, and renders a viewport-bounded
scroll region with Radix scroll controls for long lists. Combobox/listbox/option descendants are treated as global
shortcut boundaries by `isEditableTarget`, so Arrow navigation cannot also nudge the canvas layer. The top-level shell
uses shrinkable, overflow-contained grid rows; on very narrow screens the application-menu nav becomes a horizontal
scroll strip while the workspace and command controls remain fixed.

When adding a new mutating feature:

1. Add precise model types if needed.
2. Add a store action that validates the active document/layer state.
3. Push a named command with undo and redo behavior.
4. Invalidate effect caches or thumbnails when the result can affect rendering.
5. Mark the document dirty when the change affects saved output.

## Automation Architecture

Automation is a set of closed, local contracts layered under the React surface. It is not a second editor or a
general command interpreter. The map below is deliberately explicit because these directories mark authority and
residency boundaries; it is checked against the contributor tree.

```text
src/automationRuntime/                         coordinators, bridges, runtime composition
src/automationRuntime/creativePartner/          bounded assignment lifecycle and stage scheduling
src/ui/automation/                             review, consent, previews, operator controls
src/ui/automation/agentRun/                    Ask, image engine and shared review controls
src/ui/automation/agentRun/workspace/          extracted shell, composer, cards, copy, types, focus
src/ui/automation/agentRun/provider/           browser-provider controls and transports
src/ui/automation/agentRun/creative/           continuous asking and reviewed correction UI
src/ui/automation/agentRun/creative/references/ local reference and project-example presentation
src/ui/automation/agentRun/creative/partner/    persistent Ask presentation and explicit decisions
src/ui/automation/agentRun/creative/partner/area/ composer area chip, wash overlay and point/brush gestures
src/ui/automation/agentRun/creative/partner/regions/ detached region review and display overlays
src/ui/automation/agentRun/creative/partner/taste/ explicit local comparisons and preference review
src/ui/automation/agentRun/creative/partner/context/ included, consumed and saved context presentation
src/ui/automation/agentRun/creative/partner/series/ target, group and exact subset review
src/ui/automation/agentRun/creative/partner/activity/ factual live assignment and durable job outcomes
src/ui/automation/agentRun/creative/partner/demonstration/ explicit manual-edit interpretation review
src/ui/automation/agentRun/creative/partner/host/ stable Ask subscription and private canvas-session entry
src/ui/canvas/agent/partner/                   lazy private Ask session and native canvas composition
src/ui/automation/aiTreatment/                 editor overlay for CLI treatment runs
src/ui/automation/jobs/                        durable-job and current-run presentation
src/ui/automation/applyRecordedSteps/          project recipe runner and batch model
src/ui/automation/shared/                      cross-lane navigation and presentation helpers
src/ui/projects/batch-export-review-lazy/      batch export settings, SKU naming, export list, and zip delivery
src/ui/projects/consistency/                   on-device photo measurements and the Check Consistency dialog
src/ui/projects/duplicates-lazy/               on-device duplicate matching and removal review
src/ui/projects/destinations/                  project destinations: strip, export window, report (rules in src/lib/library/deliverables/)
src/ui/projects/home-lazy/                     project templates and the long projects list
src/ui/projects/families-lazy/                 grouped-by-product grid view, shape scanning, and framing checks
src/ui/projects/organization-lazy/             subset, collection append, import-result, replace-on-import, and product-list dialogs
src/ui/projects/overview-lazy/                 the project page's stage row, what happened while away, and delivery problems
src/ui/projects/products-lazy/                 products table, product list import, shot list, and renaming from product data
src/ui/projects/project-methods-lazy/         sample checks, saved looks, result review, and Keep
src/lib/automation/                            UI-neutral contracts and execution boundaries
src/lib/automation/agent/                      bounded agent contracts and canvas port
src/lib/automation/agent/brief/                drafting, compilation, inbox, handoff
src/lib/automation/agent/capability/           capability catalog, tool names, starters
src/lib/automation/agent/creative/             ephemeral session contracts and candidate continuity
src/lib/automation/agent/creative/regions/     detached masks, native admission and preservation
src/lib/automation/agent/creativePlanner/      bounded model proposals and comparative evidence
src/lib/automation/agent/creativePartner/      finite assignment graphs, contracts and capability admission
src/lib/automation/agent/creativePartner/regions/ detached region staging and reviewed mask algebra
src/lib/automation/agent/creativePartner/taste/ bounded comparison experiments and attribute borrowing
src/lib/automation/agent/creativePartner/resources/ bounded buffers, exhaustive coverage and proof accounting
src/lib/automation/agent/creativePartner/demonstration/ exact settled spans and inert absolute interpretation
src/lib/automation/agent/creativePartner/series/ draft series persistence and compatibility
src/lib/automation/agent/delegation/           assignments, profiles, track records
src/lib/automation/agent/execution/            admission, exact gates, witnesses, cross-document work
src/lib/automation/agent/ghost/                provider-free previews and reversible staging
src/lib/automation/agent/layer/                typed layer/effect proposals and execution
src/lib/automation/agent/local/                checked local planning and tool execution
src/lib/automation/agent/mcp/                  companion inbox protocol, client, catalog
src/lib/automation/agent/operation/            operation policy, allowlists, taste ledgers
src/lib/automation/agent/plan/                 plan records, edits, presets, scorecards
src/lib/automation/agent/project/              project look grants, rehearsal, and series adaptation/review
src/lib/automation/agent/recipe/               photo actions and document builders
src/lib/automation/agent/review/               observations, verification, and repair decisions
src/lib/automation/agent/run/                  conversations, checkpoints, replay, continuation
src/lib/automation/agent/selection/            selection proposals, bindings, execution
src/lib/automation/agent/trust/                authority, consent, policy, graduation
src/lib/automation/core/                       canonical data, parsers, digests, budgets, witnesses
src/lib/automation/procedure/                  reviewed Procedure V1/V2/V3 contracts
src/lib/automation/project/                    project planning, memory, and durable jobs
src/lib/automation/provider/                   response protocols and bounded transports
src/lib/automation/recipe/                     closed catalog, runtime, and execution gate
src/lib/automation/recorded/                   recorded automations: generalize, compile, replay
src/lib/automation/spatial/                    local-region review, authority fences, receipts
src/lib/automation/studio/                     zero-authority Creative Studio grammar
```

`src/ui/automation/` owns presentation: it makes an operator review previews,
grant consent, acknowledge recovery, and choose a local region.
`src/automationRuntime/` composes that UI with the long-lived job and same-tab
run coordinators. The domain modules under `src/lib/automation/` stay UI-neutral
and accept dependencies at their boundary; they do not import UI components
to obtain authority.

Jobs provides explicit interactive-checkpoint review through its existing validated local loader.
The presentation holds a bounded scalar journal projection and recorded recovery prerequisites;
it has no document locator or live-document proof. Refresh is explicit. A handoff rereads the exact
reviewed digest and existing paused/quarantine eligibility before the unchanged foreground bridge.
It grants no authority and resumes nothing. Its request lifetime is independent of row placement,
and the parent makes checkpoint review and project Target Results mutually exclusive.

`src/lib/automation/agent/canvasPort.ts` is the injected contract to the canvas host. The canvas
implements GPU access, browser IO, transient documents, checked snapshots,
inspection, and exact resource commands; automation asks only for the typed
capabilities declared by that port.

The UI directories group operator journeys, not authority. `agentRun/creative/` presents Ask, `agentRun/generalImage/` presents the optional image engine, and `agentRun/workspace/AskPanel` hosts Ask. Provider and source controls used by Ask remain shared. Agent Shift shows scheduled work and Jobs shows durable runs. The treatment overlay displays progress from the CLI, and the project recipe runner queues work to Jobs. Creative Studio remains separately lazy and zero-authority.

Within the agent contract, brief/capability/delegation/ghost/local/plan directories prepare bounded
work; execution/layer/selection/recipe directories admit exact typed mutations; MCP, operation, and
trust directories constrain transport and authority; and project/review/run directories retain
reviewable plans, observations, checkpoints, and receipts. The sibling benchmark, core, procedure,
project, provider, recipe, spatial, and studio domains keep shared parsers and policies out of React.

`src/lib/security/` enforces browser CSP and credential-containment policy at provider and hosted
boundaries. `src/assets/` contains bundle-only runtime assets, and `src/assets/models/` holds the
licensed prebuilt LiteRT model reached only by the lazy, same-origin, human-reviewed local
segmentation path.

### Ask request and draft presentation

`src/ui/automation/agentRun/creative/partner/AskExperience.tsx` composes the conversation,
composer, review and retained session. In the shared desktop row, opening Ask folds the right dock
to a narrow rail, refits the photo, and consolidates canvas controls ([ADR 0111](adr/0111-ask-gives-the-photo-the-stage.md));
Graphite gives Ask a warm coral signature (`#ff7a50`) with a neutral 1 px draft hairline (`--graph-neutral`)
and dims inactive tool/dock rails to 60% opacity while a draft is visible ([ADR 0112](adr/0112-graphite-theme.md)).
On-device starting points submit through the same path as the composer: Ask renders local candidates through
the GPU sampler and selects up to three visibly distinct split thumbnails (strongest fix, mood, finishing touch)
cropped to the most changed area, with `More Starting Points` and eligible subject/background text choices
beside the row; hover and keyboard focus immediately audition at viewport resolution via the render-only lease
([ADR 0121](adr/0121-ask-split-starting-points.md), [ADR 0126](adr/0126-photo-specific-starting-points.md)).
`AskConversation.tsx` presents the person's words and a short reply; request
reuse and interpretation details live in More Options. `AskPhotoDraft.tsx` portals the draft
bar over the photo with Before, Discard and Keep when Ask is in its column layout. It obtains the before image while
the session is quiet; the comparison is presentation only. The bar keeps the Keep position
stable during checking, and `useAskKeep.ts` gates Keep in the UI while the host's private boundary verifies
native-operations correspondence and applies the edit at full document size ([ADR 0106](adr/0106-drafts-preview-keep-applies.md)). After Keep,
the panel offers Undo only for its own still-current History change, and kept whole-photo looks can be
previewed and applied to other open photos or saved as a local recipe ([ADR 0114](adr/0114-kept-ask-look-on-open-photos.md)).

`src/lib/automation/agent/creativePartner/intentCompiler.ts` resolves supported relative
follow-ups against the last change and unkept step. It admits the native on-device adjustment
ranges, including black and white through saturation; model-authored values retain their
narrower bounds (ADR 0099). Single-clause brightness, darkness, contrast, vividness and shallow-DOF blur requests
with no safe visible headroom return `'already-satisfied'` in plain words without staging an invisible draft or
routing to the image engine ([ADR 0125](adr/0125-on-device-already-satisfied-and-cast-diagnostics.md)), and
`Cinematic`, `Moody` and `Noir` adapt to photo highlight/shadow headroom ([ADR 0128](adr/0128-perceptual-clipping-diagnostics-and-mood-rolloff.md)).
`assignmentCoordinator.ts` under `src/automationRuntime/creativePartner/` owns strength scaling and checked draft preparation.
Eligible drafts show More and Less controls in the photo bar.
`src/ui/canvas/agent/partner/creativePartnerCanvasHost.ts` renders drafts at display resolution (refining only the
visible region plus filter halo at high zoom, with 256 px photo statistics cached per `(renderer, document version)`),
uses exhaustive GPU `texelFetch` pyramid reduction (`cp-gpu-native-source-v1`, unit opacity, regional complement)
above `CREATIVE_MAX_SOURCE_PIXELS_V1` (3 MP) instead of reading full-resolution tiles back to CPU ([ADR 0124](adr/0124-gpu-native-identity-for-large-local-drafts.md)),
caches working subject cutouts (`≤ 1500 px`, `≤ 8` versions) in `createSubjectBackgroundPreparation` with
edge-aware/GPU refinement (`subjectCutoutGpuRefine`) at full size on Keep ([ADR 0129](adr/0129-working-cutout-cache-and-edge-upsampling.md)),
and owns draft/audition presentation separately from native Keep publication.
Local quality diagnostics run via `npm run photos:judge` (`scripts/photoJudge/cli.ts`), which exercises Ask in private
headless Chromium without pressing Keep or contacting external networks ([ADR 0113](adr/0113-local-ask-photo-diagnostics.md), [ADR 0125](adr/0125-on-device-already-satisfied-and-cast-diagnostics.md), [ADR 0128](adr/0128-perceptual-clipping-diagnostics-and-mood-rolloff.md)).

### How big automation actually is, and what that costs

Measured 2026-09-16, non-test and test files together. This predates ADR 0101 and is not the current inventory:

| directory | files | lines |
|---|---:|---:|
| `src/ui/**` | 1,120 | 306,955 |
| `src/ui/automation/**` | 569 | 160,519 |
| `src/ui/canvas/**` | 253 | 66,987 |
| `src/lib/automation/**` | 963 | 249,882 |

Automation is **52.3% of `src/ui` and 2.4× the canvas directory**. Treat it as its
own application with its own contract, not as a feature panel — that is what the
UI-neutrality rule above, the manifest single-source rule, and the ADR-first
authority rule are all defending.

Two things follow, and both are enforced rather than advisory:

- **It costs no install-time bytes it has not paid for.** Ask ships as an
  on-demand segment under its own fence in `scripts/check-bundle-budget.ts`, and
  the entry chunk is forbidden by name from reaching `src/lib/automation/provider/`,
  `src/lib/automation/procedure/`, `src/lib/automation/project/`, and every module of the recipe
  catalog. Size alone is
  not a defect; an eager import would be.
- **It must not dilute the editor's own test floor.** `src/ui/**` was gated as a
  single aggregate, and more than half of that glob is automation — so automation
  coverage could rise while canvas and panel coverage fell and the gate stayed
  green. `vitest.config.ts` now gates `src/ui/automation/**` separately from the
  rest of `src/ui/**`, each at its own measured floor.

### Record guards: two shared tiers, and the copies that must stay copies

Automation parses untrusted provider output, so "is this a record?" is a security question and not a
convenience. IMP56 found that predicate existing as **23 private copies** that had drifted into
**six semantics under two names** — including one in a since-removed provider module *named*
`isPlainRecord` whose body performed no prototype check at all.

The vocabulary is now three tiers, and picking the right one is a real decision:

| use | tier | where |
|---|---|---|
| "can I index string keys on this?" | `isRecord` | `@/lib/guards` (entry chunk) |
| parsed off a wire, before its fields are read | `isPlainRecord` | `@/lib/automation/guards` |
| about to be enumerated, digested, or re-serialised | `isExactDataRecord` | `@/lib/automation/guards` |

`isPlainRecord` adds "prototype is `Object.prototype` **or null**"; `isExactDataRecord` adds "no own
symbol keys, and every own property is an enumerable **data** property" — so reading a field cannot
run foreign code. The hardened tiers deliberately live on the automation side rather than in
`@/lib/guards`, which is entry-chunk-resident; only automation needs them, and boot is the scarcest
budget class.

**Both shared tiers accept a null prototype, and that is load-bearing.** `Object.create(null)` is
this codebase's idiom for an opaque DTO (214 uses in `src`), and `src/test/agentWireFixture.ts`
feeds null-prototype objects to wire parsers on purpose. A stricter shared tier would reject values
the app constructs itself.

**Two groups of local copies survive on purpose, and each says why in place.** Do not "finish the
dedup" by folding them in — every one of these would be a *weakening*, which is the one thing the
consolidation forbids:

- Five files in `src/lib/automation/project/` require `Object.prototype` **exactly**, rejecting a null
  prototype, because they validate JSON Schema documents and `JSON.parse`d provider arguments.
- `src/lib/automation/agent/agentProtocolJson.ts`'s `ownRecord` admits exactly what
  `isExactDataRecord` admits, but is
  built from primordials captured at module load and walks keys with an index loop — it refuses to
  depend on a mutable `Array.prototype.every` while canonicalizing an untrusted procedure.

### An unreferenced export here usually is not dead code

A reference scan over the whole repo finds ~446 exported symbols nobody imports, three quarters of
them in automation. **Reading them is the point: 79% are constants** — per-module version tags
(`DELIVERY_CATALOGUE_V1`), tunable limits (`SPATIAL_MASK_UNREFERENCED_RETENTION_MS`), and
reason/outcome tables. This subsystem's style is to *declare* its versions, limits and enumerations
as a named surface whether or not another module imports them today, and the Creative Studio grammar
(pre-release, parser-only) does it for every module it has.

So a reference count is a **candidate generator, not a work list**. Deleting or un-exporting these
would hide documented values from the next reader and from any test that wants to assert against
them. When auditing dead surface here, separate constants from functions first; only the functions
are worth the per-symbol deletion protocol in
`.codex/imp56-convention-becomes-enforcement.md`.

### Execution and authority flow

Ask prepares a bounded draft through its coordinator and canvas host. Checked source and revision witnesses bind the draft to the current document. The person chooses Keep before native publication; drafts do not enter History. The image engine has a separate reviewed task and candidate boundary. Shared recipe, Jobs and spatial workflows retain their own checked execution and review gates. No generic command-string, shell, browser or filesystem authority follows from these surfaces.

### Documents, canvas, and history

Canvas hooks assemble a stable agent gateway while `CanvasView` remains the
owner of rendering and browser-facing operations. The document-tab store keeps
the authoritative in-memory tab timeline and exact savepoint document objects;
ordinary tab switches preserve live document state and history rather than
serializing through an image. A completed save clears dirty only when it still
names that exact document object. Raster brush history uses changed, coalesced
tiles where possible, and tile capture/restore validates texture geometry and
storage before it changes GPU state. Framebuffer-pool and resource cleanup are
similarly explicit so an edit/undo path does not retain a stale GPU lease.

### Jobs and recovery

Durable project work belongs under `src/lib/automation/project/jobs/`. Its IndexedDB ledger, coordinator and checked submission contracts retain reviewed metadata and receipts. Jobs use explicit pause, resume, cancel and review states. Interactive-run checkpoint records remain stored, but the retired reviewed-run workspace cannot resume them. Retirement adds no deletion or migration.

Before a saved look runs, the compatibility check compares its helper and check identities with the installed catalog. Review recognizes both earlier per-photo receipts and a run stopped by a stale look. Retrying on samples carries supported settings into a new trial so acceptance can append a successor version. [Compatibility check](../src/lib/automation/generalImage/methodLocalCompatibility.ts) · [Stale result](../src/lib/automation/project/jobs/projectMethodStaleResult.ts) · [Sample retry](../src/ui/projects/project-methods-lazy/projectMethodReproof.ts)

### Provider, static, and hosted boundaries

`src/lib/automation/provider/responsesProtocol.ts` supplies the OpenAI Responses-compatible
protocol types and bounded instruction runner without granting editor authority.
In `standalone` and `hosted`, provider credentials and transports remain Node-side or
same-device loopback concerns. The separate `agentic` artifact admits only the two reviewed
BYO-key browser transports under [ADR 0046](./adr/0046-byo-key-browser-provider-transport.md),
with explicit selection and reviewed sharing; no artifact may contain a compiled-in key.
See [BYO-Key Browser Providers](./AUTOMATION.md#byo-key-browser-providers-agentic-artifact).
Provider-dependent routes require their own disclosed transfer and
consent path; their local contract coverage is not a claim of provider quality,
availability, cost, or deployment behavior.
The security layer checks the configured image worker origin before the browser uses it. [Image worker origin policy](../src/lib/security/imageWorkerOrigin.ts)

The Procedure Skill and Region Suggestion companion routes expose shared
request builders and response parsers. Their fixed-fixture workflow canary uses
those same boundaries rather than a second route-specific wire protocol; it
still has no editor, file, or execution authority.

The normal editor, Library, history, handles, and local recovery remain local.
Standalone/static builds have no upload path and no browser provider credential
or direct provider transport. The only Cloud backup exception is explicit,
per-project backup by a signed-in hosted user, limited to the metadata and
snapshot-source archives described in [ADR 0002](./adr/0002-hosted-project-backup.md).
Outside that opt-in exception, the hosted control plane is limited to identity,
admission, billing, audit, and runtime configuration; it is not an editor-pixel
or Library/history service.

## Rendering Pipeline

The compositor and WebGL helpers live under `src/engine/`. GPU ownership stays there:
`src/engine/gl/` contains low-level context, program, texture, framebuffer, pool, and quad helpers;
`src/engine/shaders/` contains shared GLSL and blend/filter templates; and `src/engine/ops/`
contains operation definitions, shader wiring, executors, and presets.

Important pieces:

- `src/engine/Compositor.ts`: document rendering, layer traversal, blend/style/effect composition, selection and viewport handling.
- `src/engine/groupCompositing.ts`: pass-through-group eligibility and isolation-reason logic (opacity/mask/effects/styles/transform) consumed by the compositor.
- `src/engine/ResourceManager.ts`: GPU resource ownership and bridge operations for layer textures, masks, selections, caches, and thumbnails.

The typical frame:

1. Ensure the active document has GPU resources for each visible drawable layer.
2. Traverse layers from bottom to top, respecting groups and visibility.
3. Render a layer source into an intermediate target. Raster layer styles first derive a mask-aware,
   opacity-neutral source in document coordinates, so offset, rotation, and partial layer size do not
   disable or stretch the style geometry.
4. Execute enabled AdjustmentNode passes, using cached outputs where possible.
5. Apply masks, selections, opacity, transforms, and layer styles.
6. Blend the result into the accumulator with the selected blend mode.
7. Final-blit the accumulator into the canvas with viewport pan/zoom and linear-to-sRGB conversion.

Contiguous `clipToBelow` siblings are planned as one clipping run. The compositor renders the base into a
transparent document-sized pair, retains its post-mask/effect alpha, and constrains every clipped raster,
group, style, and adjustment mix to that alpha. It then blends the completed run over the real backdrop once
using the base blend mode and opacity. A `group`-scoped adjustment forces its nearest pass-through parent onto
the isolated path and therefore cannot leak into content below that group; a `backdrop` adjustment preserves
the traditional accumulated-backdrop behavior.

There is no vertex-stage layer transform. Every layer draw is a fullscreen triangle whose fragment shader maps each
document pixel *backwards* into layer space, rejects anything outside the layer rect, and samples. That single inverse
mapping has two branches. The default one un-rotates about the layer center from `uLayerOffset`/`uLayerSize`/
`uLayerRotation`. When a raster layer carries the optional perspective `quad`
([ADR 0012](./adr/0012-layer-quad-transform.md)), `drawTextureLayer` instead solves the 4-point homography on the CPU,
uploads its inverse as `uInverseHomography`, and the shader takes a projective branch that divides by w and rejects
`w <= 1e-6` as beyond the horizon. Because masks sample the same `layerUv`, layer styles render their source *through*
`drawTextureLayer`, and clipping runs sample in document space, all three follow the warp with no code of their own; a
present quad also forces bilinear filtering. Groups and adjustment layers draw with `layerIsDocument = true`, skip the
mapping entirely, and therefore never carry a quad. The effect selection-clip shader carries the matching forward map,
normalized by the source-pixel rect.

In effects-comparison mode, the same traversal first runs its internal bypass variant to refresh the retained Before
screen only when its capture key changes, then ends on the normal full variant so the compositor cache and every
downstream readback remain canonical.

The layer model uses straight alpha. Blend/composite code premultiplies only where the GIMP/GEGL math requires it.

Beyond rendering, the compositor also exposes:

- captureCompositeSample: a downscaled sRGB readback of the full composite (256-px long edge) used by
  the Scopes panel to build the waveform/parade/vectorscope each document revision.
- sampleCompositePixel / sampleCompositePixelSrgb16: one-pixel siblings of the canonical sRGB readback path. The
  human-only Pixel Provenance Inspector dynamically imports its evaluator only after an explicit canvas click, then
  uses these bounded GPU readbacks for actual compositor counterfactual checkpoints. It never ports effects, layer
  styles, masks, opacity, clipping, or blend equations to TypeScript. Both calls and `CompositorReadback` restore their
  caller's GL framebuffer, program, viewport, scissor, active texture, and bound texture state before returning.
- applyDisplacementWarp: the Liquify warp pass — it resamples a layer's pre-stroke backup through an
  RG32F displacement grid (texelFetch-based bilinear) straight into the live layer texture.
- getPerfStats / runBenchmark: rolling per-frame timing for the performance HUD and a
  gl.finish()-synchronized throughput benchmark. The frame-time math lives in src/lib/platform/perfStats.ts.

### Incremental compositing (dirty-region replay)

Painting no longer recomposites the whole document per pointer move. The two scissored drawable
seams (`applyCoverageRegionToDrawable`, `applyImageRegionToDrawable`) record their dirty rect into a
`pendingDirty` union beside the existing revision bookkeeping instead of resetting the whole-frame
cache; when the composite cache key still matches, `compositeVariant` asks the pure planner
(`src/engine/compositeDirtyRegion.ts`, with `src/engine/ops/opSpatialClass.ts` classifying each
adjustment op's spatial reach) for a tile-snapped document rect, then replays the unchanged
`renderLayerSequence` under a document-space scissor over the existing accumulator ping-pong — same
blend math, same pass order, only the fragment coverage shrinks, and zero new persistent GPU memory.
Every construct the planner cannot prove correct (active layer styles, group effect stacks, spatial
adjustment layers, warp-domain ops on the edited layer, oversized regions, transient preview
revisions) bails to the ordinary full recomposite, so zero visual change holds by construction;
`applyLayerEffects` always runs scissor-free on fully-valid layer sources so the effect LRU can never
cache a partial frame. `invalidate()` keeps its meaning for every rect-less mutation, readback and
export consumers still observe a whole-frame-correct cached composite, and the PerfHud "Composites"
line counts full vs region replays. Full design, admission gates, and rollback:
[`docs/adr/0016-incremental-compositing.md`](./adr/0016-incremental-compositing.md).

### Exact WebGL context-loss checkpoint

The debounced recovery cycle also captures a separate, in-memory `ResourceManagerSnapshot` for WebGL context loss.
This is a raw checkpoint, not a PNG archive: RGBA16F color textures are read back as `Float32Array`, RGBA8 layer masks
and the selection are retained byte-for-byte, and the complete resource map includes live layers plus opaque GPU
history/redo backup ids. Capture preflights the aggregate byte count before allocating arrays and is capped at
384 MiB in `CanvasView`; an oversized or partial checkpoint is discarded rather than advertised as recoverable.

The checkpoint carries a signature over every open tab's document/history identity, revision, stack lengths, and
tracked bytes. After `webglcontextrestored`, a fresh compositor accepts the snapshot only if that signature still
matches and every texture fits the new context's maximum dimensions and exact storage format. Restore validates and
uploads transactionally before releasing old resources. A missing, stale, oversized, incompatible, or corrupt
checkpoint leaves rendering halted with an honest reload path to the per-tab 8-bit tiled crash checkpoints (or a
legacy archive record); it never silently downgrades an exact float checkpoint.

## Effects And Filters

src/engine/ops/registry.ts declares all operation metadata: operation type, label, category, parameter specs, and defaults. The UI and menus consume the registry rather than hardcoding filter lists.

There are 61 operations across eight categories (`src/engine/ops/registry.ts` is the authoritative inventory):

- Tone (11): brightness-contrast, levels, curves, exposure, threshold, invert, linear invert, desaturate, posterize, solarize, clarity.
- Color (14): hue-saturation, color balance, selective color, vibrance, temperature, black & white, channel mixer, gradient map, 3D LUT, photo filter, color fill, split toning, tritone, sepia.
- Blur (5): gaussian blur, box blur, motion blur, radial blur, tilt-shift.
- Sharpen (3): unsharp mask, sharpen, high pass.
- Noise (4): RGB noise, HSV noise, spread, film grain.
- Pixel (1): pixelize.
- Stylize (14): vignette, emboss, edge detect, glow, halftone, oil paint, scanlines, comic, sketch, dither, lens flare, light leak, clouds, glitch.
- Distort (9): twirl, ripple, waves, pinch/bulge, lens distortion, lens correction, polar coordinates, chromatic aberration, kaleidoscope.

Each node also carries an optional `opacity` (Fade) that mixes its output with its input in linear light.

### Proving the blend math on a real GPU

`blendModeGLSL` ships 39 `f` branches. `src/engine/blendReference.ts` is the CPU transliteration of
the ones with a proven reference, and the parity canary drives both implementations from one table:

- **The harness is shipped code, not test code** — `src/engine/shaders/blendParityHarness.ts` and
  `blendIfParityHarness.ts`. They supply the shared samples and reference to the parity tests.
- **The Node half** (`blend.parity.test.ts`, `blendIf.parity.test.ts`) checks what does not need a
  GPU: the epsilon sits inside its designed window, the samples are exactly representable in
  binary16, the shipped GLSL still matches the formula the CPU reference mirrors, and every branch
  point in the table is continuous so no sample can land on a cliff.
- **Historical GPU proof** used the Chromium WebGL2 blend spec. Its retired source is
  available in the pre-removal tree named in [ADR 0142](adr/0142-concurrent-landing-gate.md).

A mode is admitted to the table when its CPU reference is a closed form with no `safe_div` and no
discontinuity a sample could land on: 18 modes today. Divide / Dodge / Burn / Vivid light (division
near zero), Hard mix (a step), the HSV/HSL/LCh component family (hue crossover) and Dissolve (a
per-fragment hash) each need their own tolerance story and are pinned as excluded.

Adding an operation usually means:

1. Add the AdjustmentOpType union member in src/model/AdjustmentNode.ts.
2. Add an OP_DEFINITIONS entry with typed params and safe defaults.
3. Wire the shader/pass implementation in the op executor.
4. Make sure alpha, color space, selection clipping, and FBO release behavior match existing patterns.
5. Verify that Inspector, Filter/Image menus, presets, serialization, and project load paths continue to work.

## File IO

File and project IO uses focused domains under `src/lib/`. `src/lib/image/` handles browser decode,
sampling, encoded dimensions, density, profile inspection, and source provenance;
`src/lib/export/` owns raster/PDF/TIFF encoding and Export-for-Web helpers; and `src/lib/project/`
owns native `.gimpshop` and interchange codecs. `src/lib/platform/` owns feature-detected browser
APIs, preferences, diagnostics, service-worker state, allocation limits, tiled storage, and crash
recovery plumbing.

`src/lib/run/` holds what happened in one run, photo by photo. `src/lib/run/contract/` is the versioned `run-v1` format:
types, reason codes, checks, reader and writer, with nothing imported from outside it; `src/lib/run/contract/samples/`
has a small finished run. No tool writes the format yet, and it is not in the web bundle. See
[run-contract.md](run-contract.md).

`src/lib/referenceImages/` stores sanitized generated-reference records on-device, while
`src/lib/hosted/` contains optional hosted access and explicit opt-in Cloud-backup clients.
`src/types/` contains compiler-only browser API declaration shims; it contributes no runtime code,
and its File System Access declarations support the feature-detected platform wrapper.

- `src/lib/image/open.ts`: decode browser images and produce source pixels.
- `src/lib/export/exportFormats.ts`: export formats, file names, download, and the way into the encoders in `exportEncoders.ts`.
- `src/lib/export/pngWriter.ts`: an exact 8-bit RGBA PNG writer, used wherever straight alpha has to survive.
  A 2D canvas backing store is premultiplied 8-bit, so `putImageData` -> `convertToBlob` quantizes
  RGB by alpha — bounded by roughly `255 / (2a)`, which is one code value at alpha 128 and total
  colour destruction below alpha 4 (measured in Chromium on the produced PNG's IDAT: `(200, 100, 37, 1)`
  came back as `(255, 0, 0, 1)`). Both project writers and the unscaled transparent PNG export path
  use this writer instead; scaled exports still go through the canvas, where the premultiplied step
  is intrinsic to the resample. `src/lib/project/projectPixelFidelity.test.ts` runs the production
  encoder with no test seam and compares bytes.
- `src/lib/export/exportSizePresets.ts`: Export-for-Web size queues, aspect-safe dimensions, filename suffixes, estimates, and
  locally persisted presets. Canvas scoped capture supports the exact document, feathered-selection bounds, and
  active raster/text/group bounds; the selected scope becomes the source dimensions for every queued target.
- `src/lib/project/projectFileKinds.ts`: synchronous file-kind predicates and download-name helpers, split from the codecs so recognising a project file never loads one (the codecs load at their call sites).
- `src/lib/project/gimpshop.ts`: native `.gimpshop` ZIP format with manifest, image assets, source/display geometry, and ICC data.
  The manifest version is bumped conditionally: version 2 for a document whose text layers carry no per-character
  style runs (the whole pre-rich-text corpus, so those archives stay byte-identical), version 3 the moment one does,
  and version 4 the moment one carries paragraph typography or a DT6a character field. Rationale, refusal messages,
  and the reader's deliberate refusal to gate on the number:
  [ADR 0039](./adr/0039-rich-text-run-project-format.md) and
  [ADR 0044](./adr/0044-paragraph-typography-project-format.md).
- `src/lib/project/openRaster.ts`: OpenRaster 0.0.6 layered interchange, required merged image/thumbnail, hierarchy,
  common blend mappings, an explicit one-layer flattened export, and structured fidelity/compatibility warnings.
- `src/lib/project/photoshop.ts`: lazily imported `ag-psd` adapter for the documented common PSD subset, with size/decode bounds,
  a capability report, and structured warnings instead of claims of Photoshop-complete round-trip.
- `src/lib/image/colorProfile.ts`: ICC/container inspection plus normalized document color-pipeline metadata.
- `src/lib/image/sourceProvenance.ts`: immutable original name/type/byte size/modified time/fingerprint plus open/place mode and
  explicit capabilities. The editor embeds working pixels; it does not retain original file bytes, link a path, or
  offer live refresh, so refresh remains a re-import workflow.
- `src/lib/platform/tileStore.ts`: atomic document checkpoints made from content-fingerprinted 256px source/mask/selection tiles. A full
  checkpoint replaces stale manifests, retains omitted resources deliberately, verifies every loaded tile's address,
  dimensions, and fingerprint, and writes only content that changed.
- `src/lib/platform/sessionRecovery.ts` and `src/lib/document/documentTabs.ts`: production per-tab tiled crash recovery and bounded live in-memory sessions,
  respectively. Recovery revalidates the exact immutable document object immediately before GPU readback, enforces
  256 MiB per-record / 512 MiB aggregate / eight-record limits, and retains legacy `.gimpshop` archive restore support.
  Restart recovery is intentionally RGBA8 with empty history; ordinary live tabs and exact context recovery remain the
  lossless paths.
- `src/lib/platform/archiveLimits.ts` and `src/lib/platform/gpuTextureLimits.ts`: shared ZIP-expansion and WebGL-allocation preflight boundaries.
- `src/lib/recent/recentFiles.ts`: local recent-file metadata. Browser security still requires re-picking real files.
- `src/lib/platform/fsAccess.ts`: a thin, feature-detected wrapper around the File System Access API (`showOpenFilePicker`,
  `showDirectoryPicker`, `DataTransferItem.getAsFileSystemHandle`, and `queryPermission`/`requestPermission`
  re-grant). Every caller gates its UI on `supportsFileSystemAccess()` / `supportsDirectoryPicker()` and branches to a
  fallback — a multi-file `<input>`, the multi-file picker for folder import, and drag-drop — so Safari and Firefox
  never break; handles are simply absent there. The module is `window`/handle injectable and typed via
  `src/types/fs-access.d.ts` so the whole flow (unsupported → null, directory depth/count caps, permission ordering)
  is unit-tested in the Node vitest env, following the `eyeDropper.ts` idiom. This is what lets Chromium capture
  re-openable handles on open, folder import, and drop, and re-open recent/project documents losslessly.
- `src/lib/library/`: the Project Hub & Library data layer (see **Home and Library data layer** under **State And Commands**).
  `src/lib/library/libraryDb.ts` owns the `gimpshop-library` IndexedDB database (durable projects + the recents side-table),
  `src/lib/library/projectDocuments.ts` owns durable document snapshots in the separate `gimpshop-library-tiles` tile
  database, `src/lib/library/batchExport.ts` is the pure per-file "Export all documents" planner, and
  `src/lib/library/organization-lazy/` holds first-use planners for project subsets, collection appends, on-device
  product-list CSV matching, and replacing matching photos on import. The multi-file open,
  `Open Folder in Tabs…` import, and drag-drop-into-tabs flows are wired through these plus
  `src/lib/platform/fsAccess.ts`.

Project save/load should preserve document dimensions, color/profile metadata, canonical source/display geometry,
layer metadata (including clipping membership and adjustment scope), masks, selection, ruler guides, pinned
annotations, effect stacks, layer styles, text layers, source provenance, and pixel assets. Annotations are an
additive optional `.gimpshop` field; absent legacy fields default to `[]` without changing project version 1.
Version-1 projects written before clipping support load with `clipToBelow: false` and
`adjustmentScope: backdrop`; malformed structural relationships are normalized. Unknown or missing assets should fail
gracefully with a user-facing error instead of corrupting the document.

OpenRaster is treated as interchange rather than a native-save replacement. The archive remains baseline compliant,
while warnings explicitly call out rasterized text, omitted live adjustments/styles/masks/guides/selections, source
scale/rotation, clipping, and approximate blend mappings. The mandatory merged image preserves the rendered result
even when an editable OpenRaster concept does not exist. The separate **Flattened OpenRaster** path is deliberately
appearance-first: it writes the exact merged canvas and alpha as one full-canvas raster layer, preserving dimensions,
DPI, required merged image, and thumbnail while explicitly sacrificing editable layers, groups, hidden content,
text, adjustments, masks, transforms, selections, guides, and source metadata.

Layered export menu routes lazy-load their own review surface. Native preparation binds one exact
document/session/tab/compositor while the existing edit and transition fences cover readback and
encoding. Those fences and source scope release before review waits. Only a private immutable Blob
and frozen metadata survive into explicit download review, with a 512 MiB reviewed-artifact cap.
The callback carries metadata, never bytes or general download authority; its AbortSignal retires
delivery on UI departure. A requested download remains requested even if later Recents or notification
work fails. Native callers without a review callback retain direct delivery and codec limits.

PSD is also interchange, and its module is loaded only when PSD import/export is requested. The supported common
subset covers PSD (not PSB) raster layers, nested groups, clipping, bitmap masks, common blend/opacity/visibility
metadata, guides/resolution, and a limited editable text style alongside the raster preview. Adjustment/vector/smart
layers import only when a raster preview is available; Photoshop layer effects are reported rather than approximated;
text export is raster-only; 16/32-bit, embedded-profile, and unsupported-color-mode limitations are surfaced. The
adapter rejects PSB, unsupported modes, oversized files/decoded buffers, and never dereferences linked-file paths.

File parsing has layered allocation defenses. `.gimpshop` and OpenRaster reject over-limit compressed files before
reading, then cap ZIP entry count, per-entry expansion, and total expansion during decompression. OpenRaster also
rejects unsafe asset paths. PNG iCCP extraction caps both compressed input and decompressed profile output; JPEG APP2
and WebP ICC payloads share the bounded profile limit. Before project/interchange assets become WebGL textures, the
document canvas, canonical layer sources, masks, and selection are checked against the active GPU's maximum texture
size. These checks prevent an otherwise valid archive header from forcing unbounded CPU or GPU allocation.

### Marketplace main-image batch

`src/lib/marketplace/` is the pure-TypeScript core of `npm run marketplace:batch` (spec
`.codex/mkt1-marketplace-ready-batch.md`): marketplace profiles (Amazon main, Shopify, eBay, Walmart, or
an owner-supplied JSON profile), the fit-centre-pad layout, the single resample and white composite, shadow
presets, set consistency, the `marketplace-batch-report-v1` schema and the per-image checker. It has no DOM,
GL or file I/O. The editor imports it only through the click-opened `marketplace-batch-lazy`
on-demand root. `render.ts` owns the dialog's codec-injected render-and-check sequence; the CLI
still carries its own copy until the Phase 2 glue. The dialog at
`src/ui/projects/marketplace-batch-lazy/MarketplaceBatchDialog.tsx` accepts files, folders and
local project sources from the Hub, and the open document from File or Search Commands.
`openDocumentSource.ts` captures the current document composite only when Run loads that input,
using exact document/revision checks. Open Result decodes the output PNG through the ordinary
new-tab file opener; it does not overwrite the source or turn the rendered result into layers. Untagged cutout PNGs render offline with no
shadow; unsupported inputs are skipped with reasons. Results put failures first and export passing
PNGs and a validated report, including skipped inputs. Library snapshots retain straight-alpha
bytes; the browser uses alpha directly without the CLI's matte refinement. The shared colour-difference
numerical leaf occupies the same on-demand root without pulling the Ask workspace.
The batch CLI (`scripts/marketplaceBatch/`) does
decode, segmentation routing, export and reporting, and runs the Python cutout and shadow stage
(`scripts/generalImageWorker/marketplaceCutout.py` and its child, `marketplaceCutoutChild.py`) as one long-lived child process.

The checker measures the exported file after re-decoding it. Background, fill, size, aspect, centre and
shadow follow from the layout, so on their own they cannot show that the product is there. The
subject-presence rules can: `subjectArea` (opaque product share of the fill-target square), `subjectVisible`
(share of the opaque product that is not white), `sourceFrame` (how much of the source frame ring the matte
touches), `enlargement` (layout scale, profile-configurable) and `segmentation` (an `uncertain` mask fails).
The same polarity test (`maskSanity` in `subject.ts`) also chooses between SAM candidates and their
complements in the CLI. Drift compares every eroded-core pixel with the independently resampled source. An
empty core fails, and a core under half of the product warns that drift was not measured.
`subject.ts` and `profiles.ts` record the calibration of each threshold.

## UI Layout

The [deliberate-largeness review](./adr/0068-deliberate-largeness.md) records why large files
such as `CanvasView.tsx`, `editorStore.ts`, `useCanvasInteraction.ts`, `MenuBar.tsx`, and
`AdjustPanel.tsx` keep their coordination in one place. Use §2 for the section maps and the
rules for extracting code from files that still ship.

The React presentation layer lives under `src/ui/`: `src/ui/layout/` owns the application frame
and chrome, `src/ui/panels/` owns docked editor panels, `src/ui/canvas/` owns the WebGL host and
browser-facing canvas interactions, and `src/ui/primitives/` supplies themed accessible Radix
wrappers. `src/ui/dialogs/` contains shared editor dialogs and dialog-local state, while
`src/ui/hooks/` contains reusable React behavior such as reduced-motion handling.

`src/ui/hosted/` presents hosted admission, account, and Cloud-backup controls; `src/ui/hub/` owns
the eager Project Hub shell and sections; and `src/ui/projects/` owns project detail, culling,
synchronization, and archive-result UI. The automation and Creative Studio branches are described
in **Automation Architecture** because they are separately lazy review surfaces.

- `src/ui/layout/`: menu bar, toolbar, tool options, dock panels, status bar, and app shell.
- `src/ui/canvas/`: eager `CanvasView`, canvas actions context, optional-surface loader, and transient-document lifecycle;
  these are the entry seams that own the WebGL host, browser input, and renderer lifetime.
- `src/ui/canvas/hooks/` and `src/ui/canvas/geometry/`: canvas interaction/document I/O coordinators (the export and merge families in `useCompositeExport.ts` and `useLayerMergeActions.ts`; the input sub-hooks and `gestureGeometry.ts` beside the gesture coordinator) and local transform geometry.
- `src/ui/canvas/overlay/`: overlays, contextual and inline hosts, notifications, performance/provenance surfaces, and their placement gates — including the bottom-right view bar (`CanvasViewBar.tsx`), the corner's four seat insets (`canvasCornerSeats.ts`, one declaration with a strictly-increasing test), and the contextual strip's mount (`NextStepsStripMount.tsx`).
- `src/ui/canvas/pixelOps/`: canvas-scoped pixel helpers plus checked whole-layer, bounded-region, and reviewed spatial transactions;
  the implementation-heavy whole-image algorithms remain separately routed under `src/lib/pixelOps/`.
- `src/ui/canvas/snapshot/`: bounded composite capture, snapshot encoding/hydration, recent-capture tokens, and export-region reads.
- `src/ui/canvas/agent/`: bounded inspection sampling and selection-coverage computation, retained in the on-demand agent chunk.
- `src/ui/canvas/creativeStudio/`: reviewed Creative Studio artifact preparation, exact witnesses, and synchronous canvas publication.
- `src/ui/canvas/segmentation-lazy/`: first-use local-segmentation host, dialog, and LiteRT runtime boundary.
- `src/ui/layout/DocumentTabStrip.tsx`: accessible, horizontally scrolling live-document tabs with dirty state,
  retained-memory labels, bounded creation, middle-click/explicit close, and unsaved-change confirmation.
- `src/ui/panels/FontBrowser.tsx` + `src/lib/shell/fontCatalog.ts`: curated stacks plus an explicit, permission-gated Local Font Access
  flow. Numeric Weight and Width controls map onto variable-font `wght`/`wdth` behavior where the browser font supports it.
- `src/ui/panels/`: layers, properties, history, color, scopes, and navigator panels.
- `src/ui/badges/`: the Badges sheet and the group with a shape and a text it makes; `src/lib/badge/` holds the drawn designs, their words by region, colors and the calmest corner.
- `src/ui/primitives/`: themed Radix wrappers for dialog, dropdown, select, slider, tooltips, panel, separators, number input, and icon buttons.
- `src/ui/whatsNew/`: the What's New page, loaded when it is opened. `whatsNewTable.tsx` is its one table: a new feature adds one row there. The dot at Help and what start-up knows of it are in `src/ui/layout/menuBar/whatsNewStore.ts`.
- `src/ui/icons/`: the hand-drawn icons that replace a library drawing, one module per loading tier (`startupIcons.ts` is the only one start-up may import).

Appearance has three persisted preferences: Dark, Light, and System. `watchSystemAppearance` re-applies semantic
tokens and the WebGL backdrop when the OS color-scheme media query changes. Essentials and Pro remain presentation
modes over the same document/resources rather than separate feature or file-format tiers.

UI text should be compact and tool-like. Use lucide icons for icon buttons where possible, keep
controls keyboard reachable, and preserve the compiled design-token boundary in `src/theme/`;
`src/theme/tokens.css` is the semantic theme source and its co-located tests pin contrast behavior.

### Workspace experience disclosure

Selected-word formatting is launched by `adjust/useSelectedTextFormatting.ts` from a settled
Properties textarea range. Three private `src/ui/panels/text-format-lazy/` modules load only for explicit
review; shared font/catalog/native text helpers keep existing residency. The native
`commitTextRunStyle` command owns checked installation and History. Captured-color comparison
likewise keeps a small `color/CapturedColorComparisonLauncher.tsx` outside three private
`src/ui/panels/color-comparison-lazy/` modules. Its two choices copy scalar sample facts without resampling.
Both exact source families belong to the non-Agent first-use budget and cache after successful use.

Open Recent's workflow satellite retains one exact entry/handle pair through refusal. Ordinary Save
feedback is a scalar observation around the native transaction; the lazy details surface separates
current destination, saved state and historical delivery evidence. Neither presentation acquires
file authority. Library photo discovery uses one composed metadata projection for shown-set
actions, while selected-set actions preserve hidden IDs. Layer match collection uses native
selection only; its member review explains structural group scope before existing actions.

Ask's treatment chooser binds one eligible property to the displayed input context; omitted selectors retain existing callers and explicit invalid selectors refuse before work starts.

`src/lib/shell/experienceMode.ts` defines the `essentials | pro` presentation preference. It is deliberately
outside the Document model: changing it must not create a history command, mark a document dirty, alter
pixels, change file compatibility, or grant/revoke any capability. `main.tsx` resolves the saved choice
and applies `data-experience` to the root before React renders; `editorStore.ts` exposes the current value
and small set/toggle actions. The choice is stored in localStorage as `gimpshop:experienceMode`.

Startup resolution is conservative:

- A valid explicit value wins.
- Confidently empty GIMPshop storage starts in Essentials and persists that choice.
- Existing `gimpshop:` or `gimpshop.` state without a mode key migrates to Pro, preserving the previously
  visible full editor surface.
- Malformed, unreadable, unenumerable, or unwritable storage falls back to Pro.

Disclosure is implemented at the UI edges. Toolbar keeps a focused direct-tool set plus a More-tools menu
in Essentials. PanelDock renders a Radix tab-based Focus Dock for Layers, Inspector, History, and
Color, force-mounting the four panel bodies so local search/draft state survives tab changes while CSS hides
inactive content. Expensive visibility-dependent work remains gated: the hidden Inspector panel retains its local
drafts but does not schedule GPU histogram readback until selected. Each active body owns the remaining height
through an independent ScrollArea. Pro uses a persisted, resizable split dock: Layers remains the structural anchor
while an adaptive Inspector disclosure groups position, provenance, histogram, looks, typography/handoff, effects,
and other specialist controls. The Inspector becomes a deliberate narrow-screen drawer instead of compressing the
canvas below a usable width, while Automation, Scopes, Navigator, History, and Color retain independently scrollable
panel bodies. StatusBar swaps between
contextual guidance and full diagnostics; CanvasView progressively reveals empty-document presets and sample
tours; MenuBar owns the top-bar switch, View commands, Preferences cards, and the live next-steps strip portal.

Panel visibility and width remain shared workspace chrome. `activeEssentialPanel` is persisted separately
from the Pro `collapsedPanels` map in the version-tolerant panel-dock preference payload. Essentials focus,
toggle, bulk-collapse, and reset actions never rewrite the Pro accordion snapshot; Pro accordion actions do
not replace the selected Essentials tab. Window commands keep stable semantic ids in both experiences, and
workspace summaries/reset drift report the mode-appropriate model instead of deriving a fictitious accordion
state for Essentials.

`src/lib/shell/agentWorkspaceLayout.ts` admits a shared Ask/dock row from 1440 px only
when the canvas retains at least 640 px. The row uses its own persisted Ask width (360 px by
default) without rewriting the ordinary column preference. `src/ui/layout/AppShell.tsx`
composes rail, canvas, Ask and dock; Show Editor Panels can hide Ask explicitly. Below that
space threshold the existing replacement-column or narrow-sheet presentation remains.
The Pro toolbar in `src/ui/layout/Toolbar.tsx` is one column; tools marked `sharesSlot` in
`src/model/toolRegistry.ts` share the button before them.
Layers places lock and clipping controls on the Layer Tools row and removes the repeated
selected-layer name above the list; group names remain accessible without an extra visible header row.

`usePanelNavigation` gives Window and Search Commands eight view-only destinations. It reveals and
focuses the requested dock surface through existing store actions and exact focus acknowledgements
while preserving sibling panels, Automation, widths and splits. Pro-only destinations explicitly
promote Essentials. Pending drawer observation retires on acknowledgement or departure; existing
Show/Hide and Focus commands retain their distinct behavior.

The shared command and automation surfaces must not be filtered by workspace experience. Menu commands,
shortcuts, command-palette entries, semantic command ids, and `AutomationBridge` stay registered and mounted
in both modes. A command that targets a Pro-only Scopes or Navigator panel may switch to Pro before revealing
it, but that is navigation, not authorization. Automation status reports `experienceMode` for operator
context. Native `.gimpshop` serialization does not include the preference.

The **Project Hub** (`src/ui/hub/ProjectHub.tsx`) is the photo-first landing surface ([ADR 0120](adr/0120-photo-first-project-hub.md)). Returning users land on Projects with a compact photo entry above saved work. It is a route-free, full-bleed layer
(`absolute inset-0 bg-app`, `id="project-hub"`) rendered as a **sibling** of the WebGL canvas inside the
always-mounted `#canvas-workspace` section, gated by the `hubOpen` editor-store flag rather than by document presence.
The canvas element stays a **direct** child of the section at all times (the Playwright `mainCanvas` helper selects
`#canvas-workspace > canvas`), so nothing in the GL branch ever unmounts when the hub covers the editor. State
ownership is split across the two stores by concern: `useEditorStore` owns `hubOpen` (initial `true`) + `setHubOpen`
— a zenMode-style orthogonal UI-mode flag whose invariant is `document === null ⇒ hubOpen === true` (`setHubOpen(false)`
is a guarded no-op with no live document); `useLibraryStore` owns the ephemeral, non-persisted `hubSection`
(`'projects' | 'recents' | 'start'`) + `hubProjectId`. The `src/lib/shell/projectHub.ts` `openProjectHub(options?)` facade
sets both stores from every "show the hub" caller (the MenuBar wordmark button, the `editor.window.project-hub`
command / `Cmd+Shift+P` chord, the tab-strip Home button, and closing the last tab). The hub shell, Start, Recents,
the Continue-editing strip, and the Projects grid (`ProjectsSection` + `ProjectCard`) sit on the **eager** entry path
so the landing surface never flashes a Suspense fallback at boot; only `ProjectDetail` (with `SyncControls` +
`detailModel`) defers behind its own `lazy()` boundary, and `syncEngine` stays in its lazy hosted chunk. The hub
exposes purpose-named semantic hooks — `id="project-hub"`, `data-hub-section`, `data-hub-nav`, `data-hub-continue`,
`data-hub-tab-card`, plus `data-hub-open` on the AppShell `.app-chrome` root — following the repo convention (no
`data-testid`, and never the `data-automation-*` prefix owned by the AI-automation feature). This new e2e contract
replaces the retired `#home-dashboard`/`data-home-section` and the `#projects-browser` overlay, and the
`editor.window.projects-browser` command id is renamed to `editor.window.project-hub`. When `hubOpen`, AppShell hides
the Toolbar, ToolOptionsBar, DocumentTabStrip, StatusBar, and PanelDock (extending the zenMode conditional), leaving
MenuBar as the one persistent global header; the hub branch takes precedence over zenMode, which is restored intact
when the editor is re-entered. Since IMP13 Lane B those five chrome components (and the whole panel graph behind
PanelDock) load as one lazy chunk through the `src/ui/layout/lazyEditorChrome.ts` barrel: AppShell `lazy()`-imports each
from that module, warms the chunk with an idle prefetch at boot, and the service worker's precache keeps the split
free for offline users. `CanvasView` stays on the eager entry path on purpose — it hosts the hub itself and owns the
WebGL2 compositor lifecycle, so its mount timing must not depend on a chunk boundary. The Pro **Projects** panel
(`src/ui/panels/ProjectPanel.tsx`) is added to the `PanelDockPanelId` union and the `PRO_ONLY` set, so the compiler
enumerates every Record site and the Window-menu Toggle/Focus commands generate automatically; it is workspace-gated
only (`experienceMode === 'pro'`), adds zero hosted/paywall/entitlement code, and — like the AutomationPanel — is
lazy-loaded behind a fixed-size placeholder so its IndexedDB-backed library code stays out of the eager main chunk
without a canary-disturbing layout shift.

### Render hygiene and component size

`CanvasView.tsx`, `MenuBar.tsx`, and `AgentRunWorkspace.tsx` are the three largest UI files and the
three most-churned. IMP54 measured the cost before reducing it, and the results decide what is worth
doing here.

**Where re-render cost actually lands.** `withTransientRevision` (`src/state/editorStore.ts`) replaces
the whole `Document` object on every pointermove tick of an effect or opacity drag. Any component
subscribing to whole `state.document` therefore re-renders per frame during a slider drag — this,
not discrete commands, is the hot path. A discrete command is cheap: rebuilding MenuBar's entire
menu tree measures ~0.3 ms. Prefer subscribing to the scalars a component actually reads; a selector
that returns a fresh object or array each call defeats Zustand's `Object.is` check and is worse than
the whole-object subscription it replaced.

**`React.memo` is not a default.** The first two uses in the repo are `ColorPanel` and
`ChannelsPanel`, and they qualify for one reason: they are rendered with **zero props**, so memo
makes their re-render depend only on their own subscriptions. Do not extend it by analogy. `LayerRow`
receives sixteen inline arrow functions from its call site and `EffectRow` eleven — memo there
compares a fresh function identity every time and never bails out, so it is pure cost until every
callback is stabilised first. Note also that a bailed-out child contributes no effects to that
commit, which changes sibling effect ordering across the commit even though it cannot reorder effects
within a component.

**Which seams are safe to extract.** Module-scope, zero-closure code is the only category where a
mistake surfaces as a compile error rather than a silent behaviour change; that is what
`src/ui/canvas/overlay/overlayPainters.tsx`, `src/ui/canvas/snapshot/exportRegions.ts`,
`src/ui/canvas/snapshot/snapshotEncode.ts`, and `src/ui/layout/menuBar/paletteDisabledReason.ts` are.
Extracting from a component *body* is a different
risk class: commit `8e03623` did it to CanvasView and shipped a regression where a lifetime-scoped
Proxy froze `DocumentTabStrip`, because React context propagates by identity. What remains inside
CanvasView is bound to the WebGL2 lifecycle, four rAF-owning effects whose registration order is
load-bearing, and the `dirtyRef`/`compositorRef`/`latestRef` triad. Treat further body extraction as
a program with a known failure mode, not a cleanup.

**Command identity is pinned; menu words and layout are not.** `MenuBar.commandCatalogPin` covers command
ids and side-effect class — the automation fingerprint. Labels, separators, order and greyed rows may
change without a record to update; look at the menus in the running app after a menu refactor.

### Overlay z-layer scale and canvas-corner ownership

Overlays inside the always-mounted `#canvas-workspace` section (and the Radix portals above it) follow a small,
fixed stacking scale so a new overlay picks its tier deliberately instead of inventing a `z-` value:

| Tier | `z-` | Occupants |
|---|---|---|
| Chrome accents | `z-10` | inline badges/accents that only need to clear their own row |
| Canvas bars | `z-20` | over-canvas widgets: zoom/view bar, selection bar, next-steps strip |
| Pages | `z-page` | `ProjectHub` (`absolute inset-0 bg-app`), the notification bell, drag-drop and zoom readouts |
| Full-bleed modal layers | `z-cover` | `CullMode` (opaque `bg-app`, above the hub), the busy/engine-error overlays |
| Notices | `z-notice` | the notice seat in `AppShell`, over the hub and Cull |
| Radix portals | `z-dialog` | dialogs, dropdowns, tooltips, context menus (rendered in Radix portals) |

From `z-page` up the levels are tokens; the whole list is in `docs/DESIGN_SYSTEM.md`, Layers.

`CullMode` sits one tier above `ProjectHub` on purpose: it is a modal place launched *from* the hub and must
cover it completely.

**Canvas-corner ownership.** The over-canvas widgets share four corners by a documented rule (mirrored in a
comment block in `CanvasView.tsx`) so they never collide as the workspace narrows:
- **Bottom-right** belongs to the zoom/view bar at `bottom-3`; the notification bell stacks **above** it at
  `bottom-14 right-3` (the same offset idiom the selection bar uses).
- **Bottom-left** belongs to the next-steps strip / Pro selection bar; its right offset reserves
  panel-width space only when panels are shown and the workspace is not narrow, so it does not leave a phantom
  gap on a narrow canvas.
- The Essentials selection bar moves to the upper-left (`left-3 top-14`) so it does not compete with the
  bottom-left suggestion strip.

### Instant effect controls

`src/lib/shell/lastAppliedEffect.ts` recognizes a newly published History command that only
appends one or more effects to one layer. The offer binds the exact document, replacement
epoch and newest command chain, holding commands weakly. `src/ui/canvas/overlay/InstantEffectPill.tsx`
shows the effect or look name, strength, Less, More and Undo. Strength steps scale every added
node's application opacity together, from 20% to 100%, through native commands. Undo removes
the owned contiguous strength steps and original addition only while that chain is current.
Navigation preserves the offer; a new edit, conflicting preview, Escape or editing tool gesture
retires it. Opening Inspector focuses the affected effect without changing it.

### Export for Web workspace

`src/ui/dialogs/ExportDialog.tsx`, opened by `MenuBar.tsx`, owns Export for Web, backed by
pure helpers in `src/lib/export/exportSizePresets.ts`. Essentials opens a simple form until More export
options is chosen; `exportMoreOptions.ts` retains that device preference. Pro uses the full
form. Both presentations share settings, source checks, preview and native export; hidden
active settings are summarised rather than reset. Format, quality and linked dimensions precede independent
source/color, batch/limits, metadata, preset and delivery disclosures. The preview fits short desktop screens.
The canvas supplies a canonical sRGB capture for one of three scopes: full document dimensions, the clipped integer
bounds of the feathered selection with its coverage multiplied into alpha, or the exact visible bounds of the active
raster/text/group subtree rendered in isolation. Adjustment layers are not presented as standalone pixel sources.
The scope's width and height are authoritative; scale, width, and height edits remain aspect-linked and produce exact
integer outputs rather than relabeling a document-sized capture.

The workspace keeps a live encoded preview and byte measurement, alpha/matte controls, PNG/JPEG/WebP quality,
checker/white/black inspection backdrops, and locally persisted named presets. A responsive queue holds at most eight
raw draft rows with stable local identities; invalid duplicates remain editable until admission. Canonical export
targets have unique scales and resolved filenames. `useExportSourceReview` binds captured source metadata to a
weak exact Document/epoch witness and generation; a synchronous observer retires departure, including changes
with the same revision. Preview caches, scoped dimensions, submitted settings and Remaining use that witness.
Explicit refresh keeps settings, including metadata, and requires a new export decision. Each native target
captures separately, checking the optional human-only expectation before 8-bit/deep readback. Once captured,
that file finishes normally; later uncaptured targets refuse changed source. Stop remains between files.
Transient details distinguish requested downloads, uncertain completion and an untouched remainder; they do not
prove disk delivery or retain a batch pixel snapshot. Export neither resizes the document nor enters History.
Preset replacement is explicit, and new presets refuse capacity rather than evict an existing preset.

### Reviewed workflow ownership

The workflow-reach surfaces compose existing native operations through human-owned review. Their
source boundaries are:

| Workflow | Presentation owner and native boundary |
| --- | --- |
| Review Tabs to Close | `useOpenDocumentCloseLauncher` and `document-close-review-lazy` retain a complete chosen roster, one in-flight attempt and detached outcomes. `OpenDocumentCloseReviewHost` belongs beside Hub in CanvasView, so the final-tab receipt survives tab-chrome removal. Each gesture consumes one target before `closeDocumentTab`; native dirty-close, Switch to Save, disposal and quarantine remain authoritative. One visit permits at most 24 attempts over its original roster. |
| Photographic Merge | `useLayerPhotographicMergeWorkflow` and `layer-photographic-merge-lazy` project the entire selected set, with at most 50 rendered rows per page. The human-only capture/reviewed-execution ports in `useLayerMergeActions` also require live canvas-work availability. Hidden or unsupported selected members refuse the whole reviewed set. Existing kernels and isolated-input semantics remain: 8-bit sRGB, no parent-group/clipping backdrop, no alignment or deghosting. Native command, History and exact model publication support confirmation; they do not prove GPU pixel equivalence or inherited temporary-allocation cleanup. Legacy immediate-menu filtering stays available. |
| Use Settings From | `adjust/useEffectSettingsReuse` owns the visit; `effect-settings-reuse-lazy` bounds supported registry scalar/flat-array capture and retains 11 page sources plus one off-page choice. Pure native projection checks normalization and LUT pruning before one native draft/preview/commit. Selected parameter changes preserve source, destination opacity/enabled state, unselected fields and unrelated identities. No-op transfer opens no draft. |
| Saved Sources | `projectSourceDiscoveryModel` composes source kind, snapshot fidelity and recorded-version criteria into the existing query and complete tile-focus key. Whole-project inventory is nine scalar counters, not file/Cloud/snapshot-readability evidence. Clear/reveal resets include every criterion; selected actions preserve hidden IDs and source recovery retains project scope. These satellites stay in the existing Project Detail graph. |
| Last Delivery | `useExportDeliveryReceipt` retains one detached terminal plan, limited to 8 detailed rows and 65,536 UTF-16 units of metadata. `export-delivery-review-lazy` receives metadata and a close callback, with no live retry record, controller or submission authority. Complete export keeps its primary control mounted as Done. A clean requested delivery leads with where it went (“Sent to your browser’s downloads” or “Saved to Downloads”), then the native filename and encoded bytes; Details reveals the receipt and Configure New Delivery. Uncertain or failed outcomes keep recovery visible. Fresh configuration ends live recovery without encoding. Report retention spans dialog visits until replacement, clearing or workspace unload; nothing persists. Keeping the dialog open extends existing preview snapshot/Blob/object-URL lifetime independently of receipt bounds. |
| Review Return | `useHistoryBookmarkReturnReview` and `history-return-lazy` bind the exact surviving bookmark, native timeline and methods. One page retains at most 50 detached labels in Undo/Redo replay order. Explicit refresh follows the same surviving bookmark; one consumed decision calls the existing native return adapter. Settlement distinguishes refusal, partial/unconfirmed replay and observed arrival; additional document publication within a replay step invalidates confirmation. Current-state reveal owns bounded cancellable focus, without another replay. |
| Follow This Edit | `demonstrationWorkspaceController` separates staged, checked and note-origin ranges, each with at most 8 command-ID references. Staging and returning to checked steps do no native capture. Explicit checking retains existing capture/hash limits and one in-flight settlement barrier. One displaced note of at most 2,000 UTF-16 units can be explicitly restored into a fresh empty review on the same live History list, including another range; only words transfer. Host foreground forwarding remains independent of the Ask body, and accepted global Stop calls `retireStagingForStop` synchronously while preserving the native ticket for an issued direction acceptance's stopped classification. Outside gestures retire pending check-focus intent only. These modules remain in the existing Ask family. |

Five optional review families are configured across `vite.config.ts`, `scripts/chunk-policy.ts`,
`scripts/sw-build.ts` and `scripts/check-bundle-budget.ts`: `document-close-review-lazy/`,
`layer-photographic-merge-lazy/`, `effect-settings-reuse-lazy/`, `export-delivery-review-lazy/` and
`history-return-lazy/`. Configuration assigns separate first-use output roots, excludes them from
install precache and includes them in the unchanged non-Agent aggregate budget. Resident launchers,
existing photographic kernels, Project Detail and Ask keep their separately declared
residency. Dynamic import or configured routing alone proves neither emitted placement nor byte
fit. Cold first use without a cached module can fail offline; presentation failures grant no native
operation. Final host/source integration, emitted/offline behavior and runtime acceptance require
their own evidence; this architectural description provides none of those qualification claims.

Selection refinement is a human-only CanvasActions launcher with an eager owner and mount, a
first-use panel, and an explicitly loaded installed compact fallback. The owner keeps four radii
and weak exact document/selection/History/presentation witnesses. Each Apply consumes one decision;
continuation requires a selection-only native successor and command-publication evidence, including
legitimate History trimming. Foreign edits or presentation changes retain inert settings until an
explicit new review. Save hands the current result to the existing saved-selection review. Native
masks, algorithms, retained resources and Undo are unchanged.

`useVectorStyleTarget` binds the Inspector's appearance controls to a chosen shape ordinal and exact
content visit, independently of anchor selection. Full-content cloning and native validation remain
necessary. A preflight comparison refuses normalization of untouched authored fields; own publication
must be proven before the target continues. Whole-layer Rasterize and Path to Selection retain their
existing scope.

`useProposalFeedbackDraft` owns bounded unsent feedback above disposable inspection. The same native
textarea remains mounted while hidden so its text Undo and caret survive Preview and Compare Options.
An opaque review/version witness separates unchanged inspection from proposal substitution, which
requires deliberate reuse or editing. Composition compares its final admitted text with its starting
text. Existing submission policy and run/Stop retirement remain authoritative.

The Series comparison controller captures at most23 displayed, inspectable target IDs in manifest
order. Previous/Next runs one existing source inspection per explicit action, without prefetch or
queuing. Selection uses the existing ordered chooser, separate from exact Keep review. Subscription
departure, filter or manifest replacement retires navigation; no additional image cache is retained.

DocumentTabStrip optionally observes native switch/close outcomes through a UI-neutral contained
observer. Native publication, Save, cleanup and quarantine ordering remains in useDocumentIO. A
private recovery owner retains weak source/target witnesses and bounded feedback; Retry creates a
fresh native request. It never reuses a Close decision or file capability.

Named layer duplication captures source, selection, History and canvas ownership before first-use
review. Its UI observes native subtree correspondence after one dispatch; that model evidence does
not establish GPU copy equivalence. Quick and set-aware duplication keep their existing paths.
Effect drag similarly binds an opaque local token to its original stack and verifies native reorder
publication alongside contextual Undo evidence. Weak presentation witnesses retire hidden owners.

Library selection inspection projects current sorted membership into at most50 metadata rows per
page. Exclusion only subtracts live membership and shares existing work admission. Human batch export
uses a controlled sequential adapter alongside the unchanged legacy entry. Stop/departure guards
prevent later browser handoffs after asynchronous preparation, while exact reservations survive until
settlement. Captured references are source correspondence, not frozen disk or snapshot bytes.

Ordinary History returns use exact rendered timeline/command correspondence to distinguish arrival,
refusal and uncertainty. Explicit current-state reveal owns its filter/focus continuation and clears
scrub presentation without another traversal. Named snapshot return remains separately reviewed.

Foreground checkpoint recovery retains only bounded job identity and a closed refusal code,
independently from checkpoint-save feedback. Exact saved-job navigation grants no execution.
Follow This Edit's staged-range, explicit-check and word-recovery boundaries are described above.
Abort retains a scalar settlement barrier until existing capture work resolves. Neither UI adds
durable authority or native resource ownership.

Navigator view memory is a visit-owned scalar camera record. Return reconstructs the remembered
centre against the measured canvas and uses the existing viewport setter; it does not capture an
image or change document History. Presentation and document departure permanently retire memory.

Layer mask finishing shares one lazy review host between Layers and MenuBar. It captures weak native
context and detached stack facts, consumes exact confirmation once, and observes native document and
History correspondence. That witness is separate from GPU mask-copy correctness. Load failure retires
the decision and presents a dismissible notice outside hidden shell ancestors.

ProjectDetail and ProjectPanel share a rename controller. Native mutation returns its existing typed
result after cache publication; scalar adapters keep project rows out of presentation. An uncertain
write retains the requested name and permits an explicit strict stored-name read. Host departure
retires feedback while admitted I/O can settle. A read match records observed text, not writer identity.

Ask Activity uses non-creating lookups of retained Series controllers. Live cards revalidate exact
series identity before returning to existing choices or invoking Stop; saved-only cards retain inert
metadata provenance. The hidden Ask Series body keeps chooser state but detaches its view subscription
while Activity is visible. Native runtime lifetime, Keep review and publication remain unchanged.

Layered export retains one native preparation attempt across review. Its UI captures the chosen mode
and filename at Prepare, and Change Export Settings revokes delivery and awaits that attempt's release
before admitting another. The settlement promise survives presentation retirement and close/reopen.
Download resolves only the existing prepared decision; requested/unconfirmed delivery is terminal for
the visit. Codecs, native bytes and resource ownership remain in the existing canvas I/O path.
An explicitly retained reference copies only frozen scalar report metadata, bounded to256warnings
and65536UTF16codeunits before allocation. It survives settings/preparation failure within the visit,
has no delivery owner, and clears on visit retirement. Old/new references may overlap during
replacement; current warnings and native encoding retain their separate costs.

History discovery joins current resolved bookmark names with the existing command/kind projection.
Matching targets are deduplicated; bookmark retention remains native-owned. Show State in Timeline
re-resolves the current anchor and requires exact rendered document/epoch/History correspondence,
then focuses and reveals its row through the enclosing dock scrollports. It performs no jump, preview, capture or deferred
focus continuation. The separately confirmed snapshot-return path remains authoritative.

FX and Type preset workspaces capture detached family definitions after local edit admission. Their private
hooks own source drift, exact candidate retries, typed storage outcomes and first-commit result reveal. The
native preset slice publishes only after storage succeeds and never rolls back a newer list; legacy wrappers
and native application stay. Capture helpers remain UI-neutral and no pixel or font bytes enter the preset.

`ProjectsSection` owns Duplicate Project feedback outside individual cards. The request starts once on the
existing menu action; exact Library/editor navigation observers retire presentation while the admitted native
copy can settle. Open Copy uses the returned ID. Shared source/tile references and local-only duplication stay
in the existing native path.

Jobs owns Pause/Resume/Start Now/Pin/Acknowledge outcomes above keyed rows. Exact visit/request sequence gates settlement;
the latest result remains available across section/filter changes. Check Saved State performs one local read
and preserves the earlier acknowledgement or uncertainty. Completed scalar outcomes are bounded separately
from pending owners. Native controls, Cancel, coordinator and persistence remain authoritative.

Series initial-load recovery is restricted to the original runtime with no observable prepared, remaining,
Stop or refusal state. Metadata retry reuses load generations; rechoice removes only the exact failed cached
controller. Foreground correspondence gates gestures and launcher settlement. Existing controller disposal
releases subscriptions, while native runtime, private resources and retained prepared reviews keep their owners.

Guides, clipping relationships and complete Blend If ranges each use a resident launcher and an
explicitly routed optional review. Detached metadata/drafts confer no mutation authority. Guide and
layer edits dispatch existing native setters and confirm both document and History publication;
guide Locate is separately a camera action. Clipping review includes changed downstream bases and
refuses incomplete neighborhoods; Blend If preserves endpoint identity instead of sorting drafts.

Selected snapshot opening captures complete Library selection and runs native local hydration
sequentially while keeping the Hub visible. Pending-tab, document/epoch and captured-tab evidence
identify each output before project linkage, including empty-tab reuse. Stop and departure prevent
later opens, while an admitted native operation retains its reservation through settlement.

Export width-set review projects integer widths through existing scale, dimension and filename
helpers. An explicit complete queue replacement keeps monotonic row identities and verifies the
committed queue; no direct encoding, download or preset persistence is added. Recovery inventory
uses a typed read result, keeping failed enumeration distinct from an empty list. Refresh releases
old payload offers and retains metadata only; exact modern identities govern selection carryover.

Batch-history inspection reads job and event evidence separately and explicitly. Bounded scalar
projections distinguish stored attempts, current phases and sparse events; no synthetic per-attempt
timeline or execution authority is created. The shared read slot survives retired presentation until
native settlement. Native storage reads can allocate more than the retained display bounds.

Ask's Reviewed Areas inventory comes from the authoritative current assignment graph. Exact native
map/source/anchor admission supports a fresh inspection after Keep without another region adoption.
The optional coverage diagram has bounded detached pixels, existing conservative allocation
admission and synchronous release before session work. Use invokes the existing scope input once
and confirms one view revision plus unchanged native/context ownership. Protection-only areas remain
inspectable without becoming correction targets; composer text stays owned by its existing editor.

Toolbar roving changes focus separately from active-tool selection. Exact direct-button keyboard
ownership prevents canvas draft/nudge handlers from receiving local control keys. Existing global
shortcuts remain available; local reveal preserves the real focused stop and accounts for More Tools.

Layer opacity uses opaque native draft tokens and exact publication witnesses. Foreign state
retires rollback to scalar conflict evidence; completed publication joins one command with draft
retirement. Recovery stays in Layers and does not invent an inverse after lineage is lost. Color
entry owns raw numeric text and two ephemeral HSV hints; native color math/setters remain unchanged.
Both workflows retain their existing editor residency and disclose resource/capture costs in UX262.

Project tile rating/flag edits reuse the selected-document reservation and keep one scalar outcome
outside filtered tiles. Focus recovery is gesture-owned and yields to later focus or navigation.
Export-preset inventory reads settings and scope together, distinguishes failed reads from empty
storage, and merges explicit writes against a fresh readable inventory with exact target witnesses.
Session-only records stay separate. The localStorage read/write interval remains non-atomic.

Ask first-request preparation has separate revocable submission ownership while native photo
admission keeps its existing busy/resource lifetime. Composer edit generations prevent an earlier
submission from clearing newer identical wording. Cancel withdraws queued dispatch; runtime Stop
continues to govern requests after dispatch.

Continuing saved-selection reuse has an installed dialog host and a separately routed
`saved-selection-reuse-lazy` body. An Apply consumes its current native request, verifies document
and History publication, then renews through the native Load request only after exact confirmation.
Foreign changes retire the decision. Its compact fallback remains installed, and native mask
decoding/combination/History allocation remain unchanged. First use and repeated allocation costs
are recorded separately from the bounded metadata UI; the optional root joins existing non-Agent
accounting without increasing its cap.

Precise Crop entry seeds the existing transient tool preview from exact canvas or selection bounds.
It adds no geometry algorithm or commit path. Named grouping shares the native structural projection
between detached review and one named command. Levels edits all five channels inline through the
native effect-draft gestures, with exact number entry directly below the histogram. Its former
review launcher focuses those fields; the detached Levels body and its optional chunk are removed.
Adjustment-layer Levels and Curves use a labeled, bounded composite histogram, retaining the sample
through transient revisions and refreshing after settlement. Raster-layer histogram ownership and
shader math stay unchanged.

Saved-version comparison reads local metadata and composites serially under the existing project
work reservation. Its independently fitted previews have a bounded display/conversion allowance;
native storage reconstruction remains additional work. Open/Restore hand off to existing native
actions only after current saved-source checks. Export's optional maximum is a human request scalar,
outside presets and automation, checked against the final Blob before browser delivery.

Saved-selection management adds metadata Rename to existing shared-buffer History. Manage requests
admit Rename/Delete only, with exact source and publication evidence before continuing review.
The new menu entry is a manual-only input surface. Ask context selection stages a complete bounded
record/brief set and invokes existing includeReviewed once on changed Apply; actual included/consumed
state remains distinct. Local request composition generates only bounded goal text and uses an exact
Workspace freshness bridge before writeGoal; ordinary preparation and consent teardown remain native.

Grouping, version comparison and saved-selection management have separately routed optional
non-Agent bodies. The request composer is optional within the existing Agent family. Resident hooks,
native bridges, resource costs and deferred acceptance are recorded in UX263; caps remain unchanged.

Zoom-region framing is a private mouse/pen camera gesture alongside canvas interaction. It reuses
native rectangle fitting and viewport publication, with no document selection or History command.
Selected-layer naming reviews complete explicit membership in tree order, stages scalar names in
the optional layer-naming body and calls one typed native command. The native projection refuses
unrelated structural normalization before publication. Color-range controls reuse the existing
indexed parameter editor and settle Inspector drafts before replacing visible fields.

Library continuation projects exact origin links from live and inactive tab sessions; native tab
publication and settled ownership gate Hub closure. Saved-source opening remains a separate native
IO path. Export resolves and validates the full size queue before filtering ephemeral inclusion;
run receipts retain only admitted files while configuration correspondence includes the full queue.
History state naming keeps weak retained-command anchors and creates bookmark metadata without replay.

Interactive checkpoints share one physical writer and bounded pending request metadata. Native
serialization, captured journal-prefix accounting and database compare-and-swap remain authoritative;
Park additionally requires current coverage. Saved written Ask context crosses into the existing
composer as exact text only, with a separately owned focus handoff and ordinary explicit submission.
UX264 records independent source review, actual lifecycle/capture costs and deferred acceptance.
Layer naming joins existing optional non-Agent accounting; other packages retain their current graph
residency. No approved byte cap changes.

### Owned workflow controls

Straight paint keeps a private weak document/History endpoint witness beside canvas interaction.
Both transformed endpoints are admitted before native paint allocation; native interpolation,
pressure, selection, masks, channels, symmetry and Undo remain in the existing paint path. Scoped
store and departure observations retire ownership. The guide itself owns no pixels. Recovery batch
control composes the existing one-document restore transaction, publishes scalar outcomes and
stops only before the next dispatch; closing its presentation does not cancel an admitted batch.

Layer criteria compose with search and labels through one complete filter key used by selection,
drag, naming and dialog witnesses. Effect-color review holds detached scalar candidates, exact
native ownership and a single existing parameter dispatch. Its optional body uses the
effect-color-review-lazy family in all four routing/accounting consumers. Export format sets expand
the full size queue before inclusion and freeze each file's encoding settings in its delivery record;
native encoding remains sequential and the eight-file bound stays fixed.

Existing-project collection append captures complete selected membership and exact destination
identity, then shares reference sources through one native tile-integrity transaction. Current
recorded Cloud state gates destination eligibility without claiming lifetime Cloud provenance.
An explicit guarded hydration action can refresh stale Library cache publication and recheck exact
saved membership. Nonblocking native maintenance can outlive that presentation. Optional organization
residency stays unchanged.

Checkpoint deletion uses the existing exact-digest native transaction. A missing live-run checkpoint
offers an explicit replacement through the same single physical writer. Ordinary newer progress can
follow only confirmed replacement. Same-digest updates reread the pair transactionally and compare
canonical content to the fully validated preliminary snapshot before returning success, with zero
puts and unchanged job metadata. Ask's question projection reuses the selected project's observed
Context inventory, latches failed-read unavailability and navigates to exact inspection; drafting,
resolution and sending retain their separate explicit controls.

The UX265 specification records package review, native costs, material corrections and pending
acceptance. These are local source-reviewed changes; runtime, accessibility, emitted/offline and
shared-gate qualification remain deferred. Approved budgets are unchanged.

### Contextual command center

`src/lib/shell/contextualCommands.ts` is the pure policy layer behind Essentials' zero-query command-center home. It accepts
a deliberately small editor snapshot—document presence and dirtiness, selection coverage, normalized active-layer
type/lock state, and the newest History command label—plus the canonical live `PaletteCommand[]`. Policy candidates are identified only by stable semantic
command id. The resolver keeps the original enabled command objects, attaches concise rationale text, skips missing or
disabled candidates, deduplicates ids, and returns at most three suggestions without executing or mutating anything.

History-label rules favor follow-ups to the newest edit and skip immediately repeating the
command just run. Selection-sensitive actions distinguish full-canvas and partial selections.
The policy otherwise branches by useful editing state: an editable raster receives non-destructive enhancement/look/type ideas;
an editable raster selection receives removal, masking, and crop actions; a locked layer receives unlock/copy/new-layer
escape routes; text begins with the direct editing path before layout and handoff actions; and an adjustment layer points to its live Inspector controls.
Without a document, a separate starter branch returns Open, New, and Try Sample so Essentials never falls through to
the dense zero-query command list. Dirty documents reserve the third preferred slot for Save Project. Enabled document-level actions such as Add Text,
Export for Web, Quick Export PNG, and Fit on Screen fill gaps when stronger contextual candidates are unavailable.

`MenuBar.tsx` already owns the authoritative command array and the required store context, so it normalizes editable
text to the resolver's `text` kind and computes suggestions only for Essentials. `CommandPalette.tsx` renders those
live commands as a scrollable **Suggested next** card grid when the query is empty. Cards stay outside the combobox
listbox, carry their rationale in the accessible name, and run through the existing `runCommand` path so dialog
teardown, recent-command persistence, and command behavior remain identical. While the home is visible, the input
omits listbox `aria-controls`/`aria-activedescendant`; typing restores the normal ranked result list immediately. The
result list keeps its accessible label and selected state on each `role="option"` itself, contains no nested controls,
and exposes row-aligned pointer/touch pin controls in a sibling column plus an active-option control in the footer.

`src/lib/shell/nextStepsStrip.ts` derives presentation metadata and one deterministic visibility decision from that
same suggestion array. The bar is eligible only for an Essentials document with suggestions, outside Zen mode,
the command center, Crop, and Transform. `NextStepsStrip.tsx` never registers or clones a command: it preserves
the resolver's canonical command objects and caps the surface at three items. `NextStepsStripMount.tsx`
(SHAPE1, 2026-09-15) owns the strip's collapsed state, its persistence write-through and the portal mount, so
MenuBar hands over only what the catalog knows: the suggestions, the command count and the visibility decision. MenuBar's tested execution adapter
records the same recent-command id before synchronously invoking `command.run()`. Synchronous invocation preserves
browser user activation for clipboard-backed actions. `AppShell.tsx` owns a pointer-transparent portal target over
the grid so the bar can account for toolbar and dock width without moving or shrinking the WebGL canvas. Previewable suggestions audition through the existing render-only slot after hover or
focus; leaving, collapsing or replacing a suggestion clears that audition. The strip offers Ask
when available and closed, and yields while a draft or reply occupies the photo. At narrow
widths it removes whole trailing suggestions rather than clipping labels, retaining Ask when
possible and leaving room for the view controls. CanvasView moves the Essentials selection bar to the upper-left while retaining its Pro
bottom-left location, preventing the two overlays from competing. Stable positional keys preserve focus when a
command changes the suggestion in its slot; the disclosure controls transfer focus to their replacement, and closing
the command center returns focus to the visible top-bar launcher (or the canvas in Zen mode).

`src/lib/command/commandPalette.ts` also owns mode-specific launcher copy and counted starter queries. Essentials uses outcome
language (Enhance, Remove object, Crop, Add text, Export, Handoff), while Pro retains the existing editor-taxonomy
chips. `src/lib/command/commandAliases.ts` maps matching natural phrases such as `brighten photo`, `remove selected object`,
`add headline`, and `export for web` onto the same canonical commands. Suggestions and starter chips are views over
the registry, not new commands, so command count, semantic ids, automation exposure, and Pro behavior do not drift.

`src/lib/command/commandPaletteRequestProbe.ts` loads the on-device request interpreter only
for plausible request words. `src/ui/layout/commandPaletteAgentOffer.ts` places a served request's
Draft row first, after a direct command match, or last on a paged list. Choosing it submits
through Ask's checked draft route; an unsupported request retains the unsent Continue in Ask
handoff. `src/lib/command/commandPaletteCopy.ts` supplies Draft and Applies labels; Applies
marks immediate photo-changing commands, not dialog or view actions. The probe receives words
only and grants no provider sharing or native publication authority.

Palette navigation reconciles ordinary command IDs against each current scoped corpus before
activation; a removed result does not inherit another command's position. Missing groups stay exact
empty scopes. MenuBar holds one bounded scalar search snapshot through a type-only bridge, without
importing ranking or navigation runtime. Explicit Resume re-evaluates current commands and preserves
normal authority/availability checks; no executable callback or synthetic agent command is retained.

### Test-only page driver

`src/driver/` is a small surface for scripted takes (filming, screenshots, hand checks), installed on `window` only in a
development server or a build made with `VITE_GIMPSHOP_DRIVER=true`, and never with hosted access. `src/driver/driverApi.ts`
holds the contract and `src/driver/parts/` one module per capability (idle detection, seeding, navigation, photo geometry,
anchors, still styling). It drives the visible UI and applies no edit; `npm run app:drive` plays scenarios over it. See
[driving the app](./agents/driving-the-app.md).

## Tooling And Interaction

Tools are selected in store as ToolId and exposed by the toolbar, keymap, and canvas pointer
handling. Algorithmic helpers live under `src/tools/`: `src/tools/paint/` contains reusable paint,
gradient, heal, clone, smudge, liquify, and symmetry helpers, while `src/tools/select/` contains
selection geometry and fuzzy/live-wire algorithms. Canvas interaction hooks call these helpers and
commit their results through the store's resource bridge.

Supporting UI-neutral domains stay under the shared library: `src/lib/clipboard/` owns clipboard
image/text transport; `src/lib/color/` owns color math, contrast, harmony, ranges, samplers, tones,
and picker controls; and `src/lib/selection/` owns selection adjustment and HUD policy.
`src/lib/text/` owns text layout/rasterization, CSS, editing, options, selection, and presets, while
`src/lib/vector/` owns vector rasterization, vector-layer helpers, and path editing. These are
reached by tools, panels, and the canvas host rather than owning interaction state themselves.

Every per-tool fact — id, label, shortcut, toolbar slot, and behavioral family membership — is declared once in src/model/toolRegistry.ts. ToolId itself is derived from that array (src/model/EditorValueTypes.ts re-exports it), and the toolbar order, keymap tool bindings and shortcut-help rows, paint status chip, brush cursor, tool hints, and next-steps strip all read the registry instead of keeping their own copy.

Global shortcuts are dispatched in src/lib/shell/keymap.ts, which also re-exports the published strings (shortcutLabels.ts), the shortcuts sheet and its search (shortcutHelp.ts) and the focus and scope rules (shortcutBoundaries.ts). The keymap avoids triggering commands while focus is inside an editable input, textarea, select, or contenteditable element. Tool keys are the registry's dispatch: keymap.toolForKey wraps the pure lookup for the one stateful case, re-pressing M to cycle the marquee shape.

### Direct manipulation and touch ownership

Move-tool auto-select is explicit (`Off | Layer | Group`). Pointer-down hit testing walks the rendered stack from
topmost to bottommost, respects transformed bounds/alpha and visible ancestry, and can promote a hit to its owning
group. Right-click exposes the ordered layers under the pointer instead of changing the selection blindly. Moving or
keyboard-nudging a group applies one reversible metadata delta to the full descendant set. Type-tool click/double-click
enters the existing inline text editor at the hit text layer. Every drag owns a before-state and `pointercancel`
restores it, so browser gesture interruption cannot leave a half-applied transform, crop, move, or paint command.

Touch tracking is separate from single-pointer tool state. Once two eligible touches are active, the gesture helper
anchors their centroid and distance to pan and pinch the viewport without writing pixels or history; ending or
cancelling either pointer releases gesture ownership cleanly. Paint, clone, liquify, selection, and transform paths
continue to map document-space input through the explicit source/display helpers, including non-uniform scale.

### Gradients, fonts, bookmarks, and samplers

The Gradient tool supports an editable custom ramp in addition to foreground/background modes. A normalized stop list
retains stable ids, clamped position, color, and opacity; the tool-options popover can add, delete, reset, and apply
built-in ramp presets while preserving reverse, dither, blend-space, and shape controls. Sampling evaluates the ramp in
display space and writes through the layer's source transform.

Font discovery is opt-in because Local Font Access is permission-gated and browser-dependent. The searchable catalog
keeps curated CSS stacks available everywhere, adds local families only after an explicit user action, and maps numeric
Weight/Width controls to `fontWeight` and `fontStretch` for rendering and text handoff. History bookmarks and pinned
color samples intentionally remain reference metadata: bookmarks target commands still retained by the undo timeline,
and samplers retain their original document/layer/revision/position instead of silently changing when pixels do.

### CPU image algorithms (readback → process → write-back)

Some operations are inherently CPU algorithms rather than GPU shader passes. They follow a shared
pattern: read the layer/composite back to an sRGB byte buffer (Compositor.readLayerPixelsSrgb /
readCompositePixelsSrgb), process on the CPU in a pure module, then write the result back via
Compositor.uploadPixelsToLayer and commit a single undoable resource command.

- **Seam carving** (`src/lib/seamCarving.ts`) powers Content-Aware Scale: dual-gradient energy → a
  cumulative-cost dynamic program → min-seam backtrack → batched seam removal / averaged seam
  insertion (height via transpose), plus a bilinear resampler. `contentAwareScale()` in CanvasView
  carves a bounded-resolution copy, resamples to the exact requested size, and commits a
  dimension-changing document command (like crop/scale). `planCarveWorking()` sets that bound from
  the **requested target as well as the source** — one scale for both ends — because seam cost
  tracks the widest image the carve ever holds. Bounding the source alone left an enlargement
  unbounded: a 1000x1000 source grown to 4096x1000 sat under a 1000px source cap yet reached ~1e10
  elementary iterations inside one synchronous, uncancellable callback.
- **Find Specks** (`src/lib/specks/`) finds dust and small scratches (`findSpecks.ts`) and fills them with the
  Content-Aware Fill (`cleanSpecks.ts`), both in a worker; `src/ui/canvas/find-specks-lazy/` draws the rings and
  commits one History step that leaves every stored value outside the marks alone.
- **Selection fills** (`src/lib/fill/`) power Content-Aware Fill (`textureFill.ts`) and Smooth Fill
  (`smoothFill.ts`). Both finish at full size in a worker of their own. `prepareSelectionFill` crops the
  layer and marks each pixel known, hole or ignored; `applySelectionFill` blends the answer in by selection
  strength; `runSelectionFill` commits it as one tile-scoped history step. The texture fill's long loops also exist
  in Rust (`native/fill-wasm`, loaded by the worker): the TypeScript is the reference, and both give the same bytes.
- **PatchMatch inpainting** (`src/lib/patchMatch.ts`) is the earlier fill at a bounded size: a seeded PRNG, an
  integral-image source-validity test, and the NNF init/propagate/random-search/vote EM loop. The engine's
  image programs and the agent's reviewed-mask fill still use it, so its results must stay as they are.

A larger family of from-scratch algorithms run as whole-layer pixel ops through the shared
`runWholeLayerPixelOp` helper (readback → pure function → upload → one undoable resource command),
each a deterministic, unit-tested module. Lazy whole-image and whole-layer algorithms live in
`src/lib/pixelOps/`: **CLAHE** (`clahe.ts`), **Dark Channel Prior dehaze** (`dehaze.ts`),
**bilateral** (`bilateral.ts`), **pixel sort** (`pixelSort.ts`), **Floyd–Steinberg dither**
(`floydSteinberg.ts`), **SLIC superpixels** (`slic.ts`),
**Bowyer–Watson Delaunay low-poly** (`lowPolyDetail.ts`; `lowPoly.ts` for saved recipes), **XDoG ink** (`xdog.ts`), **Non-Local Means**
(`nlm.ts`, integral-image accelerated), **even lighting** (`evenLighting.ts`; **MSRCR Retinex**, `retinex.ts`, 3×-box fast Gaussian, for saved recipes),
**Perona–Malik anisotropic diffusion** (`anisotropic.ts`, conductance LUT), **error-diffusion stippling** (`stippleDots.ts`; **weighted Voronoi /
Lloyd**, `stipple.ts`, for saved recipes), **anisotropic Kuwahara** (`kuwahara.ts`, structure tensor),
**rotated-screen CMYK halftone** (`halftoneCmyk.ts`), **Canny** (`canny.ts`, NMS + hysteresis),
**Sobel height-to-normal** (`normalMap.ts`), **ROF total-variation denoise** (`totalVariation.ts`,
Chambolle dual projection), and **tonal crosshatch** (`crosshatch.ts`).

Caller-owned algorithms that must remain on their callers' chunk paths — including Poisson fill
(`src/lib/poisson.ts`), match color (`src/lib/matchColor.ts`), and median cut
(`src/lib/medianCut.ts`) — remain loose under `src/lib/` alongside seam carving and PatchMatch.
The split is a chunk-reachability boundary, not an algorithm-quality distinction.

All pure cores are deterministic and unit-tested (`*.test.ts` next to them).

`src/test/` supplies shared Vitest setup, factories, hostile-input fixtures, and source-membership
helpers. Production code never imports it; co-located tests reach it through the Vitest setup and
explicit fixture imports.

When adding a tool:

1. Add one entry to `TOOL_DEFINITIONS` in `src/model/toolRegistry.ts`: `id`, `label`, optional
   `paintChipLabel`/`shortcutHelpLabel`, `shortcut`, `toolbarGroup`, and behavioral `families`.
   That entry alone produces the `ToolId` union member, the menu/palette/tooltip label, the
   shortcut and its bare-key dispatch, the shortcut-help row, the toolbar slot and its
   Essentials/More placement, and every family lookup (brush cursor, paint status chip, hint copy,
   next-steps strip). No consumer needs a parallel edit.
2. Add the icon to `toolIcons` in `src/ui/layout/Toolbar.tsx` — the one per-tool record that legitimately
   stays outside the registry, because icons are React components the model layer must not import.
3. Add the tool's defaults to `DEFAULT_TOOL_OPTIONS` in `src/state/slices/workspaceSlice.ts` if it has
   options, plus its `ToolOptionsBar.tsx` controls.
4. Implement pointer down/move/up/cancel behavior and the canvas `cursorClass` branch.
5. Route destructive pixel writes through bridge methods and history commands; regenerate the editor-command
   catalog pin when auto-derived `tool:*` commands change.
6. Respect active layer lock state, masks, selections, active edit target, smoothing, and the tool's declared
   symmetry policy. Add a real-input browser canary because synthetic dispatch cannot prove canvas gestures.

Step 1 replaces the metadata shotgun this checklist used to describe; steps 2-6 are the irreducible per-tool
code. Do not add a second per-tool record: no `Record<ToolId, …>` object literal or `new Set<ToolId>([…])` outside the
registry except `toolIcons`; use a registry field instead. Metadata cannot drift per consumer again the way the two `TOOL_LABELS` copies did when
they disagreed on Bucket Fill's name and nothing noticed.

## Reviewed workflow additions (UX266)

Vector anchor geometry is an optional local review over native anchor/handle operations and
`updateVectorContent`. A human-only `CanvasActions.isCanvasEditActive` port forwards the existing
private edit/preview predicate unchanged; absence fails closed and no automation tool exposes it.
Detached coordinates, weak owner witnesses and exact native publication/History evidence control
continued review. Native raster installation/rollback remains a separate, inherited boundary.
The vector-anchor-geometry family has allfour routing consumers; costs are recorded in ADR0068.

Selected-layer alignment builds detached scalar proposals over complete explicit membership, then
uses an additive `layerAlignmentSlice` through `runDocumentCommand`. Native stored-box math and
quad translation stay authoritative. All-or-none eligibility and exact successor comparison reject
unrelated normalization; command witnesses admit normal History front trimming. The optional
`layer-alignment` body has Vite, chunk-policy, SW and bundle routing. Review retains weak native
witnesses, selected-member scalars and O(undo+redo) weak arrays; broad DOM observation/rendering
costs are recorded in ADR0068.

Jobs earliest-start review is an optional `agent-project` satellite. It resolves a fixed timestamp
on explicit input and sends it through the existing `setJobNotBefore` action/outcome owner once.
Observed record changes retire the review; native queued-state transactions arbitrate claim order.
There is no expected-revision CAS, wake mechanism or additional execution authority. Lookup scans
the full store snapshot, and the native pending-request map remains separately unbounded.

Projects owns four bounded import reports above grid/detail. Tickets and project identity fence
presentation, while native importer ownership, Stop and release remain independent. Departure from
Projects clears results, including navigation to other Hub sections. The existing organization
family loads paged details on explicit Review. Reports contain scalar diagnostics only and cannot
certify durable writes or supply automatic retries.

Ask historical replacement consumes an exact draft-generation review before atomic draft staging.
One displaced inert draft survives same-session activity until explicit restore/discard or session
retirement. Central host draft publication observes every update, including asynchronous submission
cleanup and rebinding. Restoration preserves original context metadata for existing Send admission.
No planner/provider/Keep/native Undo/storage authority is added; current Agent residency remains.

These are source-reviewed local changes. Runtime, browser/accessibility and emitted/offline
qualification are deferred until the owner authorizes closeout.

Channel Mixer review stages nine finite scalar weights and Monochrome, then owns one native
parameter-draft token across changed-field previews and one commit. Exact source/notification/live
evidence checks every transition; the final receipt also binds a fresh History command/publication
witness and permits legitimate front trimming. Uncertainty can follow actual preview changes and
leaves recovery to native draft controls, with no automatic rollback. The one-transition contextual
Undo helper stays unchanged. The optional recipe body has allfour routing consumers; its resident
owner and inherited normalization/LUT/History/render costs are priced separately in ADR0068.

## Complete workflow additions (UX267)

Positioned shape selection, selected style application and extracted-palette review each separate
resident ownership from an optional dialog/model family. The new shape-selection,
layer-style-selection and palette-extraction families are routed in Vite, chunk-policy, the service
worker and bundle-budget policy. All caps remain unchanged; emitted and offline acceptance is
deferred. The Marquee host uses the existing private activity predicate. Styles compose through
the native document command port, with complete membership and exact append/History witnesses.
Palette capture is a human-only Canvas action sharing existing readback and median-cut math;
the review receives detached HEX values and calls the existing palette mutation once.

Tiled crash checkpoints add optional Blob-backed named selections. Capture binds exact per-document
array identity, including parked tabs. Serialized bytes count against checkpoint limits; descriptor
admission precedes materialization and native complete-set hydration. An absent field is legacy,
while malformed present data refuses restoration and preserves the checkpoint. History starts empty;
Library tile snapshots retain their prior omission. Native compressed-memory and replay caps remain.

Export presets add a versioned delivery record for companions, inclusion, authored matte and byte
limit. Original serialized witnesses preserve untouched legacy rows. The existing read/write
storage sequence remains observational across windows. It grants no native export authority.

Project archive receipts retain bounded scalar evidence from returned manifests within one Detail
visit. Prepared bytes belong only to the delivery attempt; detached details can request existing
source recovery or a fresh export. Download requests never establish disk persistence. Native
sources are read sequentially, so no atomic project checkpoint is claimed. Selective Library-version
deletion is held because existing transactions cannot protect pending cross-window restore intents.

Agent recipe handoff separates exact recipe persistence, one photo handoff and navigation-only
recovery. Ask saved-word review passes captured revisions through existing native context writes;
storage acknowledgement differs from refreshed observation. Both retain bounded detached records,
retire presentation ownership and allow already-issued native work to settle. No provider, Jobs,
Cloud, Undo or execution authority is widened. Actual manual prices and review corrections are in
ADR0068 and `.codex/ux267-complete-workflows.md`; runtime qualification remains deferred.

## Verification Checklist

Before handing off a documentation-adjacent code change, run:

~~~bash
npm test
npm run typecheck
npm run build
npm run stats
npm run automation:check
~~~

The historical PT70 handoff baseline was **2,067 passing Vitest tests across 160 files** plus **five Chromium
Playwright canaries**; it is history, not a current test inventory. Current full-sweep evidence belongs in the
newest `PLAN.md` round entry because the discovered suite changes continuously. CI runs the current suites with
coverage, strict typecheck, automation-contract validation, the 20-client capacity race, feature stats, the default
offline production build, and production artifact checks in their respective workflows.

For rendering, filter, import/export, or UI work, also run npm run dev and smoke-test in the browser:

- Open the sample.
- Add or duplicate a layer.
- Apply an effect and edit its params.
- Try undo/redo.
- Export PNG, save/reopen a `.gimpshop` project, and exercise affected OpenRaster/PSD paths.
- Switch between two document tabs and confirm pixels, history, dirty state, and close confirmation remain tab-local.
- Confirm the console is clean.
- After production builds, `npx vite-node scripts/check-chunk-evaluation.ts` imports every application JavaScript chunk from `.vite/manifest.json` in a fresh Chromium page (both cold and after entry) with external requests blocked, catching module-evaluation or circular-dependency failures hidden by a warm module registry. It first refuses any static import cycle between chunks. A change to anything the build takes in also makes the agentic (desktop) build, with the same cycle check and its privacy inspection (`agenticSteps` in `scripts/gate.mjs`).

### Optional General Image Agent

`src/lib/automation/generalImage/` holds bounded inert task contracts, exact pixel interchange, numerical preservation checks, and the paired loopback client; `src/lib/automation/generalImage/sources/` holds the closed `LayerProgram` Source plug-ins and matte-clamped execution seam. `src/automationRuntime/generalImage/` runs the single `LayerProgram` planning, grounding, rendering, single-turn review, monotonic repair, clarification, and Keep lifecycle. `src/ui/automation/agentRun/generalImage/` is opened explicitly inside Ask; `src/ui/canvas/agent/generalImage/` owns the lazy source capture and checked native layer publication. ADRs 0090–0093 describe their authority boundaries. Model method contracts use immutable definitions, typed invocation data and host-owned trials; the controller catalog remains assignment-local. Explicit project retention uses a separate method record in the local Library database with project-incarnation and Forget-epoch fences. It does not reinterpret reviewed V3 procedure skills. Native method templates retain ADR 0096 staging and Keep checks. V8 plans distinguish visual criteria from host-observed method testing and distinct-input reuse. Critics never receive host evidence; local verified record tokens carry prior source fingerprints only within the browser.

The optional Node service in `scripts/generalImageWorker/` brokers requests and starts fixed Python containers through a local Unix socket. It is outside the browser build and hosted control plane. Provider credentials never enter compute containers. The first supported result is a new native raster layer with Undo/Redo; references and masks are explicitly task-selected.

The Node-side qualified Python helper catalog is request-specific. A planner request
with `planRequired: true` and no `criteriaRevision` receives an overview retaining
all qualified helper families, input contracts, bounds and composition constraints;
its return and handoff detail is deferred. Other turns receive the full descriptor.
Existing plan-only response validation and service admission prevent program
execution on the overview turn. Formatting cannot qualify a container or grant
helper availability, assets or execution authority. This source-reviewed change
has no measured request-size, cost or quality benefit.

ADR 0095 adds fixed native SAM inference to that paired broker; ADR 0098 makes SAM 3.1 the
only model. The SAM routes accept bounded pixels and point/box prompts, never generated code or host
paths. `src/lib/segmentation/` holds the browser-safe selection protocol (`samSelectionProtocol.ts`),
which a worker-side adapter maps to SAM 3.1 interactive prompts; the client lives with the existing
`segmentation-lazy` UI family captures a current composite only after local readiness,
previews masks and publishes an explicitly accepted ordinary selection with Undo.
The native MPS process and weights stay outside browser artifacts. The LiteRT path
and the generated-code OCI runner retain their existing contracts. Setup is described
in [SAM Local Setup](SAM_LOCAL_SETUP.md).

ADR 0096 adds task-bound region operations and closed native compositions to
`general-image-v5`. Original assets and the permitted-area mask remain immutable;
derived alpha8 regions bind task, source, intent, model and lineage separately.
Only compact metadata and explicitly shared overlay previews enter model requests.
The worker and controller enforce operation/memory limits and effective-mask
preservation independently. SAM 3.1's fixed native adapter and protocol stay outside
all browser artifacts; it serves every text and geometric region prompt
(ADR 0098). Native composition staging renders a candidate without
changing the document, and Keep publishes the exact staged resources in one checked
history command. Stop and stale-source/intent transitions retire staged resources.

The current request carries browser-controlled planning availability and a separate,
share-gated regional pixel aggregate for the independent critic. Native candidates
use bounded repair and incumbent retention; released resources leave comparison
previews rather than Keep authority. Text staging refuses zero visible glyph
coverage before installing resources. Background blur that must exclude subject
sampling uses the existing isolated raster route; native Gaussian and project
format semantics stay unchanged. The follow-up design and evidence are recorded
in [the SAM quality spec](../.codex/gia-sam-quality.md).

The v6 model-turn boundary adds a strict proposal/receipt envelope and fixed routing
policy. The controller selects routine or repair from typed current-intent outcomes;
model prose cannot choose a recipient or model. Luna — latest handles routine work
and independent criticism; Terra — latest remains latched through a bounded repair
episode. Separate model reservations belong to the assignment, survive uncertain
outcomes and are reconciled only against exact task/intent/policy receipts. The worker
independently enforces the monetary grant and per-route call quota. A process-scoped
catalog resolution pins known-priced models before Start. Independent task turns share
a configurable model pool, while per-task FIFO and a single local compute/SAM pool
preserve dependencies and resource ownership. Cancellation retires only the exact
task; shutdown settles every active and queued operation. See
[the routing specification](../.codex/gia-model-routing.md).

The assignment coordinator retains a bounded requirement ledger and kept-step receipts in memory
across explicit continuation tasks. Each task has its own deadline and worker grant; image-service
reservations belong to the assignment and cannot reset through continuation. Browser-only source
continuity keys bind exact document/history/resource identity and never enter provider payloads.
Every critic receives all requirement texts and the original goal without prior statuses or author
findings. Current completion can be revoked while historical publication receipts remain.

The canvas host publishes an opaque-change overlay when possible, preserving existing visibility,
or a full replacement when changed transparency requires it. Both forms admit durable memory growth,
recheck the exact predecessor after resource installation, and prove one native command. Candidate
digests precede publication; uncertain publication blocks continuation. No-op candidates create no
history. The assignment surface and its ledger remain on demand in the agentic artifact.


The image task workspace takes over the Ask conversation and composer while preserving the
mounted Ask session and manual-panel exits. Ask probes the fixed loopback worker and offers one-click
**Connect** pairing (exchanging a 30-second random nonce for a 256-bit bearer), shows engine status and
a pre-send time estimate from session history beside the composer ([ADR 0115](adr/0115-engine-discovery-and-send-estimates.md)),
and lets the person request 1 or 3 human-selected options ([ADR 0117](adr/0117-human-engine-candidates.md)).
`GeneralImageSendCard.tsx` presents the first connected-engine request with the photo, named recipient,
spending limit and two explicit sharing choices; `GeneralImageTaskPanel.tsx` captures and launches on that send.
More Options retains full setup, where `GeneralImageSetup.tsx` still requires explicit Use Current Photo
capture before Start.

While a request runs, `GeneralImageCanvasResult.tsx` shows an `--ask` sheen and plain-step pill on the photo,
sharp partial previews that shimmer only on changed pixels inside the editable mask, and a ~450 ms wipe reveal
([ADR 0118](adr/0118-engine-wait-and-reveal-on-photo.md), [ADR 0122](adr/0122-engine-result-chrome.md)).
Results are keepable immediately on arrival while optional model review runs in the background as advice, and
Keeping cancels in-flight review ([ADR 0107](adr/0107-engine-result-is-keepable-on-arrival.md)). A short,
memory-only document-scoped chain supports follow-up refinements, `Try again`, local linear-light strength
interpolation, and `Undo that` within the same allowance ([ADR 0116](adr/0116-engine-followup-chain.md)).
Area edits marked from Ask (**Click Object on Photo**, **Brush on Photo**, or any selection) use
`src/lib/automation/generalImage/areaEdit.ts` to send a padded crop at the provider's best resolution and
composite back at full document size through the feathered mask so outside pixels stay bit-identical (`maxDelta === 0`)
([ADR 0119](adr/0119-engine-area-edits-preserve-outside.md)). Whole-photo requests on large photographs (12–50 MP
up to WebGL/editor limits) use `wholePhotoScale.ts` and `wholePhotoScaleWorkerClient.ts` to scale a bounded
working copy (`≤ 2.8 MP` single / `≤ 2.1 MP` 3-option) without raising what is shared or spent and composite
changed areas back at full size via difference-feathered linear-light upsampling with structure-gated detail
transfer ([ADR 0123](adr/0123-whole-photo-engine-scaling.md)). Full-size Keep (`prepareGeneralImageKeepAsync`,
`installLayerPixelsCheckedAsync`) overlaps `256`-row `PIXEL_PACK_BUFFER` + `fenceSync` strip readbacks across
a bounded worker pool (`≤ 6` workers), verifies installed `RGBA16F` layer residency on the GPU via `8×8`
`texelFetch` pyramid reduction (`verifyTextureMatchesUploadRgba8Async`), and shows `"Keeping at full size"`
when Keep exceeds 300 ms ([ADR 0127](adr/0127-non-blocking-full-size-engine-keep.md)).
After Keep, comparison moves into Details and `useGeneralImageKeptUndo.ts` offers Undo only while that
publication is newest in History. Setup, comparison, progress, actions and receipts stay under the same
on-demand image-task boundary.

The controller can hold only between operations before planning, candidate review or image-service
reservation. Its deferred continuation belongs to one epoch; revocation releases it. Browser-only
intent revisions bind critic verdicts and current requirement claims to admitted directions, while
a delivery watermark preserves direct directions across critic and planner turns. Request telemetry
is owned by the exact task and operation, so an old completion cannot clear newer activity.
A bounded local journal and task summaries expose observed work without adding worker payload fields.


### Exact collection versions and editions

The on-demand collection surface connects `CollectionEditionPanel` and
`useCollectionRevision` to UI-neutral edition contracts under
`src/lib/automation/generalImage/collection/`. `collectionEditionPersistence` owns
bounded inert Library records and lifecycle checks; `collectionEditionPixels`
reserves shared storage for exact full-size replacement PNGs.
`collectionRevisionSource` acquires retained, recorded delivered or explicitly
reattached exact bytes with PNG and canonical-pixel checks. The canvas revision
opener reuses checked native ownership; the runtime revision controller binds fresh
ordinary Start and Keep witnesses. Ancestral metadata never attaches pixels or
transfers old execution grants. History and reload restore no such authority.

Individual repair can use a draft or frozen edition. Subset repair requires a
frozen edition and stages all selected sources into the existing normal collection
intake, retaining method, sharing, canary/Continue and aggregate allowance.
`collectionRepairSubsetMerge` acquires every selected ready child result before
atomic complete-edition replacement. Delivered child files remain eligible only
through exact recorded-write acquisition; failures cannot silently shrink the
selected result set. Immutable admission is distinct from fresh current-child
access after Stop/resume. Persistence rechecks stable lifecycle, source mapping,
result metadata and written intent in the same transaction. Changed versions clear
review applicability; untouched slots and frozen editions remain preserved.

Explicit per-artifact delivery checks one full-size version at a time and releases
its retained pixels only after verified file readback. Complete edition delivery
requires frozen membership and a separate folder grant, retains write intents and
rechecks files plus both metadata records before claiming completion for that
request. Unknown writes remain reconcilable without automatic overwrite. Review
scope, full-size availability and file status are independent. Source bounds are
500 slots, 32 editions and 502 receipts per delivery ledger (separate artifact
and frozen-edition-export ledgers), within existing metadata/pixel quotas and the
shared staging window; complete 500-image execution has not been demonstrated.

The ordinary task host imports collection ownership only during an explicit
handoff, checking current source, collection and mount state before and after the
await. This preserves source-level lazy residency; emitted bytes remain unmeasured.
The exact source freeze and deferred compiler/runtime/browser/export/quality
boundaries are recorded in the [collection revision receipt](../.codex/gia-collection-revisions.md#source-implementation-receipt).


### Planner capacity and retained inspection evidence

The planner request also carries negotiated advisory call capacity: current-route
planning and subsequent critic/expert-critic alternatives use the same global and
financial allowance. Review alternatives are not additive grants or reservations.
Status negotiation requires a compatible worker before pairing.
`GeneralImagePlannerEvidence` retains bounded inspected crops for unchanged live
input identities, distinguishes geometry-only capture records from attached
images, and checks currentness around capture and request assembly. Native
coverage/deduplication uses attached previews or actual retained images; advisory
geometry records do not stand in for images. Exact evicted, unattached views can
be recaptured within existing admission/per-turn caps. The one focused
native-covered view rule applies only to actual attached coverage. Diagnostic
crops remain transient; critics keep their separate evidence boundary. New
ordinary admissions allow 16 inspection requests, while recorded 8-request and
legacy 4-request allowances remain unchanged. The allowance does not add model
turns or money; runtime, savings and quality effects remain unmeasured.


The model-facing native composition schema describes the existing parser's region,
name, text/color and transform bounds and units. Its seven variants remain four
masked adjustments, source cutout, text behind subject and isolated-layer transform.
Schema alignment changes no runtime operation, admitted region or checked Keep
authority; source clearance does not establish executable or visual qualification.
