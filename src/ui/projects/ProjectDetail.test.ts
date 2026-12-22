import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  EMPTY_PROJECT_PRIMARY_MESSAGE,
  EMPTY_PROJECT_SECONDARY_MESSAGE,
  PROJECT_BRIEF_CONSENT_COPY,
  PROJECT_FILE_INPUT_ACCEPT,
  rememberHubSnapshotOpenLink,
} from './ProjectDetail';
import { PROJECT_DETAIL_COPY, projectVersionDescription } from './projectDetailCopy';
import { PROJECT_HEADER_PRIMARY } from './projectToolbarStyles';

const PROJECT_DETAIL_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/projects/ProjectDetail.tsx'),
  'utf8',
);
const PROJECT_GRID_TILE_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/projects/ProjectGridTile.tsx'),
  'utf8',
);
const PROJECT_VERSION_RESTORE_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/projects/ProjectVersionRestoreDialog.tsx'),
  'utf8',
);
const PROJECT_BRIEF_LAZY_ENTRY_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/projects/agentProjectBriefEditorLazyEntry.ts'),
  'utf8',
);
const PROJECT_CONTEXT_LAZY_ENTRY_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/ui/projects/projectContextReturnMountLazyEntry.ts'),
  'utf8',
);
const PROJECT_CONTEXT_HANDOFF_SOURCE = readFileSync(
  resolve(process.cwd(), 'src/lib/shell/projectContextHandoff.ts'),
  'utf8',
);

