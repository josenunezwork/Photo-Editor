// @vitest-environment jsdom
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageFollowups as Followups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_SCREEN_PAID_ROUTES } from '@/lib/automation/generalImage/paidActionDisclosure';
import { declaredExtraPaidSlots, turnMaySendGraphicPrint } from '@/lib/automation/generalImage/paidTurnCalls';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from './generalImageActionCopy';
import { GeneralImageActionBar } from './GeneralImageActionBar';
import { GeneralImageFailedOptions } from './GeneralImageFailedOptions';
import { AGY_PLAN_REQUEST } from '@/lib/shell/agyPlan';
import { GeneralImageFollowups } from './GeneralImageFollowups';
import { GeneralImageRetry } from './GeneralImageRetry';
import { GeneralImageSendCard } from './GeneralImageSendCard';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import {
  GENERAL_IMAGE_PAID_CONTROLLER_METHODS,
  GENERAL_IMAGE_PAID_ENTRY_POINTS,
  describePendingPaidAction,
  formatPendingPaidActionDisclosure,
  formatSendCardPaidHoldDisclosure,
  generalImagePaidHoldSummary,
  pendingPaidActionSummary,
} from './generalImagePaidDisclosure';
import { GENERAL_IMAGE_COPY as COPY, generalImageAllowanceInsufficientReason, generalImageAssignmentCostDisclosure } from './generalImageCopy';
import { generalImageAllowanceCopy, generalImageModelAllowanceCopy } from './generalImageSetupCopy';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCapture,
  type GeneralImageTaskController,
  type GeneralImageTaskView,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';
// Loaded with the file: these modules would otherwise load inside a test's own wait.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import '@/ui/automation/agentRun/generalImage/EngineDoor';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));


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
});

const UI_DIR = join(process.cwd(), 'src/ui/automation/agentRun/generalImage');

function makeQuestionView(): GeneralImageTaskView {
  return {
    taskId: 'task-q',
    assignmentId: 'asg-q',
    step: 1,
    requirements: [],
    steps: [],
    source: null,
    canContinue: false,
    canProceed: false,
    transitionPending: false,
    phase: 'needs-input',
    pace: 'until-accepted',
    holdRequested: false,
    holdPoint: null,
    pendingDirection: null,
    activeRequest: null,
    startedAt: 1000,
    deadlineAt: 61_000,
    tasks: [],
    notice: null,
    activeRequirementIds: [],
    intentRevision: 0,
    goal: 'Make the sky dramatic',
    journal: [],
    observations: [],
    candidates: [],
    selectedCandidateId: null,
    incumbentCandidateId: null,
    attempts: [],
    noProgressStreak: 0,
    question: { text: 'Warm sunset or stormy clouds?', options: ['Warm sunset', 'Stormy clouds'] },
    summary: '',
    unmet: [],
    experiments: 0,
    inspections: 0,
    modelCalls: 1,
    imageCostMicros: 0,
    modelCostMicros: 100,
    modelAllowanceMicros: 500_000,
    modelReceipts: [],
    error: null,
  };
}

