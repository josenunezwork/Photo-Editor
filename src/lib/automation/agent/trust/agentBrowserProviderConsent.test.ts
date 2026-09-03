import { describe, expect, it } from 'vitest';
import { MAX_AGENT_TURNS } from '@/lib/automation/agent/run/agentRunLimits';
import {
  AGENT_BROWSER_PROVIDER_GRANT_V1,
  agentBrowserProviderGrantRemainingV1,
  consumeAgentBrowserProviderGrantV1,
  digestAgentBrowserProviderGrantDescriptorV1,
  mintAgentBrowserProviderGrantV1,
  mintAgentBrowserProviderReviewTokenV1,
  parseAgentBrowserProviderGrantDescriptorV1,
  revokeAgentBrowserProviderGrantV1,
  type AgentBrowserProviderGrantDescriptorV1,
  type AgentBrowserProviderV1,
} from './agentBrowserProviderConsent';

const RUN_ID = 'run-0001';
const DOCUMENT_ID = 'doc-0001';

async function descriptor(overrides: Partial<AgentBrowserProviderGrantDescriptorV1> = {}) {
  const base = {
    version: AGENT_BROWSER_PROVIDER_GRANT_V1,
    grantDigest: '0'.repeat(64),
    runId: RUN_ID,
    documentId: DOCUMENT_ID,
    provider: 'openai' as AgentBrowserProviderV1,
    maxTurns: 4,
    ...overrides,
  };
  return Object.freeze({
    ...base,
    grantDigest: overrides.grantDigest
      ?? await digestAgentBrowserProviderGrantDescriptorV1(base),
  });
}

async function armedGrant(overrides: Partial<AgentBrowserProviderGrantDescriptorV1> = {}) {
  const value = await descriptor(overrides);
  const token = await mintAgentBrowserProviderReviewTokenV1({ descriptor: value });
  expect(token).not.toBeNull();
  const grant = mintAgentBrowserProviderGrantV1({
    trustedHumanReviewToken: token as object,
    descriptor: value,
  });
  expect(grant).not.toBeNull();
  return { descriptor: value, grant: grant as object };
}

const context = { runId: RUN_ID, documentId: DOCUMENT_ID, provider: 'openai' as const };

describe('agent browser provider grant descriptor', () => {
  it('parses a well-formed descriptor and rejects every malformed shape', async () => {
    const value = await descriptor();
    expect(parseAgentBrowserProviderGrantDescriptorV1(value)).toEqual(value);
    for (const bad of [
      null, undefined, 'grant', 42, [],
      { ...value, version: 'agent-export-grant-v1' },
      { ...value, grantDigest: 'not-a-digest' },
      { ...value, provider: 'anthropic' },
      { ...value, runId: '' },
      { ...value, maxTurns: 0 },
      { ...value, maxTurns: MAX_AGENT_TURNS + 1 },
      { ...value, maxTurns: 1.5 },
      { ...value, extra: true },
    ]) {
      expect(parseAgentBrowserProviderGrantDescriptorV1(bad)).toBeNull();
    }
  });

  it('never authorizes more outbound turns than a run may legally take', async () => {
    const value = await descriptor({ maxTurns: MAX_AGENT_TURNS });
    expect(parseAgentBrowserProviderGrantDescriptorV1(value)?.maxTurns).toBe(MAX_AGENT_TURNS);
  });

  it('refuses a run or document id carrying control characters', async () => {
    for (const field of ['runId', 'documentId'] as const) {
      const value = await descriptor({ [field]: `run\u0000id` });
      expect(parseAgentBrowserProviderGrantDescriptorV1(value)).toBeNull();
    }
  });
});

