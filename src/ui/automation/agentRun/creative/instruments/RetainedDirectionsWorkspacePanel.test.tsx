// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetainedDirectionsWorkspacePanel } from './RetainedDirectionsWorkspacePanel';
import type { RetainedDirectionsWorkspaceHostV1 } from './retainedDirectionsWorkspaceController';
import { CREATIVE_DIRECTION_LABELS as labels, CREATIVE_RETAINED_DIRECTION_COPY as copy } from './retainedDirectionCopy';

afterEach(cleanup);
function host(): RetainedDirectionsWorkspaceHostV1 {
  return { contextKey: 'source:reference', referenceCandidateId: 'reference', isCurrent: () => true,
    captureDirectionFrame: vi.fn(async treatment => ({ width: 1, height: 1,
      data: Uint8Array.of(treatment?.templateId === 'warm-color' ? 30 : treatment?.templateId === 'tonal-contrast' ? 60 : treatment ? 90 : 0, 0, 0, 255) })),
    auditionDirection: vi.fn(async () => true), compare: vi.fn(async () => true),
    useDirectionAsReference: vi.fn(async () => true), release: vi.fn() };
}

describe('retained directions workspace panel', () => {
  it('loads on an explicit action and makes A/B comparison and reference adoption separate keyboard actions', async () => {
    const port = host(); const user = userEvent.setup(); render(<RetainedDirectionsWorkspacePanel host={port} />);
    expect(port.captureDirectionFrame).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: copy.findDirections }));
    await user.click(await screen.findByRole('button', { name: labels['warm-color'] }));
    await user.click(screen.getByRole('button', { name: copy.retain }));
    await user.click(screen.getByRole('button', { name: labels['tonal-contrast'] }));
    await user.click(screen.getByRole('button', { name: copy.retainedName(labels['warm-color']) }));
    expect(port.auditionDirection).toHaveBeenCalledTimes(3); expect(port.useDirectionAsReference).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: copy.reference }));
    await user.click(screen.getByRole('button', { name: copy.returnToPreview }));
    const use = screen.getByRole('button', { name: copy.useReference }); use.focus(); await user.keyboard('{Enter}');
    expect(port.useDirectionAsReference).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
  });
  it('reports incomplete checks without claiming that the photo has no distinct directions', async () => {
    const port = host(); const user = userEvent.setup();
    vi.mocked(port.captureDirectionFrame).mockResolvedValueOnce({ width: 1, height: 1, data: Uint8Array.of(0, 0, 0, 255) })
      .mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    render(<RetainedDirectionsWorkspacePanel host={port} />);
    await user.click(screen.getByRole('button', { name: copy.findDirections }));
    expect(await screen.findByText(copy.screeningUnavailable)).toBeTruthy();
    expect(screen.queryByText(copy.empty)).toBeNull();
    expect((screen.getByRole('button', { name: copy.findDirections }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('releases the old host and removes all retained identities when the immutable epoch changes', async () => {
    const old = host(); const user = userEvent.setup(); const view = render(<RetainedDirectionsWorkspacePanel host={old} />);
    await user.click(screen.getByRole('button', { name: copy.findDirections }));
    await user.click(await screen.findByRole('button', { name: labels['warm-color'] }));
    await user.click(screen.getByRole('button', { name: copy.retain }));
    const next = { ...host(), contextKey: 'source:new-reference', referenceCandidateId: 'new-reference' };
    view.rerender(<RetainedDirectionsWorkspacePanel host={next} />);
    expect(old.release).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: copy.findDirections })).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.retainedName(labels['warm-color']) })).toBeNull();
    await user.click(screen.getByRole('button', { name: copy.findDirections }));
    await waitFor(() => expect(next.captureDirectionFrame).toHaveBeenCalledTimes(4));
  });
});
