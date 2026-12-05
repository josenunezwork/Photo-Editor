// Saved-Look implementation digest: per-entry judgement files, the digest computation, and the landing settle step.
//
// The digest in methodLocalCatalog.ts is the identity of saved Looks (projectPhotoPrepStore compares it), so it is never
// regenerated blindly. Each judgement lives in its own file under entries/ so parallel lanes add files instead of editing
// one shared list:
//   entries/equivalent/<path>.json      a source revision whose bytes changed without changing any saved-Look output or hold
//   entries/pinned/<path>.json          an extra source pinned to exact bytes outside the digest
//   entries/requalify/<digest>.json     an earlier digest whose Looks must be qualified again
//   entries/identity-change/<lane>.json a lane's declaration that its change alters saved-Look identity; landing consumes it
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalStableJson } from '../../src/lib/automation/core/canonicalJson';

export const ENTRIES_DIR = 'scripts/methodLocalDigest/entries';
export const CATALOG_SOURCE = 'src/lib/automation/generalImage/methodLocalCatalog.ts';
const DIGEST_BUDGET = { maxDepth: 4, maxNodes: 1000, maxStringCodeUnits: 30000, maxUtf8Bytes: 40000 } as const;
const HEX64 = /^[0-9a-f]{64}$/;
const CONSTANT = /export const LOCAL_METHOD_IMPLEMENTATION_DIGEST = '([0-9a-f]{64})';/;
const LANE = /^[a-z0-9][a-z0-9._-]*$/;

export interface EquivalentEntry { readonly file: string; readonly qualified: string; readonly equivalent: string; readonly reason?: string }
export interface PinnedEntry { readonly file: string; readonly sha256: string; readonly reason?: string }
export interface RequalifyEntry { readonly runner: string; readonly implementationDigest: string; readonly op: string }
export interface IdentityDeclaration { readonly lane: string; readonly runner: string; readonly op: string; readonly reason: string }

/** One judgement per file, named after the source path, so two lanes can only collide on the same source. */
export const entryFileName = (sourcePath: string) => `${sourcePath.replaceAll('/', '__')}.json`;

const string = (value: unknown, where: string, field: string): string => {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${where}: "${field}" must be a non-empty string.`);
  return value;
};
const hex = (value: unknown, where: string, field: string, pattern = HEX64): string => {
  const text = string(value, where, field);
  if (!pattern.test(text)) throw new Error(`${where}: "${field}" must be a lowercase sha256 hex digest.`);
  return text;
};
// A qualified hash is whatever an earlier digest committed to; one (src/lib/image/open.ts) is 62 characters and must stay byte-exact.
const QUALIFIED = /^[0-9a-f]{1,64}$/;

async function readKind(root: string, kind: string): Promise<{ name: string; where: string; value: Record<string, unknown> }[]> {
  const dir = join(root, ENTRIES_DIR, kind);
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter(name => name.endsWith('.json')).sort();
  return Promise.all(names.map(async name => {
    const where = `${ENTRIES_DIR}/${kind}/${name}`;
    const value: unknown = JSON.parse(await readFile(join(dir, name), 'utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${where}: expected a JSON object.`);
    return { name, where, value: value as Record<string, unknown> };
  }));
}

export async function readEquivalentEntries(root: string): Promise<EquivalentEntry[]> {
  return (await readKind(root, 'equivalent')).map(({ name, where, value }) => {
    const file = string(value.file, where, 'file');
    if (entryFileName(file) !== name) throw new Error(`${where}: file name must be ${entryFileName(file)}.`);
    return { file, qualified: hex(value.qualified, where, 'qualified', QUALIFIED), equivalent: hex(value.equivalent, where, 'equivalent'),
      ...(value.reason === undefined ? {} : { reason: string(value.reason, where, 'reason') }) };
  }).sort((a, b) => a.file.localeCompare(b.file));
}

export async function readPinnedEntries(root: string): Promise<PinnedEntry[]> {
  return (await readKind(root, 'pinned')).map(({ name, where, value }) => {
    const file = string(value.file, where, 'file');
    if (entryFileName(file) !== name) throw new Error(`${where}: file name must be ${entryFileName(file)}.`);
    return { file, sha256: hex(value.sha256, where, 'sha256'), ...(value.reason === undefined ? {} : { reason: string(value.reason, where, 'reason') }) };
  }).sort((a, b) => a.file.localeCompare(b.file));
}

export async function readRequalifyEntries(root: string): Promise<RequalifyEntry[]> {
  return (await readKind(root, 'requalify')).map(({ name, where, value }) => {
    const implementationDigest = hex(value.implementationDigest, where, 'implementationDigest');
    if (`${implementationDigest}.json` !== name) throw new Error(`${where}: file name must be ${implementationDigest}.json.`);
    return { runner: string(value.runner, where, 'runner'), implementationDigest, op: string(value.op, where, 'op') };
  }).sort((a, b) => a.implementationDigest.localeCompare(b.implementationDigest));
}

