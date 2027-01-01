import { expect, it } from 'vitest';

import { signInOf } from './signIn';

const PLAN = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };

it('takes a sign-in for a plan only where the command names one, and for billed wherever a key or another provider answers', () => {
  expect(signInOf(PLAN)).toBe('plan');
  for (const billed of [
    { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: '/login managed key' }, { ...PLAN, apiKeySource: 'apiKeyHelper' },
    { ...PLAN, apiKeySource: 'ANTHROPIC_API_KEY' }, { loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' },
  ]) expect(signInOf(billed), JSON.stringify(billed)).toBe('billed');
  for (const unknown of [{ loggedIn: true }, { ...PLAN, loggedIn: false }, { ...PLAN, subscriptionType: null }, { ...PLAN, subscriptionType: '' }, { ...PLAN, authMethod: 'oauth_token' }, { ...PLAN, apiProvider: undefined }, null, 'plan']) expect(signInOf(unknown), JSON.stringify(unknown)).toBeNull();
  expect(signInOf({ ...PLAN, apiKeySource: 'none' })).toBe('plan');
});
