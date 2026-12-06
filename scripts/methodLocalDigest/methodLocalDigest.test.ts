import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES } from '@/lib/automation/generalImage/methodLocalCatalog';
import {
  ACCEPTED_FILE, RECEIPT_FILE, CATALOG_SOURCE, ENTRIES_DIR, buildAcceptedManifest, computeImplementationDigest, entryFileName, manifestDigest,
  manifestText, readAcceptedManifest, readDeclarations, readEquivalentEntries, readIdentityDeclarations, readPinnedEntries,
  readBaseAcceptedTexts, readRequalifyEntries, settleImplementationDigest,
} from './methodLocalDigest';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function put(root: string, path: string, text: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}
const catalogText = (digest: string) => `export const X = 1;\nexport const LOCAL_METHOD_IMPLEMENTATION_DIGEST = '${digest}';\n`;
const FILES = ['src/a.ts', 'src/b.ts'] as const;
const catalog = (root: string) => readFile(join(root, CATALOG_SOURCE), 'utf8');

/** A settled tree: a.ts was declared equivalent to an older qualified revision (legacy entry), b.ts and a pinned source. */
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'method-digest-'));
  roots.push(root);
  await put(root, 'src/a.ts', 'a-v2');
  await put(root, 'src/b.ts', 'b-v1');
  await put(root, 'src/c.ts', 'c-v1');
  await put(root, 'src/pinned.ts', 'p-v1');
  await put(root, `${ENTRIES_DIR}/equivalent/${entryFileName('src/a.ts')}`, JSON.stringify({ file: 'src/a.ts', qualified: sha('a-v1'), equivalent: sha('a-v2'), reason: 'comment only' }));
  await put(root, `${ENTRIES_DIR}/pinned/${entryFileName('src/pinned.ts')}`, JSON.stringify({ file: 'src/pinned.ts', sha256: sha('p-v1') }));
  await mkdir(join(root, ENTRIES_DIR, 'requalify'), { recursive: true });
  const manifest = await buildAcceptedManifest(root, FILES, await readEquivalentEntries(root));
  await put(root, ACCEPTED_FILE, manifestText(manifest));
  const digest = manifestDigest(manifest);
  await put(root, CATALOG_SOURCE, catalogText(digest));
  return { root, digest };
}
const declare = (root: string, lane: string, files: readonly string[], kind: 'equivalent' | 'identity-change') =>
  put(root, `${ENTRIES_DIR}/declare/${lane}.json`, JSON.stringify({ lane, files, kind, reason: `${lane} evidence` }));
const legacyIdentity = (root: string, lane: string) => put(root, `${ENTRIES_DIR}/identity-change/${lane}.json`,
  JSON.stringify({ lane, runner: `pre-${lane}`, op: 'frame-subject', reason: 'changes Look output' }));

describe('saved-Look judgement files', () => {
  it('without a manifest, maps a legacy equivalent revision back to its qualified hash', async () => {
    const { root, digest } = await fixture();
    await rm(join(root, ACCEPTED_FILE));
    expect(await computeImplementationDigest(root, FILES, await readEquivalentEntries(root))).toBe(digest);
    await put(root, 'src/a.ts', 'a-v1');
    expect(await computeImplementationDigest(root, FILES, [])).toBe(digest);
  });

  it('rejects an entry whose file name does not name its source, so one source has exactly one judgement file', async () => {
    const { root } = await fixture();
    await put(root, `${ENTRIES_DIR}/equivalent/other.json`, JSON.stringify({ file: 'src/b.ts', qualified: sha('x'), equivalent: sha('y') }));
    await expect(readEquivalentEntries(root)).rejects.toThrow(/file name must be src__b\.ts\.json/);
  });

  it('rejects malformed digests, lane names and declarations', async () => {
    const { root } = await fixture();
    await put(root, `${ENTRIES_DIR}/pinned/${entryFileName('src/b.ts')}`, JSON.stringify({ file: 'src/b.ts', sha256: 'ABC' }));
    await expect(readPinnedEntries(root)).rejects.toThrow(/sha256 hex/);
    await put(root, `${ENTRIES_DIR}/identity-change/Bad Lane.json`, JSON.stringify({ lane: 'Bad Lane', runner: 'r', op: 'shadow', reason: 'x' }));
    await expect(readIdentityDeclarations(root)).rejects.toThrow(/lowercase lane id/);
    await put(root, `${ENTRIES_DIR}/declare/x.json`, JSON.stringify({ lane: 'x', files: [], kind: 'equivalent', reason: 'r' }));
    await expect(readDeclarations(root)).rejects.toThrow(/non-empty array/);
    await put(root, `${ENTRIES_DIR}/declare/x.json`, JSON.stringify({ lane: 'x', files: ['src/b.ts'], kind: 'same', reason: 'r' }));
    await expect(readDeclarations(root)).rejects.toThrow(/"kind"/);
  });
});

