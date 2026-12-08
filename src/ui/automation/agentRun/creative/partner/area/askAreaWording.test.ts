import { describe, expect, it } from 'vitest';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readAskAreaWordingV1 } from './askAreaWording';

const source = { documentId: 'd', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1, rendererGeneration: 1,
  width: 1200, height: 900, sourceDigest: '0'.repeat(64), sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } as const;

/** The operations the on-device planner would draft for these words, or null when it would ask or refuse. */
function plannedOperations(words: string): readonly string[] | null {
  const id = 'area-wording';
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: { sessionId: id, assignmentId: id, intentRevision: 1, workEpoch: 1, attemptId: id, source, parentBranchId: null, origin: 'local' },
    brief: { version: 'creative-assignment-v1', assignmentId: id, originalText: words, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' }, text: words, photoStatistics: null, conversation: null, hasMarkedTarget: true,
  });
  if (result.code !== 'interpreted' || result.graph.operations.length === 0) return null;
  return result.brief.clauses.every(clause => clause.support === 'executable') ? result.graph.operations.map(operation => operation.kind) : null;
}

describe('readAskAreaWordingV1', () => {
  // Each row: what a person says while pointing at a marked area, and the operation it should draft there.
  const pointed: readonly (readonly [string, string])[] = [
    ['make this part darker', 'exposure'],
    ['darken this area', 'exposure'],
    ['brighten here', 'exposure'],
    ['make it brighter here', 'exposure'],
    ['make this spot lighter', 'exposure'],
    ['a bit darker here', 'exposure'],
    ['make this part less bright', 'exposure'],
    ['warmer here', 'temperature'],
    ['make this area warmer', 'temperature'],
    ['more contrast here', 'brightness-contrast'],
    ['add contrast to this area', 'brightness-contrast'],
    ['lift the shadows here', 'shadows-highlights'],
    ['tone down the highlights here', 'shadows-highlights'],
    ['fix the glare here', 'shadows-highlights'],
    ['blur this part more', 'gaussian-blur'],
    ['sharpen the marked area', 'sharpen'],
    ['make this part more vivid', 'vibrance'],
    ['add grain here', 'film-grain'],
    ['sepia here', 'sepia'],
    ['here, make it warmer', 'temperature'],
    ['brighter in this area and warmer', 'exposure'],
  ];

  // The on-device interpreter now reads pointing words itself in a marked area (regions/areaPointingWords.ts).
  it.each(pointed)('“%s” drafts %s as written and once the pointing words are read', (words, operation) => {
    expect(plannedOperations(words)).toContain(operation);
    expect(plannedOperations(readAskAreaWordingV1(words))).toContain(operation);
  });

  it.each([
    'make this brighter', 'darker', 'lighten this part', 'brighten this bit', 'sharpen this', 'blur this', 'cool this down',
    'make this black and white', 'make the selection black and white', 'more colourful', 'make this glow', 'reduce the glare', 'make this pop',
  ])('“%s” already works and still drafts the same operations', (words) => {
    const before = plannedOperations(words);
    expect(before).not.toBeNull();
    expect(plannedOperations(readAskAreaWordingV1(words))).toEqual(before);
  });

  it.each([
    'remove this', 'erase the sticker', 'replace this with a plant', 'make the sky bluer', 'whiten the background behind it',
    'change its colour to red', 'move this to the left', 'there is a scratch on the lid', 'put the logo where the label is',
  ])('“%s” has no pointing words and is passed on unchanged', (words) => {
    expect(readAskAreaWordingV1(words)).toBe(words);
  });

  it('keeps what is being asked for', () => {
    expect(readAskAreaWordingV1('remove this part')).toBe('remove this');
    expect(readAskAreaWordingV1('erase the sticker here')).toBe('erase the sticker');
    expect(readAskAreaWordingV1('make this part darker and sharpen this area')).toBe('make this darker and sharpen this');
    expect(readAskAreaWordingV1('here')).toBe('here');
    expect(readAskAreaWordingV1('this area')).toBe('this');
  });
});
