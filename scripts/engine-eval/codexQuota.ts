import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { isRecord } from '@/lib/guards';
import { CODEX_CLI_DEFAULT_EXECUTABLE, codexCliEnvironment } from '../generalImageWorker/codexCliProcess';

const BACKOFF_MS = [120_000, 300_000, 600_000] as const;

export function weeklyCodexUsedPercent(result: unknown): number | null {
  if (!isRecord(result)) return null;
  const byId = result.rateLimitsByLimitId;
  const pool = isRecord(byId) && isRecord(byId.codex) ? byId.codex : result.rateLimits;
  if (!isRecord(pool)) return null;
  const weekly = [pool.primary, pool.secondary].flatMap(window => isRecord(window)
    && window.windowDurationMins === 10_080 && typeof window.usedPercent === 'number'
    && Number.isFinite(window.usedPercent) && window.usedPercent >= 0 ? [window.usedPercent] : []);
  return weekly.length ? Math.max(...weekly) : null;
}

/** Reads only the account's usage gauge. The probe starts no thread or model turn. */
export async function readCodexWeeklyUsage(signal: AbortSignal, executable = CODEX_CLI_DEFAULT_EXECUTABLE): Promise<number | null> {
  const probeSignal = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  probeSignal.throwIfAborted();
  const child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
    env: codexCliEnvironment(), stdio: ['pipe', 'pipe', 'ignore'], signal: probeSignal, killSignal: 'SIGKILL',
  });
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()));
  child.on('error', () => undefined);
  child.stdin.on('error', () => undefined);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + '\n');
  try {
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'engine-eval-quota', version: '1.0' } } });
    for await (const line of lines) {
      const frame: unknown = JSON.parse(line);
      if (!isRecord(frame)) continue;
      if (frame.id === 1 && 'result' in frame) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/rateLimits/read' });
      } else if (frame.id === 2) {
        return weeklyCodexUsedPercent(frame.result);
      } else if (frame.id === 1) {
        break;
      }
    }
    return null;
  } finally {
    lines.close();
    child.kill('SIGKILL');
    await closed;
  }
}

export function codexQuotaRefusal(error: unknown): 'billing' | 'usage' | null {
  if (!(error instanceof GeneralImageModelTurnError) || (error.refusalCause !== 'provider-rate-limited' && error.refusalCause !== 'provider-quota')) return null;
  return /(?:^|:)402$/.test(error.detail ?? '') ? 'billing' : 'usage';
}

export function createCodexQuotaPause(options: {
  readonly signal: AbortSignal;
  readonly readWeekly: (signal: AbortSignal) => Promise<number | null>;
  readonly onPause: (backoffMs: number, weeklyUsed: number | null) => void;
  readonly onStop: (reason: 'billing' | 'weekly') => void;
}) {
  let pause: Promise<void> | null = null;
  const terminal = new AbortController();
  const pauseSignal = AbortSignal.any([options.signal, terminal.signal]);
  const stop = (reason: 'billing' | 'weekly') => {
    if (terminal.signal.aborted) return;
    terminal.abort(new Error(reason === 'weekly' ? 'Codex weekly usage exhausted.' : 'Codex billing refused.'));
    options.onStop(reason);
  };
  const wait = async (signal: AbortSignal): Promise<void> => {
    signal.throwIfAborted();
    while (!terminal.signal.aborted && pause) {
      // Waiting for the same pause must not keep a cancelled task alive.
      const current = pause;
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        void current.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
      });
      signal.throwIfAborted();
    }
  };
  const recover = async <T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      const weekly = await options.readWeekly(pauseSignal).catch(() => null);
      pauseSignal.throwIfAborted();
      if (weekly !== null && weekly >= 100) {
        stop('weekly');
        terminal.signal.throwIfAborted();
      }
      const backoffMs = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!;
      options.onPause(backoffMs, weekly);
      await delay(backoffMs, undefined, { signal: pauseSignal });
      signal.throwIfAborted();
      try {
        return await call();
      } catch (error) {
        const refusal = codexQuotaRefusal(error);
        if (refusal === 'billing') stop('billing');
        if (refusal !== 'usage' || signal.aborted || pauseSignal.aborted) throw error;
      }
    }
  };
  return {
    wait,
    async run<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
      for (;;) {
        do { await wait(signal); } while (!terminal.signal.aborted && pause);
        terminal.signal.throwIfAborted();
        options.signal.throwIfAborted();
        try {
          signal.throwIfAborted();
          return await call();
        } catch (error) {
          const refusal = codexQuotaRefusal(error);
          if (refusal === 'billing') stop('billing');
          if (refusal !== 'usage' || terminal.signal.aborted || options.signal.aborted) throw error;
          if (!pause) {
            // A single retry turn tests the account before dispatch opens again.
            const recovery = recover(call, signal);
            pause = recovery.then(() => undefined, () => undefined).finally(() => { pause = null; });
            await wait(signal);
            return recovery;
          }
        }
      }
    },
  };
}

export type CodexQuotaPause = ReturnType<typeof createCodexQuotaPause>;