describe('landing settle step', () => {
  it('leaves an unchanged tree alone', async () => {
    const { root, digest } = await fixture();
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest });
  });

  it('refuses an undeclared change to a covered file and writes nothing', async () => {
    const { root, digest } = await fixture();
    const before = await readFile(join(root, ACCEPTED_FILE), 'utf8');
    await put(root, 'src/b.ts', 'b-v2');
    expect(await computeImplementationDigest(root, FILES, await readEquivalentEntries(root))).not.toBe(digest);
    const result = await settleImplementationDigest(root, FILES, { write: true });
    expect(result).toMatchObject({ status: 'refused', reason: expect.stringMatching(/src\/b\.ts \(edited\)/) });
    expect(await catalog(root)).toBe(catalogText(digest));
    expect(await readFile(join(root, ACCEPTED_FILE), 'utf8')).toBe(before);
  });

  it('settles two lanes that declared one file equivalent to one hash of the merged bytes, digest unchanged', async () => {
    const { root, digest } = await fixture();
    // Lane x edited the top of b.ts, lane y the bottom; the merged bytes match neither lane's own revision.
    await put(root, 'src/b.ts', 'b-v1 top-from-x bottom-from-y');
    await declare(root, 'lanex', ['src/b.ts'], 'equivalent');
    await declare(root, 'laney', ['src/b.ts', 'src/a.ts'], 'equivalent');
    expect(await computeImplementationDigest(root, FILES, await readEquivalentEntries(root))).toBe(digest);
    await expect(settleImplementationDigest(root, FILES, { write: false }))
      .resolves.toEqual({ status: 'accepted', digest, files: ['src/b.ts'], lanes: ['lanex', 'laney'] });
    expect(await readDeclarations(root)).toHaveLength(2);
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'accepted', digest });
    const rows = (await readAcceptedManifest(root))!.rows;
    expect(rows.find(row => row.file === 'src/b.ts')).toEqual({ file: 'src/b.ts', row: sha('b-v1'), accepted: sha('b-v1 top-from-x bottom-from-y') });
    expect(await catalog(root)).toBe(catalogText(digest));
    expect(await readDeclarations(root)).toEqual([]);
    expect(await readRequalifyEntries(root)).toEqual([]);
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest });
    // A later undeclared edit is still caught against the newly accepted bytes.
    await put(root, 'src/b.ts', 'b-v3');
    await expect(settleImplementationDigest(root, FILES, { write: false })).resolves.toMatchObject({ status: 'refused' });
  });

  it('bumps the digest when an equivalent and an identity-change declaration land together', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/a.ts', 'a-v3');
    await put(root, 'src/b.ts', 'b-v2');
    await declare(root, 'lanex', ['src/a.ts'], 'equivalent');
    await declare(root, 'laney', ['src/b.ts'], 'identity-change');
    expect(await computeImplementationDigest(root, FILES, await readEquivalentEntries(root))).not.toBe(digest);
    const result = await settleImplementationDigest(root, FILES, { write: true });
    expect(result).toMatchObject({ status: 'settled', previous: digest, lanes: ['lanex', 'laney'] });
    const next = (result as { digest: string }).digest;
    expect(next).not.toBe(digest);
    expect(await catalog(root)).toBe(catalogText(next));
    expect(await readRequalifyEntries(root)).toEqual([{ runner: 'Looks qualified before laney', implementationDigest: digest, op: 'frame-subject' }]);
    expect((await readAcceptedManifest(root))!.rows).toEqual(FILES.map((file, i) => {
      const accepted = sha(['a-v3', 'b-v2'][i]);
      return { file, row: accepted, accepted };
    }));
    expect(await readDeclarations(root)).toEqual([]);
    expect(await computeImplementationDigest(root, FILES, await readEquivalentEntries(root))).toBe(next);
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest: next });
  });

  it('still settles a legacy equivalent entry whose hash matches, and refuses one written against another baseline', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/b.ts', 'b-v2');
    await put(root, `${ENTRIES_DIR}/equivalent/${entryFileName('src/b.ts')}`, JSON.stringify({ file: 'src/b.ts', qualified: sha('b-other'), equivalent: sha('b-v2') }));
    await expect(settleImplementationDigest(root, FILES, { write: false })).resolves.toMatchObject({ status: 'refused' });
    await put(root, `${ENTRIES_DIR}/equivalent/${entryFileName('src/b.ts')}`, JSON.stringify({ file: 'src/b.ts', qualified: sha('b-v1'), equivalent: sha('b-v2') }));
    expect(await computeImplementationDigest(root, FILES, await readEquivalentEntries(root))).toBe(digest);
    await expect(settleImplementationDigest(root, FILES, { write: true }))
      .resolves.toEqual({ status: 'accepted', digest, files: ['src/b.ts'], lanes: [] });
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest });
  });

  it('still settles a legacy lane-wide identity-change declaration', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/b.ts', 'b-v2');
    await legacyIdentity(root, 'lanex');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'settled', previous: digest, lanes: ['lanex'] });
    expect(await readRequalifyEntries(root)).toEqual([{ runner: 'pre-lanex', implementationDigest: digest, op: 'frame-subject' }]);
    expect(existsSync(join(root, ENTRIES_DIR, 'identity-change', 'lanex.json'))).toBe(false);
  });

  it('refuses an identity-change declaration whose files did not change', async () => {
    const { root } = await fixture();
    await declare(root, 'lanex', ['src/b.ts'], 'identity-change');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/none of its files changed/) });
    await rm(join(root, ENTRIES_DIR, 'declare', 'lanex.json'));
    await legacyIdentity(root, 'lanex');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/digest is unchanged/) });
  });

  it('refuses a declaration naming a file the digest does not cover', async () => {
    const { root } = await fixture();
    await declare(root, 'lanex', ['src/elsewhere.ts'], 'equivalent');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/src\/elsewhere\.ts/) });
  });

  it('refuses a changed pinned source unless declared, and rewrites its pin when declared', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/pinned.ts', 'p-v2');
    await legacyIdentity(root, 'lanex');
    await put(root, 'src/b.ts', 'b-v2');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/src\/pinned\.ts \(pinned\)/) });
    await rm(join(root, ENTRIES_DIR, 'identity-change', 'lanex.json'));
    await put(root, 'src/b.ts', 'b-v1');
    await declare(root, 'lanex', ['src/pinned.ts'], 'equivalent');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'accepted', digest });
    expect(await readPinnedEntries(root)).toEqual([{ file: 'src/pinned.ts', sha256: sha('p-v2'), reason: 'lanex: lanex evidence' }]);
  });

  it('retires a removed file and tracks an added one without moving the digest, both only when declared', async () => {
    const { root, digest } = await fixture();
    const trimmed = ['src/a.ts', 'src/c.ts'];
    await expect(settleImplementationDigest(root, trimmed, { write: false }))
      .resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/src\/c\.ts \(added\), src\/b\.ts \(removed\)/) });
    await declare(root, 'lanex', ['src/b.ts', 'src/c.ts'], 'equivalent');
    expect(await computeImplementationDigest(root, trimmed, [])).toBe(digest);
    await expect(settleImplementationDigest(root, trimmed, { write: true })).resolves.toMatchObject({ status: 'accepted', digest });
    expect((await readAcceptedManifest(root))!.rows).toEqual([
      { file: 'src/a.ts', row: sha('a-v1'), accepted: sha('a-v2') },
      { file: 'src/b.ts', row: sha('b-v1'), retired: true },
      { file: 'src/c.ts', accepted: sha('c-v1') },
    ]);
    await expect(settleImplementationDigest(root, trimmed, { write: true })).resolves.toEqual({ status: 'unchanged', digest });
    await put(root, 'src/c.ts', 'c-v2');
    await expect(settleImplementationDigest(root, trimmed, { write: false })).resolves.toMatchObject({ status: 'refused' });
  });
});

