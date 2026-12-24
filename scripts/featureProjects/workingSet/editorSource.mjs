import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rendererPackage } from './package.mjs';

/** The files under `src/` the editor is built from; `npm run pins` uses the same rule. */
export const isSourceFile = path => path.startsWith('src/') && !path.startsWith('src/test/') && !/\.(?:test|spec)(?:\.|Fixture\.)/u.test(path);

const fail = reason => { throw new Error(`working-set-source-refused: ${reason}`); };
const blobId = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** The paths the `src/` rule cannot find: `files` rows in version 2 of editor-source.json, `extraPaths` in version 3. */
function listedPaths(list) {
  const paths = list?.version === 2 && Array.isArray(list.files) ? list.files.map(row => row?.path)
    : list?.version === 3 && Array.isArray(list.extraPaths) ? list.extraPaths : fail('editor-source.json has no known form');
  const isSafe = path => typeof path === 'string' && path !== '' && path.split('/').every(part => !['', '.', '..'].includes(part));
  if (!paths.every(isSafe) || new Set(paths).size !== paths.length) fail('editor-source.json has an unsafe or repeated path');
  return paths.filter(path => !isSourceFile(path));
}

/**
 * The editor's files as `root`'s HEAD holds them. git already hashed them, so nothing is pinned a second time. `missing`
 * are listed paths HEAD has no ordinary file for. package.json is measured without its scripts: pass
 * `isCommittedSource` its `rendererPackage` form.
 */
export function readCommittedEditorSource(root) {
  // A GIT_DIR or GIT_INDEX_FILE left by a hook would answer for another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  const git = (...args) => {
    try { return execFileSync('git', args, { cwd: root, env, maxBuffer: 64 * 1024 ** 2, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { return fail(`git ${args[0]}: ${String(error.stderr || error.message).trim()}`); }
  };
  const listed = listedPaths(JSON.parse(readFileSync(join(root, 'scripts/featureProjects/workingSet/editor-source.json'), 'utf8')));
  const revision = git('rev-parse', '--verify', 'HEAD^{commit}').toString('utf8').trim();
  const committed = new Map();
  for (const entry of git('ls-tree', '-r', '-l', '-z', '--full-tree', revision).toString('utf8').split('\0')) {
    const row = /^100(?:644|755) blob ([a-f0-9]+) +(\d+)\t(.+)$/su.exec(entry);
    if (row) committed.set(row[3], { path: row[3], blob: row[1], bytes: Number(row[2]) });
  }
  const paths = [...[...committed.keys()].filter(isSourceFile), ...listed].sort();
  const files = paths.filter(path => committed.has(path)).map(path => {
    if (path !== 'package.json') return committed.get(path);
    const reduced = rendererPackage(git('cat-file', 'blob', `${revision}:${path}`));
    return { path, blob: blobId(reduced), bytes: reduced.length };
  });
  return { revision, files, missing: paths.filter(path => !committed.has(path)) };
}

export const isCommittedSource = (file, bytes) => bytes.length === file.bytes && blobId(bytes) === file.blob;
