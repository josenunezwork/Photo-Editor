import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { autoCorrectionKind } from './autoCorrectionRequest';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { analyseLookPhoto } from './lookPhotoAnalysis';
import { analysePhotoStatistics, type PhotoStatistics } from './photoStatistics';
import { withExposureEvidence } from './photoStatisticsExposure';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { asksWhatToWhitenV1, isVagueBackdropAskV1, otherVagueReadingsV1, readVagueAsk, vagueBackdropWordsV1 } from './vagueAskReading';

type Rgb = readonly [number, number, number];
const SIZE = 48, BROWN: Rgb = [70, 48, 38], PALE: Rgb = [150, 142, 132];
/** One product, `wide` and `high` of the frame, on an even backdrop, measured as Ask measures the open photo. */
function measured(backdrop: number | Rgb, product: Rgb = BROWN, wide = 0.375, high = 0.54): PhotoStatistics {
  const data = new Uint8Array(SIZE * SIZE * 4), dimensions = { width: SIZE, height: SIZE };
  const around: Rgb = typeof backdrop === 'number' ? [backdrop, backdrop, backdrop] : backdrop, middle = (SIZE - 1) / 2;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const on = Math.abs(i % SIZE - middle) < SIZE * wide / 2 && Math.abs(Math.floor(i / SIZE) - middle) < SIZE * high / 2;
    data.set([...(on ? product : around), 255], i * 4);
  }
  return analyseLookPhoto({ ...dimensions, data }, withExposureEvidence(analysePhotoStatistics(data, undefined, dimensions), data, undefined, dimensions))!;
}
/** A photo with nothing white in it lacks light, whether it is dark all over or stands on dim paper. */
const LIGHT = measured(234), DIM = measured(160), DIM_PALE = measured(160, PALE), DARK = measured(80);
const { exposureEvidence: _evidence, ...BATCH } = DIM;

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
type Input = Parameters<typeof interpretCreativeAssignmentLocallyV1>[0];
function read(text: string, photoStatistics: PhotoStatistics | null, more: Partial<Input> = {}) {
  const result = interpretCreativeAssignmentLocallyV1({ attempt: creativeAssignmentAttemptFixtureV1(),
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] }, graph: EMPTY, currentDraft: null,
    scope: { kind: 'whole-photo' }, text, photoStatistics, ...more });
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  return { ...result, support: result.brief.clauses.map(clause => clause.support),
    made: result.graph.operations.map(({ instanceId: _instance, scope: _scope, ...operation }) => operation) };
}
const kinds = (reading: ReturnType<typeof read>) => reading.made.map(operation => operation.kind);
const marked = (statistics: PhotoStatistics): Partial<Input> => {
  const region = creativeAssignmentRegionFixtureV1();
  return { graph: { ...EMPTY, regions: [region] }, scope: { kind: 'region', regionId: region.regionId }, hasMarkedTarget: true,
    regionPhotoStatistics: statistics, subjectBackgroundCapability: issueSubjectBackgroundCapabilityV1(creativeAssignmentAttemptFixtureV1(), [region]) ?? undefined };
};

const CLEAN_UP = ['clean it up', 'Clean this up, please', 'clean up this photo', 'tidy it up', 'make it cleaner'];
const COMPLAINTS = ['something is off', "something's not right with this photo", 'it looks bad', "this doesn't look right", 'the photo looks really cheap'];

