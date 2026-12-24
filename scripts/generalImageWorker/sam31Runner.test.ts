import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const streamed: string[] = [];
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, createReadStream: ((path: string, ...rest: unknown[]) => { streamed.push(String(path)); return (actual.createReadStream as (...args: unknown[]) => unknown)(path, ...rest); }) as typeof actual.createReadStream };
});

import { SAM31_CHECKPOINT_SHA256, SAM31_MAX_RESPONSE_BYTES, SAM31_MAX_TEXT_CANDIDATES, SAM31_MAX_WIRE_BYTES, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request } from '@/lib/segmentation/sam31Protocol';
import { withWorkerRequestReceipt, WorkerRequestJournal } from './requestReceipt';
import { LineBuffer } from './lineBuffer';
import { Sam31Runner, type Sam31Spawn } from './sam31Runner';
import { SamCleanupUncertainError } from './samCleanup';
afterEach(() => vi.useRealTimers());
interface FakeChild extends EventEmitter { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; killed: boolean; kill(signal?: NodeJS.Signals): boolean }
function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild; child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.killed = false; child.kill = () => { child.killed = true; return true; };
  return child;
}
function fixture() {
  const child = fakeChild();
  const spawn = vi.fn<Sam31Spawn>(() => child as never); const runner = new Sam31Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime: async () => undefined }); return { child, spawn, runner };
}
function ready(child: FakeChild): void { child.stdout.write(JSON.stringify({ kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] }) + '\n'); }
function request(mode: 'interactive' | 'text' = 'interactive'): Sam31Request {
  const rgba = Buffer.from([0, 0, 0, 255]); const source = { width: 1, height: 1, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
  return mode === 'interactive' ? { version: SAM31_VERSION, requestId: 'sam31_1', source, mode, prompts: { foreground: [[.5, .5]], background: [], box: null } } : { version: SAM31_VERSION, requestId: 'sam31_1', source, mode, text: 'truck' };
}
function response(input: Sam31Request) { return { version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width: 1, height: 1, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks: [{ alpha8Base64: '/w==', score: .7, scoreKind: input.mode === 'text' ? 'detector-confidence' : 'predicted-iou' }], detectedCount: 1, hasMore: false, elapsedMs: { encode: 1, decode: 1 } }; }
async function turn(): Promise<void> { await new Promise(resolve => setTimeout(resolve, 0)); }

function supervisedFixture() {
  const sent: string[] = [];
  const dispatches = new EventEmitter();
  const spawn = vi.fn<Sam31Spawn>(() => {
    const child = fakeChild();
    child.kill = () => {
      child.killed = true;
      queueMicrotask(() => child.emit('close', null));
      return true;
    };
    child.stdin.on('data', (chunk: Buffer) => {
      const input = JSON.parse(chunk.toString()) as Sam31Request;
      sent.push(input.requestId);
      if (input.requestId === 'abort') {
        dispatches.emit('in-flight');
        // The warm child finishes the cancelled request; its reply is stale and must be discarded.
        setTimeout(() => child.stdout.write(JSON.stringify(response(input)) + '\n'), 10);
        return;
      }
      queueMicrotask(() => {
        if (input.requestId === 'crash') child.emit('close', 1);
        else child.stdout.write(JSON.stringify(response(input)) + '\n');
      });
    });
    queueMicrotask(() => ready(child));
    return child as never;
  });
  const runner = new Sam31Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime: async () => undefined });
  return { runner, spawn, sent, dispatches };
}

async function stopSharedRequest(runner: Sam31Runner, dispatches: EventEmitter, shutdownSignal: AbortSignal): Promise<void> {
  const task = new AbortController();
  const dispatched = once(dispatches, 'in-flight');
  const pending = runner.segmentShared({ ...request(), requestId: 'abort' }, task.signal, shutdownSignal);
  await Promise.race([dispatched, pending]);
  task.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
}

