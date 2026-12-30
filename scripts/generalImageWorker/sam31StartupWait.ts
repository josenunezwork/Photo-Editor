export type Sam31StartupOutcome = 'ready' | 'failed' | 'timed-out';

export interface Sam31StartupProbe { snapshot(): { readonly state: string }; readonly failed: boolean }

export async function waitForSam31Startup(sam: Sam31StartupProbe, options: Readonly<{
  timeoutMs?: number; pollMs?: number; slowAfterMs?: number; onSlow?: () => void;
  now?: () => number; sleep?: (ms: number) => Promise<void>;
}> = {}): Promise<Sam31StartupOutcome> {
  const { timeoutMs = 60_000, pollMs = 250, slowAfterMs = 1_000, onSlow } = options;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => { setTimeout(resolve, ms); }));
  const from = now();
  let told = false;
  for (;;) {
    if (sam.snapshot().state === 'ready') return 'ready';
    if (sam.failed) return 'failed';
    const waited = now() - from;
    if (waited >= timeoutMs) return 'timed-out';
    if (!told && waited >= slowAfterMs) { told = true; onSlow?.(); }
    await sleep(pollMs);
  }
}