describe('vague words on the photo open in Ask', () => {
  it('gives “clean it up” and an unnamed complaint the correction the Clean up button makes', () => {
    const button = read('enhance', DARK);
    expect(kinds(button)).toContain('exposure');
    for (const words of [...CLEAN_UP, ...COMPLAINTS]) {
      const reading = read(words, DARK);
      expect(reading.made, words).toEqual(button.made);
      expect(reading.support, words).toEqual(button.support);
    }
    const inArea = read('clean it up', DARK, marked(DARK));
    expect(inArea.made).toEqual(button.made);
    expect(inArea.graph.operations.every(({ scope }) => scope.kind === 'region')).toBe(true);
    for (const words of ['the lighting is bad', 'bad lighting', 'the light looks off']) expect(read(words, DARK).made, words).toEqual(read('fix the lighting', DARK).made);
    expect(read('make it look expensive', DARK).made).toEqual(read('make it look professional', DARK).made);
  });

  it('reads a message that is vague in every part as one request, and no other', () => {
    for (const words of ['it looks bad, fix it', 'Something is off. Can you fix this photo?', 'fix it because it looks cheap', 'clean it up and make it better', 'it looks cheap and ugly', "it's bad so enhance it", 'fix it and make it better']) {
      expect([autoCorrectionKind(words), read(words, DARK).made], words).toEqual(['all', read('enhance', DARK).made]);
    }
    expect(autoCorrectionKind('the lighting is bad, fix it')).toBe('light');
    for (const words of ['it looks bad, make it darker', 'the lighting is bad, darken it', 'fix the colors, it looks bad', 'clean it up and make it warmer', 'something is off with the label', 'undo that, it looks bad', 'fix it with the pen']) {
      expect(autoCorrectionKind(words), words).toBeNull();
    }
  });

  it('keeps the readings project sets run on, which carry no exposure evidence', () => {
    // A set that leaves the fixed recipe here would go to the image engine, photo by photo.
    for (const statistics of [null, BATCH]) {
      for (const words of CLEAN_UP.slice(0, 1).concat('make it cleaner')) expect(kinds(read(words, statistics)), words).toEqual(['clarity', 'shadows-highlights']);
      for (const words of ['something is off', 'the lighting is bad', 'make it look expensive']) expect(read(words, statistics), words).toMatchObject({ made: [], support: ['unsupported'] });
      expect(read('whiten it', statistics).made).toEqual([{ kind: 'exposure', exposureMilliEv: 240 }, { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -350 }]);
    }
  });

  it('leaves the shadows alone where cleaner stands beside sharper', () => {
    for (const words of ['make it sharper and cleaner', 'cleaner and sharper']) expect(kinds(read(words, DARK)).sort(), words).toEqual(['clarity', 'sharpen']);
    expect(kinds(read('make the lines sharper and cleaner', DARK))).toEqual(['clarity']);
  });

  it('leaves words with something more in them to their own reading', () => {
    for (const words of ['clean it up for my shop', 'the lighting is bad on the left', 'whiten the teeth', 'something is off with the handle', 'clean up the background and the floor',
      'the background is messy behind the mug', 'the colors are off', 'cleaner', 'whiter']) {
      expect([readVagueAsk(words), isVagueBackdropAskV1(words)], words).toEqual([null, false]);
    }
  });

  it('whitens a light backdrop for “whiten it”, and otherwise asks which part instead of washing out the product', () => {
    for (const words of ['whiten it', 'make it whiter', 'whiten this photo', 'Whiten']) expect(vagueBackdropWordsV1(words, LIGHT), words).toBe('whiten the background');
    for (const words of ['whiten it', 'make it whiter', 'whiten']) {
      expect(vagueBackdropWordsV1(words, DIM), words).toBeNull();
      expect(read(words, DIM), words).toMatchObject({ made: [], support: ['needs-target'] });
    }
    // A tooth, a label: the mark says which part, so the words do what they say there.
    expect(read('whiten it', DIM, marked(DIM)).made).toEqual([{ kind: 'exposure', exposureMilliEv: 240 }, { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -350 }]);
  });

  it.each<[string, Rgb]>([['charcoal', [60, 60, 64]], ['blue', [50, 90, 170]], ['wood', [120, 80, 45]]])('asks which part to whiten for a white product that fills the frame on a %s backdrop', (_name, backdrop) => {
    for (const size of [0.7, 0.8, 0.94]) {
      const statistics = measured(backdrop, [242, 242, 240], size, size), { subjectBounds: _found, ...unfound } = statistics;
      for (const words of ['whiten it', 'make it whiter', 'whiten this photo']) expect(vagueBackdropWordsV1(words, statistics), `${words}, ${size}`).toBeNull();
      expect(asksWhatToWhitenV1('whiten it', statistics), `${size}`).toBe(true);
      expect(vagueBackdropWordsV1('tidy the background', unfound), `${size}`).toBeNull();
    }
  });

  it('takes the background words past the click only on a light backdrop or once the subject is found', () => {
    const { subjectBounds: _found, ...cream } = LIGHT;
    for (const words of ['tidy the background', 'the background is messy', 'fix the background', 'clean the backdrop up', 'make the background look nicer']) {
      expect(vagueBackdropWordsV1(words, cream), words).toBe('clean up the background');
      expect(vagueBackdropWordsV1(words, DIM), words).toBeNull();
      expect(vagueBackdropWordsV1(words, { ...DIM, subjectBounds: { x: .3, y: .2, width: .4, height: .6 } }), words).toBe('clean up the background');
    }
  });

  it('does not add a measured amount to a draft that already holds as much', () => {
    const next = (words: string, previous: ReturnType<typeof read>, more: Partial<Input> = { measuredOnce: true }) => {
      const intentRevision = previous.brief.intentRevision + 1;
      return read(words, DARK, { graph: previous.graph, brief: { ...previous.brief, intentRevision }, attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision }, ...more });
    };
    const light = (reading: ReturnType<typeof read>) => reading.made.flatMap(operation => operation.kind === 'exposure' ? [operation.exposureMilliEv] : [])[0] ?? 0;
    const first = read('fix this', DARK), lift = light(first);
    expect(lift).toBeGreaterThanOrEqual(800);
    for (const words of ['fix this', 'something is off', 'clean it up']) expect(next(words, first).made, words).toEqual(first.made);
    const brighter = next('Make it brighter', first);
    expect(light(brighter)).toBeGreaterThan(lift);
    for (const words of ['fix this', 'the lighting is bad', 'fix this and make it warmer']) expect(light(next(words, brighter)), words).toBe(light(brighter));
    // A smaller step the same way becomes the measured one; a step the other way is kept and counted.
    const some = next('Make it brighter', read('make it warmer', DARK)), less = next('darken it', read('make it warmer', DARK));
    expect([light(some) < lift, light(next('fix this', some))]).toEqual([true, lift]);
    expect(light(next('fix this', less))).toBe(lift + light(less));
    // A project set adds, as its recorded runs do.
    expect(light(next('fix this', first, {}))).toBe(2 * lift);
  });

  it('still darkens when the words say the photo is too bright', () => {
    expect(read("it's too bright", DIM).made).toMatchObject([{ kind: 'exposure', exposureMilliEv: -350 }]);
  });
});

