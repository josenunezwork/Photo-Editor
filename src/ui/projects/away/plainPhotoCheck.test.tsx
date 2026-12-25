// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { assessProjectSampleSubject } from '@/lib/library/projectPhotoPrepSubject';
import { mendOutline } from '@/lib/marketplace/outlineFromPhoto';
import type { LibraryProject } from '@/lib/library/types';
import { SAMPLE_PRODUCT_SPECS } from '@/ui/hub/hubSampleProductSpecs';
import { sampleProductPixels } from '@/ui/hub/hubSampleProducts.testFixture';
import { browserProjectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodBrowserSubject';
import { localMethodFixture } from '@/test/localMethodFixture';
import { closeObjectModelDevice, objectModelDevice, photoThatNeedsTheModel } from './objectModelDevice.testFixture';
import { everyPhotoIsPlain, lookRunsWithoutObjectModel, PLAIN_CHECK_MAX_MS, type PlainPhotoPorts } from './plainPhotoCheck';
import { PLAIN_CHECK_MAX_PHOTOS, usePlainPhotoCheck } from './usePlainPhotoCheck';

// The look model's question may only be left out when every photo was read and answered without the model. Everything
// else, from a doubt to an error, keeps the question.

vi.mock('@/ui/projects/project-methods-lazy/projectMethodBrandMarks', async original => ({
  ...await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodBrandMarks')>(),
  learnProjectBrandMarks: async () => ({ templates: [], photos: 0 }),
}));
vi.mock('@litertjs/core', () => ({ loadLiteRt: async () => undefined, isWebGPUSupported: () => false, loadAndCompile: vi.fn(), Tensor: class {} }));

let made = 0;
/** A project of linked photos: only stored copies are remembered between checks, so no test here feeds another. */
const projectOf = (count: number, change: Partial<LibraryProject> = {}): LibraryProject => ({
  id: `p${++made}`, name: 'P', createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: count }, (_, at) => ({ id: `d${at}`, title: `${at}.jpg`, source: { kind: 'handle' }, addedAt: at })),
  ...change,
} as unknown as LibraryProject);
const idsOf = (project: LibraryProject) => project.documents.map(ref => ref.id);
const NO_MARKS = { templates: [], photos: 0 };
const PLAIN = { subjectConfidence: 0.9, subjectRefusal: null };
type Assessed = Awaited<ReturnType<PlainPhotoPorts['assess']>>;
const ports = (assess: (id: string) => Assessed | Promise<Assessed>, marks: object = NO_MARKS) => ({
  learnMarks: vi.fn(async () => marks as never),
  assess: vi.fn(async (_project: LibraryProject, id: string) => assess(id)),
});
const check = (project: LibraryProject, given: PlainPhotoPorts, ids = idsOf(project), signal = new AbortController().signal) =>
  everyPhotoIsPlain(project, ids, false, signal, given);

