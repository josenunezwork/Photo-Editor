import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { hashBytes, type RunRequest, type WorkerReply } from './contract';
import { makeIntent } from './delivery';
import { processPack } from './process';

async function entry(name: string) {
  vi.resetModules();
  const scope = { name, onmessage: null as ((event: MessageEvent<unknown>) => void) | null, postMessage: vi.fn() };
  vi.stubGlobal('self', scope);
  await import('@/lib/export/exportEncode.worker');
  return { scope, send: (data: unknown) => scope.onmessage!({ data } as MessageEvent<unknown>) };
}
afterEach(() => vi.unstubAllGlobals());
async function zipIntent() {
  const bytes = new Uint8Array([1, 2, 3]);
  return makeIntent('generation', [{ id: '0:0', sourceIndex: 0, targetIndex: 0, sourceName: 'x', target: { name: 'a', width: 1, height: 1 },
    state: 'ready', bytes, hash: await hashBytes(bytes), filename: 'selected.png' }]);
}
it('runs the unchanged processor byte-exactly and transfers each output from a fresh process instance', async () => {
  const bytes = encodeRgba8Png({ width: 4, height: 4, data: new Uint8Array(64).fill(255) });
  const request: RunRequest = { generation: 'generation', srgb: true, files: [new File([new Uint8Array(bytes)], 'source.png')], targets: [{ name: 'a', width: 2, height: 3 }] };
  const expected: WorkerReply[] = []; await processPack(request, reply => expected.push(reply));
  const { scope, send } = await entry('process'); send({ task: 'process', ...request });
  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2));
  expect(scope.postMessage.mock.calls.map(call => call[0])).toEqual(expected);
  const outcome = expected[0]!; expect('outcome' in outcome && outcome.outcome.state).toBe('ready');
  const posted = scope.postMessage.mock.calls[0]!;
  expect(posted[1]).toEqual({ transfer: [posted[0].outcome.bytes.buffer] });
  send({ task: 'process', ...request });
  expect(scope.postMessage).toHaveBeenLastCalledWith({ generation: request.generation, failed: true });
});
it('uses the same ZIP algorithm for the exact selected subset and correlates the intent', async () => {
  const intent = await zipIntent(); const { scope, send } = await entry('zip');
  send({ task: 'zip', ...intent });
  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledOnce());
  const reply = scope.postMessage.mock.calls[0]![0]; expect(reply.id).toBe(intent.id);
  expect(unzipSync(reply.zip)).toEqual({ 'selected.png': intent.files[0]!.bytes });
  expect(scope.postMessage.mock.calls[0]![1]).toEqual({ transfer: [reply.zip.buffer] });
  send({ task: 'zip', ...intent }); expect(scope.postMessage).toHaveBeenLastCalledWith({ id: intent.id, failed: true });
});
it('refuses hash tamper without returning ZIP bytes', async () => {
  const intent = await zipIntent(); intent.files[0]!.bytes[0] = 9;
  const { scope, send } = await entry('zip'); send({ task: 'zip', ...intent });
  await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledWith({ id: intent.id, failed: true }));
  expect(scope.postMessage).toHaveBeenCalledOnce();
});
it.each([null, {}, { task: 'shell' }, { task: 'process', generation: 'g', files: [], targets: [], srgb: true },
  { task: 'process', generation: 'g', files: [{}], targets: [{}], srgb: true }])('fails malformed processing input without throwing: %j', async data => {
  const { scope, send } = await entry('process'); expect(() => send(data)).not.toThrow();
  expect(scope.postMessage.mock.calls[0]![0]).toMatchObject({ failed: true });
});
it.each(['process', 'zip'] as const)('refuses the other phase in a fixed %s instance', async phase => {
  const intent = await zipIntent(); const { scope, send } = await entry(phase);
  send({ ...intent, task: phase === 'process' ? 'zip' : 'process' });
  expect(scope.postMessage).toHaveBeenCalledOnce();
  expect(scope.postMessage.mock.calls[0]![0]).toMatchObject({ failed: true });
});
it.each(['duplicate', 'path', 'missing-bytes', 'empty'])('refuses malformed ZIP membership: %s', async failure => {
  const intent = await zipIntent();
  if (failure === 'duplicate') intent.files.push(intent.files[0]!);
  if (failure === 'path') intent.files[0]!.filename = '../escape.png';
  const data: unknown = failure === 'missing-bytes' ? { ...intent, files: [{ filename: 'selected.png', hash: 'x' }], task: 'zip' }
    : { ...intent, files: failure === 'empty' ? [] : intent.files, task: 'zip' };
  const { scope, send } = await entry('zip'); send(data);
  expect(scope.postMessage).toHaveBeenCalledWith({ id: intent.id, failed: true });
});
