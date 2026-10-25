// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageAsset, GeneralImageTaskController, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

afterEach(cleanup);

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const idle: GeneralImageTaskView = { taskId: null, phase: 'idle', goal: '', journal: [], candidates: [], selectedCandidateId: null, question: null, summary: '', unmet: [], experiments: 0, modelCalls: 0, imageCostMicros: 0, error: null };

function controller(): GeneralImageTaskController {
  return { getSnapshot: () => idle, subscribe: () => () => {}, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' })), stop: vi.fn(), dispose: vi.fn() };
}

describe('GeneralImageTaskPanel', () => {
  it('does not capture or pair a worker until an explicit task action', () => {
    const captureCurrentPhoto = vi.fn(async () => null);
    const pairWorker = vi.fn(async () => ({ controller: controller(), status: { version: 'general-image-v1' as const, workerId: 'local', runtime: 'ready' as const, provider: 'test', model: 'test', providerReady: true, imageService: null } }));
    render(<GeneralImageTaskPanel initialGoal="replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} />);
    expect(captureCurrentPhoto).not.toHaveBeenCalled();
    expect(pairWorker).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('replace the sign')).toBeTruthy();
  });

  it('captures the current photo only when selected, then starts with the explicit pairing address', async () => {
    const task = controller();
    const captureCurrentPhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 2, generation: 4 }, asset: source }));
    const pairWorker = vi.fn(async () => ({ controller: task, status: { version: 'general-image-v1' as const, workerId: 'local', runtime: 'ready' as const, provider: 'test', model: 'test', providerReady: true, imageService: null } }));
    render(<GeneralImageTaskPanel initialGoal="replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'http://127.0.0.1:48732/#token' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.pair }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledWith('http://127.0.0.1:48732/#token'));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({
      goal: 'replace the sign', assets: [source], binding: { documentId: 'doc', revision: 2, generation: 4 }, sharePreviews: false, maxImageCostMicros: 0,
    })));
  });
});
