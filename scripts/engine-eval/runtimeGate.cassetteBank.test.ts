import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runPaidCarrierCassetteReplayCheck } from './runtimeGateChecks';

/**
 * Wraps a composition so byte-identical inputs run it once: the key is SHA-256 over every typed-array byte and scalar field
 * of the input (checkTrace excluded), hashed before the call because composition zeroes the frame. A hit restores what the
 * replay reads from the real call: the checkTrace writes, the returned result or the thrown error, and each fetch attempt.
 */
function memoiseComposition<I extends { checkTrace?: Record<string, number | string> }, R>(compose: (input: I) => R): { compose: (input: I) => R; calls: () => number } {
  type Outcome = { trace: Record<string, number | string>; fetches: number } & ({ ok: true; value: R } | { ok: false; error: unknown });
  const memo = new Map<string, Outcome>();
  let calls = 0;
  const feed = (hash: ReturnType<typeof createHash>, value: unknown): void => {
    if (ArrayBuffer.isView(value)) { hash.update(`<${value.constructor.name}:${value.byteLength}>`); hash.update(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)); return; }
    if (Array.isArray(value)) { hash.update(`[${value.length}`); for (const item of value) feed(hash, item); hash.update(']'); return; }
    if (value !== null && typeof value === 'object') {
      hash.update('{');
      for (const key of Object.keys(value).sort()) { hash.update(JSON.stringify(key)); feed(hash, (value as Record<string, unknown>)[key]); }
      hash.update('}');
      return;
    }
    hash.update(value === undefined ? 'u' : `${typeof value}:${JSON.stringify(value)}`);
  };
  return {
    calls: () => calls,
    compose: input => {
      const hash = createHash('sha256');
      feed(hash, { ...input, checkTrace: undefined });
      const key = hash.digest('hex');
      let outcome = memo.get(key);
      if (!outcome) {
        calls++;
        const replayFetch = globalThis.fetch;
        let fetches = 0;
        globalThis.fetch = ((...args: Parameters<typeof fetch>) => { fetches++; return replayFetch(...args); }) as typeof fetch;
        try {
          const value = compose(input);
          outcome = { ok: true, value, trace: { ...input.checkTrace }, fetches };
        } catch (error) {
          outcome = { ok: false, error, trace: { ...input.checkTrace }, fetches };
        } finally {
          globalThis.fetch = replayFetch;
        }
        memo.set(key, outcome);
        if (outcome.ok) return outcome.value;
        throw outcome.error;
      }
      if (input.checkTrace) Object.assign(input.checkTrace, outcome.trace);
      for (let i = 0; i < outcome.fetches; i++) void globalThis.fetch('offline://replay').catch(() => undefined);
      if (outcome.ok) return outcome.value;
      throw outcome.error;
    },
  };
}

describe('paid carrier cassette replay check', () => {
  // The synthetic bank is generated once; every replay case copies it instead of regenerating it, and the five replays
  // (pass, two mutated compositions, two mutated generators) run together because each owns a temp dir.
  let sharedDir = '';
  let entries = [] as Awaited<ReturnType<typeof import('./generatePaidCarrierCassetteBank').generateBank>>;
  let results = null as null | {
    pass: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    stricter: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    looser: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    extra: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
    missing: Awaited<ReturnType<typeof runPaidCarrierCassetteReplayCheck>>;
  };
  let realComposeCalls = 0;
  beforeAll(async () => {
    const { composePaidCarrierResult } = await import('../generalImageWorker/composePaidCarrierResult');
    const { generateBank } = await import('./generatePaidCarrierCassetteBank');
    sharedDir = await mkdtemp(join(tmpdir(), 'paid-carrier-shared-'));
    entries = await generateBank(sharedDir);
    const shared = async (dir: string) => { await cp(sharedDir, dir, { recursive: true }); return entries; };
    // pass, extra and missing replay the same cassettes with the real composition: it runs once per cassette for all three.
    const real = memoiseComposition(composePaidCarrierResult);
    const [pass, stricter, looser, extra, missing] = await Promise.all([
      runPaidCarrierCassetteReplayCheck({ generate: shared, compose: real.compose }),
      runPaidCarrierCassetteReplayCheck({ generate: shared, compose: input => {
        input.checkTrace!.rejectedCheck = 'drift';
        throw new Error('stricter drift');
      } }),
      runPaidCarrierCassetteReplayCheck({ generate: shared, compose: input => composePaidCarrierResult({ ...input, checkTrace: undefined }) }),
      runPaidCarrierCassetteReplayCheck({ generate: async dir => [...await shared(dir), { name: 'unpinned-extra', verdict: 'accepted' } as (typeof entries)[number]], compose: real.compose }),
      runPaidCarrierCassetteReplayCheck({ generate: async dir => (await shared(dir)).slice(1), compose: real.compose }),
    ]);
    results = { pass, stricter, looser, extra, missing };
    realComposeCalls = real.calls();
  }, 300_000);
  afterAll(async () => { if (sharedDir) await rm(sharedDir, { recursive: true, force: true }); });

  it('passes on the committed synthetic bank with every verdict pinned, offline', () => {
    const check = results!.pass;
    expect(check.reason).toBeNull();
    expect(check.executed).toMatchObject({ acceptedCassettes: 8, refusedCassettes: 4 });
    expect(check.metrics).toMatchObject({ cassetteVerdictChanges: 0, replayPixelsChanged: 0, networkCalls: 0 });
    // The real composition ran once per distinct cassette input across pass, extra and missing.
    expect(realComposeCalls).toBe(12);
  });

  it('fails, naming the cassette and the re-record command, when a composition change flips a recorded verdict', () => {
    const { stricter, looser } = results!;
    expect(stricter.passed).toBe(false);
    expect(stricter.reason).toMatch(/verdict changed on 12 cassette\(s\).*accepted-removal: recorded accepted\(-\) now replays refused\(drift\).*PAID_CARRIER_BANK_RECORD=1/s);
    expect(looser.reason).toMatch(/alignment-outside-mask-refusal: recorded refused\(alignment-outside-mask\) now replays refused\(-\)/);
  });

  it('fails, naming the cassette, when the generator produces one the manifest does not pin, and still fails on one no longer generated', () => {
    const { extra, missing } = results!;
    expect(extra.passed).toBe(false);
    expect(extra.reason).toMatch(/unpinned-extra: generated but not pinned in the manifest/);
    expect(missing.reason).toMatch(/in the manifest but no longer generated/);
  });

  it('commits verdicts only: the manifest is synthetic and no image sits beside it', async () => {
    const { readdir } = await import('node:fs/promises');
    const { PAID_CARRIER_BANK_DIR } = await import('./generatePaidCarrierCassetteBank');
    expect(await readdir(PAID_CARRIER_BANK_DIR)).toEqual(['manifest.json']);
    expect(JSON.parse(await readFile(join(PAID_CARRIER_BANK_DIR, 'manifest.json'), 'utf8')).synthetic).toBe(true);
  });
});
