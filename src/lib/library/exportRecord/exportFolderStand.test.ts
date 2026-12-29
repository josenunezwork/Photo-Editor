import { describe, expect, it } from 'vitest';

import { sha256Blob } from '@/lib/automation/core/digest';
import { planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import { exportNameKey } from '@/lib/library/batchExportNames';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import { lastWrittenNamesOf } from './exportChanged';
import { exportedFilesInFolder, folderBehind, folderStand } from './exportFolderStand';

const SETTINGS = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'title' as const, format: 'jpeg' as const };
const ONE_RUN = [{ folderName: '', nested: false }];

/** A project whose photo content is a word, exported into folders in memory as the app does. */
function world(ids: readonly string[]) {
  const content = new Map(ids.map(id => [id, 'v1']));
  const documents = ids.map(id => ({ id, title: id, addedAt: 0 }));
  const rows: Record<string, unknown>[] = [];
  const delivered = new Map<string, string>();
  const folder = (name: string) => {
    const disk = new Map<string, string>();
    const receipts = new Map<string, ReadonlySet<string>>();
    const directory = {
      name,
      async *keys() { yield* disk.keys(); },
      getFileHandle: async (file: string) => ({ getFile: async () => new File([disk.get(file)!], file) }),
      getDirectoryHandle: async () => { throw new DOMException('Missing', 'NotFoundError'); },
    } as unknown as FileSystemDirectoryHandle;
    return { name, disk, receipts, times: new Map<string, number>(), directory };
  };
  type Folder = ReturnType<typeof folder>;
  const facts = () => ({
    exported: rows, now: new Map(content), outsideFolders: new Set<string>(), isAsLastDelivered: (id: string) => delivered.get(id) === content.get(id),
  });
  const look = async (into: Folder, sent: readonly string[] = []) => {
    const inFolder = await exportedFilesInFolder(into.directory, rows, () => ({ list: async () => into.receipts, writtenAt: async () => into.times }));
    return { inFolder, stand: folderStand(inFolder, facts(), ONE_RUN, documents, new Set(sent)) };
  };
  let at = 0;
  const write = async (into: Folder, wanted: readonly string[], policy: 'replace' | 'keep-both', badge = '') => {
    const { inFolder } = await look(into);
    at += 1;
    const names = planConfiguredBatchExportNames(documents.filter(ref => wanted.includes(ref.id)), 'Shop', SETTINGS, undefined, documents,
      undefined, { preserveCatalogueSequence: true, lastWrittenNames: lastWrittenNamesOf(inFolder) });
    for (const { id, fileName } of names) {
      let name = fileName;
      for (let n = 2; policy === 'keep-both' && into.disk.has(name); n += 1) name = fileName.replace(/\.jpg$/, ` (${n}).jpg`);
      const text = `${id} ${content.get(id)}${badge}`;
      const fileDigest = await sha256Blob(new Blob([text]));
      into.disk.set(name, text);
      into.receipts.set(exportNameKey(name), new Set([fileDigest]));
      into.times.set(exportNameKey(name), at);
      rows.push({ type: 'exported', seq: rows.length + 1, at, refId: id, receiptId: `r${at}`, fileName: name, fileDigest,
        fileByteLength: text.length, contentKey: content.get(id) });
      delivered.set(id, content.get(id)!);
    }
  };
  /** The page's sentence, with receipts kept since the export numbered `since`. */
  const behind = (known: readonly Folder[], since = 1, more: Partial<ReturnType<typeof facts>> = {}) =>
    folderBehind(known.map(({ name, receipts }) => ({ name, files: receipts, since })), { ...facts(), ...more });
  return { content, documents, rows, folder, look, write, facts, behind };
}

