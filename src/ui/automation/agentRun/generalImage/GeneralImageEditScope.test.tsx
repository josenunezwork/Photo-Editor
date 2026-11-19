// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GeneralImageSendCard } from './GeneralImageSendCard';
import { GeneralImageRegionStatus } from './GeneralImageRegionStatus';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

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
});
