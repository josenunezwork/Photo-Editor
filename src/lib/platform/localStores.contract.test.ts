import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOCAL_STORES, localStoreNamed, type LocalStoreKind } from './localStores';

/** The opens with no literal name to read, each checked by hand. A new one fails until it is added here with a reason. */
const NAME_FROM_CALLER: Readonly<Record<string, string>> = {
  'src/engine/documentResourcePage.ts: .open(name': 'the registered `gimpshop-resource-pages-` family',
  'src/lib/automation/studio/storage/studioStorageIntegrity.ts: .open(name': 'the studio database name plus `-integrity`, registered',
  'src/lib/automation/spatial/spatialMaskStore.ts: .open(name': 'a factory; `databaseName` is scanned',
  'src/lib/platform/indexedDb.ts: .open(name': 'the shared opener; `databaseName` is scanned at each caller',
  'src/lib/platform/resourceIntegrityVerify.ts: databaseName = store.databaseName': 'the tile store it checks, which is registered',
  'src/lib/platform/tileStore.ts: .open(databaseName': 'the tile store opener; its default and callers are scanned',
  'src/lib/platform/tileStore.ts: databaseName = this.databaseName': 'as above',
  'src/lib/hosted/localPrivacy.ts: .getDirectoryHandle(store.name': 'the erase, from the registry',
  'src/ui/canvas/pixelOps/regionTileSpillFile.worker.ts: .getDirectoryHandle(directory': 'the registered `gimpshop-undo-spill` folder, which `regionTileSpillStorage.ts` alone names',
  'src/lib/image/libheifWasm.ts: caches.open(name': 'drops one bad file from caches that exist',
  'src/lib/automation/generalImage/collection/collectionEditionDelivery.ts: .getDirectoryHandle(write.groupDirectoryName': 'a folder the person picked on disk',
  'src/lib/automation/generalImage/collection/collectionFilesystem.ts: .getDirectoryHandle(name': 'a folder the person picked on disk',
  'src/lib/automation/generalImage/collection/collectionRevisionSource.ts: .getDirectoryHandle(written.groupDirectoryName': 'a folder the person picked on disk',
  'src/lib/library/safetyCopies/safetyCopyFolder.ts: .getDirectoryHandle(name': 'a folder the person picked on disk',
  'src/ui/hub/pickFolderAsProject.ts: .getDirectoryHandle(entry.name': 'a folder the person picked on disk',
  'src/lib/export/pngSizePack/browserDirectory.ts: .getDirectoryHandle(name': 'a folder the person picked on disk',
  'src/lib/export/pngSizePack/delivery.ts: .getDirectoryHandle(directoryName': 'a folder the person picked on disk',
  'src/ui/projects/batch-export-review-lazy/batchExportDelivery.ts: .getDirectoryHandle(folder': 'a folder the person picked on disk',
  'src/ui/projects/batch-export-review-lazy/batchExportDelivery.ts: .getDirectoryHandle(run.folderName': 'a folder the person picked on disk',
  'src/ui/projects/batch-export-review-lazy/replaceOwnExports.ts: .getDirectoryHandle(name': 'a subfolder of the folder the person picked',
  'src/ui/projects/batch-export-review-lazy/replaceOwnExports.ts: .getDirectoryHandle(part': 'a subfolder of the folder the person picked',
  'src/ui/projects/destinations/window/projectsDestinationsPlan.ts: .getDirectoryHandle(entry.folderName': 'a subfolder of the folder the person picked',
  'src/ui/projects/project-methods-lazy/ProjectRoleMethods.tsx: .getDirectoryHandle(folderName': 'a folder the person picked on disk',
};

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
const sources = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', 'src')
  .filter(file => /\.tsx?$/.test(file) && !/\.test\.|\.harness\.|[Ff]ixture|^src\/(?:test|driver)\//.test(file))
  .map(file => ({ file, text: readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, '') }));

