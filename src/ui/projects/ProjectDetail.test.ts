import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

import {
  AUTOMATE_PROJECT_INGEST_BUSY_REASON,
  canAutomateProject,
  cullControlsVisibilityClass,
  EMPTY_PROJECT_PRIMARY_MESSAGE,
  EMPTY_PROJECT_SECONDARY_MESSAGE,
  PROJECT_AUTOMATION_LAUNCH_ACCESSIBLE_NAME,
  PROJECT_AUTOMATION_LAUNCH_LABEL,
  PROJECT_AUTOMATION_LAUNCH_TOOLTIP,
  rememberHubSnapshotOpenLink,
} from './ProjectDetail';

describe('ProjectDetail empty-state and culling affordances', () => {
  it('keeps project automation unavailable during ingest so its selected subset cannot go stale', () => {
    expect(canAutomateProject(2, false)).toBe(true);
    expect(canAutomateProject(2, true)).toBe(false);
    expect(canAutomateProject(0, false)).toBe(false);
    expect(AUTOMATE_PROJECT_INGEST_BUSY_REASON).toBe(
      'Finish adding files before automating this project.',
    );
  });

  it('labels the project launcher around all available AI and automation lanes', () => {
    expect(PROJECT_AUTOMATION_LAUNCH_LABEL).toBe('AI & Automation');
    expect(PROJECT_AUTOMATION_LAUNCH_ACCESSIBLE_NAME).toBe('Open AI and automation for this project');
    expect(PROJECT_AUTOMATION_LAUNCH_TOOLTIP).toBe('Choose an AI treatment, planning-only project request, local region treatment, or reusable recipe');
  });

  it('leads an empty project with tab-free add and drop options', () => {
    expect(EMPTY_PROJECT_PRIMARY_MESSAGE).toBe(
      'Add Files, Add Folder, or drop supported images here.',
    );
    expect(EMPTY_PROJECT_SECONDARY_MESSAGE).toBe('You can also use Add Current Document.');
  });

  it('keeps unrated cull controls visible on coarse pointers and hover-revealed on fine pointers', () => {
    expect(cullControlsVisibilityClass(null)).toContain('group-hover:opacity-100');
    expect(cullControlsVisibilityClass(null)).toContain('group-focus-within:opacity-100');
    expect(cullControlsVisibilityClass(null)).toContain('[@media(pointer:coarse)]:opacity-100');
    expect(cullControlsVisibilityClass(3)).toBe('');
  });

  it('links a Hub-opened snapshot only after its tab hydrated, never for failed or handle opens', () => {
    const links: Array<{ documentId: string; projectId: string; refId: string }> = [];
    const remember = (documentId: string, link: { projectId: string; refId: string }) => links.push({ documentId, ...link });
    const snapshot = { id: 'snapshot-ref', source: { kind: 'snapshot', tileDocumentId: 'tile-1' } } as unknown as LibraryDocumentRef;
    const handle = { id: 'handle-ref', source: { kind: 'handle' } } as unknown as LibraryDocumentRef;

    rememberHubSnapshotOpenLink('project-1', snapshot, 'editor-document-1', remember);
    rememberHubSnapshotOpenLink('project-1', snapshot, undefined, remember);
    rememberHubSnapshotOpenLink('project-1', handle, 'editor-document-2', remember);

    expect(links).toEqual([{ documentId: 'editor-document-1', projectId: 'project-1', refId: 'snapshot-ref' }]);
  });
});
