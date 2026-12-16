import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileForCpu, liteRtThreadCount, loadWasmOnce } from './createLiteRtWorker';

const WASM = 'https://app.test/litert-wasm/';
type Scope = typeof globalThis & { Module?: Record<string, unknown>; ModuleFactory?: unknown; gimpshopLiteRtThreads?: boolean };
const scope = globalThis as Scope;
let pool: FakeWorker[];
let states: unknown[];
let cores: number;

class FakeWorker extends EventTarget {
  terminated = false;
  constructor(readonly url: string | URL, readonly options?: WorkerOptions) { super(); pool.push(this); }
  terminate() { this.terminated = true; }
}

/** `@litertjs/core` as it loads: the script sets the global factory, which starts a worker for each core it sees. */
function liteRt(threadedFactory: () => Promise<unknown>) {
  const loads: { threads: boolean; script: unknown; wasm: string }[] = [];
  const compiled: (number | undefined)[] = [];
  const module = {
    loadLiteRt: async (_path: string, options?: { threads?: boolean }) => {
      const threads = options?.threads ?? false;
      loads.push({ threads, script: scope.Module?.mainScriptUrlOrBlob, wasm: (scope.Module?.locateFile as (path: string) => string)('a.wasm') });
      scope.ModuleFactory = async () => {
        for (let i = 0; threads && i < navigator.hardwareConcurrency; i++) new Worker('pool.js', { name: 'em-pthread' });
        return threads ? threadedFactory() : {};
      };
      await (scope.ModuleFactory as (options: unknown) => Promise<unknown>)(scope.Module);
      scope.ModuleFactory = scope.Module = undefined;
    },
    loadAndCompile: vi.fn(async (_bytes: Uint8Array, options: { cpuOptions?: { numThreads: number } }) => {
      compiled.push(options.cpuOptions?.numThreads);
      return { run: vi.fn(async (input: string) => `ran ${input}`), delete: vi.fn() };
    }),
  };
  return { module, loads, compiled };
}

beforeEach(() => {
  pool = []; states = []; cores = 12;
  vi.stubGlobal('Worker', FakeWorker);
  // On the prototype, as in a browser, so deleting an override brings the real count back.
  vi.stubGlobal('navigator', Object.create({ get hardwareConcurrency() { return cores; } }));
  vi.stubGlobal('crossOriginIsolated', true);
  vi.stubGlobal('postMessage', (message: { liteRtThreads: unknown }) => states.push(message.liteRtThreads));
  scope.gimpshopLiteRtThreads = true;
  vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  delete scope.gimpshopLiteRtThreads; delete scope.Module; delete scope.ModuleFactory;
});

describe('how many threads a model gets', () => {
  it('leaves at least half the cores, stops at four, and uses one where memory is low', () => {
    const at = (hardwareConcurrency?: number, deviceMemory?: number) => liteRtThreadCount({ hardwareConcurrency, deviceMemory });
    expect([1, 2, 3, 4, 6, 8, 30].map(count => at(count))).toEqual([1, 1, 1, 2, 3, 4, 4]);
    expect([0.5, 2, 4].map(memory => at(16, memory))).toEqual([1, 1, 1]);
    expect(at(16, 8)).toBe(4);
    expect(at()).toBe(1);
  });
});

