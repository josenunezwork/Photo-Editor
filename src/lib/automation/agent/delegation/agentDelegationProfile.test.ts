import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  createAgentOperationAllowlistV1,
  grantAgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  createDefaultAgentOperationPolicyV1,
  setAgentOperationPolicyClassV1,
  type AgentOperationPolicyV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import { changeAgentTrustPolicyV1 } from '@/lib/automation/agent/trust/agentTrustPolicy';
import {
  AGENT_DELEGATION_PROFILE_DOCUMENT_MAX_BYTES,
  AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION,
  AGENT_DELEGATION_PROFILE_VERSION,
  MAX_AGENT_DELEGATION_PROFILES_V1,
  applyAgentDelegationProfileV1,
  baselineAgentDelegationProfileV1,
  createAgentDelegationProfileV1,
  parseAgentDelegationProfileDocumentTextV1,
  parseAgentDelegationProfileV1,
  serializeAgentDelegationProfileDocumentV1,
  type AgentDelegationProfileV1,
} from './agentDelegationProfile';

function tightened(
  operationClass: string,
  state: 'ask' | 'block',
): AgentOperationPolicyV1 {
  const edited = setAgentOperationPolicyClassV1(
    createDefaultAgentOperationPolicyV1(),
    operationClass,
    state,
  );
  if (!edited.ok) throw new Error('expected policy edit to succeed');
  return edited.policy;
}

function profileOf(input: {
  id?: string;
  name?: string;
  trustMode?: string;
  operationPolicy?: AgentOperationPolicyV1;
  planModeArmedDefault?: boolean;
}): AgentDelegationProfileV1 {
  const created = createAgentDelegationProfileV1({
    id: input.id ?? 'evening-batch',
    name: input.name ?? 'Evening Batch',
    trustMode: input.trustMode ?? 'review-every-change',
    operationPolicy: input.operationPolicy ?? createDefaultAgentOperationPolicyV1(),
    planModeArmedDefault: input.planModeArmedDefault ?? false,
  });
  if (!created.ok) throw new Error('expected profile creation to succeed: ' + created.code);
  return created.profile;
}

describe('baseline profile', () => {
  it('is the maximum-review posture with the non-authority markers, frozen', () => {
    const baseline = baselineAgentDelegationProfileV1();
    expect(baseline).toMatchObject({
      version: AGENT_DELEGATION_PROFILE_VERSION,
      id: 'baseline',
      trustMode: 'review-every-change',
      planModeArmedDefault: false,
      durability: 'local-preference-only',
      carriesSessionGrants: false,
      authorityGranted: false,
    });
    for (const state of Object.values(baseline.operationPolicy)) expect(state).toBe('allow');
    expect(Object.isFrozen(baseline)).toBe(true);
    expect(Object.isFrozen(baseline.operationPolicy)).toBe(true);
    // Compile-time: the stored trust mode is the narrowed two-member union.
    expectTypeOf(baseline.trustMode).toEqualTypeOf<
      'review-every-change' | 'review-at-milestones'
    >();
  });
});

