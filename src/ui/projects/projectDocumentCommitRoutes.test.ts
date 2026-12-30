import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { expect, it } from 'vitest';

// The Ask set controller's source files, relative to `src/`. Moving code out of the controller adds the new file
// here, so its Keep and Undo writes cannot leave these checks' sight by changing file. Every `useAskSet*` source file
// in the folder, `useDeferredAskSet` and every file under `scope/` must be listed, with the `useRealUnmount` hook the
// controller's teardown runs through; a file with another name is listed by hand when code moves into it.
const ASK_SET_FOLDER = 'ui/automation/agentRun/creative/partner';
const ASK_SET_SOURCE_FILES = [
  'useAskSetController.ts', 'useAskSetScope.ts', 'useDeferredAskSet.tsx', 'scope/askScopeFacts.ts', 'scope/askSetScope.ts',
  'askSetTypes.ts', 'askSetTilePure.ts',
  'useAskSetSession.ts',
  'useAskSetFollowUps.ts',
  'useAskSetOwnWish.ts',
  'useAskSetInspection.ts',
  'useAskSetKeepUndo.ts',
  'useAskSetPreparation.ts',
  'useAskSetReviewLeave.ts',
  'useAskSetEngine.ts',
  'useAskSetTiles.ts',
  'host/useAskSetFixIngress.ts',
  '../../../../hooks/useRealUnmount.ts',
];
/** Stands in for a path in the table below: the pattern must match inside one of the Ask set source files. */
const ASK_SET_SOURCES = 'the Ask set controller source files';

function askSetSourcePaths(): string[] {
  const unlisted = readdirSync(new URL(`../../${ASK_SET_FOLDER}/`, import.meta.url), { recursive: true, encoding: 'utf8' })
    .filter(path => /^(?:(?:.*\/)?useAskSet\w*|useDeferredAskSet|scope\/[^/]+)\.tsx?$/.test(path) && !path.includes('.test.') && !ASK_SET_SOURCE_FILES.includes(path));
  expect(unlisted, 'set source files missing from ASK_SET_SOURCE_FILES').toEqual([]);
  return ASK_SET_SOURCE_FILES.map(file => posix.normalize(`${ASK_SET_FOLDER}/${file}`));
}

