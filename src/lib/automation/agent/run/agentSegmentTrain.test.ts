import { describe, expect, it } from 'vitest';

import {
  AGENT_BROWSER_PROVIDER_SOURCES_V1,
  AGENT_LOCAL_PLANNER_SOURCE,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  agentRunContinuationContextFromSeedV1,
  parseAgentRunContinuationSeedV1,
} from './agentRunContinuation';
import { MAX_AGENT_INTENT_CHARS } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_SEGMENT_TRAIN_VERSION,
  MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS,
  MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES,
  buildAgentSegmentHandoffV1,
  parseAgentSegmentHandoffV1,
  type AgentSegmentHandoffInputV1,
} from './agentSegmentTrain';

const VALID_INPUT: AgentSegmentHandoffInputV1 = {
  runSource: 'gemini',
  previewBindingKey: 'gemini:hosted',
  planModeArmed: true,
  unservedClauses: [
    { text: 'blur the background', reason: 'No matching local capability.' },
    { text: 'sharpen the subject', reason: 'Budget ended before this clause.' },
  ],
  assignment: {
    assignmentId: 'assignment-01234567-89ab-4cde-8f01-23456789abcd',
    priorSegmentId: 'segment-01234567-89ab-4cde-8f01-23456789abcd',
  },
};

describe('agentSegmentTrain build', () => {
  it('pins the clause bound to the protocol intent bound', () => {
    expect(MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS).toBe(MAX_AGENT_INTENT_CHARS);
  });

  it('pins the local run-source vocabulary to the planner module', () => {
    // The module states the vocabulary locally (a value import of the planner
    // would hoist it into a shared precached chunk); this test is the drift
    // guard. Every source the planner module can produce must build, and the
    // unresolved selector value must not.
    const plannerVocabulary: readonly AgentRunSourceV1[] = [
      'gemini',
      AGENT_LOCAL_PLANNER_SOURCE,
      ...AGENT_BROWSER_PROVIDER_SOURCES_V1,
    ];
    for (const source of plannerVocabulary) {
      expect(
        buildAgentSegmentHandoffV1({ ...VALID_INPUT, runSource: source }),
        source,
      ).not.toBeNull();
    }
    expect(
      buildAgentSegmentHandoffV1({ ...VALID_INPUT, runSource: 'auto' as never }),
    ).toBeNull();
  });

  it('carries source, binding key, plan gesture, remainder, and assignment', () => {
    const handoff = buildAgentSegmentHandoffV1(VALID_INPUT);
    expect(handoff).not.toBeNull();
    expect(handoff?.version).toBe(AGENT_SEGMENT_TRAIN_VERSION);
    expect(handoff?.runSource).toBe('gemini');
    expect(handoff?.previewBindingKey).toBe('gemini:hosted');
    expect(handoff?.planModeArmed).toBe(true);
    expect(handoff?.assignment).toEqual({
      assignmentId: 'assignment-01234567-89ab-4cde-8f01-23456789abcd',
      priorSegmentId: 'segment-01234567-89ab-4cde-8f01-23456789abcd',
    });
    expect(Object.isFrozen(handoff)).toBe(true);
    // Round-trip: the strict parser accepts exactly what the builder makes.
    expect(parseAgentSegmentHandoffV1(handoff)).toEqual(handoff);
  });

  it('preserves a two-clause remainder verbatim', () => {
    const handoff = buildAgentSegmentHandoffV1(VALID_INPUT);
    expect(handoff?.unservedClauses).toEqual([
      { text: 'blur the background', reason: 'No matching local capability.' },
      { text: 'sharpen the subject', reason: 'Budget ended before this clause.' },
    ]);
  });

  it('treats a null remainder as an empty list', () => {
    const handoff = buildAgentSegmentHandoffV1({
      ...VALID_INPUT,
      unservedClauses: null,
    });
    expect(handoff?.unservedClauses).toEqual([]);
  });

  it('clamps clause text and reason at the bound instead of trusting them', () => {
    const long = 'x'.repeat(MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS + 40);
    const handoff = buildAgentSegmentHandoffV1({
      ...VALID_INPUT,
      unservedClauses: [{ text: long, reason: long }],
    });
    expect(handoff?.unservedClauses[0]?.text).toHaveLength(
      MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS,
    );
    expect(handoff?.unservedClauses[0]?.reason).toHaveLength(
      MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS,
    );
  });

  it('truncates the clause list at its bound', () => {
    const clauses = Array.from({ length: 9 }, (_, index) => ({
      text: `clause ${String(index)}`,
      reason: 'unserved',
    }));
    const handoff = buildAgentSegmentHandoffV1({
      ...VALID_INPUT,
      unservedClauses: clauses,
    });
    expect(handoff?.unservedClauses).toHaveLength(
      MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES,
    );
    expect(handoff?.unservedClauses[0]?.text).toBe('clause 0');
  });

  it('nulls the whole record on an invalid field instead of repairing it', () => {
    expect(
      buildAgentSegmentHandoffV1({
        ...VALID_INPUT,
        runSource: 'auto' as never,
      }),
    ).toBeNull();
    expect(
      buildAgentSegmentHandoffV1({ ...VALID_INPUT, previewBindingKey: '' }),
    ).toBeNull();
    expect(
      buildAgentSegmentHandoffV1({
        ...VALID_INPUT,
        previewBindingKey: 'k'.repeat(65),
      }),
    ).toBeNull();
    expect(
      buildAgentSegmentHandoffV1({
        ...VALID_INPUT,
        planModeArmed: 'yes' as never,
      }),
    ).toBeNull();
    expect(
      buildAgentSegmentHandoffV1({
        ...VALID_INPUT,
        unservedClauses: [{ text: '   ', reason: 'unserved' }],
      }),
    ).toBeNull();
    expect(
      buildAgentSegmentHandoffV1({
        ...VALID_INPUT,
        unservedClauses: [{ text: 42, reason: 'unserved' } as never],
      }),
    ).toBeNull();
    // A present-but-unprovable assignment nulls the record; it is never
    // repaired by dropping the field.
    expect(
      buildAgentSegmentHandoffV1({
        ...VALID_INPUT,
        assignment: { assignmentId: 'assignment-x' } as never,
      }),
    ).toBeNull();
  });
});

