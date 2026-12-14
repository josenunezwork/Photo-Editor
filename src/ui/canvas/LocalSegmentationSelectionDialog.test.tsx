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

    expect(screen.getByText(/Strictness 55% · higher selects less/)).toBeTruthy();
    expect(screen.queryByText(/0\.55/)).toBeNull();
    expect(screen.getByText(/This only makes a selection\. It doesn't change any pixels\./)).toBeTruthy();
    expect(screen.queryByText(/local candidate/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Find Subject' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Use Selection' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Background…' })).toBeTruthy();

    const slider = screen.getByRole('slider') as HTMLInputElement;
    expect(slider.value).toBe('0.55');
    fireEvent.change(slider, { target: { value: '0.7' } });
    expect(screen.getByText(/Strictness 70% · higher selects less/)).toBeTruthy();
    expect(slider.value).toBe('0.7');

    const targetSelect = screen.getByRole('combobox', { name: 'What to select' });
    fireEvent.change(targetSelect, { target: { value: 'background' } });
    expect(screen.getByRole('button', { name: 'Find Background' })).toBeTruthy();
    fireEvent.change(targetSelect, { target: { value: 'sky-estimate' } });
    expect(screen.getByRole('button', { name: 'Find Sky' })).toBeTruthy();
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
    expect(screen.getByRole('button', { name: 'Use Selection' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Background…' })).toBeTruthy();
  });
});
