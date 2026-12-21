import { describe, expect, it } from 'vitest';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';
import { START_SECTION_COPY } from './startSectionCopy';

describe('making a project from a folder has one name', () => {
  it('is "Import Folder…" on Start, on the Projects page and in the failure toast', () => {
    expect(START_SECTION_COPY.importFolderAsProject).toBe('Import Folder…');
    expect(PROJECTS_SECTION_COPY.importFolder).toBe('Import Folder…');
    expect(PROJECTS_SECTION_COPY.importFolderPrimary).toBe('Import Folder…');
    expect(START_SECTION_COPY.dropProjectFailed.endsWith('Try again, or use Import Folder…')).toBe(true);
  });

  it('calls the empty-page action "New Project…", like the toolbar, Start and the File menu', () => {
    expect(PROJECTS_SECTION_COPY.createFirstEmpty).toBe(PROJECTS_SECTION_COPY.newProject);
    // It opens a dialog, so it carries the ellipsis everywhere, including browsers without a folder picker.
    expect(PROJECTS_SECTION_COPY.newProject).toBe('New Project…');
    expect(PROJECTS_SECTION_COPY.createFirst).toBe('New Project…');
    expect(START_SECTION_COPY.newProject).toBe('New Project…');
  });
});