describe('everyPhotoIsPlain', () => {
  it('says yes only after reading every photo', async () => {
    const given = ports(() => PLAIN);
    await expect(check(projectOf(6), given)).resolves.toBe(true);
    expect(given.assess).toHaveBeenCalledTimes(6);
  });

  it.each<[string, () => Assessed]>([
    ['the check says nothing, as it does wherever the model may be asked', () => ({ subjectConfidence: null, subjectRefusal: null }) as Assessed],
    ['the photo was refused', () => ({ subjectConfidence: 0.9, subjectRefusal: { reason: 'cropped-at-source-frame' } }) as Assessed],
    ['the confidence is zero', () => ({ subjectConfidence: 0, subjectRefusal: null }) as Assessed],
    ['the photo could not be read', () => null],
    ['the check throws', () => { throw new Error('decode'); }],
  ])('says no when, for one photo, %s', async (_when, last) => {
    await expect(check(projectOf(4), ports(id => id === 'd3' ? last() : PLAIN))).resolves.toBe(false);
  });

  it('stops at the first photo that says no', async () => {
    const given = ports(() => null);
    await expect(check(projectOf(20), given)).resolves.toBe(false);
    expect(given.assess.mock.calls.length).toBeLessThan(20);
  });

  it.each([
    ['a logo template', { templates: [{}], photos: 3 }],
    ['an overlay template', { ...NO_MARKS, overlayTemplates: [{}] }],
    ['a photo the mark learner could not read', { ...NO_MARKS, unreadablePhotos: 1 }],
  ])('says no without reading the photos when learning found %s', async (_what, marks) => {
    const given = ports(() => PLAIN, marks);
    await expect(check(projectOf(3), given)).resolves.toBe(false);
    expect(given.assess).not.toHaveBeenCalled();
  });

  it('says no without reading anything for a large project, no photos, an unknown photo or an id listed twice', async () => {
    const given = ports(() => PLAIN);
    await expect(check(projectOf(PLAIN_CHECK_MAX_PHOTOS + 1), given)).resolves.toBe(false);
    await expect(check(projectOf(2), given, [])).resolves.toBe(false);
    await expect(check(projectOf(2), given, ['d0', 'gone'])).resolves.toBe(false);
    const twice = projectOf(2);
    await expect(check({ ...twice, documents: [twice.documents[0]!, ...twice.documents] }, given)).resolves.toBe(false);
    expect(given.learnMarks).not.toHaveBeenCalled();
  });

  it('says no once the page has moved on', async () => {
    const page = new AbortController();
    const given = ports(() => { page.abort(); return PLAIN; });
    await expect(check(projectOf(1), given, ['d0'], page.signal)).resolves.toBe(false);
  });

  it.each(['learnMarks', 'assess'] as const)('says no when %s never answers, so the question is not kept back', async stuck => {
    vi.useFakeTimers();
    try {
      const answer = check(projectOf(2), { ...ports(() => PLAIN), [stuck]: () => new Promise<never>(() => undefined) });
      await vi.advanceTimersByTimeAsync(PLAIN_CHECK_MAX_MS);
      await expect(answer).resolves.toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('remembers a stored photo it found plain, and reads it again when its content changes', async () => {
    const project = projectOf(1);
    const stored = (tileDocumentId: string) => ({ ...project,
      documents: [{ ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId } }] }) as unknown as LibraryProject;
    const given = ports(() => PLAIN);
    await check(stored('one'), given);
    await expect(check(stored('one'), given)).resolves.toBe(true);
    expect(given.assess).toHaveBeenCalledTimes(1);
    await check(stored('two'), given);
    expect(given.assess).toHaveBeenCalledTimes(2);
  });
});

describe('lookRunsWithoutObjectModel', () => {
  const run = async (change: (definition: Record<string, unknown> & { artifact: Record<string, unknown> }) => void = () => undefined) => {
    const definition = structuredClone(await localMethodFixture()) as unknown as Record<string, unknown> & { artifact: Record<string, unknown> };
    change(definition);
    const project = projectOf(2), given = ports(() => PLAIN);
    return { plain: await lookRunsWithoutObjectModel(project, { definition } as unknown as GeneralImageMethodVersion, idsOf(project), given), given };
  };

  it('takes a plain look on plain photos, with logos left alone', async () => {
    expect((await run()).plain).toBe(true);
    expect((await run(d => { d.artifact.logos = { policy: 'keep' }; })).plain).toBe(true);
  });

  it.each<[string, Parameters<typeof run>[0]]>([
    ['clears logos', d => { d.artifact.logos = { policy: 'remove' }; }],
    ['names its subject', d => { d.artifact.subjectPrompt = 'the mug'; }],
    ['carries a capability', d => { d.artifact.capabilities = [{}]; }],
    ['leaves out approved margin marks', d => { d.artifact.marginText = { policy: 'leave-out', marks: [{}] }; }],
    ['is of another version', d => { d.schema = 'general-image-method-v5'; }],
  ])('keeps the question for a look that %s, without reading a photo', async (_what, change) => {
    const { plain, given } = await run(change);
    expect(plain).toBe(false);
    expect(given.assess).not.toHaveBeenCalled();
  });

  it('checks a look that lets a product touch the edge with that rule', async () => {
    const { given } = await run(d => { (d.artifact.helpers as Record<string, unknown>[])[1]!.edgeClipped = 'anchor-flush'; });
    expect(given.assess.mock.calls.every(call => (call as unknown[])[2] === true)).toBe(true);
  });
});

describe('the sample project, with a counted network', () => {
  afterEach(closeObjectModelDevice);
  const photos = new Map(SAMPLE_PRODUCT_SPECS.map((spec, at) => [`d${at}`, sampleProductPixels(spec, 1000)]));
  const withPhotos = (own: ReadonlyMap<string, { width: number; height: number; rgba: Uint8Array }>) =>
    ports(id => assessProjectSampleSubject(own.get(id) as LocalMethodSource, true));

  it('is answered by the plain step on all six photos, and a run on them never asks the network for the model', async () => {
    localStorage.clear();
    const device = objectModelDevice();
    const project = projectOf(6);
    for (const [id, photo] of photos) expect(assessProjectSampleSubject(photo as LocalMethodSource, true), id).toMatchObject({ subjectRefusal: null, subjectConfidence: expect.any(Number) });
    await expect(check(project, withPhotos(photos))).resolves.toBe(true);
    // The same evidence every sample trial and every photo of the run is separated with, up to the model worker.
    const definition: GeneralImageMethodDefinition = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
    for (const [id, photo] of photos) {
      const evidence = await browserProjectMethodSubjectEvidence(definition, photo as LocalMethodSource);
      expect(evidence?.refusalReason ?? null, id).toBeNull();
      // A cut-out that takes in the drawn shadow is refused afterwards, and the sample project cannot take its own look.
      expect(mendOutline(photo, deriveClassicalSubject(photo).evidence.alpha!, [255, 255, 255]), id).toMatchObject({ held: null });
    }
    expect(device.modelRequests()).toBe(0);
  }, 60_000);

  it('still asks once one photo needs the model', async () => {
    const device = objectModelDevice();
    const mixed = new Map(photos).set('d5', photoThatNeedsTheModel() as { width: number; height: number; rgba: Uint8Array });
    await expect(check(projectOf(6), withPhotos(mixed))).resolves.toBe(false);
    expect(device.modelRequests()).toBe(0);
  }, 60_000);

  // The card's own path with nothing about the check faked but the worker's thread.
  it.each([['plain', 'every photo is plain', false], ['needs', 'one photo needs the model', true]] as const)(
    'tells the card `%s` when %s', async (verdict, _when, mixed) => {
      const own = new Map<string, unknown>(mixed ? new Map([...photos].map(([id, photo]) => [id, id === 'd5' ? photoThatNeedsTheModel() : photo])) : photos);
      vi.stubGlobal('Worker', class {
        onmessage: ((event: { data: unknown }) => void) | null = null;
        postMessage({ id }: { id: string }) {
          // The model client's own worker messages name no photo.
          const photo = own.get(id) as LocalMethodSource | undefined;
          if (photo) queueMicrotask(() => this.onmessage?.({ data: assessProjectSampleSubject(photo, true) }));
        }
        terminate() { /* Nothing runs. */ }
      });
      const project = projectOf(6);
      const { result } = renderHook(() => usePlainPhotoCheck(project, idsOf(project), project.id, true));
      expect(result.current).toBe('checking');
      await waitFor(() => expect(result.current).toBe(verdict), { timeout: 30_000 });
    }, 60_000);
});