describe('agentSegmentTrain parse', () => {
  const valid = () => {
    const handoff = buildAgentSegmentHandoffV1(VALID_INPUT);
    if (!handoff) throw new Error('fixture must build');
    return handoff;
  };

  it('rejects an extra key, a missing key, and a wrong version wholesale', () => {
    expect(parseAgentSegmentHandoffV1({ ...valid(), extra: 1 })).toBeNull();
    const { assignment: _assignment, ...missing } = valid();
    expect(parseAgentSegmentHandoffV1(missing)).toBeNull();
    expect(
      parseAgentSegmentHandoffV1({ ...valid(), version: 'agent-segment-train-v2' }),
    ).toBeNull();
  });

  it('rejects overlong or overlisted clauses instead of clamping them', () => {
    expect(
      parseAgentSegmentHandoffV1({
        ...valid(),
        unservedClauses: [
          {
            text: 'y'.repeat(MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS + 1),
            reason: 'unserved',
          },
        ],
      }),
    ).toBeNull();
    expect(
      parseAgentSegmentHandoffV1({
        ...valid(),
        unservedClauses: Array.from({ length: 9 }, () => ({
          text: 'clause',
          reason: 'unserved',
        })),
      }),
    ).toBeNull();
    expect(
      parseAgentSegmentHandoffV1({
        ...valid(),
        unservedClauses: [{ text: 'clause', reason: 'unserved', extra: 1 }],
      }),
    ).toBeNull();
  });

  it('rejects a malformed assignment link and a non-boolean gesture', () => {
    expect(
      parseAgentSegmentHandoffV1({
        ...valid(),
        assignment: { assignmentId: 'assignment-x' },
      }),
    ).toBeNull();
    expect(
      parseAgentSegmentHandoffV1({ ...valid(), planModeArmed: 1 }),
    ).toBeNull();
  });

  it('rejects accessor-poisoned records without invoking the getter', () => {
    let invoked = false;
    const poisoned = { ...valid() };
    Object.defineProperty(poisoned, 'previewBindingKey', {
      enumerable: true,
      get() {
        invoked = true;
        return 'gemini:hosted';
      },
    });
    expect(parseAgentSegmentHandoffV1(poisoned)).toBeNull();
    expect(invoked).toBe(false);
  });
});

describe('the wire continuation stays closed beside the handoff', () => {
  it('projects a seed to exactly version, finalRevision, and mutations', () => {
    const seed = parseAgentRunContinuationSeedV1({
      version: 'agent-run-continuation-v2',
      goal: 'Continue improving the photo.',
      outcomeCode: 'budget-exhausted',
      summaryCodes: [{ code: 'observed', count: 2 }],
      errorCodes: [],
      mutationCount: 1,
      finalRevision: 4,
      mutationDigest: [
        {
          tool: 'gimpshop.set_layer_properties',
          summaryCode: 'executed',
          outcome: 'ok',
        },
      ],
    });
    expect(seed).not.toBeNull();
    const context = agentRunContinuationContextFromSeedV1(seed!);
    expect(Object.keys(context).sort()).toEqual([
      'finalRevision',
      'mutations',
      'version',
    ]);
    // The handoff type shares no field with the wire projection: nothing in
    // the local carry is one refactor away from the request.
    expect(Object.keys(context)).not.toContain('unservedClauses');
    expect(Object.keys(context)).not.toContain('previewBindingKey');
  });
});
