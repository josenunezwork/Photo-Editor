import { describe, expect, it, vi } from 'vitest';
import { createKeyTester } from './keys';

describe('key tester concurrency', () => {
  it('sends one request for overlapping tests of one provider', async () => {
    const fetchImpl = vi.fn(async () => ({ status: 200, body: null }));
    const tester = createKeyTester({ get: async () => 'sk-test' }, fetchImpl as never, () => 1000);
    const results = await Promise.all(Array.from({ length: 10 }, () => tester.test('openai')));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.result === 'rate-limited')).toHaveLength(9);
  });
});
