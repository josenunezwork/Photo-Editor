import { expect, it, vi } from 'vitest';
import { hostedServiceWorkerKillSwitch } from '../vite.config';

it('the hosted kill-switch worker clears shell caches and keeps downloaded models', async () => {
  const names = new Set(['gimpshop-shell:scope:gimpshop-abc1234', 'gimpshop-room-test:scope', 'gimpshop-v2', 'gimpshop-local-models-v1', 'other-app']);
  const listeners = new Map<string, (event: { waitUntil: (work: Promise<unknown>) => void }) => void>();
  const self = {
    addEventListener: (type: string, listener: (event: { waitUntil: (work: Promise<unknown>) => void }) => void) => listeners.set(type, listener),
    skipWaiting: vi.fn(async () => undefined),
    registration: { unregister: vi.fn(async () => true) },
    clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => []) },
  };
  const caches = { keys: async () => [...names], delete: async (name: string) => names.delete(name) };
  new Function('self', 'caches', hostedServiceWorkerKillSwitch)(self, caches);
  let work: Promise<unknown> | undefined;
  listeners.get('activate')?.({ waitUntil: (pending) => { work = pending; } });
  await work;
  expect([...names].sort()).toEqual(['gimpshop-local-models-v1', 'other-app']);
  expect(self.registration.unregister).toHaveBeenCalledOnce();
});
