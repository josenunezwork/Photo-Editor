// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';

// The pixels themselves are covered by the inspector's own tests; here only what is on screen matters.
vi.mock('./ProjectMethodInspectorViewport', () => ({
  ProjectMethodInspectorViewport: () => <div data-testid="viewport" />,
  ProjectMethodInspectorViewControls: () => null,
  ProjectMethodInspectorReferencePair: () => null,
}));

const { ProjectMethodInspector } = await import('./ProjectMethodInspector');
const { PROJECT_METHOD_INSPECTOR_COPY: COPY } = await import('./projectMethodInspectorCopy');

afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (HTMLElement.prototype as { animate?: unknown }).animate; });

function rasters(result: ProjectMethodInspection['result'] | undefined): ProjectMethodReviewRasters {
  return {
    subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, prefetch: () => undefined, release: () => undefined,
    inspect: async (ordinal: number) => result ? { jobId: 'job-1', ordinal, payloadDigest: 'p', result } : undefined,
  } as unknown as ProjectMethodReviewRasters;
}
const fullResult = { kind: 'full', record: { candidate: { width: 4, height: 4 } } } as unknown as ProjectMethodInspection['result'];

const base = { jobId: 'job-1', plan: {} as AutomationJobPlan, ordinal: 3, title: 'Mug', refresh: 0, ready: true, onClose: () => undefined,
  returnFocus: () => null, onHold: () => undefined };
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('ProjectMethodInspector walk props', () => {

  it('after a Keep moves on, a second click or Enter does not keep the next photo; paging by hand holds nothing', async () => {
    const onKeep = vi.fn();
    const shown = (ordinal: number, keeping = false) => <ProjectMethodInspector {...base} rasters={rasters(fullResult)} onKeep={onKeep} ordinal={ordinal} keeping={keeping} keepDisabled={keeping} />;
    const view = render(shown(3));
    await screen.findByTestId('viewport');
    vi.useFakeTimers();
    try {
      // Held down, Enter keeps nothing: only its first press does.
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', repeat: true });
      expect(onKeep).not.toHaveBeenCalled();
      fireEvent.click(button(COPY.keep));
      view.rerender(shown(3, true));
      view.rerender(shown(4));
      act(() => { vi.advanceTimersByTime(100); });
      expect(button(COPY.keep).getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button(COPY.keep));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
      expect(onKeep.mock.calls).toEqual([[3]]);
      act(() => { vi.advanceTimersByTime(700); });
      expect(button(COPY.keep).getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(button(COPY.keep));
      expect(onKeep.mock.calls).toEqual([[3], [4]]);
      view.rerender(shown(5));
      expect(button(COPY.keep).getAttribute('aria-disabled')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
