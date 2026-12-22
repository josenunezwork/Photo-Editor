import { projectPhotoRemoveRejectsBody } from './projectPhotoQueryCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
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
    { label: 'Its 2 photos, edits, saved versions, notes and saved looks', value: 'Deleted', tone: 'danger' },
    { label: 'This cannot be undone', tone: 'warn' },
    { label: 'Photo files and exports on your computer', value: 'Untouched', tone: 'success' },
    { label: 'Other projects and Cloud backups', value: 'Untouched', tone: 'success' },
  ]);
  expect(PROJECT_PERMANENT_DELETE_FACTS(0)[0]?.label).toBe('The project, its notes and saved looks');
});
it('says every photo removal deletes the stored copy too, and cannot be undone', () => {
  const local = { name: 'Campaign' };
  expect(photoRemovalConsequence(local)).toBe('Any copy this project stores is deleted, with the edits and saved versions. This can’t be undone. Photo files and exports on your computer are not deleted.');
  expect(projectPhotoRemoveRejectsBody(local, 3)).toBe(`Remove all 3 rejected photos from “Campaign”, including those hidden by filters? ${photoRemovalConsequence(local)}`);
});
it('says a backed-up project loses the photos from Cloud at its next backup, in every removal sentence', () => {
  const sync = { enabled: true, syncedAt: 1, remoteRev: 1, lastError: null, replacedRemoteAt: null };
  const backedUp = { name: 'Campaign', sync };
  const cloud = 'The next Cloud backup makes the same removal in your account.';
  for (const body of [COPY.removeOneBody('Hero', backedUp), COPY.removeBody(2, backedUp), projectPhotoRemoveRejectsBody(backedUp, 2)]) {
    expect(body).toContain(cloud);
  }
  expect(photoRemovalConsequence({ ...backedUp, sync: { ...sync, enabled: false } })).not.toContain(cloud);
});
