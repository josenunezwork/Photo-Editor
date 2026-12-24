// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GeneralImageSendCard, buildGeneralImageSendCardRegionData, countFeatheredMaskAreas, type GeneralImageSendCardReference } from './GeneralImageSendCard';
import { imageServiceDisplayName } from './generalImageDisplayNames';
import { ENGINE_CONNECTION_COPY } from './generalImageConnectionCopy';
import { generalImagePaidHoldSummary } from './generalImagePaidDisclosure';
import { GENERAL_IMAGE_SEND_CARD_COPY, describeGeneralImageSendRecipients } from './generalImageSendCardCopy';
import type { GeneralImageExtraKind } from './generalImageSendDisclosure';
import { GENERAL_IMAGE_SETUP_COPY } from './generalImageSetupCopy';
import { GENERAL_IMAGE_PROVIDER_REFUSAL_COPY } from '@/lib/automation/generalImage/imageProviderRefusalCopy';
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

/** Text visible on the Send card face excluding the collapsed What leaves this device disclosure details. */
function cardFaceText(container: HTMLElement): string {
  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('details').forEach(el => el.remove());
  return clone.textContent ?? '';
}

it('explains provider refusals without exposing reason codes', () => {
  for (const reason of ['billing', 'quota'] as const) {
    const message = GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined({ provider: 'gemini', reason });
    expect(message).not.toContain(`(${reason})`);
    expect(message).toMatch(/account/i);
  }
  expect(GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined({ provider: 'gemini', reason: 'not-billed' })).toMatch(/did not charge/i);
});

it('scrolls a focused What leaves this device row above the sticky Send footer', () => {
  const { container } = render(<div data-general-image-body="true"><GeneralImageSendCard
    goal="Remove the corner logo" worker={readyWorker()} photoUrl={null} maxModelCostMicros={1_500_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} /></div>);
  const scroller = container.querySelector<HTMLElement>('[data-general-image-body]')!;
  const footer = container.querySelector<HTMLElement>('[data-general-image-send-footer]')!;
  const summary = screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.whatLeavesDevice);
  vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 350, 320, 150));
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 320, 400));
  vi.spyOn(summary, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 330, 160, 44));
  fireEvent.focus(summary);
  expect(scroller.scrollTop).toBe(28);
  fireEvent.focus(screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto }));
  expect(scroller.scrollTop).toBe(28);
});

it('scrolls the thread, not the panel body, when the card is a turn in it', () => {
  const { container } = render(<div data-testid="thread" style={{ overflowY: 'auto' }}><div data-general-image-body="true"><GeneralImageSendCard
    goal="Remove the corner logo" worker={readyWorker()} photoUrl={null} maxModelCostMicros={1_500_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} /></div></div>);
  const thread = screen.getByTestId('thread');
  const body = container.querySelector<HTMLElement>('[data-general-image-body]')!;
  const limit = screen.getByRole('checkbox');
  vi.spyOn(container.querySelector<HTMLElement>('[data-general-image-send-footer]')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 360, 320, 215));
  vi.spyOn(thread, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 124, 360, 451));
  vi.spyOn(limit, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 372, 88, 28));
  fireEvent.focus(limit);
  expect(thread.scrollTop).toBe(44);
  expect(body.scrollTop).toBe(0);
});

it('keeps keyboard focus on the turn while Send greys its button and takes the card away', () => {
  const card = (sending: boolean) => <li data-ask-now-turn="engine" tabIndex={-1}><GeneralImageSendCard
    goal="Remove the corner logo" worker={readyWorker()} photoUrl={null} maxModelCostMicros={1_500_000}
    sending={sending} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} /></li>;
  const view = render(card(false));
  const turn = screen.getByRole('listitem');
  const send = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto });
  send.focus();
  fireEvent.click(send);
  view.rerender(card(true));
  expect(document.activeElement).toBe(screen.getByRole('region', { name: GENERAL_IMAGE_SEND_CARD_COPY.region }));
  view.rerender(<li data-ask-now-turn="engine" tabIndex={-1} />);
  expect(document.activeElement).toBe(turn);
});

it('opens on its first lines, and again when the image service makes it tall, without scrolling a reader back up', () => {
  const shown: (() => void)[] = [];
  vi.stubGlobal('IntersectionObserver', class { constructor(report: (entries: { isIntersecting: boolean }[]) => void) { shown.push(() => { report([{ isIntersecting: true }]); }); } observe() { /* fired by hand */ } disconnect() { /* nothing held */ } });
  try {
    const card = (worker: ReturnType<typeof readyWorker> | null) => <div data-testid="thread" style={{ overflowY: 'auto' }}><div data-general-image-body="true"><GeneralImageSendCard
      goal="Remove the corner logo" worker={worker} photoUrl={null} maxModelCostMicros={1_500_000}
      sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} /></div></div>;
    const view = render(card(null));
    const thread = screen.getByTestId('thread');
    Object.defineProperties(thread, { scrollHeight: { value: 735 }, clientHeight: { value: 451 } });
    Object.defineProperty(screen.getByRole('region', { name: GENERAL_IMAGE_SEND_CARD_COPY.region }), 'offsetTop', { value: 112 });
    shown.at(-1)!();
    expect(thread.scrollTop).toBe(104);
    const before = shown.length;
    thread.scrollTop = 200;
    view.rerender(card(readyWorker()));
    expect(shown.length).toBeGreaterThan(before);
    shown.at(-1)!();
    expect(thread.scrollTop).toBe(200);
  } finally { vi.unstubAllGlobals(); }
});

