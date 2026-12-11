// Folder grants: persistence, fail-closed loading, refused roots and `resolveInside` containment,
// against real temporary folders with real symlinks. Nothing outside os.tmpdir() is touched.

import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createGrantStore,
  displayName,
  FolderError,
  GRANTS_FILE_NAME,
  parseGrantsFile,
  refusedRoot,
  resolveInside,
  type FolderGrantRecord,
  type GrantStoreOptions,
} from './folderGrants';

let base = '';
let options: GrantStoreOptions;

function refuse(path: string): void {
  if (/hold-?out|held-?out/iu.test(path)) throw new Error('refused path');
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-grants-test-')));
  refuse(base);
  mkdirSync(nodePath.join(base, 'userData'));
  mkdirSync(nodePath.join(base, 'home'));
  mkdirSync(nodePath.join(base, 'home', 'engine'));
  mkdirSync(nodePath.join(base, 'photos'));
  options = {
    userDataPath: nodePath.join(base, 'userData'),
    homeDir: nodePath.join(base, 'home'),
    engineDataPath: nodePath.join(base, 'home', 'engine'),
  };
});

afterEach(() => {
  if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true });
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return error instanceof FolderError ? error.desktopCode : 'uncoded';
  }
}

describe('grant store', () => {
  it('round-trips grants through the file, ids are 32 hex, the renderer view has no path', async () => {
    const store = createGrantStore(options);
    const grant = await store.add(nodePath.join(base, 'photos'));
    expect(grant.id).toMatch(/^[0-9a-f]{32}$/u);
    expect(grant).toEqual({ id: grant.id, name: 'photos' });
    expect(JSON.stringify(await store.list())).not.toContain(base);
    // Same folder again: same grant.
    expect(await store.add(nodePath.join(base, 'photos', '.'))).toEqual(grant);

    const reopened = createGrantStore(options);
    expect(await reopened.list()).toEqual([grant]);
    expect((await reopened.get(grant.id)).root).toBe(nodePath.join(base, 'photos'));
    // No temp file left behind by the atomic write.
    expect(readdirSync(options.userDataPath)).toEqual([GRANTS_FILE_NAME]);
  });

  it('fails closed on corrupt JSON and keeps the corrupt bytes aside on the next write', async () => {
    const file = nodePath.join(options.userDataPath, GRANTS_FILE_NAME);
    writeFileSync(file, '{"version":1,"grants":[{"id":"zz"');
    const store = createGrantStore(options);
    expect(await store.list()).toEqual([]);
    expect(await codeOf(store.get('0'.repeat(32)))).toBe('not-found');
    await store.add(nodePath.join(base, 'photos'));
    const names = readdirSync(options.userDataPath);
    expect(names.some(name => name.startsWith(`${GRANTS_FILE_NAME}.corrupt-`))).toBe(true);
  });

  it('fails closed on a well-formed file with any off-shape record', () => {
    const good = { id: 'a'.repeat(32), root: '/Users/dev/Pictures', name: 'Pictures' };
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [good] }))).toEqual([good]);
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [good, { ...good, id: 'b'.repeat(32), extra: 1 }] }))).toBeNull();
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [{ ...good, root: 'relative' }] }))).toBeNull();
    expect(parseGrantsFile(JSON.stringify({ version: 1, grants: [good, good] }))).toBeNull();
    expect(parseGrantsFile(JSON.stringify({ version: 2, grants: [] }))).toBeNull();
    expect(parseGrantsFile('[]')).toBeNull();
  });

  it('refuses system roots, the home folder, userData, the engine folder and their ancestors, and holdout paths', async () => {
    for (const root of ['/', '/Users', '/Volumes', '/System', '/System/Library', '/Library', '/Applications', '/Applications/Utilities']) {
      expect(await refusedRoot(root, options), root).toBe('denied');
    }
    for (const root of [options.homeDir, options.userDataPath, nodePath.join(options.userDataPath, 'x'), options.engineDataPath, base]) {
      expect(await refusedRoot(root, options), root).toBe('denied');
    }
    expect(await refusedRoot('/Users/dev/heldout-set', options)).toBe('denied');
    expect(await refusedRoot('/Users/dev/HoldOut', options)).toBe('denied');
    expect(await refusedRoot(nodePath.join(base, 'photos'), options)).toBeNull();
    expect(await refusedRoot('/Volumes/Card', options)).toBeNull();

    const store = createGrantStore(options);
    expect(await codeOf(store.add(options.userDataPath))).toBe('denied');
    expect(await codeOf(store.add(options.homeDir))).toBe('denied');
    expect(await codeOf(store.add(nodePath.join(base, 'missing')))).toBe('not-found');
    // A symlink to userData resolves to userData and is refused too.
    symlinkSync(options.userDataPath, nodePath.join(base, 'link-to-userdata'));
    expect(await codeOf(store.add(nodePath.join(base, 'link-to-userdata')))).toBe('denied');
    expect(await store.list()).toEqual([]);
  });

  it('forget removes the grant only, never the folder or its files', async () => {
    writeFileSync(nodePath.join(base, 'photos', 'keep.jpg'), 'x');
    const store = createGrantStore(options);
    const grant = await store.add(nodePath.join(base, 'photos'));
    await store.remove(grant.id);
    expect(await store.list()).toEqual([]);
    expect(readFileSync(nodePath.join(base, 'photos', 'keep.jpg'), 'utf8')).toBe('x');
    expect(await codeOf(store.remove(grant.id))).toBe('not-found');
  });

  it('display names carry no slash or NUL and stay within 255', () => {
    expect(displayName('/Users/dev/Pictures')).toBe('Pictures');
    expect(displayName(`/Users/dev/${'n'.repeat(300)}`)).toHaveLength(255);
  });
});

