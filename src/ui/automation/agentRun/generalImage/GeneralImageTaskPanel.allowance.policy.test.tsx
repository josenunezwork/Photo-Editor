/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCapture, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GeneralImageTaskPanel, QUICK_ASK_REGIONAL_IMAGE_ALLOWANCE_MICROS, REGIONAL_CROP_1K_HOLD_MICROS, regionalImageHoldMicros } from './GeneralImageTaskPanel';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { resetAskAreaState, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_CANDIDATE_COPY as CANDIDATE_COPY } from './generalImageCandidateCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as SEND_COPY } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { ENGINE_IMAGE_RECEIPT_STORAGE_KEY, recordImageServiceReceipts } from './generalImageEstimate';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));


const sourcePixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'lockers.webp', role: 'source', ...sourcePixels };
const captureFixture: GeneralImageCapture = {
  binding: { documentId: 'doc-1', revision: 1, generation: 1 },
  sourceKey: 'src-1',
  asset: sourceAsset,
};

const geminiService = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-v4',
} as const;

const geminiWorker: GeneralImageWorkerStatus = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker-gemini',
  runtime: 'ready',
  provider: 'codex-cli',
  model: 'gpt-6.2-sol',
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  imageService: geminiService,
};

const idleView: GeneralImageTaskView = {
  taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null,
  canContinue: false, canProceed: false, transitionPending: false, phase: 'idle',
  pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null,
  activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null,
  activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [],
  candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [],
  noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0,
  modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000,
  modelReceipts: [], error: null,
};

function makeController(initial: GeneralImageTaskView = idleView) {
  let view = initial;
  const listeners = new Set<() => void>();
  const setView = (next: GeneralImageTaskView) => { view = next; for (const l of listeners) l(); };
  const controller: GeneralImageTaskController = {
    getSnapshot: () => view,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(async () => { setView({ ...view, taskId: 'task-1', assignmentId: 'asg-1', phase: 'planning', source: sourceAsset }); }),
    answer: vi.fn(async () => undefined),
    correct: vi.fn(async () => undefined),
    steer: vi.fn(() => 'queued' as const),
    withdrawDirection: vi.fn(),
    hold: vi.fn(() => true),
    resume: vi.fn(async () => undefined),
    setPace: vi.fn(),
    selectCandidate: vi.fn(),
    keep: vi.fn(async () => ({ status: 'invalid' as const })),
    proceed: vi.fn(async () => undefined),
    continueAssignment: vi.fn(async () => undefined),
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  return { controller, setView };
}

async function setupConnectedGeminiPanel(task = makeController()) {
  render(
    <GeneralImageTaskPanel
      initialGoal="Make what you see through the locker glass look real."
      onClose={vi.fn()}
      pairWorker={vi.fn(async () => ({ controller: task.controller, status: geminiWorker }))}
      readAsset={vi.fn(async () => null)}
      captureCurrentPhoto={vi.fn(async () => captureFixture)}
    />,
  );
  fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
  await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
  return task;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  generalImageSessionSetup.clear();
  if (!URL.createObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:mock') });
  }
  if (!URL.revokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn(() => undefined) });
  }
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  generalImageSessionSetup.clear();
});

