import { describe, expect, it, vi } from 'vitest';
import {
  configureHostedRuntime,
  runtimeConfigurationSql,
} from './configure-hosted-runtime';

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
