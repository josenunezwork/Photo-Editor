/**
 * Watches an export's own hand-offs so the project record can name each file it wrote (ADR 0307).
 * The wrapped deps behave exactly as the originals: same calls in the same order, same return values, same errors.
 * A file counts as handed off once `download` returned or `write` resolved true; its hash starts then and is never
 * awaited on the export's path, so the record can neither slow nor fail an export.
 */
import { sha256Blob, type Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectExportDeps, ProjectExportWriter } from '@/lib/library/batchExport';

export interface TeeFile {
  readonly photoId: string;
  readonly fileName: string;
  readonly fileDigest: Sha256Hex;
  readonly fileByteLength: number;
}

export interface ExportTee {
  readonly deps: ProjectExportDeps;
  /**
   * Resolves when every started hash has settled. A failed hash, or a file of no known photo, counts in `unhashed`.
   * `handedOff` lists every photo handed off, hashed or not, in hand-off order.
   */
  settle(): Promise<{ readonly files: readonly TeeFile[]; readonly unhashed: number; readonly handedOff: readonly string[] }>;
}

export type ExportWrittenNameResolver = (file: File, plannedName: string) => string | undefined;

const writtenNameResolvers = new WeakMap<object, ExportWrittenNameResolver>();

/**
 * Associates a written-path lookup with an export's `deps` so `teeProjectExport` records the actual path written
 * (including preset folder prefixes and `keep-both` collision renames) without altering `ProjectExportDeps`.
 */
export function setExportWrittenNameResolver(deps: ProjectExportDeps, resolver: ExportWrittenNameResolver): void {
  writtenNameResolvers.set(deps, resolver);
}

/** The default hash reads the file once more, after hand-off. */
export function teeProjectExport(
  deps: ProjectExportDeps,
  hash: (file: File) => Promise<Sha256Hex> = file => sha256Blob(file),
  resolveWrittenName?: ExportWrittenNameResolver,
  onHashed?: (file: TeeFile) => void,
): ExportTee {
  // Weak, so a file the export drops is not held here; only the started hash holds it, until that hash settles.
  const photoOf = new WeakMap<File, string>();
  const actualNameOf = resolveWrittenName ?? writtenNameResolvers.get(deps);
  // One slot per hand-off, so `files` keeps hand-off order whatever order the hashes finish in.
  const slots: (TeeFile | null)[] = [];
  const started: Promise<void>[] = [];
  const handedOffIds: string[] = [];
  let unhashed = 0;

  const handedOff = (file: File, fileName: string): void => {
    const photoId = photoOf.get(file);
    if (photoId === undefined) { unhashed += 1; return; }
    handedOffIds.push(photoId);
    const writtenName = actualNameOf?.(file, fileName) ?? fileName;
    const fileByteLength = file.size;
    let digest: Promise<Sha256Hex>;
    try { digest = hash(file); } catch (error) { digest = Promise.reject(error); }
    const slot = slots.push(null) - 1;
    started.push(digest.then(
      fileDigest => {
        const entry: TeeFile = { photoId, fileName: writtenName, fileDigest, fileByteLength };
        slots[slot] = entry;
        try { onHashed?.(entry); } catch { /* a stream listener's failure never breaks the tee */ }
      },
      () => { unhashed += 1; },
    ));
  };

  const resolveFile: ProjectExportDeps['resolveFile'] = async (ref, current) => {
    const file = await deps.resolveFile(ref, current);
    if (file) photoOf.set(file, ref.id);
    return file;
  };

  const wrapWriter = (writer: ProjectExportWriter): ProjectExportWriter => ({
    write: async (file, fileName, current) => {
      const ok = await writer.write(file, fileName, current);
      if (ok) handedOff(file, fileName);
      return ok;
    },
    ...(writer.finish ? { finish: (current: Parameters<NonNullable<ProjectExportWriter['finish']>>[0]) => writer.finish!(current) } : {}),
    ...(writer.dispose ? { dispose: () => writer.dispose!() } : {}),
  });

  let wrapped: ProjectExportDeps;
  if (deps.delivery) {
    const delivery = deps.delivery;
    wrapped = { ...deps, resolveFile, delivery: { kind: delivery.kind, open: async () => wrapWriter(await delivery.open()) } };
  } else {
    const download = deps.download;
    wrapped = { ...deps, resolveFile, download: async (file, fileName) => { await download(file, fileName); handedOff(file, fileName); } };
  }

  return {
    deps: wrapped,
    settle: async () => {
      // Hashes started while an earlier one settled are waited for too.
      for (let seen = 0; seen < started.length;) {
        const batch = started.slice(seen);
        seen = started.length;
        await Promise.all(batch);
      }
      return { files: slots.filter((entry): entry is TeeFile => entry !== null), unhashed, handedOff: [...handedOffIds] };
    },
  };
}
