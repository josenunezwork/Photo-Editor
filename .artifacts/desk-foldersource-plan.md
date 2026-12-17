# Desktop folder sources: plan (desk-foldersource-plan)

Base: `main` at `2a1a070c04`. Read-only research. Every `file:line` below was re-read on that base with `git grep -n` / `sed -n`; anything not re-read is marked "(lane verifies)". Paths in examples are placeholders (`/path/to/folder`).

## Verdict

Moving project sources onto a `FolderSource` is feasible without touching web behaviour, but not as a drop-in swap of `fsAccess` calls. The stored shape of a project photo is `source: { kind: 'handle', handle: FileSystemFileHandle }`, and 69 non-test files in `src/` branch on `kind === 'handle'` / `kind !== 'handle'`. On desktop a grant gives no `FileSystemFileHandle` at all, so a desktop-linked photo needs its own source kind, `{ kind: 'folder', grantId, path }`. The plan:

1. Add a linked-source seam first. One helper reads a linked photo's `File`, whatever its kind. It lands with web output byte-identical.
2. Add the new kind, the `originalFolder` Keep/Undo twin and a project-level `folderSource`. These are optional fields and a new union member. No IndexedDB version bump and no row rewrite. Web rows never contain them.
3. Turn on desktop folder creation only after the seam, the store change and Keep/Undo parity have landed. Watch, Reveal and Relink build on that.
4. Migrate the remaining `kind === 'handle'` sites in follow-up waves. Until a site moves, it sees a folder photo as unavailable, the way it already sees a `placeholder`. That is safe but degraded, and only on desktop.

One rule conflict needs a decision (draft ADR text in §6): ADR 0255 "Kept rule 3" says no automation may call `folders`. Method runs read project photos inside automation, so a desktop folder photo is read through `folders.read`. Proposed amendment: automation is never handed the `folders` section. It may read a photo that a person already linked to a project, through `readLinkedFile(ref)`. `pick`, `write`, `watch`, `reveal` and `forget` stay click-only.

## 1. Where project source handles live today

### 1.1 Created (a person picks or drops; a handle is captured)

| Where | What |
|---|---|
| `src/lib/platform/fsAccess.ts:177` `pickDirectory` | Browser directory picker. The directory handle itself is never stored anywhere. This is why the folder is "lost": only per-file handles survive. |
| `src/lib/platform/fsAccess.ts:217` `scanOpenableFilesInDirectory` | Walks the directory and yields `{ file, handle, path }` (`:254`). `path` is already the relative path, the same shape `folders.entries` returns. |
| `src/lib/platform/fsAccess.ts:140` `pickOpenFiles` | File picker that returns per-file handles. |
| `src/lib/platform/fsAccess.ts:390` `getHandleFromDataTransferItem` | Drag-drop handle. |
| `src/ui/hub/pickFolderAsProject.ts:21-51` | Hub "Choose folder": `pickDirectory` then `scanOpenableFilesInDirectory`, then `requestDropProject({ files, handles, folderName: directory.name, … })`. Only `folderName` (a string) is kept from the folder. |
| `src/ui/hub/hubDropProject.ts:80-96` `DropProjectRequest` | `handles` is index-aligned with `files`. No folder identity, no relative paths. |
| `src/ui/hub/hubDropProject.ts:125` `requestDropProject` / `:116` | Queues the request. It first matches existing projects by handle (`hubFolderMatch.ts:12-40`, `isSameEntry`). |
| `src/ui/hub/ProjectsSection.tsx:589`, `:635`, `:754` `startDropProject`, `:836` ingest | Hub drop: handles from DataTransfer, a folder scan, then ingest into `DROP_STAGING_PROJECT_ID`. |
| `src/ui/projects/ProjectDetail.tsx:1885-1900` `handleAddFolder` | Project "Add folder…": `pickDirectory` + scan. |
| `src/ui/projects/ProjectDetail.tsx:1858` (`pickOpenFiles`), `:1946` (drop), `:3714-3740` (drop scan helper) | Project add-files paths. |
| `src/ui/canvas/hooks/useDocumentIO.ts:3753`, `:3759`, `:3885`, `:3997` | Editor "Open folder" and drop. A hub-open drop routes to `requestDropProject`. |
| `src/ui/canvas/CanvasView.tsx:9599`, `:9713` | Canvas drop into a project. |
| `src/ui/automation/shared/automationProjectManagement.ts:142` | Automation adds a file with an existing handle. |
| `src/lib/library/bulkIngest.ts:92-103` `IngestSource.handle`; `:458-459` strategy; `:469-490` `ingestAsHandle` | The only place a handle becomes a stored ref: `source: { kind: 'handle', handle }` (`:486`). With no handle, a photo becomes a pixel snapshot. |