describe('accepted.json is written only by --settle', () => {
  const acceptedText = (root: string) => readFile(join(root, ACCEPTED_FILE), 'utf8');

  it('refuses a lane that forges accepted bytes for its own edit', async () => {
    const { root } = await fixture();
    const base = await acceptedText(root);
    await put(root, 'src/b.ts', 'b-v2');
    const forged = JSON.parse(base) as { rows: { file: string; accepted: string }[] };
    forged.rows.find(row => row.file === 'src/b.ts')!.accepted = sha('b-v2');
    await put(root, ACCEPTED_FILE, JSON.stringify(forged, null, 2) + '\n');
    // Without the merge-base comparison the forgery passes, which is the hole this guard closes.
    await expect(settleImplementationDigest(root, FILES, { write: false })).resolves.toMatchObject({ status: 'unchanged' });
    await expect(settleImplementationDigest(root, FILES, { write: false, bases: [base] }))
      .resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/differs from its merge-base copy/) });
    await expect(settleImplementationDigest(root, FILES, { write: false, bases: [null, base] })).resolves.toMatchObject({ status: 'refused' });
  });

  it('accepts what --settle wrote from a recorded declaration, and nothing edited after it', async () => {
    const { root, digest } = await fixture();
    const base = await acceptedText(root);
    await put(root, 'src/b.ts', 'b-v2');
    await declare(root, 'lanex', ['src/b.ts'], 'equivalent');
    await expect(settleImplementationDigest(root, FILES, { write: true, bases: [base] })).resolves.toMatchObject({ status: 'accepted', digest });
    expect(existsSync(join(root, RECEIPT_FILE))).toBe(true);
    await expect(settleImplementationDigest(root, FILES, { write: false, bases: [base] })).resolves.toEqual({ status: 'unchanged', digest });
    const settled = await acceptedText(root);
    // A further edit hidden in accepted.json after the settle no longer matches the receipt.
    await put(root, 'src/a.ts', 'a-v3');
    const tampered = JSON.parse(settled) as { rows: { file: string; accepted: string }[] };
    tampered.rows.find(row => row.file === 'src/a.ts')!.accepted = sha('a-v3');
    await put(root, ACCEPTED_FILE, JSON.stringify(tampered, null, 2) + '\n');
    await expect(settleImplementationDigest(root, FILES, { write: false, bases: [base] })).resolves.toMatchObject({ status: 'refused' });
    // A receipt whose declarations were dropped cannot replay the settled bytes either.
    await put(root, 'src/a.ts', 'a-v2');
    await put(root, ACCEPTED_FILE, settled);
    const receipt = JSON.parse(await readFile(join(root, RECEIPT_FILE), 'utf8')) as { declarations: unknown[] };
    await put(root, RECEIPT_FILE, JSON.stringify({ ...receipt, declarations: [] }));
    await expect(settleImplementationDigest(root, FILES, { write: false, bases: [base] })).resolves.toMatchObject({ status: 'refused' });
  });

  it('skips the comparison only when no merge base carries accepted.json yet', async () => {
    const { root } = await fixture();
    await put(root, ACCEPTED_FILE, (await acceptedText(root)).replace('"epoch": 0', '"epoch": 0 '));
    await expect(settleImplementationDigest(root, FILES, { write: false, bases: [null] })).resolves.toMatchObject({ status: 'unchanged' });
  });

  it('reads the merge-base copy through git and fails closed without a base', async () => {
    const { root } = await fixture();
    expect(() => readBaseAcceptedTexts(root)).toThrow(/no merge base/);
    expect(readBaseAcceptedTexts(process.cwd()).length).toBeGreaterThan(0);
  });
});

