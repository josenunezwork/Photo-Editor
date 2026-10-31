// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';
import { Sam2SelectionHost } from './Sam2SelectionHost';

const status = vi.fn(async () => ({ state: 'ready', version: 'sam2-selection-v1', modelId: 'sam2.1-hiera-small', checkpointSha256: '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38', backend: 'mps' as const }));
const segment = vi.fn(async () => ({ version: 'sam2-selection-v1', requestId: 'request', sourceSha256: 'a'.repeat(64), width: 2, height: 2, modelId: 'sam2.1-hiera-small', checkpointSha256: '6d1aa6f30de5c92224f8172114de081d104bbd23dd9dc5c58996f0cad5dc4d38', backend: 'mps' as const, masks: [{ alpha8Base64: btoa(String.fromCharCode(255, 0, 0, 0)), confidence: .9 }, { alpha8Base64: btoa(String.fromCharCode(0, 255, 0, 0)), confidence: .6 }], elapsedMs: { encode: 1, decode: 1 } }));
vi.mock('./sam2Client', () => ({ createSam2Client: () => ({ status, segment }) }));
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { cleanup(); status.mockClear(); segment.mockClear(); vi.restoreAllMocks(); });
function renderHost(overrides: Partial<React.ComponentProps<typeof Sam2SelectionHost>> = {}) { const captureSource = vi.fn(() => ({ document: {}, documentId: 'd', revision: 1, generation: 1, width: 2, height: 2, rgba: new Uint8Array(16).fill(255) })); const publishAcceptedSelection = (overrides.publishAcceptedSelection ?? vi.fn(() => true)); render(<TooltipProvider><Sam2SelectionHost captureSource={captureSource} onClose={vi.fn()} onPreparationFailure={vi.fn()} publishAcceptedSelection={publishAcceptedSelection} {...overrides} /></TooltipProvider>); return { captureSource, publishAcceptedSelection }; }
describe('Sam2SelectionHost', () => {
  it('checks readiness before capturing and exposes the source prompt UI', async () => { const { captureSource } = renderHost(); expect(captureSource).not.toHaveBeenCalled(); await userEvent.setup().type(screen.getByLabelText('Local worker pairing address'), 'pair'); await userEvent.setup().click(screen.getByRole('button', { name: 'Check Local SAM' })); await waitFor(() => expect(captureSource).toHaveBeenCalledTimes(1)); expect(screen.getByRole('img', { name: 'SAM source and candidate preview' })).toBeTruthy(); });
  it('keeps alternatives inert until explicit use and refuses a stale publication', async () => { const { publishAcceptedSelection } = renderHost({ publishAcceptedSelection: vi.fn(() => false) }); const user = userEvent.setup(); await user.type(screen.getByLabelText('Local worker pairing address'), 'pair'); await user.click(screen.getByRole('button', { name: 'Check Local SAM' })); await user.click(screen.getByRole('button', { name: 'Generate Preview' })); await screen.findByRole('button', { name: 'Candidate 2' }); await user.click(screen.getByRole('button', { name: 'Candidate 2' })); expect(publishAcceptedSelection).not.toHaveBeenCalled(); await user.click(screen.getByRole('button', { name: 'Use Selection' })); await waitFor(() => expect(publishAcceptedSelection).toHaveBeenCalledTimes(1)); });
});