### 1.2 Stored (IndexedDB)

- DB `gimpshop-library` (`libraryDb.ts:151`), `DB_VERSION = 11` (`src/lib/library/libraryDb.ts:167`). Upgrade at `:269-312`.
- Store `projects` (keyPath `id`, index `byStorageRevision`, `:272-277`). Each row is a `LibraryProject` (`src/lib/library/types.ts:345`). Its `documents[]` are `LibraryDocumentRef`s (`types.ts:24`), with:
  - `source: LibraryDocumentSource` (`types.ts:36`; union at `:253-256`; `LibraryDocumentHandleSource { kind: 'handle'; handle }` at `:259-262`; placeholder `'remote-handle'` at `:282-285`).
  - `originalHandle?: FileSystemFileHandle` (`types.ts:38`). This is the Keep/Undo twin: after a first saved edit the source becomes a snapshot and the original file's handle moves here.
- Store `projectFileHandles` (`src/lib/library/projectFileHandles.ts:6`, created at `libraryDb.ts:309-312`, index `byRevision` on `['id','revision']`). For projects with ≥128 handles (`:8`), handles move into one bundle per project. The row then holds `{ libraryFileHandleSlot: n }` stand-ins (`:19`, `:135`) plus `fileHandlesRevision`. Split on write at `:117-152`, restored on read at `:73-114`. A damaged bundle degrades refs to `placeholder/remote-handle` (`:58-63`).
- Store `recentAssets` (`libraryDb.ts:280-282`). The recent-file record has `handle?: FileSystemFileHandle` (`types.ts:396-397`). Read by `src/lib/library/recentAssetView.ts:77-81`.
- The project row has no folder field: `LibraryProject` keys are id, name, timestamps, documents, editingSession, archive/delete, notes, brief, decisions, colorTag, open stats, sync (`types.ts:345-372`, verified).
- Validation: `isLibraryDocumentSource` (`src/lib/library/libraryRecordGuards.ts:410-433`). A handle source must be an object (`:420-422`). `isLibraryDocumentRef` checks `originalHandle` at `:489`. A project is valid only if every ref is (`:630`). So an older build that meets an unknown kind hides the whole project. It does not delete it.
- Size accounting: `projectMetadataBytes` replaces handles before JSON (`libraryRecordGuards.ts:90-100`).

### 1.3 Re-read (permission, then `getFile()`)

`ensureReadPermission` (`fsAccess.ts:292`) is imported in about 20 files, and there are 18 `….handle.getFile()` call sites. The main readers:

- `src/lib/automation/project/jobs/projectMethodSourceReader.ts:28-45` `projectMethodSourceInput`. This is the Method and Look source; it throws `project-photo-unavailable` for non-handle and non-snapshot refs (`:36`).
- `src/ui/projects/ProjectDetail.tsx:1227-1232` `resolveDocumentFile`, and its twin in `src/ui/panels/ProjectPanel.tsx:226`.
- `src/ui/projects/marketplace-batch-lazy/projectSource.ts:9`, `src/ui/projects/projectEditExport.ts:16`, `src/ui/automation/agentRun/creative/partner/host/askProjectExportFile.ts:11`, `src/ui/projects/useProjectArchiveWorkflow.ts:125`, `src/ui/projects/useCullPreviewWorkflow.ts:56`, `src/ui/projects/ProjectPhotoConflictNotice.tsx:42`.
- Ask: `askSetProject.ts:115`, `:271`; `useAskSetController.ts:1484`, `:1672`; `host/AskProjectSave.tsx:70`; `AskSetProjectLookSave.tsx:83`.
- Automation (query-only, no prompt): `src/automationRuntime/AutomationJobCoordinatorProvider.tsx:625` `queryOnlyReadPermission`, used at `:811-856`, `:1017`, `:1030-1031`. Also `AutomationBridge.tsx:541`, `automationProjectManagement.ts:285`, `src/lib/automation/recipe/runtime.ts:1018`, `projectMethodApplyParallel.ts:176`, `projectMethodBatchPool.ts:625`.
- Workers: `src/lib/library/projectPhotoPrep.worker.ts:41`, `:58`. The handle is posted to the worker. A grant cannot be, because the bridge exists only on the window, so the scheduler (`projectPhotoPrepScheduler.ts:134`, `:171`, `:184`) must read the `File` on the main thread for folder refs. Also `src/ui/canvas/segmentation-lazy/projectPhotoPrepObject.worker.ts:29`.
- Name-only reads (`handle.name`): `hubFolderMatch.ts:26-28`, `productListMatch.ts:746-749`, `projectImportUpgradeMatch.ts:266`, `:278`.

