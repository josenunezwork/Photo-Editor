// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ approve: vi.fn(), download: vi.fn(), prepare: vi.fn(), release: vi.fn() }));
vi.mock('@/automationRuntime/agentOutputCoordinator', () => ({ createPendingAgentExportReview: mocks.prepare, approvePendingAgentExportReview: mocks.approve, releasePreparedAgentExportReview: mocks.release, requestApprovedAgentExportDownload: mocks.download, localExportDeclarationFromAgentRequestV1: (value: unknown) => value }));
import { AgentExportRequestCard } from './AgentExportRequestCard';

afterEach(() => { cleanup(); vi.clearAllMocks(); });
const request = { background: 'transparent' as const, count: 1 as const, filenamePattern: 'final-{index}.{format}', filenamePrefix: 'final-', format: 'png' as const, maxBytes: 1_000_000, maxPixels: 1_000_000, quality: .92, scale: 1, scope: 'document' as const };

describe('AgentExportRequestCard', () => {
  it('rejects without preparing an artifact, grant, or download', async () => {
    mocks.prepare.mockResolvedValue({ previewUrl: null }); const resolved = vi.fn();
    render(<AgentExportRequestCard request={request} runId="run" runtime={{ actions: {} as never, currentTarget: () => null, openTabs: () => [] }} onResolved={resolved} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reject and Remove Request' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Reject and Remove Request' }));
    expect(mocks.approve).not.toHaveBeenCalled(); expect(mocks.download).not.toHaveBeenCalled(); expect(mocks.release).not.toHaveBeenCalled(); expect(resolved).toHaveBeenCalledWith('rejected');
  });

  // The effect cleanup can only release what already exists when it runs. An
  // approval awaited across the unmount lands afterwards, so the artifacts it
  // prepared have no other owner.
  it('releases an artifact prepared after the card closed, and resolves nothing', async () => {
    mocks.prepare.mockResolvedValue({ previewUrl: null });
    let settle: (result: unknown) => void = () => {};
    mocks.approve.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    const review = { prepared: [{ fileName: 'final-1.png' }] };
    const runtime = { actions: {} as never, currentTarget: () => null, openTabs: () => [] };
    const resolved = vi.fn();
    const view = render(<AgentExportRequestCard request={request} runId="run" runtime={runtime} onResolved={resolved} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve Encoding Locally' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Approve Encoding Locally' }));
    view.unmount();
    expect(mocks.release).not.toHaveBeenCalled();
    await act(async () => { settle({ code: 'prepared', review }); });
    expect(mocks.release).toHaveBeenCalledTimes(1);
    expect(mocks.release).toHaveBeenCalledWith(runtime, review);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(resolved).not.toHaveBeenCalled();
  });
});
