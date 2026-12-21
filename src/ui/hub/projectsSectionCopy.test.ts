import { expect, it } from 'vitest';
import { PROJECTS_SECTION_COPY as COPY } from './projectsSectionCopy';

it('calls what a project is made from "photos" when importing a folder', () => {
  expect(COPY.importFolderHint(200)).toBe('Create a project from up to 200 photos in a folder');
  expect(COPY.importFolderEmpty).toBe('No supported photos were found in that folder.');
});
