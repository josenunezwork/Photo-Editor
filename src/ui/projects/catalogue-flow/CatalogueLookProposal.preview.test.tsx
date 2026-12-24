// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { finishLocalMethodReview, runLocalMethod, type LocalMethodCandidate, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import type { RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import { pendingAfterPixels, SamplePair } from './CatalogueLookProposal';

const EDGE = 900, OUT = 720;
const WHITE = '#ffffff', GREY = '#f2f2f2', CUSTOM = '#1f3a5f';
const rgb = (hex: string) => [1, 3, 5].map(at => Number.parseInt(hex.slice(at, at + 2), 16));
const at = ({ rgba }: Pick<RgbaPixels, 'rgba'>, index: number) => [...rgba.subarray(index * 4, index * 4 + 3)];
const corners = (pixels: RgbaPixels) => [0, pixels.width - 1, pixels.width * (pixels.height - 1), pixels.width * pixels.height - 1].map(index => at(pixels, index));

/** A drawn product on a plain mid-grey backdrop, the kind of photo a white look is suggested for. */
function drawn(): LocalMethodSource {
  const rgba = new Uint8Array(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y++) for (let x = 0; x < EDGE; x++) {
    rgba.set(x >= 280 && x < 620 && y >= 120 && y < 780 ? [150, 50, 40, 255] : [143, 145, 137, 255], (y * EDGE + x) * 4);
  }
  return { width: EDGE, height: EDGE, rgba, identity: 'drawn', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}
async function look(background: string, shadow: 'keep' | 'remove' | 'add') {
  const { definition } = await handBuiltMethodVersion({ name: 'Look', request: 'Look', margin: 0.1, background, shadow, size: { width: OUT, height: OUT }, maxEnlargement: 1.5 });
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local look.');
  return definition;
}

let painted: Map<HTMLCanvasElement, RgbaPixels>;
beforeEach(() => {
  painted = new Map();
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { putImageData: (image: ImageData) => { painted.set(this, { width: image.width, height: image.height, rgba: new Uint8Array(image.data) }); } } as unknown as null;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const photo = { id: 'p', title: 'Mug', width: EDGE, height: EDGE, layerCount: 1, thumbnail: 'data:image/png;base64,AAAA',
  source: { kind: 'snapshot', tileDocumentId: 't' }, addedAt: 1 } as LibraryDocumentRef;
const trialOf = (candidate: LocalMethodCandidate) => ({ refId: 'p', witness: null, reason: null,
  trial: { result: { status: 'checks-passed', candidate, receipt: {} } } }) as unknown as ProjectSampleTrial;
const pair = (props: Partial<Parameters<typeof SamplePair>[0]>) =>
  render(<ul><SamplePair onEnlarge={() => undefined} photo={photo} refId="p" state="waiting" trial={undefined} {...props} /></ul>);
const after = () => [...document.querySelectorAll('figure')].find(figure => figure.textContent?.includes('After'))!;
const shownAfter = () => painted.get(after().querySelector('canvas')!)!;

describe('the suggested look’s After', () => {
  it.each([WHITE, GREY, CUSTOM].flatMap(background => (['keep', 'remove', 'add'] as const).map(shadow => [background, shadow] as const)))(
    'stands on the backdrop Keep gives: %s, shadow %s', async (background, shadow) => {
      const definition = await look(background, shadow);
      const sample = await runLocalMethod(definition, drawn());
      // The run makes a smaller draft first; Keep finishes it at full size.
      const draft = await runLocalMethod(definition, drawn(), {}, undefined, undefined, 'review');
      if (draft.status !== 'review-draft') throw new Error(`Expected a draft: ${draft.receipt.failures.join()}`);
      const kept = await finishLocalMethodReview(draft.candidate, draft.receipt, definition.artifact.checks, { margin: 0.1 });
      if (sample.status !== 'checks-passed' || kept.status !== 'checks-passed') throw new Error(`${sample.receipt.failures.join()} ${kept.receipt.failures.join()}`);
      pair({ state: 'done', trial: trialOf(sample.candidate) });
      const want = Array.from({ length: 4 }, () => rgb(background));
      expect(corners(shownAfter())).toEqual(want);
      expect(corners(draft.candidate.preview)).toEqual(want);
      expect(corners(kept.candidate.preview)).toEqual(want);
      // Backdrop, crop and tone alike: Keep files the very picture the sample was judged by.
      expect(kept.candidate.preview.rgba).toEqual(sample.candidate.preview.rgba);
    });

  it.each(['waiting', 'trying'] as const)('is empty while the sample is %s: the photo is never shown under After', state => {
    pair({ state });
    expect(document.querySelectorAll('figure img')).toHaveLength(1);
    expect(after().querySelector('img, canvas')).toBeNull();
    expect(after().querySelector('[role="img"]')).not.toBeNull();
  });

  it('stands on the new backdrop at once when the background is changed, before the new result is made', async () => {
    const definition = await look(WHITE, 'keep');
    const sample = await runLocalMethod(definition, drawn());
    if (sample.status !== 'checks-passed') throw new Error(sample.receipt.failures.join());
    for (const backdrop of [WHITE, GREY, CUSTOM]) {
      cleanup();
      pair({ state: 'waiting', trial: trialOf(sample.candidate), updating: 'waiting', backdrop });
      expect(corners(shownAfter())).toEqual(Array.from({ length: 4 }, () => rgb(backdrop)));
      expect(after().querySelector('canvas')!.className).not.toContain('opacity');
    }
  });

  it('keeps the old result as it is while a typed colour is not one yet', () => {
    const pixels = { width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]) };
    expect(pendingAfterPixels(pixels, [255, 255, 255], '#ff')).toBe(pixels);
  });
});
