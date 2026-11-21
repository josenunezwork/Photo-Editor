import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import type { ManagedEngine } from './run';

export interface EvalCliProcessObservation {
  readonly workerPort: number;
  readonly enginePid: number;
  readonly pid: number;
  readonly kind: 'agy-acp' | 'codex-app-server' | 'codex-exec';
  readonly firstSeen: string;
}

const exec = promisify(execFile);
const sampleIntervalMs = 1_000;

export function classifyEvalCliProcess(command: string): EvalCliProcessObservation['kind'] | null {
  if (/(?:^|\/)agy acp --stdio(?: |$)/.test(command)) return 'agy-acp';
  if (/(?:^|\/)codex app-server --stdio(?: |$)/.test(command)) return 'codex-app-server';
  if (/(?:^|\/)codex exec(?: |$)/.test(command)) return 'codex-exec';
  return null;
}

/** Samples managed workers' children for process starts without retaining arguments or observing unrelated CLI sessions. */
export function observeEvalCliProcesses(workers: ReadonlySet<ManagedEngine>) {
  const observed = new Map<string, EvalCliProcessObservation>();
  let samples = 0;
  let sampleErrors = 0;
  let current: Promise<void> | null = null;
  const sample = async () => {
    const enginePorts = new Map([...workers].map(worker => [worker.pid, worker.workerPort]));
    if (!enginePorts.size) return;
    const { stdout } = await exec('/bin/ps', ['-axo', 'pid=,ppid=,comm='], { timeout: 1_000, maxBuffer: 4 * 1024 * 1024 });
    const children = new Map<number, number>();
    for (const line of stdout.split('\n')) {
      const [, pidText, parentText, command] = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line) ?? [];
      const pid = Number(pidText);
      const parent = Number(parentText);
      if (enginePorts.has(parent) && command && ['agy', 'codex'].includes(basename(command)) && !observed.has(`${parent}/${pid}`)) {
        children.set(pid, parent);
      }
    }
    samples += 1;
    if (!children.size) return;
    // A short-lived child may exit between the two reads. Only long-lived samples support restart counts.
    const scoped = await exec('/bin/ps', ['-ww', '-p', [...children.keys()].join(','), '-o', 'pid=,command='], { timeout: 1_000 })
      .catch(error => {
        if ((error as { code?: unknown }).code === 1) return { stdout: '' };
        throw error;
      });
    for (const line of scoped.stdout.split('\n')) {
      const [, pidText, command] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? [];
      const pid = Number(pidText);
      const enginePid = children.get(pid);
      const kind = command ? classifyEvalCliProcess(command) : null;
      if (enginePid !== undefined && kind) observed.set(`${enginePid}/${pid}`, {
        workerPort: enginePorts.get(enginePid)!, enginePid, pid, kind, firstSeen: new Date().toISOString(),
      });
    }
  };
  const timer = setInterval(() => {
    if (!current) current = sample().catch(() => { sampleErrors += 1; }).finally(() => { current = null; });
  }, sampleIntervalMs);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      await current;
      return { sampleIntervalMs, samples, sampleErrors, processes: [...observed.values()] };
    },
  };
}