### 1.4 Relinked

There is no relink. `git grep -i relink` over `src/` finds only an unrelated `referenceImages/database.ts:623`. Today a moved or denied file shows "no access" (`projectPhotoPrepScheduler.ts:184`) or `missing` (`projectMethodSourceReader.ts:38-41`), and the remedy is re-import: `src/lib/library/organization-lazy/projectImportUpgradeActions.ts:259` (`ensureHandleReadable`), `:495`, `:580`, `:733-752` (carries `originalHandle`). The duplicate-match logic in `bulkIngestDuplicates.ts:41`, `:98-105`, `:276-277`, `:449`, `:646`, `:725` keys handles by `isSameEntry`.

### 1.5 Exported to (folder destinations; separate from sources, listed for completeness)

`src/ui/projects/batch-export-review-lazy/ProjectBatchExportReviewDialog.tsx:390`, `src/ui/projects/image-size-pack-lazy/ImageSizePack.tsx:124`, `src/ui/projects/project-methods-lazy/ProjectRoleMethods.tsx:259` (`showDirectoryPicker({ mode: 'readwrite' })`), `src/lib/automation/generalImage/collection/collectionFilesystem.ts:19-23`, `:108`. The writers are `src/lib/export/folderConflictWriter.ts:225` and `src/lib/export/pngSizePack/browserDirectory.ts:4`. Project archives read linked files via `deps.resolveHandleFile` (`src/lib/project/projectArchive.ts:298`). The desktop grant-write path for these is lane `desk-folderwrite` (contract `replace` + `gone`). It is not part of this plan.

### 1.6 Leaves the device?

Sync maps `handle` (and any unknown kind, via `default`) to `{ kind: 'handle' }` with no fields (`src/lib/hosted/syncEngine.ts:225-237`). Neither a handle nor its path is uploaded. A folder ref must map the same way through an explicit `case 'folder'`. The grant id and relative path stay local.

## 2. What the desktop shell already offers

Contract: `src/lib/platform/host/desktopBridgeContract.ts`. Host section: `src/lib/platform/host/platformHost.ts:39-50`, wired in `desktopPlatformHost.ts:67-80`.

| Call | Shape (file:line) |
|---|---|
| `folders.pick` | `{}` → `{ id, name }` (`:176-180`). The same folder twice returns the same grant (`desktop/src/folderGrants.ts:154`, `:218-219`). At most 256 grants (`DESKTOP_MAX_GRANTS`, `:27`). |
| `folders.grants` | `{}` → grants list (`:181-187`). |
| `folders.entries` | `{ grantId, maxDepth ≤ 6, maxFiles ≤ 5000 }` → `{ path, kind, size, modified }[]` (`:188-201`). This matches `PROJECT_DIRECTORY_SCAN_MAX_DEPTH = 6` (`fsAccess.ts:46`) and `MAX_LIBRARY_PROJECT_DOCUMENTS = 5_000` (`libraryDb.ts:179`). |
| `folders.read` | `{ grantId, path }` → `Uint8Array` ≤ 512 MiB (`:202-210`). |
| `folders.reveal` | `{ grantId, path? }` (`:220-229`). Main calls `shell.showItemInFolder` after the containment check (`desktop/src/sections/folders.ts:10`, `:371`). |
| `folders.watch` / `unwatch` | Grant only (`:230-231`). Recursive `fs.watch`, 250 ms window, ≤500 names per event (`folders.ts:11`, `:45-48`). |
| event `folders.changed` | `{ grantId, paths[] }` (`:300`, `:306-308`). The paths are names that changed, not "added": they can be deletions or renames. |
| `folders.forget` | Drops the grant, never deletes files (`folders.ts:4`). |