it('discloses whole-photo sharing when unmarked and crop-first sharing with lowered $0.15 hold and $0.50 cap when a regional area is marked', () => {
  const counters = { reached: 0, cropTriggered: 0, wholePhotoTriggered: 0, adversarialRejected: 0 };
  const openAiWorker = {
    ...codexGeminiWorker(),
    imageService: { provider: 'openai', model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'rev-2' },
  };
  const { container, rerender } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={openAiWorker}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000} allowImageServices
    maxImageCostMicros={500_000} hasMarkedArea={false}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  counters.reached += 1;
  const wholeDisclosure = container.querySelector('[data-general-image-send-service-recipient]');
  expect(wholeDisclosure?.textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient());
  // The row pairs the bold label and the plain service name with what it may receive.
  expect(wholeDisclosure?.parentElement?.textContent).toMatch(/Image service.*OpenAI.*Your whole photo or crops of it/u);
  expect(container.querySelector('[data-general-image-send-crop-pill]')).toBeNull();
  counters.wholePhotoTriggered += 1;

  // Regional marked area: discloses crop-first scope in the sentence, honors $0.15 regional hold under $0.50 quick-Ask cap.
  const geminiWorker = codexGeminiWorker();
  rerender(<GeneralImageSendCard goal="Remove the corner logo" worker={geminiWorker}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000} allowImageServices
    maxImageCostMicros={500_000} remainingImageAllowanceMicros={500_000} requiredImageHoldMicros={150_000}
    paidHoldSummary={generalImagePaidHoldSummary(1, 150_000)} hasMarkedArea
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  counters.reached += 1;
  const cropDisclosure = container.querySelector('[data-general-image-send-service-recipient]');
  expect(cropDisclosure?.textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceCropRecipient());
  expect(cropDisclosure?.parentElement?.textContent).toMatch(/Image service.*Gemini.*Crops around the marked area.*The whole photo needs a separate click\./u);
  // Crop-first is said once, in the visible sentence: no pill, no hover-only detail.
  expect(container.querySelector('[data-general-image-send-crop-pill]')).toBeNull();
  expect(cropDisclosure?.parentElement?.querySelector('[title]')).toBeNull();
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $0.15');
  expect((screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto }) as HTMLButtonElement).disabled).toBe(false);
  const shared = container.querySelector('details[data-general-image-shared="true"]') as HTMLElement;
  expect(within(shared).getByText(GENERAL_IMAGE_SEND_CARD_COPY.sharedImageServiceRegionalDetail('gemini / gemini-nano-banana-2.1', '$0.15', '$1.50'))).toBeTruthy();
  expect(shared.textContent).toContain('an empty reply may retry once within your image limit');
  expect(shared.textContent).not.toContain('retry once within your spending limit');
  counters.cropTriggered += 1;

  // Adversarial low allowance below the $0.15 regional hold ($0.10) still blocks Send fail-closed.
  const onSendBlocked = vi.fn();
  rerender(<GeneralImageSendCard goal="Remove the corner logo" worker={geminiWorker}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000} allowImageServices
    maxImageCostMicros={100_000} remainingImageAllowanceMicros={100_000} requiredImageHoldMicros={150_000}
    paidHoldSummary={generalImagePaidHoldSummary(1, 150_000)} hasMarkedArea
    sending={false} blockedReason={null} onSend={onSendBlocked} onMoreOptions={vi.fn()} />);
  const blockedSend = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto }) as HTMLButtonElement;
  expect(blockedSend.disabled).toBe(true);
  fireEvent.click(blockedSend);
  expect(onSendBlocked).not.toHaveBeenCalled();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.allowanceTooLow('$0.10', '$0.15'))).toBeTruthy();
  counters.adversarialRejected += 1;

  expect(counters.reached).toBeGreaterThan(0);
  expect(counters.cropTriggered).toBeGreaterThan(0);
  expect(counters.wholePhotoTriggered).toBeGreaterThan(0);
  expect(counters.adversarialRejected).toBeGreaterThan(0);
});

