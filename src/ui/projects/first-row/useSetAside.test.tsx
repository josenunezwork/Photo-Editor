// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setHold } from '@/ui/projects/projectMethodReviewHolds';
import type { SetAsidePorts } from './setAside';
import { useSetAside } from './useSetAside';

const project = { id: 'project', createdAt: 7 };
const photos = ['p0', 'p1', 'p2', 'p3'].map(id => ({ id }));
const photoOf = (id: string) => photos.find(photo => photo.id === id);
const targetIds = photos.map(photo => photo.id);
const ownStates = new Map([['p0', 'ready'], ['p1', 'ready'], ['p2', 'kept'], ['p3', 'needs-check']]);

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function renderSetAside(jobId: string | null = 'run') {
  const record = vi.fn(async () => true);
  const ports: SetAsidePorts = { setHold, record };
  // The page's resolved map reads a held ready photo as `held`; it is derived the same way here.
  const hook = renderHook(({ id }: { id: string | null }) => {
    const view = useSetAside({ project, jobId: id, targetIds, photoOf, states: ownStates, ownStates, evidence: [], ports });
    return view;
  }, { initialProps: { id: jobId } });
  return { hook, record };
}

describe('useSetAside', () => {
  it('sets a ready result aside and puts it back', () => {
    const { hook, record } = renderSetAside();
    expect(hook.result.current.offered('p1')).toBe(true);
    let saved = false;
    act(() => { saved = hook.result.current.setAside(photos[1]!); });
    expect(saved).toBe(true);
    expect([...hook.result.current.ids]).toEqual(['p1']);
    expect(hook.result.current.refs).toEqual([photos[1]]);
    expect(hook.result.current.count).toBe(1);
    expect(hook.result.current.offered('p1')).toBe(false);
    expect(record).toHaveBeenCalledTimes(0); // The record write runs on a later task.

    act(() => { hook.result.current.putBack([photos[1]!]); });
    expect(hook.result.current.ids.size).toBe(0);
    expect(hook.result.current.count).toBe(0);
    expect(hook.result.current.offered('p1')).toBe(true);
  });

  it('shows a Hold written by another surface without a re-mount', () => {
    const { hook } = renderSetAside();
    act(() => { expect(setHold(project, 'run', 0, 'p0', true)).toBe(true); });
    expect([...hook.result.current.ids]).toEqual(['p0']);
    act(() => { setHold(project, 'run', 0, 'p0', false); });
    expect(hook.result.current.count).toBe(0);
  });

  it('does not count a Hold on a kept photo or on a photo with an open check', () => {
    const { hook } = renderSetAside();
    act(() => { setHold(project, 'run', 2, 'p2', true); setHold(project, 'run', 3, 'p3', true); });
    expect(hook.result.current.count).toBe(0);
  });

  it('does not offer Not This One on a kept photo, a photo with an open check, or with no run on the grid', () => {
    const { hook } = renderSetAside();
    expect(hook.result.current.offered('p2')).toBe(false);
    expect(hook.result.current.offered('p3')).toBe(false);
    expect(hook.result.current.offered('elsewhere')).toBe(false);
    let saved = true;
    act(() => { saved = hook.result.current.setAside(photos[2]!); });
    expect(saved).toBe(false);
    hook.rerender({ id: null });
    expect(hook.result.current.offered('p0')).toBe(false);
    act(() => { saved = hook.result.current.setAside(photos[0]!); });
    expect(saved).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it('sets aside every ordinal of a photo listed twice in the run, so Keep skips both', () => {
    const twice = [...targetIds, 'p1'];
    const record = vi.fn(async () => true);
    const hook = renderHook(() => useSetAside({ project, jobId: 'run', targetIds: twice, photoOf, states: ownStates, ownStates, evidence: [],
      ports: { setHold, record } }));
    let saved = false;
    act(() => { saved = hook.result.current.setAside(photos[1]!); });
    expect(saved).toBe(true);
    const held = JSON.parse(window.localStorage.getItem(`gimpshop.projectMethodReview.holds.v1:${project.id}:${project.createdAt.toString()}`)!) as
      { jobs: Record<string, { ordinal: number }[]> };
    expect(held.jobs.run!.map(entry => entry.ordinal)).toEqual([1, 4]);
    act(() => { hook.result.current.putBack([photos[1]!]); });
    expect(hook.result.current.count).toBe(0);
  });
});
