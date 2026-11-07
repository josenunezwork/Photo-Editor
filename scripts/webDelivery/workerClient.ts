import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { LIMIT, exactKeys, need, parseJson, json, policyFor, type Policy, type Result, type Row } from './contract';
import { running } from './io';
export const measurements: unknown[] = [];
const require = createRequire(import.meta.url);
export async function executeRow(row: Row, folder: string, mode: 'prepare' | 'verify', roots: string[], policy: Policy = policyFor('first-passing')): Promise<Result> {
  const started = performance.now(); await running(roots);
  return new Promise<Result>((resolve, reject) => {
    const child = fork(require.resolve('vite-node/vite-node.mjs'), [fileURLToPath(new URL('./worker.ts', import.meta.url))], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)), execArgv: ['--max-old-space-size=768'],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, NODE_OPTIONS: '', DEBUG: '' },
    });
    let response: unknown, error: Error | null = null, output = 0, finished = false;
    const kill = (reason: Error) => { error ??= reason; child.kill('SIGKILL'); };
    const timer = setTimeout(() => kill(new Error('worker-deadline')), LIMIT.workerMs);
    const stop = setInterval(() => { void running([...roots, dirname(row.path)]).catch(e => kill(e)); }, 200);
    const onData = (data: Buffer) => { output += data.length; if (output > LIMIT.log) kill(new Error('worker-log-cap')); };
    child.stdout?.on('data', onData); child.stderr?.on('data', onData);
    child.on('message', (value: unknown) => {
      try {
        need(response === undefined && typeof value === 'string' && Buffer.byteLength(value) <= LIMIT.response, 'worker-response-cap-or-duplicate');
        response = parseJson(value);
      } catch (e) { kill(e instanceof Error ? e : new Error('worker-response')); }
    });
    const finish = (code: number | null) => {
      if (finished) return; finished = true; clearInterval(stop); clearTimeout(timer);
      try {
        if (error) throw error;
        if (code !== 0) {
          exactKeys(response, ['error']); throw new Error(typeof response.error === 'string' ? response.error : 'worker-failed');
        }
        exactKeys(response, ['result', 'measures', 'peakRssBytes']);
        measurements.push({ id: row.id, mode, machineSeconds: (performance.now() - started) / 1000, trials: response.measures, peakRssBytes: response.peakRssBytes });
        need(Buffer.byteLength(json(response.result)) <= LIMIT.response, 'worker-result-cap');
        // This is a private child result, never an operator-controlled saved record. Verification regenerates it.
        resolve(response.result as Result);
      } catch (e) { reject(e); }
    };
    child.on('error', e => { error = e; finish(null); }); child.on('exit', finish);
    child.send({ row, folder, mode, policy });
  });
}
