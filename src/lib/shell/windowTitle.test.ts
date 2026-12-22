// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, type Document } from '@/model/Document';
import { collectSavedProjectTabIds, documentShowsUnsaved, recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { WINDOW_TITLE_HUB, windowTitle } from './windowTitle';

describe('windowTitle', () => {
  it('names the active photo, marked while it has unsaved changes', () => {
    expect(windowTitle({ hubOpen: false, hubProjectName: null, photoTitle: 'Citrus still life', dirty: true })).toBe('• Citrus still life — GIMPshop Web');
    expect(windowTitle({ hubOpen: false, hubProjectName: null, photoTitle: 'Citrus still life', dirty: false })).toBe('Citrus still life — GIMPshop Web');
    expect(windowTitle({ hubOpen: false, hubProjectName: null, photoTitle: null, dirty: false })).toBe('GIMPshop Web');
  });

  it('names the project the hub shows, never the photo left open behind it', () => {
    expect(windowTitle({ hubOpen: true, hubProjectName: 'Sample products', photoTitle: 'Citrus still life', dirty: true })).toBe('Sample products — GIMPshop Web');
    expect(windowTitle({ hubOpen: true, hubProjectName: null, photoTitle: 'Citrus still life', dirty: true })).toBe(`${WINDOW_TITLE_HUB} — GIMPshop Web`);
  });
});

it('names the hub section on screen, and a project only while Projects shows it', () => {
  const hub = { hubOpen: true, photoTitle: 'mug.jpg', dirty: true } as const;
  expect(windowTitle({ ...hub, hubProjectName: null, hubSection: 'start' })).toBe('Start — GIMPshop Web');
  expect(windowTitle({ ...hub, hubProjectName: null, hubSection: 'recents' })).toBe('Recents — GIMPshop Web');
  // Back on Start with a project still remembered by the hub: the tab says Start, not the project.
  expect(windowTitle({ ...hub, hubProjectName: 'Sample products', hubSection: 'start' })).toBe('Start — GIMPshop Web');
  expect(windowTitle({ ...hub, hubProjectName: 'Sample products', hubSection: 'projects' })).toBe('Sample products — GIMPshop Web');
  expect(windowTitle({ ...hub, hubProjectName: null, hubSection: 'projects' })).toBe('Projects — GIMPshop Web');
  // A caller that names no section reads as Projects, as before.
  expect(windowTitle({ ...hub, hubProjectName: 'Sample products' })).toBe('Sample products — GIMPshop Web');
});

// The expression CanvasView passes as `dirty` (pinned below).
const titleDirty = (dirty: boolean, document: Document | null, libraryProjects: readonly LibraryProject[]) =>
  documentShowsUnsaved(dirty, document, false, libraryProjects);

// A photo saved back to its linked Project clears the tab dot; the browser tab title must clear its dot
// at the same moment, from the same rule the strip uses for the active tab.
it('drops the unsaved marker once a linked photo is saved to its Project, in step with the tab dot', () => {
  const doc = createBlankDocument(8, 8, 'Mailbox');
  const projects = [{ id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: [{ id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile', fidelity: 'editable' } }] }] as unknown as LibraryProject[];
  rememberProjectDocumentLink(doc.id, { projectId: 'p', refId: 'photo', projectCreatedAt: 1 });
  try {
    const base = { hubOpen: false, hubProjectName: null, photoTitle: 'Mailbox' } as const;
    expect(windowTitle({ ...base, dirty: titleDirty(true, doc, projects) })).toBe('• Mailbox — GIMPshop Web');
    recordProjectCollectionSave(doc, { projectId: 'p', projectName: 'P', refId: 'photo', tileDocumentId: 'tile', fidelity: 'editable', savedAt: 2 });
    const tabDot = !collectSavedProjectTabIds({ tabs: [{ id: 't', kind: 'document' } as never], activeTabId: 't' }, doc, projects).has('t');
    expect(tabDot).toBe(false);
    expect(windowTitle({ ...base, dirty: titleDirty(true, doc, projects) })).toBe('Mailbox — GIMPshop Web');
    expect(titleDirty(false, doc, projects)).toBe(false);
    // A plain photo with no project keeps the file rule.
    expect(titleDirty(true, createBlankDocument(8, 8, 'Loose'), projects)).toBe(true);
  } finally {
    clearProjectDocumentLinks();
  }
});

it('CanvasView titles the browser tab from the same saved-to-Project rule', () => {
  const source = readFileSync(resolve(__dirname, '../../ui/canvas/CanvasView.tsx'), 'utf8');
  const call = source.match(/window\.document\.title = windowTitle\(\{[^}]*\}\)/u)?.[0] ?? '';
  expect(call).toContain('dirty: documentShowsUnsaved(dirty, document, useDocumentTabsStore.getState().savedDocumentByTabId.has(activeDocumentTabId), libraryProjects)');
  expect(source).toMatch(/\[activeDocumentTabId, dirty, document, documentTabs, hubOpen, hubProjectName, hubSection, libraryProjects, projectSaveEpoch\]/u);
});
