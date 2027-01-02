// @ts-check
import { accessSync, constants } from 'node:fs';

import { runInOnePiece } from './askInOnePiece.mjs';

// macOS leaves large blocks that were freed with the process, up to 2 GB of them. Its allocator hears that it should not before node runs a line,
// so node begins once more in its own place: the same process, with the same parent, pipes and flags. Whoever has set the variable keeps his word.
const SPARE = 'MallocLargeCache';
if (process.platform === 'darwin' && process.env[SPARE] === undefined && process.execve) {
  const warn = process.emitWarning;
  // Only that this call is an experiment goes unsaid: agents read what stands here.
  process.emitWarning = (/** @type {any[]} */ ...said) => { if (!String(said[0]).includes('process.execve')) Reflect.apply(warn, process, said); };
  // Some versions of node end, and do not throw, where the file cannot be started.
  try { accessSync(process.execPath, constants.X_OK); process.execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], { ...process.env, [SPARE]: '0' }); } catch { /* It goes on as it is, with more memory. */ }
  process.emitWarning = warn;
}
// esbuild and vite-node start a helper of their own before askCli.ts is read, and that inherits the environment: so everything secret is out before.
const KEY_PLACE = 'ANTHROPIC_API_KEY';
Reflect.set(globalThis, Symbol.for('gimpshop.ask.key'), process.env[KEY_PLACE] ?? '');
Reflect.set(globalThis, Symbol.for('gimpshop.ask.googleKey'), process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '');
for (const name of Object.keys(process.env)) if (/KEY|TOKEN|SECRET/u.test(name)) Reflect.deleteProperty(process.env, name);
// Until askCli.ts can hear a Stop, nothing has begun that would have to be ended. Without this the Mac would end it without a word.
for (const how of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(how, () => { console.error('Stopped.'); if (process.argv.includes('--json')) console.log('{"is":"sum","failed":"Stopped."}'); process.exit(1); });
// Somebody who ends npm hard means this, and npm can pass nothing on.
const npm = process.ppid;
if (process.env.npm_lifecycle_event?.startsWith('ask')) setInterval(() => { if (process.ppid !== npm) process.emit('SIGHUP'); }, 500).unref();
if (!await runInOnePiece()) {
  process.argv.splice(2, 0, 'desktop/scripts/ask/askCli.ts', '--');
  await import('../../../node_modules/vite-node/vite-node.mjs');
}
