// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { useHistoryClearWorkflow } from '@/ui/hooks/useHistoryClearWorkflow';

import { ClearHistoryDialog } from './ClearHistoryDialog';

afterEach(cleanup);

function stubWorkflow(phase: 'reviewed' | 'stale') {
  const visit = {};
  const workflow = {
    review: { visit, phase, outcome: null, undoCount: 2, redoCount: 0, retainedBytes: 1024, name: 'a' },
    admitPresentation: vi.fn(() => true),
    mayFocus: vi.fn(() => true),
    close: vi.fn(),
    confirm: vi.fn(),
    refresh: vi.fn(),
    focusId: 'hc',
  };
  return { visit, workflow };
}

describe('Clear History dialog Escape', () => {
  it.each(['reviewed', 'stale'] as const)('Escape cancels and never confirms (%s)', (phase) => {
    const { visit, workflow } = stubWorkflow(phase);
    render(<ClearHistoryDialog workflow={workflow as unknown as ReturnType<typeof useHistoryClearWorkflow>} />);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(globalThis.document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(workflow.close).toHaveBeenCalledTimes(1);
    expect(workflow.close).toHaveBeenCalledWith(visit);
    expect(workflow.confirm).not.toHaveBeenCalled();
  });
});
