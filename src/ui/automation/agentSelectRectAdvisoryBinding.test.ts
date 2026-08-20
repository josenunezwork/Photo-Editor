import { describe, expect, it } from 'vitest';

import {
  createAgentSelectRectAdvisoryBindingV2,
  resolveAgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryBindingV2,
  type AgentSelectRectAdvisoryLiveContextV2,
} from './agentSelectRectAdvisoryBinding';

const document = Object.freeze({
  id: 'doc-1',
  revision: 7,
  width: 800,
  height: 600,
}) as unknown as AgentSelectRectAdvisoryBindingV2['document'];

function binding(): AgentSelectRectAdvisoryBindingV2 {
  return createAgentSelectRectAdvisoryBindingV2({
    proposal: Object.freeze({
      version: 'agent-select-rect-v2',
      disposition: 'local-region-review-required',
      rect: Object.freeze({ x: 12, y: 24, width: 60, height: 80 }),
    }),
    document,
    documentId: 'doc-1',
    revision: 7,
    width: 800,
    height: 600,
    observationDigest: 'observation-1',
    previewDigest: 'preview-1',
    previewGeneration: 3,
    runId: 'run-1',
    goal: 'Review this region',
    actionId: 'action-1',
    actionDigest: 'action-digest-1',
  });
}

function live(): AgentSelectRectAdvisoryLiveContextV2 {
  return {
    document,
    runId: 'run-1',
    runGoal: 'Review this region',
    visibleGoal: ' Review this region ',
    actionId: 'action-1',
    actionDigest: 'action-digest-1',
    observationDigest: 'observation-1',
    previewDigest: 'preview-1',
    previewGeneration: 3,
  };
}

describe('Agent select-rect advisory binding V2', () => {
  it('retains only an exact live response correlation', () => {
    const value = binding();
    expect(resolveAgentSelectRectAdvisoryBindingV2(value, live())).toBe(value);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.proposal.rect)).toBe(true);
  });

  it.each([
    ['new run', { runId: 'run-2' }],
    ['goal edit', { visibleGoal: 'Other goal' }],
    ['run goal drift', { runGoal: 'Other goal' }],
    ['response replay', { actionId: 'action-2' }],
    ['action digest drift', { actionDigest: 'other' }],
    ['observation drift', { observationDigest: 'observation-2' }],
    ['preview generation drift', { previewDigest: 'preview-2' }],
    ['preview authority generation drift', { previewGeneration: 4 }],
  ])('hides on %s', (_reason, patch) => {
    expect(
      resolveAgentSelectRectAdvisoryBindingV2(binding(), { ...live(), ...patch }),
    ).toBeNull();
  });

  it('hides on exact-document replacement or dimension/revision drift', () => {
    const replacement = Object.freeze({
      id: 'doc-1', revision: 7, width: 800, height: 600,
    }) as unknown as AgentSelectRectAdvisoryBindingV2['document'];
    expect(resolveAgentSelectRectAdvisoryBindingV2(binding(), { ...live(), document: replacement })).toBeNull();
    const revised = Object.freeze({
      id: 'doc-1', revision: 8, width: 800, height: 600,
    }) as unknown as AgentSelectRectAdvisoryBindingV2['document'];
    expect(resolveAgentSelectRectAdvisoryBindingV2(binding(), { ...live(), document: revised })).toBeNull();
    const resized = Object.freeze({
      id: 'doc-1', revision: 7, width: 801, height: 600,
    }) as unknown as AgentSelectRectAdvisoryBindingV2['document'];
    expect(resolveAgentSelectRectAdvisoryBindingV2(binding(), { ...live(), document: resized })).toBeNull();
  });

  it('hides once the run has been stopped or cleared', () => {
    expect(resolveAgentSelectRectAdvisoryBindingV2(binding(), { ...live(), runId: null })).toBeNull();
    expect(resolveAgentSelectRectAdvisoryBindingV2(binding(), { ...live(), document: null })).toBeNull();
  });

  it('keeps a second-turn advisory when its wire observation omits the preview', () => {
    const secondTurn = createAgentSelectRectAdvisoryBindingV2({
      ...binding(),
      observationDigest: 'observation-2',
      actionId: 'action-2',
      actionDigest: 'action-digest-2',
      // The retained, authorized first-turn preview is local authority. A
      // no-preview second transport must not weaken or replace that fence.
      previewDigest: 'preview-1',
      previewGeneration: 3,
    });
    expect(resolveAgentSelectRectAdvisoryBindingV2(secondTurn, {
      ...live(),
      observationDigest: 'observation-2',
      actionId: 'action-2',
      actionDigest: 'action-digest-2',
    })).toBe(secondTurn);
  });
});
