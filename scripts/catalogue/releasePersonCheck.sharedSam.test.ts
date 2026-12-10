import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { METHOD_SAM_VERSION, type MethodSamRequest, type MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { runReleasePersonCheck, samSeesPersonOrAnimal, serveReleasePersonWorker, type ReleasePersonReader,
  type ReleasePersonReading, type ReleasePersonWorkerChannel, type WorkerMessage, type WorkerRequest } from './releasePersonCheck';

const WIDTH = 8, HEIGHT = 8;
/** A photo's pixels, distinct per photo so SAM 3.1 sees a different source each time. */
const frame = (source: string) => {
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let index = 0; index < rgba.length; index++) rgba[index] = (index * 7 + source.charCodeAt(0) * 13) & 255;
  return { width: WIDTH, height: HEIGHT, rgba };
};

/**
 * A fake SAM 3.1: photos starting "p" show a person, "a" an animal, anything else neither; "x" fails. Answers one
 * request at a time (as the runner does) and counts what it served.
 */
function fakeSam(options: { fail?: boolean; hold?: (request: MethodSamRequest) => Promise<void> } = {}) {
  const state = { requests: 0, active: 0, maxActive: 0, aborted: 0, nouns: [] as string[] };
  const masks = new Map<string, string>();
  const port: MethodSamPort = {
    async segment(request, signal) {
      state.requests++; state.active++; state.maxActive = Math.max(state.maxActive, state.active);
      signal.addEventListener('abort', () => { state.aborted++; }, { once: true });
      try {
        await options.hold?.(request);
        await new Promise(resolve => setTimeout(resolve, 2));
        if (signal.aborted) throw new Error('sam31-cancelled');
        if (options.fail) throw new Error('sam31-runner-failed');
        const kind = masks.get(request.source.sha256) ?? '';
        const text = request.mode === 'text' ? request.text : '';
        state.nouns.push(text);
        const sees = (kind === 'p' && text === 'person') || (kind === 'a' && text === 'animal');
        if (kind === 'x') throw new Error('sam31-runner-failed');
        const size = request.source.width * request.source.height;
        const response: MethodSamResponse = { version: METHOD_SAM_VERSION, requestId: request.requestId,
          masks: sees ? [{ alpha8Base64: bytesToBase64(new Uint8Array(size).fill(255)), score: 0.99 }] : [] } as unknown as MethodSamResponse;
        return response;
      } finally { state.active--; }
    },
  };
  return { port, state, masks };
}

/** A fake photo reader: SAM 3.1 asked on the photo's own pixels, as `readReleasePerson` does for a mask on the product. */
function samReader(segmenter: MethodSamPort | undefined, counts: { opens: number; ownSam: number }): ReleasePersonReader {
  counts.opens++;
  if (!segmenter) counts.ownSam++;
  return {
    async read(source) {
      if (!segmenter) return { verdict: 'person', personShare: 0.5 };
      const samSeesPerson = await samSeesPersonOrAnimal(segmenter, frame(source));
      return { verdict: samSeesPerson === false ? 'set-aside' : 'person', personShare: 0.5, samSeesPerson };
    },
    async close() {},
  };
}

/** An in-process worker: a parent end (a ChildProcess stand-in) wired to `serveReleasePersonWorker` on the other end. */
function inProcessWorkers(open: (segmenter?: MethodSamPort) => ReleasePersonReader) {
  const children: { parent: EventEmitter & { connected: boolean }; kill(): void }[] = [];
  const fork = (): ChildProcess => {
    const parent = Object.assign(new EventEmitter(), { connected: true, pid: 1000 + children.length }) as EventEmitter & { connected: boolean; pid: number };
    const worker = Object.assign(new EventEmitter(), { connected: true });
    const kill = () => {
      if (!parent.connected) return;
      parent.connected = worker.connected = false;
      parent.emit('disconnect'); parent.emit('exit', 1);
    };
    Object.assign(parent, {
      send(message: WorkerRequest, callback?: (error: Error | null) => void) {
        setImmediate(() => { if (worker.connected) worker.emit('message', message); callback?.(null); });
        return true;
      },
      disconnect: kill,
    });
    const channel: ReleasePersonWorkerChannel = {
      get connected() { return worker.connected; },
      send(message: WorkerMessage, callback?: (error: Error | null) => void) {
        setImmediate(() => { if (parent.connected) parent.emit('message', message); callback?.(null); });
        return true;
      },
      disconnect: kill,
      on: (event, listener) => worker.on(event, listener),
    };
    serveReleasePersonWorker(channel, (_input, _method, segmenter) => open(segmenter));
    children.push({ parent, kill });
    return parent as unknown as ChildProcess;
  };
  return { fork, children };
}

const sources = ['p1.jpg', 'c2.jpg', 'a3.jpg', 'c4.jpg', 'p5.jpg', 'c6.jpg', 'p7.jpg', 'c8.jpg'];

