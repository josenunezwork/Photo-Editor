// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectVersionReviewWorkflow } from './useProjectVersionReviewWorkflow';

describe('useProjectVersionReviewWorkflow', () => {
  beforeEach(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    useEditorStore.setState({
      hubOpen: true,
      automationDocumentIsolationActive: false,
      automationIsolationQuarantine: null,
    });
  });

  it('admits version review when a document has more than 5 saved versions and pinned versions beyond MAX_DOCUMENT_VERSIONS', () => {
    const versions = Array.from({ length: MAX_DOCUMENT_VERSIONS + 1 }, (_, index) => ({
      id: `ver-${index.toString()}`,
      tileDocumentId: `tile-ver-${index.toString()}`,
      savedAt: 1_000 + index * 1_000,
      estimatedBytes: 4_096,
      revisionAtSave: index + 1,
      fidelity: 'editable' as const,
      title: `Pass ${(index + 1).toString()}`,
      width: 6_016,
      height: 4_016,
      layerCount: 1,
      ...(index === 0 ? { pinned: true } : {}),
    }));

    const ref: LibraryDocumentRef = {
      id: 'ref-24mp',
      title: 'Camera Hero',
      width: 6_016,
      height: 4_016,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-head', fidelity: 'editable' },
      addedAt: 500,
      revisionAtAdd: 22,
      storageBytes: 8_192,
      versions,
    };

    const project: LibraryProject = {
      id: 'proj-review',
      name: 'Review Project',
      createdAt: 100,
      updatedAt: 200,
      documents: [ref],
    };

    useLibraryStore.setState({
      projects: [project],
      hubSection: 'projects',
      hubProjectId: project.id,
      cullRequest: null,
      projectAutomationProjectId: null,
    });

    const opener = document.createElement('button');
    document.body.appendChild(opener);
    try {
      const finish = vi.fn();
      const { result } = renderHook(() =>
        useProjectVersionReviewWorkflow(project.id, {
          reserve: () => ({ current: () => true, finish }),
          open: vi.fn(),
          restore: vi.fn(),
        }),
      );

      let started = false;
      act(() => {
        started = result.current.begin(ref.id, opener);
      });

      expect(started).toBe(true);
      expect(result.current.notice).toBeNull();
      expect(result.current.view?.target.versions).toHaveLength(MAX_DOCUMENT_VERSIONS + 1);

      act(() => {
        result.current.close();
      });
    } finally {
      opener.remove();
    }
  });
});
