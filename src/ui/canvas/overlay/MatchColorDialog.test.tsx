// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ColorImage } from '@/lib/matchColor';
import type { TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import { MATCH_COLOR_COPY as COPY } from '@/ui/canvas/hooks/matchColorCopy';
import type { MatchColorReference, MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';
import { MatchColorDialog } from './MatchColorDialog';

let nextMockNodeId = 0;
vi.mock('@/lib/layer/lutEffect', () => ({
  buildLutEffect: () => {
    nextMockNodeId += 1;
    return { after: { revision: 1 }, node: { id: `node-${nextMockNodeId}` } };
  },
}));
vi.mock('@/lib/matchColor', () => ({ createMatchColorCube: () => ({}) }));
vi.mock('@/model/LutAsset', () => ({ createLutAsset: async (id: string) => ({ id }) }));

beforeAll(() => {
  // jsdom has none of these; Radix Select reads them on pointer events.
  for (const name of ['scrollIntoView', 'hasPointerCapture', 'setPointerCapture', 'releasePointerCapture']) {
    Object.defineProperty(Element.prototype, name, { configurable: true, value: () => false });
  }
});
afterEach(cleanup);

function makeSampleImage(pixels: readonly [number, number, number, number][]): ColorImage {
  const data = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach(([r, g, b, a], idx) => {
    data[idx * 4] = r;
    data[idx * 4 + 1] = g;
    data[idx * 4 + 2] = b;
    data[idx * 4 + 3] = a;
  });
  return { width: pixels.length, height: 1, data };
}

const referenceA = { kind: 'layer', key: 'layer:a', name: 'Ref A', layer: {} } as unknown as MatchColorReference;
const referenceB = { kind: 'tab', key: 'tab:b', name: 'Ref B', document: {} } as unknown as MatchColorReference;

const singleRefReview = {
  source: { revision: 1, name: 'studio-swatch' },
  target: { id: 't', name: 'Background' },
  references: [referenceA],
} as unknown as MatchColorReview;

const multiRefReview = {
  source: { revision: 1, name: 'studio-swatch' },
  target: { id: 't', name: 'Background' },
  references: [referenceA, referenceB],
} as unknown as MatchColorReview;

const samplePixels = {
  target: makeSampleImage([
    [40, 72, 104, 255],
    [88, 128, 160, 255],
    [208, 220, 232, 255],
  ]),
  reference: makeSampleImage([
    [136, 72, 48, 255],
    [184, 124, 92, 255],
    [232, 228, 220, 255],
  ]),
};

function setup(review: MatchColorReview = multiRefReview, sampleResult: unknown = samplePixels) {
  const sample = vi.fn(async () => sampleResult as never);
  const preview = vi.fn(() => ({ code: 'shown', leaseToken: 'lease' }) as never);
  const keep = vi.fn(() => true);
  const close = vi.fn();
  render(<MatchColorDialog review={review} sample={sample} preview={preview} keep={keep} close={close} />);
  return {
    keepBtn: screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement,
    sample,
    preview,
    keep,
    close,
  };
}

describe('MatchColorDialog header, preselection, swatches, and disabled Keep reasons', () => {
  it('renders a DialogIconTile header, document subtitle, and focuses the reference field rather than ×', () => {
    setup(multiRefReview);
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.getByText('studio-swatch · Background')).toBeTruthy();
    const closeButton = screen.getByRole('button', { name: new RegExp(`Close ${COPY.title}`) });
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
    expect(document.activeElement).not.toBe(closeButton);
  });

  it('preselects the sole reference on open, loads preview once, enables Keep, and renders in-memory color swatches', async () => {
    const { keepBtn, sample, preview } = setup(singleRefReview);
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    expect(sample).toHaveBeenCalledTimes(1);
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'show' }));
    expect(keepBtn.hasAttribute('aria-describedby')).toBe(false);

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    const swatchCard = dialog.querySelector<HTMLElement>('[data-match-color-swatch="ready"]');
    expect(swatchCard).toBeTruthy();
    const targetSwatches = Array.from(dialog.querySelectorAll('[data-match-swatch-group="target"] [data-swatch-color]'))
      .map(el => el.getAttribute('data-swatch-color'));
    const refSwatches = Array.from(dialog.querySelectorAll('[data-match-swatch-group="reference"] [data-swatch-color]'))
      .map(el => el.getAttribute('data-swatch-color'));
    expect(targetSwatches).toEqual(['#284868', '#5880a0', '#d0dce8']);
    expect(refSwatches).toEqual(['#884830', '#b87c5c', '#e8e4dc']);
  });

  it('handles sparse sample objects gracefully without crashing when swatch pixels are absent', async () => {
    const { keepBtn } = setup(singleRefReview, { target: {}, reference: {} });
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-match-color-swatch="ready"]')).toBeNull();
  });

  it('asks for a reference on first render when multiple references exist and ties Keep to that reason', () => {
    const { keepBtn, sample } = setup(multiRefReview);
    expect(keepBtn.disabled).toBe(true);
    expect(sample).not.toHaveBeenCalled();
    const status = screen.getByText(COPY.keepNeedsReference);
    expect(keepBtn.getAttribute('aria-describedby')).toBe(status.id);
  });

  it('names zero strength after a preview loads, and clears it at 50%', async () => {
    const { keepBtn } = setup(multiRefReview);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Ref A' }));
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    expect(keepBtn.hasAttribute('aria-describedby')).toBe(false);
    const slider = screen.getByRole('slider');
    slider.focus();
    await user.keyboard('{Home}');
    expect(keepBtn.disabled).toBe(true);
    const status = screen.getByText(COPY.keepZeroStrength);
    expect(keepBtn.getAttribute('aria-describedby')).toBe(status.id);
    await user.keyboard('{PageUp}{PageUp}{PageUp}{PageUp}{PageUp}');
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    expect(screen.queryByText(COPY.keepZeroStrength)).toBeNull();
    expect(keepBtn.hasAttribute('aria-describedby')).toBe(false);
  });

  it('takes a typed strength, and says so when it is out of range', async () => {
    const { keepBtn } = setup(singleRefReview);
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    const user = userEvent.setup();
    const field = screen.getByRole('spinbutton', { name: 'Strength value' }) as HTMLInputElement;
    await user.clear(field);
    await user.type(field, '40{Enter}');
    expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe('40');
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    await user.clear(field);
    await user.type(field, '140{Enter}');
    expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe('100');
    expect(screen.getByText('Strength set to the 100 % maximum.')).toBeTruthy();
  });

  it('puts Strength back to 100% with Reset, and leaves the reference chosen', async () => {
    const { keepBtn, sample } = setup(singleRefReview);
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    const user = userEvent.setup();
    const reset = screen.getByRole('button', { name: COPY.reset });
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    screen.getByRole('slider').focus();
    await user.keyboard('{PageDown}');
    expect(reset.getAttribute('aria-disabled')).toBeNull();
    await user.click(reset);
    expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe('100');
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    expect(sample).toHaveBeenCalledTimes(1);
  });

  it('requests viewport-resolution draft preview and replaces in place without clear flicker or new node ids across strength drags', async () => {
    const requests: TransientDocumentPreviewRequest[] = [];
    let leaseSeq = 0;
    let activeOnCleared: ((reason: 'owner-cleared' | 'source-changed' | 'replaced' | 'renderer-unavailable') => void) | undefined;
    const sample = vi.fn(async () => samplePixels);
    const preview = vi.fn((request: TransientDocumentPreviewRequest) => {
      requests.push(request);
      if (request.kind === 'clear') {
        activeOnCleared = undefined;
        return { code: 'cleared' as const };
      }
      const prevCleared = activeOnCleared;
      activeOnCleared = request.onCleared;
      prevCleared?.('replaced');
      leaseSeq += 1;
      return { code: 'shown' as const, leaseToken: `lease-${leaseSeq}` };
    });

    const { unmount } = render(
      <MatchColorDialog review={singleRefReview} sample={sample} preview={preview} keep={vi.fn(() => true)} close={vi.fn()} />,
    );
    const keepBtn = screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement;
    await waitFor(() => expect(keepBtn.disabled).toBe(false));

    const slider = screen.getByRole('slider');
    slider.focus();
    const user = userEvent.setup();
    // 100% -> 70%
    await user.keyboard('{PageDown}{PageDown}{PageDown}');
    // 70% -> 50%
    await user.keyboard('{PageDown}{PageDown}');
    await waitFor(() => {
      expect(slider.getAttribute('aria-valuenow')).toBe('50');
      expect(keepBtn.disabled).toBe(false);
      expect(requests.length).toBeGreaterThanOrEqual(3);
    });

    // No intermediate clear between 100% -> 70% -> 50%, every show uses previewAtViewport and one stable node id.
    expect(requests.every(req => req.kind === 'show')).toBe(true);
    const showRequests = requests.filter((req): req is Extract<TransientDocumentPreviewRequest, { kind: 'show' }> => req.kind === 'show');
    expect(showRequests.every(req => req.presentation.previewAtViewport === true)).toBe(true);
    const firstNodeId = showRequests[0]?.affectedEffectNodeIds[0];
    expect(firstNodeId).toBeTruthy();
    expect(showRequests.every(req => req.affectedEffectNodeIds.length === 1 && req.affectedEffectNodeIds[0] === firstNodeId)).toBe(true);
    expect(screen.queryByText(COPY.changed)).toBeNull();

    // Unmounting clears the latest active lease once.
    unmount();
    expect(requests.at(-1)).toEqual(expect.objectContaining({ kind: 'clear', leaseToken: `lease-${leaseSeq}` }));
  });

  it('still surfaces source-changed revocations and clears a prior lease when a later show becomes occupied', async () => {
    const requests: TransientDocumentPreviewRequest[] = [];
    let occupied = false;
    let leaseSeq = 0;
    let activeOnCleared: ((reason: 'owner-cleared' | 'source-changed' | 'replaced' | 'renderer-unavailable') => void) | undefined;
    const sample = vi.fn(async () => samplePixels);
    const preview = vi.fn((request: TransientDocumentPreviewRequest) => {
      requests.push(request);
      if (request.kind === 'clear') {
        activeOnCleared = undefined;
        return { code: 'cleared' as const };
      }
      if (occupied) return { code: 'occupied' as const };
      const prevCleared = activeOnCleared;
      activeOnCleared = request.onCleared;
      prevCleared?.('replaced');
      leaseSeq += 1;
      return { code: 'shown' as const, leaseToken: `lease-${leaseSeq}` };
    });

    render(
      <MatchColorDialog review={singleRefReview} sample={sample} preview={preview} keep={vi.fn(() => true)} close={vi.fn()} />,
    );
    const keepBtn = screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement;
    await waitFor(() => expect(keepBtn.disabled).toBe(false));

    // When a later tick hits occupied, the previously active lease must be cleared so no stale frame lingers.
    occupied = true;
    const slider = screen.getByRole('slider');
    slider.focus();
    const user = userEvent.setup();
    await user.keyboard('{PageDown}');
    expect(await screen.findByText(COPY.occupied)).toBeTruthy();
    expect(keepBtn.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: COPY.turnOffCompare })).toBeNull();
    expect(requests.at(-1)).toEqual(expect.objectContaining({ kind: 'clear', leaseToken: 'lease-1' }));

    // Recover preview, then fire an external source-changed revocation on the active lease.
    occupied = false;
    await user.keyboard('{PageDown}');
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    activeOnCleared?.('source-changed');
    expect(await screen.findByText(COPY.changed)).toBeTruthy();
    expect(keepBtn.disabled).toBe(true);
  });

  it('offers Turn Off Compare when preview is occupied and retries immediately when clicked', async () => {
    let compareEnabled = true;
    const sample = vi.fn(async () => samplePixels);
    const preview = vi.fn((request: TransientDocumentPreviewRequest) => {
      if (request.kind === 'clear') return { code: 'cleared' as const };
      if (compareEnabled) return { code: 'occupied' as const };
      return { code: 'shown' as const, leaseToken: 'lease-recovered' };
    });
    const turnOffCompare = vi.fn(() => {
      compareEnabled = false;
    });

    render(
      <MatchColorDialog
        review={singleRefReview}
        sample={sample}
        preview={preview}
        keep={vi.fn(() => true)}
        close={vi.fn()}
        turnOffCompare={turnOffCompare}
      />,
    );

    const keepBtn = screen.getByRole('button', { name: COPY.keep }) as HTMLButtonElement;
    expect(await screen.findByText(COPY.occupied)).toBeTruthy();
    expect(keepBtn.disabled).toBe(true);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: COPY.turnOffCompare }));

    expect(turnOffCompare).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(keepBtn.disabled).toBe(false));
    expect(screen.queryByText(COPY.occupied)).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.turnOffCompare })).toBeNull();
  });
});
