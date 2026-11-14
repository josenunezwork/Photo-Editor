import { spawn } from 'node:child_process';

const [seconds, executable, ...args] = process.argv.slice(2);
const limit = Number(seconds);
if (process.platform === 'win32' || !Number.isFinite(limit) || limit <= 0 || !executable) {
  console.error('Usage (POSIX): node run-headless.mjs <seconds> <executable> [args...]');
  process.exit(127);
}
const started = performance.now();
const child = spawn(executable, args, { detached: true, stdio: 'inherit' });
let timedOut = false;
const stop = () => {
  if (child.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
      if (error.code !== 'ESRCH') console.error('Process cleanup failed: ' + error.code);
    }
  }
};
const timer = setTimeout(() => { timedOut = true; stop(); }, limit * 1000);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { stop(); process.exitCode = signal === 'SIGINT' ? 130 : 143; });
}
child.on('error', (error) => {
  clearTimeout(timer);
  console.error('Agent launch failed: ' + error.message);
  process.exitCode = 127;
});
child.on('exit', (code, signal) => {
  clearTimeout(timer);
  stop();
  process.exitCode ??= timedOut ? 124 : code ?? (signal === 'SIGINT' ? 130 : 1);
  console.error(JSON.stringify({ wallSeconds: (performance.now() - started) / 1000,
    exitCode: process.exitCode, timedOut }));
});