describe('paid hold disclosure registry and rendering coverage', () => {
  it('declares every paid controller method in GENERAL_IMAGE_PAID_ENTRY_POINTS and enforces shared disclosure in every UI caller', () => {
    // 1. Every paid controller method must be covered by at least one declared entry point.
    const coveredMethods = new Set<string>(GENERAL_IMAGE_PAID_ENTRY_POINTS.flatMap(entry => [...entry.controllerMethods]));
    for (const method of GENERAL_IMAGE_PAID_CONTROLLER_METHODS) {
      expect(coveredMethods.has(method)).toBe(true);
    }

    // 2. Every declared UI component in the table must render GeneralImagePaidHoldDisclosure with its registered entry id.
    //    'make-three' and 'try-more' are retired: no controller implements continueWithThreeOptions / tryThreeMore since
    //    the paid best-of-N was removed, so no UI may offer them; their registry rows stay until the shared table drops them.
    const retiredEntries = new Set<string>(['make-three', 'try-more']);
    for (const entry of GENERAL_IMAGE_PAID_ENTRY_POINTS) {
      if (retiredEntries.has(entry.id)) {
        expect(readFileSync(join(UI_DIR, entry.component), 'utf8')).not.toMatch(new RegExp(`entry=["']${entry.id}["']`));
        continue;
      }
      const source = readFileSync(join(UI_DIR, entry.component), 'utf8');
      expect(source).toContain('GeneralImagePaidHoldDisclosure');
      expect(source).toMatch(new RegExp(`entry=["']${entry.id}["']`));
    }

    // 3. Source-scan all non-test UI files under src/ui/automation/agentRun/generalImage/:
    //    any file that invokes a paid controller/followup method MUST be declared in GENERAL_IMAGE_PAID_ENTRY_POINTS
    //    and render GeneralImagePaidHoldDisclosure (or delegate exclusively to a declared component).
    const registeredComponents = new Set<string>(GENERAL_IMAGE_PAID_ENTRY_POINTS.map(entry => entry.component));
    const methodPatterns = [
      /controller\??\.(start|answer|authorizeWholePhoto|correct|steer|resume|proceed|continueAssignment|continueWithThreeOptions|tryThreeMore|retryFailedOption)(?:\?\.)?\(/,
      /(?:session|followups)\??\.send(?:\?\.)?\(/,
    ];
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) {
          if (name === 'collection') continue;
          files.push(...walk(full));
        } else if ((name.endsWith('.ts') || name.endsWith('.tsx')) && !name.includes('.test.')) {
          files.push(full);
        }
      }
      return files;
    };
    for (const file of walk(UI_DIR)) {
      const text = readFileSync(file, 'utf8');
      const rel = relative(UI_DIR, file).replace(/\\/g, '/');
      if (methodPatterns.some(pattern => pattern.test(text))) {
        expect(registeredComponents.has(rel)).toBe(true);
        expect(text).toContain('GeneralImagePaidHoldDisclosure');
      }
    }

    // 4. GeneralImageCanvasResult must pass a paid hold notice into GeneralImageRetry for canvas corrections.
    const canvasResultSource = readFileSync(join(UI_DIR, 'GeneralImageCanvasResult.tsx'), 'utf8');
    expect(canvasResultSource).toMatch(/<GeneralImageRetry[^>]*imageHoldNotice=/);
  });

  it('renders the shared hold summary for follow-up chips, canvas correction, Answer path, Try 3 More, and Retry Option', () => {
    const oneImageHold = generalImagePaidHoldSummary(1, 1_500_000);
    const threeImageHold = generalImagePaidHoldSummary(3, 1_500_000);
    expect(oneImageHold).toBe('Never more than $1.50');
    expect(threeImageHold).toBe('3 images · never more than $4.50');

    // Follow-up chips
    const session: Followups = {
      snapshot: () => ({
        count: 1,
        selected: 1,
        strength: 1,
        busy: false,
        notice: null,
        goal: 'Clean up the table',
        remainingModelCostMicros: 500_000,
        remainingImageCostMicros: 1_952_877,
        imageRouteAvailable: true,
      }),
      capture: () => null,
      pixels: () => null,
      send: vi.fn(async () => {}),
      select: vi.fn(),
      strength: vi.fn(),
      discard: vi.fn(),
      onKeptRequest: vi.fn(),
    };
    const { container: followContainer } = render(
      <GeneralImageFollowups session={session} paidHoldSummary={oneImageHold} />,
    );
    expect(followContainer.querySelector('[data-general-image-paid-hold="followup-chips"]')?.textContent).toBe(COPY.possibleFollowupHold(oneImageHold));
    // Remaining-balance copy in follow-ups uses the shared money formatter (floors fractional cents to 3 decimals).
    expect(followContainer.textContent).toContain(formatGeneralImageMoney(1_952_877, 'left'));
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_FOLLOWUP_COPY.retry }));
    expect(session.send).toHaveBeenCalledTimes(1);
    cleanup();
    const spent = (micros: number, agyPlan: boolean) => {
      const { container } = render(<GeneralImageFollowups session={session} paidHoldSummary={oneImageHold} imageSpentMicros={micros} agyPlan={agyPlan} />);
      const text = container.querySelector('[data-general-image-spent]')?.textContent;
      cleanup();
      return text;
    };
    expect(spent(0, false)).toBe(' · nothing charged yet');
    // After an Antigravity picture the app knows only what it charged itself.
    expect(spent(0, true)).toBe(` · ${AGY_PLAN_REQUEST}`);
    expect(spent(130_000, true)).toBe(` · $0.13 charged so far. ${AGY_PLAN_REQUEST}`);
    // Beside one picture, sold at a few cents, no pass at a planner's price is offered.
    expect(render(<GeneralImageFollowups session={session} paidHoldSummary={oneImageHold} onePicture />).container.childElementCount).toBe(0);
    cleanup();

    // Canvas correction (GeneralImageRetry)
    const onCorrection = vi.fn();
    const { container: retryContainer } = render(
      <GeneralImageRetry busy={false} imageHoldNotice={oneImageHold} onCorrection={onCorrection} />,
    );
    expect(retryContainer.querySelector('[data-general-image-paid-hold="canvas-correction"]')?.textContent).toBe(oneImageHold);
    cleanup();

    // Answer path in GeneralImageActionBar
    const { container: answerContainer } = render(
      <GeneralImageActionBar
        view={makeQuestionView()}
        selected={null}
        direction="Warm sunset"
        onDirectionChange={vi.fn()}
        answerDescriptionId={null}
        startDisabledReason={null}
        sendHoldSummary={oneImageHold}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onHold={vi.fn()}
        onCancelHold={vi.fn()}
        onResume={vi.fn()}
        onSendDirection={vi.fn()}
        onWithdrawDirection={vi.fn()}
        onKeep={vi.fn()}
        onProceed={vi.fn()}
        onContinue={vi.fn()}
        onNewTask={vi.fn()}
        onAnswer={vi.fn()}
        busy={false}
      />,
    );
    expect(answerContainer.querySelector('[data-general-image-paid-hold="answer"]')?.textContent).toBe(oneImageHold);
    cleanup();

    // Send card (GeneralImageSendCard): single money line derived from describePendingPaidAction + remaining allowance + optional typical cost.
    const sendCardWorker: GeneralImageWorkerStatus = {
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-send-card',
      runtime: 'ready',
      provider: 'codex-cli',
      model: 'gpt-6.2-sol',
      providerReady: true,
      modelRouting: {
        ...GENERAL_IMAGE_TEST_POLICY,
        plannerProvider: 'codex-cli',
        plannerAdapterRevision: 'codex-cli-exec-json-v1',
      },
      imageService: {
        provider: 'gemini',
        model: 'gemini-nano-banana-2.1',
        maxCostMicrosPerCall: 1_500_000,
        executionRevision: 'gemini-image-jpeg-v4',
      },
    };
    const { container: sendCardContainer, rerender: rerenderSendCard } = render(
      <GeneralImageSendCard
        goal="Clean up the sign"
        worker={sendCardWorker}
        photoUrl="data:image/png;base64,AA=="
        maxModelCostMicros={1_500_000}
        allowImageServices
        maxImageCostMicros={2_000_000}
        remainingImageAllowanceMicros={2_000_000}
        paidHoldSummary={oneImageHold}
        sending={false}
        blockedReason={null}
        onSend={vi.fn()}
        onMoreOptions={vi.fn()}
      />,
    );
    const sendCardHoldText = sendCardContainer.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent;
    expect(sendCardHoldText).toBe(formatSendCardPaidHoldDisclosure(oneImageHold, null));
    expect(sendCardHoldText).toContain(oneImageHold);
    rerenderSendCard(
      <GeneralImageSendCard
        goal="Clean up the sign"
        worker={sendCardWorker}
        photoUrl="data:image/png;base64,AA=="
        maxModelCostMicros={1_500_000}
        allowImageServices
        maxImageCostMicros={6_000_000}
        remainingImageAllowanceMicros={6_000_000}
        paidHoldSummary={threeImageHold}
        sending={false}
        blockedReason={null}
        onSend={vi.fn()}
        onMoreOptions={vi.fn()}
      />,
    );
    const sendCardThreeText = sendCardContainer.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent;
    expect(sendCardThreeText).toBe(formatSendCardPaidHoldDisclosure(threeImageHold, null));
    expect(sendCardThreeText).toContain(threeImageHold);
    cleanup();

    // Retry Option in GeneralImageFailedOptions
    const { container: failedContainer } = render(
      <GeneralImageFailedOptions
        failures={[{ option: 2, kind: 'unknown', dispatch: 'notSent' }]}
        cost={1_500_000}
        remaining={2_000_000}
        busy={false}
        onRetry={vi.fn()}
      />,
    );
    expect(failedContainer.querySelector('[data-general-image-paid-hold="retry-option"]')?.textContent).toBe(oneImageHold);
    cleanup();

    // Remaining-balance copy helpers all use the shared money formatter.
    expect(generalImageAllowanceInsufficientReason(1_952_877, 2_000_000, 1_500_000, 1))
      .toContain(formatGeneralImageMoney(1_952_877, 'left'));
    expect(generalImageAssignmentCostDisclosure(47_123, 2_000_000, null))
      .toContain(formatGeneralImageMoney(1_952_877, 'left'));
    expect(generalImageModelAllowanceCopy(47_123, 2_000_000))
      .toContain(formatGeneralImageMoney(1_952_877, 'left'));
    expect(generalImageAllowanceCopy(47_123, 2_000_000))
      .toContain(formatGeneralImageMoney(1_952_877, 'left'));
  });

  it('discloses one image for Let It See and the current turn limit for Answer in GeneralImageTaskPanel', async () => {
    const sourcePixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
    const sourceAsset: GeneralImageAsset = { id: 'src-1', name: 'photo.png', role: 'source', ...sourcePixels };
    const captureFixture: GeneralImageCapture = {
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
    };
    const worker: GeneralImageWorkerStatus = {
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-gemini',
      runtime: 'ready',
      provider: 'codex-cli',
      model: 'gpt-6.2-sol',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: {
        provider: 'gemini',
        model: 'gemini-nano-banana-2.1',
        maxCostMicrosPerCall: 1_500_000,
        executionRevision: 'gemini-image-jpeg-v4',
      },
    };
    // As GeneralImageTaskHost renders it (the screen routes, near-miss call on) and without routes.
    for (const [count, paidRoutes] of [[1, undefined], [3, undefined], [1, GENERAL_IMAGE_SCREEN_PAID_ROUTES]] as const) {
      let view: GeneralImageTaskView = {
        ...makeQuestionView(),
        taskId: null,
        assignmentId: null,
        phase: 'idle',
        question: null,
      };
      const listeners = new Set<() => void>();
      const setView = (next: GeneralImageTaskView) => {
        view = next;
        for (const l of listeners) l();
      };
      const controller: GeneralImageTaskController = {
        getSnapshot: () => view,
        subscribe: l => { listeners.add(l); return () => { listeners.delete(l); }; },
        start: vi.fn(async () => {
          setView({
            ...makeQuestionView(),
            taskId: 'task-blind',
            assignmentId: 'asg-blind',
            source: sourceAsset,
            humanCandidates: count === 3,
            pendingPaidTurn: { remainingImages: count, pausedProposalImages: null },
          });
        }),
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
        clearUnconfirmedHold: vi.fn(async () => true),
        setAssignmentAllowance: vi.fn(async () => true),
        resetUnreadableSpendLedger: vi.fn(async () => true),
        refreshSpendLedger: vi.fn(async () => true),
        stop: vi.fn(),
        dispose: vi.fn(),
      };
      const { container } = render(
        <GeneralImageTaskPanel
          paidRoutes={paidRoutes}
          initialGoal="Make the sky dramatic"
          onClose={vi.fn()}
          pairWorker={vi.fn(async () => ({ controller, status: worker }))}
          readAsset={vi.fn(async () => null)}
          captureCurrentPhoto={vi.fn(async () => captureFixture)}
        />,
      );
      fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
      await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
      const allowanceInput = screen.getByLabelText(SETUP_COPY.maximumCost) as HTMLInputElement;
      fireEvent.change(allowanceInput, { target: { value: '5.00' } });
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: COPY.start }));
      });
      await waitFor(() => expect(container.querySelector('[data-general-image-paid-hold="let-it-see"]')).toBeTruthy());
      // Let It See begins a Start turn: with the screen routes it is planned with the near-miss slot, so up to 2 tries.
      expect(container.querySelector('[data-general-image-paid-hold="let-it-see"]')?.textContent)
        .toBe(paidRoutes ? formatPendingPaidActionDisclosure({ images: 1, tries: 2, heldMicros: 1_500_000 + 200_000 }) : generalImagePaidHoldSummary(1, 1_500_000));
      expect(container.querySelector('[data-general-image-paid-hold="question-answer"]')?.textContent)
        .toBe(generalImagePaidHoldSummary(count, 1_500_000));
      expect(container.querySelector('[data-general-image-paid-hold="answer"]')?.textContent)
        .toBe(generalImagePaidHoldSummary(count, 1_500_000));
      cleanup();
    }
  });

  it('derives whole-photo confirmation (3 images / $4.50 after Three Options) and Answer from describePendingPaidAction', async () => {
    const perImageMicros = 1_500_000;
    const wholePhotoThreeView: GeneralImageTaskView = {
      ...makeQuestionView(),
      taskId: 'task-wp-3',
      assignmentId: 'asg-wp-3',
      humanCandidates: true,
      pendingPaidTurn: { remainingImages: 3, pausedProposalImages: 3 },
      question: {
        text: 'Show the area to edit',
        detail: 'Pick an area or let the engine edit the whole photo.',
        options: [],
        needsArea: true,
        canAuthorizeWholePhoto: true,
      },
    };
    expect(describePendingPaidAction({
      entry: 'whole-photo-confirm',
      allowImageServices: true,
      perImageMicros,
      view: wholePhotoThreeView,
    })).toEqual({ images: 3, heldMicros: 4_500_000 });
    expect(describePendingPaidAction({
      entry: 'answer',
      allowImageServices: true,
      perImageMicros,
      view: { ...makeQuestionView(), pendingPaidTurn: { remainingImages: 2, pausedProposalImages: null } },
    })).toEqual({ images: 2, heldMicros: 3_000_000 });
    expect(describePendingPaidAction({
      entry: 'answer',
      allowImageServices: true,
      perImageMicros,
      view: { ...makeQuestionView(), pendingPaidTurn: { remainingImages: 0, pausedProposalImages: null } },
    })).toEqual({ images: 0, heldMicros: 0 });

    const sourcePixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
    const sourceAsset: GeneralImageAsset = { id: 'src-1', name: 'photo.png', role: 'source', ...sourcePixels };
    const captureFixture: GeneralImageCapture = {
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
    };
    const worker: GeneralImageWorkerStatus = {
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-gemini',
      runtime: 'ready',
      provider: 'codex-cli',
      model: 'gpt-6.2-sol',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: {
        provider: 'gemini',
        model: 'gemini-nano-banana-2.1',
        maxCostMicrosPerCall: perImageMicros,
        executionRevision: 'gemini-image-jpeg-v4',
      },
    };
    let view: GeneralImageTaskView = {
      ...makeQuestionView(),
      taskId: null,
      assignmentId: null,
      phase: 'idle',
      question: null,
    };
    const listeners = new Set<() => void>();
    const setView = (next: GeneralImageTaskView) => {
      view = next;
      for (const l of listeners) l();
    };
    const controller: GeneralImageTaskController = {
      getSnapshot: () => view,
      subscribe: l => { listeners.add(l); return () => { listeners.delete(l); }; },
      start: vi.fn(async () => { setView({ ...wholePhotoThreeView, source: sourceAsset }); }),
      authorizeWholePhoto: vi.fn(async () => undefined),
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
      clearUnconfirmedHold: vi.fn(async () => true),
      setAssignmentAllowance: vi.fn(async () => true),
      resetUnreadableSpendLedger: vi.fn(async () => true),
      refreshSpendLedger: vi.fn(async () => true),
      stop: vi.fn(),
      dispose: vi.fn(),
    };
    const { container } = render(
      <GeneralImageTaskPanel
        initialGoal="Replace the sky"
        onClose={vi.fn()}
        pairWorker={vi.fn(async () => ({ controller, status: worker }))}
        readAsset={vi.fn(async () => null)}
        captureCurrentPhoto={vi.fn(async () => captureFixture)}
      />,
    );
    fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
    await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
    expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
    fireEvent.change(screen.getByLabelText(SETUP_COPY.maximumCost), { target: { value: '6.00' } });
    await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: COPY.start }));
    });
    await waitFor(() => expect(container.querySelector('[data-general-image-whole-photo-control="true"]')).toBeTruthy());
    expect(container.querySelector('[data-general-image-paid-hold="whole-photo-confirm"]')?.textContent)
      .toBe('3 images · never more than $4.50');
    expect(container.querySelector('[data-general-image-paid-hold="answer"]')?.textContent)
      .toBe('3 images · never more than $4.50');
  });

  it('words a turn with extra call slots as one image, its tries and their total hold; one image exactly as before', () => {
    const summary = (extra: readonly ('regional' | 'whole-photo')[] | undefined, remainingAllowanceMicros: number, perImageMicros = 1_500_000) => pendingPaidActionSummary({
      entry: 'send-card', allowImageServices: true, perImageMicros, remainingAllowanceMicros, maxCallHoldMicros: 1_500_000,
      view: { ...makeQuestionView(), ...(extra === undefined ? {} : { paidStartExtraSlots: extra }) },
    });
    // One call: the sentence is byte-identical to the one shown before turns could make more.
    expect(summary(undefined, 2_000_000)).toBe('Never more than $1.50');
    expect(summary(undefined, 2_000_000)).toBe(generalImagePaidHoldSummary(1, 1_500_000));
    expect(summary([], 2_000_000)).toBe('Never more than $1.50');
    // A regional retry beside a whole-photo first call, inside the default $2.00 allowance.
    expect(summary(['regional'], 2_000_000)).toBe('Up to 2 tries · never more than $1.70');
    expect(summary(['regional', 'regional'], 2_000_000)).toBe('Up to 3 tries · never more than $1.90');
    expect(summary(['regional'], 2_000_000, 200_000)).toBe('Up to 2 tries · never more than $0.40');
    // The hold shown never exceeds what is left: the turn is shown, and planned, without the slot, and the line
    // says one try rather than silently reading like a turn that never had a second.
    expect(summary(['regional'], 1_699_999)).toBe('1 try · never more than $1.50');
    expect(summary(['regional', 'regional'], 1_899_999)).toBe('Up to 2 tries · never more than $1.70');
    for (const remaining of [0, 1_500_000, 1_699_999, 1_700_000, 10_000_000]) expect(summary(['regional'], remaining)).toMatch(/^(?:1 try|Up to 2 tries) · /u);
    expect(formatSendCardPaidHoldDisclosure(summary(undefined, 2_000_000), 2_000_000))
      .toBe('Never more than $1.50 · $2.00 left');
    expect(formatSendCardPaidHoldDisclosure(summary(['regional'], 2_000_000), 2_000_000))
      .toBe('Up to 2 tries · never more than $1.70 · $2.00 left');
    // Inside the turn: the first call is spent, one regional slot is still free.
    const during = (remainingImages: number, remainingExtraHolds?: readonly number[]) => pendingPaidActionSummary({
      entry: 'answer', allowImageServices: true, perImageMicros: 1_500_000,
      view: { ...makeQuestionView(), pendingPaidTurn: { remainingImages, pausedProposalImages: null, ...(remainingExtraHolds ? { remainingExtraHolds } : {}) } },
    });
    expect(during(2, [200_000])).toBe('Up to 2 tries · never more than $1.70');
    expect(during(1, [200_000])).toBe('1 try · never more than $0.20');
    expect(during(1)).toBe('Never more than $1.50');
  });

  it('counts the graphic print\'s retry beside Start only when the form carries a graphic approved for sending', () => {
    const graphic = { id: 'g1', role: 'reference' }, source = { id: 'source', role: 'source' };
    const line = (form: Parameters<typeof turnMaySendGraphicPrint>[0], perImageMicros = 1_500_000, remainingAllowanceMicros = 2_000_000, entry: 'start' | 'send-card' = 'start') => pendingPaidActionSummary({
      entry, allowImageServices: true, perImageMicros, remainingAllowanceMicros, maxCallHoldMicros: 1_500_000, view: null,
      startExtraSlots: declaredExtraPaidSlots({ graphicPrintRetry: turnMaySendGraphicPrint(form) }),
    }, 130_000);
    const before = (perImageMicros = 1_500_000) => pendingPaidActionSummary({ entry: 'start', allowImageServices: true, perImageMicros, remainingAllowanceMicros: 2_000_000, maxCallHoldMicros: 1_500_000, view: null }, 130_000);
    // No graphic, or a graphic that is attached but not ticked for sending: the line is the one-call line, byte for byte.
    for (const form of [{ assets: [source] }, { assets: [source, graphic] }, { assets: [source, graphic], approvedImageReferences: [] }]) {
      expect(line(form)).toBe(before());
      expect(line(form)).toBe(generalImagePaidHoldSummary(1, 1_500_000, 130_000));
      expect(line(form, 150_000)).toBe(before(150_000));
    }
    expect(before()).toBe('About $0.13 · never more than $1.50');
    // An approved graphic at the code defaults ($1.50 per image, $2.00 allowance): two tries, the two holds summed.
    const approved = { assets: [source, graphic], approvedImageReferences: [{ assetId: 'g1' }] };
    expect(line(approved)).toBe('Up to 2 tries · about $0.13 · never more than $1.70');
    expect(formatSendCardPaidHoldDisclosure(line(approved, 1_500_000, 2_000_000, 'send-card'), 2_000_000)).toBe('Up to 2 tries · about $0.13 · never more than $1.70 · $2.00 left');
    // A $0.50 per-image ceiling; and a marked area inside the $0.50 quick allowance.
    expect(pendingPaidActionSummary({ entry: 'start', allowImageServices: true, perImageMicros: 500_000, remainingAllowanceMicros: 2_000_000, maxCallHoldMicros: 500_000, view: null, startExtraSlots: ['regional'] }))
      .toBe('Up to 2 tries · never more than $0.70');
    expect(line(approved, 200_000, 500_000)).toBe('Up to 2 tries · about $0.13 · never more than $0.40');
    // The allowance covers one call only: one try, said so.
    expect(line(approved, 1_500_000, 1_699_999)).toBe('1 try · about $0.13 · never more than $1.50');
  });

  it('Three Options + new direction while the planner is slow discloses 3 images ($4.50) on Send and matches the revised turn dispatch', async () => {
    const perImageMicros = 1_500_000;
    // Unit check on describePendingPaidAction: Send uses the active turn's remaining image count.
    expect(describePendingPaidAction({
      entry: 'send',
      allowImageServices: true,
      perImageMicros,
      view: { ...makeQuestionView(), phase: 'planning', pendingPaidTurn: { remainingImages: 3, pausedProposalImages: null } },
    })).toEqual({ images: 3, heldMicros: 4_500_000 });
    expect(describePendingPaidAction({
      entry: 'send',
      allowImageServices: true,
      perImageMicros,
      view: { ...makeQuestionView(), phase: 'experimenting', pendingPaidTurn: { remainingImages: 2, pausedProposalImages: null } },
    })).toEqual({ images: 2, heldMicros: 3_000_000 });
    expect(describePendingPaidAction({
      entry: 'send',
      allowImageServices: true,
      perImageMicros,
      view: { ...makeQuestionView(), phase: 'ready', humanCandidates: true, pendingPaidTurn: { remainingImages: 0, pausedProposalImages: null } },
    })).toEqual({ images: 1, heldMicros: 1_500_000 });
    expect(describePendingPaidAction({
      entry: 'send',
      allowImageServices: true,
      perImageMicros,
      view: { ...makeQuestionView(), phase: 'experimenting', imageVariantsPending: true, humanCandidates: true, pendingPaidTurn: { remainingImages: 0, pausedProposalImages: null } },
    })).toEqual({ images: 1, heldMicros: 1_500_000 });

    // Full panel + real controller reproduction: single-draft paid edit, previews, selected area, slow planner.
    const sourcePixels = encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))!;
    const sourceAsset: GeneralImageAsset = { id: 'source', name: 'photo.png', role: 'source', ...sourcePixels };
    const maskBytes = new Uint8Array(4 * 2 * 4);
    for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
    const areaCapture: GeneralImageCapture = {
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: sourceAsset,
      selectionMask: { id: 'mask', name: 'mask.png', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! },
      areaOrigin: 'person',
    };
    const workerStatus: GeneralImageWorkerStatus = {
      ...candidateFixtureStatus,
      imageService: { ...candidateFixtureStatus.imageService, maxCostMicrosPerCall: perImageMicros },
    };
    let resolveSlowPlanner!: () => void;
    let firstPlannerStarted!: () => void;
    const plannerStarted = new Promise<void>(resolve => { firstPlannerStarted = resolve; });
    let plannerCalls = 0;
    let dispatchedCount = 0;
    let dispatchedHeldMicros = 0;
    let taskSeq = 0;
    const editedBytes = new Uint8Array(4 * 2 * 4).fill(120);
    for (let i = 0; i < 4; i += 1) editedBytes[i * 4] = 160;
    const editedPixels = encodeGeneralImagePixels(4, 2, editedBytes)!;
    const worker: import('@/lib/automation/generalImage/types').GeneralImageWorkerPort = {
      status: vi.fn(async () => workerStatus),
      propose: vi.fn(async (req: import('@/lib/automation/generalImage/types').GeneralImageModelRequest) => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Looks good.' });
        }
        plannerCalls += 1;
        const turn = generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Edit sky.', layerId: 'l-1' }],
          queries: [],
          pre: [{
            id: 'l-1',
            kind: 'patch',
            where: { part: 'whole-photo' },
            source: { generative: { prompt: plannerCalls === 1 ? 'Initial dramatic sky' : 'Make it warmer at sunset', refs: [] } },
            detail: 'none',
          }],
          reframe: null,
          post: [],
          summary: 'Edit sky.',
        });
        if (plannerCalls === 1) {
          firstPlannerStarted();
          return await new Promise<ReturnType<typeof generalImageTestTurn>>(resolve => {
            resolveSlowPlanner = () => resolve(turn);
          });
        }
        return turn;
      }),
      experiment: vi.fn(async () => { throw new Error('unused'); }),
      imageEdit: vi.fn(async req => {
        dispatchedCount += 1;
        dispatchedHeldMicros += req.maxCostMicros;
        return { pixels: editedPixels, summary: 'Edited sky.', measurements: {}, chargedMicros: 50_000, costStatus: 'actual' as const, reservedMicros: req.maxCostMicros };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: import('@/lib/automation/generalImage/types').GeneralImageCanvasPort = {
      capture: vi.fn(async () => areaCapture),
      publish: vi.fn(async () => ({ status: 'invalid' as const })),
    };
    const controller = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => `slow-plan-${++taskSeq}`,
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });

    try {
      const { container } = render(
        <GeneralImageTaskPanel
          initialGoal="Use the image model to make the sky dramatic"
          onClose={vi.fn()}
          pairWorker={vi.fn(async () => ({ controller, status: workerStatus }))}
          readAsset={vi.fn(async () => null)}
          captureCurrentPhoto={vi.fn(async () => areaCapture)}
        />,
      );
      fireEvent.change(screen.getByLabelText(SETUP_COPY.pairingAddress), { target: { value: 'http://127.0.0.1:48732#token' } });
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.checkWorker }));
      await waitFor(() => expect(screen.getByText(SETUP_COPY.workerReady)).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.useCurrentPhoto }));
      fireEvent.click(screen.getByRole('checkbox', { name: SETUP_COPY.previews }));
      expect(screen.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent })).toHaveProperty('checked', true);
      fireEvent.change(screen.getByLabelText(SETUP_COPY.maximumCost), { target: { value: '6.00' } });
      await waitFor(() => expect(screen.getByRole('button', { name: COPY.start })).toHaveProperty('disabled', false));
      fireEvent.click(screen.getByRole('button', { name: COPY.start }));
      await plannerStarted;
      await waitFor(() => expect(container.querySelector('[data-general-image-paid-hold="send"]')).toBeTruthy(), { timeout: 1000 });

      // Enter a new direction while the planner is slow -> Send must disclose 1 image · up to $1.50 held.
      const directionInput = screen.getByLabelText(ACTION_COPY.direction) as HTMLInputElement;
      fireEvent.change(directionInput, { target: { value: 'Use the image model to make it warmer at sunset' } });
      expect(container.querySelector('[data-general-image-paid-hold="send"]')?.textContent)
        .toBe('Never more than $1.50');

      fireEvent.click(screen.getByRole('button', { name: COPY.sendDirection }));
      resolveSlowPlanner();

      // Send agreed to the hold, not to the whole photo of a marked-area request: that has its own button.
      const sendWhole = await screen.findByRole('button', { name: PIXEL_LOCK_COPY.wholePhotoHoldOption });
      expect(dispatchedCount).toBe(0);
      fireEvent.click(sendWhole);
      await waitFor(() => expect(dispatchedCount).toBe(1), { timeout: 1000 });
      expect(dispatchedHeldMicros).toBe(1_500_000);
    } finally {
      controller.dispose();
    }
  });
});
