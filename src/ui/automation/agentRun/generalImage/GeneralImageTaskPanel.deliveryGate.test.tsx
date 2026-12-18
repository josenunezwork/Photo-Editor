// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageDeliveryGateStatusError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_COPY, GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY } from '@/lib/automation/generalImage/deliveryGateCopy';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as gateV1, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as gateV2 } from '@/lib/automation/generalImage/deliveryGateTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

const controllers: ReturnType<typeof createGeneralImageTaskController>[] = [];
afterEach(() => {
  controllers.splice(0).forEach(controller => controller.dispose());
  cleanup();
  vi.restoreAllMocks();
});
it('shows the identity-check retry reason and keeps Start disabled after an indeterminate probe', async () => {
  const pairWorker = vi.fn(async () => { throw new GeneralImageDeliveryGateStatusError('transport'); });
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Edit" initialPairingAddress="pair" onClose={vi.fn()} pairWorker={pairWorker} readAsset={vi.fn()} captureCurrentPhoto={vi.fn()} /></TooltipProvider>);
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.checkWorker }));
  expect(await screen.findByText(GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY)).toBeTruthy();
  expect(screen.getByRole('button', { name: GENERAL_IMAGE_COPY.start }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.checkWorker }));
  expect(pairWorker).toHaveBeenCalledTimes(2);
});

it('carries a regional-edit identity-gate note from a mocked worker through the controller into the task result and renders it beside the result in plain words', async () => {
  if (typeof URL.createObjectURL !== 'function') Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: () => 'blob:mock' });
  if (typeof URL.revokeObjectURL !== 'function') Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: () => undefined });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const srcPixels = encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 210, 170, 140, 255]))!;
  const candPixels = encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 172, 172, 172, 255]))!;
  const sourceAsset: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...srcPixels };
  const status: GeneralImageWorkerStatus = {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker-note',
    runtime: 'ready',
    provider: 'openai',
    model: GENERAL_IMAGE_TEST_POLICY.routine.model,
    providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY,
    imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' },
    generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => status),
    prepareDeliveryGate: vi.fn(async () => ({
      version: gateV1,
      sourceSha256: 'a'.repeat(64),
      promptsSha256: 'b'.repeat(64),
      instances: [{ id: 'person-0', kind: 'person' as const, areaFraction: 0.25, score: 0.95 }],
    })),
    evaluateDeliveryGate: vi.fn(async () => ({
      version: gateV2,
      gateVersion: 2,
      pass: true,
      failures: [],
      notes: ['people in the edited area were changed with it'],
      measured: ['person-identity' as const],
      unmeasured: {},
      targetInstanceIds: [],
      products: null,
      people: { dePixelP95: 0.5, ssim: 0.99 },
    })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(
      request,
      request.layerProgram?.mode === 'review'
        ? { kind: 'layer-program-review', findings: [], summary: 'Converted the right side to black and white.' }
        : {
            kind: 'layer-program-plan',
            intent: [{ id: 'int-1', say: 'Convert right side to monochrome.', layerId: 'l-1' }],
            queries: [],
            pre: [{
              id: 'l-1',
              kind: 'patch',
              where: { part: 'whole-photo' },
              source: { generative: { prompt: 'Make the right half black and white', refs: [] } },
              detail: 'none',
            }],
            reframe: null,
            post: [],
            summary: 'Convert right side to monochrome.',
          },
    )),
    experiment: vi.fn(),
    imageEdit: vi.fn(async () => ({ pixels: candPixels, summary: 'Converted right half to monochrome.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })),
    cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(
    worker,
    { capture: vi.fn(), publish: vi.fn() },
    {
      now: Date.now,
      createTaskId: () => 'task-note',
      deliveryPolicy: {
        gate: createGeneralImageWorkerDeliveryGate(worker),
        gateVetoesAccept: true,
        relaxedAccept: true,
      },
    },
  );
  controllers.push(controller);

  const pairWorker = vi.fn(async () => ({ controller, status }));
  const captureCurrentPhoto = vi.fn(async () => ({
    binding: { documentId: 'doc-1', revision: 1, generation: 1 },
    asset: sourceAsset,
    sourceKey: null,
  }));

  render(
    <TooltipProvider>
      <GeneralImageTaskPanel
        initialGoal="Use the image model to make the right half black and white"
        initialPairingAddress="http://127.0.0.1:48732/#token"
        onClose={vi.fn()}
        pairWorker={pairWorker}
        readAsset={vi.fn()}
        captureCurrentPhoto={captureCurrentPhoto}
      />
    </TooltipProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.useCurrentPhoto }));
  await screen.findByText(/Photo/);
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SETUP_COPY.checkWorker }));
  const shareBox = await screen.findByLabelText(GENERAL_IMAGE_SETUP_COPY.previews);
  fireEvent.click(shareBox);
  // The image service is on by default (ADR 0181); clicking the box here would turn it off.
  expect(screen.getByLabelText(GENERAL_IMAGE_SETUP_COPY.imageServiceConsent)).toHaveProperty('checked', true);
  const startBtn = await screen.findByRole('button', { name: GENERAL_IMAGE_COPY.start });
  fireEvent.click(startBtn);
  const wholePhotoBtn = await screen.findByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption });
  fireEvent.click(wholePhotoBtn);

  const noteElement = await screen.findByText(GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_COPY);
  expect(noteElement).toBeTruthy();
  expect(noteElement.getAttribute('data-general-image-delivery-gate-note')).toBe('true');
  expect(controller.getSnapshot().delivery?.notes).toEqual(['people in the edited area were changed with it']);
});
