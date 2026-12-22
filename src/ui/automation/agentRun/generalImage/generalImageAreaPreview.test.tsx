// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import { rememberGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';
import type { GeneralImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { GeneralImageCanvasProgress, GeneralImageCanvasResult } from './GeneralImageCanvasResult';
import {
  MAX_AREA_PREVIEW_EDGE,
  generalImageAreaClipPath,
  generalImageAreaCropFrame,
  generalImageAreaRegionFrame,
  generalImageLiveCapture,
  generalImageShownPixels,
  scaleAreaPreviewPatch,
} from './generalImageAreaPreview';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';

let workspace: HTMLElement;

beforeEach(() => {
  workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  document.body.append(workspace);
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:area-patch'),
    revokeObjectURL: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  workspace.remove();
  vi.unstubAllGlobals();
  act(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
  });
});

describe('what the photo shows is what Keep writes', () => {
  const photo = (revision: number, documentId = 'doc'): GeneralImageCapture => ({
    binding: { documentId, revision, generation: 1 }, sourceKey: `key-${String(revision)}`,
    asset: { id: 'source', name: 'Photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' },
  });
  const session = (capture: GeneralImageCapture | null) => ({ capture: () => capture, pixels: () => full }) as unknown as GeneralImageFollowups;
  const full = { width: 2, height: 1, rgbaBase64: 'full' }, own = { width: 1, height: 1, rgbaBase64: 'own' };

  it('measures the result against the document as it was last read, never another document', () => {
    const sent = photo(1), again = photo(2);
    expect(generalImageLiveCapture(session(again), null, sent)).toBe(again);
    expect(generalImageLiveCapture(session(null), null, sent)).toBe(sent);
    // Read again at the same revision: the picture on screen need not be prepared twice.
    expect(generalImageLiveCapture(session(photo(1)), null, sent)).toBe(sent);
    expect(generalImageLiveCapture(session(photo(2, 'other')), null, sent)).toBe(sent);
    // A task continued without a follow-up session is known by the source it works on.
    expect(generalImageLiveCapture(null, again.asset, sent)).toBe(sent);
    rememberGeneralImageInspectionCapture(again);
    expect(generalImageLiveCapture(null, again.asset, sent)).toBe(again);
  });

  it('shows the session result at full size, and a reframed or enlarged result as it was made', () => {
    expect(generalImageShownPixels({ pixels: own }, session(null))).toBe(full);
    expect(generalImageShownPixels({ pixels: own }, null)).toBe(own);
    expect(generalImageShownPixels({ pixels: own, upscale: {} } as never, session(null))).toBe(own);
  });
});

