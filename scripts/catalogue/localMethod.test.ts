import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareCatalogueMethod } from './localMethod';
import * as decoder from '../marketplaceBatch/decode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { handBuiltMethodVersion, HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import * as runner from '@/lib/automation/generalImage/methodLocalRunner';

// The runner is a pure function of (method, source, parameters), and these tests ask for the same photo and Look many
// times (retry, control and first-pass runs). Memoising the real runner by that input keeps every verdict real while
// each distinct run is paid for once. `vi.spyOn` below still counts every call the code under test makes.
// `sourceOwned` only skips the runner's defensive copy of the pixels, so it does not change the result; any other
// option does and bypasses the memo. `memoStats` lets a case prove the memo is live (it silently went dead once).
const memoStats = vi.hoisted(() => ({ hits: 0, misses: 0 }));
// Cases that run the real runner on a real photo: alone they take up to ~25 s, more on a loaded Mac or a CI runner.
const REAL_RUN_TIMEOUT_MS = 120_000;
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  const memo = new Map<string, ReturnType<typeof original.runLocalMethod>>();
  const run = original.runLocalMethod as (...args: unknown[]) => ReturnType<typeof original.runLocalMethod>;
  const runLocalMethod = ((...args: Parameters<typeof original.runLocalMethod>) => {
    const [method, source, parameters, , options] = args;
    if (options && Object.keys(options).some(name => name !== 'sourceOwned')) return run(...args);
    const key = JSON.stringify([method, source.identity, source.width, source.height, source.revision, parameters ?? null]);
    let hit = memo.get(key);
    if (hit) memoStats.hits++;
    else { memoStats.misses++; hit = run(...args); memo.set(key, hit); }
    return hit;
  }) as typeof original.runLocalMethod;
  return { ...original, runLocalMethod };
});

describe('catalogue local method intake', () => {
  const webpHeader = Buffer.from('RIFF0000WEBPpayload');
  afterEach(() => vi.restoreAllMocks());
  it('returns a clean needs-check when local colour-managed intake is unavailable', async () => {
    const managed = vi.spyOn(decoder, 'decodeSourceSrgb').mockRejectedValueOnce(new decoder.BrowserColorDecoderUnavailableError());
    const bytes = Uint8Array.from(webpHeader), original = bytes.slice();
    const result = await prepareCatalogueMethod({ method: {}, bytes });
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['colour-managed-intake-unavailable'] } });
    expect(result).not.toHaveProperty('candidate'); expect(bytes).toEqual(original);
    expect(managed).toHaveBeenCalledOnce(); managed.mockRestore();
  });
  it('validates the method after the installed colour-managed decoder returns pixels', async () => {
    const managed = vi.spyOn(decoder, 'decodeSourceSrgb').mockResolvedValueOnce({ ok: true, source: { format: 'webp', width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(255), orientation: 1, alphaInput: false } });
    const bytes = webpHeader;
    const result = await prepareCatalogueMethod({ method: {}, bytes });
    expect(managed).toHaveBeenCalledWith(bytes, undefined);
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['invalid-local-method'] } });
    managed.mockRestore();
  });
  it('lets unexpected colour-managed decoding errors reach the method run boundary', async () => {
    const fault = new TypeError('decoder programming error');
    const decodeToSrgb = vi.fn(async () => { throw fault; });
    const close = vi.fn();
    await expect(prepareCatalogueMethod({ method: {}, bytes: webpHeader, colorDecoder: async () => ({ decodeToSrgb, close }) })).rejects.toBe(fault);
    expect(decodeToSrgb).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
  });
});

