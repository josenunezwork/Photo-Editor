import { describe, expect, it } from 'vitest';

import {
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from './agentOperationAllowlist';
import {
  AGENT_OPERATION_POLICY_DOCUMENT_MAX_BYTES,
  AGENT_OPERATION_POLICY_DOCUMENT_VERSION,
  AGENT_OPERATION_POLICY_STATES_V1,
  AGENT_OPERATION_POLICY_STRICTNESS_V1,
  AGENT_OPERATION_POLICY_VERSION,
  agentOperationPolicyChecksumV1,
  agentOperationPolicyLooseningsV1,
  agentOperationPolicySummaryV1,
  createDefaultAgentOperationPolicyV1,
  defaultAgentOperationPolicyResolutionV1,
  evaluateAgentOperationPolicyV1,
  exportAgentOperationPolicyDocumentV1,
  parseAgentOperationPolicyDocumentTextV1,
  parseAgentOperationPolicyDocumentV1,
  parseAgentOperationPolicyStateV1,
  serializeAgentOperationPolicyDocumentV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyStateV1,
  type AgentOperationPolicyV1,
} from './agentOperationPolicy';

function ready(policy: AgentOperationPolicyV1) {
  return { origin: 'stored', policy, status: 'ready' } as const;
}

function policyWith(
  entries: ReadonlyArray<readonly [AgentOperationClassV1, AgentOperationPolicyStateV1]>,
): AgentOperationPolicyV1 {
  let policy = createDefaultAgentOperationPolicyV1();
  for (const [operationClass, state] of entries) {
    const result = setAgentOperationPolicyClassV1(policy, operationClass, state);
    if (!result.ok) throw new Error('expected a legal edit, got ' + result.code);
    policy = result.policy;
  }
  return policy;
}

describe('ADR 0014 default policy', () => {
  it('covers the 24 closed capability class ids, all at allow', () => {
    const policy = createDefaultAgentOperationPolicyV1();
    expect(AGENT_OPERATION_CLASS_IDS_V1).toHaveLength(24);
    expect(Object.keys(policy.classes).sort()).toEqual([...AGENT_OPERATION_CLASS_IDS_V1].sort());
    expect(Object.values(policy.classes).every((state) => state === 'allow')).toBe(true);
    expect(policy.classes['text-content-update']).toBe('allow');
    expect(policy.version).toBe(AGENT_OPERATION_POLICY_VERSION);
    expect(policy.tighteningOnly).toBe(true);
    expect(policy.authorityGranted).toBe(false);
  });

  it('is frozen, and an edit never mutates its input', () => {
    const policy = createDefaultAgentOperationPolicyV1();
    expect(Object.isFrozen(policy)).toBe(true);
    expect(Object.isFrozen(policy.classes)).toBe(true);
    const edited = setAgentOperationPolicyClassV1(policy, 'canvas-size', 'block');
    expect(edited.ok).toBe(true);
    expect(policy.classes['canvas-size']).toBe('allow');
    if (edited.ok) {
      expect(edited.policy.classes['canvas-size']).toBe('block');
      expect(Object.isFrozen(edited.policy.classes)).toBe(true);
    }
  });

  it('refuses an unknown class or state and leaves the policy unchanged', () => {
    const policy = policyWith([['text-creation', 'ask']]);
    const badClass = setAgentOperationPolicyClassV1(policy, 'not-a-class', 'block');
    expect(badClass.ok).toBe(false);
    if (!badClass.ok) expect(badClass.code).toBe('policy-unknown-class');
    expect(badClass.policy).toBe(policy);
    const badState = setAgentOperationPolicyClassV1(policy, 'text-creation', 'permit');
    expect(badState.ok).toBe(false);
    if (!badState.ok) expect(badState.code).toBe('policy-unknown-state');
    expect(badState.policy).toBe(policy);
    expect(parseAgentOperationPolicyStateV1('allow')).toBe('allow');
    expect(parseAgentOperationPolicyStateV1('permit')).toBeNull();
    expect(parseAgentOperationPolicyStateV1(2)).toBeNull();
  });
});

describe('ADR 0014 monotonicity', () => {
  it('is tightening over all 21 classes x 3 states; only allow yields no opinion', () => {
    expect(AGENT_OPERATION_POLICY_STATES_V1).toEqual(['allow', 'ask', 'block']);
    for (const operationClass of AGENT_OPERATION_CLASS_IDS_V1) {
      for (const state of AGENT_OPERATION_POLICY_STATES_V1) {
        const decision = evaluateAgentOperationPolicyV1(
          ready(policyWith([[operationClass, state]])),
          operationClass,
        );
        if (state === 'allow') expect(decision).toBe('no-policy-opinion');
        if (state === 'ask') expect(decision).toBe('policy-forces-review');
        if (state === 'block') expect(decision).toBe('policy-blocked');
        // The decision union has no member meaning "defer": whatever the
        // policy says, it can only remove a deferral, never introduce one.
        expect(decision).not.toBe('defer-to-milestone');
      }
    }
  });

  it('ranks strictness allow < ask < block', () => {
    expect(AGENT_OPERATION_POLICY_STRICTNESS_V1.allow).toBe(0);
    expect(AGENT_OPERATION_POLICY_STRICTNESS_V1.ask).toBe(1);
    expect(AGENT_OPERATION_POLICY_STRICTNESS_V1.block).toBe(2);
  });

  it('leaves every other class untouched when one class is tightened', () => {
    const policy = policyWith([['canvas-size', 'block']]);
    for (const operationClass of AGENT_OPERATION_CLASS_IDS_V1) {
      const decision = evaluateAgentOperationPolicyV1(ready(policy), operationClass);
      expect(decision).toBe(operationClass === 'canvas-size' ? 'policy-blocked' : 'no-policy-opinion');
    }
  });
});

describe('ADR 0014 null and unknown classes', () => {
  it('never blocks a class the harness does not name (constraint 7)', () => {
    const everythingBlocked = AGENT_OPERATION_CLASS_IDS_V1.map(
      (id) => [id, 'block'] as const,
    );
    const policy = policyWith(everythingBlocked);
    for (const absent of [null, undefined, '', 'not-a-class', 42, {}, [], Symbol.iterator]) {
      expect(evaluateAgentOperationPolicyV1(ready(policy), absent)).toBe('no-policy-opinion');
    }
  });

  it('treats a missing resolution as the baseline', () => {
    expect(evaluateAgentOperationPolicyV1(null, 'canvas-size')).toBe('no-policy-opinion');
    expect(evaluateAgentOperationPolicyV1(undefined, 'canvas-size')).toBe('no-policy-opinion');
    const catalogDefault = defaultAgentOperationPolicyResolutionV1();
    expect(catalogDefault.status).toBe('ready');
    for (const operationClass of AGENT_OPERATION_CLASS_IDS_V1) {
      expect(evaluateAgentOperationPolicyV1(catalogDefault, operationClass)).toBe('no-policy-opinion');
    }
  });
});

describe('ADR 0014 degraded resolution', () => {
  it('forces review for every class and blocks nothing', () => {
    for (const code of [
      'policy-malformed',
      'policy-version-unsupported',
      'policy-unknown-class',
      'policy-unknown-state',
      'policy-document-too-large',
      'policy-document-checksum-mismatch',
      'policy-storage-unavailable',
    ] as const) {
      const resolution = unreadableAgentOperationPolicyResolutionV1(code);
      for (const operationClass of AGENT_OPERATION_CLASS_IDS_V1) {
        const decision = evaluateAgentOperationPolicyV1(resolution, operationClass);
        expect(decision).toBe('policy-unreadable-forces-review');
        expect(decision).not.toBe('policy-blocked');
      }
      // Even a class the harness cannot name is only forced to review, never blocked.
      expect(evaluateAgentOperationPolicyV1(resolution, null)).toBe('policy-unreadable-forces-review');
    }
  });
});

describe('ADR 0014 summary and loosening detection', () => {
  it('reports content-free counts only', () => {
    const summary = agentOperationPolicySummaryV1(
      policyWith([
        ['canvas-size', 'block'],
        ['text-creation', 'ask'],
        ['layer-stack', 'ask'],
      ]),
    );
    expect(summary).toEqual({ askCount: 2, blockCount: 1, tightenedCount: 3, totalCount: 24 });
    expect(agentOperationPolicySummaryV1(createDefaultAgentOperationPolicyV1())).toEqual({
      askCount: 0,
      blockCount: 0,
      tightenedCount: 0,
      totalCount: 24,
    });
  });

  it('lists exactly the classes an import would move toward less review', () => {
    const current = policyWith([
      ['canvas-size', 'block'],
      ['text-creation', 'ask'],
      ['layer-stack', 'ask'],
    ]);
    const next = policyWith([
      ['canvas-size', 'ask'],
      ['text-creation', 'allow'],
      ['layer-stack', 'block'],
      ['open-save', 'block'],
    ]);
    expect([...agentOperationPolicyLooseningsV1(current, next)].sort()).toEqual([
      'canvas-size',
      'text-creation',
    ]);
    expect(agentOperationPolicyLooseningsV1(current, current)).toEqual([]);
  });
});

describe('ADR 0014 document round trip', () => {
  it('round-trips byte-identically through serialize -> parse -> serialize', () => {
    const policy = policyWith([
      ['canvas-size', 'block'],
      ['selection-algebra', 'ask'],
    ]);
    const text = serializeAgentOperationPolicyDocumentV1(policy);
    const parsed = parseAgentOperationPolicyDocumentTextV1(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.policy.classes).toEqual(policy.classes);
    expect(serializeAgentOperationPolicyDocumentV1(parsed.policy)).toBe(text);
    const document = exportAgentOperationPolicyDocumentV1(policy);
    expect(document.schemaVersion).toBe(AGENT_OPERATION_POLICY_DOCUMENT_VERSION);
    expect(document.checksum).toBe(agentOperationPolicyChecksumV1(policy.classes));
    // The document carries 21 enum values and a checksum. Nothing else.
    expect(Object.keys(document).sort()).toEqual(['checksum', 'classes', 'schemaVersion']);
  });

  it('fails the checksum on a one-character tamper', () => {
    const policy = policyWith([['canvas-size', 'block']]);
    const document = exportAgentOperationPolicyDocumentV1(policy);
    const tampered = { ...document, classes: { ...document.classes, 'canvas-size': 'allow' } };
    const result = parseAgentOperationPolicyDocumentV1(tampered);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('policy-document-checksum-mismatch');
  });
});

describe('ADR 0014 closed parse refusals', () => {
  const baseline = exportAgentOperationPolicyDocumentV1(createDefaultAgentOperationPolicyV1());

  it('refuses a non-record, an array, and a null', () => {
    for (const value of [null, undefined, 'text', 7, [], [baseline]]) {
      const result = parseAgentOperationPolicyDocumentV1(value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('policy-malformed');
    }
  });

  it('refuses an unsupported schema version', () => {
    const result = parseAgentOperationPolicyDocumentV1({
      ...baseline,
      schemaVersion: 'agent-operation-policy-document-v2',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('policy-version-unsupported');
  });

  it('refuses an unknown key, an unknown class, and a missing class', () => {
    const extraKey = parseAgentOperationPolicyDocumentV1({ ...baseline, note: 'hello' });
    expect(extraKey.ok).toBe(false);
    if (!extraKey.ok) expect(extraKey.code).toBe('policy-malformed');

    const unknownClass = parseAgentOperationPolicyDocumentV1({
      ...baseline,
      classes: { ...baseline.classes, 'not-a-class': 'ask' },
    });
    expect(unknownClass.ok).toBe(false);
    if (!unknownClass.ok) expect(unknownClass.code).toBe('policy-unknown-class');

    const short: Record<string, string> = { ...baseline.classes };
    delete short['open-save'];
    const missingClass = parseAgentOperationPolicyDocumentV1({ ...baseline, classes: short });
    expect(missingClass.ok).toBe(false);
    if (!missingClass.ok) expect(missingClass.code).toBe('policy-unknown-class');
  });

  it('refuses an unknown state value', () => {
    const result = parseAgentOperationPolicyDocumentV1({
      ...baseline,
      classes: { ...baseline.classes, 'canvas-size': 'permit' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('policy-unknown-state');
  });

  it('refuses a prototype-polluting key before it can be read', () => {
    const polluted = JSON.parse('{"__proto__":{"polluted":true},"schemaVersion":"' +
      AGENT_OPERATION_POLICY_DOCUMENT_VERSION + '","classes":{},"checksum":"x"}') as unknown;
    const result = parseAgentOperationPolicyDocumentV1(polluted);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('policy-malformed');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const pollutedClasses = JSON.parse(
      JSON.stringify({ ...baseline, classes: {} }).replace('"classes":{}', '"classes":{"__proto__":"block"}'),
    ) as unknown;
    const classResult = parseAgentOperationPolicyDocumentV1(pollutedClasses);
    expect(classResult.ok).toBe(false);
    if (!classResult.ok) expect(classResult.code).toBe('policy-malformed');
  });

  it('refuses an oversized document before JSON.parse', () => {
    const oversized = '{"padding":"' + 'x'.repeat(AGENT_OPERATION_POLICY_DOCUMENT_MAX_BYTES) + '"}';
    const result = parseAgentOperationPolicyDocumentTextV1(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('policy-document-too-large');
  });

  it('refuses unparseable text and non-string input', () => {
    for (const value of ['{', 'not json', '', 42, null]) {
      const result = parseAgentOperationPolicyDocumentTextV1(value);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.code).toBe('policy-malformed');
    }
  });

  it('never yields policy-blocked from a refusal', () => {
    const result = parseAgentOperationPolicyDocumentTextV1('{');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const resolution = unreadableAgentOperationPolicyResolutionV1(result.code);
    for (const operationClass of AGENT_OPERATION_CLASS_IDS_V1) {
      expect(evaluateAgentOperationPolicyV1(resolution, operationClass)).toBe(
        'policy-unreadable-forces-review',
      );
    }
  });
});
