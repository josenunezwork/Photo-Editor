// The app's side of a folder batch, over stand-in processes: what a batch may start, what reaches it, and how it stops.

import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { batchLineScript, batchProofRequest, createBatchCommand } from './command';
import { batchEnv, lineReader, startBatch, type BatchHostDeps, type BatchPage, type BatchProcess } from './host';
import type { BatchAsk, BatchPort } from './protocol';

class FakeProcess extends EventEmitter {
  readonly stderr = new EventEmitter();
  readonly told: { message: Record<string, unknown>; ports: BatchPort[] }[] = [];
  asked = 0;
  constructor(readonly program: string, readonly env: Readonly<Record<string, string>>, readonly pid: number) { super(); }
  postMessage(message: Record<string, unknown>, ports: BatchPort[] = []) { this.told.push({ message, ports }); }
  kill() { this.asked += 1; return true; }
  ask(message: BatchAsk) { this.emit('message', message); }
  exit(code: number) { this.stderr.emit('end'); this.emit('exit', code); }
}

const PROXY = { server: 'http://127.0.0.1:9', bypass: '' };
const settled = () => vi.advanceTimersByTimeAsync(0);
let started: FakeProcess[], endedNow: number[], page: { goto: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }, lines: string[];

function deps(): BatchHostDeps {
  return {
    start: (program, env) => { const made = new FakeProcess(program, env, started.length + 1); started.push(made); return made as unknown as BatchProcess; },
    openPage: () => Promise.resolve(page as unknown as BatchPage),
    channel: () => ({ port1: { end: 1 } as unknown as BatchPort, port2: { end: 2 } as unknown as BatchPort }),
    env: { HOME: '/Users/dev', PATH: '/usr/bin', GEMINI_API_KEY: 'secret', NODE_OPTIONS: '--inspect', GIMPSHOP_MODEL_CACHE: '/models' },
    endNow: pid => { endedNow.push(pid); },
    stopLimitMs: 50,
  };
}
const begin = () => startBatch({ input: '/photos', out: '/results', jobs: 2 }, deps(), line => lines.push(line));
const fork = (from: FakeProcess, id: number, program = 'methodWorker') => from.ask({ op: 'fork', id, program: program as 'methodWorker', args: ['--method-worker'], env: {} });

beforeEach(() => {
  vi.useFakeTimers();
  started = []; endedNow = []; lines = [];
  page = { goto: vi.fn().mockResolvedValue(undefined), run: vi.fn().mockResolvedValue(7), close: vi.fn() };
});
afterEach(() => { vi.useRealTimers(); });

