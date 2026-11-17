import { expect, it } from 'vitest';
import { askTriageProjectForDocument, rememberAskTriageProject } from './askProjectTriageContext';

it('binds the grid project across an existing unrelated photo and retires it on a photo change or fresh grid entry', () => {
  rememberAskTriageProject('grid-project', 'unrelated-open-photo');
  expect(askTriageProjectForDocument('unrelated-open-photo')).toBe('grid-project');
  expect(askTriageProjectForDocument('another-photo')).toBeNull();
  rememberAskTriageProject('next-project', null);
  expect(askTriageProjectForDocument(null)).toBe('next-project');
  rememberAskTriageProject(null, null);
  expect(askTriageProjectForDocument(null)).toBeNull();
});