The ADR is `docs/adr/0255-draft-adr-one-platform-seam-for-a-desktop-shell.md:34-47`: grant-only authority, Kept rule 3, and the drift check `platformSeam.contract.test.ts`. Feature code may call `getPlatformHost().folders`. It may not name a platform, so the menu label must be "Show in folder" rather than "Finder": a platform-name test would trip the check.

Electron already allows the browser `fileSystem` permission for the app frame (`desktop/src/windowPolicy.ts:88`), so today's handle path keeps working on desktop. Whether restored handles keep permission across restarts is unverified (lane verifies). What desktop never has is the folder itself: no directory handle or grant is stored, so it cannot watch, reveal or relink.

## 3. The `FolderSource` interface

New file `src/lib/platform/folderSource.ts`, in the feature tier. It imports only `fsAccess` and contract types.

```ts
export type FolderSourceRecord = { readonly kind: 'grant'; readonly grantId: string; readonly name: string };

export interface FolderSourceEntry {
  readonly path: string;                         // relative POSIX path, same as scan `path`
  readonly file: File;                           // read now (ingest needs bytes for meta/thumbnail)
  readonly handle: FileSystemFileHandle | null;  // web: the handle; desktop grant: null
}

export interface FolderSource {
  readonly name: string;
  /** null on web: nothing new is stored there. */
  readonly record: FolderSourceRecord | null;
  scan(options: { maxDepth: number; maxFiles: number; signal?: AbortSignal; onProgress?: (found: number) => void;
                  accept: (name: string) => boolean }): Promise<{ entries: FolderSourceEntry[]; skippedDirectoriesAtMaxDepth: number }>;
  /** Desktop only; null on web. */
  readonly reveal: ((path?: string) => Promise<boolean>) | null;
  readonly watch: ((onPaths: (paths: readonly string[]) => void) => () => void) | null;
}

export function handleFolderSource(directory: FileSystemDirectoryHandle): FolderSource; // wraps scanOpenableFilesInDirectory, byte-identical
export function grantFolderSource(folders: PlatformFoldersSection, grant: FolderSourceRecord): FolderSource; // entries + read
export async function pickFolderSource(): Promise<FolderSource | null>; // host.folders?.pick() else pickDirectory()
```

Notes:
- `grantFolderSource.scan` filters `entries` by `kind === 'file'` and `accept(basename)`. It reads with `folders.read` and builds `new File([bytes], basename, { lastModified: modified })`. It reports `skippedDirectoriesAtMaxDepth = 0`, because the contract does not report it (lane verifies; a follow-up may add it).
- `watch` is reference-counted per grant id in a module-level map, because two projects can share one grant (the same folder returns the same id). It calls `watch` on the first subscriber and `unwatch` on the last.
- The per-photo reader lives beside the library types, not here: `src/lib/library/linkedSource.ts` (card 1). It provides `readLinkedFile(ref, { prompt })`, `linkedSourceName(ref)` and `isLinkedSource(source)`. For `handle` it does exactly what callers do today: `ensureReadPermission` or query-only, then `getFile()`, with the same `DOMException` mapping as `projectMethodSourceReader.ts:38-43`. For `folder` it calls `getPlatformHost().folders?.read`. A `null` host or an error code becomes the same `unavailable` / `missing` / `no-access` outcomes.

## 4. Stored-data change and migration

New and optional. Web rows never contain them.

```ts
// types.ts:253 union gains:
export interface LibraryDocumentFolderSource { kind: 'folder'; grantId: string; path: string }
// LibraryDocumentRef (types.ts:38) gains the Keep/Undo twin:
originalFolder?: { grantId: string; path: string };
// LibraryProject (types.ts:345) gains:
folderSource?: { kind: 'grant'; grantId: string; name: string };
```

