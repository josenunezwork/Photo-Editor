// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { finishLocalMethodReview, runLocalMethod, type LocalMethodCandidate, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import type { RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import { proposalStandInPhotos, SamplePair } from './CatalogueLookProposal';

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

  // The product is a dark red (150, 50, 40). Each case is a look changed from one background class to another.
  const classes = { white: WHITE, dark: '#000000', navy: CUSTOM, saturated: '#00ff40', 'the product’s own colour': '#963228' };
  it.each(Object.keys(classes).flatMap(to => [WHITE, CUSTOM].flatMap(from => [false, true].map(still => [to, from, still] as const))))(
    'while a %s background replaces %s, shows the last real result and says so (reduced motion: %s)', async (to, from, still) => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: still && query.includes('reduced-motion'), addEventListener: () => undefined, removeEventListener: () => undefined }));
      const [old, next] = await Promise.all([from, classes[to as keyof typeof classes]].map(async background => {
        const made = await runLocalMethod(await look(background, 'remove'), drawn());
        const candidate = made.status === 'checks-passed' ? made.candidate : made.status === 'needs-check' ? made.draft : undefined;
        if (!candidate) throw new Error(made.receipt.failures.join());
        return candidate;
      }));
      const view = pair({ state: 'done', trial: trialOf(old!), lookKey: 'old' });
      const real = Buffer.from(shownAfter().rgba);
      expect(after().textContent).toContain('After');
      const show = (props: Partial<Parameters<typeof SamplePair>[0]>) =>
        view.rerender(<ul><SamplePair onEnlarge={() => undefined} photo={photo} refId="p" state="waiting" trial={undefined} {...props} /></ul>);
      for (const updating of ['waiting', 'trying'] as const) {
        show({ trial: trialOf(old!), updating, lookKey: 'new' });
        const frame = [...document.querySelectorAll('figure')].at(-1)!;
        // Every pixel is the real result's own: no stand-in for a look nothing has made.
        expect(frame.querySelectorAll('canvas')).toHaveLength(1);
        expect(real.equals(painted.get(frame.querySelector('canvas')!)!.rgba)).toBe(true);
        expect(frame.querySelector('figcaption')!.textContent).toBe('Previous look');
        expect(frame.querySelector('canvas')!.getAttribute('aria-label')).toBe('Mug with the previous look');
        expect(frame.textContent).toContain(updating === 'trying' ? 'Updating' : 'Waiting');
      }
      show({ state: 'done', trial: trialOf(next!), lookKey: 'new' });
      expect(after().querySelector('figcaption')!.textContent).toBe('After');
      expect(corners(shownAfter())).toEqual(Array.from({ length: 4 }, () => rgb(classes[to as keyof typeof classes])));
    });
});

describe('proposalStandInPhotos', () => {
  const doc = (id: string, over: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
    id, title: id, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `t-${id}` }, ...over,
  });
  const edited = (id: string) => doc(id, {
    layerCount: 3,
    versions: [{ id: 'v1', tileDocumentId: `old-${id}`, savedAt: 2, estimatedBytes: 1, revisionAtSave: 1, title: id, width: 100, height: 100, layerCount: 1 }],
  });

  it('takes three untouched photos spread over the set when none are edited, skips edited ones when enough remain, and fills up with edited before rejected', () => {
    const plain = ['a', 'b', 'c', 'd', 'e'].map(id => doc(id));
    expect(proposalStandInPhotos(plain).map(p => p.id)).toEqual(['a', 'b', 'd']);

    const fiveEdited = [doc('1'), edited('2'), doc('3'), doc('4'), edited('5'), edited('6')];
    expect(proposalStandInPhotos(fiveEdited).map(p => p.id)).toEqual(['1', '3', '4']);

    const tenEditedWithReject = [doc('r', { flag: 'reject' }), edited('e1'), doc('u1'), edited('e2'), doc('u2')];
    expect(proposalStandInPhotos(tenEditedWithReject).map(p => p.id)).toEqual(['u1', 'u2', 'e1']);

    const withPlaceholder = [doc('missing', { source: { kind: 'placeholder', reason: 'remote-pending' } }), doc('a'), edited('b'), doc('c'), doc('d')];
    expect(proposalStandInPhotos(withPlaceholder).map(p => p.id)).toEqual(['a', 'c', 'd']);
  });
});
