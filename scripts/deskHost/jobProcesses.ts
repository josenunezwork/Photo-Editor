/** The processes that a job starts: each is written down before it does anything, so that they can be ended by their numbers also from outside, while this process is busy or when it is gone. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile, type ChildProcess } from 'node:child_process';

/** `since`: when it was started. A number alone may belong to another process later. */
export interface JobProcess { readonly pid: number; readonly since: number }
export const isJobProcess = (value: unknown): value is JobProcess => { const { pid, since } = (value ?? {}) as Partial<JobProcess>; return Number.isSafeInteger(pid) && pid! > 1 && typeof since === 'number' && Number.isFinite(since); };

/** macOS tells the start in whole seconds. */
const SAME_MS = 3000;
/** Ends those of them that are still the same process. */
export async function endProcesses(all: readonly JobProcess[]): Promise<void> {
  if (!all.length) return;
  const found = await new Promise<string>((tell) => { execFile('/bin/ps', ['-o', 'pid=,lstart=', '-p', all.map(({ pid }) => pid.toString()).join(',')], { env: { ...process.env, LC_ALL: 'C' } }, (_, said) => { tell(said); }); });
  for (const [, pid, since] of found.matchAll(/^ *(\d+) +(\S.*\S) *$/gmu)) {
    if (all.some((one) => one.pid === Number(pid) && Math.abs(Date.parse(since!) - one.since) < SAME_MS)) try { process.kill(Number(pid), 'SIGKILL'); } catch { /* It went by itself. */ }
  }
}

export interface ProcessWatch {
  /** All that is started from in there, however late, belongs to this job. */
  readonly run: <T>(work: () => T) => T;
  /** Ends all of them. One that is started afterwards is ended at once. */
  readonly end: () => void;
}
const jobs = new AsyncLocalStorage<(child: ChildProcess, since: number) => void>();
export function watchProcesses(tell: (one: JobProcess, went: 'begun' | 'over') => void): ProcessWatch {
  const all = new Set<ChildProcess>();
  let isEnded = false;
  return {
    run: (work) => jobs.run((child, since) => {
      if (child.pid === undefined) return;
      const one = { pid: child.pid, since };
      all.add(child);
      child.once('exit', () => { all.delete(child); if (!isEnded) tell(one, 'over'); });
      if (isEnded) child.kill('SIGKILL'); else tell(one, 'begun');
    }, work),
    end: () => { isEnded = true; for (const child of all) child.kill('SIGKILL'); },
  };
}
/** Every start of a process in here goes through this one place, whichever tool asks for it. Called once, before anything is started. */
export function seeEveryStart(): void {
  const own = process.getBuiltinModule('node:child_process'), { spawn } = own;
  own.spawn = ((...asked: Parameters<typeof spawn>) => { const since = Date.now(), child = spawn(...asked); jobs.getStore()?.(child, since); return child; }) as typeof spawn;
  process.getBuiltinModule('node:module').syncBuiltinESMExports();
}