describe('changed and names against the picked folder', () => {
  it('exported to A, changed, to B with Keep both, changed, to A with Replace it: A holds one file, the newest', async () => {
    const w = world(['cup']);
    const [a, b] = [w.folder('A'), w.folder('B')];
    await w.write(b, ['cup'], 'keep-both');
    await w.write(a, ['cup'], 'replace');
    w.content.set('cup', 'v2');
    await w.write(b, ['cup'], 'keep-both');
    expect([...b.disk.keys()]).toEqual(['cup.jpg', 'cup (2).jpg']);
    w.content.set('cup', 'v3');
    await w.write(a, ['cup'], 'replace');
    expect([...a.disk]).toEqual([['cup.jpg', 'cup v3']]);
  });

  it('counts a photo that went only to the other folder since, and leaves out one that never was here', async () => {
    const w = world(['cup', 'sofa', 'lamp']);
    const [shop, sale] = [w.folder('Shop'), w.folder('Sale')];
    await w.write(shop, ['cup', 'sofa'], 'replace');
    w.content.set('cup', 'v2');
    await w.write(sale, ['cup', 'lamp'], 'replace');
    // The project says nothing changed; the shop's folder still has the old cup.
    expect(w.documents.every(ref => w.facts().isAsLastDelivered(ref.id))).toBe(true);
    const { stand } = await w.look(shop);
    expect([...stand.changed]).toEqual(['cup']);
    expect([stand.unsure.size, stand.added.size]).toEqual([0, 0]);
    expect((await w.look(sale)).stand.changed.size).toBe(0);
    expect(w.behind([shop, sale])).toEqual({ name: 'Shop', count: 1 });
  });

  it('names a photo that came to the project after the folder was written', async () => {
    const w = world(['cup', 'sofa']);
    const [shop, sale] = [w.folder('Shop'), w.folder('Sale')];
    await w.write(shop, ['cup'], 'replace');
    w.documents[1] = { ...w.documents[1]!, addedAt: 5 };
    await w.write(sale, ['sofa'], 'replace');
    expect([...(await w.look(shop)).stand.added]).toEqual(['sofa']);
  });

  it('names a photo that was held back when the folder was written and now goes out for the first time', async () => {
    const w = world(['cup', 'sofa', 'lamp']);
    const [shop, sale] = [w.folder('Shop'), w.folder('Sale')];
    await w.write(shop, ['cup'], 'replace');
    await w.write(sale, ['lamp'], 'replace');
    // The sofa never went anywhere; the lamp went elsewhere, so leaving it out here was a choice.
    const { stand } = await w.look(shop, ['sofa', 'lamp']);
    expect([[...stand.added], [...stand.here]]).toEqual([['sofa'], ['cup']]);
  });

  it('names every photo a folder lacks, also when the whole project went to another folder since', async () => {
    const w = world(['cup', 'sofa', 'lamp']);
    const [shop, sale] = [w.folder('Shop'), w.folder('Sale')];
    // An export to the shop that stopped before the sofa; the lamp came later. Unchanged photos have the same bytes in both.
    await w.write(shop, ['cup'], 'replace');
    w.documents[2] = { ...w.documents[2]!, addedAt: 1.5 };
    w.content.set('sofa', 'v2');
    await w.write(sale, ['cup', 'sofa', 'lamp'], 'replace');
    const { stand } = await w.look(shop, ['sofa']);
    expect([stand.lastAt, [...stand.added], [...stand.missing]]).toEqual([1, ['lamp'], ['sofa']]);
    shop.times.clear();
    expect((await w.look(shop)).stand.lastAt).toBe(1);
    expect((await w.look(sale)).stand.missing.size).toBe(0);
  });

  it('does not say that no folder is behind when one cannot be judged', async () => {
    const w = world(['cup', 'sofa']);
    const [shop, sale] = [w.folder('Shop'), w.folder('Sale')];
    await w.write(shop, ['cup', 'sofa'], 'replace');
    w.content.set('cup', 'v2');
    await w.write(sale, ['cup', 'sofa'], 'replace');
    // The shop was written before receipts existed, so only the sale is known.
    expect(w.behind([sale], 2)).toBe('unknown');
    expect(w.behind([sale], 2, { outsideFolders: new Set(['r1']) })).toBeNull();
    // Receipts from the start: what the sale does not hold was replaced.
    expect(w.behind([sale])).toBeNull();
    w.rows[0]!.contentKey = null;
    expect(w.behind([shop, sale])).toBe('unknown');
  });

  it('knows a renamed folder by its files, and knows nothing of an empty one or of files somebody changed', async () => {
    const w = world(['cup', 'sofa']);
    const shop = w.folder('Shop');
    await w.write(shop, ['cup', 'sofa'], 'replace');
    w.content.set('cup', 'v2');
    const renamed = w.folder('Shop 2026');
    for (const [name, text] of shop.disk) renamed.disk.set(name, text);
    expect([...(await w.look(renamed)).stand.changed]).toEqual(['cup']);
    renamed.disk.set('sofa.jpg', 'sofa vX');
    renamed.disk.delete('cup.jpg');
    expect((await w.look(renamed)).stand.lastAt).toBeNull();
    expect(folderBehind([], w.facts())).toBe('unknown');
  });

  it('says it cannot tell for a row that does not hold what was written, once the photo went elsewhere', async () => {
    const w = world(['cup']);
    const [shop, sale] = [w.folder('Shop'), w.folder('Sale')];
    await w.write(shop, ['cup'], 'replace');
    w.rows[0]!.contentKey = null;
    expect((await w.look(shop)).stand.unsure.size).toBe(0);
    await w.write(sale, ['cup'], 'replace', ' with a badge');
    const { stand } = await w.look(shop);
    expect([[...stand.unsure], stand.changed.size]).toEqual([['cup'], 0]);
  });
});