describe('what else a vague request may have meant', () => {
  const lean = (angleMillidegrees: number) => ({ confident: true, angleMillidegrees }) as const;
  it('lifts dim paper, and offers Brighter where the light was left alone and there is room for it', () => {
    for (const dim of [DIM, DIM_PALE]) {
      expect(kinds(read('fix this', dim))).toContain('exposure');
      expect(otherVagueReadingsV1(dim, [], null)).toEqual(['brighter']);
    }
    expect(otherVagueReadingsV1(DARK, read('fix this', DARK).made, null)).toEqual([]);
    expect(otherVagueReadingsV1(LIGHT, read('fix this', LIGHT).made, null)).toEqual([]);
    // A glint takes up the room below the highlights, but dim paper still has it.
    const glinting = { ...DIM_PALE, highlightChannel: 1 };
    expect(otherVagueReadingsV1(glinting, [], null)).toEqual(['brighter']);
    expect(otherVagueReadingsV1({ ...glinting, exposureEvidence: undefined }, [], null)).toEqual([]);
  });

  it('offers Straighten only for a lean the level check is sure of', () => {
    expect(otherVagueReadingsV1(DIM_PALE, [], lean(-2000))).toEqual(['brighter', 'straighten']);
    expect(otherVagueReadingsV1(LIGHT, [], lean(500))).toEqual(['straighten']);
    expect(otherVagueReadingsV1(LIGHT, [], lean(250))).toEqual([]);
    expect(otherVagueReadingsV1(LIGHT, [], { confident: false })).toEqual([]);
    expect(otherVagueReadingsV1(null, [], null)).toEqual([]);
  });
});