it('names the declined provider and offers the next one before image sharing is enabled', () => {
  const refusal = { provider: 'gemini', reason: 'billing' } as const;
  const onConsent = vi.fn();
  const worker = { ...readyWorker(), imageProviderRefusal: refusal, imageService: { provider: 'openai', model: 'openai-image', maxCostMicrosPerCall: 250_000, executionRevision: 'openai-v1' } };
  const { container } = render(<GeneralImageSendCard goal="Remove an object" worker={worker} photoUrl={null} maxModelCostMicros={1_500_000}
    sending={false} blockedReason={null} onAllowImageServicesChange={onConsent} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(cardFaceText(container)).toContain(GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.declined(refusal));
  expect(cardFaceText(container)).toContain(GENERAL_IMAGE_PROVIDER_REFUSAL_COPY.next('openai'));
  const consent = screen.getByRole('checkbox', { name: GENERAL_IMAGE_SETUP_COPY.imageServiceConsent });
  expect((consent as HTMLInputElement).checked).toBe(false);
  expect(container.querySelector('[data-general-image-send-service-recipient]')).toBeNull();
  fireEvent.click(consent);
  expect(onConsent).toHaveBeenCalledExactlyOnceWith(true);
});

it('shows connecting status while no worker is connected and never renders a duplicate engine-ready pill', () => {
  const { container, rerender } = render(<GeneralImageSendCard goal="Remove an object" worker={null} photoUrl={null} maxModelCostMicros={0}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(container.querySelector('[data-engine-estimate]')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.connecting);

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

it('says each thing once with plain display names, single money line beside the image-service switch, Image limit label, and raw ids only in Details', () => {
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
      paidHoldSummary={null}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );

  const checkbox = screen.getByRole('checkbox', { name: GENERAL_IMAGE_SETUP_COPY.imageServiceConsent }) as HTMLInputElement;
  expect(checkbox.checked).toBe(false);
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient())).toBeTruthy();
  expect(screen.getByText('GPT-6.2 Sol')).toBeTruthy();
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
  // Raw identifiers and planner spending limit live inside What leaves this device (Details).
  const shared = container.querySelector('details[data-general-image-shared="true"]') as HTMLElement;
  expect(within(shared).getByText(/codex-cli \/ gpt-6\.2-sol/)).toBeTruthy();
  expect(within(shared).getByText(/gemini \/ gemini-nano-banana-2\.1/)).toBeTruthy();
  expect(within(shared).getByText('Planner spending limit: $1.50')).toBeTruthy();
  // Second send action is a plain text link button that says only the words are sent.
  const sendWithout = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithoutPhoto });
  expect(sendWithout.textContent).toBe('Send only words to the planner');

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
      paidHoldSummary={generalImagePaidHoldSummary(1, 1_500_000)}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient())).toBeTruthy();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient())).toBeTruthy();
  expect(screen.getByText('Gemini')).toBeTruthy();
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
  expect(paidHoldEl?.textContent).toBe('Never more than $1.50');
  // Money appears strictly once in card-face prose (only inside the paid-hold line beside the image-service switch); no tab-persistence footnote.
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
      paidHoldSummary={generalImagePaidHoldSummary(1, 300_000)}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  expect(screen.getByText('Costs up to $1.50')).toBeTruthy();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient())).toBeTruthy();
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $0.30');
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
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.removeArea }));
  expect(onClearArea).toHaveBeenCalledTimes(1);
});

it('attaches reference photos from file or project, keeps per-reference image-service ticks unticked by default, updates the recipient sentence from the single disclosure source, and keeps the paid-hold line unchanged', () => {
  const onAddReferenceFile = vi.fn();
  const onOpenProjectPhotos = vi.fn();
  const onAddProjectReference = vi.fn();
  const onToggleReferenceImageService = vi.fn();
  const onRemoveReference = vi.fn();
  const onRememberReferencesForProjectChange = vi.fn();
  const geminiWorker = codexGeminiWorker();
  const baseHold = generalImagePaidHoldSummary(1, 1_500_000);

  const untickedRef: GeneralImageSendCardReference = {
    id: 'ref-locker',
    name: 'lockers-see-through.png',
    width: 1024,
    height: 768,
    thumbnailUrl: 'data:image/png;base64,REF1==',
    sendToImageService: false,
  };
  const secondRef: GeneralImageSendCardReference = {
    id: 'ref-detail',
    name: 'locker-shelf-lighting.png',
    width: 800,
    height: 600,
    thumbnailUrl: 'data:image/png;base64,REF2==',
    sendToImageService: true,
  };

  const { container, rerender } = render(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={geminiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={true}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      paidHoldSummary={baseHold}
      references={[untickedRef]}
      projectPhotos={[
        { id: 'proj-doc-1', title: 'real-locker-reference.png', width: 1200, height: 900, thumbnailUrl: 'data:image/png;base64,PROJ==' },
      ]}
      onAddReferenceFile={onAddReferenceFile}
      onOpenProjectPhotos={onOpenProjectPhotos}
      onAddProjectReference={onAddProjectReference}
      onToggleReferenceImageService={onToggleReferenceImageService}
      onRemoveReference={onRemoveReference}
      canRememberReferencesForProject={true}
      rememberReferencesForProject={false}
      onRememberReferencesForProjectChange={onRememberReferencesForProjectChange}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );

  // Add a Reference Photo opens both file chooser and project photos.
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.addReferencePhoto }));
  expect(onOpenProjectPhotos).toHaveBeenCalledTimes(1);
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.chooseFile)).toBeTruthy();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.fromThisProject)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /real-locker-reference\.png/ }));
  expect(onAddProjectReference).toHaveBeenCalledWith('proj-doc-1');

  // Unticked attached reference: thumbnail renders, checkbox is unticked, recipient sentence omits references, paid-hold line unchanged.
  expect(container.querySelector('[data-general-image-send-reference-thumb="ref-locker"]')?.getAttribute('src')).toBe('data:image/png;base64,REF1==');
  const refToggle = screen.getByRole('checkbox', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendReferenceToService('Gemini') }) as HTMLInputElement;
  expect(refToggle.checked).toBe(false);
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient())).toBeTruthy();
  expect(container.querySelector('[data-general-image-send-service-references]')).toBeNull();
  const expectedHold = 'Never more than $1.50';
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe(expectedHold);

  fireEvent.click(refToggle);
  expect(onToggleReferenceImageService).toHaveBeenCalledWith('ref-locker', true);

  // Remember for project checkbox starts unticked and fires change.
  const rememberBox = screen.getByRole('checkbox', { name: GENERAL_IMAGE_SEND_CARD_COPY.useForThisProject }) as HTMLInputElement;
  expect(rememberBox.checked).toBe(false);
  fireEvent.click(rememberBox);
  expect(onRememberReferencesForProjectChange).toHaveBeenCalledWith(true);
  expect(screen.queryByText(GENERAL_IMAGE_SEND_CARD_COPY.useForThisProjectNote)).toBeNull();

  // Ticked 1 reference: recipient sentence says "1 reference photo" without repeating the filename; filename stays in the list and Details.
  const tickedOne: GeneralImageSendCardReference = { ...untickedRef, sendToImageService: true };
  rerender(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={geminiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={true}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      paidHoldSummary={baseHold}
      canRememberReferencesForProject
      rememberReferencesForProject
      onRememberReferencesForProjectChange={onRememberReferencesForProjectChange}
      references={[tickedOne]}
      onAddReferenceFile={onAddReferenceFile}
      onToggleReferenceImageService={onToggleReferenceImageService}
      onRemoveReference={onRemoveReference}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  // Remembered, the card says how long for, and that the image service is still a choice per request.
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.useForThisProjectNote)).toBeTruthy();
  const singleDisclosure = describeGeneralImageSendRecipients({
    plannerLabel: 'GPT-6.2 Sol',
    plannerPaidLimit: null,
    imageServiceActive: true,
    serviceLabel: 'Gemini',
    approvedReferenceNames: ['lockers-see-through.png'],
  });
  expect(singleDisclosure.imageServiceSentence).toBe(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient(1));
  expect(container.querySelector('[data-general-image-send-service-recipient]')?.textContent).toBe(singleDisclosure.imageServiceSentence);
  expect(container.querySelector('[data-general-image-send-service-references]')).toBeNull();
  const recipientBlock = container.querySelector('[data-general-image-send-recipient]')!;
  expect(recipientBlock.textContent).not.toContain('lockers-see-through.png');
  expect(cardFaceText(container).match(/lockers-see-through\.png/g)).toHaveLength(1);
  const sharedSingle = container.querySelector('details[data-general-image-shared="true"]') as HTMLElement;
  expect(within(sharedSingle).getByText(/lockers-see-through\.png/)).toBeTruthy();
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe(expectedHold);

  // Ticked 2 references: pluralized cleanly and filenames appear only once each (in the Reference Photos list).
  rerender(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={geminiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={true}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      paidHoldSummary={baseHold}
      references={[tickedOne, secondRef]}
      onAddReferenceFile={onAddReferenceFile}
      onToggleReferenceImageService={onToggleReferenceImageService}
      onRemoveReference={onRemoveReference}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  expect(container.querySelector('[data-general-image-send-service-recipient]')?.textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient(2));
  expect(container.querySelector('[data-general-image-send-service-references]')).toBeNull();
  expect(container.querySelector('[data-general-image-send-recipient]')?.textContent).not.toContain('lockers-see-through.png');
  expect(container.querySelector('[data-general-image-send-recipient]')?.textContent).not.toContain('locker-shelf-lighting.png');
  expect(cardFaceText(container).match(/lockers-see-through\.png/g)).toHaveLength(1);
  expect(cardFaceText(container).match(/locker-shelf-lighting\.png/g)).toHaveLength(1);
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe(expectedHold);

  // Turning off image services disables and unchecks per-reference ticks and removes the image service recipient line.
  rerender(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={geminiWorker}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={false}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      paidHoldSummary={null}
      references={[tickedOne]}
      onAddReferenceFile={onAddReferenceFile}
      onToggleReferenceImageService={onToggleReferenceImageService}
      onRemoveReference={onRemoveReference}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  const disabledToggle = container.querySelector('[data-general-image-send-reference-toggle="ref-locker"]') as HTMLInputElement;
  expect(disabledToggle.checked).toBe(false);
  expect(disabledToggle.disabled).toBe(true);
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.turnOnImageServiceForReference)).toBeTruthy();
  expect(container.querySelector('[data-general-image-send-service-recipient]')).toBeNull();

  // Remove button detaches the reference photo.
  fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.removeReference('lockers-see-through.png') }));
  expect(onRemoveReference).toHaveBeenCalledWith('ref-locker');
});

