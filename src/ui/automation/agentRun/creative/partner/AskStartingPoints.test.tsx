import { readFileSync } from 'node:fs';
import { createBlankDocument } from '@/model/Document';
import { describe, expect, it } from 'vitest';
import { askOnDeviceGraphV1 } from './askOnDevice';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { askRankedStarters, askStarterAvailableInArea, askSubjectStartersEligible, withAskStarterPlainUrl } from './AskStartingPoints';
import { ASK_MORE_MOODS, ASK_STARTERS } from './askCopy';
import { CREATIVE_ASSIGNMENT_STEPS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1, creativeAssignmentLookV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';

// The grid itself is gone (the job list replaced it); these are the starter helpers the refusal chips and the host read.
describe('starter helpers', () => {
  it('asks the planner table which starters fit a region', () => {
    for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
      const kinds = starter.property ? CREATIVE_ASSIGNMENT_STEPS_V1[starter.property].steps.map(([kind]) => kind)
        : starter.look ? creativeAssignmentLookV1(starter.look)?.operations?.map(operation => operation.kind) : null;
      const expected = !!kinds?.length && kinds.every(kind => (CREATIVE_ASSIGNMENT_REGIONAL_OPERATIONS_V1 as readonly string[]).includes(kind));
      expect(askStarterAvailableInArea(starter), starter.id).toBe(expected);
    }
    expect(askStarterAvailableInArea({ id: 'unknown', label: 'Unknown', text: 'unknown' })).toBe(false);
  });

  it('offers Enhance in an area only for a measured correction the area admits', () => {
    const pixels = new Uint8Array(400).fill(45);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    const graph = askOnDeviceGraphV1('enhance', { documentId: 'photo', width: 10, height: 10 }, analysePhotoStatistics(pixels))!;
    const enhance = ASK_STARTERS.find(starter => starter.id === 'enhance')!;
    expect(askRankedStarters({ area: true, measuredEnhance: graph }).leadingTiles).toContain(enhance);
    const unsupported = { ...graph, operations: [{ kind: 'vignette' as const, vignettePermille: -100, instanceId: 'vignette', scope: { kind: 'whole-photo' as const } }] };
    expect(askRankedStarters({ area: true, measuredEnhance: unsupported }).leadingTiles).not.toContain(enhance);
    expect(askRankedStarters({ area: true }).leadingTiles).not.toContain(enhance);
  });

  it('follows the photo ranking and leaves out a look that cannot preview', () => {
    const [first, second] = ASK_STARTERS;
    const ranked = askRankedStarters({ area: false, ranked: [second!.text, first!.text], looks: { [first!.text]: null } });
    expect(ranked.leadingTiles).toEqual([second]);
  });

  it('admits single-photo shapes at any resolution while rejecting unsupported stacks', () => {
    const photo = { ...createBlankDocument(1, 1), width: 2000, height: 1500 };
    expect(askSubjectStartersEligible(photo)).toBe(true);
    expect(askSubjectStartersEligible({ ...photo, width: 8000, height: 6000 })).toBe(true);
    expect(askSubjectStartersEligible(null)).toBe(false);
    expect(askSubjectStartersEligible({ ...photo, width: 0 })).toBe(false);
    expect(askSubjectStartersEligible({ ...photo, layers: [] })).toBe(false);
    expect(askSubjectStartersEligible({ ...photo, layers: [{ ...photo.layers[0]!, type: 'group' }] })).toBe(false);
  });

  it('tags the looks record without changing its keys', () => {
    const looks = withAskStarterPlainUrl({ grain: null }, 'data:plain');
    expect(Object.keys(looks)).toEqual(['grain']);
    expect({ ...looks }).toEqual({ grain: null });
  });
});

describe('Ask starting-points copy file', () => {
  it('holds no second intro: the unused ASK_STARTING_POINTS_COPY object is gone', () => {
    const source = readFileSync('src/ui/automation/agentRun/creative/partner/askStartingPointsCopy.ts', 'utf8');
    expect(source).not.toContain('ASK_STARTING_POINTS_COPY');
    expect(source).not.toContain('Describe a change');
    expect(source).toContain('askHeldPhotoAnswer');
  });
});