describe('starting the threaded build', () => {
  it('starts as many threads as it will use, from the runtime’s own address', async () => {
    const lite = liteRt(async () => ({}));
    await loadWasmOnce(lite.module, WASM);
    expect(lite.loads).toEqual([{ threads: true, script: `${WASM}litert_wasm_threaded_internal.js`, wasm: `${WASM}a.wasm` }]);
    expect(pool).toHaveLength(4);
    // A model that does not ask for threads is given the core count, which now says one.
    expect(navigator.hardwareConcurrency).toBe(1);
    expect(() => new Worker('pool.js', { name: 'em-pthread' })).toThrow('more threads');
    expect(() => new Worker('other.js')).not.toThrow();
    expect(states).toEqual(['busy', 'idle']);
  });

  it.each<[string, () => void]>([
    ['the page is not isolated', () => vi.stubGlobal('crossOriginIsolated', false)],
    ['the page did not ask for threads', () => { delete scope.gimpshopLiteRtThreads; }],
    ['there are too few cores', () => { cores = 2; }],
  ])('uses the one-thread build when %s', async (_why, arrange) => {
    arrange();
    const lite = liteRt(async () => ({}));
    await loadWasmOnce(lite.module, WASM);
    await compileForCpu(lite.module as never, new Uint8Array(1));
    expect(lite.loads).toEqual([{ threads: false, script: undefined, wasm: `${WASM}a.wasm` }]);
    expect(lite.compiled).toEqual([undefined]);
    expect([pool, states]).toEqual([[], []]);
  });

  async function expectOneThread(lite: ReturnType<typeof liteRt>, loading: Promise<void>) {
    await loading;
    expect(lite.loads.map(load => load.threads)).toEqual([true, false]);
    expect(lite.loads[1]!.script).toBeUndefined();
    expect(pool.slice(0, 4).every(worker => worker.terminated)).toBe(true);
    expect([navigator.hardwareConcurrency, scope.Worker]).toEqual([12, FakeWorker]);
    await compileForCpu(lite.module as never, new Uint8Array(1));
    expect(lite.compiled).toEqual([undefined]);
    expect(states).toEqual(['busy', 'idle']);
  }

  it('falls back to one thread when the threads never start', async () => {
    vi.useFakeTimers();
    const lite = liteRt(() => new Promise(() => undefined));
    const loading = loadWasmOnce(lite.module, WASM);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(lite.loads).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expectOneThread(lite, loading);
  });

  it('falls back at once when a thread’s script is refused, without an error reaching the page', async () => {
    const lite = liteRt(() => new Promise(() => undefined));
    const loading = loadWasmOnce(lite.module, WASM);
    const refused = new Event('error', { cancelable: true });
    pool[1]!.dispatchEvent(refused);
    expect(refused.defaultPrevented).toBe(true);
    await expectOneThread(lite, loading);
  });

  it('falls back when the threaded files are missing', async () => {
    const lite = liteRt(async () => { throw new Error('404'); });
    await expectOneThread(lite, loadWasmOnce(lite.module, WASM));
  });
});

describe('running a model on threads', () => {
  it('gives the pool to one model at a time and takes it back after its threads have returned', async () => {
    vi.useFakeTimers();
    const lite = liteRt(async () => ({}));
    await loadWasmOnce(lite.module, WASM);
    const compile = () => compileForCpu(lite.module as never, new Uint8Array(1));
    const first = await compile();
    await compile();
    expect(await first.run('photo' as never)).toBe('ran photo');
    first.delete();
    await compile();
    await vi.advanceTimersByTimeAsync(1_000);
    await compile();
    expect(lite.compiled).toEqual([4, undefined, undefined, 4]);
  });

  it('compiles on one thread when the threaded compile fails', async () => {
    const lite = liteRt(async () => ({}));
    await loadWasmOnce(lite.module, WASM);
    lite.module.loadAndCompile.mockRejectedValueOnce(new Error('no memory'));
    await compileForCpu(lite.module as never, new Uint8Array(1));
    expect(lite.compiled).toEqual([undefined]);
  });

  it('tells the page when a run fails on threads, so the next worker uses one', async () => {
    const lite = liteRt(async () => ({}));
    await loadWasmOnce(lite.module, WASM);
    const broken = { run: async () => { throw new Error('broken'); }, delete: () => undefined };
    lite.module.loadAndCompile.mockResolvedValueOnce(broken as never);
    const model = await compileForCpu(lite.module as never, new Uint8Array(1));
    await expect(model.run('photo' as never)).rejects.toThrow('broken');
    expect(states.slice(-2)).toEqual(['idle', 'failed']);
  });
});