it('orders the request, then the image-service switch with its money line, then attached references before Mark the area, above a pinned footer with recipients and Send', () => {
  const { container } = render(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={codexGeminiWorker()}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices={true}
      maxImageCostMicros={2_000_000}
      remainingImageAllowanceMicros={2_000_000}
      paidHoldSummary={generalImagePaidHoldSummary(1, 1_500_000)}
      onAdjustArea={vi.fn()}
      references={[{
        id: 'ref-1',
        name: 'locker-real.png',
        width: 1000,
        height: 1000,
        thumbnailUrl: 'data:image/png;base64,REF==',
        sendToImageService: true,
      }]}
      onAddReferenceFile={vi.fn()}
      onToggleReferenceImageService={vi.fn()}
      onRemoveReference={vi.fn()}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );

  const body = container.querySelector('[data-general-image-send-body="true"]')!;
  const footer = container.querySelector('[data-general-image-send-footer="true"]')!;
  const photo = container.querySelector('[data-general-image-send-photo-container="true"]')!;
  const markArea = container.querySelector('[data-general-image-send-mark-area="true"]')!;
  const references = container.querySelector('[data-general-image-send-references="true"]')!;
  const imageService = container.querySelector('[data-general-image-send-card-image-service="true"]')!;
  const recipient = container.querySelector('[data-general-image-send-recipient="true"]')!;
  const paidHold = container.querySelector('[data-general-image-paid-hold="send-card"]')!;
  const sendButton = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto });
  const sendWithout = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithoutPhoto });

  const isBefore = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(body.contains(photo)).toBe(true);
  expect(body.contains(markArea)).toBe(true);
  expect(body.contains(references)).toBe(true);
  expect(body.contains(imageService)).toBe(true);
  expect(footer.contains(recipient)).toBe(true);
  expect(imageService.contains(paidHold)).toBe(true);
  expect(footer.contains(sendButton)).toBe(true);
  expect(footer.contains(sendWithout)).toBe(true);

  // The image-service switch and its money line come right after the request, above the optional sections.
  expect(isBefore(photo, imageService)).toBe(true);
  // An attached reference decides what the image service sees, so it comes before marking.
  expect(isBefore(imageService, references)).toBe(true);
  expect(isBefore(references, markArea)).toBe(true);
  expect(isBefore(markArea, footer)).toBe(true);
  expect(isBefore(recipient, sendButton)).toBe(true);
  expect(isBefore(sendButton, sendWithout)).toBe(true);
  expect(footer.className).toContain('sticky');
  expect(footer.className).toContain('-bottom-3');
});

