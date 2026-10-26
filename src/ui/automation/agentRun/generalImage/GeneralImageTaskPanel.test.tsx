// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageWorkerUpdateRequiredError } from '@/lib/automation/generalImage/errors';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

afterEach(cleanup);

const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, transitionPending: false, phase: 'idle', goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, error: null };
type PairedWorker = Readonly<{ controller: GeneralImageTaskController; status: GeneralImageWorkerStatus }>;

function controller(): GeneralImageTaskController {
  return { getSnapshot: () => idle, subscribe: () => () => {}, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() };
}

function liveController(initial: GeneralImageTaskView): Readonly<{ controller: GeneralImageTaskController; setView: (view: GeneralImageTaskView) => void }> {
  let view = initial;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; listeners.forEach(listener => listener()); };
  return { controller: { getSnapshot: () => view, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, start: vi.fn(async () => {}), answer: vi.fn(async () => {}), correct: vi.fn(async () => {}), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'cancelled' as const })), continueAssignment: vi.fn(async () => {}), stop: vi.fn(), dispose: vi.fn() }, setView };
}

describe('GeneralImageTaskPanel', () => {
  it('does not capture or pair a worker until an explicit task action', () => {
    const captureCurrentPhoto = vi.fn(async () => null);
    const pairWorker = vi.fn(async () => ({ controller: controller(), status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'test', model: 'test', providerReady: true, imageService: null } }));
    render(<GeneralImageTaskPanel initialGoal="replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} />);
    expect(captureCurrentPhoto).not.toHaveBeenCalled();
    expect(pairWorker).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('replace the sign')).toBeTruthy();
  });

  it('captures the current photo only when selected, then starts with the explicit pairing address', async () => {
    const task = controller();
    const captureCurrentPhoto = vi.fn(async () => ({ binding: { documentId: 'doc', revision: 2, generation: 4 }, sourceKey: null, asset: source }));
    const pairWorker = vi.fn(async () => ({ controller: task, status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'test', model: 'test', providerReady: true, imageService: null } }));
    render(<GeneralImageTaskPanel initialGoal="replace the sign" onClose={vi.fn()} pairWorker={pairWorker}
      readAsset={vi.fn(async () => source)} captureCurrentPhoto={captureCurrentPhoto} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto }));
    await waitFor(() => expect(captureCurrentPhoto).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'http://127.0.0.1:48732/#token' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.pair }));
    await waitFor(() => expect(pairWorker).toHaveBeenCalledWith('http://127.0.0.1:48732/#token', expect.any(AbortSignal)));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.start).toHaveBeenCalledWith(expect.objectContaining({
      goal: 'replace the sign', assets: [source], binding: { documentId: 'doc', revision: 2, generation: 4 }, sharePreviews: false, maxImageCostMicros: 0,
    })));
  });

  it('shows a fixed worker-update message for an incompatible paired worker', async () => {
    render(<GeneralImageTaskPanel initialGoal="replace" onClose={vi.fn()} pairWorker={vi.fn(async () => { throw new GeneralImageWorkerUpdateRequiredError(); })} readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => null)} />);
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'pair' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.pair }));
    await waitFor(() => expect(screen.getByText(COPY.workerUpdateRequired)).toBeTruthy());
  });

  it('disposes a late paired controller after the address changes or the panel unmounts', async () => {
    const deferred: { resolve: ((value: PairedWorker) => void) | null } = { resolve: null };
    const late = controller();
    const pairWorker = vi.fn((_address: string, _signal: AbortSignal) => new Promise<PairedWorker>(resolve => { deferred.resolve = resolve; }));
    const rendered = render(<GeneralImageTaskPanel initialGoal="replace" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => null)} />);
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'first' } });
    fireEvent.click(screen.getByRole('button', { name: COPY.pair }));
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'second' } });
    if (deferred.resolve === null) throw new Error('Pairing did not start.');
    deferred.resolve({ controller: late, status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'late', runtime: 'ready', provider: 'test', model: 'test', providerReady: true, imageService: null } });
    await waitFor(() => expect(late.dispose).toHaveBeenCalledOnce());
    expect(screen.queryByText(/late/)).toBeNull();
    rendered.unmount();
  });

  it.each(['needs-input', 'ready'] as const)('locks task settings after a %s task starts', async phase => {
    const task = liveController({ ...idle, taskId: 'task-1', phase, question: phase === 'needs-input' ? { text: 'Which mark?', options: ['A'] } : null });
    const pairWorker = vi.fn(async () => ({ controller: task.controller, status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'test', model: 'test', providerReady: true, imageService: null } }));
    render(<GeneralImageTaskPanel initialGoal="replace" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.useCurrentPhoto }));
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.remove })).toBeTruthy());
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'pair' } }); fireEvent.click(screen.getByRole('button', { name: COPY.pair }));
    await waitFor(() => expect(screen.getAllByRole('status').some(element => element.textContent?.includes('local'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    task.setView({ ...task.controller.getSnapshot(), taskId: 'task-1', phase });
    await waitFor(() => expect((screen.getByLabelText(COPY.pairing) as HTMLInputElement).disabled).toBe(true));
    expect((screen.getByRole('button', { name: COPY.useCurrentPhoto }) as HTMLButtonElement).disabled).toBe(true);
    const taskStatus = screen.getAllByRole('status').find(element => element.textContent?.startsWith(COPY.phase));
    expect(taskStatus?.getAttribute('aria-live')).toBe('polite');
    expect(taskStatus?.textContent).toContain(phase);
    if (phase === 'needs-input') expect(taskStatus?.textContent).toContain('Which mark?');
  });

  it('keeps a worker failure visible before any candidate exists', async () => {
    const task = liveController({ ...idle, taskId: 'task-1', phase: 'failed', error: 'The worker rejected the requested experiment.' });
    render(<GeneralImageTaskPanel initialGoal="replace" onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller: task.controller, status: { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready' as const, provider: 'test', model: 'test', providerReady: true, imageService: null } }))} readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => null)} />);
    fireEvent.change(screen.getByLabelText(COPY.pairing), { target: { value: 'pair' } }); fireEvent.click(screen.getByRole('button', { name: COPY.pair }));
    await waitFor(() => expect(screen.getByText('The worker rejected the requested experiment.')).toBeTruthy());
  });
});
