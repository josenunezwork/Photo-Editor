// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createAspectFitPreprocess,
  createLocalSegmentationSelectionCandidate,
  type LocalSegmentationSourceBinding,
} from '@/lib/automation/spatial/localSegmentation';
import { TooltipProvider } from '@/ui/primitives';
import {
  LOCAL_SEGMENTATION_SUBTITLE,
  LocalSegmentationSelectionDialog,
  localSegmentationPreviewPixel,
  localSegmentationSelectionCoverage,
} from './segmentation-lazy/LocalSegmentationSelectionDialog';
import type { LocalSegmentationRuntime } from './segmentation-lazy/localSegmentationRuntime';

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverMock, writable: true });
afterEach(cleanup);

function binding(): LocalSegmentationSourceBinding {
  return {
    source: {},
    document: {},
    documentId: 'document-1',
    revision: 1,
    generation: 1,
    sourceDigest: 'a'.repeat(64),
    width: 3,
    height: 1,
  };
}

function logitsForLeftSubject(): Float32Array {
  const logits = new Float32Array(256 * 256 * 6);
  for (let index = 0; index < 256 * 256; index += 1) {
    logits[index * 6] = 8;
    if (index % 256 < 85) logits[index * 6 + 1] = 12;
  }
  return logits;
}

describe('localSegmentationSelectionCoverage', () => {
  it('anchors transparent checkerboard backing to preview coordinates before tinting', () => {
    const transparentBlue = Uint8Array.of(0, 0, 255, 0);
    expect(localSegmentationPreviewPixel(transparentBlue, 0, false, 0, 0)).toEqual([70, 70, 70, 255]);
    // The same source sample crosses a preview-space 8 px cell boundary.
    expect(localSegmentationPreviewPixel(transparentBlue, 0, false, 8, 0)).toEqual([44, 44, 44, 255]);
    expect(localSegmentationPreviewPixel(transparentBlue, 0, true, 8, 0)).toEqual([53, 97, 169, 255]);
  });
  it('keeps selection-only Subject, Background, and Sky candidates when coverage exceeds treatment limits', async () => {
    const fullSubject = logitsForLeftSubject();
    for (let index = 0; index < 256 * 256; index += 1) fullSubject[index * 6 + 1] = 12;
    const subject = await createLocalSegmentationSelectionCandidate({ binding: binding(), kind: 'subject', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits: fullSubject, rgba: new Uint8Array(12).fill(255) });
    const background = await createLocalSegmentationSelectionCandidate({ binding: binding(), kind: 'background', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits: logitsForLeftSubject(), rgba: new Uint8Array(12).fill(255) });
    const skyLogits = new Float32Array(256 * 256 * 6); for (let index = 0; index < 256 * 256; index += 1) skyLogits[index * 6] = 12;
    const sky = await createLocalSegmentationSelectionCandidate({ binding: binding(), kind: 'sky-estimate', threshold: .55, backend: 'wasm', preprocess: createAspectFitPreprocess(3, 1), logits: skyLogits, rgba: Uint8Array.of(100, 130, 220, 0, 100, 130, 220, 0, 100, 130, 220, 0) });
    expect(localSegmentationSelectionCoverage(subject)).toEqual(new Uint8Array([255, 255, 255]));
    expect(localSegmentationSelectionCoverage(background)).toEqual(new Uint8Array([0, 255, 255]));
    expect(localSegmentationSelectionCoverage(sky)).toEqual(new Uint8Array([255, 255, 255]));
  });
  it('uses a reviewed Subject candidate as ordinary selection coverage', async () => {
    const candidate = await createLocalSegmentationSelectionCandidate({
      binding: binding(),
      kind: 'subject',
      threshold: 0.55,
      backend: 'wasm',
      preprocess: createAspectFitPreprocess(3, 1),
      logits: logitsForLeftSubject(),
      rgba: new Uint8Array(12).fill(255),
    });

    expect(localSegmentationSelectionCoverage(candidate)).toEqual(new Uint8Array([255, 0, 0]));
  });

  it('inverts the stored subject coverage only for an explicit Background candidate', async () => {
    const candidate = await createLocalSegmentationSelectionCandidate({
      binding: binding(),
      kind: 'background',
      threshold: 0.55,
      backend: 'wasm',
      preprocess: createAspectFitPreprocess(3, 1),
      logits: logitsForLeftSubject(),
      rgba: new Uint8Array(12).fill(255),
    });

    expect(localSegmentationSelectionCoverage(candidate)).toEqual(new Uint8Array([0, 255, 255]));
  });
});

