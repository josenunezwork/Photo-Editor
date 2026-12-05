import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_METHOD_IMPLEMENTATION_DIGEST, LOCAL_METHOD_IMPLEMENTATION_FILES } from '@/lib/automation/generalImage/methodLocalCatalog';
import {
  CATALOG_SOURCE, ENTRIES_DIR, computeImplementationDigest, entryFileName, readEquivalentEntries, readIdentityDeclarations,
  readPinnedEntries, readRequalifyEntries, settleImplementationDigest,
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

/** A tree whose pinned constant matches its sources, with a.ts declared equivalent to an older qualified revision. */
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'method-digest-'));
  roots.push(root);
  await put(root, 'src/a.ts', 'a-v2');
  await put(root, 'src/b.ts', 'b-v1');
  await put(root, 'src/pinned.ts', 'p-v1');
  await put(root, `${ENTRIES_DIR}/equivalent/${entryFileName('src/a.ts')}`, JSON.stringify({ file: 'src/a.ts', qualified: sha('a-v1'), equivalent: sha('a-v2'), reason: 'comment only' }));
  await put(root, `${ENTRIES_DIR}/pinned/${entryFileName('src/pinned.ts')}`, JSON.stringify({ file: 'src/pinned.ts', sha256: sha('p-v1') }));
  await mkdir(join(root, ENTRIES_DIR, 'requalify'), { recursive: true });
  const digest = await computeImplementationDigest(root, FILES, await readEquivalentEntries(root));
  await put(root, CATALOG_SOURCE, catalogText(digest));
  return { root, digest };
}
const declare = (root: string, lane: string) => put(root, `${ENTRIES_DIR}/identity-change/${lane}.json`,
  JSON.stringify({ lane, runner: `pre-${lane}`, op: 'frame-subject', reason: 'changes Look output' }));

describe('per-entry saved-Look judgements', () => {
  it('maps an equivalent revision back to its qualified hash', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/a.ts', 'a-v1');
    expect(await computeImplementationDigest(root, FILES, [])).toBe(digest);
    await put(root, 'src/a.ts', 'a-v2');
    expect(await computeImplementationDigest(root, FILES, [])).not.toBe(digest);
  });

  it('rejects an entry whose file name does not name its source, so one source has exactly one judgement file', async () => {
    const { root } = await fixture();
    await put(root, `${ENTRIES_DIR}/equivalent/other.json`, JSON.stringify({ file: 'src/b.ts', qualified: sha('x'), equivalent: sha('y') }));
    await expect(readEquivalentEntries(root)).rejects.toThrow(/file name must be src__b\.ts\.json/);
  });

  it('rejects malformed digests and lane names', async () => {
    const { root } = await fixture();
    await put(root, `${ENTRIES_DIR}/pinned/${entryFileName('src/b.ts')}`, JSON.stringify({ file: 'src/b.ts', sha256: 'ABC' }));
    await expect(readPinnedEntries(root)).rejects.toThrow(/sha256 hex/);
    await put(root, `${ENTRIES_DIR}/identity-change/Bad Lane.json`, JSON.stringify({ lane: 'Bad Lane', runner: 'r', op: 'shadow', reason: 'x' }));
    await expect(readIdentityDeclarations(root)).rejects.toThrow(/lowercase lane id/);
  });
});

describe('landing settle step', () => {
  it('leaves an unchanged tree alone', async () => {
    const { root, digest } = await fixture();
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest });
  });

  it('refuses an identity change that no merged lane declared', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/b.ts', 'b-v2');
    const result = await settleImplementationDigest(root, FILES, { write: true });
    expect(result).toMatchObject({ status: 'refused', reason: expect.stringMatching(/without an identity-change declaration/) });
    expect(await readFile(join(root, CATALOG_SOURCE), 'utf8')).toBe(catalogText(digest));
  });

  it('writes the recomputed digest, requalifies the previous one and consumes the declarations', async () => {
    const { root, digest } = await fixture();
    await put(root, 'src/b.ts', 'b-v2');
    await declare(root, 'lanex');
    await declare(root, 'laney');
    const expected = await computeImplementationDigest(root, FILES, await readEquivalentEntries(root));
    await expect(settleImplementationDigest(root, FILES, { write: false })).resolves.toMatchObject({ status: 'settled', digest: expected });
    expect(await readIdentityDeclarations(root)).toHaveLength(2);
    await expect(settleImplementationDigest(root, FILES, { write: true }))
      .resolves.toEqual({ status: 'settled', previous: digest, digest: expected, lanes: ['lanex', 'laney'] });
    expect(await readFile(join(root, CATALOG_SOURCE), 'utf8')).toBe(catalogText(expected));
    expect(await readRequalifyEntries(root)).toEqual([{ runner: 'pre-lanex; pre-laney', implementationDigest: digest, op: 'frame-subject' }]);
    expect(await readIdentityDeclarations(root)).toEqual([]);
    expect(existsSync(join(root, ENTRIES_DIR, 'identity-change', 'lanex.json'))).toBe(false);
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toEqual({ status: 'unchanged', digest: expected });
  });

  it('refuses a declaration when the digest did not change', async () => {
    const { root } = await fixture();
    await declare(root, 'lanex');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/digest is unchanged/) });
  });

  it('refuses a changed pinned source even when a declaration is present', async () => {
    const { root } = await fixture();
    await put(root, 'src/pinned.ts', 'p-v2');
    await put(root, 'src/b.ts', 'b-v2');
    await declare(root, 'lanex');
    await expect(settleImplementationDigest(root, FILES, { write: true })).resolves.toMatchObject({ status: 'refused', reason: expect.stringMatching(/src\/pinned\.ts/) });
  });
});

describe('repository entries', () => {
  it('reassemble the former inline lists and recompute today\'s pinned digest exactly', async () => {
    const root = process.cwd();
    const equivalents = await readEquivalentEntries(root);
    expect(equivalents.length).toBeGreaterThanOrEqual(37);
    expect((await readPinnedEntries(root)).length).toBeGreaterThanOrEqual(14);
    expect((await readRequalifyEntries(root)).length).toBeGreaterThanOrEqual(13);
    expect(await computeImplementationDigest(root, LOCAL_METHOD_IMPLEMENTATION_FILES, equivalents)).toBe(LOCAL_METHOD_IMPLEMENTATION_DIGEST);
    await expect(settleImplementationDigest(root, LOCAL_METHOD_IMPLEMENTATION_FILES, { write: false }))
      .resolves.toEqual({ status: 'unchanged', digest: LOCAL_METHOD_IMPLEMENTATION_DIGEST });
  });
});
