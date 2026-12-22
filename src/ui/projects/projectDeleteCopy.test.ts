import { projectPhotoRemoveRejectsBody } from './projectPhotoQueryCopy';
import { expect, it } from 'vitest';
import { PROJECT_DELETE_FACTS, PROJECT_PERMANENT_DELETE_FACTS, photoRemovalConsequence, projectDeleteConfirmationBody } from './projectDeleteCopy';
it('explains recovery from Recently deleted without implying an automatic purge', () => {
  const body = projectDeleteConfirmationBody({ name: 'Campaign', documents: [] });
  expect(body).toBe('Move “Campaign” to Recently deleted? Its photos, edits and saved versions stay there, and you can restore it, until you delete it permanently. Photo files and exports on your computer and Cloud backups stay where they are.');
  expect(body).not.toContain('30 days');
});
it('lists exactly three rows and says how many photos go', () => {
  expect(PROJECT_DELETE_FACTS(12)).toEqual([
    { label: 'Moves to Recently deleted', value: 'Restorable', tone: 'warn' },
    { label: 'Its 12 photos, edits and saved versions', value: 'Kept until you delete permanently', tone: 'success' },
    { label: 'Photo files and exports on your computer, and Cloud backups', value: 'Untouched', tone: 'success' },
  ]);
  expect(PROJECT_DELETE_FACTS(1)[1]?.label).toBe('Its 1 photo, edits and saved versions');
  expect(PROJECT_DELETE_FACTS(0)[1]?.label).toBe('Its notes');
});
it('says Delete Permanently leaves other projects, exports and Cloud backups alone', () => {
  expect(PROJECT_PERMANENT_DELETE_FACTS(2)).toEqual([
    { label: 'Its 2 photos, edits, saved versions and notes', value: 'Deleted', tone: 'danger' },
    { label: 'This cannot be undone', tone: 'warn' },
    { label: 'Photo files and exports on your computer', value: 'Untouched', tone: 'success' },
    { label: 'Other projects and Cloud backups', value: 'Untouched', tone: 'success' },
  ]);
  expect(PROJECT_PERMANENT_DELETE_FACTS(0)[0]?.label).toBe('The project and its notes');
});
it('says every photo removal takes the edits too, and cannot be undone', () => {
  expect(photoRemovalConsequence(1)).toBe('Its edits and saved versions in this project are deleted too. This can’t be undone. Photo files and exports on your computer are not deleted.');
  expect(photoRemovalConsequence(3)).toMatch(/^Their edits and saved versions in this project are deleted too\. This can’t be undone\./);
  expect(projectPhotoRemoveRejectsBody('Campaign', 3)).toBe(`Remove all 3 rejected photos from “Campaign”, including those hidden by filters? ${photoRemovalConsequence(3)}`);
});
