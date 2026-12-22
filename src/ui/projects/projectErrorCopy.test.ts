import { expect, it } from 'vitest';

import { ProjectFromNewerVersionError } from '@/lib/library/libraryDb';
import { PROJECT_LINKED_COPY, projectLinkedFailureMessage } from './projectLinkedCopy';

it('names a project from a newer version as unreadable instead of asking for another try', () => {
  // Trying again cannot work here, and a reload would drop the edit, so the real refusal must be recognised.
  expect(projectLinkedFailureMessage(new ProjectFromNewerVersionError())).toBe(PROJECT_LINKED_COPY.unreadableProject);
});
