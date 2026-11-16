import { describe, expect, it } from 'vitest';
import {
  creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1,
} from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { issueSubjectBackgroundCapabilityV1 } from './subjectBackgroundCapability';
import {
  buildHalfPlaneMaskAlpha8V1, buildSkyMaskAlpha8V1, hasUnkeptDraftOperationsV1,
  readDraftScopeFollowUpV1, relocateDraftOperationsToScopeV1,
} from './draftScopeFollowUp';

const EMPTY: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1',
  sourceDigest: 'a'.repeat(64),
  operations: [],
  regions: [],
  protection: null,
};

describe('draftScopeFollowUp', () => {
  it.each([
    ['only the background', 'background'],
    ['just the background', 'background'],
    ['keep the subject as it was', 'background'],
    ['only the subject', 'subject'],
    ['keep the background as it was', 'subject'],
    ['the face', 'face'],
    ['just the face', 'face'],
    ['only on the face', 'face'],
    ['only the sky', 'sky'],
    ['keep the sky as it was', 'non-sky'],
    ['only the left side', 'left'],
    ['only the right side', 'right'],
    ['only the top half', 'top'],
    ['only the bottom half', 'bottom'],
    ['the whole photo instead', 'whole-photo'],
  ] as const)('parses "%s" as %s scope target', (text, expected) => {
    expect(readDraftScopeFollowUpV1(text, 'local')).toBe(expected);
  });

  it('builds feathered directional half-plane masks', () => {
    const left = buildHalfPlaneMaskAlpha8V1('left', 100, 40)!;
    expect(left[0]).toBe(255);
    expect(left[50]).toBeGreaterThan(0);
    expect(left[50]).toBeLessThan(255);
    expect(left[99]).toBe(0);

    const right = buildHalfPlaneMaskAlpha8V1('right', 100, 40)!;
    expect(right[0]).toBe(0);
    expect(right[99]).toBe(255);
  });

  it('segments upper sky bands and rejects indoor non-sky backdrops', () => {
    const w = 32, h = 32;
    const skyScene = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const o = (y * w + x) * 4;
        if (y < 12) {
          skyScene[o] = 110; skyScene[o + 1] = 165; skyScene[o + 2] = 235; skyScene[o + 3] = 255;
        } else {
          skyScene[o] = 60 + ((x * 17 + y * 13) % 50);
          skyScene[o + 1] = 85 + ((x * 11 + y * 7) % 45);
          skyScene[o + 2] = 45;
          skyScene[o + 3] = 255;
        }
      }
    }
    const skyMask = buildSkyMaskAlpha8V1({ width: w, height: h, data: skyScene }, null, 64, 64, false);
    expect(skyMask).not.toBeNull();
    expect(skyMask![32]).toBeGreaterThan(200);
    expect(skyMask![63 * 64 + 32]).toBe(0);

    const nonSkyMask = buildSkyMaskAlpha8V1({ width: w, height: h, data: skyScene }, null, 64, 64, true);
    expect(nonSkyMask).not.toBeNull();
    expect(nonSkyMask![32]).toBeLessThan(55);
    expect(nonSkyMask![63 * 64 + 32]).toBe(255);

    const warmIndoor = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      warmIndoor[i * 4] = 180; warmIndoor[i * 4 + 1] = 140; warmIndoor[i * 4 + 2] = 95; warmIndoor[i * 4 + 3] = 255;
    }
    expect(buildSkyMaskAlpha8V1({ width: w, height: h, data: warmIndoor }, null, 64, 64, false)).toBeNull();
  });

  it('relocates unkept draft operations onto a local-match region and back to whole-photo', () => {
    const attempt = creativeAssignmentAttemptFixtureV1();
    const baseGraph: CreativeAssignmentGraphV1 = { ...EMPTY, sourceDigest: attempt.source.sourceDigest };
    expect(hasUnkeptDraftOperationsV1(baseGraph, null)).toBe(false);

    const first = interpretCreativeAssignmentLocallyV1({
      attempt,
      brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
      graph: baseGraph,
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: 'Make it warmer',
    });
    if (first.code !== 'interpreted') throw new Error(first.reason);
    expect(hasUnkeptDraftOperationsV1(first.graph, null)).toBe(true);

    const localRegion = {
      ...creativeAssignmentRegionFixtureV1(),
      source: attempt.source,
      provenance: 'local-match' as const,
      polarity: 'edit-inside' as const,
    };
    const cap = issueSubjectBackgroundCapabilityV1({ ...attempt, intentRevision: 2 }, [localRegion])!;
    const relocated = relocateDraftOperationsToScopeV1({
      request: {
        attempt: { ...attempt, intentRevision: 2 },
        brief: { ...first.brief, intentRevision: 2 },
        graph: first.graph,
        currentDraft: null,
        scope: { kind: 'whole-photo' },
        text: 'only the left side',
      },
      baselineGraph: baseGraph,
      target: 'left',
      region: localRegion,
      subjectBackgroundCapability: cap,
    });
    expect(relocated).not.toBeNull();
    if (!relocated || relocated.code !== 'interpreted') throw new Error('expected interpreted');
    expect(relocated.graph.operations).toHaveLength(1);
    expect(relocated.graph.operations[0]).toMatchObject({
      kind: 'temperature',
      temperaturePermille: 480,
      scope: { kind: 'region', regionId: localRegion.regionId },
    });

    const backWhole = relocateDraftOperationsToScopeV1({
      request: {
        attempt: { ...attempt, intentRevision: 3 },
        brief: { ...relocated.brief, intentRevision: 3 },
        graph: relocated.graph,
        currentDraft: null,
        scope: { kind: 'whole-photo' },
        text: 'the whole photo instead',
      },
      baselineGraph: baseGraph,
      target: 'whole-photo',
      region: null,
      subjectBackgroundCapability: cap,
    });
    expect(backWhole).not.toBeNull();
    if (!backWhole || backWhole.code !== 'interpreted') throw new Error('expected interpreted');
    expect(backWhole.graph.regions).toEqual([]);
    expect(backWhole.graph.operations[0]).toMatchObject({
      kind: 'temperature',
      temperaturePermille: 480,
      scope: { kind: 'whole-photo' },
    });
  });
});