/** Registers each photo's digest with the fake SAM so it answers by the photo's first letter. */
async function teach(sam: ReturnType<typeof fakeSam>, names: readonly string[]) {
  const { downscaleForSam } = await import('@/lib/segmentation/localSamRaster');
  const { sha256Bytes } = await import('@/lib/automation/core/digest');
  for (const name of names) sam.masks.set(await sha256Bytes(downscaleForSam(frame(name)).raster.rgba), name[0]!);
}

describe('release person check: one shared SAM 3.1 child across workers', () => {
  it('asks the parent\'s one SAM 3.1 port from every worker and reads each photo as a direct port does', async () => {
    const sam = fakeSam();
    await teach(sam, sources);
    let supportOpens = 0, supportCloses = 0;
    const counts = { opens: 0, ownSam: 0 };
    const workers = inProcessWorkers(segmenter => samReader(segmenter, counts));
    const shared = await runReleasePersonCheck('/in', null, sources, 4, {
      workers: 4, fork: workers.fork,
      openSupport: async () => { supportOpens++; return { support: { segmenter: sam.port }, close: async () => { supportCloses++; } }; },
    });
    // One support (one SAM 3.1 child) for the whole run, closed at the end; four workers, none with SAM of its own.
    expect({ supportOpens, supportCloses, opens: counts.opens, ownSam: counts.ownSam }).toEqual({ supportOpens: 1, supportCloses: 1, opens: 4, ownSam: 0 });
    // Every photo asked the shared port (person, then animal when no person), one request at a time.
    expect(sam.state.maxActive).toBe(1);
    expect(sam.state.requests).toBe(sources.filter(name => name[0] !== 'p').length * 2 + sources.filter(name => name[0] === 'p').length);
    // The readings equal a direct port's, photo by photo.
    const direct = fakeSam();
    await teach(direct, sources);
    const expected = new Map<string, ReleasePersonReading>();
    for (const source of sources) expected.set(source, await samReader(direct.port, { opens: 0, ownSam: 0 }).read(source));
    expect([...shared.entries()]).toEqual([...expected.entries()]);
    expect(shared.get('p1.jpg')).toMatchObject({ verdict: 'person', samSeesPerson: true });
    expect(shared.get('a3.jpg')).toMatchObject({ verdict: 'person', samSeesPerson: true });
    expect(shared.get('c2.jpg')).toMatchObject({ verdict: 'set-aside', samSeesPerson: false });
  });

  it('answers "cannot say" (null), never a crash, when the parent\'s SAM 3.1 child fails', async () => {
    const sam = fakeSam({ fail: true });
    const counts = { opens: 0, ownSam: 0 };
    const workers = inProcessWorkers(segmenter => samReader(segmenter, counts));
    const readings = await runReleasePersonCheck('/in', null, sources, 4, {
      workers: 4, fork: workers.fork, openSupport: async () => ({ support: { segmenter: sam.port }, close: async () => {} }),
    });
    expect(sam.state.requests).toBeGreaterThanOrEqual(sources.length);
    for (const source of sources) expect(readings.get(source)).toEqual({ verdict: 'person', personShare: 0.5, samSeesPerson: null });
  });

  it('reads as before (each worker its own support) when no SAM 3.1 is installed or the support cannot open', async () => {
    for (const openSupport of [async () => ({ support: {}, close: async () => {} }), async () => { throw new Error('settings unreadable'); }]) {
      const counts = { opens: 0, ownSam: 0 };
      const workers = inProcessWorkers(segmenter => samReader(segmenter, counts));
      const readings = await runReleasePersonCheck('/in', null, sources, 4, { workers: 4, fork: workers.fork, openSupport });
      expect(counts).toEqual({ opens: 4, ownSam: 4 });
      expect([...readings.values()].every(reading => reading.verdict === 'person')).toBe(true);
    }
  });

  it('drops a dead worker\'s queued SAM 3.1 request so the other workers keep their turn', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    const sam = fakeSam({ hold: async () => { if (first) { first = false; await gate; } } });
    await teach(sam, sources);
    const counts = { opens: 0, ownSam: 0 };
    const workers = inProcessWorkers(segmenter => samReader(segmenter, counts));
    const run = runReleasePersonCheck('/in', null, sources.slice(0, 4), 4, {
      workers: 4, fork: workers.fork, openSupport: async () => ({ support: { segmenter: sam.port }, close: async () => {} }),
    });
    // Wait until all four workers have a request at the parent: one running (held), three queued.
    while (workers.children.length < 4) await new Promise(resolve => setTimeout(resolve, 1));
    await new Promise(resolve => setTimeout(resolve, 20));
    workers.children[3]!.kill();
    release();
    const readings = await run;
    expect(readings.get(sources[3]!)).toEqual({ verdict: 'unavailable', error: 'person-check-worker-exited' });
    for (const source of sources.slice(0, 3)) expect(readings.get(source)?.samSeesPerson).not.toBeNull();
    // The dead worker's request never reached SAM 3.1: it left the queue when its worker went.
    expect(sam.state.requests).toBe(sources.slice(0, 3).filter(name => name[0] !== 'p').length * 2 + sources.slice(0, 3).filter(name => name[0] === 'p').length);
  });
});
