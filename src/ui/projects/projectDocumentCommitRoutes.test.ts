import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it.each([
  ['editor Save', 'ui/projects/saveLinkedProjectDocument.ts', /await saveProjectEdit\(/],
  ['photo details', 'ui/projects/ProjectEditDialogs.tsx', /await saveProjectEdit\(/],
  ['conflict Save as New Version', 'ui/projects/ProjectPhotoConflictNotice.tsx', /await saveProjectEdit\(.*expectedHead: head/],
  ['Ask Save to Project', 'ui/automation/agentRun/creative/partner/host/AskProjectSave.tsx', /await saveProjectEdit\(/],
  ['Ask set Keep', 'ui/automation/agentRun/creative/partner/useAskSetController.ts', /savedRef = await saveProjectEdit\(/],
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