describe('a batch in the app', () => {
  it('starts the release with its folders, and no key, paid flag or Node option', () => {
    begin();
    expect(started[0]!.program).toBe('releaseCli');
    expect(started[0]!.told[0]!.message).toEqual({ op: 'start', program: 'releaseCli', args: ['--in', '/photos', '--out', '/results', '--jobs', '2', '--concurrency', '2'] });
    expect(started[0]!.env).toEqual({ HOME: '/Users/dev', PATH: '/usr/bin', GIMPSHOP_MODEL_CACHE: '/models' });
    expect(batchEnv({ OPENAI_API_KEY: 'x', GIMPSHOP_LOCAL_OBJECT_MODEL: 'off' })).toEqual({});
  });

  it('gives a worker and its parent the two ends of one port, and passes on its end', async () => {
    begin();
    const release = started[0]!;
    fork(release, 4);
    const worker = started[1]!;
    expect(worker.program).toBe('methodWorker');
    expect(worker.told[0]!.ports).toEqual([{ end: 1 }]);
    expect(release.told.at(-1)).toEqual({ message: { op: 'forked', id: 4 }, ports: [{ end: 2 }] });
    worker.stderr.emit('data', Buffer.from('words'));
    worker.exit(3);
    await settled();
    expect(release.told.slice(-2).map(({ message }) => message.op)).toEqual(['worker-stderr', 'worker-exit']);
    expect(release.told.at(-1)!.message).toEqual({ op: 'worker-exit', id: 4, code: 3 });
  });

  it('starts no program that is not bundled', () => {
    begin();
    fork(started[0]!, 1, '../../anything');
    expect(started).toHaveLength(1);
    expect(started[0]!.told.at(-1)!.message).toEqual({ op: 'worker-exit', id: 1, code: 1 });
  });

  it('answers page calls, and closes the page when the process that opened it ends', async () => {
    begin();
    const release = started[0]!;
    fork(release, 1, 'batchPhotoWorker');
    const worker = started[1]!;
    worker.ask({ op: 'page-open', id: 1, call: 1, proxy: PROXY });
    worker.ask({ op: 'page-run', id: 1, call: 2, script: '1' });
    worker.ask({ op: 'page-run', id: 9, call: 3, script: '1' });
    await settled();
    expect(worker.told.slice(1).map(({ message }) => message)).toEqual(expect.arrayContaining([
      { op: 'answer', call: 1, value: undefined }, { op: 'answer', call: 2, value: 7 }, { op: 'answer', call: 3, error: 'This page is closed.' }]));
    expect(page.close).not.toHaveBeenCalled();
    worker.exit(0);
    await settled();
    expect(page.close).toHaveBeenCalledOnce();
  });

  it('ends with the exit code the release chose, once everything is gone', async () => {
    const run = begin();
    const done = vi.fn();
    void run.ended.then(done);
    fork(started[0]!, 1);
    started[1]!.ask({ op: 'finished', exitCode: 0 });
    started[0]!.ask({ op: 'finished', exitCode: 2 });
    expect(started[0]!.asked).toBe(1);
    started[0]!.exit(15);
    await settled();
    expect(done).not.toHaveBeenCalled();
    started[1]!.exit(0);
    await settled();
    expect(done).toHaveBeenCalledWith({ exitCode: 2, stopped: false });
  });

  it('stops the release first, starts nothing more, and ends what is still there after the limit', async () => {
    const run = begin();
    const [release] = started as [FakeProcess];
    fork(release, 1);
    fork(release, 2);
    void run.stop();
    expect([release.asked, started[1]!.asked]).toEqual([1, 0]);
    fork(release, 3);
    release.ask({ op: 'page-open', id: 1, call: 1, proxy: PROXY });
    await settled();
    expect(started).toHaveLength(3);
    expect(release.told.at(-1)!.message).toEqual({ op: 'answer', call: 1, error: 'The batch is stopping.' });
    release.exit(15);
    started[1]!.exit(0);
    await vi.advanceTimersByTimeAsync(50);
    expect(endedNow).toEqual([3]);
    started[2]!.exit(9);
    await settled();
    await expect(run.ended).resolves.toEqual({ exitCode: null, stopped: true });
  });

  it('keeps a line whole over chunks, and the last one without an end', () => {
    const bytes = Buffer.from('Méthod [1/2]\n\nlast');
    const reader = lineReader(line => lines.push(line));
    for (const byte of bytes) reader.read(Uint8Array.of(byte));
    reader.end();
    expect(lines).toEqual(['Méthod [1/2]', 'last']);
  });
});

describe('the developer command', () => {
  it('shows each line in the window, runs one batch at a time, and puts the title back', async () => {
    const window = { isDestroyed: () => false, setTitle: vi.fn(), webContents: { executeJavaScript: vi.fn().mockResolvedValue(true) } };
    const command = createBatchCommand({ host: deps, window: () => window, title: 'GIMPshop' });
    const end = command.run({ input: '/photos', out: '/results' });
    await expect(command.run({ input: '/a', out: '/b' })).rejects.toThrow('already working');
    started[0]!.stderr.emit('data', Buffer.from('Method [1/1] written "a.jpg"\n'));
    expect(window.setTitle).toHaveBeenLastCalledWith('Method [1/1] written "a.jpg" — GIMPshop');
    started[0]!.ask({ op: 'finished', exitCode: 0 });
    started[0]!.exit(15);
    await expect(end).resolves.toEqual({ exitCode: 0, stopped: false, lines: 1, shown: 1 });
    expect(window.setTitle).toHaveBeenLastCalledWith('GIMPshop');
    expect(command.running()).toBe(false);
  });

  it('carries a line to the page as data, whatever is in it', () => {
    const seen: unknown[] = [], line = `"}); alert('x') </script>\\`;
    const run = new Function('window', 'CustomEvent', batchLineScript(line));
    run({ dispatchEvent: (event: { detail: unknown }) => seen.push(event.detail) }, class { detail: unknown; constructor(_type: string, init: { detail: unknown }) { this.detail = init.detail; } });
    expect(seen).toEqual([line]);
  });

  it('reads only whole paths from the command line', () => {
    expect(batchProofRequest(['--smoke'])).toBeNull();
    expect(batchProofRequest(['--batch-proof', '/in', '/out', '--batch-stop-after', '3'])).toEqual({ input: '/in', out: '/out', jobs: 2, stopAfterMs: 3000 });
    expect(() => batchProofRequest(['--batch-proof', 'in', '/out'])).toThrow('whole paths');
  });
});
