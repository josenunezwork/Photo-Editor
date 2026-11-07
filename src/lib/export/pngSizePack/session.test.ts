import { expect, it, vi } from 'vitest';
import { PackSession, type PackWorker } from './session';
import type { WorkerReply } from './contract';
const worker = (): PackWorker => ({ onmessage: null, onerror: null, postMessage: vi.fn(), terminate: vi.fn() });
it('revokes on replacement, Stop and unmount and ignores late worker results', () => {
  const first = worker(), second = worker(), change = vi.fn();
  const session = new PackSession(change, vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second));
  const files = [new File(['x'], 'photo.png')], targets = [{ name: 'square', width: 4, height: 4 }];
  session.run(files, targets); const generation = session.state.generation;
  const late = { data: { generation, outcome: { ...session.state.outcomes[0]!, state: 'ready' } } } as MessageEvent<WorkerReply>;
  session.run(files, targets); first.onmessage?.(late);
  expect(first.terminate).toHaveBeenCalled(); expect(session.state.outcomes[0]!.state).toBe('pending');
  session.revoke(); second.onmessage?.(late); expect(session.state.outcomes).toEqual([]);
  const count = change.mock.calls.length; session.dispose(); first.onmessage?.(late); expect(change).toHaveBeenCalledTimes(count);
});

it.each([null, {}, { generation: 'current', outcome: null }, { generation: 'current', done: false },
  { generation: 'current', id: 'zip', zip: new Uint8Array([1]) }])('fails malformed or wrong-phase current replies: %j', data => {
  const current = worker(); const session = new PackSession(vi.fn(), () => current);
  session.run([new File(['x'], 'source.png')], [{ name: 'size', width: 4, height: 4 }]);
  const reply = data && 'generation' in data ? { ...data, generation: session.state.generation } : data;
  current.onmessage?.({ data: reply } as MessageEvent<WorkerReply>);
  expect(current.terminate).toHaveBeenCalledOnce(); expect(session.state.running).toBe(false);
  expect(session.state.outcomes[0]).toMatchObject({ state: 'held', reason: 'worker-failed' });
});
it('ignores stale generations but refuses mismatched or premature current outcomes', () => {
  const current = worker(); const session = new PackSession(vi.fn(), () => current);
  session.run([new File(['x'], 'source.png')], [{ name: 'size', width: 4, height: 4 }]);
  current.onmessage?.({ data: { generation: 'old', done: true } } as MessageEvent<WorkerReply>);
  expect(session.state.running).toBe(true);
  current.onmessage?.({ data: { generation: session.state.generation, done: true } } as MessageEvent<WorkerReply>);
  expect(session.state.outcomes[0]).toMatchObject({ state: 'held', reason: 'worker-failed' });
});
it('creates separate fresh processing and ZIP workers from one artifact with fixed phases', async () => {
  const { createPackWorker, createZipWorker } = await import('./session');
  const instances: object[] = [];
  const WorkerConstructor = vi.fn(function (this: object) { instances.push(this); });
  vi.stubGlobal('Worker', WorkerConstructor);
  try {
    const process = createPackWorker(), zip = createZipWorker(), next = createPackWorker();
    expect(new Set([process, zip, next]).size).toBe(3); expect(instances).toHaveLength(3);
    const calls = WorkerConstructor.mock.calls as unknown as [URL, WorkerOptions][];
    expect(new Set(calls.map(call => call[0].href)).size).toBe(1);
    expect(calls.map(call => call[1])).toEqual([
      { type: 'module', name: 'process' }, { type: 'module', name: 'zip' }, { type: 'module', name: 'process' },
    ]);
  } finally { vi.unstubAllGlobals(); }
});
it.each(['foreign-row', 'changed-target', 'duplicate'])('refuses mismatched processing results: %s', mismatch => {
  const current = worker(); const session = new PackSession(vi.fn(), () => current);
  session.run([new File(['x'], 'source.png')], [{ name: 'size', width: 4, height: 4 }]);
  const row = { ...session.state.outcomes[0]!, state: 'held' as const, reason: 'invalid-png' };
  if (mismatch === 'foreign-row') row.id = 'unknown';
  if (mismatch === 'changed-target') row.target = { ...row.target, width: 3 };
  const message = { data: { generation: session.state.generation, outcome: row } } as MessageEvent<WorkerReply>;
  current.onmessage?.(message); if (mismatch === 'duplicate') current.onmessage?.(message);
  expect(session.state.running).toBe(false); expect(current.terminate).toHaveBeenCalledOnce();
});
it('terminates and holds pending results when the processing worker errors', () => {
  const current = worker(); const session = new PackSession(vi.fn(), () => current);
  session.run([new File(['x'], 'source.png')], [{ name: 'size', width: 4, height: 4 }]);
  current.onerror?.({} as ErrorEvent);
  expect(current.terminate).toHaveBeenCalledOnce(); expect(session.state.outcomes[0]).toMatchObject({ state: 'held', reason: 'worker-failed' });
});
it('terminates an in-flight JPEG worker synchronously and refuses its late decoded result', () => {
  const current = worker(), session = new PackSession(vi.fn(), () => current);
  session.run([new File([new Uint8Array([255, 216])], 'camera.jpg', { type: 'image/jpeg' })], [{ name: 'size', width: 4, height: 4 }]);
  const generation = session.state.generation, row = session.state.outcomes[0]!;
  session.revoke('stopped', false);
  expect(current.terminate).toHaveBeenCalledOnce();
  expect(session.state.generation).not.toBe(generation);
  const revoked = session.state;
  current.onmessage?.({ data: { generation, outcome: { ...row, state: 'ready', bytes: new Uint8Array([1]),
    filename: 'late.png', sourceHash: 'a'.repeat(64), hash: 'b'.repeat(64) } } } as MessageEvent<WorkerReply>);
  current.onmessage?.({ data: { generation, done: true } } as MessageEvent<WorkerReply>);
  expect(session.state).toBe(revoked);
  expect(session.state.outcomes[0]).toMatchObject({ state: 'held', reason: 'stopped', bytes: undefined });
});
