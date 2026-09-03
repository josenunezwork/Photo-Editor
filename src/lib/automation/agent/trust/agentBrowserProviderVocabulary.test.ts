import { describe, expect, it } from 'vitest';
import { BROWSER_PROVIDER_IDS } from '@/lib/library/providerKeyStore';
import { AGENT_BROWSER_PROVIDERS_V1 as TRANSPORT_PROVIDERS } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { AGENT_BROWSER_PROVIDERS_V1 as CONSENT_PROVIDERS } from './agentBrowserProviderConsent';

/**
 * ADR 0046's provider set is stated in three layers that cannot share one
 * import: the key store (client storage), the consent grant (agent authority),
 * and the transport (network). The consent module derives its type from the
 * transport, so those two are compile-locked; the key store is in the library
 * layer and is deliberately not coupled to automation at all.
 *
 * That leaves exactly one way for the three to disagree — someone adds a vendor
 * to two of them — and this is the test that makes that a red build instead of
 * a source the operator can store a key for but never select, or worse, select
 * but never have validated.
 */
describe('ADR 0046 provider vocabulary', () => {
  const sorted = (values: readonly string[]) => [...values].sort();

  it('names the same providers in the store, the grant, and the transport', () => {
    expect(sorted(CONSENT_PROVIDERS)).toEqual(sorted(TRANSPORT_PROVIDERS));
    expect(sorted(BROWSER_PROVIDER_IDS)).toEqual(sorted(TRANSPORT_PROVIDERS));
  });

  it('is exactly the two vendors whose keys the owner holds', () => {
    expect(sorted(TRANSPORT_PROVIDERS)).toEqual(['gemini', 'openai']);
  });

  it('excludes Anthropic, whose transport exists but stays Node-side', () => {
    // The Anthropic transport is wired and tested; it is not reachable from the
    // browser until a key exists for it, and adding it is a source member plus
    // a key — never a silent widening of one of these three lists.
    for (const list of [CONSENT_PROVIDERS, TRANSPORT_PROVIDERS, BROWSER_PROVIDER_IDS]) {
      expect(list).not.toContain('anthropic');
    }
  });
});
