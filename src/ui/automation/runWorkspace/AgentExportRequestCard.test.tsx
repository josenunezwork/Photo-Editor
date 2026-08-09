// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ approve: vi.fn(), download: vi.fn(), prepare: vi.fn(), release: vi.fn() }));
vi.mock('@/app/agentOutputCoordinator', () => ({ createPendingAgentExportReview: mocks.prepare, approvePendingAgentExportReview: mocks.approve, releasePreparedAgentExportReview: mocks.release, requestApprovedAgentExportDownload: mocks.download, localExportDeclarationFromAgentRequestV1: (value: unknown) => value }));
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
});
