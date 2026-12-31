import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { scrubbedEnvironment } from './aiCliCatalog';
import { claudeFolder } from './claudeFolder';
import { bundledEngineEnv } from './engineSupervisor';

let home = '';
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'claude-folder-')); mkdirSync(join(home, 'work')); mkdirSync(join(home, 'my own')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

it.each([
  ['with the home written out in letters', 'export CLAUDE_CONFIG_DIR="$HOME/work"', 'work'],
  ['with a tilde', 'export CLAUDE_CONFIG_DIR=~/work # mine', 'work'],
  ['with a space in it', 'export CLAUDE_CONFIG_DIR="${HOME}/my own"', 'my own'],
  ['the last of two', 'export CLAUDE_CONFIG_DIR=~/work\nexport CLAUDE_CONFIG_DIR="$HOME/my own"', 'my own'],
  ['in an alias, for one command alone', "alias two='CLAUDE_CONFIG_DIR=~/work claude'\nCLAUDE_CONFIG_DIR=~/work claude", null],
  ['switched off', '# export CLAUDE_CONFIG_DIR=~/work', null],
  ['that is not there', 'export CLAUDE_CONFIG_DIR=~/gone', null],
  ['made by a command, which is not run', 'export CLAUDE_CONFIG_DIR="$(touch x; pwd)/work"', null],
])('finds the folder of the sign-in %s', (_, line, folder) => {
  writeFileSync(join(home, '.zshrc'), `PATH=/x\n${line}\n`);
  expect(claudeFolder({ SHELL: '/bin/zsh' }, home)).toBe(folder && join(home, folder));
});

it('hands it to the command and to the engine, and what was given to the app itself comes first', () => {
  writeFileSync(join(home, '.zshrc'), 'export CLAUDE_CONFIG_DIR=~/work');
  const env = { HOME: home, CLAUDE_CONFIG_DIR: claudeFolder({ CLAUDE_CONFIG_DIR: '/given' }, home)! };
  expect([scrubbedEnvironment(env).CLAUDE_CONFIG_DIR, bundledEngineEnv(env, home).CLAUDE_CONFIG_DIR]).toEqual(['/given', '/given']);
});
