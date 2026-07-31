import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearAgentLocalRegionHandoffV1,
  consumeAgentLocalRegionHandoffV1,
  peekAgentLocalRegionHandoffV1,
  stageAgentSelectRectLocalRegionReviewV2,
  stageAgentLocalRegionHandoffV1,
} from './agentLocalRegionHandoff';

beforeEach(clearAgentLocalRegionHandoffV1);

describe('Agent Run local region handoff', () => {
  it('is one-shot, project-bound, frozen, and authority-free', () => {
    expect(stageAgentLocalRegionHandoffV1({
      documentRefId: 'ref-1',
      projectId: 'project-1',
      reviewedGoal: 'Remove the red logos.',
    })).toBe(true);
    expect(consumeAgentLocalRegionHandoffV1('other-project')).toBeNull();
    const handoff = consumeAgentLocalRegionHandoffV1('project-1');
    expect(handoff).toEqual({
      documentRefId: 'ref-1',
      projectId: 'project-1',
      reviewedGoal: 'Remove the red logos.',
    });
    expect(Object.getPrototypeOf(handoff!)).toBeNull();
    expect(Object.isFrozen(handoff)).toBe(true);
    expect(JSON.stringify(handoff)).not.toMatch(/mask|coordinate|treatment|consent|approval|provider/i);
    expect(consumeAgentLocalRegionHandoffV1('project-1')).toBeNull();
  });

  it('supports a non-destructive Strict Mode render read before committed consumption', () => {
    expect(stageAgentLocalRegionHandoffV1({
      documentRefId: 'ref-1',
      projectId: 'project-1',
      reviewedGoal: 'Remove the logo.',
    })).toBe(true);
    expect(peekAgentLocalRegionHandoffV1('project-1')).toBe(
      peekAgentLocalRegionHandoffV1('project-1'),
    );
    expect(consumeAgentLocalRegionHandoffV1('project-1')).not.toBeNull();
    expect(peekAgentLocalRegionHandoffV1('project-1')).toBeNull();
  });

  it('rejects malformed or invisible values without retaining them', () => {
    expect(stageAgentLocalRegionHandoffV1({
      documentRefId: 'ref-1',
      projectId: 'project-1',
      reviewedGoal: 'remove\u202elogo',
    })).toBe(false);
    expect(stageAgentLocalRegionHandoffV1({
      documentRefId: 'bad ref',
      projectId: 'project-1',
      reviewedGoal: 'Remove logo.',
    })).toBe(false);
    expect(consumeAgentLocalRegionHandoffV1('project-1')).toBeNull();
  });

  it('preserves ordinary multiline goals while retaining the same one-shot boundary', () => {
    expect(stageAgentLocalRegionHandoffV1({
      documentRefId: 'ref-1',
      projectId: 'project-1',
      reviewedGoal: 'Remove logos.\nPreserve the subject.',
    })).toBe(true);
    expect(consumeAgentLocalRegionHandoffV1('project-1')?.reviewedGoal).toBe(
      'Remove logos.\nPreserve the subject.',
    );
  });

  it('stages an exact provider rectangle as frozen review evidence without selecting pixels', () => {
    expect(stageAgentSelectRectLocalRegionReviewV2({
      bounds: { width: 100, height: 80 },
      documentRefId: 'ref-1',
      projectId: 'project-1',
      proposal: {
        disposition: 'local-region-review-required',
        rect: { height: 24, width: 32, x: 8, y: 9 },
        version: 'agent-select-rect-v2',
      },
      reviewedGoal: 'Review this bounded region locally.',
    })).toBe(true);
    const handoff = consumeAgentLocalRegionHandoffV1('project-1');
    expect(handoff?.suggestion).toEqual({
      rect: { height: 24, width: 32, x: 8, y: 9 },
      selectionMutation: false,
    });
    expect(Object.isFrozen(handoff)).toBe(true);
    expect(Object.isFrozen(handoff?.suggestion)).toBe(true);
    expect(Object.isFrozen(handoff?.suggestion?.rect)).toBe(true);
    expect(JSON.stringify(handoff)).not.toMatch(/mask|treatment|consent|approval|provider/i);
  });
});