- No `DB_VERSION` bump and no `upgrade` step. There is no new store or index, and existing rows are untouched. Web keeps writing exactly what it writes now. A web profile never calls `folders`, so it never holds a `folder` ref.
- Desktop records a grant id: a desktop folder import writes `project.folderSource` and `{ kind: 'folder', grantId, path }` per photo. Existing desktop projects keep their `handle` refs. They are not converted: there is no safe mapping from a handle to a grant without a fresh pick. Card 8 (relink) gives a person-driven "Link this project to its folder" that converts by relative path plus byte hash, in one `mutateProject` transaction.
- Guards (`libraryRecordGuards.ts:410-433`, `:489`): accept `folder` only when `isGrantId(grantId)` and `isSafeRelativePath(path)`. Reuse the contract's pure functions through a type-only-safe import; lane verifies the drift check allows a runtime import of those two pure helpers. If it does not, copy the two regexes with a pin test. Accept `originalFolder` the same way, and `folderSource` likewise.
- `projectFileHandles.ts`: unchanged. Folder refs hold no handle, so they never enter the bundle. Its `ref.source.kind === 'handle'` checks already skip other kinds (`:104`, `:122`, `:138`).
- Sync (`syncEngine.ts:225-237`): add `case 'folder': return { kind: 'handle' }`. Other devices then see "On another device" as they do for handle photos, and no grant id or path leaves the device.
- Automation recipe surface (`src/lib/automation/recipe/projectManagement.ts:10`, `:104`, `:252`): report a folder ref as `'handle'` (a linked device file). This avoids churning `recipes.surfacePin.json`.
- Downgrade: an older build would hide (not delete) a project with a folder ref (`libraryRecordGuards.ts:630`). Desktop updates forward only (lane verifies with desk-launch). This is accepted and stated in the card.

## 5. What must not change

1. Web behaviour and bytes. Every web path runs the same calls in the same order. A `handle` ref is read exactly as today. The guard is a byte-identical serialisation test of a handle-only project before and after each card, plus the existing reader tests.
2. Method output. `projectMethodSourceInput` returns the same `{ kind: 'handle', id, file }` for handle refs. A folder ref returns `{ kind: 'handle', id, file }` too, so the `File` fed to the worker has the same bytes. The saved-Look digest covers `projectMethodSourceReader.ts` (`methodLocalCatalog.ts:99`), so card 1 must add a digest declaration `equivalent`.
3. Keep/Undo. Keep on a linked photo moves the link into `originalHandle` and makes the source a snapshot (`src/ui/projects/saveProjectEdit.ts:75-82`, `src/lib/automation/project/jobs/projectMethodLibrary.ts:162`). Undo restores it (`projectMethodLibrary.ts:474-490`, `projectMethodStorage.ts:217`, `:274`). A folder ref must do the same with `originalFolder`. Until card 5 lands, desktop folder creation stays off, so no folder ref can reach Keep.
4. Nothing new leaves the device (§1.6).
5. Kept rule 3: automation gets `readLinkedFile`, never the `folders` section. `pick`, `watch`, `reveal`, `forget` and `write` happen only behind a person's action.
6. Held-out and photo data: cards use synthetic pixels and a fake `PlatformFoldersSection` in tests. They never read a real folder.

## 6. Draft ADR amendment (card 3 writes it as `docs/adr/0269-draft-desktop-project-photos-linked-by-folder-grant.md`)

> Desktop project photos may be linked by grant: `{ kind: 'folder', grantId, path }`. Reading such a photo through `folders.read` is allowed wherever reading a linked `handle` photo is allowed today, including Method and Look runs, through `readLinkedFile` only. Automation, agent and MCP surfaces are never handed the `folders` section. `pick`, `watch`, `reveal`, `write` and `forget` stay behind a person's action. Opening a project counts as one for `watch`, which only offers new photos and never adds them.

## 7. Cards (minimal first set)

Order: 1 and 2 run in parallel. Then 3, then 5. Then 4, which is the first card where desktop users see anything. Then 6, 7 and 8 in parallel. Card 8 also waits for `desk-folderwrite` (`gone` code).

### Card 1: linked-source seam (web byte-identical)

LANE: desk-linkedsource-seam | MODEL: opus | AFTER: none | OWNS: src/lib/library/linkedSource.ts, src/lib/library/linkedSource.test.ts, src/lib/automation/project/jobs/projectMethodSourceReader.ts, src/ui/projects/marketplace-batch-lazy/projectSource.ts, src/ui/projects/projectEditExport.ts, src/ui/automation/agentRun/creative/partner/host/askProjectExportFile.ts, src/ui/projects/useProjectArchiveWorkflow.ts, src/ui/panels/ProjectPanel.tsx

- Add `readLinkedFile(ref, { prompt: boolean })`, `linkedSourceName(ref)` and `isLinkedSource(source)`. Handle-only for now, so there is no new kind yet.
- Move the six readers above onto it, keeping the same calls and the same error mapping.
- Risk: low-medium. These are the Method source and Keep-adjacent readers.
- Tests: `linkedSource.test.ts` (granted, denied, `NotFoundError` → missing, prompt vs query); existing `projectMethodSourceReader.test.ts` and `projectSource.test.ts`; `methodLocalCatalog.test.ts`. Add a digest declaration `equivalent` if the reader is covered.
- Pre-mortem: a prompt where there was none. Each caller keeps its own prompt mode, pinned by a test that counts `requestPermission` calls.

