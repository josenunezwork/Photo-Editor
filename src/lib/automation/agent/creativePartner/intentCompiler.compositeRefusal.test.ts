import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import { canDraftCreativeAssignmentInRegionV1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentHintV1 } from './replyLine';

function request(text: string): CreativeAssignmentStageRequestV1 & { text: string } {
  return {
    attempt: creativeAssignmentAttemptFixtureV1(),
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text,
  };
}

const EXACT_COMPOSITE_REQUEST = 'Match the two men and the lockers to the warehouse lighting and colour, add soft shadows on the floor under them, and soften the cut-out edges';

const COMPOSITE_PARAPHRASES = [
  'Match the workers’ lighting and color to the hall and add floor shadows under their boots',
  'Blend the cut-out edges of the lockers into the background and match their colour temperature to the room',
  'Add soft shadows under the people and harmonize their colour with the warehouse scene',
  'Make this composite look like one real photo by matching the pasted subjects’ lighting and colour and softening the harsh edges',
  'Put subtle contact shadows beneath the objects and feather the pasted edges so they belong in the scene',
] as const;

describe('on-device Ask refusal for compositing, matching, shadows, and edge blending', () => {
  it.each([EXACT_COMPOSITE_REQUEST, ...COMPOSITE_PARAPHRASES])(
    'applies nothing and tells the person it needs the image engine: %s',
    (text) => {
      const result = interpretCreativeAssignmentLocallyV1(request(text));
      expect(result.code).toBe('interpreted');
      if (result.code !== 'interpreted') throw new Error(result.reason);
      expect(result.graph.operations).toEqual([]);
      expect(result.brief.clauses).toHaveLength(1);
      expect(result.brief.clauses[0]).toMatchObject({
        wording: text,
        operation: null,
        support: 'unsupported',
        assessment: 'unserved',
      });
      expect(canDraftCreativeAssignmentInRegionV1(text)).toBe(false);
      const hint = describeCreativeAssignmentHintV1({
        conversation: null,
        requestText: text,
        unserved: result.brief.clauses.map(clause => ({
          wording: clause.wording,
          support: clause.support,
          operation: clause.operation,
        })),
      });
      expect(hint).not.toBeNull();
      expect(hint?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestCompositeEngine);
      const fallback = describeCreativeAssignmentFallbackHintV1(result.brief.clauses);
      expect(fallback.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestCompositeEngine);
    },
  );

  it('never interprets an orphaned "colour" noun after "and" as +15% saturation', () => {
    const result = interpretCreativeAssignmentLocallyV1(request('Match the room lighting and colour'));
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') throw new Error(result.reason);
    expect(result.graph.operations).toEqual([]);
  });

  it('keeps plain colour requests working on the device', () => {
    const moreColour = interpretCreativeAssignmentLocallyV1(request('more colour'));
    expect(moreColour.code).toBe('interpreted');
    if (moreColour.code !== 'interpreted') throw new Error(moreColour.reason);
    expect(moreColour.graph.operations).toMatchObject([{ kind: 'vibrance', saturationPermille: 150 }]);
    expect(moreColour.brief.clauses.every(c => c.support === 'executable')).toBe(true);

    const moreColor = interpretCreativeAssignmentLocallyV1(request('more color'));
    expect(moreColor.code).toBe('interpreted');
    if (moreColor.code !== 'interpreted') throw new Error(moreColor.reason);
    expect(moreColor.graph.operations).toMatchObject([{ kind: 'vibrance', saturationPermille: 150 }]);

    const popColours = interpretCreativeAssignmentLocallyV1(request('make the colours pop'));
    expect(popColours.code).toBe('interpreted');
    if (popColours.code !== 'interpreted') throw new Error(popColours.reason);
    expect(popColours.graph.operations).toMatchObject([{ kind: 'vibrance', vibrancePermille: 320 }]);
    expect(popColours.brief.clauses.every(c => c.support === 'executable')).toBe(true);

    const darkenEdges = interpretCreativeAssignmentLocallyV1(request('darken the edges'));
    expect(darkenEdges.code).toBe('interpreted');
    if (darkenEdges.code !== 'interpreted') throw new Error(darkenEdges.reason);
    expect(darkenEdges.graph.operations).toMatchObject([{ kind: 'vignette' }]);

    const liftShadows = interpretCreativeAssignmentLocallyV1(request('lift the shadows'));
    expect(liftShadows.code).toBe('interpreted');
    if (liftShadows.code !== 'interpreted') throw new Error(liftShadows.reason);
    expect(liftShadows.graph.operations).toMatchObject([{ kind: 'shadows-highlights', shadowsPermille: 350 }]);
  });

  it('keeps main exposure draft for "Brighten the image and lift the shadows under the bridge"', () => {
    const text = 'Brighten the image and lift the shadows under the bridge';
    const result = interpretCreativeAssignmentLocallyV1(request(text));
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') throw new Error(result.reason);
    expect(result.graph.operations).toMatchObject([{ kind: 'exposure', exposureMilliEv: 350 }]);
    expect(result.brief.clauses.some(c => c.support === 'executable' && c.operation?.kind === 'exposure')).toBe(true);
    expect(result.brief.clauses.some(c => c.support !== 'executable')).toBe(true);
  });

  it('applies the plain part as a draft and states in plain words which part needs the image engine for mixed plain + compositing requests', () => {
    const text = 'Brighten the image and add soft shadows under the boots';
    const req = request(text);
    const result = interpretCreativeAssignmentLocallyV1(req);
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') throw new Error(result.reason);
    expect(result.graph.operations).toMatchObject([{ kind: 'exposure', exposureMilliEv: 350 }]);
    const skipped = result.brief.clauses.filter(c => c.support !== 'executable').map(c => c.wording);
    expect(skipped).toEqual(['add soft shadows under the boots']);
    const reply = describeCreativeAssignmentDraftReplyV1({
      text,
      before: req.graph,
      after: result.graph,
      skipped,
    });
    expect(reply).not.toBeNull();
    expect(reply?.text).toContain('Brighter');
    expect(reply?.text).toContain('image engine');
    expect(reply?.text).toContain('add soft shadows under the boots');
  });

  it.each([
    ['More colour', [{ kind: 'vibrance', saturationPermille: 150 }]],
    ['Make the colours pop', [{ kind: 'vibrance', vibrancePermille: 320 }]],
    ['Brighten the image', [{ kind: 'exposure', exposureMilliEv: 350 }]],
    ['Make this photo black and white', [{ kind: 'vibrance', saturationPermille: -1000, vibrancePermille: 0 }]],
    ['Warm the whole photo', [{ kind: 'temperature', temperaturePermille: 480 }]],
    ['Increase saturation a little', [{ kind: 'vibrance', saturationPermille: 50 }]],
    ['Make the image more vivid', [{ kind: 'vibrance', vibrancePermille: 300, saturationPermille: 120 }]],
    ['Lift the shadows', [{ kind: 'shadows-highlights', shadowsPermille: 350 }]],
    ['Match the people to the warehouse lighting', []],
    ['Add soft shadows under the boots and blend the cut-out edges', []],
  ] as const)('compiles reviewer sentence as expected: %s', (sentence, expectedOps) => {
    const result = interpretCreativeAssignmentLocallyV1(request(sentence));
    expect(result.code).toBe('interpreted');
    if (result.code !== 'interpreted') throw new Error(result.reason);
    if (expectedOps.length === 0) {
      expect(result.graph.operations).toEqual([]);
      expect(result.brief.clauses.every(c => c.support === 'unsupported')).toBe(true);
    } else {
      expect(result.graph.operations).toMatchObject(expectedOps);
      expect(result.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    }
  });
});