it('labels the words-only send honestly and rewords the planner line while it is pointed at or focused', () => {
  const { container } = render(
    <GeneralImageSendCard
      goal="Make the glass look real"
      worker={codexGeminiWorker()}
      photoUrl="data:image/png;base64,AA=="
      maxModelCostMicros={1_500_000}
      allowImageServices
      maxImageCostMicros={2_000_000}
      paidHoldSummary={generalImagePaidHoldSummary(1, 1_500_000)}
      sending={false}
      blockedReason={null}
      onSend={vi.fn()}
      onMoreOptions={vi.fn()}
    />,
  );
  const planner = () => container.querySelector('[data-general-image-send-planner-recipient]')!;
  const wordsOnly = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithoutPhoto });
  // The label names who gets only words; the image service line above still says the photo goes to it.
  expect(wordsOnly.textContent).toBe('Send only words to the planner');
  expect(container.querySelector('[data-general-image-send-service-recipient]')?.textContent).toMatch(/photo/u);
  expect(planner().textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient());
  expect(planner().parentElement?.textContent).toContain('GPT-6.2 Sol');
  fireEvent.focus(wordsOnly);
  expect(planner().getAttribute('data-general-image-send-planner-recipient')).toBe('words-only');
  expect(planner().textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipientWordsOnly());
  fireEvent.blur(wordsOnly);
  expect(planner().textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient());
  fireEvent.pointerEnter(wordsOnly);
  expect(planner().getAttribute('data-general-image-send-planner-recipient')).toBe('words-only');
  fireEvent.pointerLeave(wordsOnly);
  expect(planner().getAttribute('data-general-image-send-planner-recipient')).toBe('with-preview');
  // The money line uses the shared formatter and never says held.
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Never more than $1.50');
});

it('notes an unticked logo while the image service is on, and keeps the tick off by default', () => {
  const reference = (sendToImageService: boolean): GeneralImageSendCardReference => ({
    id: 'logo-1', name: 'brand.png', width: 520, height: 200, thumbnailUrl: 'data:image/png;base64,REF==', sendToImageService,
  });
  const props = {
    goal: 'Put this logo on the mug', worker: codexGeminiWorker(), photoUrl: 'data:image/png;base64,AA==', maxModelCostMicros: 1_500_000,
    maxImageCostMicros: 2_000_000, onToggleReferenceImageService: vi.fn(), sending: false, blockedReason: null, onSend: vi.fn(), onMoreOptions: vi.fn(),
  } as const;
  const { container, rerender } = render(<GeneralImageSendCard {...props} allowImageServices references={[reference(false)]} />);
  const toggle = container.querySelector<HTMLInputElement>('[data-general-image-send-reference-toggle="logo-1"]')!;
  expect(toggle.checked).toBe(false);
  expect(container.querySelector('[data-general-image-send-reference-unticked-note="logo-1"]')?.textContent).toBe('Gemini won’t see this logo unless you tick it.');
  // The tick and the note name the same thing.
  expect(toggle.getAttribute('aria-label')).toBe('Let Gemini see this logo');
  // An unticked logo stays out of the header: only what the image service receives sits beside the request.
  expect(container.querySelector('[data-general-image-send-header-reference="logo-1"]')).toBeNull();
  // The tick is the kit checkbox now, drawn by the control baseline instead of an Ask accent class.
  expect(toggle.type).toBe('checkbox');
  rerender(<GeneralImageSendCard {...props} allowImageServices references={[reference(true)]} />);
  expect(container.querySelector('[data-general-image-send-reference-unticked-note]')).toBeNull();
  expect(container.querySelector('[data-general-image-send-header-reference="logo-1"]')).not.toBeNull();
  rerender(<GeneralImageSendCard {...props} allowImageServices={false} references={[reference(false)]} />);
  expect(container.querySelector('[data-general-image-send-reference-unticked-note]')).toBeNull();
  expect(screen.getByText(GENERAL_IMAGE_SEND_CARD_COPY.turnOnImageServiceForReference)).toBeTruthy();
});

it('shows a larger outlined preview of a marked area and a flat Connecting… send while the engine connects', () => {
  const { container } = render(<GeneralImageSendCard goal="Remove this" worker={null} photoUrl="data:image/png;base64,AA=="
    areaOverlayUrl="data:image/png;base64,OV==" hasMarkedArea onAdjustArea={vi.fn()} maxModelCostMicros={1_500_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  const preview = container.querySelector('[data-general-image-send-area-preview="true"]')!;
  expect(preview.querySelectorAll('img')).toHaveLength(2);
  expect(screen.getByRole('img', { name: GENERAL_IMAGE_SEND_CARD_COPY.areaPreviewAlt })).toBeTruthy();
  const tools = container.querySelector('[role="group"]')!;
  expect(tools.getAttribute('aria-label')).toBe(GENERAL_IMAGE_SEND_CARD_COPY.markArea);
  expect(tools.querySelectorAll('[data-general-image-send-area-tool]')).toHaveLength(2);
  const primary = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.connecting }) as HTMLButtonElement;
  expect(primary.disabled).toBe(true);
  // The live region sits outside the disabled button.
  expect(primary.querySelector('[role="status"]')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.connecting);
  expect(primary.getAttribute('data-general-image-send-primary')).toBe('waiting');
  expect(primary.className).not.toContain('bg-ask-action');
});

