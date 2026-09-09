import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

function canonicalizePath(candidate) {
  const unresolved = [];
  let probe = candidate;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) return candidate;
    unresolved.unshift(basename(probe));
    probe = parent;
  }
  return resolve(realpathSync(probe), ...unresolved);
}

function isWithin(candidate, parent) {
  const remainder = relative(parent, candidate);
  return remainder === '' || (!remainder.startsWith(`..${sep}`) && remainder !== '..' && !isAbsolute(remainder));
}

/**
 * Resolve and validate a canary output directory before any build child is
 * started. In-repository output is restricted to the ignored .tmp subtree;
 * external output must not already exist, so Vite cannot retain stale files.
 */
export function resolveAgentColocationOutput(repositoryRoot, requested) {
  const canonicalRoot = resolve(realpathSync(repositoryRoot));
  const requestedPath = typeof requested === 'string' ? requested.trim() : '';
  const candidate = requestedPath === ''
    ? join(canonicalRoot, '.tmp', 'agent-colocation-dist')
    : resolve(canonicalRoot, requestedPath);
  const lexicalInRepository = isWithin(candidate, canonicalRoot);
  const canonicalCandidate = canonicalizePath(candidate);
  const physicalTmpRoot = join(canonicalRoot, '.tmp');
  const tmpRoot = canonicalizePath(physicalTmpRoot);

  if (tmpRoot !== physicalTmpRoot || !isWithin(tmpRoot, canonicalRoot)) {
    throw new Error(`Agent colocation output requires an in-repository, non-symlink ${physicalTmpRoot} subtree.`);
  }
  if (lexicalInRepository && !isWithin(canonicalCandidate, canonicalRoot)) {
    throw new Error('Agent colocation output cannot escape the repository through a symlink.');
  }
  if (lexicalInRepository && canonicalCandidate !== candidate) {
    throw new Error('Agent colocation output cannot redirect through an in-repository symlink.');
  }

  if (isWithin(canonicalCandidate, canonicalRoot)) {
    if (!isWithin(canonicalCandidate, tmpRoot) || canonicalCandidate === tmpRoot) {
      throw new Error(`Agent colocation output must be a child of ${tmpRoot}.`);
    }
    return canonicalCandidate;
  }
  if (existsSync(canonicalCandidate)) {
    throw new Error(`Agent colocation external output must be a fresh nonexistent path: ${canonicalCandidate}`);
  }
  return canonicalCandidate;
}
