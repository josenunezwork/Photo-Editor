// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { LibraryProject } from '@/lib/library/types';
import { browserProjectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodBrowserSubject';
import { assessProjectSampleForLook, type LookSubjectRules } from '@/ui/projects/project-methods-lazy/projectMethodLookSubject';
import { localMethodFixture } from '@/test/localMethodFixture';
import { closeObjectModelDevice, objectModelDevice, photoThatNeedsTheModel } from './objectModelDevice.testFixture';
import { everyPhotoIsPlain, lookRunsWithoutObjectModel, PLAIN_CHECK_MAX_MS, SUGGESTED_LOOK, type PlainPhotoPorts } from './plainPhotoCheck';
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
const ports = (assess: (id: string, look: LookSubjectRules) => Assessed | Promise<Assessed>, marks: object = NO_MARKS) => ({
  learnMarks: vi.fn(async () => marks as never),
  assess: vi.fn(async (_project: LibraryProject, id: string, look: LookSubjectRules) => assess(id, look)),
});
const check = (project: LibraryProject, given: PlainPhotoPorts, ids = idsOf(project), signal = new AbortController().signal) =>
  everyPhotoIsPlain(project, ids, SUGGESTED_LOOK, signal, given);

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

  it('reads the photos by the rules of the look: its edge, and its background when it lays one', async () => {
    const asked = async (change: Parameters<typeof run>[0]) => (await run(change)).given.assess.mock.calls[0]?.[2];
    expect(await asked(d => { (d.artifact.helpers as Record<string, unknown>[])[1]!.edgeClipped = 'anchor-flush'; })).toEqual({ anchorClipped: true, background: '#ffffff' });
    expect(await asked(d => { (d.artifact.helpers as unknown[]).pop(); })).toEqual({ anchorClipped: false });
  });
});

/** A pot on a plain sheet. With `shade` it stands on a small soft shadow, and its quick outline takes some of that in. */
function pot(shade: number): LocalMethodSource {
  const size = 480, rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const own = Math.min(1, Math.max(0, (1 - Math.hypot((x - 240) / 96, (y - 240) / 120)) * 64 + 0.5));
    const lit = 1 - shade * Math.max(0, 1 - ((x - 240) / 60) ** 2 - ((y - 352) / 16) ** 2);
    const [r, g, b] = [[120, 214], [118, 212], [114, 206]].map(([clay, sheet]) => clay! * own + sheet! * lit * (1 - own));
    rgba.set([r!, g!, b!, 255], (y * size + x) * 4);
  }
  return { width: size, height: size, rgba } as LocalMethodSource;
}

describe('beside the run itself, with a counted network', () => {
  afterEach(closeObjectModelDevice);
  const plainPot = pot(0), shadedPot = pot(0.6);

  it.each<[string, LocalMethodSource, boolean]>([
    ['a pot on a plain sheet', plainPot, true],
    ['a pot whose quick outline keeps some of the shadow it stands in', shadedPot, false],
    ['a dark product on checked cloth', photoThatNeedsTheModel() as LocalMethodSource, false],
  ])('leaves the question out only where the run gets by without the model: %s', async (_what, photo, plain) => {
    localStorage.clear();
    const device = objectModelDevice(), project = projectOf(1);
    const definition = parseStoredGeneralImageMethodDefinition(await localMethodFixture())!;
    await expect(lookRunsWithoutObjectModel(project, { definition } as GeneralImageMethodVersion, idsOf(project),
      ports((_id, look) => assessProjectSampleForLook(photo, look)))).resolves.toBe(plain);
    // The evidence every sample trial and every photo of the run is separated with, up to the model worker.
    const evidence = await browserProjectMethodSubjectEvidence(definition, photo);
    expect(evidence?.refusalReason?.includes('local-object-model-unavailable') ?? false).toBe(!plain);
    expect(device.modelRequests()).toBe(0);
  });

  // The card's own path with nothing about the check faked but the worker's thread.
  it.each([['plain', plainPot], ['needs', shadedPot]] as const)('tells the card `%s` for the photo the run would answer that way', async (verdict, last) => {
    vi.stubGlobal('Worker', class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage({ id, ...look }: { id?: string } & LookSubjectRules) {
        // The model client's own worker messages name no photo.
        if (id) queueMicrotask(() => this.onmessage?.({ data: assessProjectSampleForLook(id === 'd1' ? last : plainPot, look) }));
      }
      terminate() { /* Nothing runs. */ }
    });
    const project = projectOf(2);
    const { result } = renderHook(() => usePlainPhotoCheck(project, idsOf(project), project.id, true));
    expect(result.current).toBe('checking');
    await waitFor(() => expect(result.current).toBe(verdict), { timeout: 10_000 });
  });
});