it('says logo only for the word logo or logos, not inside another word', () => {
  const props = {
    worker: codexGeminiWorker(), photoUrl: 'data:image/png;base64,AA==', maxModelCostMicros: 1_500_000, allowImageServices: true,
    maxImageCostMicros: 2_000_000, onToggleReferenceImageService: vi.fn(), sending: false, blockedReason: null, onSend: vi.fn(), onMoreOptions: vi.fn(),
  } as const;
  const ref = (name: string): GeneralImageSendCardReference => ({ id: 'r', name, width: 10, height: 10, thumbnailUrl: 'data:image/png;base64,REF==', sendToImageService: false });
  const note = (container: HTMLElement) => container.querySelector('[data-general-image-send-reference-unticked-note="r"]')?.textContent;
  const cases: ReadonlyArray<readonly [string, string, 'logo' | 'reference']> = [
    ['Add the logos to the bag', 'a.png', 'logo'],
    ['Match the colours', 'my_logo.png', 'logo'],
    ['Match the colours', 'catalogo.png', 'reference'],
  ];
  for (const [goal, name, noun] of cases) {
    const { container, unmount } = render(<GeneralImageSendCard {...props} goal={goal} references={[ref(name)]} />);
    expect(note(container)).toBe(GENERAL_IMAGE_SEND_CARD_COPY.referenceNotSent('Gemini', noun));
    unmount();
  }
});

it('keeps Mark the area to Point | Brush, and Add a reference in its own Reference photos row, with focus kept on it', () => {
  const { container } = render(<GeneralImageSendCard goal="Make the glass look real" worker={codexGeminiWorker()} photoUrl="data:image/png;base64,AA=="
    maxModelCostMicros={1_500_000} onAdjustArea={vi.fn()} onAddReferenceFile={vi.fn()} sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  const markRow = container.querySelector('[data-general-image-send-mark-area="true"]')!;
  const add = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.addReferencePhoto });
  // Nothing marked and nothing attached: Add a reference still sits under Reference photos, not beside Point | Brush.
  expect(markRow.contains(add)).toBe(false);
  expect(container.querySelector('[data-general-image-send-references="true"]')?.contains(add)).toBe(true);
  // The hint is said once, as text; the Point | Brush group carries no hover copy of it.
  expect(within(markRow as HTMLElement).getByRole('group', { name: GENERAL_IMAGE_SEND_CARD_COPY.markArea }).hasAttribute('title')).toBe(false);
  add.focus();
  fireEvent.click(add);
  const open = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.addReferencePhoto });
  expect(container.querySelector('[data-general-image-send-references="true"]')?.contains(open)).toBe(true);
  expect(container.querySelector('[data-general-image-send-reference-picker="true"]')).not.toBeNull();
  expect(document.activeElement).toBe(open);
  fireEvent.click(open);
  expect(document.activeElement).toBe(screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.addReferencePhoto }));
});

it('says "Stand-in engine" above the recipients for the replay stand-in only; a real engine\'s card is unchanged', () => {
  const props = { goal: 'Make the photo a little warmer.', photoUrl: null, maxModelCostMicros: 1_500_000, sending: false, blockedReason: null, onSend: vi.fn(), onMoreOptions: vi.fn() };
  const real = render(<GeneralImageSendCard {...props} worker={readyWorker()} />);
  const footer = (root: HTMLElement) => root.querySelector('[data-general-image-send-footer]')?.textContent ?? '';
  const realText = real.container.textContent ?? '';
  const realFooter = footer(real.container);
  expect(real.container.querySelector('[data-general-image-send-stand-in]')).toBeNull();
  expect(realText).not.toContain('Stand-in');
  cleanup();
  const standIn = render(<GeneralImageSendCard {...props} worker={{ ...readyWorker(), workerId: 'replay-engine' }} />);
  expect(standIn.container.querySelector('[data-general-image-send-stand-in]')?.textContent).toBe(GENERAL_IMAGE_SEND_CARD_COPY.standIn);
  // The recipients and Send read as they do for a real engine, under the stand-in line.
  expect(footer(standIn.container).replace(GENERAL_IMAGE_SEND_CARD_COPY.standIn, '')).toBe(realFooter);
});

it('stacks the cost line above the Image limit field and says what is left only once it differs from the field', () => {
  const props = {
    goal: 'Remove the corner logo', worker: codexGeminiWorker(), photoUrl: 'data:image/png;base64,AA==', maxModelCostMicros: 1_500_000,
    allowImageServices: true, maxImageCostMicros: 2_000_000, paidHoldSummary: generalImagePaidHoldSummary(1, 1_500_000),
    sending: false, blockedReason: null, onSend: vi.fn(), onMoreOptions: vi.fn(),
  };
  const { container, rerender } = render(<GeneralImageSendCard {...props} remainingImageAllowanceMicros={2_000_000} />);
  const line = () => container.querySelector('[data-general-image-paid-hold="send-card"]')!;
  // A new request: the field shows $2.00, so the line does not repeat it.
  expect(line().textContent).toBe('Never more than $1.50');
  const field = screen.getByRole('textbox', { name: GENERAL_IMAGE_SEND_CARD_COPY.imageLimit });
  // One column: the cost line first at full width, the label and field on their own row below it.
  const row = line().parentElement!;
  expect(row.className.split(' ')).toEqual(expect.arrayContaining(['grid', 'gap-1.5', 'pl-6']));
  expect(row.className.split(' ')).not.toContain('flex');
  expect(row.children[0]).toBe(line());
  expect(row.children[1]!.contains(field)).toBe(true);
  expect(field.className.split(' ')).toContain('w-[5.5rem]');
  // Mid-request the remaining amount differs from the field, and the line says so.
  rerender(<GeneralImageSendCard {...props} remainingImageAllowanceMicros={500_000} />);
  expect(line().textContent).toBe('Never more than $1.50 · $0.50 left');
});

