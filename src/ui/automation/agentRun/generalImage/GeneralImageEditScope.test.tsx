// @vitest-environment jsdom
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GeneralImageSendCard } from './GeneralImageSendCard';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

afterEach(cleanup);

function readyWorker(): GeneralImageWorkerStatus {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker-test',
    runtime: 'ready',
    provider: 'openai',
    model: 'gpt-test',
    providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY,
    imageService: { provider: 'gemini', model: 'gemini-image', maxCostMicrosPerCall: 150_000, executionRevision: 'rev-1' },
  };
}

function makePausedView(): GeneralImageTaskView {
  return {
    taskId: 'task-ui-scope',
    assignmentId: 'assign-1',
    step: 1,
    phase: 'needs-input',
    terminalReason: 'needs-input',
    modelRefusalCause: null,
    pace: 'until-accepted',
    holdRequested: false,
    holdPoint: null,
    transitionPending: false,
    activeRequest: null,
    goal: 'Blur the background',
    source: null,
    requirements: [],
    activeRequirementIds: [],
    candidates: [],
    selectedCandidateId: null,
    incumbentCandidateId: null,
    summary: '',
    unmet: [],
    question: {
      text: PIXEL_LOCK_COPY.showAreaHeadline,
      detail: PIXEL_LOCK_COPY.showAreaBody,
      options: [],
      needsArea: true,
      canAuthorizeWholePhoto: true,
    },
    error: null,
    notice: null,
    steps: [],
    tasks: [],
    journal: [],
    observations: [],
    attempts: [],
    experiments: 0,
    imageCostMicros: 0,
    modelCostMicros: 0,
    modelAllowanceMicros: 1_500_000,
    modelCalls: 1,
    inspections: 0,
    modelReceipts: [],
    intentRevision: 0,
    pendingDirection: null,
    noProgressStreak: 0,
    startedAt: Date.now(),
    deadlineAt: Date.now() + 60_000,
    canContinue: false,
    canProceed: false,
  };
}

