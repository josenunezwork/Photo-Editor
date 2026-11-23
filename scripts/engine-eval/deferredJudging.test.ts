import { expect, it } from 'vitest';
import { createGeminiWarmup } from './deferredJudging';

it('prepares at most two Gemini verdicts at a time and preserves stage failures', async () => {
  const warmup = createGeminiWarmup();
  const entered: string[] = [];
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const first = new Promise<void>(resolve => { finishFirst = resolve; });
  const second = new Promise<void>(resolve => { finishSecond = resolve; });
  const prepare = (key: string, done: Promise<void>) => warmup.enqueue(key, async () => {
    entered.push(key);
    await done;
    return null;
  });
  const a = prepare('first', first);
  const b = prepare('second', second);
  const c = warmup.enqueue('third', async () => {
    entered.push('third');
    throw new Error('Judge transport refused.');
  });

  await Promise.resolve();
  expect(entered).toEqual(['first', 'second']);
  expect(warmup.get('first')).toBe(a);
  expect(warmup.get('missing')).toBeUndefined();
  finishSecond();
  await expect(b).resolves.toBeNull();
  await expect(c).rejects.toThrow('Judge transport refused');
  finishFirst();
  expect((await warmup.drain()).map(result => result.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
});
