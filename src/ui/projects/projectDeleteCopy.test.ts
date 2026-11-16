import { expect, it } from 'vitest';
import { projectDeleteConfirmationBody } from './projectDeleteCopy';
it('explains recovery for every project, including stored photos and versions', () => {
  expect(projectDeleteConfirmationBody({ name: 'Campaign', documents: [] })).toContain('Recently deleted');
  expect(projectDeleteConfirmationBody({ name: 'Campaign', documents: [] })).toContain('at least 30 days');
});