describe('catalogue enlargement fallback', () => {
  afterEach(() => vi.restoreAllMocks());
  it.each([
    { edge: 1000, product: 590, expected: 'keep-size' },
    { edge: 1000, product: 300, expected: null },
    { edge: 320, product: 230, expected: 'smaller-frame' },
    { edge: 1000, product: 800, expected: null },
  ])('checks a $product px product on a $edge px source', async ({ edge, product, expected }) => {
    const data = new Uint8Array(edge * edge * 4).fill(255);
    const start = (edge - product) / 2;
    for (let y = start; y < start + product; y++) {
      for (let x = start; x < start + product; x++) data.set([70, 90, 110, 255], 4 * (y * edge + x));
    }
    const bytes = encodeRgba8Png({ width: edge, height: edge, data });
    const { definition: method } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS, name: 'Square studio', request: '', size: { width: 1000, height: 1000 }, margin: 0.075,
    });
    const input = { method, bytes };
    const strict = await prepareCatalogueMethod(input);
    if (product < 800) {
      expect(strict).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'] } });
    } else {
      expect(strict.status).toBe('checks-passed');
    }
    const run = vi.spyOn(runner, 'runLocalMethod');
    const result = await prepareCatalogueMethod({ ...input, allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(expected === null ? 1 : 2);
    if (expected === null) {
      expect(result).toEqual(strict);
      if (product === 300) expect(result.receipt).toHaveProperty('keepSizeEligible', false);
      return;
    }
    expect(result).toMatchObject({
      status: 'checks-passed',
      framingFallback: { kind: expected },
      candidate: { width: edge, height: edge },
    });
    if (result.status !== 'checks-passed') throw new Error('Missing fallback candidate.');
    if (expected === 'keep-size') {
      expect(strict.receipt).toHaveProperty('keepSizeEligible', true);
      expect(result.candidate.transform.scale).toBeLessThanOrEqual(1);
    } else {
      if (method.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
      const control = await prepareCatalogueMethod({
        bytes, method: { ...method, artifact: { ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width: edge, height: edge } } },
      });
      expect(result.candidate).toEqual(control.status === 'checks-passed' ? control.candidate : undefined);
      expect(result.receipt).toEqual(control.receipt);
    }
  }, REAL_RUN_TIMEOUT_MS);
});

