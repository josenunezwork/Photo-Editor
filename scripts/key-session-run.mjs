#!/usr/bin/env node
// Runs one command under the local key session's `run --profile photo-editor` wrapper, the same wrapper
// scripts/engine-launch.mjs uses: it removes inherited provider keys and adds the photo-editor ones through the child
// environment, never through arguments. The wrapper's location is derived from the home folder, so no personal path
// is committed. Unlike the engine launcher this never falls back to the caller's environment: when the key session is
// not installed it refuses, as the live aliases always have.
//
//   node scripts/key-session-run.mjs --aliases gemini -- npm run automation:gemini-edit --
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Reads `--aliases <list> -- <command...>`; null when the shape is wrong. */
export function parseKeySessionArgs(argv) {
  const separator = argv.indexOf('--');
  if (separator !== 2 || argv[0] !== '--aliases' || !/^[a-z]+(,[a-z]+)*$/u.test(argv[1] ?? '')) return null;
  const command = argv.slice(separator + 1);
  return command.length > 0 ? { aliases: argv[1], command } : null;
}

/** The wrapped argv, or null when the key session is not installed; pure so the choice is testable. */
export function keySessionCommand(aliases, command, { home = homedir(), exists = existsSync } = {}) {
  const sessionNode = join(home, '.config', 'ai-keys', 'session-node');
  const sessionCli = join(home, '.config', 'ai-keys', 'session', 'cli.mjs');
  if (!exists(sessionNode) || !exists(sessionCli)) return null;
  return [sessionNode, sessionCli, 'run', '--profile', 'photo-editor', '--aliases', aliases, '--', ...command];
}

function main() {
  const parsed = parseKeySessionArgs(process.argv.slice(2));
  if (!parsed) {
    process.stderr.write('Usage: node scripts/key-session-run.mjs --aliases <a,b> -- <command...>\n');
    process.exitCode = 2;
    return;
  }
  const argv = keySessionCommand(parsed.aliases, parsed.command);
  if (!argv) {
    process.stderr.write('The local key session is not installed. Live aliases run only under your own key wrapper.\n');
    process.exitCode = 1;
    return;
  }
  const [command, ...rest] = argv;
  const child = spawn(command, rest, { stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { child.kill(signal); });
  child.on('error', () => { process.stderr.write('Could not start the key session wrapper.\n'); process.exitCode = 1; });
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}

if (isEntryPoint()) main();