describe('ProjectDetail empty-state and culling affordances', () => {
  it('describes project context without offering a run handoff', () => {
    expect(PROJECT_BRIEF_CONSENT_COPY).toBe(
      PROJECT_DETAIL_COPY.projectBriefStorage,
    );
  });

  it('keeps the capital-A editor behind the measured two-stage Agent lazy boundary', () => {
    // GR1 moved the loader from the domain handoff module to a UI-owned lazy entry. The boundary
    // this test protects is unchanged and asserted at the same strength — Project Detail still
    // reaches the editor through exactly one intermediate module, never a static import — and it
    // now additionally pins that the domain module no longer loads presentation at all.
    expect(PROJECT_DETAIL_SOURCE).toContain(
      "import('@/ui/projects/agentProjectBriefEditorLazyEntry')",
    );
    expect(PROJECT_DETAIL_SOURCE).toContain(
      ').loadAgentProjectBriefEditorV1()',
    );
    expect(PROJECT_DETAIL_SOURCE).toContain('<AgentProjectBriefEditor');
    expect(PROJECT_DETAIL_SOURCE).toContain('{briefOpen ? (');
    expect(PROJECT_DETAIL_SOURCE).toContain('setBriefOpen(false);');
    expect(PROJECT_DETAIL_SOURCE).toContain('<Suspense');
    expect(PROJECT_DETAIL_SOURCE).toContain('const AgentProjectBriefEditor = retryableSurface(');
    expect(PROJECT_DETAIL_SOURCE).not.toContain('AgentProjectBriefLoadFailure');
    expect(PROJECT_DETAIL_SOURCE).not.toMatch(
      /import\s+AgentProjectBriefEditor\s+from/u,
    );
    expect(PROJECT_BRIEF_LAZY_ENTRY_SOURCE).toContain(
      "return import('@/ui/automation/agentRun/AgentProjectBriefEditor');",
    );
  });

  it('mounts saved project return only behind an explicit disclosure and the two-stage context handoff boundary', () => {
    // GR1: same move as the brief editor above — the two-stage boundary is unchanged, the loader
    // that performs it is now UI-owned, and the shell contract module no longer loads presentation.
    expect(PROJECT_DETAIL_SOURCE).toContain("import('@/ui/projects/projectContextReturnMountLazyEntry')");
    expect(PROJECT_DETAIL_SOURCE).toContain(').loadProjectContextReturnMountV1()');
    expect(PROJECT_CONTEXT_LAZY_ENTRY_SOURCE).toContain(
      "return import('@/ui/automation/agentRun/creative/partner/context/ProjectContextReturnAdapter')",
    );
    expect(PROJECT_CONTEXT_HANDOFF_SOURCE).not.toMatch(/import\(\s*['"`]@\/ui\//u);
    expect(PROJECT_DETAIL_SOURCE).toContain('{contextOpen ? <section');
    expect(PROJECT_DETAIL_SOURCE).toContain('setContextOpenFor(null);');
    expect(PROJECT_DETAIL_SOURCE).toContain('<ProjectContextReturnMount key={project.id} project={project} onNavigateToAsk={() => useEditorStore.getState().leaveHubForAsk()} />');
    expect(PROJECT_DETAIL_SOURCE).not.toMatch(/import\s+.*ProjectContextReturnAdapter.*from/u);
  });

  it('keeps Add Photos and the drop target available throughout the project', () => {
    expect(EMPTY_PROJECT_PRIMARY_MESSAGE).toBe(PROJECT_DETAIL_COPY.emptyDropTitle);
    expect(PROJECT_DETAIL_SOURCE).toContain('void handleAddFiles();');
    expect(PROJECT_DETAIL_SOURCE).toContain('FIRST_RUN_EMPTY_COPY.addPhotos');
    expect(PROJECT_DETAIL_SOURCE).toContain('data-project-add-photos="true"');
    expect(EMPTY_PROJECT_SECONDARY_MESSAGE).toBe(PROJECT_DETAIL_COPY.emptyDropBody);
  });

  it('carries no accessible name on a host ARIA forbids one on', () => {
    // ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where aria-label is
    // PROHIBITED and Chromium discards it. jsdom does not implement the
    // prohibition and Playwright's getByLabel matches the attribute, so every
    // rendered assertion passes on markup the browser drops — the source is the
    // only place this can be checked.
    const ROLELESS = /<(?:div|span|p|pre)\b(?![^>]*\brole=)[^>]*\saria-label(?:ledby)?=/gu;
    expect(PROJECT_DETAIL_SOURCE.match(ROLELESS)).toBeNull();

    // The two badges the sweep touched: the flag badge keeps its visible word (the
    // flag toggle already names the state), and the rating badge's curated
    // sentence moves to an sr-only sibling, where text content is always exposed.
    expect(PROJECT_GRID_TILE_SOURCE.match(ROLELESS)).toBeNull();
    expect(PROJECT_GRID_TILE_SOURCE).toContain('<span className="sr-only">{ratingLabel(ref)}</span>');
    expect(PROJECT_GRID_TILE_SOURCE).toContain('<span aria-hidden="true">{rating}★</span>');
    // The storage meter is a tab stop, so it needs a role that may hold a name.
    expect(PROJECT_DETAIL_SOURCE).toMatch(/data-project-storage-meter="true"\s*\n\s*role="group"/u);
  });

  it('keeps the pinned need-you heading for screen readers only, since the band already says the count', () => {
    expect(PROJECT_DETAIL_SOURCE).toMatch(/<h2 className="sr-only [^"]*" data-project-result-pinned-heading="true">/u);
  });

  it('says a folder scan stopped at its cap, on both the picker and the drop path', () => {
    // The walk never enumerates the files past the cap, so bulkIngest's summary
    // cannot count them even as skipped; this note is the only place the user
    // can learn the folder was larger than the import.
    const notices = PROJECT_DETAIL_SOURCE.match(/folderScanLimitNotice\('ingest', PROJECT_FOLDER_SCAN_MAX_FILES\)/g) ?? [];
    expect(notices).toHaveLength(2);
    expect(PROJECT_DETAIL_SOURCE.match(/folderScanWasTruncated\(entries.length, PROJECT_FOLDER_SCAN_MAX_FILES\)/g)).toHaveLength(2);
    // Both scan sites read the shared caps rather than repeating the literals
    // the tooltips must agree with.
    expect(PROJECT_DETAIL_SOURCE).not.toMatch(/maxFiles:\s*200/u);
    expect(PROJECT_DETAIL_SOURCE).not.toMatch(/maxDepth:\s*2\b/u);
    expect(PROJECT_DETAIL_SOURCE.match(/maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES/g)).toHaveLength(2);
    expect(PROJECT_DETAIL_SOURCE.match(/maxDepth: PROJECT_DIRECTORY_SCAN_MAX_DEPTH/gu)).toHaveLength(2);
    expect(PROJECT_DETAIL_SOURCE.match(/scanOpenableFilesInDirectory\(/gu)).toHaveLength(2);
    expect(PROJECT_DETAIL_SOURCE.match(/folderScanDepthNotice\(skippedDirectoriesAtMaxDepth, PROJECT_DIRECTORY_SCAN_MAX_DEPTH\)/gu)).toHaveLength(2);
    // The tooltip is derived, so it cannot promise "every image" again.
    expect(PROJECT_DETAIL_SOURCE).toMatch(/\{canPickFolder \? \(\s*<Tooltip content=\{ingestBusy \? PROJECT_DETAIL_COPY\.addFolderIngestBusy : addFolderTooltip\(\)\}/u);
    expect(PROJECT_DETAIL_SOURCE).not.toContain('Add every image in a folder');
  });

  it('clears a filter that would hide a search-jumped tile before scrolling to it', () => {
    // The hub sets the flash id without changing `project.id`, so nothing else
    // can re-run the per-project filter reset; without this the querySelector
    // matches nothing and both the scroll and the flash are silent no-ops.
    expect(PROJECT_DETAIL_SOURCE).toContain(
      'projectPhotoHitNeedsReset(project.documents, photoQuery.query, searchHitRefId, photoResolvedStates, leftAloneIds, changedPhotoIds)',
    );
    expect(PROJECT_DETAIL_SOURCE).toContain('window.requestAnimationFrame(scrollToHit)');
    expect(PROJECT_DETAIL_SOURCE).toContain('window.cancelAnimationFrame(frame)');
    // A mounted hit keeps the same selector and scroll options with no deferral;
    // a hit outside the grid's mounted rows is scrolled to through the grid.
    expect(PROJECT_DETAIL_SOURCE).toContain('if (tile) tile.scrollIntoView({ block: \'center\' });');
    expect(PROJECT_DETAIL_SOURCE).toContain('else grid.revealPhoto(searchHitRefId, \'center\');');
  });

  it('hands Cull the documents the grid is showing, in the grid’s order', () => {
    // The lightbox is propless: it reads its set off the store request, so the
    // only place the visible order can be captured is this call. Passing
    // `project.documents` here reopens the "walk the whole project backwards"
    // defect, and no rendered assertion can see the difference once the store
    // is seeded by hand.
    expect(PROJECT_DETAIL_SOURCE).toMatch(
      /const ordered = grid\.scope\.groupByProduct && groupedOrderRef\.current\?\.length === visibleDocuments\.length\s*\? groupedOrderRef\.current : visibleDocuments;/u,
    );
    expect(PROJECT_DETAIL_SOURCE).toContain('openCull(project.id, 0, ordered.map(ref => ref.id), true);');
    expect(PROJECT_DETAIL_SOURCE).not.toContain('openCull(project.id, 0)');
    // The button is gated on the visible set too: culling an empty filtered grid
    // would open an overlay that immediately closes itself.
    expect(PROJECT_DETAIL_SOURCE).toContain('{visibleDocuments.length > 0 ? (');
    expect(PROJECT_DETAIL_SOURCE).toContain('photoQueryCullTooltip(photoQuery.query, visibleDocuments.length, photosOnly)');
    // With a filter on the button's visible text and its accessible name both say how many it will cull.
    expect(PROJECT_DETAIL_SOURCE).toContain('const cullLabel = cullFilterOn ? PROJECT_DETAIL_COPY.cullShown(visibleDocuments.length) : \'Cull\';');
    expect(PROJECT_DETAIL_SOURCE).toContain('aria-label={refusedProjectControlName(cullFilterOn ? cullLabel : PROJECT_DETAIL_COPY.cullName(photosOnly), keepingDrafts ? PROJECT_BUSY_REFUSAL : null)}');
  });

  it('counts edits only for the exact project/ref link of the live document', () => {
    expect(PROJECT_DETAIL_SOURCE).toContain('getProjectDocumentLink(activeDocument.id)');
    expect(PROJECT_DETAIL_SOURCE).toContain('activeLink?.projectId === project.id && activeLink.refId === ref.id');
    expect(PROJECT_DETAIL_SOURCE).not.toContain('activeDocument.name.trim() === ref.title');
  });

  it('names the exact current tab before it starts a Library capture', () => {
    expect(PROJECT_DETAIL_SOURCE).toContain('state.activeTabId === null ? null : state.tabs.find((tab) => tab.id === state.activeTabId)?.title ?? null');
    expect(PROJECT_DETAIL_SOURCE).toContain('PROJECT_DETAIL_COPY.addCurrentLabel(activeDocumentName)');
    expect(PROJECT_DETAIL_SOURCE).toContain('await addCurrentDocument({ projectId, document, actions: canvasActions, addDocumentToProject, fidelity });');
    expect(PROJECT_DETAIL_SOURCE).toContain('await captureCurrentSnapshot(\'editable\', request.document, request.projectId, project.name, actions);');
  });

  it('reports a rejected color write with the affected project name', () => {
    // One handler serves every choice in Project options › Color Label, No color included.
    // The toast's Undo reports a failure the same way; ProjectDetail.colorToast.test.tsx drives the handler itself.
    expect(PROJECT_DETAIL_SOURCE).toContain("const colorFailed = () => actions?.showToast(PROJECT_DETAIL_COPY.colorSaveFailed(name), 'error');");
    expect(PROJECT_DETAIL_SOURCE).toContain('setProjectColor(projectId, colorTag).then(() => {');
    expect(PROJECT_DETAIL_SOURCE).toContain('}).catch(colorFailed);');
    expect(PROJECT_DETAIL_SOURCE).toContain('setProjectColor(projectId, previous).catch(colorFailed);');
  });

  it('keeps the project automation action at 44px on a coarse pointer, enabled or refused', () => {
    // The header's one primary takes the shared 28px header look, whose coarse-pointer clause
    // keeps a 44px target on a tablet at any viewport width. One button serves both states (a
    // refused launch is `aria-disabled`, not a twin element), so the clause covers the refusal too.
    expect(PROJECT_HEADER_PRIMARY).toContain('[@media(pointer:coarse)]:min-h-11');
    // Looks… is filled only while the band offers no step of its own: a band button, filled or not, is the next step.
    expect(PROJECT_DETAIL_SOURCE).toContain('const headerLooksFilled = !bandFillsPrimary && catalogueHeaderLooksFills(stageModel);');
    expect(PROJECT_DETAIL_SOURCE).toMatch(/className=\{headerLooksFilled \? HEADER_PRIMARY : HEADER_SECONDARY\}\s+data-project-methods-open="true"/u);
    // One filled primary: the band's export owns it, and the header's Export Photos… leaves while the band offers one.
    expect(PROJECT_DETAIL_SOURCE).toMatch(/hasPhotos && !bandOffersExport && titleRow\.layout !== 'folded' \? \(\s+<Tooltip content=\{exportPhotosRefusal\}[^>]*>\s+<button\s+aria-disabled=\{exportPhotosRefusal !== null \|\| undefined\}\s+aria-label=\{refusedProjectControlName\(PROJECT_DETAIL_COPY\.exportPhotos, exportPhotosRefusal\)\}\s+className=\{HEADER_SECONDARY\}\s+data-project-export-photos/u);
    expect(PROJECT_DETAIL_SOURCE).toContain("key: 'export-photos'");
    expect(PROJECT_DETAIL_SOURCE).toMatch(/aria-disabled=\{methodsRefusal !== null/u);
    expect(PROJECT_DETAIL_SOURCE).not.toMatch(/ sm:h-[89]"/u);
  });

  it('links both snapshots and linked files only after their tabs publish', () => {
    const links: Array<{ documentId: string; projectId: string; refId: string }> = [];
    const remember = (documentId: string, link: { projectId: string; refId: string }) => links.push({ documentId, ...link });
    const snapshot = { id: 'snapshot-ref', source: { kind: 'snapshot', tileDocumentId: 'tile-1' } } as unknown as LibraryDocumentRef;
    const handle = { id: 'handle-ref', source: { kind: 'handle' } } as unknown as LibraryDocumentRef;

    rememberHubSnapshotOpenLink('project-1', snapshot, 'editor-document-1', remember);
    rememberHubSnapshotOpenLink('project-1', snapshot, undefined, remember);
    rememberHubSnapshotOpenLink('project-1', handle, 'editor-document-2', remember);

    expect(links).toMatchObject([
      { documentId: 'editor-document-1', projectId: 'project-1', refId: 'snapshot-ref', head: { tileDocumentId: 'tile-1', revisionAtAdd: null } },
      { documentId: 'editor-document-2', projectId: 'project-1', refId: 'handle-ref', head: { tileDocumentId: null, revisionAtAdd: null } },
    ]);
  });

  it('only records linked-file opens after the canvas reports a published tab', () => {
    const linkedOpen = PROJECT_DETAIL_SOURCE.slice(
      PROJECT_DETAIL_SOURCE.indexOf('const handleOpenDocument'),
      PROJECT_DETAIL_SOURCE.indexOf('const handleOpenVersionCopy'),
    );
    expect(linkedOpen).toContain('const opened = await actions.openFileByMode(file, \'open\', { preserveHubOnOpen: true, interactiveOpenFromHub: true }, linkedFileHandle(activeRef.source));');
    expect(linkedOpen).toContain('if (!opened.opened) {');
    expect(linkedOpen).toContain('if (!guarded.opened) {');
    expect(linkedOpen.indexOf('if (!opened.opened) {')).toBeLessThan(linkedOpen.indexOf('void touchProjectOpened'));
    expect(linkedOpen.indexOf('if (!guarded.opened) {')).toBeLessThan(linkedOpen.indexOf('void touchProjectOpened'));
  });

  it('offers Stop in the status band while an import owner is preparing or adding', () => {
    // The import's progress and Stop live in the one status band (catalogue-flow/CatalogueBand), which carries
    // data-ingest-stop on its primary and the project button recipe's coarse-pointer floor.
    expect(PROJECT_DETAIL_SOURCE).toContain('onStopImport: stopIngest,');
    expect(PROJECT_DETAIL_SOURCE).toContain('importing: ingestPhase ? {');
    expect(PROJECT_DETAIL_SOURCE).toContain('owner.controller.abort()');
    expect(PROJECT_DETAIL_SOURCE).toContain('signal: owner.controller.signal');
  });

  it('routes notes edits and failure feedback through the retained draft session', () => {
    expect(PROJECT_DETAIL_SOURCE).toContain('editProjectNotesDraft(project.id, clamped, setProjectNotes, reportNotesFailure);');
    expect(PROJECT_DETAIL_SOURCE).toContain('flushProjectNotesDraft(project.id)');
    expect(PROJECT_DETAIL_SOURCE).toContain('retryProjectNotesDraft(project.id, setProjectNotes, reportNotesFailure);');
    expect(PROJECT_DETAIL_SOURCE).toContain('actions?.showToast(PROJECT_DETAIL_COPY.notesSaveFailedToast, \'error\');');
  });

  it('distinguishes saved versions with captured position and title even when their times coincide', () => {
    const savedAt = Date.UTC(2026, 8, 26, 12, 30, 15);
    const first = projectVersionDescription({ savedAt, title: 'Before retouch' }, 1, 2);
    const second = projectVersionDescription({ savedAt, title: 'After retouch' }, 2, 2);
    expect(first).toContain('Version 1 of 2 · “Before retouch”');
    expect(second).toContain('Version 2 of 2 · “After retouch”');
    expect(first).not.toBe(second);
    expect(PROJECT_DETAIL_COPY.restoreVersionBody(first, 'Portrait')).toContain(first);
    expect(projectVersionDescription({ savedAt: Number.NaN, title: '' }, 1, 1)).toBe('Version 1 of 1 · —');

    expect(PROJECT_DETAIL_SOURCE).toContain('ref: { id: ref.id, title: ref.title }, version: { id: version.id }, description');
    expect(PROJECT_DETAIL_SOURCE).toContain('setRestoreTarget(target);');
    expect(PROJECT_DETAIL_SOURCE).toContain('<ProjectVersionRestoreDialog target={restoreTarget} restore={confirmRestoreVersion}');
    expect(PROJECT_VERSION_RESTORE_SOURCE).toContain('COPY.restoreVersionBody(target.description, target.ref.title)');
    expect(PROJECT_DETAIL_SOURCE).toContain('const result = await restoreDocumentVersion(projectId, target.ref.id, target.version.id, visit.expected, mayRestore);');
  });

  it('routes rename drafts and unconfirmed outcomes through the owned workflow', () => {
    expect(PROJECT_DETAIL_SOURCE).toContain("useProjectRenameWorkflow('detail', project.id, project.name)");
    expect(PROJECT_DETAIL_SOURCE).toContain('rename.changeName(project.id, project.name, event.currentTarget.value)');
    expect(PROJECT_DETAIL_SOURCE).toContain('rename.submit()');
    expect(PROJECT_DETAIL_SOURCE).toContain('rename.cancelDraft()');
    expect(PROJECT_DETAIL_SOURCE).toContain('readOnly={rename.readOnly}');
    expect(PROJECT_DETAIL_SOURCE).toContain('value={rename.view?.name ?? project.name}');
    expect(PROJECT_DETAIL_SOURCE).toContain('<ProjectRenameOutcome id="project-detail-rename-outcome" returnFocusRef={detailTitleRef} titleShowsName workflow={rename} />');
  });

  it('moves local projects to trash without deleting their Cloud backup', () => {
    const confirmation = PROJECT_DETAIL_SOURCE.slice(PROJECT_DETAIL_SOURCE.indexOf('  const confirmDelete ='), PROJECT_DETAIL_SOURCE.indexOf('  const confirmRemoveDocument ='));
    expect(confirmation).toContain('await deleteProject(project.id)');
    expect(confirmation).not.toContain('deleteLocalAndCloudProject');
    expect(PROJECT_DETAIL_SOURCE).not.toContain('data-project-delete-cloud');
  });

  it('calls the Ask instructions block Instructions for Ask with None yet when empty', () => {
    expect(PROJECT_DETAIL_SOURCE).toContain('Instructions for Ask');
    expect(PROJECT_DETAIL_COPY.instructionsStatus).toEqual({ set: 'Set', decisionsOnly: 'Decisions only', none: 'None yet' });
    expect(PROJECT_DETAIL_SOURCE).toContain('PROJECT_DETAIL_COPY.instructionsStatus.none');
    expect(PROJECT_DETAIL_SOURCE).not.toContain('Brief set');
  });

  it('gives the Instructions for Ask and Notes toggles the same 36 px height', () => {
    for (const toggle of ['data-project-brief-toggle', 'data-project-notes-toggle']) {
      const open = PROJECT_DETAIL_SOURCE.lastIndexOf('<button', PROJECT_DETAIL_SOURCE.indexOf(toggle));
      const head = PROJECT_DETAIL_SOURCE.slice(open, PROJECT_DETAIL_SOURCE.indexOf(toggle));
      expect(head, toggle).toContain('min-h-9');
      expect(head, toggle).not.toContain('min-h-11');
    }
    expect(PROJECT_DETAIL_SOURCE).not.toContain('Standing Project Brief');
  });

  it('sets Instructions for Ask, Notes and Versions in the one section heading', () => {
    expect(PROJECT_DETAIL_SOURCE).toContain('<span className={`min-w-0 flex-1 ${SECTION_HEADING}`}>\n            Instructions for Ask');
    expect(PROJECT_DETAIL_SOURCE).toContain('<span className={`min-w-0 flex-1 ${SECTION_HEADING}`}>Notes</span>');
    expect(PROJECT_DETAIL_SOURCE).toMatch(/\$\{SECTION_HEADING\}`\}>\s*<History[^>]*\/>\s*Versions/);
  });

  it('keeps the Notes and Instructions rows flat: no fill on the header buttons, and a filled line only when a save failed', () => {
    for (const toggle of ['data-project-brief-toggle', 'data-project-notes-toggle']) {
      const open = PROJECT_DETAIL_SOURCE.lastIndexOf('<button', PROJECT_DETAIL_SOURCE.indexOf(toggle));
      const head = PROJECT_DETAIL_SOURCE.slice(open, PROJECT_DETAIL_SOURCE.indexOf(toggle));
      expect(head, toggle).not.toMatch(/(^|\s)bg-control-fill(\s|")/);
      expect(head, toggle).toContain('hover:bg-control-fill-hover');
    }
    expect(PROJECT_DETAIL_SOURCE).toMatch(/\{notesSession\?\.status === 'failed' \? \(\s*<div\s+aria-live="polite"\s+className="[^"]*rounded bg-danger-surface px-2\.5 py-2/);
    expect(PROJECT_DETAIL_SOURCE).not.toContain("'bg-danger-surface' : 'bg-panel'");
  });

  it('includes HEIC/HEIF extensions in the Add Photos fallback file picker accept list', () => {
    const accepted = PROJECT_FILE_INPUT_ACCEPT.split(',');
    expect(accepted).toContain('.heic');
    expect(accepted).toContain('.heif');
    expect(accepted).toContain('.hif');
  });
});