describe('resolveInside', () => {
  let grant: FolderGrantRecord;
  let root = '';

  beforeEach(async () => {
    root = nodePath.join(base, 'photos');
    mkdirSync(nodePath.join(root, 'sub'));
    writeFileSync(nodePath.join(root, 'sub', 'a.jpg'), 'a');
    writeFileSync(nodePath.join(base, 'outside.jpg'), 'secret');
    mkdirSync(nodePath.join(base, 'outside-dir'));
    writeFileSync(nodePath.join(base, 'outside-dir', 'b.jpg'), 'secret');
    const store = createGrantStore(options);
    grant = await store.get((await store.add(root)).id);
  });

  it('resolves a plain file inside', async () => {
    const resolved = await resolveInside(grant, 'sub/a.jpg');
    expect(resolved.absolute).toBe(nodePath.join(root, 'sub', 'a.jpg'));
    expect(resolved.exists).toBe(true);
  });

  it('refuses .., absolute paths and a name 1,025 characters long', async () => {
    for (const path of ['..', '../outside.jpg', 'sub/../../outside.jpg', '/etc/hosts', nodePath.join(base, 'outside.jpg'), 'sub/./a.jpg', '']) {
      expect(await codeOf(resolveInside(grant, path)), path).toBe('bad-request');
    }
    expect(await codeOf(resolveInside(grant, 'n'.repeat(1025), { allowMissing: true }))).toBe('bad-request');
    // 1,024 is within the contract; the file system may still refuse the long leaf, but never with an escape.
    expect(['ok', 'failed', 'not-found']).toContain(await codeOf(resolveInside(grant, `sub/${'n'.repeat(250)}`, { allowMissing: true })));
  });

  it('refuses a symlink file and a symlink folder pointing out', async () => {
    symlinkSync(nodePath.join(base, 'outside.jpg'), nodePath.join(root, 'link.jpg'));
    symlinkSync(nodePath.join(base, 'outside-dir'), nodePath.join(root, 'linkdir'));
    expect(await codeOf(resolveInside(grant, 'link.jpg'))).toBe('denied');
    expect(await codeOf(resolveInside(grant, 'linkdir/b.jpg'))).toBe('denied');
    expect(await codeOf(resolveInside(grant, 'linkdir/new.jpg', { allowMissing: true }))).toBe('denied');
    // Even a symlink leaf that points inside is refused: the leaf is never followed.
    symlinkSync(nodePath.join(root, 'sub', 'a.jpg'), nodePath.join(root, 'inner-link.jpg'));
    expect(await codeOf(resolveInside(grant, 'inner-link.jpg'))).toBe('denied');
  });

  it('handles NFC and NFD names without leaving the root', async () => {
    const nfd = 'café.jpg';
    const nfc = 'café.jpg';
    writeFileSync(nodePath.join(root, nfd), 'u');
    const viaNfd = await resolveInside(grant, nfd);
    expect(viaNfd.absolute.startsWith(root + nodePath.sep)).toBe(true);
    const viaNfc = await resolveInside(grant, nfc, { allowMissing: true });
    expect(viaNfc.absolute.startsWith(root + nodePath.sep)).toBe(true);
  });

  it('a moved or deleted grant folder answers not-found and is never re-created', async () => {
    renameSync(root, nodePath.join(base, 'moved'));
    expect(await codeOf(resolveInside(grant, 'sub/a.jpg'))).toBe('not-found');
    expect(readdirSync(base)).not.toContain('photos');
    // Replaced by a symlink elsewhere: still not-found.
    symlinkSync(nodePath.join(base, 'outside-dir'), root);
    expect(await codeOf(resolveInside(grant, 'b.jpg'))).toBe('not-found');
  });
});