/** Every `const NAME = 'literal'` (or a template's fixed start), by name; a name used twice keeps both values. */
const constants = new Map<string, Set<string>>();
for (const { text } of sources) {
  for (const [, name, value] of text.matchAll(/\bconst (\w+)(?::[^=\n]+)? =\s*['"`]([^'"`$\n]+)/g)) constants.set(name!, (constants.get(name!) ?? new Set()).add(value!));
}

/** The literal starts an argument can have. A constant of the same file wins over an imported one of that name. */
function namesOf(argument: string, text: string): string[] {
  const literal = /^['"`]([^'"`$]+)/.exec(argument);
  if (literal) return [literal[1]!];
  const start = /(?:\?\?\s*)?\b([A-Z][A-Z0-9_]+)\b/.exec(argument)?.[1];
  if (!start) return [];
  const own = new RegExp(`\\bconst ${start}(?::[^=\\n]+)? =\\s*['"\`]([^'"\`$\\n]+)`).exec(text)?.[1];
  const alias = new RegExp(`\\bconst ${start} = ([A-Z][A-Z0-9_]+);`).exec(text)?.[1];
  if (alias) return namesOf(alias, text);
  return own ? [own] : [...constants.get(start) ?? []];
}

const OPENERS: readonly { readonly kind: LocalStoreKind; readonly call: RegExp; readonly when?: RegExp }[] = [
  { kind: 'indexeddb', call: /\.open\(\s*([^,)]+)/g, when: /indexedDB|IDBFactory|indexedDb/ },
  { kind: 'indexeddb', call: /\bdatabaseName(?::\s*|\s*=\s*)([^,;)}\n]+)/g },
  { kind: 'opfs', call: /\.getDirectoryHandle\(\s*([^,)]+)/g },
  { kind: 'cache', call: /\b(?:caches|storage)\.open\(\s*([^,)]+)/g, when: /CacheStorage|\bcaches\b/ },
];

/** What a file opens: the registered or unregistered names, and the arguments no literal could be found for. */
function opened(file: string, text: string) {
  const found: { kind: LocalStoreKind; name: string | null; at: string }[] = [];
  for (const { kind, call, when } of OPENERS) {
    if (when && !when.test(text)) continue;
    for (const [whole, argument] of text.matchAll(call)) {
      if (kind === 'indexeddb' && /\b(?:caches|storage|window|picker)\.open\(/.test(text.slice(Math.max(0, text.indexOf(whole) - 12), text.indexOf(whole) + whole.length))) continue;
      const names = namesOf(argument!.trim(), text);
      if (names.length) for (const name of names) found.push({ kind, name, at: `${file}: ${whole}` });
      else if (!/^(?:string|options\.databaseName$)/.test(argument!.trim())) found.push({ kind, name: null, at: `${file}: ${whole}` });
    }
  }
  return found;
}

describe('the registry of local stores', () => {
  const all = sources.flatMap(({ file, text }) => opened(file, text));

  it('names every database, private folder and cache the app opens', () => {
    expect(all.filter(({ kind, name }) => name !== null && !localStoreNamed(kind, name)).map(({ at }) => at)).toEqual([]);
    const unnamed = all.filter(({ name }) => name === null).map(({ at }) => at);
    expect([...new Set(unnamed)].sort()).toEqual(Object.keys(NAME_FROM_CALLER).sort());
  });

  it('has no entry that nothing opens, so the list cannot rot', () => {
    const text = sources.filter(({ file }) => file !== 'src/lib/platform/localStores.ts').map(source => source.text).join('\n') + readFileSync('public/sw.js', 'utf8');
    const unopened = LOCAL_STORES.filter(store => !('retired' in store) && store.kind !== 'library-table' && store.name !== 'gimpshop-creative-studio-integrity'
      && !text.includes(store.name));
    expect(unopened).toEqual([]);
  });

  it('covers every localStorage and sessionStorage key by its prefix, and the app sets no cookie', () => {
    const outside = sources.flatMap(({ file, text }) => [...text.matchAll(/\.setItem\(\s*([^,\n]+)/g)]
      .flatMap(([, argument]) => namesOf(argument!.trim(), text)).filter(name => !localStoreNamed('key', name)).map(name => `${file}: ${name}`));
    // Any key-like constant in a file that writes storage, since most calls pass a built key.
    const constantsOutside = sources.filter(({ text }) => /\.setItem\(|createLocalRecordList/.test(text)).flatMap(({ file, text }) =>
      [...text.matchAll(/\bconst \w*(?:KEY|KEY_PREFIX|STORAGE_PREFIX|PENDING_PREFIX)\w*(?::[^=\n]+)? =\s*['"`]([^'"`$\n]+)/g)]
        .filter(([, value]) => !localStoreNamed('key', value!)).map(([, value]) => `${file}: ${value}`));
    expect([...outside, ...constantsOutside]).toEqual([]);
    expect(sources.filter(({ text }) => /document\.cookie\s*=|cookieStore\.set/.test(text)).map(({ file }) => file)).toEqual([]);
  });

  it('sees a new store in each form code opens one', () => {
    const bad = (text: string) => opened('src/new.ts', text).filter(({ kind, name }) => name === null || !localStoreNamed(kind, name)).length;
    expect(bad("indexedDB.open('gimpshop-new', 1)")).toBe(1);
    expect(bad("const DB = 'gimpshop-new'; createIndexedDbEnvelope({ databaseName: DB, version: 1 })")).toBe(1);
    expect(bad('const name = make(); globalThis.indexedDB.open(name)')).toBe(1);
    expect(bad("root.getDirectoryHandle('gimpshop-new', { create: true })")).toBe(1);
    expect(bad("caches.open('gimpshop-new')")).toBe(1);
    expect(bad("indexedDB.open('gimpshop-recovery', 1)")).toBe(0);
  });
});
