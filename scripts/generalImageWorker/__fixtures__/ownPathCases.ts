/** One table for the two copies of the "only this account can change it" rule (desktop/src/aiCliCatalog.ts, codexCliProcess.ts). */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const program = (path: string, body = 'echo 9.9.9'): string => { mkdirSync(dirname(path), { recursive: true, mode: 0o755 }); writeFileSync(path, `#!/bin/sh\n${body}\n`); chmodSync(path, 0o755); return path; };
const link = (path: string, target: string): string => { mkdirSync(dirname(path), { recursive: true, mode: 0o755 }); symlinkSync(target, path); return path; };
const acl = (entry: string, path: string): void => { execFileSync('/bin/chmod', ['+a', entry, path]); };

export interface OwnPathCase {
  readonly name: string;
  readonly macOnly?: true;
  /** What the app's version check answers by running `path` (null: it must run nothing). Absent: not run. */
  readonly answers?: string | null;
  /** Builds the files under `root`; answers the path to ask about and the real path expected, null when refused. */
  readonly build: (root: string) => { readonly path: string; readonly real: string | null };
}

/** A link in `folder` that reaches a safe program through a folder others can write. */
const throughOpenFolder = (folder: string): OwnPathCase['build'] => root => {
  const real = program(join(root, 'safe/cli')); link(join(root, 'shared/hop'), real);
  const path = link(join(root, folder, 'claude'), join(root, 'shared/hop')); chmodSync(join(root, 'shared'), 0o777);
  return { path, real: null };
};

export const OWN_PATH_CASES: readonly OwnPathCase[] = [
  { name: 'a shim in ~/.local/bin that acts on the name it is called by', answers: '2.1.346', build: root => {
    const real = program(join(root, 'tools/shim'), 'case "${0##*/}" in claude) echo 2.1.346;; *) exit 1;; esac');
    return { path: link(join(root, '.local/bin/claude'), real), real };
  } },
  { name: 'open hop from ~/.local/bin', answers: null, build: throughOpenFolder('.local/bin') },
  { name: 'open hop from ~/.npm-global/bin', answers: null, build: throughOpenFolder('.npm-global/bin') },
  { name: 'open hop from a version manager', answers: null, build: throughOpenFolder('.bun/bin') },
  { name: 'a plain file', build: root => { const path = program(join(root, 'bin/cli')); return { path, real: path }; } },
  { name: 'two safe links, one of them relative', build: root => {
    const real = program(join(root, 'lib/cli.js')); link(join(root, 'mid/hop'), '../lib/cli.js');
    return { path: link(join(root, 'bin/cli'), join(root, 'mid/hop')), real };
  } },
  { name: 'a middle link in a folder others can write', build: root => {
    const real = program(join(root, 'safe/cli')); link(join(root, 'shared/hop'), real);
    const path = link(join(root, 'bin/cli'), join(root, 'shared/hop')); chmodSync(join(root, 'shared'), 0o777); return { path, real: null };
  } },
  { name: 'a folder reached through a link in a folder others can write', build: root => {
    program(join(root, 'real/bin/cli')); link(join(root, 'shared/hop'), join(root, 'real')); link(join(root, 'tool'), join(root, 'shared/hop'));
    chmodSync(join(root, 'shared'), 0o777); return { path: join(root, 'tool/bin/cli'), real: null };
  } },
  { name: 'a link that passes through an open folder and back out with ..', build: root => {
    program(join(root, 'safe/cli')); mkdirSync(join(root, 'shared')); chmodSync(join(root, 'shared'), 0o777);
    return { path: link(join(root, 'bin/cli'), '../shared/../safe/cli'), real: null };
  } },
  { name: 'a target in a group-writable folder', build: root => {
    const real = program(join(root, 'open/cli')); chmodSync(join(root, 'open'), 0o775); return { path: link(join(root, 'bin/cli'), real), real: null };
  } },
  { name: 'a file others can write', build: root => { const path = program(join(root, 'bin/cli')); chmodSync(path, 0o757); return { path, real: null }; } },
  { name: 'a dangling link', build: root => ({ path: link(join(root, 'bin/cli'), join(root, 'missing')), real: null }) },
  { name: 'a link loop', build: root => { link(join(root, 'bin/a'), 'b'); return { path: link(join(root, 'bin/b'), 'a'), real: null }; } },
  { name: 'an access list that lets everyone write the file', macOnly: true, build: root => {
    const path = program(join(root, 'bin/cli')); acl('everyone allow write', path); return { path, real: null };
  } },
  { name: 'an access list that lets everyone add files to a folder above', macOnly: true, build: root => {
    const path = program(join(root, 'bin/cli')); acl('everyone allow add_file', join(root, 'bin')); return { path, real: null };
  } },
  { name: 'access lists that only deny, or only let others read', macOnly: true, build: root => {
    const path = program(join(root, 'bin/cli')); acl('everyone deny write', path); acl('everyone allow read', path); return { path, real: path };
  } },
];
