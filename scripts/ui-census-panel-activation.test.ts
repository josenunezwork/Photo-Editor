import type { Locator } from 'playwright';
import { describe, expect, it, vi } from 'vitest';

import { activateCensusPanel } from './ui-census-panel-activation.mjs';

describe('census panel activation', () => {
  it('does not press a panel until browser actionability has settled', async () => {
    let ready!: () => void;
    const pending = new Promise<void>(resolve => { ready = resolve; });
    const pressed = vi.fn();
    const click = vi.fn<Locator['click']>(async options => {
      if (options?.trial) await pending;
      else pressed();
    });
    const activation = activateCensusPanel({ click });
    await Promise.resolve();
    expect(pressed).not.toHaveBeenCalled();
    ready();
    await activation;
    expect(pressed).toHaveBeenCalledOnce();
    expect(click).toHaveBeenLastCalledWith({ timeout: 2_000 });
  });

  it('rejects blocked readiness without forcing or retrying a press', async () => {
    const blocked = new Error('Panel is covered');
    const click = vi.fn<Locator['click']>().mockRejectedValue(blocked);
    await expect(activateCensusPanel({ click })).rejects.toBe(blocked);
    expect(click).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledWith({ trial: true, timeout: 10_000 });
  });

  it('retains a failed actual press as a failed measurement', async () => {
    const failed = new Error('Panel disappeared');
    const click = vi.fn<Locator['click']>().mockResolvedValueOnce().mockRejectedValueOnce(failed);
    await expect(activateCensusPanel({ click })).rejects.toBe(failed);
    expect(click).toHaveBeenCalledTimes(2);
  });
});
