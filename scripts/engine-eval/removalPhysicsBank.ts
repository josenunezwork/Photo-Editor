import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const forbidden = /holdout|heldout|held[-_]out/i;
export const PHYSICS_CASE_COUNT = 28;

export async function developmentPath(path: string, mayCreate = false): Promise<string> {
  const absolute = resolve(path);
  const check = (value: string) => {
    if (forbidden.test(value)) throw new Error('The physics bank accepts development paths only.');
    return value;
  };
  check(path);
  check(absolute);
  try {
    return check(await realpath(absolute));
  } catch (error) {
    if (!mayCreate || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const link = await lstat(absolute).catch((failure: NodeJS.ErrnoException) => {
      if (failure.code !== 'ENOENT') throw failure;
    });
    const parent = dirname(absolute);
    if (link?.isSymbolicLink()) return developmentPath(resolve(parent, check(await readlink(absolute))), true);
    if (parent === absolute) throw error;
    await developmentPath(parent, true);
    return absolute;
  }
}

export async function readPhysicsCases<T extends { readonly id: string }>(directory: string): Promise<T[]> {
  const manifest = JSON.parse(await readFile(await developmentPath(join(directory, 'cases.json')), 'utf8')) as T[];
  if (manifest.length !== PHYSICS_CASE_COUNT || new Set(manifest.map(item => item.id)).size !== PHYSICS_CASE_COUNT
      || manifest.some(item => !/^v2-[a-z0-9-]+$/.test(item.id))) {
    throw new Error(`Expected ${PHYSICS_CASE_COUNT} unique physics-v2 cases.`);
  }
  return manifest;
}
