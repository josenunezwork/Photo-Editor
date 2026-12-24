import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { analyseLookPhoto } from './lookPhotoAnalysis';
import { analysePhotoStatistics, type PhotoStatistics } from './photoStatistics';
import { withExposureEvidence } from './photoStatisticsExposure';
import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { isVagueBackdropAskV1, otherVagueReadingsV1, readVagueAsk, vagueBackdropWordsV1 } from './vagueAskReading';

type Rgb = readonly [number, number, number];
const SIZE = 48, BROWN: Rgb = [70, 48, 38], PALE: Rgb = [150, 142, 132];
/** One product on an even backdrop, measured as Ask measures the open photo. */
function measured(backdrop: number, product: Rgb = BROWN): PhotoStatistics {
  const data = new Uint8Array(SIZE * SIZE * 4), dimensions = { width: SIZE, height: SIZE };
  for (let i = 0; i < SIZE * SIZE; i++) {
    const x = i % SIZE, y = Math.floor(i / SIZE);
    data.set([...(x >= 15 && x < 33 && y >= 12 && y < 38 ? product : [backdrop, backdrop, backdrop]), 255], i * 4);
  }
  return analyseLookPhoto({ ...dimensions, data }, withExposureEvidence(analysePhotoStatistics(data, undefined, dimensions), data, undefined, dimensions))!;
}
const LIGHT = measured(234), DIM = measured(160), DIM_PALE = measured(160, PALE);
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
    const button = read('enhance', DIM);
    expect(kinds(button)).toContain('exposure');
    for (const words of [...CLEAN_UP, ...COMPLAINTS]) {
      const reading = read(words, DIM);
      expect(reading.made, words).toEqual(button.made);
      expect(reading.support, words).toEqual(button.support);
    }
    const inArea = read('clean it up', DIM, marked(DIM));
    expect(inArea.made).toEqual(button.made);
    expect(inArea.graph.operations.every(({ scope }) => scope.kind === 'region')).toBe(true);
    for (const words of ['the lighting is bad', 'bad lighting', 'the light looks off']) expect(read(words, DIM).made, words).toEqual(read('fix the lighting', DIM).made);
    expect(read('make it look expensive', DIM).made).toEqual(read('make it look professional', DIM).made);
  });

  it('keeps the readings project sets run on, which carry no exposure evidence', () => {
    // A set that leaves the fixed recipe here would go to the image engine, photo by photo.
    for (const statistics of [null, BATCH]) {
      for (const words of CLEAN_UP.slice(0, 1).concat('make it cleaner')) expect(kinds(read(words, statistics)), words).toEqual(['clarity', 'shadows-highlights']);
      for (const words of ['something is off', 'the lighting is bad', 'make it look expensive']) expect(read(words, statistics), words).toMatchObject({ made: [], support: ['unsupported'] });
      expect(read('whiten it', statistics).made).toEqual([{ kind: 'exposure', exposureMilliEv: 240 }, { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -350 }]);
    }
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

  it('takes the background words past the click only on a light backdrop or once the subject is found', () => {
    const { subjectBounds: _found, ...cream } = LIGHT;
    for (const words of ['tidy the background', 'the background is messy', 'fix the background', 'clean the backdrop up', 'make the background look nicer']) {
      expect(vagueBackdropWordsV1(words, cream), words).toBe('clean up the background');
      expect(vagueBackdropWordsV1(words, DIM), words).toBeNull();
      expect(vagueBackdropWordsV1(words, { ...DIM, subjectBounds: { x: .3, y: .2, width: .4, height: .6 } }), words).toBe('clean up the background');
    }
  });

  it('does not add the same measured amounts to a draft that already holds them', () => {
    const next = (words: string, previous: ReturnType<typeof read>) => {
      const intentRevision = previous.brief.intentRevision + 1;
      return read(words, DIM, { graph: previous.graph, brief: { ...previous.brief, intentRevision }, attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision } });
    };
    const first = read('fix this', DIM), again = next('something is off', first);
    expect(again.made).toEqual(first.made);
    expect(again.brief.clauses.at(-1)?.support).toBe('already-satisfied');
    // A step taken since stays, and what the draft still holds is not added to it.
    const warmer = next('make it warmer', first);
    expect(warmer.made).not.toEqual(first.made);
    expect(next('fix this', warmer).made).toEqual(warmer.made);
  });

  it('still darkens when the words say the photo is too bright', () => {
    expect(read("it's too bright", DIM).made).toMatchObject([{ kind: 'exposure', exposureMilliEv: -350 }]);
  });
});

describe('what else a vague request may have meant', () => {
  const lean = (angleMillidegrees: number) => ({ confident: true, angleMillidegrees }) as const;
  it('offers Brighter where the light was left alone and there is room for it', () => {
    expect(kinds(read('fix this', DIM_PALE))).not.toContain('exposure');
    expect(otherVagueReadingsV1(DIM_PALE, read('fix this', DIM_PALE).made, null)).toEqual(['brighter']);
    expect(otherVagueReadingsV1(DIM, read('fix this', DIM).made, null)).toEqual([]);
    expect(otherVagueReadingsV1(LIGHT, read('fix this', LIGHT).made, null)).toEqual([]);
    expect(otherVagueReadingsV1({ ...DIM_PALE, highlightChannel: 1 }, [], null)).toEqual([]);
  });

  it('offers Straighten only for a lean the level check is sure of', () => {
    expect(otherVagueReadingsV1(DIM_PALE, [], lean(-2000))).toEqual(['brighter', 'straighten']);
    expect(otherVagueReadingsV1(LIGHT, [], lean(500))).toEqual(['straighten']);
    expect(otherVagueReadingsV1(LIGHT, [], lean(250))).toEqual([]);
    expect(otherVagueReadingsV1(LIGHT, [], { confident: false })).toEqual([]);
    expect(otherVagueReadingsV1(null, [], null)).toEqual([]);
  });
});
