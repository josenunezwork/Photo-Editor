import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { runControlledProjectExport, type ProjectExportDeps, type ProjectExportWriter } from '@/lib/library/batchExport';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { setExportWrittenNameResolver, teeProjectExport } from './exportTee';

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 10, height: 10, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${index}`, fidelity: 'editable' },
}));
const bytesOf = (ref: LibraryDocumentRef) => `bytes of ${ref.id} ${'x'.repeat(Number(ref.id.slice(6)))}`;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const control = { current: () => true, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {} };

type Kind = 'downloads' | 'folder' | 'zip';
/** Made deps that log every call, so the tee's copy can be compared call for call with the original. */
function madeDeps(kind: Kind, writeResults: boolean[] = []) {
  const log: string[] = [];
  const resolveFile = async (ref: LibraryDocumentRef) => { log.push(`resolve ${ref.id}`); return new File([bytesOf(ref)], `${ref.id}.src`); };
  let writes = 0;
  const writer: ProjectExportWriter = {
    write: async (file, name) => { log.push(`write ${name} ${file.size}`); return writeResults[writes++] ?? true; },
    ...(kind === 'zip' ? { finish: async () => { log.push('finish'); return true; } } : {}),
    dispose: async () => { log.push('dispose'); },
  };
  const deps: ProjectExportDeps = kind === 'downloads'
    ? { resolveFile, download: (file, name) => { log.push(`download ${name} ${file.size}`); } }
    : { resolveFile, delivery: { kind, open: async () => { log.push('open'); return writer; } } };
  return { deps, log };
}

describe('teeProjectExport', () => {
  it.each<Kind>(['downloads', 'folder', 'zip'])('changes nothing about a %s export and names each file it handed off', async kind => {
    const documents = refs(3);
    const plain = madeDeps(kind);
    const plainResult = await runControlledProjectExport(documents, plain.deps, control);
    const teed = madeDeps(kind);
    const tee = teeProjectExport(teed.deps);
    const teedResult = await runControlledProjectExport(documents, tee.deps, control);

    expect(teedResult).toEqual(plainResult);
    expect(teed.log).toEqual(plain.log);
    expect(tee.deps.delivery?.kind).toBe(plain.deps.delivery?.kind);
    const { files, unhashed } = await tee.settle();
    expect(unhashed).toBe(0);
    expect(files).toEqual(documents.map(ref => ({
      photoId: ref.id, fileName: `Photo ${ref.id.slice(6)}.png`, fileDigest: sha(bytesOf(ref)), fileByteLength: bytesOf(ref).length,
    })));
  });

  it('names no file whose write resolved false', async () => {
    const made = madeDeps('folder', [true, false]);
    const tee = teeProjectExport(made.deps);
    const result = await runControlledProjectExport(refs(3), tee.deps, control);
    expect(result.termination).toBe('stopped');
    expect((await tee.settle()).files.map(file => file.photoId)).toEqual(['photo-0']);
  });

  it('passes a throwing write through unchanged and names nothing for it', async () => {
    const error = new Error('disk gone');
    const deps: ProjectExportDeps = { resolveFile: async ref => new File([ref.id], 'a'),
      delivery: { kind: 'folder', open: async () => ({ write: async () => { throw error; } }) } };
    const tee = teeProjectExport(deps);
    const writer = await tee.deps.delivery!.open();
    const file = await tee.deps.resolveFile(refs(1)[0]!, () => true);
    await expect(writer.write(file!, 'a.png', () => true)).rejects.toBe(error);
    expect(await tee.settle()).toEqual({ files: [], unhashed: 0, handedOff: [] });
  });

  it('counts a hash that throws as unhashed and leaves the export untouched', async () => {
    const plain = madeDeps('downloads');
    const plainResult = await runControlledProjectExport(refs(2), plain.deps, control);
    const made = madeDeps('downloads');
    let calls = 0;
    const tee = teeProjectExport(made.deps, async file => { if (calls++ === 0) throw new Error('unreadable'); return sha(await file.text()); });
    expect(await runControlledProjectExport(refs(2), tee.deps, control)).toEqual(plainResult);
    expect(made.log).toEqual(plain.log);
    const settled = await tee.settle();
    expect(settled.unhashed).toBe(1);
    expect(settled.files.map(file => file.photoId)).toEqual(['photo-1']);
    expect(settled.handedOff).toEqual(['photo-0', 'photo-1']);
  });

  it('never awaits a hash on the export path', async () => {
    const made = madeDeps('folder');
    const tee = teeProjectExport(made.deps, () => new Promise(() => {}));
    const result = await runControlledProjectExport(refs(3), tee.deps, control);
    expect(result.delivery?.written).toEqual(['photo-0', 'photo-1', 'photo-2']);
    const raced = await Promise.race([tee.settle().then(() => 'settled'), new Promise(resolve => setTimeout(resolve, 20, 'pending'))]);
    expect(raced).toBe('pending');
  });

  it('counts a handed-off file of no known photo as unhashed', async () => {
    const tee = teeProjectExport({ resolveFile: async () => null, download: () => {} });
    await tee.deps.download!(new File(['x'], 'x'), 'x.png');
    expect(await tee.settle()).toEqual({ files: [], unhashed: 1, handedOff: [] });
  });

  it('passes finish and dispose through and keeps their results', async () => {
    let disposed = 0;
    const deps: ProjectExportDeps = { resolveFile: async () => null,
      delivery: { kind: 'zip', open: async () => ({ write: async () => true, finish: async () => false, dispose: async () => { disposed += 1; } }) } };
    const writer = await teeProjectExport(deps).deps.delivery!.open();
    expect(await writer.finish!(() => true)).toBe(false);
    await writer.dispose!();
    expect(disposed).toBe(1);
    const bare = await teeProjectExport({ resolveFile: async () => null,
      delivery: { kind: 'folder', open: async () => ({ write: async () => true }) } }).deps.delivery!.open();
    expect(bare.finish).toBeUndefined();
    expect(bare.dispose).toBeUndefined();
  });

  it('records the actual written path from setExportWrittenNameResolver (preset prefix and keep-both rename)', async () => {
    const documents = refs(2);
    const made = madeDeps('folder');
    const actualByFile = new WeakMap<File, string>();
    const wrappedDeps: ProjectExportDeps = {
      resolveFile: made.deps.resolveFile,
      delivery: {
        kind: 'folder',
        open: async () => {
          const inner = await made.deps.delivery!.open();
          return {
            ...inner,
            write: async (file, plannedName, current) => {
              const ok = await inner.write(file, plannedName, current);
              if (ok) actualByFile.set(file, plannedName === 'Photo 0.png' ? 'Large/Photo 0 (2).png' : `Large/${plannedName}`);
              return ok;
            },
          };
        },
      },
    };
    setExportWrittenNameResolver(wrappedDeps, file => actualByFile.get(file));
    const tee = teeProjectExport(wrappedDeps);
    await runControlledProjectExport(documents, tee.deps, control);
    const settled = await tee.settle();
    expect(settled.files.map(file => [file.photoId, file.fileName])).toEqual([
      ['photo-0', 'Large/Photo 0 (2).png'],
      ['photo-1', 'Large/Photo 1.png'],
    ]);
  });
});
