import { describe, expect, it } from 'vitest';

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
});