describe('agent browser provider consent', () => {
  it('treats parsing as inert: a descriptor alone never authorizes a request', async () => {
    const value = await descriptor();
    expect(parseAgentBrowserProviderGrantDescriptorV1(value)).not.toBeNull();
    // The parsed descriptor is not a grant, and neither is any other object.
    expect(consumeAgentBrowserProviderGrantV1(value, context))
      .toEqual({ ok: false, reason: 'needs-human-provider-consent' });
    expect(consumeAgentBrowserProviderGrantV1({}, context))
      .toEqual({ ok: false, reason: 'needs-human-provider-consent' });
    expect(consumeAgentBrowserProviderGrantV1(null, context))
      .toEqual({ ok: false, reason: 'needs-human-provider-consent' });
  });

  it('refuses a review token whose descriptor digest does not verify', async () => {
    const value = await descriptor({ grantDigest: 'a'.repeat(64) });
    expect(await mintAgentBrowserProviderReviewTokenV1({ descriptor: value })).toBeNull();
  });

  it('consumes a review token even when the mint that follows is invalid', async () => {
    const value = await descriptor();
    const token = await mintAgentBrowserProviderReviewTokenV1({ descriptor: value });
    // A mint whose descriptor disagrees with the reviewed one fails — and burns
    // the token, so the failed attempt cannot be replayed with the right one.
    expect(mintAgentBrowserProviderGrantV1({
      trustedHumanReviewToken: token as object,
      descriptor: await descriptor({ provider: 'gemini' }),
    })).toBeNull();
    expect(mintAgentBrowserProviderGrantV1({
      trustedHumanReviewToken: token as object,
      descriptor: value,
    })).toBeNull();
  });

  it('spends exactly one outbound turn per call until the allowance is gone', async () => {
    const { grant } = await armedGrant({ maxTurns: 2 });
    expect(agentBrowserProviderGrantRemainingV1(grant)).toBe(2);
    expect(consumeAgentBrowserProviderGrantV1(grant, context)).toEqual({ ok: true, remainingTurns: 1 });
    expect(consumeAgentBrowserProviderGrantV1(grant, context)).toEqual({ ok: true, remainingTurns: 0 });
    expect(consumeAgentBrowserProviderGrantV1(grant, context))
      .toEqual({ ok: false, reason: 'grant-exhausted' });
    expect(agentBrowserProviderGrantRemainingV1(grant)).toBe(0);
  });

  it('revokes rather than merely refusing when the run or document changes', async () => {
    for (const drift of [
      { ...context, runId: 'run-0002' },
      { ...context, documentId: 'doc-0002' },
    ]) {
      const { grant } = await armedGrant();
      expect(consumeAgentBrowserProviderGrantV1(grant, drift))
        .toEqual({ ok: false, reason: 'stale-run' });
      // The consent described a specific run on a specific document. Once that
      // binding is gone the grant is dead, not merely inapplicable to this call.
      expect(consumeAgentBrowserProviderGrantV1(grant, context))
        .toEqual({ ok: false, reason: 'needs-human-provider-consent' });
    }
  });

  it('revokes when the run switches to a provider the operator did not arm', async () => {
    const { grant } = await armedGrant();
    expect(consumeAgentBrowserProviderGrantV1(grant, { ...context, provider: 'gemini' }))
      .toEqual({ ok: false, reason: 'provider-mismatch' });
    expect(consumeAgentBrowserProviderGrantV1(grant, context))
      .toEqual({ ok: false, reason: 'needs-human-provider-consent' });
  });

  it('voids a grant on explicit revocation without spending it', async () => {
    const { grant } = await armedGrant();
    revokeAgentBrowserProviderGrantV1(grant);
    expect(agentBrowserProviderGrantRemainingV1(grant)).toBe(0);
    expect(consumeAgentBrowserProviderGrantV1(grant, context))
      .toEqual({ ok: false, reason: 'needs-human-provider-consent' });
    // Revoking an unknown object is a no-op rather than a throw.
    expect(() => { revokeAgentBrowserProviderGrantV1({}); }).not.toThrow();
    expect(() => { revokeAgentBrowserProviderGrantV1(null); }).not.toThrow();
  });

  it('keeps two concurrently armed runs independent', async () => {
    const first = await armedGrant({ maxTurns: 1 });
    const second = await armedGrant({ runId: 'run-0002', maxTurns: 1 });
    expect(consumeAgentBrowserProviderGrantV1(first.grant, context)).toEqual({ ok: true, remainingTurns: 0 });
    expect(consumeAgentBrowserProviderGrantV1(second.grant, { ...context, runId: 'run-0002' }))
      .toEqual({ ok: true, remainingTurns: 0 });
  });
});
