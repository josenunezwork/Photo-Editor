import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { projectDeleteConfirmationBody } from './projectDeleteCopy';

function handleRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'handle-' + Math.random().toString(36).slice(2),
    title: 'Linked',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'handle', handle: {} as FileSystemFileHandle },
    addedAt: 0,
    ...overrides,
  };
}

function snapshotRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: 'snap-' + Math.random().toString(36).slice(2),
    title: 'Stored',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
    addedAt: 0,
    ...overrides,
  };
}

function makeProject(documents: LibraryDocumentRef[], name = 'Campaign'): LibraryProject {
  return { id: 'p1', name, createdAt: 0, updatedAt: 0, documents };
}

describe('projectDeleteConfirmationBody', () => {
  it('keeps the shipped sentence byte-identical when nothing is stored only here', () => {
    expect(projectDeleteConfirmationBody(makeProject([]))).toBe(
      'Delete the project “Campaign”? Its 0 document references will be removed. The original files stay on your device.',
    );
    expect(projectDeleteConfirmationBody(makeProject([handleRef()]))).toBe(
      'Delete the project “Campaign”? Its 1 document reference will be removed. The original files stay on your device.',
    );
    expect(projectDeleteConfirmationBody(makeProject([handleRef(), handleRef()]))).toBe(
      'Delete the project “Campaign”? Its 2 document references will be removed. The original files stay on your device.',
    );
  });

  it('leaves a placeholder-only project on the original-files sentence', () => {
    const placeholder = handleRef({ source: { kind: 'placeholder', reason: 'remote-handle' } });
    expect(projectDeleteConfirmationBody(makeProject([placeholder]))).toBe(
      'Delete the project “Campaign”? Its 1 document reference will be removed. The original files stay on your device.',
    );
  });

  it('names the only document when the project holds exactly one snapshot', () => {
    expect(projectDeleteConfirmationBody(makeProject([snapshotRef()]))).toBe(
      'Delete the project “Campaign”? Its 1 document reference will be removed. That document is stored only here, so its pixels are deleted with the project.',
    );
  });

  it('counts the snapshots and keeps the reassurance for the linked files', () => {
    const project = makeProject([snapshotRef(), handleRef(), handleRef()]);
    expect(projectDeleteConfirmationBody(project)).toBe(
      'Delete the project “Campaign”? Its 3 document references will be removed. 1 of them is stored only here, so its pixels are deleted with the project. Linked files stay on your device.',
    );
  });

  it('drops the linked-file clause when every document is stored only here', () => {
    const project = makeProject([snapshotRef(), snapshotRef(), snapshotRef()]);
    expect(projectDeleteConfirmationBody(project)).toBe(
      'Delete the project “Campaign”? Its 3 document references will be removed. All of them are stored only here, so their pixels are deleted with the project.',
    );
  });

  it('names the saved versions when any stored document carries them', () => {
    const versioned = snapshotRef({
      versions: [{ id: 'v1', tileDocumentId: 'tile-v1', savedAt: 1, estimatedBytes: 10, revisionAtSave: 2 }],
    });
    expect(projectDeleteConfirmationBody(makeProject([versioned, snapshotRef()]))).toBe(
      'Delete the project “Campaign”? Its 2 document references will be removed. All of them are stored only here, so their pixels and saved versions are deleted with the project.',
    );
    expect(projectDeleteConfirmationBody(makeProject([versioned, handleRef()]))).toBe(
      'Delete the project “Campaign”? Its 2 document references will be removed. 1 of them is stored only here, so its pixels and saved versions are deleted with the project. Linked files stay on your device.',
    );
  });

  it('ignores an empty versions array', () => {
    expect(projectDeleteConfirmationBody(makeProject([snapshotRef({ versions: [] })]))).toBe(
      'Delete the project “Campaign”? Its 1 document reference will be removed. That document is stored only here, so its pixels are deleted with the project.',
    );
  });

  it('quotes the project name with the product’s curly quotes', () => {
    expect(projectDeleteConfirmationBody(makeProject([], 'Autumn “Shoot”'))).toContain('“Autumn “Shoot””');
  });
});