describe('image-service allowance and hold policy', () => {
  it('defaults the image allowance to $2.00 and shows the honest hold sentence without a typical figure when this device has no settled receipts', async () => {
    await setupConnectedGeminiPanel();
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    const input = screen.getByRole('spinbutton', { name: SETUP_COPY.maximumCost }) as HTMLInputElement;
    expect(input.value).toBe('2');
    expect(input.min).toBe('1.5');
    expect(screen.getByText(/Never more than \$1\.50 for each image; you pay what the service reports\./)).toBeTruthy();
    expect(screen.queryByText(/so far/)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false);
  });

  it('includes the typical figure from this device’s settled receipts when available', async () => {
    recordImageServiceReceipts(geminiService, 'prior-task', [
      { chargedMicros: 44_471, costStatus: 'actual', reservedMicros: 1_500_000 },
      { chargedMicros: 50_403, costStatus: 'actual', reservedMicros: 1_500_000 },
    ]);
    expect(localStorage.getItem(ENGINE_IMAGE_RECEIPT_STORAGE_KEY)).toBeTruthy();
    await setupConnectedGeminiPanel();
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    expect(screen.getByText(/Never more than \$1\.50 for each image; you pay what the service reports \(about \$0\.048 so far\)\./)).toBeTruthy();
  });

  it('disables Start below the provider minimum hold ($1.49) and enables Start at the exact boundary ($1.50)', async () => {
    const task = await setupConnectedGeminiPanel();
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    const input = screen.getByRole('spinbutton', { name: SETUP_COPY.maximumCost });
    const startButton = () => screen.getByRole('button', { name: COPY.start });

    // Below minimum hold: $1.49 < $1.50 -> Start disabled with plain reason; clicking cannot start.
    fireEvent.change(input, { target: { value: '1.49' } });
    expect(startButton()).toHaveProperty('disabled', true);
    expect(screen.getByText('$1.49 left of $1.49; one image needs room for up to $1.50.')).toBeTruthy();
    fireEvent.click(startButton());
    expect(task.controller.start).not.toHaveBeenCalled();

    // At the exact boundary: $1.50 >= $1.50 -> Start enabled!
    fireEvent.change(input, { target: { value: '1.50' } });
    expect(startButton()).toHaveProperty('disabled', false);
    expect(screen.queryByText(/one image needs room for up to \$1\.50\./)).toBeNull();

    // Back below boundary: $1.00 < $1.50 -> Start disabled again and hold still says $1.50 (never clamped to $1.00).
    fireEvent.change(input, { target: { value: '1.00' } });
    expect(startButton()).toHaveProperty('disabled', true);
    expect(screen.getByText('$1.00 left of $1.00; one image needs room for up to $1.50.')).toBeTruthy();
    expect(screen.getByText(/Never more than \$1\.50 for each image;/)).toBeTruthy();
  });

  it('disables continuation when remaining allowance falls below the minimum hold ($0.218 left of $2.00)', async () => {
    const task = await setupConnectedGeminiPanel();
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    await waitFor(() => expect(task.controller.start).toHaveBeenCalledWith(expect.objectContaining({ maxImageCostMicros: 2_000_000 })));

    act(() => {
      task.setView({
        ...idleView,
        taskId: 'task-1',
        assignmentId: 'asg-1',
        phase: 'stopped',
        terminalReason: 'stopped',
        canContinue: true,
        source: sourceAsset,
        imageCostMicros: 1_781_323, // $2.00 - $1.781323 = $0.218677 -> $0.218 left
      });
    });

    expect(screen.getByText('$0.218 left of $2.00; one image needs room for up to $1.50.')).toBeTruthy();
    const continueButton = screen.getByRole('button', { name: COPY.continueAssignment });
    expect(continueButton).toHaveProperty('disabled', true);
  });

  it('blocks Send on the Send card when a remembered allowance is below the service hold and offers a one-click raise fix', async () => {
    generalImageSessionSetup.set({
      pairingAddress: 'http://127.0.0.1:48732#token',
      sharePreviews: true,
      maxModelCostMicros: 1_500_000,
      pace: 'until-accepted',
      allowImageServices: true,
      maxImageCostMicros: 1_000_000,
      imageServiceName: 'gemini / gemini-nano-banana-2.1',
    });
    const task = makeController();
    render(
      <GeneralImageTaskPanel
        initialGoal="Make what you see through the locker glass look real."
        express
        onClose={vi.fn()}
        pairWorker={vi.fn(async () => ({ controller: task.controller, status: geminiWorker }))}
        readAsset={vi.fn(async () => null)}
        captureCurrentPhoto={vi.fn(async () => captureFixture)}
      />,
    );

    const input = await screen.findByRole('textbox', { name: SEND_COPY.imageLimit }) as HTMLInputElement;
    expect(input.value).toBe('$1.00');
    expect(input.inputMode).toBe('decimal');
    expect(input.getAttribute('aria-invalid')).toBe('true');

    const sendWithPhoto = screen.getByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
    const sendWithoutPhoto = screen.getByRole('button', { name: SEND_COPY.sendWithoutPhoto }) as HTMLButtonElement;
    expect(sendWithPhoto.disabled).toBe(true);
    expect(sendWithoutPhoto.disabled).toBe(true);
    expect(screen.getByText(SEND_COPY.rememberedAllowanceTooLow('$1.00', '$1.50'))).toBeTruthy();

    fireEvent.click(sendWithPhoto);
    expect(task.controller.start).not.toHaveBeenCalled();

    // Clicking the card's fix button raises the allowance to the $1.50 hold and unblocks both Send buttons.
    fireEvent.click(screen.getByRole('button', { name: SEND_COPY.raiseLimitTo('$1.50') }));
    expect(input.value).toBe('$1.50');
    expect(sendWithPhoto.disabled).toBe(false);
    expect(sendWithoutPhoto.disabled).toBe(false);
    expect(screen.queryByText(SEND_COPY.rememberedAllowanceTooLow('$1.00', '$1.50'))).toBeNull();
  });

  it('keeps the single-image disclosure when a previous version remembered three options', async () => {
    localStorage.setItem('gimpshop.engine.candidateCount', '3');
    try {
      await setupConnectedGeminiPanel();
      expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
      expect(screen.queryByRole('group', { name: CANDIDATE_COPY.optionsLabel })).toBeNull();
      expect(document.querySelector('[data-general-image-paid-hold="start"]')?.textContent).toBe('Never more than $1.50');
    } finally {
      localStorage.removeItem('gimpshop.engine.candidateCount');
    }
  });

  it('uses the $0.15 regional hold and $0.50 quick-Ask cap for marked areas while keeping whole-photo confirmation at $1.50', async () => {
    expect(regionalImageHoldMicros(geminiService)).toBe(REGIONAL_CROP_1K_HOLD_MICROS);
    expect(regionalImageHoldMicros({ ...geminiService, executionRevision: 'gemini-image-2k-v4' })).toBe(200_000);
    // An automatic-size recipient steps a long crop up to 2K and reserves $0.20, so that is what its control shows.
    expect(regionalImageHoldMicros({ ...geminiService, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' })).toBe(200_000);
    expect(regionalImageHoldMicros({ ...geminiService, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4-nb3-v1' })).toBe(200_000);
    window.history.replaceState(null, '', `/#engine=${'ab'.repeat(32)}`);
    act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
    const doc = createBlankDocument(4, 4, 'Photo');
    act(() => {
      useEditorStore.setState({ document: doc });
      const mask = new Float32Array(16);
      mask[5] = 1;
      mask[6] = 1;
      setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: doc.width, height: doc.height }, mask);
    });
    const task = makeController();
    const counters = { reached: 0, regionalCapApplied: 0, adversarialLowBlocked: 0, wholePhotoKeptFullHold: 0 };
    try {
      render(
        <GeneralImageTaskPanel
          initialGoal="Remove the badge"
          confirmFromAsk
          onClose={vi.fn()}
          pairWorker={vi.fn(async () => ({ controller: task.controller, status: geminiWorker }))}
          readAsset={vi.fn(async () => null)}
          captureCurrentPhoto={vi.fn(async () => ({ ...captureFixture, selectionMask: { ...sourceAsset, id: 'mask', role: 'mask' as const } }))}
        />,
      );
      counters.reached += 1;
      const limitInput = await screen.findByRole('textbox', { name: SEND_COPY.imageLimit }) as HTMLInputElement;
      await waitFor(() => expect(limitInput.value).toBe('$0.50'));
      // Crop-first, and the outline that goes with the crop, are said in the visible sentence (no pill, no hover-only detail).
      expect(document.querySelector('[data-general-image-send-service-recipient]')?.textContent).toBe('Crops around the marked area, sometimes with an outline of where to edit, and a written instruction based on your words. To remove something, the instruction can name it and up to three things near it. The whole photo needs a separate click.');
      expect(document.querySelector('[data-general-image-send-service-recipient]')?.textContent).toBe(SEND_COPY.imageServiceCropRecipient());
      expect(document.querySelector('[data-general-image-send-recipient-row="image-service"] [data-general-image-send-recipient-name]')?.textContent).toBe('Gemini');
      expect(document.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $0.15');
      const sendButton = screen.getByRole('button', { name: SEND_COPY.sendWithPhoto }) as HTMLButtonElement;
      await waitFor(() => expect(sendButton.disabled).toBe(false));
      counters.regionalCapApplied += 1;

      // Adversarial limit below $0.15 ($0.14) must disable Send fail-closed.
      fireEvent.focus(limitInput);
      fireEvent.change(limitInput, { target: { value: '0.14' } });
      fireEvent.blur(limitInput);
      expect(sendButton.disabled).toBe(true);
      expect(screen.getByText(SEND_COPY.allowanceTooLow('$0.14', '$0.15'))).toBeTruthy();
      counters.adversarialLowBlocked += 1;

      // Restore $0.50 quick-Ask cap, start, and verify whole-photo confirmation still discloses the full $1.50 hold.
      fireEvent.focus(limitInput);
      fireEvent.change(limitInput, { target: { value: '0.50' } });
      fireEvent.blur(limitInput);
      await waitFor(() => expect(sendButton.disabled).toBe(false));
      fireEvent.click(sendButton);
      await waitFor(() => expect(task.controller.start).toHaveBeenCalledWith(expect.objectContaining({
        maxImageCostMicros: QUICK_ASK_REGIONAL_IMAGE_ALLOWANCE_MICROS,
      })));

      act(() => {
        task.setView({
          ...idleView,
          taskId: 'task-1',
          assignmentId: 'asg-1',
          phase: 'needs-input',
          source: sourceAsset,
          question: { text: 'Show me the area to edit', options: [], needsArea: true, canAuthorizeWholePhoto: true },
          pendingPaidTurn: { remainingImages: 1, pausedProposalImages: 1 },
        });
      });
      expect(document.querySelector('[data-general-image-paid-hold="whole-photo-confirm"]')?.textContent).toBe('Never more than $1.50');
      counters.wholePhotoKeptFullHold += 1;

      expect(counters.reached).toBeGreaterThan(0);
      expect(counters.regionalCapApplied).toBeGreaterThan(0);
      expect(counters.adversarialLowBlocked).toBeGreaterThan(0);
      expect(counters.wholePhotoKeptFullHold).toBeGreaterThan(0);
    } finally {
      resetAskAreaState();
      act(() => useEditorStore.setState({ document: null }));
    }
  });
});
