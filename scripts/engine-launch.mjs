#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_KEY_ALIASES = 'openai,gemini';

export function engineLaunchCommand(args, { home = homedir(), exists = existsSync, env = process.env } = {}) {
  const engine = ['vite-node', 'scripts/generalImageWorker/engine.ts', '--', ...args];
  if (env.GIMPSHOP_ENGINE_KEYS === 'ambient') return engine;
  const sessionNode = join(home, '.config', 'ai-keys', 'session-node');
  const sessionCli = join(home, '.config', 'ai-keys', 'session', 'cli.mjs');
  if (!exists(sessionNode) || !exists(sessionCli)) return engine;
  return [sessionNode, sessionCli, 'run', '--profile', 'photo-editor', '--aliases', ENGINE_KEY_ALIASES, '--', ...engine];
}

// Until then a further signal belongs to the same stop: npm passes Ctrl+C on a second time, and the shell and the system both tell of a closed window.
const ONE_STOP_MS = 1500;

function main() {
  const [command, ...rest] = engineLaunchCommand(process.argv.slice(2));
  // Its own process group, so a stop request reaches the engine too: the key wrapper does not forward signals.
  // Its words come through here: a line written to a closed window would end it, and so this launcher stays until the engine itself has ended, should the wrapper end before.
  const child = spawn(command, rest, { stdio: ['inherit', 'pipe', 'pipe'], detached: true });
  let isStopping = false, mayEnd = false, isRefused = false;
  // Every stop as one SIGINT: the engine does not hear a closed window, vite-node ends it at a SIGTERM while it still loads, and a second signal ends it before it knows what its open pictures cost.
  const stop = signal => {
    if (isStopping && !(mayEnd && signal === 'SIGINT')) return;
    try { process.kill(-child.pid, 'SIGINT'); } catch {}
    if (isStopping) return;
    isStopping = true;
    setTimeout(() => {
      mayEnd = true;
      if (signal === 'SIGINT') process.stderr.write('The engine is still finishing. If it has asked for a picture, it waits up to 2 minutes for the price. Press Ctrl+C again to end it at once; such a picture then counts at its highest price.\n');
    }, ONE_STOP_MS).unref();
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  for (const name of ['stdout', 'stderr']) {
    child[name].on('data', words => { process[name].write(words); });
    process[name].on('error', () => { stop('SIGHUP'); });
  }
  // The engine says only that it did not start. This is the likely reason, and it goes away by itself.
  child.stderr.on('data', words => { isRefused ||= words.includes('Worker startup failed.'); });
  child.on('close', () => { if (isRefused) process.stderr.write('Another engine is probably still running. If you have just stopped one, it may wait up to 2 minutes for the price of a picture. Start again after that.\n'); });
  child.on('error', () => { process.stderr.write('Could not start the image engine.\n'); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
