import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from '@/lib/guards';
import { YES_COVERS, type QualityUse } from '@/lib/run/quality/choice';
import { GEMINI_OUTLINE_MODEL, GEMINI_OUTLINE_REVISION } from '../generalImageWorker/geminiOutlineRequest';

/**
 * Which photos left this computer, kept beside the spending records and not in an output folder, because a new output folder
 * must not make a sent photo new again. One small file per photo, named by its hash: it holds no photo name and no answer,
 * only the output folder that has the answer. It is written before the photo leaves, so a run that is killed during a call
 * leaves the photo `unclear` and not forgotten. A photo has one file for the whole of it and one for its crops, since each has
 * its own answer; whether it left at all is asked of both.
 */
export interface SentMark { readonly state: 'unclear' | 'answered'; readonly at: string }

export interface SentPhotos {
  /** The last time this photo left as this kind of thing. A file that cannot be read counts as a call without a clear answer. */
  read(sha256: string): Promise<SentMark | null>;
  /** The last time it left in any way, whole or as a crop: the last call without a clear answer, if there was one. */
  readAny(sha256: string): Promise<SentMark | null>;
  /**
   * Marks the photo as leaving now. `once`: only when it never left before in any way, so of two runs at the same moment at most one gets it.
   * Returns null when it may not leave, or what takes the mark back if nothing left after all.
   */
  leaving(sha256: string, root: string, once: boolean): Promise<(() => Promise<void>) | null>;
  /** A clear answer came back, paid or not, and what was kept of it is in `root`. */
  answered(sha256: string, root: string): Promise<void>;
  /** Copies a paid outline of another output folder into `root` when that has no clear answer of its own. The copy cost nothing here and says so. */
  bring(sha256: string, root: string): Promise<void>;
}

const code = (error: unknown) => error instanceof Error && 'code' in error ? error.code : undefined;

export function sentPhotos(directory: string, sends: QualityUse['sends']): SentPhotos {
  const entry = (sha256: string, kind = sends) => join(directory, createHash('sha256').update(kind + '\n' + sha256).digest('hex') + '.json');
  const load = async (sha256: string, kind = sends): Promise<{ readonly mark: SentMark; readonly root?: string; readonly text?: string } | null> => {
    const path = entry(sha256, kind);
    try {
      const text = await readFile(path, 'utf8'), row: unknown = JSON.parse(text);
      if (isRecord(row) && row.v === 1 && (row.state === 'unclear' || row.state === 'answered') && typeof row.at === 'string' && Number.isFinite(Date.parse(row.at)) && typeof row.root === 'string') {
        return { mark: { state: row.state, at: row.at }, root: row.root, text };
      }
    } catch (error) { if (code(error) === 'ENOENT') return null; }
    return { mark: { state: 'unclear', at: await stat(path).then(info => info.mtime.toISOString(), () => new Date().toISOString()) } };
  };
  const replace = async (path: string, text: string) => {
    const pending = `${path}.${randomUUID()}`;
    await writeFile(pending, text, { mode: 0o600, flag: 'wx' });
    await rename(pending, path);
  };
  const line = (state: SentMark['state'], root: string) => JSON.stringify({ v: 1, state, at: new Date().toISOString(), root });
  const others = YES_COVERS.folder.filter(kind => kind !== sends);
  return {
    read: async sha256 => (await load(sha256))?.mark ?? null,
    async readAny(sha256) {
      const marks = (await Promise.all([sends, ...others].map(kind => load(sha256, kind)))).flatMap(found => found ? [found.mark] : []);
      const unclear = marks.filter(mark => mark.state === 'unclear');
      return (unclear.length ? unclear : marks).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
    },
    async leaving(sha256, root, once) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const path = entry(sha256), before = await load(sha256);
      if (once) {
        try { await writeFile(path, line('unclear', root), { mode: 0o600, flag: 'wx' }); } catch (error) { if (code(error) === 'EEXIST') return null; throw error; }
        // Looked at after the own note is written: of a whole photo and a crop at the same moment, each then sees the other.
        if ((await Promise.all(others.map(kind => load(sha256, kind)))).some(Boolean)) { await unlink(path); return null; }
      } else await replace(path, line('unclear', root));
      return async () => { if (before?.text) await replace(path, before.text); else await unlink(path); };
    },
    async answered(sha256, root) {
      // Failing to write it must not fail the photo that was just paid for: it then stays `unclear`, and is not sent again.
      await replace(entry(sha256), line('answered', root)).catch(() => undefined);
    },
    async bring(sha256, root) {
      try {
        const receipt = async (folder: string): Promise<unknown> => JSON.parse(await readFile(join(folder, 'receipts', sha256 + '.json'), 'utf8'));
        const clear = (value: unknown): value is Record<string, unknown> => isRecord(value) && value.sourceSha256 === sha256 && value.model === GEMINI_OUTLINE_MODEL
          && value.revision === GEMINI_OUTLINE_REVISION && (value.status === 'admitted' || value.status === 'refused');
        if (clear(await receipt(root).catch(() => null))) return;
        const from = (await load(sha256))?.root;
        if (from === undefined || from === root) return;
        const answer = await receipt(from);
        if (!clear(answer)) return;
        if (answer.status === 'admitted') await copyFile(join(from, 'mattes', sha256 + '.png'), join(root, 'mattes', sha256 + '.png'));
        await replace(join(root, 'receipts', sha256 + '.json'), JSON.stringify({ ...answer, chargedMicros: 0, costStatus: 'no-charge', boughtFor: 'another output folder' }, null, 2) + '\n');
      } catch { /* No earlier answer that can be proven. */ }
    },
  };
}