it('says Send, not Start, in What leaves this device, with every other fact word for word from the setup form', () => {
  const { container, rerender } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={codexGeminiWorker()}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000} allowImageServices maxImageCostMicros={2_000_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  const shared = () => container.querySelector('details[data-general-image-shared="true"]') as HTMLElement;
  expect(within(shared()).getByText('No image bytes leave this device before you send.')).toBeTruthy();
  expect(within(shared()).getByText(GENERAL_IMAGE_SEND_CARD_COPY.modelSharing)).toBeTruthy();
  expect(within(shared()).getByText(GENERAL_IMAGE_SEND_CARD_COPY.previewsMeaning)).toBeTruthy();
  expect(within(shared()).getByText('The image service is on for this request.')).toBeTruthy();
  expect(shared().textContent).not.toMatch(/\bStart\b/u);
  // Only the verb differs from the setup form's strings, which stay as they were.
  expect(GENERAL_IMAGE_SEND_CARD_COPY.modelSharing).toBe(GENERAL_IMAGE_SETUP_COPY.modelSharing.replace('Start sends', 'Sending sends'));
  expect(GENERAL_IMAGE_SEND_CARD_COPY.previewsMeaning).toBe(GENERAL_IMAGE_SETUP_COPY.previewsMeaning.replace('after Start', 'after you send'));
  expect(GENERAL_IMAGE_SEND_CARD_COPY.noSharing).toBe(GENERAL_IMAGE_SETUP_COPY.noSharing.replace('before Start', 'before you send'));
  rerender(<GeneralImageSendCard goal="Remove the corner logo" worker={codexGeminiWorker()}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000} allowImageServices={false} maxImageCostMicros={2_000_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(within(shared()).getByText('The image service is off for this request.')).toBeTruthy();
});

it('names the image limit and the planner spending limit apart, and says the raise button in sentence case', () => {
  const onLimit = vi.fn();
  const { container } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={codexGeminiWorker()}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={500_000} allowImageServices maxImageCostMicros={100_000}
    requiredImageHoldMicros={150_000} hasMarkedArea onMaxImageCostMicrosChange={onLimit}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Raise limit to $0.15' }));
  expect(onLimit).toHaveBeenCalledWith(150_000);
  const shared = container.querySelector('details[data-general-image-shared="true"]') as HTMLElement;
  expect(within(shared).getByText('Planner spending limit: $0.50')).toBeTruthy();
  expect(shared.textContent).toContain('an empty reply may retry once within your image limit');
  expect(shared.textContent).not.toContain('retry once within your spending limit');
});

it('says why Send is greyed, and offers the raise, directly above the Send buttons in the footer, once', () => {
  const onLimit = vi.fn();
  const { container } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={codexGeminiWorker()}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={500_000} allowImageServices maxImageCostMicros={100_000}
    requiredImageHoldMicros={150_000} hasMarkedArea onMaxImageCostMicrosChange={onLimit}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  const footer = container.querySelector('[data-general-image-send-footer="true"]')!;
  const fixes = container.querySelectorAll('[data-general-image-allowance-fix="true"]');
  expect(fixes).toHaveLength(1);
  expect(footer.contains(fixes[0]!)).toBe(true);
  expect(fixes[0]!.nextElementSibling?.contains(screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto }))).toBe(true);
  expect(within(fixes[0] as HTMLElement).getByText(GENERAL_IMAGE_SEND_CARD_COPY.allowanceTooLow('$0.10', '$0.15'))).toBeTruthy();
  expect(container.querySelector('[data-general-image-send-body="true"]')?.textContent).not.toContain(GENERAL_IMAGE_SEND_CARD_COPY.allowanceTooLow('$0.10', '$0.15'));
  expect(screen.getByRole('textbox', { name: GENERAL_IMAGE_SEND_CARD_COPY.imageLimit }).getAttribute('aria-invalid')).toBe('true');
  // The raise stays the person's own click, with the same amount.
  expect(onLimit).not.toHaveBeenCalled();
  fireEvent.click(within(fixes[0] as HTMLElement).getByRole('button', { name: 'Raise limit to $0.15' }));
  expect(onLimit).toHaveBeenCalledWith(150_000);
});

it('lets the opened What leaves this device text span the card, with More options pinned beside its summary', () => {
  const { container } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={codexGeminiWorker()}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  const details = container.querySelector('details[data-general-image-shared="true"]')!;
  const row = details.parentElement!;
  expect(row.className.split(' ')).toEqual(expect.arrayContaining(['relative', 'py-1.5']));
  expect(row.className.split(' ')).not.toContain('flex');
  expect(details.className.split(' ')).toContain('w-full');
  expect(details.className.split(' ')).not.toContain('flex-1');
  expect(details.querySelector('summary')!.className.split(' ')).toContain('mr-28');
  const more = within(row as HTMLElement).getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.moreOptions });
  expect(more.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'right-0', 'top-1.5']));
});