describe('profile construction', () => {
  it('creates a storable posture bundle from valid input', () => {
    const profile = profileOf({
      trustMode: 'review-at-milestones',
      operationPolicy: tightened('canvas-size', 'block'),
      planModeArmedDefault: true,
    });
    expect(profile.trustMode).toBe('review-at-milestones');
    expect(profile.planModeArmedDefault).toBe(true);
    expect(profile.operationPolicy['canvas-size']).toBe('block');
    expect(profile.carriesSessionGrants).toBe(false);
    expect(profile.authorityGranted).toBe(false);
  });

  it('refuses review-destructive-only with a coded refusal (ADR 0010: not reachable)', () => {
    const result = createAgentDelegationProfileV1({
      id: 'destructive',
      name: 'Destructive Only',
      trustMode: 'review-destructive-only',
      operationPolicy: createDefaultAgentOperationPolicyV1(),
      planModeArmedDefault: false,
    });
    expect(result).toMatchObject({ ok: false, code: 'profile-trust-mode-unavailable' });
  });

  it('refuses unknown trust modes, bad ids, and unsafe names', () => {
    const policy = createDefaultAgentOperationPolicyV1();
    const base = {
      id: 'ok-id',
      name: 'Ok Name',
      trustMode: 'review-every-change',
      operationPolicy: policy,
      planModeArmedDefault: false,
    };
    expect(createAgentDelegationProfileV1({ ...base, trustMode: 'defer-everything' }))
      .toMatchObject({ ok: false, code: 'profile-trust-mode-unknown' });
    for (const id of ['', 'Has-Upper', '-leading-dash', 'a'.repeat(65), 'space id']) {
      expect(createAgentDelegationProfileV1({ ...base, id })).toMatchObject({
        ok: false,
        code: 'profile-id-invalid',
      });
    }
    for (const name of ['', 'x'.repeat(49), 'bidi‮', 'zero​width', 'ﬁle']) {
      expect(createAgentDelegationProfileV1({ ...base, name })).toMatchObject({
        ok: false,
        code: 'profile-name-invalid',
      });
    }
    expect(
      createAgentDelegationProfileV1({ ...base, planModeArmedDefault: 'yes' }),
    ).toMatchObject({ ok: false, code: 'profile-malformed' });
  });
});

