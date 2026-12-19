// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dismissAskSeatForSendingRun,
  publishGroupEngineBoard,
  reopenAskForHubGroupRun,
  useAskSeatForSendingRun,
  useGroupEngineBoard,
  useGroupEngineSending,
  type GroupEngineBoardPublication,
} from './groupEngineBoard';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

afterEach(() => {
  act(() => publishGroupEngineBoard(null));
  useAgentWorkspaceStore.setState(useAgentWorkspaceStore.getInitialState(), true);
  useEditorStore.setState(useEditorStore.getInitialState(), true);
  useLibraryStore.setState(useLibraryStore.getInitialState(), true);
  cleanup();
});

const publication = (overrides: Partial<GroupEngineBoardPublication> = {}): GroupEngineBoardPublication =>
  ({ projectId: 'project-1', jobId: 'job-1', phase: 'offered', count: 12, sent: 0, cameBack: 0, ...overrides });

describe('the group engine board slot', () => {
  it('gives a reader the publication when it is published and null once it is cleared', () => {
    const hook = renderHook(() => useGroupEngineBoard('project-1', 'job-1'));
    expect(hook.result.current).toBeNull();
    const first = publication();
    act(() => publishGroupEngineBoard(first));
    expect(hook.result.current).toBe(first);
    const next = publication({ phase: 'rest-sending', cameBack: 5 });
    act(() => publishGroupEngineBoard(next));
    expect(hook.result.current).toBe(next);
    act(() => publishGroupEngineBoard(null));
    expect(hook.result.current).toBeNull();
  });

  it('carries the open-first callback through unchanged', () => {
    const onOpenFirst = vi.fn();
    const hook = renderHook(() => useGroupEngineBoard('project-1', 'job-1'));
    act(() => publishGroupEngineBoard(publication({ phase: 'done', cameBack: 12, onOpenFirst })));
    expect(hook.result.current?.onOpenFirst).toBe(onOpenFirst);
    expect(onOpenFirst).not.toHaveBeenCalled();
  });

  it('never returns a publication for another project or another run', () => {
    const otherProject = renderHook(() => useGroupEngineBoard('project-2', 'job-1'));
    const otherRun = renderHook(() => useGroupEngineBoard('project-1', 'job-2'));
    const noRun = renderHook(() => useGroupEngineBoard('project-1', null));
    const same = renderHook(() => useGroupEngineBoard('project-1', 'job-1'));
    act(() => publishGroupEngineBoard(publication()));
    expect(otherProject.result.current).toBeNull();
    expect(otherRun.result.current).toBeNull();
    expect(noRun.result.current).toBeNull();
    expect(same.result.current).not.toBeNull();
  });

  it('stops notifying a reader that has gone', () => {
    let renders = 0;
    const hook = renderHook(() => { renders += 1; return useGroupEngineBoard('project-1', 'job-1'); });
    hook.unmount();
    const before = renders;
    act(() => publishGroupEngineBoard(publication()));
    expect(renders).toBe(before);
  });
});

describe('seating Ask over the hub while a group run is sending', () => {
  it('seats Ask on non-run hub pages even when editor Ask is closed, respects per-page dismissal, and reopens on another page or explicit reopen', () => {
    useAgentWorkspaceStore.setState({ open: false, surface: 'legacy' });
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: 'project-1' });

    const seat = renderHook(() => useAskSeatForSendingRun());
    const sending = renderHook(() => useGroupEngineSending());
    expect(seat.result.current).toBe(false);
    expect(sending.result.current).toBe(false);

    act(() => publishGroupEngineBoard(publication({ phase: 'first-sending', sent: 1 })));
    expect(seat.result.current).toBe(true);
    expect(sending.result.current).toBe(true);

    // Dismissing on Start hides Ask on Start, and survives a synchronous React cleanup+setup snapshot update.
    act(() => dismissAskSeatForSendingRun());
    expect(seat.result.current).toBe(false);
    act(() => {
      publishGroupEngineBoard(null);
      publishGroupEngineBoard(publication({ phase: 'rest-sending', sent: 3, cameBack: 1 }));
    });
    expect(seat.result.current).toBe(false);

    // Moving to Recents while sending re-seats Ask automatically.
    act(() => useLibraryStore.setState({ hubSection: 'recents' }));
    expect(seat.result.current).toBe(true);

    // Returning to Start keeps Start dismissed until explicitly reopened.
    act(() => useLibraryStore.setState({ hubSection: 'start' }));
    expect(seat.result.current).toBe(false);

    // Clicking Ask in the Hub header reopens the live run on Start without closing the Hub, even after it stopped.
    act(() => publishGroupEngineBoard(publication({ phase: 'stopped', sent: 3, cameBack: 1 })));
    expect(sending.result.current).toBe(false);
    expect(seat.result.current).toBe(false);
    act(() => { expect(reopenAskForHubGroupRun()).toBe(true); });
    expect(seat.result.current).toBe(true);

    // Closing the hub releases the held seat.
    act(() => useEditorStore.setState({ hubOpen: false }));
    expect(seat.result.current).toBe(false);
  });
});

describe('the project side of the group engine', () => {
  it('imports nothing from Ask', () => {
    const folder = 'src/ui/projects/group-engine';
    const files = readdirSync(folder).filter(file => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
    expect(files).toEqual(expect.arrayContaining(['GroupEngineBoardLine.tsx', 'groupEngineBoard.ts', 'groupEngineBoardCopy.ts']));
    for (const file of files) {
      const source = readFileSync(`${folder}/${file}`, 'utf8');
      const imports = [...source.matchAll(/(?:from|import\()\s*'([^']+)'/g)].map(match => match[1]!);
      expect(imports.length, file).toBeGreaterThan(0);
      expect(imports.filter(path => path.startsWith('@/ui/automation') || path.includes('ui/automation/')), file).toEqual([]);
    }
  });
});