### Card 2: `FolderSource` interface and both implementations

LANE: desk-foldersource-iface | MODEL: opus | AFTER: none | OWNS: src/lib/platform/folderSource.ts, src/lib/platform/folderSource.test.ts

- §3 as written: `handleFolderSource`, `grantFolderSource` (fake section in tests), `pickFolderSource`, and a reference-counted `watch`. Nothing is wired to the UI.
- Risk: low.
- Tests: handle scan equals `scanOpenableFilesInDirectory` output on a fake directory. Grant scan filters folders and non-ingestable names and respects `maxFiles`. The watch ref-count is `watch` ×1 and `unwatch` ×1 for two subscribers. `platformSeam.contract.test.ts` stays green.
- Pre-mortem: a large grant read all at once. `scan` reads sequentially with `signal` checks and the caller's `maxFiles`.

### Card 3: folder ref in the store (stored-data)

LANE: desk-folderref-store | MODEL: opus | AFTER: desk-linkedsource-seam | OWNS: src/lib/library/types.ts, src/lib/library/libraryRecordGuards.ts, src/lib/library/libraryRecordGuards.test.ts, src/lib/library/linkedSource.ts, src/lib/library/linkedSource.test.ts, src/lib/hosted/syncEngine.ts, src/lib/automation/recipe/projectManagement.ts, docs/adr/0269-draft-desktop-project-photos-linked-by-folder-grant.md

- §4 types and guards. Add the `folder` branch in `readLinkedFile` (via `getPlatformHost().folders?.read`), the sync `case 'folder'`, the recipe mapping and the §6 draft ADR.
- Risk: medium, stored-data. Flag `stored-data`.
- Tests:
  - Guard accepts or refuses: bad grant id, `../`, colon path, extra keys.
  - Round-trip of a folder ref through `saveProject` / `loadProjectStrict` (fake-indexeddb).
  - A handle-only project serialises byte-identically.
  - Sync output for a folder ref is `{ kind: 'handle' }` with no other keys.
  - Break-and-restore on the guard's `isSafeRelativePath` check.
- Pre-mortem: a folder ref that slips into the handle bundle is impossible because the bundle keys on `kind === 'handle'` (`projectFileHandles.ts:122`). A test asserts the bundle store stays empty for a 200-folder-ref project.

### Card 4: desktop folder import (creates folder refs)

LANE: desk-folder-ingest | MODEL: opus | AFTER: desk-foldersource-iface, desk-folderref-store, desk-folder-keepundo | OWNS: src/lib/library/bulkIngest.ts, src/lib/library/bulkIngestDuplicates.ts, src/ui/hub/hubDropProject.ts, src/ui/hub/hubFolderMatch.ts, src/ui/hub/pickFolderAsProject.ts, src/ui/hub/ProjectsSection.tsx, src/lib/library/bulkIngest.folder.test.ts, src/ui/hub/pickFolderAsProject.test.ts

- `IngestSource.folder?: { grantId, path }` plus `ingestAsFolder`, the twin of `bulkIngest.ts:469-490`, storing `{ kind: 'folder', grantId, path }`.
- Duplicate identity is `(grantId, path)`.
- `DropProjectRequest` gains optional `folderSource` and `paths`.
- `hubFolderMatch` matches by grant and path.
- `pickFolderAsProject` uses `pickFolderSource()`. When a `record` is present, `startDropProject` saves `project.folderSource`.
- Desktop editor "Open folder" (`useDocumentIO.ts:3753`) and project "Add folder…" (`ProjectDetail.tsx:1885`) keep the handle path in this card (follow-up).
- Risk: medium-high. This is the first user-visible desktop change.
- Tests: synthetic-pixel folder ingest via fake section (refs are folder kind, no snapshot written); web pick path unchanged (existing `ProjectsSection.ingest.test.tsx`, `bulkIngest.test.ts` green); re-pick of the same folder opens the existing project.
- Pre-mortem:
  - Pixels copied into IndexedDB because no handle was present. Caught by asserting zero tile writes.
  - A 5000-photo grant read fully in memory. Avoided by sequential read-and-release per entry.

### Card 5: Keep/Undo parity for folder refs (guarded)