describe('library document codec', () => {
  it('round-trips byte-identically: export → import → export', () => {
    const profiles = [
      baselineAgentDelegationProfileV1(),
      profileOf({
        id: 'cautious-effects',
        name: 'Cautious Effects',
        trustMode: 'review-at-milestones',
        operationPolicy: tightened('liquify-and-content-aware', 'ask'),
        planModeArmedDefault: true,
      }),
    ];
    const first = serializeAgentDelegationProfileDocumentV1(profiles);
    const parsed = parseAgentDelegationProfileDocumentTextV1(first);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.profiles).toEqual(profiles);
    expect(serializeAgentDelegationProfileDocumentV1(parsed.profiles)).toBe(first);
  });

  it('applies the byte cap before parsing and refuses non-strings', () => {
    expect(parseAgentDelegationProfileDocumentTextV1(42)).toMatchObject({
      ok: false,
      code: 'profile-malformed',
    });
    expect(
      parseAgentDelegationProfileDocumentTextV1(
        'x'.repeat(AGENT_DELEGATION_PROFILE_DOCUMENT_MAX_BYTES + 1),
      ),
    ).toMatchObject({ ok: false, code: 'profile-document-too-large' });
    expect(parseAgentDelegationProfileDocumentTextV1('{not json')).toMatchObject({
      ok: false,
      code: 'profile-malformed',
    });
  });

  it('refuses whole on any structural problem — no repair, no merge', () => {
    const good = JSON.parse(
      serializeAgentDelegationProfileDocumentV1([baselineAgentDelegationProfileV1()]),
    ) as { schemaVersion: string; profiles: Record<string, unknown>[]; checksum: string };

    expect(
      parseAgentDelegationProfileDocumentTextV1(JSON.stringify({ ...good, extra: 1 })),
    ).toMatchObject({ ok: false, code: 'profile-malformed' });
    expect(
      parseAgentDelegationProfileDocumentTextV1(
        JSON.stringify({ ...good, schemaVersion: 'agent-delegation-profile-document-v2' }),
      ),
    ).toMatchObject({ ok: false, code: 'profile-version-unsupported' });
    expect(
      parseAgentDelegationProfileDocumentTextV1(JSON.stringify({ ...good, profiles: 'none' })),
    ).toMatchObject({ ok: false, code: 'profile-malformed' });
    expect(
      parseAgentDelegationProfileDocumentTextV1(
        JSON.stringify({
          ...good,
          profiles: Array.from(
            { length: MAX_AGENT_DELEGATION_PROFILES_V1 + 1 },
            () => good.profiles[0],
          ),
        }),
      ),
    ).toMatchObject({ ok: false, code: 'profile-library-too-large' });
    expect(
      parseAgentDelegationProfileDocumentTextV1(
        JSON.stringify({ ...good, profiles: [good.profiles[0], good.profiles[0]] }),
      ),
    ).toMatchObject({ ok: false, code: 'profile-duplicate-id' });
    expect(
      parseAgentDelegationProfileDocumentTextV1(
        JSON.stringify({ ...good, checksum: good.checksum + '0' }),
      ),
    ).toMatchObject({ ok: false, code: 'profile-document-checksum-mismatch' });

    const renamed = structuredClone(good);
    renamed.profiles[0]!.name = 'Tampered';
    expect(parseAgentDelegationProfileDocumentTextV1(JSON.stringify(renamed))).toMatchObject({
      ok: false,
      code: 'profile-document-checksum-mismatch',
    });

    const badPolicy = structuredClone(good);
    (badPolicy.profiles[0]!.operationPolicy as { classes: Record<string, string> }).classes[
      'non-destructive-effects'
    ] = 'defer';
    expect(parseAgentDelegationProfileDocumentTextV1(JSON.stringify(badPolicy))).toMatchObject({
      ok: false,
      code: 'policy-unknown-state',
    });

    const destructive = structuredClone(good);
    destructive.profiles[0]!.trustMode = 'review-destructive-only';
    expect(
      parseAgentDelegationProfileDocumentTextV1(JSON.stringify(destructive)),
    ).toMatchObject({ ok: false, code: 'profile-trust-mode-unavailable' });
  });

  it('refuses a stored record that drops or bends a non-authority marker', () => {
    const good = JSON.parse(
      serializeAgentDelegationProfileDocumentV1([baselineAgentDelegationProfileV1()]),
    ) as { profiles: Record<string, unknown>[] };
    const record = good.profiles[0]!;
    expect(parseAgentDelegationProfileV1(record)).toMatchObject({ ok: true });
    expect(
      parseAgentDelegationProfileV1({ ...record, carriesSessionGrants: true }),
    ).toMatchObject({ ok: false, code: 'profile-malformed' });
    expect(parseAgentDelegationProfileV1({ ...record, authorityGranted: true })).toMatchObject({
      ok: false,
      code: 'profile-malformed',
    });
    expect(
      parseAgentDelegationProfileV1({ ...record, durability: 'persistent-grant' }),
    ).toMatchObject({ ok: false, code: 'profile-malformed' });
    const { durability: _dropped, ...withoutMarker } = record;
    expect(parseAgentDelegationProfileV1(withoutMarker)).toMatchObject({
      ok: false,
      code: 'profile-malformed',
    });
    expect(parseAgentDelegationProfileV1({ ...record, version: 'agent-delegation-profile-v2' }))
      .toMatchObject({ ok: false, code: 'profile-version-unsupported' });
  });
});