it('says the whole photo needs a separate click only when the app stops and asks for it', () => {
  const card = (maxCostMicrosPerCall: number, provider: 'openai' | 'gemini', engineArea = false) => {
    const base = readyWorker();
    const { container, unmount } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={{ ...base, imageService: { ...base.imageService!, provider, maxCostMicrosPerCall } }}
      photoUrl={null} maxModelCostMicros={1_500_000} allowImageServices maxImageCostMicros={2_000_000} hasMarkedArea engineArea={engineArea}
      sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
    const text = container.querySelector('[data-general-image-send-service-recipient]')!.textContent!;
    unmount();
    return text;
  };
  // The engine asks because of what would leave, so the per-image limit does not change the sentence.
  for (const cap of [500_000, 200_001, 200_000, 180_000, 150_001, 150_000, 100_000]) expect(card(cap, 'openai')).toMatch(/^Crops around the marked area.*The whole photo needs a separate click\.$/u);
  for (const cap of [1_500_000, 150_000]) expect(card(cap, 'gemini')).toMatch(/The whole photo needs a separate click\.$/u);
  // An area the engine found: the click is promised only where main asks for every whole photo.
  expect(card(500_000, 'openai', true)).toMatch(/The whole photo needs a separate click\.$/u);
  for (const [cap, provider] of [[150_000, 'openai'], [150_000, 'gemini']] as const) expect(card(cap, provider, true)).not.toMatch(/separate click/iu);
});

it('names saved Looks and earlier edits with the Send button they go with, and in What leaves this device', () => {
  const card = (extraData: { withPreview: readonly GeneralImageExtraKind[]; wordsOnly: readonly GeneralImageExtraKind[] } | undefined) => <GeneralImageSendCard goal="Brighten" worker={readyWorker()} photoUrl={null} maxModelCostMicros={1_500_000} extraData={extraData}
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />;
  const { container, rerender } = render(card(undefined));
  const planner = () => container.querySelector('[data-general-image-send-planner-recipient]')!.textContent;
  const details = () => container.querySelector('details[data-general-image-shared="true"]')?.textContent;
  const wordsOnly = screen.getByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithoutPhoto });
  expect(container.textContent).not.toMatch(/Look|earlier edit|edit you kept/u);
  rerender(card({ withPreview: ['looks'], wordsOnly: ['looks', 'earlier-edits'] }));
  expect(planner()).toMatch(/names and descriptions of your saved Looks/u);
  expect(planner()).not.toMatch(/earlier edits/u);
  expect(details()).toContain(GENERAL_IMAGE_SEND_CARD_COPY.savedLooksSharing);
  expect(details()).toContain(GENERAL_IMAGE_SEND_CARD_COPY.earlierEditsSharing);
  fireEvent.focus(wordsOnly);
  expect(planner()).toMatch(/It does not see the photo\..*Looks.*earlier edits/u);
  rerender(card({ withPreview: ['earlier-edits'], wordsOnly: ['earlier-edits'] }));
  expect(planner()).toMatch(/Also steps from earlier edits\.$/u);
  expect(container.textContent).not.toMatch(/Look/u);
});

it('never gives a picture sent through the person\'s Antigravity sign-in the name of the billed service', () => {
  const model = 'gemini-nano-banana-3', billed = imageServiceDisplayName({ provider: 'gemini', model }), agy = imageServiceDisplayName({ provider: 'agy', model });
  expect(agy).not.toBe(billed);
  expect(agy).toMatch(/Google.*Antigravity/u);
});

it('says on the card that the person\'s own Antigravity rules and hooks apply, what Google may do with the photo and what it costs, for that service only', () => {
  const sentence = (imageProvider: string, cropFirst: boolean) => describeGeneralImageSendRecipients({ plannerLabel: null, plannerPaidLimit: null, imageServiceActive: true, serviceLabel: null, cropFirst, imageProvider }).imageServiceSentence;
  for (const cropFirst of [true, false]) {
    expect(sentence('agy', cropFirst)).toContain('Your own Antigravity rules and hooks apply to these calls.');
    expect(sentence('agy', cropFirst)).toMatch(/Google may review .* improve its products unless you opt out in Antigravity’s settings\..Uses your Antigravity plan\. This app doesn’t charge for it and can’t see whether Google counts it as plan usage or AI credits\./u);
    for (const other of ['gemini', 'openai']) expect(sentence(other, cropFirst)).not.toMatch(/Antigravity|improve its products|AI credits/u);
  }
});

it('names no price for a picture through the person\'s Antigravity, beside Send or in the details', () => {
  const base = codexGeminiWorker();
  const worker = { ...base, imageService: { ...base.imageService!, provider: 'agy' as const, model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1 } };
  const { container } = render(<GeneralImageSendCard goal="Remove the corner logo" worker={worker}
    photoUrl="data:image/png;base64,AA==" maxModelCostMicros={1_500_000} allowImageServices
    maxImageCostMicros={500_000} remainingImageAllowanceMicros={400_000} paidHoldSummary={generalImagePaidHoldSummary(1, 1)} hasMarkedArea
    sending={false} blockedReason={null} onSend={vi.fn()} onMoreOptions={vi.fn()} />);
  expect(container.querySelector('[data-general-image-paid-hold="send-card"]')?.textContent).toBe('Uses your Antigravity plan');
  expect(container.querySelector('[data-general-image-shared-service="true"]')?.textContent)
    .toBe('Image service: agy / gemini-nano-banana-3. Uses your Antigravity plan. This app doesn’t charge for it and can’t see whether Google counts it as plan usage or AI credits. The image limit does not cover it.');
});
