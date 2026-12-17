import { describe, expect, it, vi } from 'vitest';
import type { AgyCliTurnDiagnostic } from './agyCliProvider';

const created = vi.hoisted(() => ({ options: [] as { onDiagnostic?: unknown }[] }));
vi.mock('./agyCliProvider', async importOriginal => {
  const actual = await importOriginal<typeof import('./agyCliProvider')>();
  return {
    ...actual,
    createAgyCliGeneralImageProviderBackend: vi.fn((options: { onDiagnostic?: unknown }) => { created.options.push(options); return {} as never; }),
  };
});
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

describe('launcher agy diagnostic callback', () => {
  it('hands the callback to the agy backend (planner and a separate agy critic) and adds none without one', () => {
    const seen = vi.fn((_: AgyCliTurnDiagnostic) => undefined);
    const config = generalImageLauncherBackendConfiguration(['--planner-provider', 'agy-cli', '--image-provider', 'none']);
    createGeneralImageLauncherBackend(config, {}, 'worker', undefined, { onAgyDiagnostic: seen });
    expect(created.options).toHaveLength(1);
    expect(created.options[0]!.onDiagnostic).toBe(seen);
    created.options.length = 0;
    createGeneralImageLauncherBackend(config, {}, 'worker');
    expect(created.options).toHaveLength(1);
    expect(Object.hasOwn(created.options[0]!, 'onDiagnostic')).toBe(false);
  });
});
