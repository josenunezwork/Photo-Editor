#!/usr/bin/env node
// Starts the image engine with this project's API keys. When the local key session is installed, the engine runs
// under its `run --profile photo-editor` wrapper, which removes inherited provider keys (a shell may hold the stale
// shared profile's) and adds the photo-editor ones through the child environment, never through arguments. Where no
// key session exists (CI, Linux, another machine) the engine starts directly. GIMPSHOP_ENGINE_KEYS=ambient keeps the
// caller's own environment.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE_KEY_ALIASES = 'openai,gemini';

/** The argv that starts the engine; pure so the choice is testable without spawning anything. */
export function engineLaunchCommand(args, { home = homedir(), exists = existsSync, env = process.env } = {}) {
  const engine = ['vite-node', 'scripts/generalImageWorker/engine.ts', '--', ...args];
  if (env.GIMPSHOP_ENGINE_KEYS === 'ambient') return engine;
  const sessionNode = join(home, '.config', 'ai-keys', 'session-node');
  const sessionCli = join(home, '.config', 'ai-keys', 'session', 'cli.mjs');
  if (!exists(sessionNode) || !exists(sessionCli)) return engine;
  return [sessionNode, sessionCli, 'run', '--profile', 'photo-editor', '--aliases', ENGINE_KEY_ALIASES, '--', ...engine];
}

function main() {
  const [command, ...rest] = engineLaunchCommand(process.argv.slice(2));
  // Its own process group, so a stop request reaches the engine too: the key wrapper does not forward signals.
  const child = spawn(command, rest, { stdio: 'inherit', detached: true });
  const forward = signal => { try { process.kill(-child.pid, signal); } catch { /* already gone */ } };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => forward(signal));
  child.on('error', () => { process.stderr.write('Could not start the image engine.\n'); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
