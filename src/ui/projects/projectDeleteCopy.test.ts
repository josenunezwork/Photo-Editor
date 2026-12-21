import { expect, it } from 'vitest';
import { PROJECT_DELETE_FACTS, projectDeleteConfirmationBody } from './projectDeleteCopy';
it('explains recovery from Recently deleted without implying an automatic purge', () => {
  const body = projectDeleteConfirmationBody({ name: 'Campaign', documents: [] });
  expect(body).toBe('Move “Campaign” to Recently deleted? You can restore it from there. Original files on disk and Cloud backups stay where they are.');
  expect(body).not.toContain('30 days');
});
it('lists exactly three rows and says how many photos go', () => {
  expect(PROJECT_DELETE_FACTS(12)).toEqual([
    { label: 'Moves to Recently deleted', value: 'Restorable', tone: 'warn' },
    { label: 'Its 12 photos and saved versions', value: 'Kept until you delete permanently', tone: 'success' },
    { label: 'Original files on disk and Cloud backups', value: 'Untouched', tone: 'success' },
  ]);
  expect(PROJECT_DELETE_FACTS(1)[1]?.label).toBe('Its 1 photo and saved versions');
  expect(PROJECT_DELETE_FACTS(0)[1]?.label).toBe('Saved versions');
});
