// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageSendCard, buildGeneralImageSendCardRegionData } from './GeneralImageSendCard';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY } from './generalImageSendCardCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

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

it('shows connection state while no worker is connected and supplies no invented duration', () => {
  const { container } = render(<GeneralImageSendCard goal="Remove an object" worker={null} photoUrl={null} maxModelCostMicros={0}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(container.querySelector('[data-engine-estimate]')?.textContent).toBe(ENGINE_CONNECTION_COPY.checking);
});

it('reports "46 areas found" in send card data for 46 detected, 0 inferred panes and exposes Point/Brush before sending', () => {
  const regionData = buildGeneralImageSendCardRegionData({
    region: {
      id: 'reg-bank',
      taskId: 'task-panes',
      intentEpoch: 0,
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      maskSha256: 'b'.repeat(64),
      width: 1380,
      height: 698,
      version: 1,
      bounds: { x: 0, y: 132, width: 826, height: 556 },
      coverage: 0.2,
      provenance: 'model',
      modelId: 'sam3.1-multiplex',
      checkpointSha256: 'c'.repeat(64),
      score: 0.88,
      scoreKind: 'detector-confidence',
      parentIds: [],
      overlayPreviewId: null,
      detectionUnion: { basis: 'all-instances', instances: 46, detectedCount: 46, inferredCount: 0 },
    },
  });

  expect(regionData).toMatchObject({
    areaCount: 46,
    detectedCount: 46,
    inferredCount: 0,
    summary: GENERAL_IMAGE_SEND_CARD_COPY.areasFound(46),
  });
  expect(regionData!.summary).toBe('46 areas found');

  const onAdjustArea = vi.fn();
  const onSend = vi.fn();
  const { container } = render(
    <GeneralImageSendCard
      goal="Replace the locker panes"
      worker={readyWorker()}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      regionData={regionData}
      regionOverlayUrl="data:image/png;base64,BB=="
      onAdjustArea={onAdjustArea}
      sending={false}
      blockedReason={null}
      onSend={onSend}
      onMoreOptions={vi.fn()}
    />,
  );

  expect(container.querySelector('[data-general-image-send-region]')?.getAttribute('data-general-image-send-region-count')).toBe('46');
  expect(screen.getByText('46 areas found')).toBeTruthy();

  // Person can add the missing partially occluded area with Point or Brush before sending.
  fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.pointToolShort }));
  fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolShort }));
  expect(onAdjustArea).toHaveBeenNthCalledWith(1, 'point');
  expect(onAdjustArea).toHaveBeenNthCalledWith(2, 'brush');
  expect(onSend).not.toHaveBeenCalled();
});

it('counts disjoint areas directly from a send mask asset when no detectionUnion metadata is attached', () => {
  // 46 disjoint 2x2 patches on a 200x20 grid -> 46 areas found.
  const w = 200;
  const h = 20;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < 46; i += 1) {
    const x0 = (i % 23) * 8 + 2;
    const y0 = Math.floor(i / 23) * 8 + 2;
    for (let dy = 0; dy < 2; dy += 1) {
      for (let dx = 0; dx < 2; dx += 1) {
        const off = ((y0 + dy) * w + (x0 + dx)) * 4;
        rgba[off] = 255;
        rgba[off + 1] = 255;
        rgba[off + 2] = 255;
        rgba[off + 3] = 255;
      }
    }
  }
  const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
  const regionData = buildGeneralImageSendCardRegionData({ mask });
  expect(regionData).toMatchObject({
    areaCount: 46,
    detectedCount: 46,
    inferredCount: 0,
    summary: '46 areas found',
  });
});
