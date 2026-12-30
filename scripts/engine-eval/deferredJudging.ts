import { GEMINI_JUDGE_WORKERS, type PreparedGeminiVerdict } from './candidateJudge';

export function createGeminiWarmup() {
  const pending = new Map<string, Promise<PreparedGeminiVerdict | null>>();
  const queue: Array<() => Promise<void>> = [];
  let active = 0;
  function startNext(): void {
    if (active >= GEMINI_JUDGE_WORKERS) return;
    const task = queue.shift();
    if (!task) return;
    active++;
    void task().finally(() => { active--; startNext(); });
  }
  return {
    enqueue(key: string, work: () => Promise<PreparedGeminiVerdict | null>) {
      if (pending.has(key)) throw new Error('Gemini evidence already queued for the trial.');
      const value = new Promise<PreparedGeminiVerdict | null>((resolve, reject) => {
        queue.push(async () => { await Promise.resolve().then(work).then(resolve, reject); });
        startNext();
      });
      // Attach a no-op catch to prevent Node UnhandledPromiseRejection; the scoring batch consumes the original rejection after the edit stage drains.
      void value.catch(() => undefined);
      pending.set(key, value);
      return value;
    },
    get: (key: string) => pending.get(key),
    drain: () => Promise.allSettled(pending.values()),
  };
}
