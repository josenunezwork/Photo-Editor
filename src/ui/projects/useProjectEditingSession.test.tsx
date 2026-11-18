// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';
import { useProjectEditingSession } from './useProjectEditingSession';

it('persists the local Continue shortcut only when this tab’s open session changes', () => {
  const write = vi.fn().mockResolvedValue(undefined);
  const previous = useLibraryStore.getState();
  const project: LibraryProject = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] };
  const first = { refId: 'here', position: 1, current: false } as ProjectOpenSessionTarget;
  const second = { refId: 'also-here', position: 2, current: false } as ProjectOpenSessionTarget;
  const sessions = new Map([['here', [first]], ['also-here', [second]]]);
  useLibraryStore.setState({ projects: [project], setProjectEditingSession: write });
  const hook = renderHook(({ row, open }) => useProjectEditingSession(row, open),
    { initialProps: { row: project, open: sessions } });
  try {
    expect(write).toHaveBeenCalledWith('project', { documentIds: ['here', 'also-here'], activeDocumentId: 'here' });
    const peer = { ...project, editingSession: { documentIds: ['there'], activeDocumentId: 'also-here' } };
    useLibraryStore.setState({ projects: [peer] });
    hook.rerender({ row: peer, open: sessions });
    expect(write).toHaveBeenCalledTimes(1);

    const changed = new Map(sessions).set('also-here', [{ ...second, current: true }]);
    hook.rerender({ row: peer, open: changed });
    expect(write).toHaveBeenLastCalledWith('project', { documentIds: ['here', 'also-here'], activeDocumentId: 'also-here' });
    expect(write).toHaveBeenCalledTimes(2);
  } finally {
    hook.unmount();
    useLibraryStore.setState(previous, true);
  }
});
