import { describe, expect, it } from 'vitest';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { stripConversationalEdgesV1 } from './requestNormalizer';
import { readSpokenAmounts, readSpokenShape } from './spokenNumbers';

const digest = '0'.repeat(64);
const source = { documentId: 'd', width: 400, height: 300, revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
  sourceDigest: digest, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } as const;
function drafted(text: string) {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: 's', assignmentId: 's', intentRevision: 1, workEpoch: 1, attemptId: 's', source, parentBranchId: null, origin: 'local' },
    brief: { version: 'creative-assignment-v1', assignmentId: 's', originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: digest, operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' }, text, conversation: null, photoStatistics: null,
  });
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return { operations: result.graph.operations, wordings: result.brief.clauses.map(clause => clause.wording) };
}

describe('spoken amounts', () => {
  it.each([
    ['20 percent brighter', { brightnessPermille: 200 }], ['20 percent darker', { brightnessPermille: -200 }],
    ['twenty percent cooler', { temperaturePermille: -200 }], ['20% cooler', { temperaturePermille: -200 }],
    ['contrast 25', { contrastPermille: 250 }], ['saturation -30', { saturationPermille: -300 }], ['highlights down 40', { highlightsPermille: -400 }],
    ['half a stop darker', { exposureMilliEv: -500 }], ['one and a half stops brighter', { exposureMilliEv: 1500 }], ['exposure plus one stop', { exposureMilliEv: 1000 }],
  ])('drafts "%s" with that amount and direction', (text, values) => {
    expect(drafted(text).operations).toMatchObject([values]);
  });

  it('leaves the wish in the words the person typed', () => {
    expect(drafted('20 percent brighter').wordings).toEqual(['20 percent brighter']);
  });

  it('makes no wish of an opening', () => {
    expect(drafted('Sorry to bother you, but could you make it warmer').wordings).toHaveLength(1);
  });

  it.each(['make 25 copies', 'crop 10 percent off the top', 'make the background 20% darker', 'temperature 5600', 'highlights 40', 'contrast 0.25', 'hue 20'])('does not touch "%s"', text => {
    expect(readSpokenAmounts(text)).toBe(text);
  });

  it('reads a shape only where something is cropped', () => {
    expect(readSpokenShape('crop to sixteen by nine')).toBe('crop to 16 by 9');
    expect(readSpokenShape('the wall is sixteen by nine')).toBe('the wall is sixteen by nine');
  });
});

describe('polite openings', () => {
  it.each([
    ['I was wondering if you could make it warmer, thank you very much', 'make it warmer'],
    ['Hello, would you be so kind as to crop it', 'crop it'], ['hello', ''],
    // What the shop recipes listen for, a complaint, and an answer that would keep a paid picture stay whole.
    ['brighter for my shop', 'brighter for my shop'], ['I think the photo is too yellow', 'i think the photo is too yellow'], ['thanks, that looks great', 'thanks, that looks great'],
  ])('hears "%s" as "%s"', (said, heard) => { expect(stripConversationalEdgesV1(said)).toBe(heard); });
});
