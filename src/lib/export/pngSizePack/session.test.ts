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