describe('catalogue keep-size after a smaller frame', () => {
  afterEach(() => vi.restoreAllMocks());
  const squarePhoto = (edge: number, product: number) => {
    const data = new Uint8Array(edge * edge * 4).fill(255);
    const start = (edge - product) / 2;
    for (let y = start; y < start + product; y++) {
      for (let x = start; x < start + product; x++) data.set([70, 90, 110, 255], 4 * (y * edge + x));
    }
    return encodeRgba8Png({ width: edge, height: edge, data });
  };
  const look1200 = async () => {
    const { definition } = await handBuiltMethodVersion({
      ...HAND_BUILT_DEFAULTS, name: 'Square studio 1200', request: '', size: { width: 1200, height: 1200 }, margin: 0.075,
    });
    if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local Look.');
    return definition;
  };
  const isKeepSize = (method: unknown) => (method as { artifact?: { whenTooSmall?: string } }).artifact?.whenTooSmall === 'keep-size';
  type RunResult = Awaited<ReturnType<typeof runner.runLocalMethod>>;
  // Delegates every run to the real runner except the numbered call, so one stage's verdict can be replaced.
  const replaceRun = (callIndex: number, replace: (real: RunResult) => RunResult) => {
    const real = runner.runLocalMethod;
    let calls = 0;
    return vi.spyOn(runner, 'runLocalMethod').mockImplementation(async (...args) => {
      const result = await real(...args);
      return calls++ === callIndex ? replace(result) : result;
    });
  };

  it('writes a small product on a small photo at native scale on the smaller frame', async () => {
    const method = await look1200();
    const bytes = squarePhoto(1000, 590);
    const run = vi.spyOn(runner, 'runLocalMethod');
    const result = await prepareCatalogueMethod({ method, bytes, allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls.filter(([m]) => isKeepSize(m))).toHaveLength(1);
    expect(result).toMatchObject({
      status: 'checks-passed',
      framingFallback: { kind: 'keep-size', method: { artifact: { whenTooSmall: 'keep-size', targetProfile: { width: 1000, height: 1000 } } } },
      candidate: { width: 1000, height: 1000, transform: { scale: 1 } },
    });
    if (result.status !== 'checks-passed') throw new Error('Missing keep-size candidate.');
    vi.restoreAllMocks();
    const control = await prepareCatalogueMethod({ bytes, method: { ...method, artifact: {
      ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width: 1000, height: 1000 }, whenTooSmall: 'keep-size',
    } } });
    expect(result.candidate).toEqual(control.status === 'checks-passed' ? control.candidate : undefined);
    expect(result.receipt).toEqual(control.receipt);
  }, REAL_RUN_TIMEOUT_MS);

  it('leaves a run without --allow-smaller on the first verdict', async () => {
    const method = await look1200();
    const bytes = squarePhoto(1000, 590), original = bytes.slice();
    const run = vi.spyOn(runner, 'runLocalMethod');
    const result = await prepareCatalogueMethod({ method, bytes });
    expect(run).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: true } });
    expect(result).not.toHaveProperty('candidate');
    expect(result).not.toHaveProperty('framingFallback');
    expect(await prepareCatalogueMethod({ method, bytes, allowSmaller: false })).toEqual(result);
    expect(bytes).toEqual(original);
  }, REAL_RUN_TIMEOUT_MS);

  it.each([
    { name: 'a second failure', failures: ['source-enlargement-required', 'margin-text'], keepSizeEligible: true },
    { name: 'a different failure', failures: ['margin-text'], keepSizeEligible: true },
    { name: 'no keep-size eligibility', failures: ['source-enlargement-required'], keepSizeEligible: false },
  ])('keeps the smaller-frame verdict when the retry fails with $name', async ({ failures, keepSizeEligible }) => {
    const method = await look1200();
    const run = replaceRun(1, real => ({ status: 'needs-check', receipt: { ...real.receipt, failures, keepSizeEligible } }));
    const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(1000, 590), allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(2);
    const retry = await run.mock.results[1]!.value as RunResult;
    expect(result).toEqual({ status: 'needs-check', receipt: retry.receipt });
  }, REAL_RUN_TIMEOUT_MS);

  it('keeps the smaller-frame verdict for a product too small to keep at native scale', async () => {
    const method = await look1200();
    const run = vi.spyOn(runner, 'runLocalMethod');
    const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(1000, 300), allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls.filter(([m]) => isKeepSize(m))).toHaveLength(0);
    expect(result).toMatchObject({ status: 'needs-check', receipt: { failures: ['source-enlargement-required'], keepSizeEligible: false } });
    expect(result).not.toHaveProperty('framingFallback');
  }, REAL_RUN_TIMEOUT_MS);

  it('keeps the smaller-frame verdict when the keep-size attempt fails', async () => {
    const method = await look1200();
    const run = replaceRun(2, real => ({ status: 'needs-check', receipt: { ...real.receipt, failures: ['background-evenness: 9.0'] } }));
    const result = await prepareCatalogueMethod({ method, bytes: squarePhoto(1000, 590), allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(3);
    const retry = await run.mock.results[1]!.value as RunResult;
    expect(retry.receipt.failures).toEqual(['source-enlargement-required']);
    expect(result).toEqual({ status: 'needs-check', receipt: retry.receipt });
  }, REAL_RUN_TIMEOUT_MS);

  it.each([
    { edge: 1200, product: 1000, calls: 1, kind: undefined },
    { edge: 1000, product: 800, calls: 2, kind: 'smaller-frame' },
  ])('adds no run when the $edge px photo passes on pass $calls', async ({ edge, product, calls, kind }) => {
    const method = await look1200();
    const bytes = squarePhoto(edge, product);
    const run = vi.spyOn(runner, 'runLocalMethod');
    const result = await prepareCatalogueMethod({ method, bytes, allowSmaller: true });
    expect(run).toHaveBeenCalledTimes(calls);
    expect(result.status).toBe('checks-passed');
    expect(result.framingFallback?.kind).toBe(kind);
    vi.restoreAllMocks();
    const hits = memoStats.hits;
    const control = await prepareCatalogueMethod({ bytes, method: { ...method, artifact: {
      ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width: edge, height: edge },
    } } });
    // The control asks for the run the passing pass already made, so the memo must answer it.
    expect(memoStats.hits).toBe(hits + 1);
    if (result.status !== 'checks-passed' || control.status !== 'checks-passed') throw new Error('Missing candidate.');
    expect(result.candidate).toEqual(control.candidate);
    expect(result.receipt).toEqual(control.receipt);
  }, REAL_RUN_TIMEOUT_MS);
});
