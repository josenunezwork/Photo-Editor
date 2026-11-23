import { describe, expect, it, vi } from 'vitest';
import { runGeneralImageLocalSearch } from './operationLocalSearch';

const signal = new AbortController().signal;
const corpusDigest = '1'.repeat(64);

describe('local parameter search', () => {
  it('starts the complete set in parallel and keeps the planner primary without qualified ranking evidence', async () => {
    const release: (() => void)[] = [];
    const render = vi.fn(async (variant: number) => {
      await new Promise<void>(resolve => release.push(resolve));
      return { draft: variant, loss: 10 - variant };
    });
    const repair = vi.fn(() => 1);
    const result = runGeneralImageLocalSearch({ kind: 'masked-tone', variants: [1, 5, 8], signal, render, repair,
      proxies: { 'masked-tone': { agreements: 84, compared: 100, corpusDigest } } });
    expect(render).toHaveBeenCalledTimes(3);
    release.reverse().forEach(resolve => resolve());
    await expect(result).resolves.toEqual({ draft: 1, loss: 9 });
    expect(repair).not.toHaveBeenCalled();
  });

  it('ranks only finite measured arms and attempts at most one improving numeric repair', async () => {
    const render = vi.fn(async (variant: number) => ({ draft: variant, loss: variant === 1 ? NaN : 10 - variant }));
    const repair = vi.fn(() => 9);
    const result = await runGeneralImageLocalSearch({ kind: 'masked-tone', variants: [1, 5, 8], signal, render, repair,
      proxies: { 'masked-tone': { agreements: 17, compared: 20, corpusDigest } } });
    expect(result).toEqual({ draft: 9, loss: 1 });
    expect(repair).toHaveBeenCalledExactlyOnceWith(8, { draft: 8, loss: 2 });
    expect(render.mock.calls).toHaveLength(4);
  });

  it('leaves a failed uncalibrated primary on fallback and drops a result after Stop', async () => {
    const abort = new AbortController();
    const render = vi.fn(async (variant: number) => variant === 1 ? null : { draft: 2, loss: 1 });
    const options = { kind: 'masked-tone' as const, variants: [1, 2], signal: abort.signal, render };
    await expect(runGeneralImageLocalSearch(options)).resolves.toBeNull();
    const pending = runGeneralImageLocalSearch({ ...options, render: async () => {
      abort.abort();
      return { draft: 3, loss: 0 };
    } });
    await expect(pending).resolves.toBeNull();
  });
});
