import { lstat, realpath, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = await realpath(fileURLToPath(import.meta.url));
const repositoryRoot = dirname(dirname(scriptPath));

const legacyArtifactDirectories = [
  'coverage',
  'dist',
  'dist-agentic',
  'test-results',
  'ai-treatment-runs',
  'playwright-report',
];

const artifactDirectories = [
  'coverage',
  'test-results',
  'playwright-report',
  'ai-treatment-runs',
  'ui-census',
];

// The unit gate (`scripts/ci-unit-gate.ts`) writes two files, not directories,
// directly under `.artifacts/`; they are generated evidence like the children
// above and are removed with them.
const artifactFiles = [
  'vitest-report.json',
  'vitest-run.log',
];

function isDirectChild(parent, target) {
  return dirname(target) === parent;
}

async function lstatOrMissing(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function removeOwnedDirectory(path) {
  const entry = await lstatOrMissing(path);
  if (entry === null) {
    return;
  }

  if (!entry.isDirectory() && !entry.isSymbolicLink()) {
    throw new Error(`Refusing to remove non-directory artifact path: ${path}`);
  }

  // fs.rm unlinks a symbolic-link leaf instead of traversing its target.
  await rm(path, { force: false, recursive: entry.isDirectory() });
}

async function removeOwnedFile(path) {
  const entry = await lstatOrMissing(path);
  if (entry === null) {
    return;
  }

  if (!entry.isFile() && !entry.isSymbolicLink()) {
    throw new Error(`Refusing to remove non-file artifact path: ${path}`);
  }

  await rm(path, { force: false, recursive: false });
}

async function cleanLegacyArtifacts() {
  for (const name of legacyArtifactDirectories) {
    const target = resolve(repositoryRoot, name);
    if (!isDirectChild(repositoryRoot, target)) {
      throw new Error(`Refusing an invalid legacy artifact path: ${name}`);
    }
    await removeOwnedDirectory(target);
  }
}

async function cleanRelocatedArtifacts() {
  const artifactRoot = resolve(repositoryRoot, '.artifacts');
  if (!isDirectChild(repositoryRoot, artifactRoot)) {
    throw new Error('Refusing an invalid artifact root.');
  }

  const artifactEntry = await lstatOrMissing(artifactRoot);
  if (artifactEntry === null) {
    return;
  }
  if (artifactEntry.isSymbolicLink()) {
    throw new Error(`Refusing to traverse symbolic-link artifact root: ${artifactRoot}`);
  }
  if (!artifactEntry.isDirectory()) {
    throw new Error(`Refusing non-directory artifact root: ${artifactRoot}`);
  }

  const physicalArtifactRoot = await realpath(artifactRoot);
  if (!isDirectChild(repositoryRoot, physicalArtifactRoot)) {
    throw new Error(`Refusing artifact root outside the repository: ${artifactRoot}`);
  }

  for (const name of artifactDirectories) {
    const target = resolve(physicalArtifactRoot, name);
    if (!isDirectChild(physicalArtifactRoot, target)) {
      throw new Error(`Refusing an invalid relocated artifact path: ${name}`);
    }
    await removeOwnedDirectory(target);
  }

  for (const name of artifactFiles) {
    const target = resolve(physicalArtifactRoot, name);
    if (!isDirectChild(physicalArtifactRoot, target)) {
      throw new Error(`Refusing an invalid relocated artifact path: ${name}`);
    }
    await removeOwnedFile(target);
  }
}

if (process.argv.length !== 2) {
  throw new Error('npm run clean accepts no path arguments.');
}

await cleanLegacyArtifacts();
await cleanRelocatedArtifacts();