export async function readIdentityDeclarations(root: string): Promise<IdentityDeclaration[]> {
  return (await readKind(root, 'identity-change')).map(({ name, where, value }) => {
    const lane = string(value.lane, where, 'lane');
    if (!LANE.test(lane) || `${lane}.json` !== name) throw new Error(`${where}: file name must be <lane>.json for a lowercase lane id.`);
    return { lane, runner: string(value.runner, where, 'runner'), op: string(value.op, where, 'op'), reason: string(value.reason, where, 'reason') };
  }).sort((a, b) => a.lane.localeCompare(b.lane));
}

export const sha256File = async (root: string, file: string) => createHash('sha256').update(await readFile(join(root, file))).digest('hex');

/** The digest the runtime constant must equal: each implementation file's hash, mapped back to its qualified hash when declared equivalent. */
export async function computeImplementationDigest(root: string, files: readonly string[], equivalents: readonly EquivalentEntry[]): Promise<string> {
  const byFile = new Map(equivalents.map(entry => [entry.file, entry]));
  const rows = await Promise.all(files.map(async file => {
    const actual = await sha256File(root, file);
    const compatible = byFile.get(file);
    return [file, compatible?.equivalent === actual ? compatible.qualified : actual];
  }));
  return createHash('sha256').update(canonicalStableJson(rows, DIGEST_BUDGET)).digest('hex');
}

/** Pinned sources whose bytes differ from their judgement file. */
export async function stalePinnedSources(root: string, pins: readonly PinnedEntry[]): Promise<{ file: string; expected: string; actual: string }[]> {
  const rows = await Promise.all(pins.map(async pin => ({ file: pin.file, expected: pin.sha256, actual: await sha256File(root, pin.file) })));
  return rows.filter(row => row.expected !== row.actual);
}

export function readPinnedConstant(source: string): string {
  const match = CONSTANT.exec(source);
  if (!match) throw new Error(`${CATALOG_SOURCE}: LOCAL_METHOD_IMPLEMENTATION_DIGEST literal not found.`);
  return match[1];
}

export type SettleResult =
  | { readonly status: 'unchanged'; readonly digest: string }
  | { readonly status: 'settled'; readonly previous: string; readonly digest: string; readonly lanes: readonly string[] }
  | { readonly status: 'refused'; readonly reason: string };

/**
 * Landing step. Recomputes the digest on the merged tree. A changed digest is written only when a merged lane declared an
 * identity change; the previous digest then joins the requalify entries and the declarations are consumed. A changed
 * digest without a declaration, or a declaration without a change, is refused so the landing stops.
 */
export async function settleImplementationDigest(root: string, files: readonly string[], options: { write: boolean }): Promise<SettleResult> {
  const stalePins = await stalePinnedSources(root, await readPinnedEntries(root));
  if (stalePins.length) return { status: 'refused', reason: `pinned sources changed without a new judgement: ${stalePins.map(pin => pin.file).join(', ')}` };
  const catalogPath = join(root, CATALOG_SOURCE);
  const source = await readFile(catalogPath, 'utf8');
  const pinned = readPinnedConstant(source);
  const digest = await computeImplementationDigest(root, files, await readEquivalentEntries(root));
  const declarations = await readIdentityDeclarations(root);
  if (digest === pinned) {
    if (declarations.length) return { status: 'refused', reason: `identity change declared by ${declarations.map(d => d.lane).join(', ')} but the digest is unchanged; remove the declaration or add an equivalence entry instead` };
    return { status: 'unchanged', digest };
  }
  if (!declarations.length) return { status: 'refused', reason: `saved-Look digest changed (${pinned} -> ${digest}) without an identity-change declaration or equivalence entry` };
  if (options.write) {
    await writeFile(catalogPath, source.replace(CONSTANT, `export const LOCAL_METHOD_IMPLEMENTATION_DIGEST = '${digest}';`));
    const requalify: RequalifyEntry = { runner: declarations.map(d => d.runner).join('; '), implementationDigest: pinned, op: declarations[0].op };
    await writeFile(join(root, ENTRIES_DIR, 'requalify', `${pinned}.json`), JSON.stringify(requalify, null, 2) + '\n');
    await Promise.all(declarations.map(d => rm(join(root, ENTRIES_DIR, 'identity-change', `${d.lane}.json`))));
  }
  return { status: 'settled', previous: pinned, digest, lanes: declarations.map(d => d.lane) };
}