describe('edit scope UI controls', () => {
  it('renders Point, Brush, and the dedicated whole-photo click control and calls authorizeWholePhoto (not answer)', async () => {
    const view = makePausedView();
    const authorizeWholePhoto = vi.fn().mockResolvedValue(undefined);
    const answer = vi.fn().mockResolvedValue(undefined);
    const controller: GeneralImageTaskController = {
      getSnapshot: () => view,
      subscribe: () => () => {},
      start: vi.fn(),
      authorizeWholePhoto,
      answer,
      steer: vi.fn(),
      correct: vi.fn(),
      withdrawDirection: vi.fn(),
      hold: vi.fn(),
      resume: vi.fn(),
      proceed: vi.fn(),
      setPace: vi.fn(),
      selectCandidate: vi.fn(),
      keep: vi.fn(),
      continueAssignment: vi.fn(),
      stop: vi.fn(),
      dispose: vi.fn(),
    };
    const worker = readyWorker();

    render(
      <GeneralImageTaskPanel
        initialGoal="Blur the background"
        initialPairingAddress="http://127.0.0.1:4319"
        onClose={vi.fn()}
        pairWorker={vi.fn().mockResolvedValue({ controller, status: worker })}
        readAsset={vi.fn()}
        captureCurrentPhoto={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    const wholePhotoButton = await screen.findByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption });
    expect(wholePhotoButton.getAttribute('data-general-image-whole-photo-control')).toBe('true');
    expect(screen.getByRole('button', { name: ASK_AREA_COPY.pointToolShort })).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolShort })).toBeTruthy();

    fireEvent.click(wholePhotoButton);
    expect(authorizeWholePhoto).toHaveBeenCalledTimes(1);
    expect(answer).not.toHaveBeenCalled();
  });

  it('shows region count, overlay, and Point/Brush adjust controls on GeneralImageSendCard when a region exists', () => {
    const onAdjustArea = vi.fn();
    render(
      <GeneralImageSendCard
        goal="Fix the window glass"
        worker={readyWorker()}
        photoUrl="data:image/png;base64,AA=="
        maxModelCostMicros={1_500_000}
        regionSummary={GENERAL_IMAGE_COPY.regionDetails(1)}
        regionOverlayUrl="data:image/png;base64,BB=="
        onAdjustArea={onAdjustArea}
        sending={false}
        blockedReason={null}
        onSend={vi.fn()}
        onMoreOptions={vi.fn()}
      />,
    );

    expect(screen.getByText(GENERAL_IMAGE_COPY.regionDetails(1))).toBeTruthy();
    const overlay = screen.getByRole('img', { name: GENERAL_IMAGE_COPY.regionDetails(1) });
    expect(overlay.getAttribute('src')).toBe('data:image/png;base64,BB==');

    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.pointToolShort }));
    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolShort }));
    expect(onAdjustArea).toHaveBeenNthCalledWith(1, 'point');
    expect(onAdjustArea).toHaveBeenNthCalledWith(2, 'brush');
  });

  it('shows detected vs inferred provenance and Point/Brush adjust buttons in GeneralImageRegionStatus', () => {
    const onAdjustArea = vi.fn();
    render(
      <GeneralImageRegionStatus
        regions={[{
          id: 'reg-1',
          taskId: 'task-ui-scope',
          intentEpoch: 0,
          sourceAssetId: 'source',
          sourceSha256: 'b'.repeat(64),
          maskSha256: 'c'.repeat(64),
          width: 100,
          height: 80,
          version: 1,
          bounds: { x: 10, y: 20, width: 100, height: 80 },
          coverage: 0.5,
          provenance: 'model',
          modelId: 'sam3',
          checkpointSha256: 'a'.repeat(64),
          score: 0.9,
          scoreKind: 'predicted-iou',
          parentIds: [],
          overlayPreviewId: 'overlay-1',
          detectionUnion: { instances: 12, basis: 'all-instances', detectedCount: 11, inferredCount: 1 },
        }]}
        capabilities={[]}
        activeRequest={null}
        previews={[{ assetId: 'overlay-1', role: 'region', width: 100, height: 80, dataUrl: 'data:image/png;base64,CC==' }]}
        collapsed={false}
        onAdjustArea={onAdjustArea}
      />,
    );

    expect(screen.getByText(GENERAL_IMAGE_COPY.regionProvenanceSummary(11, 1))).toBeTruthy();
    expect(screen.getByRole('img', { name: GENERAL_IMAGE_COPY.regionOverlay('reg-1') })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolShort }));
    expect(onAdjustArea).toHaveBeenCalledWith('brush');
  });

  it('shows the exact locked-area sentence only when pixelLock is verified, the whole-photo sentence only when whole-photo was chosen, and neither when unverified', async () => {
    const baseCandidate = {
      id: 'cand-1',
      pixels: { width: 2, height: 2, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255)) },
      summary: 'Updated photo',
      measurements: {},
      hardChecks: 'passed' as const,
      measurement: { changedPixels: 2, totalPixels: 4, changedFraction: 0.5, maxChannelDelta: 20, maxOutsideMaskDelta: 0 },
      review: 'accepted' as const,
      reviewSummary: 'Looks good',
      issues: [],
      metRequirementIds: [],
      unmetRequirementIds: [],
    };
    const renderResultView = async (candidate: typeof baseCandidate & { pixelLock?: unknown; editScope?: unknown }) => {
      cleanup();
      const readyView: GeneralImageTaskView = {
        ...makePausedView(),
        phase: 'ready',
        terminalReason: 'accepted',
        question: null,
        candidates: [candidate as never],
        selectedCandidateId: candidate.id,
        incumbentCandidateId: candidate.id,
      };
      const controller: GeneralImageTaskController = {
        getSnapshot: () => readyView,
        subscribe: () => () => {},
        start: vi.fn(),
        authorizeWholePhoto: vi.fn(),
        answer: vi.fn(),
        steer: vi.fn(),
        correct: vi.fn(),
        withdrawDirection: vi.fn(),
        hold: vi.fn(),
        resume: vi.fn(),
        proceed: vi.fn(),
        setPace: vi.fn(),
        selectCandidate: vi.fn(),
        keep: vi.fn(),
        continueAssignment: vi.fn(),
        stop: vi.fn(),
        dispose: vi.fn(),
      };
      render(
        <GeneralImageTaskPanel
          initialGoal="Edit photo"
          initialPairingAddress="http://127.0.0.1:4319"
          onClose={vi.fn()}
          pairWorker={vi.fn().mockResolvedValue({ controller, status: readyWorker() })}
          readAsset={vi.fn()}
          captureCurrentPhoto={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
      await screen.findAllByText('Looks good');
    };

    // 1. Verified pixelLock -> exact locked-area sentence, NOT whole-photo sentence.
    await renderResultView({
      ...baseCandidate,
      pixelLock: {
        changedAreaMaskAlpha8Base64: btoa(String.fromCharCode(255, 255, 0, 0)),
        width: 2,
        height: 2,
        inwardFeatherPx: 2,
        outsideAreaMaxDelta: 0,
        outsideAreaChangedPixels: 0,
        insideAreaChangedPixels: 2,
        editableAreaPixels: 2,
        summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
      },
      editScope: { kind: 'region' },
    });
    expect(screen.getByText(PIXEL_LOCK_COPY.zeroOutsideSentence)).toBeTruthy();
    expect(screen.queryByText(PIXEL_LOCK_COPY.wholePhotoChoiceSentence)).toBeNull();

    // 2. Whole-photo user-click flag -> exact whole-photo sentence, NOT locked-area sentence.
    await renderResultView({
      ...baseCandidate,
      editScope: { kind: 'whole-photo', taskId: 'task-ui-scope', turnId: 0, grantedBy: 'user-click' },
    });
    expect(screen.getByText(PIXEL_LOCK_COPY.wholePhotoChoiceSentence)).toBeTruthy();
    expect(screen.queryByText(PIXEL_LOCK_COPY.zeroOutsideSentence)).toBeNull();

    // 3. Unverified candidate (no pixelLock, no whole-photo flag) -> NEITHER sentence.
    await renderResultView({ ...baseCandidate });
    expect(screen.queryByText(PIXEL_LOCK_COPY.zeroOutsideSentence)).toBeNull();
    expect(screen.queryByText(PIXEL_LOCK_COPY.wholePhotoChoiceSentence)).toBeNull();

    // 4. Unverified/tampered pixelLock (outsideAreaChangedPixels > 0) -> NEITHER sentence.
    await renderResultView({
      ...baseCandidate,
      pixelLock: {
        changedAreaMaskAlpha8Base64: btoa(String.fromCharCode(255, 255, 0, 0)),
        width: 2,
        height: 2,
        inwardFeatherPx: 2,
        outsideAreaMaxDelta: 1,
        outsideAreaChangedPixels: 1,
        insideAreaChangedPixels: 2,
        editableAreaPixels: 2,
        summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
      },
    });
    expect(screen.queryByText(PIXEL_LOCK_COPY.zeroOutsideSentence)).toBeNull();
    expect(screen.queryByText(PIXEL_LOCK_COPY.wholePhotoChoiceSentence)).toBeNull();
  });
});