LANE: desk-folder-keepundo | MODEL: opus | AFTER: desk-folderref-store | OWNS: src/ui/projects/saveProjectEdit.ts, src/lib/automation/project/jobs/projectMethodLibrary.ts, src/lib/automation/project/jobs/projectMethodStorage.ts, src/lib/library/organization-lazy/projectImportUpgradeActions.ts, src/lib/library/bulkIngestDuplicates.ts, src/ui/projects/saveProjectEdit.folder.test.ts, src/lib/automation/project/jobs/projectMethodLibrary.folder.test.ts

- Wherever `originalHandle` is set, checked or restored (`saveProjectEdit.ts:75-82`; `projectMethodLibrary.ts:73`, `:139`, `:162`, `:474-490`; `projectMethodStorage.ts:217`, `:274`; `projectImportUpgradeActions.ts:495`, `:580`, `:733-752`; `bulkIngestDuplicates.ts:131`, `:304`, `:457`, `:495`, `:657`), add the `originalFolder` twin.
- Handle code is untouched.
- Risk: high (Keep/Undo).
- Tests:
  - Keep then Undo on a folder ref restores `{ kind: 'folder', grantId, path }` exactly.
  - The handle variants are unchanged (existing tests).
  - Break-and-restore on the restore branch.
  - `methodLocalCatalog.test.ts`, with a digest declaration `equivalent` for handle paths.
- Pre-mortem: an Undo that drops the link. Caught by the exact-equality restore test. Card 4 waits for this card.
- Note: `bulkIngestDuplicates.ts` is also in card 4's OWNS. Run card 5 first and rebase card 4 on it.

### Card 6: "New photos in this folder" (watch)

LANE: desk-folder-watch | MODEL: opus | AFTER: desk-folder-ingest | OWNS: src/ui/projects/useProjectFolderWatch.ts, src/ui/projects/useProjectFolderWatch.test.ts, src/ui/projects/ProjectFolderNewPhotosNotice.tsx, src/ui/projects/ProjectDetail.tsx, src/ui/projects/projectDetailCopy.ts

- While Project Detail shows a project with `folderSource` and `host.folders` is present, subscribe through the reference-counted watch from card 2.
- On `folders.changed` for that grant, debounce about 1 s. Re-list with `folders.entries`, because changed paths can be deletions or renames. Diff the ingestable files against the project's folder paths.
- Show "N new photos in this folder · Add". Add runs card 4's ingest for those paths only. Never auto-add. Unwatch on unmount.
- Web: the hook returns nothing (no `watch`).
- Risk: medium.
- Tests:
  - Fake section emits changed paths → notice count.
  - A deletion-only event → no notice.
  - Unmount → `unwatch`.
  - Two projects on the same grant → one `watch`.
  - The count of `entries` calls per burst is 1.
- Pre-mortem:
  - Event storms from an export into the same folder. Mitigated by the debounce plus the diff against project paths, and output names the project already holds are ignored.
  - A grant now `gone`. Unwatch quietly and leave the notice to card 8.

### Card 7: "Show in folder" for a project photo and for the project's folder

LANE: desk-folder-reveal | MODEL: sonnet | AFTER: desk-folder-ingest | OWNS: src/ui/projects/ProjectPhotoContextMenu.tsx, src/ui/projects/ProjectGridTile.tsx, src/ui/projects/ProjectDetail.tsx, src/ui/projects/projectDetailCopy.ts, src/ui/projects/ProjectPhotoContextMenu.test.tsx

- Optional `onReveal` item, shown only when `host.folders` exists and the ref is `folder` (or has `originalFolder`). It calls `folders.reveal({ grantId, path })`.
- A project-header action reveals the folder itself (no `path`).
- The label is platform-neutral ("Show in folder"), because the drift check bans platform tests.
- Risk: low.
- Tests: the item is absent on web, for snapshot refs, and for many-selected. It calls reveal with the exact grant and path. A `not-found` reply shows a toast and does not throw.
- Pre-mortem: Card 6 also owns `ProjectDetail.tsx` and `projectDetailCopy.ts`, so cards 6 and 7 need sequential landing or a rebase. The lander picks the order.

### Card 8: relink a moved folder, and link an existing desktop project

LANE: desk-folder-relink | MODEL: opus | AFTER: desk-folder-ingest, desk-folderwrite | OWNS: src/lib/library/folderRelink.ts, src/lib/library/folderRelink.test.ts, src/ui/projects/ProjectFolderRelinkNotice.tsx, src/ui/projects/ProjectDetail.tsx, src/ui/projects/projectDetailCopy.ts

