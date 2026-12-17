// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isModelStartFailure } from '@/lib/segmentation/modelStart';
import { loadWasmOnce, startWorkerScript } from './createLiteRtWorker';

/** A worker's global scope as the start code sees it. */
function workerScope() {
  const posted: unknown[] = [];
  const scope = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage: (message: unknown) => { posted.push(message); }, close: vi.fn() };
  return { scope, posted, send: (data: unknown) => scope.onmessage!({ data } as MessageEvent) };
}

/** How each failed load reaches a worker's `import()` in Chromium. */
const LOAD_FAILURES = {
  offline: new TypeError('Failed to fetch dynamically imported module: http://localhost/worker-lazy/subjectCutout.worker-x.js'),
  'a 404': new TypeError('Failed to fetch dynamically imported module: http://localhost/worker-lazy/subjectCutout.worker-x.js'),
  'a damaged file': new SyntaxError('Unexpected token \'<\''),
};

describe('the worker start code', () => {
  it('holds messages until the script loads, says it is ready, then hands them on in order', async () => {
    const { scope, posted, send } = workerScope();
    let loaded!: () => void;
    startWorkerScript(scope, () => new Promise<void>(resolve => { loaded = () => { scope.onmessage = handle; resolve(); }; }));
    const handle = vi.fn();
    send(1); send(2);
    loaded(); await Promise.resolve(); await Promise.resolve();
    expect(posted).toEqual([{ liteRtStart: 'ready' }]);
    expect(handle.mock.calls.map(([event]) => (event as MessageEvent).data)).toEqual([1, 2]);
  });

  for (const [name, error] of Object.entries(LOAD_FAILURES)) {
    it(`reports a script that could not load (${name}) and closes, instead of holding requests forever`, async () => {
      const { scope, posted, send } = workerScope();
      startWorkerScript(scope, () => Promise.reject(error));
      send({ id: 1 });
      await Promise.resolve(); await Promise.resolve();
      expect(posted).toEqual([{ liteRtStart: 'failed', reason: error.message }]);
      expect(scope.close).toHaveBeenCalledOnce();
    });
  }

  it('runs from its own source text, as the worker runs it, naming nothing from this module', async () => {
    const { scope, posted } = workerScope();
    new Function('self', 'load', `(${startWorkerScript.toString()})(self, load);`)(scope, () => Promise.reject(new TypeError('offline')));
    await Promise.resolve(); await Promise.resolve();
    expect(posted).toEqual([{ liteRtStart: 'failed', reason: 'offline' }]);
  });
});

let workers: FakeWorker[], scripts: string[];
class FakeWorker extends EventTarget {
  terminated = 0;
  constructor() { super(); workers.push(this); }
  set onmessage(handler: (event: Event) => void) { this.addEventListener('message', handler); }
  terminate() { this.terminated++; }
}
const page = async () => { vi.resetModules(); return (await import('./createLiteRtWorker')).createLiteRtWorker; };
const say = (worker: Worker, data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));

describe('the page end of a start', () => {
  beforeEach(() => {
    workers = []; scripts = [];
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('Blob', class { constructor(parts: string[]) { scripts.push(parts.join('')); } });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => undefined;
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('starts the worker with the start code, marked for a timed runtime load', async () => {
    (await page())('/w.js');
    expect(scripts[0]).toContain('self.gimpshopLiteRtStart = true;');
    expect(scripts[0]).toContain(startWorkerScript.name);
  });

  it('ends a start the worker reports as failed with an error that says so, and stops the worker', async () => {
    const worker = (await page())('/w.js'), errors: string[] = [], heard = vi.fn();
    worker.onmessage = heard;
    worker.addEventListener('error', event => errors.push((event as ErrorEvent).message));
    say(worker, { liteRtStart: 'failed', reason: 'Failed to fetch dynamically imported module' });
    expect(errors).toHaveLength(1);
    expect(isModelStartFailure(errors[0])).toBe(true);
    expect(errors[0]).toContain('(failed): Failed to fetch dynamically imported module');
    expect((worker as unknown as FakeWorker).terminated).toBe(1);
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600_000);
    expect(errors).toHaveLength(1);
  });

  it('times out a script that says nothing for a minute', async () => {
    const worker = (await page())('/w.js'), errors: string[] = [];
    worker.addEventListener('error', event => errors.push((event as ErrorEvent).message));
    vi.advanceTimersByTime(59_000);
    expect(errors).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/\(timed-out\): The model worker did not load in time/);
    expect((worker as unknown as FakeWorker).terminated).toBe(1);
  });

  it('times the runtime load from when it starts, and stops timing when it is over', async () => {
    const worker = (await page())('/w.js'), errors: string[] = [];
    worker.addEventListener('error', event => errors.push((event as ErrorEvent).message));
    say(worker, { liteRtStart: 'ready' });
    vi.advanceTimersByTime(600_000);
    say(worker, { liteRtStart: 'loading' });
    vi.advanceTimersByTime(30_000);
    say(worker, { liteRtStart: 'loaded' });
    vi.advanceTimersByTime(600_000);
    expect(errors).toEqual([]);
    say(worker, { liteRtStart: 'loading' });
    vi.advanceTimersByTime(60_000);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/\(timed-out\): The model runtime did not load in time/);
  });

  it('stops timing a worker its owner ended', async () => {
    const worker = (await page())('/w.js'), failed = vi.fn();
    worker.addEventListener('error', failed);
    worker.terminate();
    vi.advanceTimersByTime(600_000);
    expect(failed).not.toHaveBeenCalled();
  });
});

describe('a runtime load', () => {
  const blocked = () => {
    let calls = 0;
    const module = { loadLiteRt: vi.fn(async () => {
      if (++calls === 1) throw new WebAssembly.CompileError('WebAssembly.instantiate(): Refused to compile or instantiate WebAssembly module');
    }) };
    return module;
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('rejects a blocked WebAssembly as a model-start failure, and loads again on the next call', async () => {
    const module = blocked();
    await expect(loadWasmOnce(module, 'http://localhost/litert-wasm/')).rejects.toSatisfy(isModelStartFailure);
    await expect(loadWasmOnce(module, 'http://localhost/litert-wasm/')).resolves.toBeUndefined();
    expect(module.loadLiteRt).toHaveBeenCalledTimes(2);
  });

  it('tells the page when a load starts and when it is over, failed or not, inside a started worker', async () => {
    const posted: unknown[] = [];
    vi.stubGlobal('gimpshopLiteRtStart', true);
    vi.stubGlobal('postMessage', (message: unknown) => { posted.push(message); });
    const module = blocked();
    await loadWasmOnce(module, 'http://localhost/a/').catch(() => undefined);
    await loadWasmOnce(module, 'http://localhost/a/');
    await Promise.resolve();
    expect(posted).toEqual([{ liteRtStart: 'loading' }, { liteRtStart: 'loaded' }, { liteRtStart: 'loading' }, { liteRtStart: 'loaded' }]);
  });
});
