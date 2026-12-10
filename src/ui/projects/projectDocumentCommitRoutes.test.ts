import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

it.each([
  ['editor Save', 'ui/projects/saveLinkedProjectDocument.ts', /await saveProjectEdit\(/],
  ['photo details', 'ui/projects/ProjectEditDialogs.tsx', /await saveProjectEdit\(/],
  ['conflict Save as New Version', 'ui/projects/ProjectPhotoConflictNotice.tsx', /await saveProjectEdit\(.*expectedHead: head/],
  ['Ask Save to Project', 'ui/automation/agentRun/creative/partner/host/AskProjectSave.tsx', /await saveProjectEdit\(/],
  // Ask set Keep saves inside the open-photo write lock; withProjectPhotoWrite returns run(), so the outer await awaits the save.
  ['Ask set Keep', 'ui/automation/agentRun/creative/partner/useAskSetController.ts', /await withProjectPhotoWrite\([^\n]*\n\s*\(\) => saveProjectEdit\([^\n]*\{ assertMaySave: current \}\)\)/],
  ['Ask set Undo', 'ui/automation/agentRun/creative/partner/useAskSetController.ts', /recordProjectDocumentCommit\(restoredDocument, result\.project, ref, 'restore'\)/],
  ['Ask set sheet', 'ui/automation/agentRun/creative/partner/AskSetSheet.tsx', /await saveProjectEdit\(/],
  ['batch result retention', 'ui/projects/retainProjectBatchResult.ts', /await saveProjectEdit\(/],
  ['Add Current', 'ui/projects/addCurrentDocument.ts', /recordProjectDocumentCommit\(document, committedProject, committedRef\)/],
  ['Pro Save Version on an imported photo', 'ui/projects/useProjectVersionSaveWorkflow.ts', /await saveProjectEdit\(/],
  ['Pro Save Version with a capacity choice', 'ui/projects/useProjectVersionSaveWorkflow.ts', /recordProjectDocumentCommit\(document, result\.project, ref\)/],
  ['look Keep and Undo', 'ui/projects/project-methods-lazy/projectMethodKeepHost.ts', /recordProjectDocumentCommit\(document, project, ref, kind\)/],
  ['automation save-version', 'ui/automation/shared/automationProjectManagement.ts', /recordProjectDocumentCommit\(document, result\.project, installed\)/],
  ['shared save writer', 'ui/projects/saveProjectEdit.ts', /recordProjectDocumentCommit\(document, result\.project, installed\)/],
])('%s reaches the shared receipt publisher', (_route, path, publisher) => {
  expect(readFileSync(new URL('../../' + path, import.meta.url), 'utf8')).toMatch(publisher);
});

it('classifies each direct project head writer reachable from the editor', () => {
  const sourceRoot = new URL('../../', import.meta.url);
  const directHeadWriter = /\b(?:mutateProjectTileReferences|pushDocumentVersion(?:IfCapacity|ModeV1)?)\(/;
  const writers = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter(path => /^(?:ui|automationRuntime|lib\/automation\/project)\//.test(path)
      && /\.tsx?$/.test(path) && !path.includes('.test.'))
    .filter(path => directHeadWriter.test(readFileSync(new URL(path, sourceRoot), 'utf8')))
    .sort();
  expect(writers).toEqual([
    // The rollout coordinator commits its isolated transient capture.
    'automationRuntime/AutomationJobCoordinatorProvider.tsx',
    'lib/automation/project/jobs/projectMethodLibrary.ts',
    'ui/automation/agentRun/creative/partner/useAskSetController.ts',
    'ui/automation/shared/automationProjectManagement.ts',
    'ui/projects/saveProjectEdit.ts',
    'ui/projects/useProjectVersionSaveWorkflow.ts',
  ]);
});