describe('identity changes always move the digest', () => {
  it('bumps the epoch for an identity change confined to a pinned source, with no legacy or retired rows', async () => {
    const { root, digest } = await fixture();
    await rm(join(root, ENTRIES_DIR, 'equivalent', entryFileName('src/a.ts')));
    await put(root, 'src/a.ts', 'a-v2');
    const manifest = await buildAcceptedManifest(root, FILES, []);
    await put(root, ACCEPTED_FILE, manifestText(manifest));
    const plain = manifestDigest(manifest);
    expect(plain).not.toBe(digest);
    await put(root, CATALOG_SOURCE, catalogText(plain));
    await put(root, 'src/pinned.ts', 'p-v2');
    await declare(root, 'lanex', ['src/pinned.ts'], 'identity-change');
    expect(await computeImplementationDigest(root, FILES, [])).not.toBe(plain);
    const result = await settleImplementationDigest(root, FILES, { write: true });
    expect(result).toMatchObject({ status: 'settled', previous: plain });
    expect((result as { digest: string }).digest).not.toBe(plain);
    expect((await readAcceptedManifest(root))!.epoch).toBe(1);
    expect(await readRequalifyEntries(root)).toEqual([{ runner: 'Looks qualified before lanex', implementationDigest: plain, op: 'frame-subject' }]);
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest: (result as { digest: string }).digest });
  });
});

describe('repository entries', () => {
  it('commit to today\'s pinned digest, and the merged tree settles', async () => {
    const root = process.cwd();
    expect((await readEquivalentEntries(root)).length).toBeGreaterThanOrEqual(37);
    expect((await readPinnedEntries(root)).length).toBeGreaterThanOrEqual(14);
    expect((await readRequalifyEntries(root)).length).toBeGreaterThanOrEqual(13);
    expect(manifestDigest((await readAcceptedManifest(root))!)).toBe(LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    const result = await settleImplementationDigest(root, LOCAL_METHOD_IMPLEMENTATION_FILES, { write: false, bases: readBaseAcceptedTexts(root) });
    expect(result.status, result.status === 'refused' ? result.reason : '').not.toBe('refused');
  });
});
