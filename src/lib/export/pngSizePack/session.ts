import { pendingOutcomes, type Outcome, type RunRequest, type Target, type WorkerReply } from './contract';
import { isRecord } from '@/lib/guards';
import { isProcessReply } from './workerProtocol';

export interface PackWorker {
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: RunRequest & { task: 'process' }): void;
  terminate(): void;
}
export interface PackState { generation: string; running: boolean; outcomes: Outcome[] }
export class PackSession {
  state: PackState = { generation: crypto.randomUUID(), running: false, outcomes: [] };
  private worker: PackWorker | null = null;
  private active = true;
  constructor(private readonly changed: (state: PackState) => void, private readonly createWorker: () => PackWorker) {}
  private publish(state: PackState) { this.state = state; if (this.active) this.changed(state); }
  revoke(reason = 'stopped', clear = true) {
    this.worker?.terminate(); this.worker = null;
    this.publish({ generation: crypto.randomUUID(), running: false,
      outcomes: clear ? [] : this.state.outcomes.map(row => ({ ...row, state: 'held', reason, bytes: undefined, hash: undefined })) });
  }
  run(files: File[], targets: Target[]) {
    this.revoke();
    const generation = this.state.generation;
    this.publish({ generation, running: true, outcomes: pendingOutcomes(files, targets) });
    try {
      const worker = this.createWorker(); this.worker = worker;
      const failed = () => {
        worker.terminate(); this.worker = null;
        this.publish({ ...this.state, running: false, outcomes: this.state.outcomes.map(row => row.state === 'pending' ? { ...row, state: 'held', reason: 'worker-failed' } : row) });
      };
      worker.onmessage = ({ data }) => {
        if (!this.active || this.worker !== worker || this.state.generation !== generation) return;
        if (isRecord(data) && typeof data.generation === 'string' && data.generation !== generation) return;
        if (!isProcessReply(data)) { failed(); return; }
        if ('failed' in data) {
          failed();
        } else if ('done' in data) {
          if (this.state.outcomes.some(row => row.state === 'pending')) { failed(); return; }
          worker.terminate(); this.worker = null;
          this.publish({ ...this.state, running: false });
        } else {
          const row = this.state.outcomes.find(row => row.id === data.outcome.id);
          if (!row || row.state !== 'pending' || row.sourceIndex !== data.outcome.sourceIndex
            || row.targetIndex !== data.outcome.targetIndex || row.sourceName !== data.outcome.sourceName
            || row.target.name !== data.outcome.target.name || row.target.width !== data.outcome.target.width
            || row.target.height !== data.outcome.target.height) { failed(); return; }
          this.publish({ ...this.state, outcomes: this.state.outcomes.map(row => row.id === data.outcome.id ? data.outcome : row) });
        }
      };
      worker.onerror = () => {
        if (this.worker !== worker || this.state.generation !== generation) return;
        failed();
      };
      worker.postMessage({ task: 'process', generation, files, targets, srgb: true });
    } catch { this.revoke('worker-failed', false); }
  }
  dispose() { this.active = false; this.revoke(); }
}

export const createPackWorker = (): PackWorker => new Worker(new URL('../exportEncode.worker.ts', import.meta.url), { type: 'module', name: 'process' });
export const createZipWorker = (): Worker => new Worker(new URL('../exportEncode.worker.ts', import.meta.url), { type: 'module', name: 'zip' });