describe('profile application', () => {
  const clockAt = (nowMs: number) => ({ nowMs: () => nowMs });

  it('returns the exact frozen trust-policy change for an AVAILABLE outcome', async () => {
    const profile = baselineAgentDelegationProfileV1();
    const result = await applyAgentDelegationProfileV1(
      profile,
      'review-every-change',
      createDefaultAgentOperationPolicyV1(),
    );
    expect(result.trustPolicyChange.availability.available).toBe(true);
    expect(result.adoptedTrustMode).toBe('review-every-change');
    // The change object is `changeAgentTrustPolicyV1`'s own, carrying the
    // module-frozen revocation contract — identity, not a re-literalled copy.
    const direct = await changeAgentTrustPolicyV1('review-every-change', 'review-every-change');
    expect(result.trustPolicyChange.invalidates).toBe(direct.invalidates);
    expect(Object.isFrozen(result.trustPolicyChange.invalidates)).toBe(true);
    expect(result.trustPolicyChange.invalidates.unconsumedGrants).toBe(true);
    expect(result.trustPolicyChange.invalidates.preview).toBe(true);
    expect(result.trustPolicyChange.invalidates.consent).toBe(true);
    expect(result.trustPolicyChange.authorityGranted).toBe(false);
  });

  it('keeps previousMode on an UNAVAILABLE outcome and still carries the frozen revocation contract', async () => {
    const profile = profileOf({ trustMode: 'review-at-milestones' });
    const result = await applyAgentDelegationProfileV1(
      profile,
      'review-every-change',
      createDefaultAgentOperationPolicyV1(),
    );
    expect(result.trustPolicyChange.availability).toMatchObject({
      available: false,
      code: 'milestone-schedule-required',
    });
    // A stored milestone posture with no LIVE evidence fails closed: the
    // caller-visible adopted mode stays exactly what it was.
    expect(result.adoptedTrustMode).toBe('review-every-change');
    const direct = await changeAgentTrustPolicyV1('review-every-change', 'review-every-change');
    expect(result.trustPolicyChange.invalidates).toBe(direct.invalidates);
    expect(Object.isFrozen(result.trustPolicyChange.invalidates)).toBe(true);
    expect(result.trustPolicyChange.invalidates.unconsumedGrants).toBe(true);
  });

  it('adopts milestones when a LIVE session allowlist grant stands (the already-shipped ADR 0010 route)', async () => {
    const empty = createAgentOperationAllowlistV1('doc-1', 'run-1');
    const granted = grantAgentOperationClassV1(empty, 'non-destructive-effects', clockAt(1_000));
    if (!granted.granted) throw new Error('expected grant to succeed');
    const result = await applyAgentDelegationProfileV1(
      profileOf({ trustMode: 'review-at-milestones' }),
      'review-every-change',
      createDefaultAgentOperationPolicyV1(),
      undefined,
      { state: granted.state, scope: { documentId: 'doc-1', runId: 'run-1', nowMs: 2_000 } },
    );
    expect(result.trustPolicyChange.availability).toMatchObject({
      available: true,
      policy: { mode: 'review-at-milestones', profileId: 'interactive-s' },
    });
    expect(result.adoptedTrustMode).toBe('review-at-milestones');
  });

  it('reports every class the profile would move toward LESS review — a confirm, not a refusal', async () => {
    const current = tightened('non-destructive-effects', 'block');
    const loosening = await applyAgentDelegationProfileV1(
      baselineAgentDelegationProfileV1(),
      'review-every-change',
      current,
    );
    expect(loosening.loosenedClasses).toEqual(['non-destructive-effects']);

    const tightening = await applyAgentDelegationProfileV1(
      profileOf({
        id: 'stricter',
        name: 'Stricter',
        operationPolicy: tightened('non-destructive-effects', 'block'),
      }),
      'review-every-change',
      createDefaultAgentOperationPolicyV1(),
    );
    expect(tightening.loosenedClasses).toEqual([]);
  });

  it('never carries a session grant and never mints authority', async () => {
    const result = await applyAgentDelegationProfileV1(
      baselineAgentDelegationProfileV1(),
      'review-every-change',
      createDefaultAgentOperationPolicyV1(),
    );
    expect(result.sessionGrants).toEqual([]);
    expect(result.authorityGranted).toBe(false);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.sessionGrants)).toBe(true);
  });

  it('throws on a class map that violates the profile contract instead of guessing', async () => {
    const broken = {
      ...baselineAgentDelegationProfileV1(),
      operationPolicy: { bogus: 'allow' },
    } as unknown as AgentDelegationProfileV1;
    await expect(
      applyAgentDelegationProfileV1(
        broken,
        'review-every-change',
        createDefaultAgentOperationPolicyV1(),
      ),
    ).rejects.toThrow('invalid operation policy');
  });
});

describe('document version constants', () => {
  it('pins the closed version strings', () => {
    expect(AGENT_DELEGATION_PROFILE_VERSION).toBe('agent-delegation-profile-v1');
    expect(AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION).toBe('agent-delegation-profile-document-v1');
  });
});
