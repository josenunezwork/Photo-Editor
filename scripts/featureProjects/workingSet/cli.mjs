import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { entryEnvironment } from './entry.mjs';

// Isolate terminal signals from library handlers that can exit before the worker's finally blocks.
try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const entry = await entryEnvironment(root);
  const child = spawn(process.execPath, [entry.loader,
    'scripts/featureProjects/workingSet/cli.ts', ...process.argv.slice(2)], {
    cwd: root, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], detached: true, env: entry.env,
  });
  let stopped = false, ready = false;
  const cancel = () => { if (ready && child.connected) child.send('feature-working-set-cancel', () => {}); };
  const stop = () => { stopped = true; cancel(); };
  child.on('message', message => { if (message === 'feature-working-set-ready') { ready = true; if (stopped) cancel(); } });
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('close', code => {
    process.off('SIGINT', stop); process.off('SIGTERM', stop); process.off('SIGHUP', stop);
    process.exitCode = stopped ? 130 : code ?? 1;
  });
}
catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
