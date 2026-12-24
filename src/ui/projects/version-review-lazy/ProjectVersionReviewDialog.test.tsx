// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { History } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_VERSION_REVIEW_COPY } from '@/ui/projects/projectVersionReviewCopy';
import { ProjectVersionReviewDialog } from './ProjectVersionReviewDialog';
import { computeFitScale } from './useVersionReviewViewport';
import { VERSION_REVIEW_COPY } from './versionReviewCopy';
import { VERSION_REVIEW_PREVIEW_EDGE, fittedVersionReviewSize, type VersionReviewTarget } from './versionReviewModel';

const mocks = vi.hoisted(() => ({
  loadHeader: vi.fn(),
  loadFitted: vi.fn(),
  loadRegion: vi.fn(),
  loadOriginal: vi.fn(),
  loadOriginalRegion: vi.fn(),
}));

vi.mock('./originalVersionPreview', () => ({
  loadOriginalVersionPreview: (...args: unknown[]) => mocks.loadOriginal(...args),
  loadOriginalVersionRegion: (...args: unknown[]) => mocks.loadOriginalRegion(...args),
}));

vi.mock('@/lib/library/projectDocuments', () => ({
  loadProjectDocumentSnapshotHeader: (...args: unknown[]) => mocks.loadHeader(...args),
  loadProjectDocumentFittedComposite: (...args: unknown[]) => mocks.loadFitted(...args),
  loadProjectDocumentCompositeRegion: (...args: unknown[]) => mocks.loadRegion(...args),
}));

