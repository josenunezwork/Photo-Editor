import { expect, it, vi } from 'vitest';

const run = vi.hoisted(() => vi.fn(() => Promise.resolve({ text: 'KEEP' })));
vi.mock('../../src/sections/ai', () => ({ createSection: () => ({ handlers: { 'ai.run': run } }) }));
import { connectedWriter } from './connectedWriter';

it('sends no more than the app can: a longer text or a ninth picture is refused before anything is started', async () => {
  const ask = connectedWriter('claude', {}), picture = { jpeg: new Uint8Array(1), width: 1, height: 1 };
  await expect(ask('x'.repeat(24_577), [], 1)).rejects.toThrow(/too-long/u);
  await expect(ask('x', Array.from({ length: 9 }, () => picture), 1)).rejects.toThrow(/too-long/u);
  expect(run).not.toHaveBeenCalled();
  await expect(ask('x'.repeat(24_576), Array.from({ length: 8 }, () => picture), 1)).resolves.toMatchObject({ text: 'KEEP' });
});