- When reads answer `gone`, or the grant is missing from `folders.grants()`, offer "Choose the folder again". The person picks a folder, which makes a new grant.
- Check every project folder path with `entries`. Where `sourceByteHash` is known, also confirm the bytes.
- Rewrite `grantId` on `folderSource`, the refs and `originalFolder` in one `mutateProject` transaction. Never delete anything.
- The same flow converts an existing desktop handle project ("Link to its folder"). It matches by relative path and hash and leaves unmatched photos as handle refs.
- Risk: medium-high (stored-data).
- Tests: full match rewrites. A partial match rewrites only the matched refs and reports the rest. A wrong folder rewrites nothing. Break-and-restore on the hash check.
- Pre-mortem: linking the wrong folder when names collide. Caught by requiring a hash match where a hash is known, and an all-paths match otherwise.

## 8. Follow-ups (after the first set; each ≤8 files)

Each moves `kind === 'handle'` sites onto `linkedSource` so folder refs work there. Until then, these surfaces treat a desktop folder photo as unavailable.

- **A, thumbnails and preview prep** (do first): `projectPhotoPrepScheduler.ts` (read the `File` on the main thread for folder refs), `projectPhotoPrep.worker.ts`, `projectGridThumbnails.ts`, `projectPhotoBrandRaster.ts`, `cullPreviewCache.ts`, `useCullPreviewWorkflow.ts`, `CullPreviewPane.tsx`, `projectPhotoPrepObject.worker.ts`.
- **B, open and edit**: `ProjectDetail.tsx` `resolveDocumentFile`, `useProjectDocumentOpenWorkflow.ts`, `useProjectVersionSaveWorkflow.ts`, `ProjectPhotoConflictNotice.tsx`, `projectSelectedOpenModel.ts`, `snapshot-open-lazy/ProjectSnapshotOpenDialog.tsx`, `recentAssetView.ts`.
- **C, Ask**: `askSetProject.ts`, `useAskSetController.ts`, `host/AskProjectSave.tsx`, `AskSetProjectLookSave.tsx`, `askSetToProjectLook.ts`.
- **D, automation and Methods** (query-only readers): `AutomationJobCoordinatorProvider.tsx`, `AutomationBridge.tsx`, `automationProjectManagement.ts`, `recipe/runtime.ts`, `projectMethodApplyParallel.ts`, `projectMethodBatchPool.ts`, `projectBatchPlan.ts`, `agentProjectFanOutConductor.ts`. Integrator-only tests: `projectMethodShare.test.ts`, `methodLocalCapabilityParity.test.ts`.
- **E, Looks and catalogue**: `useProjectLookApply.ts`, `useProjectLookAuthoring.ts`, `ProjectMethodReview.tsx`, `projectMethodKeepHost.ts`, `ProjectMethodNeedCheckGroups.tsx`, `automationProjectLooks.ts`, `catalogueAnalysis.ts`, `catalogueLookResults.ts`.
- **F, export and archive**: `projectArchive.ts:298` (`resolveHandleFile`), `batchExport.ts:268`, `useProjectBatchExportWorkflow.ts`, `retainProjectBatchResult.ts`, `localSpatialReview.ts`.
- **G, models and labels**: `detailModel.ts`, `browserModel.ts`, `syncModel.ts:143`, `projectTriageReview.ts`, `projectMethodNeedCheckModel.ts`, `projectAutomationModel.ts`, `productListMatch.ts:746`, `projectImportUpgradeMatch.ts:266`, `:278`, plus duplicates (`projectDuplicateScan.ts`, `duplicateRemoval.ts`).
- **H, other desktop folder entry points**: editor "Open folder" (`useDocumentIO.ts:3753`, `:3885`), project "Add folder…" (`ProjectDetail.tsx:1885`), drops (`ProjectsSection.tsx:589`, `ProjectDetail.tsx:1946`, `CanvasView.tsx:9713`). Drops of a folder from Finder keep handles unless the shell adds a drop grant (contract change; separate).
- **I**: `folders.entries` could report `skippedDirectoriesAtMaxDepth` so desktop scans show the same depth notice as web (contract change; desk-folderwrite owner).
- **J**: `forget` the grant when the last project using it is deleted, not when it is archived. Grants are capped at 256.