function solidPreview(width: number, height: number, r: number, g: number, b: number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

describe('ProjectVersionReviewDialog at 24 MP camera dimensions', () => {
  const putImageData = vi.fn();

  afterEach(cleanup);

  beforeEach(() => {
    mocks.loadHeader.mockReset();
    mocks.loadFitted.mockReset();
    mocks.loadRegion.mockReset();
    putImageData.mockReset();

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      ((contextId: string) => (contextId === '2d' ? ({ putImageData } as unknown as CanvasRenderingContext2D) : null)) as typeof HTMLCanvasElement.prototype.getContext,
    );
  });

  it('renders fitted display previews for 24 MP (6016×4016) head and saved version without oversize refusal', async () => {
    const width = 6016;
    const height = 4016;
    const fitted = fittedVersionReviewSize(width, height);
    const doc = createBlankDocument(width, height, 'watch-0');

    mocks.loadHeader.mockImplementation(async (id: string) => ({
      document: doc,
      fidelity: id === 'tile-head-24mp' ? ('editable' as const) : ('flattened' as const),
      resourceIds: ['__composite__'],
      layerSourceResourceIds: new Map(),
      layerMaskResourceIds: new Map(),
    }));
    mocks.loadFitted.mockImplementation(async (id: string, maxEdge: number) => ({
      sourceWidth: width,
      sourceHeight: height,
      pixels: id === 'tile-head-24mp'
        ? solidPreview(fitted.width, fitted.height, 40, 90, 160)
        : solidPreview(Math.min(maxEdge, fitted.width), fitted.height, 200, 160, 120),
    }));

    const target: VersionReviewTarget = {
      projectId: 'proj-1',
      createdAt: 1_000,
      refId: 'ref-1',
      identity: 'visit-1',
      addedAt: 2_000,
      head: {
        tileDocumentId: 'tile-head-24mp',
        title: 'watch-0',
        width,
        height,
        fidelity: 'editable',
      },
      versions: [
        {
          id: 'ver-1',
          tileDocumentId: 'tile-ver-24mp',
          title: 'watch-0',
          width,
          height,
          fidelity: 'flattened',
          savedAt: 3_000,
          description: 'Version 1 of 1 · “watch-0”',
        },
      ],
    };

    render(
      <ProjectVersionReviewDialog
        current={() => true}
        openCopy={vi.fn()}
        prepare={(task) => { void task(); }}
        restore={vi.fn()}
        target={target}
      />,
    );

    await waitFor(() => expect(putImageData).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(VERSION_REVIEW_COPY.oversize)).toBeNull();
    expect(mocks.loadFitted).toHaveBeenCalledWith('tile-head-24mp', VERSION_REVIEW_PREVIEW_EDGE);
    expect(mocks.loadFitted).toHaveBeenCalledWith('tile-ver-24mp', VERSION_REVIEW_PREVIEW_EDGE);
    expect(screen.getAllByText(VERSION_REVIEW_COPY.head).length).toBeGreaterThan(0);
    expect(screen.getAllByText(VERSION_REVIEW_COPY.version).length).toBeGreaterThan(0);
    expect(screen.queryByText(VERSION_REVIEW_COPY.added(target.addedAt))).toBeNull();
    expect(screen.getByText(VERSION_REVIEW_COPY.saved(target.versions[0]!.savedAt))).toBeTruthy();

    const canvases = screen.getAllByRole('img') as HTMLCanvasElement[];
    expect(canvases).toHaveLength(2);
    expect(canvases[0]?.hidden).toBe(false);
    expect(canvases[1]?.hidden).toBe(false);
    expect(canvases[0]?.width).toBe(fitted.width);
    expect(canvases[0]?.height).toBe(fitted.height);
  });

  it('synchronizes zoom to 100%, keyboard panning, and split comparison across both versions', async () => {
    const width = 6016;
    const height = 4016;
    const fitted = fittedVersionReviewSize(width, height);
    const doc = createBlankDocument(width, height, 'shoe');

    mocks.loadHeader.mockResolvedValue({
      document: doc,
      fidelity: 'editable' as const,
      resourceIds: ['__composite__'],
      layerSourceResourceIds: new Map(),
      layerMaskResourceIds: new Map(),
    });
    mocks.loadFitted.mockResolvedValue({
      sourceWidth: width,
      sourceHeight: height,
      pixels: solidPreview(fitted.width, fitted.height, 80, 90, 100),
    });
    mocks.loadRegion.mockResolvedValue({
      x: 2400,
      y: 1600,
      sourceWidth: width,
      sourceHeight: height,
      pixels: solidPreview(520, 420, 200, 210, 220),
    });

    const target: VersionReviewTarget = {
      projectId: 'proj-1',
      createdAt: 1_000,
      refId: 'ref-1',
      identity: 'visit-1',
      addedAt: 2_000,
      head: { tileDocumentId: 'tile-head', title: 'shoe', width, height, fidelity: 'editable' },
      versions: [
        {
          id: 'ver-1',
          tileDocumentId: 'tile-ver',
          title: 'shoe',
          width,
          height,
          fidelity: 'editable',
          savedAt: 3_000,
          description: 'Version 1 of 1 · “shoe”',
        },
      ],
    };

    render(
      <ProjectVersionReviewDialog
        current={() => true}
        openCopy={vi.fn()}
        prepare={(task) => { void task(); }}
        restore={vi.fn()}
        target={target}
      />,
    );

    await waitFor(() => expect(putImageData).toHaveBeenCalledTimes(2));
    // The saved-version chooser keeps a 44px touch target on coarse pointers.
    expect(screen.getByRole('combobox', { name: VERSION_REVIEW_COPY.choose }).className).toContain('[@media(pointer:coarse)]:min-h-11');

    fireEvent.click(screen.getByRole('button', { name: VERSION_REVIEW_COPY.actualSize }));
    expect(document.querySelector('[data-version-review-zoom-readout]')?.textContent).toBe('100%');

    await waitFor(() =>
      expect(
        document.querySelector('[data-version-review-surface]')?.getAttribute(
          'data-version-review-detail-state',
        ),
      ).toBe('ready'),
    );
    expect(mocks.loadRegion).toHaveBeenCalledTimes(2);

    const headStage = screen.getByRole('region', { name: VERSION_REVIEW_COPY.head });
    const initialTransform = (headStage.firstElementChild as HTMLElement).style.transform;
    fireEvent.keyDown(headStage, { key: 'ArrowRight' });

    const canvases = screen.getAllByRole('img') as HTMLCanvasElement[];
    const headWrapper = canvases[0]!.parentElement as HTMLElement;
    const versionWrapper = canvases[1]!.parentElement as HTMLElement;
    expect(headWrapper.style.transform).not.toBe(initialTransform);
    expect(versionWrapper.style.transform).toBe(headWrapper.style.transform);
    expect(headWrapper.style.width).toBe('6016px');

    const versionStage = screen.getByRole('region', { name: VERSION_REVIEW_COPY.version });
    const pinchStep = { ctrlKey: true, deltaY: -100 * Math.log(2) / 2 };
    act(() => {
      expect(fireEvent.wheel(versionStage, pinchStep)).toBe(false);
      expect(fireEvent.wheel(headStage, pinchStep)).toBe(false);
    });
    expect(document.querySelector('[data-version-review-zoom-readout]')?.textContent).toBe('200%');
    expect(versionWrapper.style.width).toBe(headWrapper.style.width);

    fireEvent.click(screen.getByRole('button', { name: VERSION_REVIEW_COPY.split }));
    expect(screen.queryByText(VERSION_REVIEW_COPY.added(target.addedAt))).toBeNull();
    const splitStage = screen.getByRole('region', { name: VERSION_REVIEW_COPY.compareModeLabel });
    expect(fireEvent.wheel(splitStage, { deltaY: 100 })).toBe(false);
    expect(document.querySelector('[data-version-review-zoom-readout]')?.textContent).toBe('167%');
    const splitCanvases = screen.getAllByRole('img') as HTMLCanvasElement[];
    expect(splitCanvases[0]?.width).toBe(fitted.width);
    expect(splitCanvases[1]?.width).toBe(fitted.width);
    const slider = screen.getByRole('slider', { name: VERSION_REVIEW_COPY.splitSliderLabel });
    act(() => { slider.focus(); });
    fireEvent.keyDown(slider, { key: 'Home' });
    for (let step = 0; step < 30; step += 1) fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('30');
    expect(screen.getByText('30%')).toBeTruthy();

    const fitScale = computeFitScale(width, height, 520, 420);
    const justAboveFit = 100 * Math.log((2 / 1.2) / (fitScale + 0.004));
    fireEvent.wheel(splitStage, { ctrlKey: true, deltaY: justAboveFit });
    const fit = screen.getByRole('button', { name: VERSION_REVIEW_COPY.fit });
    expect(fit.getAttribute('aria-pressed')).toBe('false');
    fireEvent.wheel(splitStage, { ctrlKey: true, deltaY: 10 });
    expect(fit.getAttribute('aria-pressed')).toBe('true');
  });
  it('compares a smaller first edit with its linked full-size original as a read-only choice, including native detail', async () => {
    const head = createBlankDocument(8192, 5461, 'Photo');
    const handle = {} as FileSystemFileHandle;
    const fittedHead = fittedVersionReviewSize(head.width, head.height);
    const fittedOriginal = fittedVersionReviewSize(8495, 5663);
    mocks.loadHeader.mockResolvedValue({ document: head, fidelity: 'editable' });
    mocks.loadFitted.mockResolvedValue({ sourceWidth: head.width, sourceHeight: head.height,
      pixels: solidPreview(fittedHead.width, fittedHead.height, 80, 90, 100) });
    mocks.loadOriginal.mockResolvedValue({ sourceWidth: 8495, sourceHeight: 5663,
      pixels: solidPreview(fittedOriginal.width, fittedOriginal.height, 60, 70, 80) });
    mocks.loadRegion.mockResolvedValue({ x: 0, y: 0, pixels: solidPreview(100, 100, 80, 90, 100) });
    mocks.loadOriginalRegion.mockResolvedValue({ x: 0, y: 0, pixels: solidPreview(100, 100, 60, 70, 80) });
    const openCopy = vi.fn(), restore = vi.fn();
    const target: VersionReviewTarget = { projectId: 'project', createdAt: 1, refId: 'photo', identity: 'original', addedAt: 1,
      head: { tileDocumentId: 'edit', title: 'Photo', width: head.width, height: head.height },
      versions: [{ id: 'original', tileDocumentId: '', title: 'Photo', originalHandle: handle, savedAt: 1, description: VERSION_REVIEW_COPY.original }] };
    render(<ProjectVersionReviewDialog target={target} current={() => true} prepare={task => { void task(); }} openCopy={openCopy} restore={restore} />);
    await waitFor(() => expect(putImageData).toHaveBeenCalledTimes(2));
    expect(mocks.loadOriginal).toHaveBeenCalledWith(target.versions[0]);
    expect(mocks.loadHeader).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: VERSION_REVIEW_COPY.open })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: VERSION_REVIEW_COPY.restore })).toHaveProperty('disabled', true);
    expect(screen.getByText(VERSION_REVIEW_COPY.originalNotice)).toBeTruthy();
    expect(screen.getByText(VERSION_REVIEW_COPY.metadata({ width: 8495, height: 5663, fidelity: 'original' }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: VERSION_REVIEW_COPY.actualSize }));
    await waitFor(() => expect(mocks.loadOriginalRegion).toHaveBeenCalled());
    expect(mocks.loadRegion).toHaveBeenCalledWith('edit', expect.any(Object));
    expect(openCopy).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled();
  });

  it('portals Open Copy and Restore into the pinned Dialog footer, focuses Close, and folds zoom/pan help into the ? button', async () => {
    const width = 640;
    const height = 480;
    const doc = createBlankDocument(width, height, 'studio');
    mocks.loadHeader.mockResolvedValue({
      document: doc,
      fidelity: 'editable' as const,
      resourceIds: ['__composite__'],
      layerSourceResourceIds: new Map(),
      layerMaskResourceIds: new Map(),
    });
    mocks.loadFitted.mockResolvedValue({
      sourceWidth: width,
      sourceHeight: height,
      pixels: solidPreview(width, height, 60, 120, 180),
    });

    const openCopy = vi.fn();
    const restore = vi.fn();
    const onClose = vi.fn();
    const target: VersionReviewTarget = {
      projectId: 'proj-1',
      createdAt: 1_000,
      refId: 'ref-1',
      identity: 'visit-footer',
      addedAt: 2_000,
      head: { tileDocumentId: 'tile-head', title: 'studio', width, height, fidelity: 'editable' },
      versions: [
        {
          id: 'ver-1',
          tileDocumentId: 'tile-ver',
          title: 'studio',
          width,
          height,
          fidelity: 'editable',
          savedAt: 3_000,
          description: 'Version 1 of 1 · “studio”',
        },
      ],
    };

    function HostedReview() {
      const closeRef = useRef<HTMLButtonElement>(null);
      const [footerHost, setFooterHost] = useState<HTMLDivElement | null>(null);
      return (
        <Dialog
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} ref={closeRef} type="button">
                {PROJECT_VERSION_REVIEW_COPY.close}
              </button>
              <div className="flex flex-wrap items-center gap-2" data-version-review-footer-actions="true" ref={setFooterHost} />
            </div>
          }
          icon={History}
          initialFocusRef={closeRef}
          onOpenChange={(open) => { if (!open) onClose(); }}
          open
          subtitle={PROJECT_VERSION_REVIEW_COPY.subtitle}
          title={PROJECT_VERSION_REVIEW_COPY.title}
        >
          <ProjectVersionReviewDialog
            current={() => true}
            footerHost={footerHost}
            openCopy={openCopy}
            prepare={(task) => { void task(); }}
            restore={restore}
            target={target}
          />
        </Dialog>
      );
    }

    render(<HostedReview />);
    await waitFor(() => expect(putImageData).toHaveBeenCalledTimes(2));

    expect(document.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(screen.getByText('Review Saved Versions')).toBeTruthy();
    expect(screen.getByText('Compare with an earlier save on this device')).toBeTruthy();

    const closeBtn = screen.getByRole('button', { name: PROJECT_VERSION_REVIEW_COPY.close });
    expect(document.activeElement).toBe(closeBtn);

    const footerActionsHost = document.querySelector('[data-version-review-footer-actions="true"]');
    const surface = document.querySelector('[data-version-review-surface="true"]');
    const openBtn = screen.getByRole('button', { name: VERSION_REVIEW_COPY.open });
    const restoreBtn = screen.getByRole('button', { name: VERSION_REVIEW_COPY.restore });
    expect(footerActionsHost?.contains(openBtn)).toBe(true);
    expect(footerActionsHost?.contains(restoreBtn)).toBe(true);
    expect(surface?.contains(openBtn)).toBe(false);
    expect(surface?.contains(restoreBtn)).toBe(false);

    const helpBtn = screen.getByRole('button', { name: VERSION_REVIEW_COPY.zoomHelpLabel });
    expect(helpBtn.getAttribute('data-version-review-zoom-help')).toBe('true');
    const describedById = helpBtn.getAttribute('aria-describedby');
    expect(describedById).toBeTruthy();
    const helpText = describedById ? document.getElementById(describedById)?.textContent : '';
    expect(helpText).toContain(VERSION_REVIEW_COPY.fitted);
    expect(helpText).toContain(VERSION_REVIEW_COPY.panHint);
    expect(surface?.querySelectorAll('p:not(.sr-only):not(details p)')).toHaveLength(0);
    expect(document.getElementById(describedById!)?.className).toContain('sr-only');

    fireEvent.click(openBtn);
    fireEvent.click(restoreBtn);
    expect(openCopy).toHaveBeenCalledWith('ver-1');
    expect(restore).toHaveBeenCalledWith('ver-1');
  });

  it('fits mismatched-size cropped/resized pairs independently in Fit mode and places Before left of After in both modes', async () => {
    const headWidth = 1000;
    const headHeight = 1000;
    const origWidth = 4000;
    const origHeight = 3000;
    const headDoc = createBlankDocument(headWidth, headHeight, 'framed-mug');
    const fittedHead = fittedVersionReviewSize(headWidth, headHeight);
    const fittedOrig = fittedVersionReviewSize(origWidth, origHeight);
    const handle = {} as FileSystemFileHandle;

    mocks.loadHeader.mockResolvedValue({
      document: headDoc,
      fidelity: 'editable' as const,
      resourceIds: ['__composite__'],
      layerSourceResourceIds: new Map(),
      layerMaskResourceIds: new Map(),
    });
    mocks.loadFitted.mockResolvedValue({
      sourceWidth: headWidth,
      sourceHeight: headHeight,
      pixels: solidPreview(fittedHead.width, fittedHead.height, 90, 110, 130),
    });
    mocks.loadOriginal.mockResolvedValue({
      sourceWidth: origWidth,
      sourceHeight: origHeight,
      pixels: solidPreview(fittedOrig.width, fittedOrig.height, 140, 120, 100),
    });
    mocks.loadRegion.mockResolvedValue({
      x: 0,
      y: 0,
      pixels: solidPreview(120, 120, 90, 110, 130),
    });
    mocks.loadOriginalRegion.mockResolvedValue({
      x: 0,
      y: 0,
      pixels: solidPreview(120, 120, 140, 120, 100),
    });

    const target: VersionReviewTarget = {
      projectId: 'proj-1',
      createdAt: 1_000,
      refId: 'ref-1',
      identity: 'visit-mismatched',
      addedAt: 2_000,
      head: { tileDocumentId: 'tile-head-1k', title: 'framed-mug', width: headWidth, height: headHeight, fidelity: 'editable' },
      versions: [
        {
          id: 'original',
          tileDocumentId: '',
          title: 'framed-mug',
          originalHandle: handle,
          savedAt: 1_500,
          description: VERSION_REVIEW_COPY.original,
        },
      ],
    };

    render(
      <ProjectVersionReviewDialog
        current={() => true}
        openCopy={vi.fn()}
        prepare={(task) => { void task(); }}
        restore={vi.fn()}
        target={target}
      />,
    );

    await waitFor(() => expect(putImageData).toHaveBeenCalledTimes(2));

    // Side-by-Side: Before (version) is on the left, After (head) is on the right.
    const stages = Array.from(document.querySelectorAll('[data-version-review-stage]'));
    expect(stages.map((el) => el.getAttribute('data-version-review-stage'))).toEqual(['version', 'head']);

    const versionStage = stages[0] as HTMLElement;
    const headStage = stages[1] as HTMLElement;
    const versionWrapper = versionStage.firstElementChild as HTMLElement;
    const headWrapper = headStage.firstElementChild as HTMLElement;

    const parsePx = (value: string) => Number.parseFloat(value);
    // Default stage is 520x420; both 4000x3000 Original and 1000x1000 head must fit cleanly inside stage bounds.
    expect(parsePx(versionWrapper.style.width)).toBeLessThanOrEqual(520);
    expect(parsePx(versionWrapper.style.height)).toBeLessThanOrEqual(420);
    expect(parsePx(versionWrapper.style.width)).toBeCloseTo(504, 1);
    expect(parsePx(versionWrapper.style.height)).toBeCloseTo(378, 1);
    expect(parsePx(headWrapper.style.width)).toBeLessThanOrEqual(520);
    expect(parsePx(headWrapper.style.height)).toBeLessThanOrEqual(420);
    expect(parsePx(headWrapper.style.width)).toBeCloseTo(404, 1);
    expect(parsePx(headWrapper.style.height)).toBeCloseTo(404, 1);

    // Explicit 50% zoom uses synchronized pixel scale (2000x1500 vs 500x500) and clamps each pane to its own edges.
    fireEvent.click(screen.getByRole('button', { name: VERSION_REVIEW_COPY.halfSize }));
    expect(parsePx(versionWrapper.style.width)).toBeCloseTo(2000, 1);
    expect(parsePx(headWrapper.style.width)).toBeCloseTo(500, 1);
    const headTransformBeforePan = headWrapper.style.transform;
    const versionTransformBeforePan = versionWrapper.style.transform;
    fireEvent.keyDown(versionStage, { key: 'ArrowRight' });
    expect(versionWrapper.style.transform).not.toBe(versionTransformBeforePan);
    // Head is 500px wide inside a 520px stage, so horizontal panning keeps head centered instead of dragging off-edge.
    expect(headWrapper.style.transform).toBe(headTransformBeforePan);

    // Return to Fit and switch to Split mode: Before is clipped on the left, After is on the right.
    fireEvent.click(screen.getByRole('button', { name: VERSION_REVIEW_COPY.fit }));
    fireEvent.click(screen.getByRole('button', { name: VERSION_REVIEW_COPY.split }));

    const splitStage = screen.getByRole('region', { name: VERSION_REVIEW_COPY.compareModeLabel });
    const splitHeadCanvas = splitStage.querySelector(`canvas[aria-label^="${VERSION_REVIEW_COPY.head}"]`) as HTMLCanvasElement;
    const splitVersionCanvas = splitStage.querySelector(`canvas[aria-label^="${VERSION_REVIEW_COPY.version}"]`) as HTMLCanvasElement;
    expect(splitHeadCanvas).not.toBeNull();
    expect(splitVersionCanvas).not.toBeNull();
    // Before is clipped to the left half; After is clipped to the right half so mismatched aspect ratios never bleed across.
    expect((splitVersionCanvas.parentElement?.parentElement as HTMLElement).style.clipPath).toContain('inset(0 50.00% 0 0)');
    expect((splitHeadCanvas.parentElement?.parentElement as HTMLElement).style.clipPath).toContain('inset(0 0 0 50.00%)');
    expect(parsePx((splitVersionCanvas.parentElement as HTMLElement).style.width)).toBeCloseTo(504, 1);
    expect(parsePx((splitHeadCanvas.parentElement as HTMLElement).style.width)).toBeCloseTo(404, 1);

    const beforePill = splitStage.querySelector('[data-compare-pill="before"]');
    const afterPill = splitStage.querySelector('[data-compare-pill="after"]');
    expect(beforePill?.textContent).toBe(VERSION_REVIEW_COPY.version);
    expect(afterPill?.textContent).toContain(VERSION_REVIEW_COPY.head);

    const slider = screen.getByRole('slider', { name: VERSION_REVIEW_COPY.splitSliderLabel });
    expect(slider.getAttribute('aria-valuetext')).toBe('50% before');
    const sliderBarLabels = Array.from(slider.parentElement!.querySelectorAll(':scope > span')).map((el) => el.textContent);
    expect(sliderBarLabels[0]).toBe(VERSION_REVIEW_COPY.version);
    expect(sliderBarLabels[sliderBarLabels.length - 1]).toBe(VERSION_REVIEW_COPY.head);
  });

});