describe('SAM 3.1 native runner lifecycle', () => {
  it('serves each of five normal requests after five in-flight Stops', async () => {
    const { runner, sent, dispatches, spawn } = supervisedFixture();
    const shutdown = new AbortController().signal;
    const input = request();
    try {
      for (let cycle = 0; cycle < 5; cycle++) {
        await stopSharedRequest(runner, dispatches, shutdown);
        await expect(runner.segmentShared(input, shutdown, shutdown)).resolves.toEqual(response(input));
      }
      expect(sent).toEqual(Array.from({ length: 5 }, () => ['abort', input.requestId]).flat());
      expect(spawn).toHaveBeenCalledTimes(1);
    } finally {
      await runner.close();
    }
  });

  it('replaces a SIGKILLed IPC child on the next request', async () => {
    const input = request();
    const hello = { kind: 'ready', version: SAM31_VERSION, modelId: SAM31_MODEL_ID,
      checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', capabilities: ['interactive', 'text'] };
    const program = `
      console.log(JSON.stringify(${JSON.stringify(hello)}));
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const request = JSON.parse(line);
        if (request.requestId === 'victim') process.kill(process.pid, 'SIGKILL');
        else console.log(JSON.stringify(${JSON.stringify(response(input))}));
      });
    `;
    const children: number[] = [];
    const runner = new Sam31Runner({
      python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code',
      verifyRuntime: async () => undefined,
      spawn: () => spawn(process.execPath, ['-e', program]),
      onChildStarted: pid => children.push(pid),
    });
    try {
      const signal = new AbortController().signal;
      await expect(runner.segment({ ...input, requestId: 'victim' }, signal)).rejects.toThrow('sam31-child-closed');
      expect(() => process.kill(children[0]!, 0)).toThrow(/ESRCH/);
      await expect(runner.segment(input, signal)).resolves.toMatchObject({ requestId: input.requestId });
      expect(children).toHaveLength(2);
    } finally {
      await runner.close();
    }
  });
  it('prewarms one exact photo and reuses its encoding without creating another child request', async () => {
    const { runner, child } = fixture();
    const warming = runner.warmup(new AbortController().signal); await turn(); ready(child); await warming;
    const sent: Sam31Request[] = [];
    child.stdin.on('data', (chunk: Buffer) => { sent.push(JSON.parse(chunk.toString()) as Sam31Request); });
    const caller = new AbortController();
    const first = runner.prewarmPhoto(request().source, caller.signal); await turn();
    caller.abort(); expect(child.killed).toBe(false);
    child.stdout.write(JSON.stringify(response(sent[0]!)) + '\n'); await first;
    await runner.prewarmPhoto(request().source, new AbortController().signal);
    expect(sent).toHaveLength(1);
    await expect(runner.prewarmPhoto(request().source, caller.signal)).rejects.toThrow();
    const next = { ...request().source, rgbaBase64: 'AQID/w==', sha256: createHash('sha256').update(Buffer.from('AQID/w==', 'base64')).digest('hex') };
    const second = runner.prewarmPhoto(next, new AbortController().signal); await turn();
    expect(sent).toHaveLength(2);
    child.stdout.write(JSON.stringify(response(sent[1]!)) + '\n'); await second;
    const close = runner.close(); child.emit('close', null); await close;
    await expect(runner.prewarmPhoto(next, new AbortController().signal)).rejects.toThrow('sam31-unavailable');
  });
  it('lets worker shutdown interrupt photo preparation', async () => {
    const { runner, child } = fixture();
    const warming = runner.warmup(new AbortController().signal); await turn(); ready(child); await warming;
    const shutdown = new AbortController();
    const pending = runner.prewarmPhoto(request().source, new AbortController().signal, shutdown.signal);
    const refused = expect(pending).rejects.toThrow('sam31-cancelled');
    await turn(); shutdown.abort(); await turn(); expect(child.killed).toBe(false);
    await refused; const closing = runner.close(); await turn(); expect(child.killed).toBe(true); child.emit('close', null); await closing;
  });
  it('refuses a changed digest or pre-cancelled photo before native startup', async () => {
    const { runner, spawn } = fixture(); const caller = new AbortController(); caller.abort();
    await expect(runner.prewarmPhoto(request().source, caller.signal)).rejects.toThrow();
    await expect(runner.prewarmPhoto({ ...request().source, sha256: 'f'.repeat(64) }, new AbortController().signal)).rejects.toThrow('sam31-invalid-source');
    expect(spawn).not.toHaveBeenCalled(); await runner.close();
  });

  it('status cancellation cannot initialize or kill worker warmup or inference', async () => {
    const { runner, child, spawn } = fixture(); const caller = new AbortController();
    caller.abort(); await expect(runner.status(caller.signal)).resolves.toMatchObject({ state: 'unavailable', backend: null });
    expect(spawn).not.toHaveBeenCalled();
    const warming = runner.warmup(new AbortController().signal); await turn();
    expect(runner.snapshot()).toMatchObject({ state: 'unavailable' });
    await runner.status(caller.signal); expect(child.killed).toBe(false);
    ready(child); await warming; expect(runner.snapshot()).toMatchObject({ state: 'ready' });
    const input = request(); const active = runner.segment(input, new AbortController().signal); await turn();
    await runner.status(caller.signal); expect(child.killed).toBe(false);
    child.stdout.write(JSON.stringify(response(input)) + '\n'); await active;
    child.emit('close', null); expect(runner.snapshot()).toMatchObject({ state: 'unavailable', backend: null });
    await runner.close();
  });

  it('retains a cleanup failure when a killed child never confirms its exit', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status;
    vi.useFakeTimers(); const closing = runner.close(); const rejected = expect(closing).rejects.toBeInstanceOf(SamCleanupUncertainError);
    await vi.advanceTimersByTimeAsync(5000); await rejected; expect(child.killed).toBe(true); child.emit('close', null);
  });
  it('reads a twelve-mask text answer larger than the request bound in one line', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status;
    // 2048 x 1600: twelve base64 masks make a 52 MB line, past the 48 MiB request bound and under the response bound.
    const width = 2048, height = 1600, rgba = Buffer.alloc(width * height * 4, 7);
    const input: Sam31Request = { version: SAM31_VERSION, requestId: 'sam31_big', source: { width, height, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') }, mode: 'text', text: 'bottle' };
    const alpha = Buffer.alloc(width * height); alpha.fill(255, 0, width * 10); const alpha8Base64 = alpha.toString('base64');
    const masks = Array.from({ length: SAM31_MAX_TEXT_CANDIDATES }, (_, index) => ({ alpha8Base64, score: 0.9 - index / 100, scoreKind: 'detector-confidence' }));
    const line = JSON.stringify({ ...response(input), width, height, masks, detectedCount: 12, hasMore: false }) + '\n';
    expect(line.length).toBeGreaterThan(SAM31_MAX_WIRE_BYTES);
    const segment = runner.segment(input, new AbortController().signal); await turn();
    for (let offset = 0; offset < line.length; offset += 4 * 1024 * 1024) child.stdout.write(line.slice(offset, offset + 4 * 1024 * 1024));
    const result = await segment; expect(result.masks).toHaveLength(12); expect(runner.snapshot().state).toBe('ready');
    child.emit('close', null); await runner.close();
  }, 30_000);
  it('searches each byte of a long answer once, whatever the pieces', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status;
    const width = 1024, height = 768, rgba = Buffer.alloc(width * height * 4, 7);
    const input: Sam31Request = { ...request(), source: { width, height, rgbaBase64: rgba.toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') } };
    const alpha = Buffer.alloc(width * height); alpha.fill(255, 5, width * 10 + 3); const alpha8Base64 = alpha.toString('base64');
    const answer = { ...response(input), width, height, masks: [{ alpha8Base64, score: .7, scoreKind: 'predicted-iou' }] };
    const line = Buffer.from(JSON.stringify(answer) + '\n');
    const segment = runner.segment(input, new AbortController().signal); await turn();
    let searched = 0;
    const searchText = String.prototype.indexOf, searchBytes = Buffer.prototype.indexOf;
    const text = vi.spyOn(String.prototype, 'indexOf').mockImplementation(function (this: string, value, from) { if (value === '\n') searched += this.length - (from ?? 0); return searchText.call(this, value, from); });
    const bytes = vi.spyOn(Buffer.prototype, 'indexOf').mockImplementation(function (this: Buffer, ...args: unknown[]) { if (args[0] === 10 || args[0] === '\n') searched += this.length; return (searchBytes as (...rest: unknown[]) => number).apply(this, args); });
    try { for (let offset = 0; offset < line.length; offset += 8192) child.stdout.emit('data', line.subarray(offset, offset + 8192)); } finally { text.mockRestore(); bytes.mockRestore(); }
    expect(await segment).toEqual(answer);
    expect(searched).toBeGreaterThanOrEqual(line.length); expect(searched).toBeLessThan(line.length * 2);
    child.emit('close', null); await runner.close();
  });
  it('counts only what still waits for a newline against the size limit, and forgets it with the child', () => {
    const lines = new LineBuffer();
    for (const piece of ['ab', 'c\nde\nf']) lines.push(Buffer.from(piece));
    expect([lines.length, lines.next(), lines.next(), lines.next(), lines.length]).toEqual([8, 'abc', 'de', null, 1]);
    lines.clear(); lines.push(Buffer.from('x\n'));
    expect([lines.length, lines.next(), lines.length]).toEqual([2, 'x', 0]);
  });
  it('reads two answers split at any byte, together or apart', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status;
    const first = request('text'); if (first.mode !== 'text') throw new Error('Expected a text request');
    const second = { ...first, requestId: 'sam31_2', text: 'face' };
    const lines = Buffer.from(JSON.stringify(response(first)) + '\n' + JSON.stringify(response(second)) + '\n');
    for (const cuts of [[lines.length], [1], [lines.indexOf(10)], [lines.indexOf(10) + 1], [lines.indexOf(10) + 2], [lines.length - 1], [40, 41, lines.indexOf(10) + 9]]) {
      const batch = runner.segmentTextBatch([first, second], new AbortController().signal); await turn();
      let from = 0; for (const cut of [...cuts, lines.length]) { child.stdout.emit('data', lines.subarray(from, cut)); from = cut; }
      expect(await batch).toEqual([response(first), response(second)]);
    }
    child.emit('close', null); await runner.close();
  });
  it.each<[string, string, (child: FakeChild, line: Buffer) => void]>([
    ['cut off', 'sam31-child-closed', (child, line) => { child.stdout.emit('data', line.subarray(0, 50)); child.emit('close', 0); }],
    ['ended early', 'sam31-invalid-output', (child, line) => { child.stdout.emit('data', line.subarray(0, 50)); child.stdout.emit('data', Buffer.from('\n')); }],
    ['oversized', 'sam31-output-too-large', child => { const piece = Buffer.alloc(16 * 1024 * 1024, 65); for (let sent = 0; sent <= SAM31_MAX_RESPONSE_BYTES; sent += piece.length) child.stdout.emit('data', piece); }],
    ['split inside a multibyte character', 'sam31-output-too-large', child => { const text = Buffer.from('{"requestId":"\u00e9"}\n'); const cut = text.indexOf(0xc3) + 1; child.stdout.emit('data', text.subarray(0, cut)); child.stdout.emit('data', text.subarray(cut)); }],
    ['multibyte after a complete answer in the same piece', 'sam31-output-too-large', (child, line) => { child.stdout.emit('data', Buffer.concat([line, Buffer.from('\u00e9')])); }],
    ['crashed', 'sam31-child-closed', child => { child.emit('close', 1); }],
  ])('refuses an answer that is %s', async (_case, message, send) => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status;
    const input = request(); const rejected = expect(runner.segment(input, new AbortController().signal)).rejects.toThrow(message); await turn();
    send(child, Buffer.from(JSON.stringify(response(input)) + '\n')); child.emit('close', null);
    await rejected; expect(runner.snapshot().state).toBe('unavailable'); await runner.close();
  });
  it('waits for the qualified handshake and preserves score kinds', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status; expect(runner.snapshot()).toMatchObject({ state: 'ready', capabilities: ['interactive', 'text'] });
    const input = request('text'); const segment = runner.segment(input, new AbortController().signal); await turn(); child.stdout.write(JSON.stringify(response(input)) + '\n'); await expect(segment).resolves.toMatchObject({ mode: 'text', masks: [{ scoreKind: 'detector-confidence' }] });
    const close = runner.close(); child.emit('close', null); await close;
  });
  it.each([false, true])('writes one source and receives one answer per prompt with correlation %s', async correlated => {
    const { runner, child } = fixture();
    const warming = runner.warmup(new AbortController().signal);
    await turn(); ready(child); await warming;
    const person = request('text');
    if (person.mode !== 'text') throw new Error('Expected a text request');
    const face = { ...person, text: 'face', requestId: 'sam31_2' };
    const sent: unknown[] = [];
    child.stdin.on('data', (chunk: Buffer) => { sent.push(JSON.parse(chunk.toString())); });
    const journal = new WorkerRequestJournal();
    const run = () => runner.segmentTextBatch([person, face], new AbortController().signal);
    const batched = correlated ? withWorkerRequestReceipt('trace', run, () => 200, journal) : run();
    const wirePerson = correlated ? { ...person, requestId: 'trace-1' } : person;
    const wireFace = correlated ? { ...face, requestId: 'trace-2' } : face;
    await turn();
    expect(sent).toEqual([{ mode: 'text-batch', source: person.source, prompts: [
      { requestId: wirePerson.requestId, text: person.text }, { requestId: wireFace.requestId, text: face.text },
    ] }]);
    child.stdout.write(JSON.stringify(response(wirePerson)) + '\n' + JSON.stringify(response(wireFace)) + '\n');
    await expect(batched).resolves.toMatchObject([{ requestId: person.requestId }, { requestId: face.requestId }]);
    if (correlated) expect(journal.get('trace')[0]?.stages).toEqual([
      { stage: 'sam-encode', durationMs: 2 }, { stage: 'sam-decode', durationMs: 2 },
    ]);
    child.emit('close', null); await runner.close();
  });
  it('kills its only child after a malformed source-bound result', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status; const input = request(); const pending = runner.segment(input, new AbortController().signal); const rejected = expect(pending).rejects.toThrow('sam31-invalid-output'); await turn(); child.stdout.write(JSON.stringify({ ...response(input), sourceSha256: 'f'.repeat(64) }) + '\n'); await turn(); expect(child.killed).toBe(true); child.emit('close', null); await rejected;
  });
  it('cancels a shared inference without killing the warm child and discards its stale reply', async () => {
    const { runner, child, spawn } = fixture();
    const shutdown = new AbortController();
    const starting = runner.warmup(shutdown.signal);
    await turn();
    ready(child);
    await starting;
    const sent: Sam31Request[] = [];
    child.stdin.on('data', (chunk: Buffer) => { sent.push(JSON.parse(chunk.toString()) as Sam31Request); });
    const task = new AbortController();
    const input = request();
    const pending = runner.segmentShared(input, task.signal, shutdown.signal);
    const refused = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await turn();
    task.abort();
    await refused;
    expect(child.killed).toBe(false);
    expect(runner.snapshot().state).toBe('ready');
    const next = { ...input, requestId: 'next' };
    const following = runner.segment(next, new AbortController().signal);
    await turn();
    expect(sent).toHaveLength(1); // the next request waits for the child to finish the cancelled one
    child.stdout.write(JSON.stringify(response(input)) + '\n'); // stale reply, discarded
    await turn();
    expect(sent).toHaveLength(2);
    child.stdout.write(JSON.stringify(response(next)) + '\n');
    await expect(following).resolves.toMatchObject({ requestId: 'next' });
    expect(spawn).toHaveBeenCalledOnce();
    expect(child.killed).toBe(false);
    const closing = runner.close(); child.emit('close', null); await closing;
  });
  it('cancels the in-flight request, keeps the owned child resident and discards a late response', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status; expect(runner.failed).toBe(false);
    const controller = new AbortController(); const pending = runner.segment(request(), controller.signal); const rejected = expect(pending).rejects.toThrow('sam31-cancelled'); await turn(); controller.abort(); await turn(); expect(child.killed).toBe(false); await rejected;
    child.stdout.write(JSON.stringify(response(request())) + '\n'); await turn();
    expect(runner.failed).toBe(false); expect(child.killed).toBe(false);
    const closing = runner.close(); child.emit('close', null); await closing;
  });
  it('sends a sourceRef instead of the pixels once the child has encoded the photo', async () => {
    const { runner, child } = fixture(); const status = runner.warmup(new AbortController().signal); await turn(); ready(child); await status;
    const sent: Array<{ source: { rgbaBase64?: string; sourceRef?: unknown } }> = []; child.stdin.on('data', (chunk: Buffer) => { sent.push(JSON.parse(chunk.toString())); });
    const first = request(); const one = runner.segment(first, new AbortController().signal); await turn();
    expect(sent[0].source.rgbaBase64).toBe(first.source.rgbaBase64);
    child.stdout.write(JSON.stringify(response(first)) + '\n'); await one;
    const second = { ...first, requestId: 'two' }; const two = runner.segment(second, new AbortController().signal); await turn();
    expect(JSON.stringify(sent[1]).length).toBeLessThan(1024);
    expect(sent[1].source).toEqual({ sourceRef: { sha256: first.source.sha256, width: 1, height: 1 } });
    child.stdout.write(JSON.stringify(response(second)) + '\n'); await two;
    // A cache-miss answer makes the runner resend the pixels once, then the answer arrives normally.
    const third = { ...first, requestId: 'three' }; const three = runner.segment(third, new AbortController().signal); await turn();
    expect(sent[2].source.sourceRef).toBeDefined();
    child.stdout.write(JSON.stringify({ kind: 'cache-miss', sourceSha256: first.source.sha256 }) + '\n'); await turn();
    expect(sent).toHaveLength(4); expect(sent[3].source.rgbaBase64).toBe(first.source.rgbaBase64);
    child.stdout.write(JSON.stringify(response(third)) + '\n'); await expect(three).resolves.toMatchObject({ requestId: 'three' });
    expect(child.killed).toBe(false);
    const closing = runner.close(); child.emit('close', null); await closing;
  });
  it('does not hash the checkpoint in the parent (the native child verifies it once)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sam31-'));
    try {
      const checkpoint = join(dir, 'model.pt'); await writeFile(checkpoint, 'weights');
      await mkdir(join(dir, 'code', 'muggled_sam', 'v3p1_sam', 'resources'), { recursive: true });
      await writeFile(join(dir, 'code', 'muggled_sam', 'v3p1_sam', 'resources', 'samv3_bpe_vocab_table.txt.lzma'), 'x');
      const runner = new Sam31Runner({ python: process.execPath, checkpoint, codeRoot: join(dir, 'code') });
      streamed.length = 0;
      await expect((runner as unknown as { verifyRuntime(): Promise<void> }).verifyRuntime()).rejects.toThrow('untrusted-sam31');
      expect(streamed).not.toContain(checkpoint);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('does not report ready before the fixed child handshake and accepts repeated valid interactive calls', async () => {
    const { runner, child, spawn } = fixture(); const status = runner.warmup(new AbortController().signal); await turn();
    let done = false; void status.then(() => { done = true; }); await turn(); expect(done).toBe(false); expect(runner.snapshot()).toMatchObject({ state: 'unavailable' });
    ready(child); await status;
    for (const requestId of ['one', 'two']) {
      const input = { ...request(), requestId }; const pending = runner.segment(input, new AbortController().signal); await turn();
      child.stdout.write(JSON.stringify(response(input)) + '\n'); await expect(pending).resolves.toMatchObject({ requestId, mode: 'interactive', masks: [{ scoreKind: 'predicted-iou' }] });
    }
    expect(spawn).toHaveBeenCalledOnce();
    const close = runner.close(); child.emit('close', null); await close;
  });
  it('never spawns after a startup abort that lands during verification', async () => {
    let release!: () => void; const verifyRuntime = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const spawn = vi.fn<Sam31Spawn>(() => { throw new Error('must not spawn'); });
    const runner = new Sam31Runner({ python: '/trusted/python', checkpoint: '/trusted/model.pt', codeRoot: '/trusted/code', spawn, verifyRuntime });
    const controller = new AbortController(); const status = runner.warmup(controller.signal); controller.abort(); release();
    await expect(status).rejects.toThrow('sam31-cancelled');
    expect(spawn).not.toHaveBeenCalled();
  });
  it('cancels a spawned child before readiness and cannot revive it with late output', async () => {
    const { runner, child, spawn } = fixture(); const controller = new AbortController();
    let completed = false; const status = runner.warmup(controller.signal).catch(error => { completed = true; throw error; });
    await turn(); expect(spawn).toHaveBeenCalledOnce(); controller.abort(); await turn();
    expect(child.killed).toBe(true); expect(completed).toBe(false);
    ready(child); child.emit('close', null);
    await expect(status).rejects.toThrow('sam31-cancelled');
    await expect(runner.status()).resolves.toMatchObject({ state: 'unavailable' });
  });
});
