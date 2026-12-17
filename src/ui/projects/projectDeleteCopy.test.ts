import { expect, it } from 'vitest';
import { projectDeleteConfirmationBody } from './projectDeleteCopy';
it('explains recovery from Recently deleted without implying an automatic purge', () => {
  const body = projectDeleteConfirmationBody({ name: 'Campaign', documents: [] });
  expect(body).toContain('Recently deleted');
  expect(body).toContain('You can restore it from Recently deleted.');
  expect(body).not.toContain('30 days');
});