describe('generalImageAreaPreview and area-scoped GeneralImageCanvasResult', () => {
  it('projects crop frames, worker regions, and document-aligned Compare/Before clip paths', () => {
    expect(
      generalImageAreaCropFrame(
        { x: 100, y: 50, width: 200, height: 100 },
        { width: 400, height: 200 },
      ),
    ).toEqual({ left: '25%', top: '25%', width: '50%', height: '50%' });

    expect(
      generalImageAreaClipPath({ x: 100, y: 50, width: 200, height: 100 }, 400, 0, false),
    ).toBe('inset(0 0 0 0%)');
    expect(
      generalImageAreaClipPath({ x: 100, y: 50, width: 200, height: 100 }, 400, 50, false),
    ).toBe('inset(0 0 0 50%)');
    expect(
      generalImageAreaClipPath({ x: 100, y: 50, width: 200, height: 100 }, 400, 20, false),
    ).toBe('inset(0 0 0 0%)');
    expect(
      generalImageAreaClipPath({ x: 100, y: 50, width: 200, height: 100 }, 400, 80, false),
    ).toBe('inset(0 0 0 100%)');
    expect(
      generalImageAreaClipPath({ x: 100, y: 50, width: 200, height: 100 }, 400, 50, true),
    ).toBe('inset(0 0 0 100%)');

    expect(
      generalImageAreaRegionFrame(
        { x: 50, y: 25, width: 100, height: 50 },
        {
          documentWidth: 400,
          documentHeight: 200,
          maskBounds: { x: 120, y: 40, width: 120, height: 80 },
          cropRect: { x: 100, y: 20, width: 200, height: 100 },
          requestWidth: 100,
          requestHeight: 50,
          scaleX: 0.5,
          scaleY: 0.5,
          linearScale: 0.5,
          pixelRetention: 0.25,
          sourceAreaPixels: 9600,
          effectiveAreaPixels: 2400,
          effectiveAreaWidth: 60,
          effectiveAreaHeight: 40,
          cropped: true,
        },
      ),
    ).toEqual({ left: '50%', top: '35%', width: '50%', height: '50%' });

    const small = new Uint8Array(200 * 100 * 4).fill(180);
    expect(scaleAreaPreviewPatch(small, 200, 100)).toEqual({
      data: small,
      width: 200,
      height: 100,
    });
    const large = new Uint8Array(400 * 300 * 4).fill(140);
    const downscaled = scaleAreaPreviewPatch(large, 400, 300, 200);
    expect(downscaled.width).toBe(200);
    expect(downscaled.height).toBe(150);
    expect(downscaled.data).toHaveLength(200 * 150 * 4);
    expect(MAX_AREA_PREVIEW_EDGE).toBe(1600);
  });

  it('presents a cropped area result over a wide photo, states Only the marked area changed, and supports Hold-Before', async () => {
    const doc = createBlankDocument(400, 200, 'Wide Product');
    const rawMask = new Float32Array(doc.width * doc.height);
    for (let y = 55; y < 135; y += 1) {
      for (let x = 165; x < 235; x += 1) {
        rawMask[y * doc.width + x] = 1;
      }
    }
    const feathered = ensureFeatheredAreaMask(rawMask, doc.width, doc.height, { featherRadiusPx: 6 });
    const pixels = new Uint8Array(doc.width * doc.height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 180;
      pixels[i + 1] = 175;
      pixels[i + 2] = 170;
      pixels[i + 3] = 255;
    }
    const witness = Object.freeze({});
    const compositor = {
      captureDocumentResourceWitness: () => witness,
      documentResourceWitnessMatches: () => true,
      readCompositePixelsSrgb: () => ({ width: doc.width, height: doc.height, data: pixels }),
      readCompositeRegionPixelsSrgb: (_target: unknown, rect: { x: number; y: number; w: number; h: number }) => {
        const out = new Uint8Array(rect.w * rect.h * 4);
        for (let row = 0; row < rect.h; row += 1) {
          const srcStart = ((rect.y + row) * doc.width + rect.x) * 4;
          out.set(pixels.subarray(srcStart, srcStart + rect.w * 4), row * rect.w * 4);
        }
        return { width: rect.w, height: rect.h, data: out };
      },
    };
    act(() => {
      useEditorStore.getState().setDocument(doc);
      useEditorStore.setState({
        viewport: { zoom: 1.5, panX: 20, panY: 10 },
        resourceBridge: { uploadLayer: () => true, disposeLayer: () => undefined } as never,
      });
    });

    const port = createGeneralImageCanvasPort({
      compositor: () => compositor as never,
      generation: () => 1,
    });

    const capture = await port.capture(new AbortController().signal, {
      selection: 'editable',
      areaMask: feathered,
      providerTarget: { provider: 'openai', model: 'gpt-image-1.5' },
      areaEdit: true,
    });
    expect(capture?.areaEdit).toBeDefined();
    expect(capture!.asset.width).toBeLessThan(doc.width);

    const candidateRgba = new Uint8Array(capture!.asset.width * capture!.asset.height * 4);
    for (let i = 0; i < candidateRgba.length; i += 4) {
      candidateRgba[i] = 40;
      candidateRgba[i + 1] = 120;
      candidateRgba[i + 2] = 90;
      candidateRgba[i + 3] = 255;
    }
    const candidatePixels = encodeGeneralImagePixels(
      capture!.asset.width,
      capture!.asset.height,
      candidateRgba,
    )!;

    const onKeep = vi.fn();
    render(
      <GeneralImageCanvasResult
        candidateId="cand-area-1"
        pixels={candidatePixels}
        documentId={doc.id}
        sourceCapture={capture}
        keepLabel="Keep"
        busy={false}
        onKeep={onKeep}
        onTryAgain={vi.fn()}
        onDiscard={vi.fn()}
      />,
    );

    expect(workspace.querySelector('[data-general-image-area-preserved="true"]')).toBeNull();

    const img = await screen.findByAltText(COPY.resultAlt);
    expect(img.style.left).not.toBe('');
    expect(img.style.width).not.toBe('100%');
    expect(img.style.clipPath).toBe('inset(0 0 0 0%)');

    // Before is the shared bar's: a click shows the photo and stays, the next click puts the result back.
    const beforeButton = screen.getByRole('button', { name: ASK_COPY.before });
    const keepButton = screen.getByRole('button', { name: ASK_COPY.keep });
    fireEvent.click(beforeButton);
    expect(img.style.clipPath).toBe('inset(0 0 0 100%)');
    expect(keepButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keepButton);
    expect(onKeep).not.toHaveBeenCalled();
    fireEvent.click(beforeButton);
    expect(img.style.clipPath).toBe('inset(0 0 0 0%)');
    expect(keepButton.getAttribute('aria-disabled')).toBeNull();
  });

  it('composes 3-option filmstrips, reveal wipes, and masked progress partials on area-scoped edits', async () => {
    vi.useFakeTimers();
    try {
      const doc = createBlankDocument(400, 200, 'Portrait Area');
      const rawMask = new Float32Array(doc.width * doc.height);
      for (let y = 55; y < 135; y += 1) {
        for (let x = 165; x < 235; x += 1) rawMask[y * doc.width + x] = 1;
      }
      const feathered = ensureFeatheredAreaMask(rawMask, doc.width, doc.height, { featherRadiusPx: 6 });
      const pixels = new Uint8Array(doc.width * doc.height * 4).fill(200);
      const witness = Object.freeze({});
      const compositor = {
        captureDocumentResourceWitness: () => witness,
        documentResourceWitnessMatches: () => true,
        readCompositePixelsSrgb: () => ({ width: doc.width, height: doc.height, data: pixels }),
        readCompositeRegionPixelsSrgb: (_target: unknown, rect: { x: number; y: number; w: number; h: number }) => ({
          width: rect.w,
          height: rect.h,
          data: new Uint8Array(rect.w * rect.h * 4).fill(200),
        }),
      };
      act(() => {
        useEditorStore.getState().setDocument(doc);
        useEditorStore.setState({
          viewport: { zoom: 1, panX: 0, panY: 0 },
          resourceBridge: { uploadLayer: () => true, disposeLayer: () => undefined } as never,
        });
      });

      const port = createGeneralImageCanvasPort({
        compositor: () => compositor as never,
        generation: () => 1,
      });
      const capture = await port.capture(new AbortController().signal, {
        selection: 'editable',
        areaMask: feathered,
        providerTarget: { provider: 'openai', candidateCount: 3 },
        areaEdit: true,
      });
      expect(capture?.areaEdit).toBeDefined();

      const areaPixels = encodeGeneralImagePixels(
        capture!.asset.width,
        capture!.asset.height,
        new Uint8Array(capture!.asset.width * capture!.asset.height * 4).fill(110),
      )!;

      const progress = render(
        <GeneralImageCanvasProgress
          step="editing"
          photoStep="painting"
          timingLabel="0:06 · usually about a minute"
          partialPreview={{ index: 0, total: 2, pixels: areaPixels }}
          editableMask={capture!.selectionMask}
          latest={null}
          documentId={doc.id}
          sourceCapture={capture}
        />,
      );
      // An area request lights the area's own frame, with the track-and-hairline kind that hazes no neighbouring pixel.
      const edge = workspace.querySelector<HTMLElement>('[data-general-image-photo-energy="area"] [data-energy-live]')!;
      expect(edge.dataset.energyOn).toBe('area');
      expect(edge.style.left).not.toBe('');
      const partialImg = screen.getByAltText(COPY.partialAlt);
      expect(partialImg.parentElement!.style.left).not.toBe('');
      // The first partial is the softest (ADR 0118).
      expect(partialImg.style.filter).toBe('blur(8px)');
      expect(workspace.querySelectorAll('button')).toHaveLength(0);
      progress.unmount();
      // A result that arrives long after the last partial left opens with the iris (one that follows it directly continues from it).
      act(() => { vi.advanceTimersByTime(2_500); });

      const view = render(
        <GeneralImageCanvasResult
          options={<div data-testid="options-strip">Option 1 · Option 2 · Option 3</div>}
          candidateId="cand-1"
          pixels={areaPixels}
          documentId={doc.id}
          sourceCapture={capture}
          keepLabel="Keep"
          busy={false}
          onKeep={vi.fn()}
          onTryAgain={vi.fn()}
          onDiscard={vi.fn()}
        />,
      );
      // Options are no longer drawn on the bar: alternatives are version tiles above it.
      expect(screen.queryByTestId('options-strip')).toBeNull();
      expect(workspace.querySelector('[data-general-image-area-preserved="true"]')).toBeNull();
      const reveal = workspace.querySelector<HTMLElement>('[data-general-image-reveal]')!;
      expect(reveal.dataset.generalImageReveal).toBe('wiping');
      act(() => { vi.advanceTimersByTime(500); });
      expect(reveal.dataset.generalImageReveal).toBe('settled');

      view.rerender(
        <GeneralImageCanvasResult
          options={<div data-testid="options-strip">Option 1 · Option 2 · Option 3</div>}
          candidateId="cand-2"
          pixels={areaPixels}
          documentId={doc.id}
          sourceCapture={capture}
          keepLabel="Keep"
          busy={false}
          onKeep={vi.fn()}
          onTryAgain={vi.fn()}
          onDiscard={vi.fn()}
        />,
      );
      expect(reveal.dataset.generalImageReveal).toBe('settled');
    } finally {
      vi.useRealTimers();
    }
  });
});
