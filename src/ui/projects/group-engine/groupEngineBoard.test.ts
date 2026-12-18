// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishGroupEngineBoard, useGroupEngineBoard, type GroupEngineBoardPublication } from './groupEngineBoard';

afterEach(() => {
  act(() => publishGroupEngineBoard(null));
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
