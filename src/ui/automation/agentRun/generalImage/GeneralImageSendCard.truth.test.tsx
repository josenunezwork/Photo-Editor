// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageSendCard, buildGeneralImageSendCardRegionData, countFeatheredMaskAreas } from './GeneralImageSendCard';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { generalImagePaidHoldSummary } from './generalImagePaidDisclosure';
import { GENERAL_IMAGE_SEND_CARD_COPY } from './generalImageSendCardCopy';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';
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

function codexGeminiWorker(): GeneralImageWorkerStatus {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker-codex',
    runtime: 'ready',
    provider: 'codex-cli',
    model: 'gpt-6.2-sol',
    providerReady: true,
    modelRouting: {
      ...GENERAL_IMAGE_TEST_POLICY,
      plannerProvider: 'codex-cli',
      plannerAdapterRevision: 'codex-cli-exec-json-v1',
    },
    imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'rev-1' },
  };
}

/** Text visible on the Send card face excluding the collapsed What Is Shared disclosure details. */
function cardFaceText(container: HTMLElement): string {
  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('details').forEach(el => el.remove());
  return clone.textContent ?? '';
}

it('shows connecting status while no worker is connected and never renders a duplicate engine-ready pill', () => {
  const { container, rerender } = render(<GeneralImageSendCard goal="Remove an object" worker={null} photoUrl={null} maxModelCostMicros={0}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(container.querySelector('[data-engine-estimate]')).toBeNull();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.connecting)).toBeTruthy();

  rerender(<GeneralImageSendCard goal="Remove an object" worker={codexGeminiWorker()} photoUrl={null} maxModelCostMicros={1_500_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(container.querySelector('[data-engine-estimate]')).toBeNull();
  expect(cardFaceText(container)).not.toContain(ENGINE_CONNECTION_COPY.connected);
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

it('says each thing once with plain display names, single money line beside Send, Image limit label, and raw ids only in Details', () => {
  const onAllowImageServicesChange = vi.fn();
  const geminiWorker = codexGeminiWorker();
  const { container, rerender } = render(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={geminiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={false}
      onAllowImageServicesChange={onAllowImageServicesChange}
      typicalImageMicros={50_000}
      paidHoldSummary={null}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );

  const checkbox = screen.getByRole('checkbox', { name: GENERAL_IMAGE_SETUP_COPY.imageServiceConsent }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
  expect(screen.getByText('Your words and a small preview go to the planner (GPT-6.2 Sol).')).toBeTruthy();
  expect(container.querySelector('[data-general-image-send-service-recipient]')).toBeNull();
  expect(screen.queryByRole('textbox', { name: GENERAL_IMAGE_SEND_CARD_COPY.imageLimit })).toBeNull();
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')).toBeNull();
  // No raw tool/model IDs, no duplicate engine-ready pill, no tab-persistence footnote, no model-charge sentence on the card face for a subscription CLI.
  const untickedFace = cardFaceText(container);
  expect(untickedFace).not.toContain('codex-cli');
  expect(untickedFace).not.toContain('gpt-6.2-sol');
  expect(untickedFace).not.toContain('gemini-nano-banana-2.1');
  expect(untickedFace).not.toContain('This photo goes to the engine');
  expect(untickedFace).not.toContain('Ask uses this choice for your next requests in this tab.');
  expect(untickedFace).not.toContain('$');
  // Raw identifiers and planner spending limit live inside What Is Shared (Details).
  const shared = container.querySelector('details[data-general-image-shared="true"]') as HTMLElement;
  expect(within(shared).getByText(/codex-cli \/ gpt-6\.2-sol/)).toBeTruthy();
  expect(within(shared).getByText(/gemini \/ gemini-nano-banana-2\.1/)).toBeTruthy();
  expect(within(shared).getByText(GENERAL_IMAGE_SETUP_COPY.modelAllowance('$1.50'))).toBeTruthy();
  // Second send action is a plain text link button labeled "Send without the preview".
  const sendWithout = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithoutPhoto });
  expect(sendWithout.textContent).toBe('Send without the preview');

  fireEvent.click(checkbox);
  expect(onAllowImageServicesChange).toHaveBeenCalledWith(true);

  // Ticked with settled receipt: plain names, currency-formatted Image limit with numeric editing, and money ONCE next to Send.
  const onMaxImageCostMicrosChange = vi.fn();
  rerender(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={geminiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={true}
      onAllowImageServicesChange={onAllowImageServicesChange}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      onMaxImageCostMicrosChange={onMaxImageCostMicrosChange}
      typicalImageMicros={50_000}
      paidHoldSummary={generalImagePaidHoldSummary(1, 1_500_000)}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  expect(screen.getByText('Your words and a small preview go to the planner (GPT-6.2 Sol).')).toBeTruthy();
  expect(screen.getByText('The marked area goes to the image service (Gemini).')).toBeTruthy();
  const limitInput = screen.getByRole('textbox', { name: GENERAL_IMAGE_SEND_CARD_COPY.imageLimit }) as HTMLInputElement;
  expect(limitInput.value).toBe('$2.00');
  expect(limitInput.inputMode).toBe('decimal');
  expect(limitInput.getAttribute('aria-describedby')).toBeNull();
  // Focusing switches to numeric editing without "$"; blurring restores formatted currency.
  fireEvent.focus(limitInput);
  expect(limitInput.value).toBe('2.00');
  fireEvent.change(limitInput, { target: { value: '3.5abc' } });
  expect(limitInput.value).toBe('3.5');
  expect(onMaxImageCostMicrosChange).toHaveBeenLastCalledWith(3_500_000);
  fireEvent.blur(limitInput);
  expect(limitInput.value).toBe('$2.00');
  const paidHoldEl = container.querySelector('[data-general-image-paid-hold="send-card"]');
  expect(paidHoldEl?.textContent).toBe('1 image · up to $1.50 held of $2.00 · usually about $0.05');
  // Money appears strictly once in card-face prose (only inside the paid-hold line beside Send); no tab-persistence footnote.
  const tickedFaceWithoutHold = (() => {
    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('details, [data-general-image-paid-hold]').forEach(el => el.remove());
    return clone.textContent ?? '';
  })();
  expect(tickedFaceWithoutHold).not.toContain('$');
  expect(tickedFaceWithoutHold).not.toContain('Ask uses this choice for your next requests in this tab.');
  expect(tickedFaceWithoutHold).not.toContain('codex-cli');
  expect(tickedFaceWithoutHold).not.toContain('gemini-nano-banana-2.1');

  // Without settled receipts and with a paid API planner: no typical amount is invented, and the planner gets one short limit clause.
  const paidApiWorker: GeneralImageWorkerStatus = {
    ...readyWorker(),
    provider: 'openai',
    model: 'gpt-6.2-sol',
    imageService: { provider: 'openai', model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 300_000, executionRevision: 'rev-2' },
  };
  rerender(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={paidApiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={true}
      onAllowImageServicesChange={onAllowImageServicesChange}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      onMaxImageCostMicrosChange={vi.fn()}
      typicalImageMicros={null}
      paidHoldSummary={generalImagePaidHoldSummary(1, 300_000)}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  expect(screen.getByText('Your words and a small preview go to the planner (GPT-6.2 Sol), up to $1.50.')).toBeTruthy();
  expect(screen.getByText('The marked area goes to the image service (OpenAI).')).toBeTruthy();
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('1 image · up to $0.30 held of $2.00');
  expect(cardFaceText(container)).not.toContain('$0.05');
  expect(cardFaceText(container)).not.toContain('gpt-image-2.6-sunburst');

  // When the worker offers no image service, no image-service choice renders on the card.
  rerender(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={{ ...readyWorker(), imageService: null }}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  expect(container.querySelector('[data-general-image-send-card-image-service]')).toBeNull();
});

it('always shows Mark the Area (Point and Brush) before any area exists and displays the marked area overlay on the card thumbnail', () => {
  const onAdjustArea = vi.fn();
  const onClearArea = vi.fn();
  const onSend = vi.fn();

  // Two disjoint brushed islands in a 20x10 float mask -> 2 areas marked.
  const mask = new Float32Array(20 * 10);
  for (let y = 1; y <= 3; y += 1) {
    for (let x = 1; x <= 3; x += 1) mask[y * 20 + x] = 1;
    for (let x = 14; x <= 16; x += 1) mask[y * 20 + x] = 1;
  }
  expect(countFeatheredMaskAreas(mask, 20, 10)).toBe(2);
  const regionData = buildGeneralImageSendCardRegionData({ featheredMask: { data: mask, width: 20, height: 10 } });
  expect(regionData).toMatchObject({ areaCount: 2, summary: '2 areas marked' });

  const { container, rerender } = render(
    <GeneralImageSendCard
      goal="Remove the badge"
      worker={readyWorker()}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      onAdjustArea={onAdjustArea}
      sending={false}
      blockedReason={null}
      onSend={onSend}
      onMoreOptions={vi.fn()}
    />,
  );

  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.markArea)).toBeTruthy();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.markAreaHint)).toBeTruthy();
  expect(container.querySelector('[data-general-image-send-photo-overlay]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.pointToolShort }));
  fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolShort }));
  expect(onAdjustArea).toHaveBeenNthCalledWith(1, 'point');
  expect(onAdjustArea).toHaveBeenNthCalledWith(2, 'brush');
  expect(onSend).not.toHaveBeenCalled();

  rerender(
    <GeneralImageSendCard
      goal="Remove the badge"
      worker={readyWorker()}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      regionData={regionData}
      areaOverlayUrl="data:image/png;base64,OVERLAY=="
      hasMarkedArea
      areaToolMode="brush"
      onAdjustArea={onAdjustArea}
      onClearArea={onClearArea}
      sending={false}
      blockedReason={null}
      onSend={onSend}
      onMoreOptions={vi.fn()}
    />,
  );

  expect(container.querySelector('[data-general-image-send-photo-marked="true"]')).not.toBeNull();
  expect(container.querySelector('[data-general-image-send-photo-overlay="true"]')?.getAttribute('src')).toBe('data:image/png;base64,OVERLAY==');
  expect(screen.getByText('2 areas marked')).toBeTruthy();
  expect(screen.getByRole('button', { name: ASK_AREA_COPY.brushToolShort }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText(ASK_AREA_COPY.brushHint)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.removeArea }));
  expect(onClearArea).toHaveBeenCalledTimes(1);
});