describe('LocalSegmentationSelectionDialog copy and controls', () => {
  it('shows strictness as a percentage without raw 0-1 numbers and uses plain words', () => {
    render(
      <TooltipProvider>
        <LocalSegmentationSelectionDialog
          binding={binding()}
          initialKind="subject"
          onAccept={vi.fn(() => true)}
          onOpenChange={vi.fn()}
          open={true}
          rgba={new Uint8Array(12).fill(255)}
        />
      </TooltipProvider>,
    );

    // Where it runs stays visible and describes the dialog; the full sentence stays in Details.
    const dialog = screen.getByRole('dialog');
    expect(LOCAL_SEGMENTATION_SUBTITLE).toBe('On this device · makes a selection only');
    expect(screen.getByText(LOCAL_SEGMENTATION_SUBTITLE).id).toBe(dialog.getAttribute('aria-describedby'));
    expect(screen.getByText(/Nothing leaves this device\. This only makes a selection\. It doesn't change any pixels\./)).toBeTruthy();
    expect(screen.getByText('Higher selects less')).toBeTruthy();
    expect(screen.queryByText(/0\.55/)).toBeNull();
    expect(screen.queryByText(/local candidate/i)).toBeNull();
    // One primary: it finds first; Use Selection appears only once there is a preview.
    expect(screen.getByRole('button', { name: 'Find Subject' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use Selection' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Background…' }).getAttribute('aria-disabled')).toBe('true');

    // Strictness is the shared Slider: same 0.35–0.8 range, shown as a percentage.
    const slider = screen.getByRole('slider', { name: 'Selection strictness' });
    expect(slider.getAttribute('aria-valuenow')).toBe('0.55');
    expect(slider.getAttribute('aria-valuetext')).toBe('55%');
    expect(screen.getByText('55%')).toBeTruthy();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('0.6');
    // A key step also shows the Slider's own value bubble, which is paint; the readout beside the label must move too.
    expect(screen.getByText('60%', { ignore: '[data-slider-bubble]' })).toBeTruthy();
    expect(slider.querySelector('[data-slider-bubble]')?.textContent).toBe('60%');

    // What to select is a radiogroup of cards; the primary follows the choice.
    const cards = screen.getByRole('radiogroup', { name: 'What to select' });
    expect(cards).toBeTruthy();
    expect(screen.getByRole('radio', { name: /^Subject/ }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /^Background/ }));
    expect(screen.getByRole('button', { name: 'Find Background' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Background…' })).toBeNull();
    expect(screen.queryByText(/experimental estimate/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^Sky/ }));
    expect(screen.getByRole('button', { name: 'Find Sky' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Before you use Sky' }).textContent).toContain('Sky is an experimental estimate along the top edge. Check its boundary carefully.');
  });
  it('names the busy-state button Stop, keeps threshold 0-1, and switches to Find Again after a result', async () => {
    const user = userEvent.setup();
    let capturedSignal = null as AbortSignal | null;
    const segmentSelection = vi.fn(async (input: { readonly threshold: number; readonly signal?: AbortSignal }) => {
      capturedSignal = input.signal ?? null;
      return new Promise<never>(() => {});
    });
    const runtime = {
      initialize: vi.fn(async () => undefined),
      dispose: vi.fn(),
      segmentSelection,
    } as unknown as LocalSegmentationRuntime;

    render(
      <TooltipProvider>
        <LocalSegmentationSelectionDialog
          binding={binding()}
          initialKind="subject"
          onAccept={vi.fn(() => true)}
          onOpenChange={vi.fn()}
          open={true}
          rgba={new Uint8Array(12).fill(255)}
          runtime={runtime}
        />
      </TooltipProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Find Subject' }));
    const stopButton = await screen.findByRole('button', { name: 'Stop' });
    expect(segmentSelection).toHaveBeenCalledWith(expect.objectContaining({ threshold: 0.55 }));

    await user.click(stopButton);
    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());

    const resolvedCandidate = await createLocalSegmentationSelectionCandidate({
      binding: binding(),
      kind: 'subject',
      threshold: 0.55,
      backend: 'wasm',
      preprocess: createAspectFitPreprocess(3, 1),
      logits: logitsForLeftSubject(),
      rgba: new Uint8Array(12).fill(255),
    });
    segmentSelection.mockResolvedValueOnce(resolvedCandidate as never);

    await user.click(screen.getByRole('button', { name: 'Find Subject' }));
    await screen.findByRole('button', { name: 'Find Again' });
    // The primary turned into Use Selection and holds focus; Remove Background is live for a Subject.
    const use = screen.getByRole('button', { name: 'Use Selection' });
    await waitFor(() => expect(document.activeElement).toBe(use));
    expect(screen.queryByRole('button', { name: 'Find Subject' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Background…' }).getAttribute('aria-disabled')).toBeNull();
  });
});
