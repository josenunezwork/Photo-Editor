import { describe, expect, it, vi } from 'vitest';
import { configureHostedRuntime, runtimeConfigurationSql } from './configure-hosted-runtime';

// Exercises only the env resolution of `supabase/tests/concurrent_capacity.mjs`.
// Importing the module is side-effect free: the harness body runs only when the
// file is the process entry point, so no Supabase stack is contacted here.
async function loadHarness() {
  return await import('../supabase/tests/concurrent_capacity.mjs');
}

const LOCAL_URL = 'http://127.0.0.1:54321';

describe('concurrent capacity harness env resolution', () => {
  it('accepts the legacy ANON_KEY/SERVICE_ROLE_KEY names `supabase status -o env` still prints', async () => {
    const { resolveCapacityEnv } = await loadHarness();
    expect(resolveCapacityEnv({
      API_URL: LOCAL_URL,
      ANON_KEY: 'legacy-anon',
      SERVICE_ROLE_KEY: 'legacy-service',
    })).toEqual({ url: LOCAL_URL, anonKey: 'legacy-anon', serviceKey: 'legacy-service' });
  });

  it('accepts the publishable/secret key names the current CLI prints alongside them', async () => {
    const { resolveCapacityEnv } = await loadHarness();
    expect(resolveCapacityEnv({
      SUPABASE_URL: LOCAL_URL,
      PUBLISHABLE_KEY: 'sb_publishable_x',
      SECRET_KEY: 'sb_secret_y',
    })).toEqual({ url: LOCAL_URL, anonKey: 'sb_publishable_x', serviceKey: 'sb_secret_y' });

    expect(resolveCapacityEnv({
      SUPABASE_URL: LOCAL_URL,
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x',
      SUPABASE_SECRET_KEY: 'sb_secret_y',
    })).toEqual({ url: LOCAL_URL, anonKey: 'sb_publishable_x', serviceKey: 'sb_secret_y' });
  });

  it('prefers the legacy JWT keys when the CLI prints both pairs', async () => {
    const { resolveCapacityEnv } = await loadHarness();
    expect(resolveCapacityEnv({
      API_URL: LOCAL_URL,
      ANON_KEY: 'legacy-anon',
      SERVICE_ROLE_KEY: 'legacy-service',
      PUBLISHABLE_KEY: 'sb_publishable_x',
      SECRET_KEY: 'sb_secret_y',
    })).toEqual({ url: LOCAL_URL, anonKey: 'legacy-anon', serviceKey: 'legacy-service' });
  });

  it('treats a blank value as absent so an emptied legacy name falls through', async () => {
    const { resolveCapacityEnv } = await loadHarness();
    expect(resolveCapacityEnv({
      API_URL: LOCAL_URL,
      ANON_KEY: '',
      SERVICE_ROLE_KEY: '   ',
      PUBLISHABLE_KEY: 'sb_publishable_x',
      SECRET_KEY: 'sb_secret_y',
    })).toEqual({ url: LOCAL_URL, anonKey: 'sb_publishable_x', serviceKey: 'sb_secret_y' });
  });

  it('names every accepted variable, and no secret, when the env is unset', async () => {
    const { resolveCapacityEnv } = await loadHarness();
    let message = '';
    try {
      resolveCapacityEnv({});
    } catch (error) {
      message = (error as Error).message;
    }
    for (const name of [
      'SUPABASE_URL',
      'API_URL',
      'ANON_KEY',
      'PUBLISHABLE_KEY',
      'SERVICE_ROLE_KEY',
      'SECRET_KEY',
    ]) {
      expect(message).toContain(name);
    }
    expect(message).toContain('set -a');
    expect(message).not.toContain('sb_secret_');
  });

  it('refuses a non-local host before any destructive call', async () => {
    const { resolveCapacityEnv } = await loadHarness();
    expect(() => resolveCapacityEnv({
      SUPABASE_URL: 'https://project.supabase.co',
      ANON_KEY: 'a',
      SERVICE_ROLE_KEY: 'b',
    })).toThrow(/non-local host project\.supabase\.co/u);
    // `new URL()` reports the IPv6 loopback as the bracketed `[::1]`; the
    // allowlist carries that spelling so an IPv6-only local stack is local too.
    for (const hostname of ['127.0.0.1', 'localhost', '[::1]']) {
      expect(resolveCapacityEnv({
        SUPABASE_URL: `http://${hostname}:54321`,
        ANON_KEY: 'a',
        SERVICE_ROLE_KEY: 'b',
      }).anonKey).toBe('a');
    }
  });
});

describe('configure-hosted-runtime', () => {
  describe('hosted runtime configuration', () => {
    it('uses the linked Supabase query command without shell interpolation', () => {
      const runner = vi.fn();
      configureHostedRuntime({ STRIPE_PRICE_ID: 'price_Production123' }, runner);

      expect(runner).toHaveBeenCalledOnce();
      const [command, args] = runner.mock.calls[0] as [string, string[]];
      expect(command).toBe('supabase');
      expect(args.slice(0, 2)).toEqual(['db', 'query']);
      expect(args).toContain('--linked');
      expect(args).toContain('--agent=no');
      expect(args[2]).toContain("to_jsonb('price_Production123'::text)");
      expect(args[2]).toContain('updated_rows <> 1');
    });

    it('rejects shell metacharacters and placeholders in the price ID', () => {
      const runner = vi.fn();
      expect(() => configureHostedRuntime({
        STRIPE_PRICE_ID: "price_valid'; drop table public.runtime_config; --",
      }, runner)).toThrow('production recurring Price ID');
      expect(runner).not.toHaveBeenCalled();
    });

    it('generates a self-verifying database update', () => {
      const sql = runtimeConfigurationSql('price_Production123');
      expect(sql).toContain("where key = 'stripe_paid_price_id'");
      expect(sql).toContain('runtime verification failed');
    });
  });
});
