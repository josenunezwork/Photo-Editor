import { describe, expect, it, vi } from 'vitest';

import { GEMINI_LATEST_MODEL } from '@/lib/automation/provider/providerDefaults';

import {
  HOSTED_AGENT_TURN_CORE_PATH,
  HOSTED_AGENT_TURN_CORE_SHA256,
  hostedAgentTurnCoreDigest,
} from './check-vendor-bundle-digest';

describe('the vendored provider-turn bundle', () => {
  it('still hashes to the pinned digest', () => {
    expect(
      hostedAgentTurnCoreDigest(),
      `${HOSTED_AGENT_TURN_CORE_PATH} is generated, never hand-edited. Regenerate it with`
      + ' `npx -y deno@2.5.6 task --config supabase/functions/deno.json bundle:agent-provider-turn`'
      + ' and update HOSTED_AGENT_TURN_CORE_SHA256 in the same commit'
      + ' (supabase/functions/agent-provider-turn/vendor/README.md).',
    ).toBe(HOSTED_AGENT_TURN_CORE_SHA256);
  });

  it('names the exact file the Edge Function imports', () => {
    expect(HOSTED_AGENT_TURN_CORE_PATH).toBe(
      'supabase/functions/agent-provider-turn/vendor/hosted_agent_turn_core.mjs',
    );
  });

  it('exports the current Gemini model from the generated bundle', async () => {
    const { HOSTED_AGENT_TURN_MODEL } = await vi.importActual<
      typeof import('../supabase/functions/agent-provider-turn/vendor/hosted_agent_turn_core')
    >(`../${HOSTED_AGENT_TURN_CORE_PATH}`);
    expect(HOSTED_AGENT_TURN_MODEL).toBe(GEMINI_LATEST_MODEL);
  });
});
