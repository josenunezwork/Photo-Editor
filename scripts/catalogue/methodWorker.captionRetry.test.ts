import { beforeEach, describe, expect, it, vi } from 'vitest';

// The caption retry's decision only: the Look runs are replaced by synthetic receipts keyed by the Look they ran.
const runs = vi.hoisted(() => ({ calls: [] as string[], caption: ['source-enlargement-required'] as string[] }));
vi.mock('./localMethod', async importOriginal => ({
  ...await importOriginal<typeof import('./localMethod')>(),
  prepareCatalogueMethod: vi.fn(async (input: { method: { look: string } }) => {
    runs.calls.push(input.method.look);
    const failures = input.method.look === 'caption' ? runs.caption : ['margin-text'];
    return { status: 'needs-check', receipt: { originalByteDigest: 'a'.repeat(64), failures } };
  }),
}));
const { executeMethodWork } = await import('./methodWorker');

const work = { method: { look: 'base' }, captionMethod: { look: 'caption' }, parameters: {}, bytes: new Uint8Array([1]) };

describe('caption retry in executeMethodWork', () => {
  beforeEach(() => { runs.calls.length = 0; });
  it('reports the caption Look\'s own hold once the caption is cleared, not the stale margin-text', async () => {
    runs.caption = ['source-enlargement-required'];
    const result = await executeMethodWork(work);
    expect(runs.calls).toEqual(['base', 'caption']);
    expect(result.status).toBe('needs-check');
    expect(result.receipt.failures).toEqual(['source-enlargement-required']);
  });
  it('keeps the first pass when the caption Look still finds margin text', async () => {
    runs.caption = ['margin-text', 'source-enlargement-required'];
    const result = await executeMethodWork(work);
    expect(runs.calls).toEqual(['base', 'caption']);
    expect(result.receipt.failures).toEqual(['margin-text']);
  });
  it('does not retry without a caption Look', async () => {
    const { captionMethod: _caption, ...plain } = work;
    const result = await executeMethodWork(plain);
    expect(runs.calls).toEqual(['base']);
    expect(result.receipt.failures).toEqual(['margin-text']);
  });
});