it.each([
  ['editor Save', 'ui/projects/saveLinkedProjectDocument.ts', /await saveProjectEdit\(/],
  ['photo details', 'ui/projects/ProjectEditDialogs.tsx', /await saveProjectEdit\(/],
  ['conflict Save as New Version', 'ui/projects/ProjectPhotoConflictNotice.tsx', /await saveProjectEdit\(.*expectedHead: head/],
  ['Ask Save to Project', 'ui/automation/agentRun/creative/partner/host/AskProjectSave.tsx', /await saveProjectEdit\(/],
  // Ask set Keep saves inside the open-photo write lock; withProjectPhotoWrite returns run(), so the outer await awaits the save.
  ['Ask set Keep', ASK_SET_SOURCES, /await withProjectPhotoWrite\([^\n]*\n\s*\(\) => saveProjectEdit\([^\n]*\{ assertMaySave: current \}\)\)/],
  ['Ask set Undo', ASK_SET_SOURCES, /recordProjectDocumentCommit\(restoredDocument, result\.project, ref, 'restore'\)/],
  ['Ask set sheet', 'ui/automation/agentRun/creative/partner/AskSetSheet.tsx', /await saveProjectEdit\(/],
  ['batch result retention', 'ui/projects/retainProjectBatchResult.ts', /await saveProjectEdit\(/],
  ['Add Current', 'ui/projects/addCurrentDocument.ts', /recordProjectDocumentCommit\(document, committedProject, committedRef\)/],
  ['Pro Save Version on an imported photo', 'ui/projects/useProjectVersionSaveWorkflow.ts', /await saveProjectEdit\(/],
  ['Pro Save Version with a capacity choice', 'ui/projects/useProjectVersionSaveWorkflow.ts', /recordProjectDocumentCommit\(document, result\.project, ref\)/],
  ['look Keep and Undo', 'ui/projects/project-methods-lazy/projectMethodKeepHost.ts', /recordProjectDocumentCommit\(document, project, ref, kind\)/],
  ['Give This Edit', 'ui/projects/give-edit-lazy/giveEdit.ts', /return await saveProjectEdit\(/],
  ['Give This Edit Undo', 'ui/projects/give-edit-lazy/giveEdit.ts', /recordProjectDocumentCommit\(document, project, ref, 'restore'\)/],
  ['automation save-version', 'ui/automation/shared/automationProjectManagement.ts', /recordProjectDocumentCommit\(document, result\.project, installed\)/],
  ['shared save writer', 'ui/projects/saveProjectEdit.ts', /recordProjectDocumentCommit\(document, result\.project, installed\)/],
])('%s reaches the shared receipt publisher', (_route, path, publisher) => {
  const read = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  if (path !== ASK_SET_SOURCES) expect(read(path)).toMatch(publisher);
  // Each file is matched alone, so a pattern that spans lines cannot match across the end of one file and the next.
  else expect(askSetSourcePaths().filter(file => publisher.test(read(file))), String(publisher)).toHaveLength(1);
});

it('classifies each direct project head writer reachable from the editor', () => {
  const sourceRoot = new URL('../../', import.meta.url);
  const directHeadWriter = /\b(?:mutateProjectTileReferences|pushDocumentVersion(?:IfCapacity|ModeV1)?)\(/;
  const writers = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter(path => /^(?:ui|automationRuntime|lib\/automation\/project)\//.test(path)
      && /\.tsx?$/.test(path) && !path.includes('.test.'))
    .filter(path => directHeadWriter.test(readFileSync(new URL(path, sourceRoot), 'utf8')))
    .sort();
  const askSetSources = askSetSourcePaths();
  // The Ask set writes heads from exactly one of its source files, wherever a split of the controller puts it.
  expect(writers.filter(path => askSetSources.includes(path))).toHaveLength(1);
  expect(writers.filter(path => !askSetSources.includes(path))).toEqual([
    // The rollout coordinator commits its isolated transient capture.
    'automationRuntime/AutomationJobCoordinatorProvider.tsx',
    'lib/automation/project/jobs/projectMethodLibrary.ts',
    'ui/automation/shared/automationProjectManagement.ts',
    // A design change replaces all pages of a calendar at once. It saves every linked open page through saveProjectEdit
    // first, closes unchanged stale calendar tabs, and opens the new active page with a fresh link.
    'ui/projects/calendar-lazy/calendarProject.ts',
    // Give This Edit saves through saveProjectEdit; its Undo and Redo put versions back and tell an open photo so.
    'ui/projects/give-edit-lazy/giveEdit.ts',
    // Back to Original puts a stored version, or the linked file, in front. It writes nothing from an open document, so
    // there is no receipt to publish: an open tab keeps its own, and says that the photo changed.
    'ui/projects/photosBackToOriginal.ts',
    // Writes only what tells a linked file from another one (size, date, SHA-256), never a head or a picture.
    'ui/projects/replaced-files-lazy/keepLinkedFileFacts.ts',
    // Answers about a replaced file: under the photo's write lock and only while the head is the one shown. A stored version
    // is put in front as in Back to Original, and an open tab keeps its own receipt and says that the photo changed.
    'ui/projects/replaced-files-lazy/settleReplacedFiles.ts',
    // Bring Back lays a copy from another computer on the project, and only while the project is the one it was compared with.
    // The picture before goes into the photo's versions, and an open tab keeps its own receipt, as in Back to Original.
    'ui/projects/safety-copies-lazy/bringUpToDate.ts',
    'ui/projects/saveProjectEdit.ts',
    // Saves documents made off screen and refuses a photo open in any tab, so no editor document has a receipt to publish.
    'ui/projects/shop-ready-lazy/projectShopReadyRun.ts',
    'ui/projects/useProjectVersionSaveWorkflow.ts',
  ]);
});
