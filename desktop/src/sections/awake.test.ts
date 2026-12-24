import { expect, it, vi } from 'vitest';

import { DESKTOP_CHANNELS } from '../../../src/lib/platform/host/desktopBridgeContract';
import type { SectionContext } from '../ipcRouter';
import { createSection } from './awake';

it('[R2-b] says whether any run is held open, until the last one is released', async () => {
  const { handlers } = createSection({} as SectionContext, { blocker: { start: vi.fn(() => 1), stop: vi.fn() }, onWindowClosed: () => undefined });
  const ask = async (channel: 'awake.hold' | 'awake.release' | 'awake.status', request: unknown = {}) =>
    DESKTOP_CHANNELS[channel].response(await (handlers[channel] as unknown as (request: unknown) => unknown)(request));
  const taken = [await ask('awake.hold'), await ask('awake.hold')];
  expect(await ask('awake.status')).toEqual({ held: true });
  await ask('awake.release', taken[0]);
  expect(await ask('awake.status')).toEqual({ held: true });
  await ask('awake.release', taken[1]);
  expect(await ask('awake.status')).toEqual({ held: false });
});
