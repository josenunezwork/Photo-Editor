import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertDevPath } from './calibrationData';
import type { JudgeInput } from './judge';
import type { EvalTaskSplit } from './types';

function sha(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

export function judgeCacheIdentity(input: JudgeInput, judge: string) {
  const rasters = [input.result, input.source, input.original].map(image =>
    image ? [image.width, image.height, sha(image.data)] : null);
  const { id, category, prompt, rubric, cropBoxes, preservationCrops, followup } = input.task;
  const imageHash = sha(JSON.stringify(rasters));
  const rubricHash = sha(JSON.stringify({ id, category, prompt, rubric, cropBoxes, preservationCrops, originalGoal: followup?.originalGoal }));
  return { imageHash, rubricHash, judge, key: sha(JSON.stringify([imageHash, rubricHash, judge])) };
}

async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('Judge cache requires a private ordinary directory.');
}

async function readEntry(path: string): Promise<string | null> {
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o077) !== 0) throw new Error('Judge cache entry is not a private regular file.');
  return readFile(path, 'utf8');
}

export function createJudgeCache(root: string, split: EvalTaskSplit) {
  const pending = new Map<string, Promise<{ readonly value: unknown; readonly hit: boolean }>>();
  let ready: Promise<string> | undefined;

  async function open() {
    assertDevPath(root);
    await privateDirectory(root);
    const resolved = await realpath(root);
    assertDevPath(resolved);
    const directory = join(resolved, split);
    await privateDirectory(directory);
    return directory;
  }

  return {
    async get<T>(identity: ReturnType<typeof judgeCacheIdentity>, parse: (payload: unknown) => T, dispatch: () => Promise<T>) {
      const directory = await (ready ??= open());
      const file = join(directory, identity.key + '.json');
      const existing = pending.get(identity.key);
      if (existing) return { value: parse((await existing).value), hit: true };

      const work = (async () => {
        const saved = await readEntry(file);
        if (saved !== null) {
          const { identity: binding, value } = JSON.parse(saved) as { identity: unknown; value: unknown };
          if (JSON.stringify(binding) !== JSON.stringify(identity)) throw new Error('Judge cache evidence differs from its binding.');
          return { value: parse(value), hit: true };
        }
        const value = parse(await dispatch());
        const temporary = join(directory, randomUUID() + '.pending');
        try {
          await writeFile(temporary, JSON.stringify({ identity, value }), { flag: 'wx', mode: 0o600 });
          await rename(temporary, file);
        } finally {
          await rm(temporary, { force: true });
        }
        return { value, hit: false };
      })();
      pending.set(identity.key, work);
      try {
        return await work;
      } finally {
        pending.delete(identity.key);
      }
    },
  };
}
