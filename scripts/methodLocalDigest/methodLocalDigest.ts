// Saved-Look implementation digest: lane declarations, the accepted-bytes manifest, the digest computation and the landing
// settle step.
//
// The digest in methodLocalCatalog.ts is the identity of saved Looks (projectPhotoPrepStore compares it), so it is never
// regenerated blindly. Lanes never write hashes. A lane that changes a covered file adds one declaration naming the files:
//   entries/declare/<lane>.json         { lane, files, kind: "equivalent" | "identity-change", reason }
// and the landing settle step, on the merged tree, turns the declarations into hashes of the merged bytes:
//   entries/accepted.json               written only by --settle: per covered file, its digest row and accepted bytes
//   entries/pinned/<path>.json          an extra source pinned to exact bytes outside the digest
//   entries/requalify/<digest>.json     an earlier digest whose Looks must be qualified again
// Read for in-flight lanes, never written any more:
//   entries/equivalent/<path>.json      a whole-file hash judged equivalent to an earlier qualified revision
//   entries/identity-change/<lane>.json a lane-wide identity-change declaration without a file list
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';

export const ENTRIES_DIR = 'scripts/methodLocalDigest/entries';
export const ACCEPTED_FILE = `${ENTRIES_DIR}/accepted.json`;
export const CATALOG_SOURCE = 'src/lib/automation/generalImage/methodLocalCatalog.ts';
const DIGEST_BUDGET = { maxDepth: 4, maxNodes: 1000, maxStringCodeUnits: 30000, maxUtf8Bytes: 40000 } as const;
const HEX64 = /^[0-9a-f]{64}$/;
const CONSTANT = /export const LOCAL_METHOD_IMPLEMENTATION_DIGEST = '([0-9a-f]{64})';/;
const LANE = /^[a-z0-9][a-z0-9._-]*$/;
// A digest row is whatever an earlier digest committed to; one (src/lib/image/open.ts) is 62 characters and must stay byte-exact.
const QUALIFIED = /^[0-9a-f]{1,64}$/;
const DEFAULT_OP = 'frame-subject';

export interface EquivalentEntry { readonly file: string; readonly qualified: string; readonly equivalent: string; readonly reason?: string }
export interface PinnedEntry { readonly file: string; readonly sha256: string; readonly reason?: string }
export interface RequalifyEntry { readonly runner: string; readonly implementationDigest: string; readonly op: string }
export interface IdentityDeclaration { readonly lane: string; readonly runner: string; readonly op: string; readonly reason: string }
export type DeclarationKind = 'equivalent' | 'identity-change';
export interface Declaration {
  readonly lane: string; readonly files: readonly string[]; readonly kind: DeclarationKind; readonly reason: string;
  readonly runner?: string; readonly op?: string;
}
/**
 * One covered file in digest order. `row` is the value the digest commits to (absent: listed since the last identity change,
 * tracked but not yet in the digest). `accepted` is the sha256 of the bytes the last settle accepted. A retired row was
 * removed from the list; its row stays frozen in the digest until the next identity change so removal requalifies nothing.
 */
export type AcceptedRow =
  | { readonly file: string; readonly row?: string; readonly accepted: string }
  | { readonly file: string; readonly row: string; readonly retired: true };
export interface AcceptedManifest { readonly rows: readonly AcceptedRow[] }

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
const optional = (value: unknown, where: string, field: string) => value === undefined ? {} : { [field]: string(value, where, field) };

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
      ...optional(value.reason, where, 'reason') };
  }).sort((a, b) => a.file.localeCompare(b.file));
}

export async function readPinnedEntries(root: string): Promise<PinnedEntry[]> {
  return (await readKind(root, 'pinned')).map(({ name, where, value }) => {
    const file = string(value.file, where, 'file');
    if (entryFileName(file) !== name) throw new Error(`${where}: file name must be ${entryFileName(file)}.`);
    return { file, sha256: hex(value.sha256, where, 'sha256'), ...optional(value.reason, where, 'reason') };
  }).sort((a, b) => a.file.localeCompare(b.file));
}

export async function readRequalifyEntries(root: string): Promise<RequalifyEntry[]> {
  return (await readKind(root, 'requalify')).map(({ name, where, value }) => {
    const implementationDigest = hex(value.implementationDigest, where, 'implementationDigest');
    if (`${implementationDigest}.json` !== name) throw new Error(`${where}: file name must be ${implementationDigest}.json.`);
    return { runner: string(value.runner, where, 'runner'), implementationDigest, op: string(value.op, where, 'op') };
  }).sort((a, b) => a.implementationDigest.localeCompare(b.implementationDigest));
}

const laneName = (value: unknown, name: string, where: string) => {
  const lane = string(value, where, 'lane');
  if (!LANE.test(lane) || `${lane}.json` !== name) throw new Error(`${where}: file name must be <lane>.json for a lowercase lane id.`);
  return lane;
};

/** Legacy lane-wide identity-change declarations (entries/identity-change), still settled for lanes started before declarations. */
async function readLegacyIdentityDeclarations(root: string): Promise<IdentityDeclaration[]> {
  return (await readKind(root, 'identity-change')).map(({ name, where, value }) => ({ lane: laneName(value.lane, name, where),
    runner: string(value.runner, where, 'runner'), op: string(value.op, where, 'op'), reason: string(value.reason, where, 'reason') }))
    .sort((a, b) => a.lane.localeCompare(b.lane));
}

export async function readDeclarations(root: string): Promise<Declaration[]> {
  return (await readKind(root, 'declare')).map(({ name, where, value }): Declaration => {
    const lane = laneName(value.lane, name, where);
    if (!Array.isArray(value.files) || value.files.length === 0) throw new Error(`${where}: "files" must be a non-empty array of repository paths.`);
    const files = value.files.map((file, index) => string(file, where, `files[${index}]`));
    const kind = value.kind;
    if (kind !== 'equivalent' && kind !== 'identity-change') throw new Error(`${where}: "kind" must be "equivalent" or "identity-change".`);
    return { lane, files, kind, reason: string(value.reason, where, 'reason'),
      ...optional(value.runner, where, 'runner'), ...optional(value.op, where, 'op') };
  }).sort((a, b) => a.lane.localeCompare(b.lane));
}

const declarationRunner = (d: Declaration) => d.runner ?? `Looks qualified before ${d.lane}`;

/** Every pending identity-change declaration, legacy lane-wide ones and file-level ones alike. */
export async function readIdentityDeclarations(root: string): Promise<IdentityDeclaration[]> {
  const declared = (await readDeclarations(root)).filter(d => d.kind === 'identity-change')
    .map(d => ({ lane: d.lane, runner: declarationRunner(d), op: d.op ?? DEFAULT_OP, reason: d.reason }));
  return [...await readLegacyIdentityDeclarations(root), ...declared].sort((a, b) => a.lane.localeCompare(b.lane));
}

export async function readAcceptedManifest(root: string): Promise<AcceptedManifest | null> {
  const path = join(root, ACCEPTED_FILE);
  if (!existsSync(path)) return null;
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  const rows = (value as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) throw new Error(`${ACCEPTED_FILE}: expected { rows: [...] }.`);
  const seen = new Set<string>();
  return { rows: rows.map((raw: Record<string, unknown>, index): AcceptedRow => {
    const where = `${ACCEPTED_FILE} rows[${index}]`;
    const file = string(raw?.file, where, 'file');
    if (seen.has(file)) throw new Error(`${where}: duplicate file ${file}.`);
    seen.add(file);
    if (raw.retired === true) return { file, row: hex(raw.row, where, 'row', QUALIFIED), retired: true };
    return { file, ...(raw.row === undefined ? {} : { row: hex(raw.row, where, 'row', QUALIFIED) }), accepted: hex(raw.accepted, where, 'accepted') };
  }) };
}

export const manifestText = (manifest: AcceptedManifest) => JSON.stringify({
  note: 'Written by `vite-node scripts/methodLocalDigest/cli.ts --settle` at landing. Do not edit by hand; declare in entries/declare/.',
  rows: manifest.rows,
}, null, 2) + '\n';

export const sha256File = async (root: string, file: string) => createHash('sha256').update(await readFile(join(root, file))).digest('hex');
const digestOfRows = (rows: readonly (readonly [string, string])[]) => createHash('sha256').update(canonicalStableJson(rows, DIGEST_BUDGET)).digest('hex');
/** The digest a manifest commits to: its rows in order, skipping rows not yet in the digest. */
export const manifestDigest = (manifest: AcceptedManifest) =>
  digestOfRows(manifest.rows.flatMap(row => row.row === undefined ? [] : [[row.file, row.row] as const]));

/** A manifest that accepts today's bytes for `files`, keeping each legacy-equivalent file's qualified row. */
export async function buildAcceptedManifest(root: string, files: readonly string[], equivalents: readonly EquivalentEntry[]): Promise<AcceptedManifest> {
  const byFile = new Map(equivalents.map(entry => [entry.file, entry]));
  return { rows: await Promise.all(files.map(async file => {
    const accepted = await sha256File(root, file);
    const legacy = byFile.get(file);
    return { file, row: legacy?.equivalent === accepted ? legacy.qualified : accepted, accepted };
  })) };
}

interface CoveredChange { readonly file: string; readonly change: 'edited' | 'added' | 'removed' | 'pinned'; readonly actual: string | null; readonly legacy: boolean }

/** Covered files whose bytes differ from what the manifest (or a pinned entry) accepted. */
async function coveredChanges(root: string, files: readonly string[], manifest: AcceptedManifest, equivalents: readonly EquivalentEntry[],
  pins: readonly PinnedEntry[]): Promise<CoveredChange[]> {
  const listed = new Set(files);
  const tracked = new Map(manifest.rows.map(row => [row.file, row]));
  const legacyByFile = new Map(equivalents.map(entry => [entry.file, entry]));
  const live = await Promise.all(files.map(async (file): Promise<CoveredChange | null> => {
    const actual = await sha256File(root, file);
    const row = tracked.get(file);
    if (!row || 'retired' in row) return { file, change: 'added', actual, legacy: false };
    if (row.accepted === actual) return null;
    const legacy = legacyByFile.get(file);
    return { file, change: 'edited', actual, legacy: row.row !== undefined && legacy?.equivalent === actual && legacy.qualified === row.row };
  }));
  const removed = manifest.rows.filter(row => !listed.has(row.file) && !('retired' in row))
    .map((row): CoveredChange => ({ file: row.file, change: 'removed', actual: null, legacy: false }));
  const pinned = await Promise.all(pins.map(async (pin): Promise<CoveredChange | null> => {
    const actual = await sha256File(root, pin.file);
    return actual === pin.sha256 ? null : { file: pin.file, change: 'pinned', actual, legacy: false };
  }));
  return [...live, ...removed, ...pinned].filter((change): change is CoveredChange => change !== null);
}

/**
 * The digest the runtime constant must equal on this tree. With a manifest: its rows, where a changed file keeps its row only
 * when a pending equivalent declaration (or a legacy equivalent entry) names it, so an undeclared or identity change moves the
 * digest. Without a manifest (old trees and fixtures): each file's hash, mapped back to its qualified hash when declared equivalent.
 */
export async function computeImplementationDigest(root: string, files: readonly string[], equivalents: readonly EquivalentEntry[]): Promise<string> {
  const manifest = await readAcceptedManifest(root);
  if (!manifest) return manifestDigest(await buildAcceptedManifest(root, files, equivalents));
  const declared = new Set((await readDeclarations(root)).filter(d => d.kind === 'equivalent').flatMap(d => d.files));
  const changes = new Map((await coveredChanges(root, files, manifest, equivalents, [])).map(change => [change.file, change]));
  const rows: (readonly [string, string])[] = [];
  for (const row of manifest.rows) {
    const change = changes.get(row.file);
    if (row.row === undefined) continue;
    // A retired row keeps its frozen value until its file is listed again; re-listing keeps it only when declared equivalent.
    if (!change || change.legacy || declared.has(row.file)) rows.push([row.file, row.row]);
    else if (change.actual !== null) rows.push([row.file, change.actual]);
  }
  const tracked = new Set(manifest.rows.map(row => row.file));
  for (const change of changes.values()) {
    if (change.change === 'added' && !tracked.has(change.file) && !declared.has(change.file)) rows.push([change.file, change.actual!]);
  }
  return digestOfRows(rows);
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
  | { readonly status: 'accepted'; readonly digest: string; readonly files: readonly string[]; readonly lanes: readonly string[] }
  | { readonly status: 'settled'; readonly previous: string; readonly digest: string; readonly lanes: readonly string[] }
  | { readonly status: 'refused'; readonly reason: string };

/**
 * Landing step on the merged tree. Every covered file whose bytes differ from the manifest (or its pinned entry) must be named
 * by a pending declaration, a matching legacy equivalent entry, or (for listed files) a legacy identity-change declaration;
 * otherwise the landing is refused. All equivalent: the manifest accepts the merged bytes and the digest stays. Any identity
 * change: the digest is recomputed from the merged bytes and the previous one is requalified. Declarations are then deleted.
 */
export async function settleImplementationDigest(root: string, files: readonly string[], options: { write: boolean }): Promise<SettleResult> {
  const catalogPath = join(root, CATALOG_SOURCE);
  const source = await readFile(catalogPath, 'utf8');
  const pinned = readPinnedConstant(source);
  const manifest = await readAcceptedManifest(root);
  if (!manifest) return { status: 'refused', reason: `${ACCEPTED_FILE} is missing` };
  if (manifestDigest(manifest) !== pinned) return { status: 'refused', reason: `${ACCEPTED_FILE} does not commit to the pinned digest ${pinned}; it is written only by --settle` };
  const equivalents = await readEquivalentEntries(root);
  const pins = await readPinnedEntries(root);
  const declarations = await readDeclarations(root);
  const legacyIdentity = await readLegacyIdentityDeclarations(root);
  const coverable = new Set([...files, ...manifest.rows.map(row => row.file), ...pins.map(pin => pin.file)]);
  for (const d of declarations) {
    const unknown = d.files.filter(file => !coverable.has(file));
    if (unknown.length) return { status: 'refused', reason: `declaration ${d.lane} names files the saved-Look digest does not cover: ${unknown.join(', ')}` };
  }
  const changes = await coveredChanges(root, files, manifest, equivalents, pins);
  const changed = new Set(changes.map(change => change.file));
  const naming = (file: string) => declarations.filter(d => d.files.includes(file));
  const undeclared = changes.filter(change => !change.legacy && !naming(change.file).length && !(legacyIdentity.length && change.change !== 'pinned'));
  if (undeclared.length) {
    return { status: 'refused', reason: `covered files changed without a declaration in ${ENTRIES_DIR}/declare/: ${undeclared.map(c => `${c.file} (${c.change})`).join(', ')}` };
  }
  const identity = declarations.filter(d => d.kind === 'identity-change');
  const idle = identity.filter(d => !d.files.some(file => changed.has(file)));
  if (idle.length) return { status: 'refused', reason: `identity change declared by ${idle.map(d => d.lane).join(', ')} but none of its files changed; declare equivalent or remove the declaration` };
  if (legacyIdentity.length && !changes.some(change => change.change !== 'pinned')) {
    return { status: 'refused', reason: `identity change declared by ${legacyIdentity.map(d => d.lane).join(', ')} but the digest is unchanged; remove the declaration` };
  }
  const isIdentity = identity.length > 0 || legacyIdentity.length > 0;
  const actualOf = new Map(changes.map(change => [change.file, change.actual]));
  let next: AcceptedManifest;
  if (isIdentity) {
    next = { rows: await Promise.all(files.map(async file => {
      const accepted = actualOf.get(file) ?? await sha256File(root, file);
      return { file, row: accepted, accepted };
    })) };
  } else {
    const kept = manifest.rows.flatMap((row): AcceptedRow[] => {
      const change = changes.find(c => c.file === row.file);
      if (!change) return [row];
      if (change.change === 'added') return [{ file: row.file, row: row.row!, accepted: change.actual! }]; // a retired file listed again
      if (change.change === 'removed') return row.row === undefined ? [] : [{ file: row.file, row: row.row, retired: true }];
      return [{ file: row.file, ...(row.row === undefined ? {} : { row: row.row }), accepted: change.actual! }];
    });
    const tracked = new Set(manifest.rows.map(row => row.file));
    const added = changes.filter(c => c.change === 'added' && !tracked.has(c.file)).map((c): AcceptedRow => ({ file: c.file, accepted: c.actual! }));
    next = { rows: [...kept, ...added] };
  }
  const digest = manifestDigest(next);
  const lanes = [...legacyIdentity.map(d => d.lane), ...declarations.map(d => d.lane)].sort();
  if (options.write) {
    await writeFile(join(root, ACCEPTED_FILE), manifestText(next));
    for (const change of changes.filter(c => c.change === 'pinned')) {
      const pin = pins.find(p => p.file === change.file)!;
      const reason = naming(change.file).map(d => `${d.lane}: ${d.reason}`).join('; ') || pin.reason;
      await writeFile(join(root, ENTRIES_DIR, 'pinned', entryFileName(pin.file)),
        JSON.stringify({ file: pin.file, sha256: change.actual, ...(reason ? { reason } : {}) }, null, 2) + '\n');
    }
    if (isIdentity) {
      await writeFile(catalogPath, source.replace(CONSTANT, `export const LOCAL_METHOD_IMPLEMENTATION_DIGEST = '${digest}';`));
      const runners = [...legacyIdentity.map(d => d.runner), ...identity.map(declarationRunner)];
      const op = legacyIdentity[0]?.op ?? identity.find(d => d.op)?.op ?? DEFAULT_OP;
      const requalify: RequalifyEntry = { runner: runners.join('; '), implementationDigest: pinned, op };
      await writeFile(join(root, ENTRIES_DIR, 'requalify', `${pinned}.json`), JSON.stringify(requalify, null, 2) + '\n');
    }
    await Promise.all([
      ...legacyIdentity.map(d => rm(join(root, ENTRIES_DIR, 'identity-change', `${d.lane}.json`))),
      ...declarations.map(d => rm(join(root, ENTRIES_DIR, 'declare', `${d.lane}.json`))),
    ]);
  }
  if (isIdentity) return { status: 'settled', previous: pinned, digest, lanes };
  if (!changes.length && !declarations.length) return { status: 'unchanged', digest };
  return { status: 'accepted', digest, files: changes.map(change => change.file), lanes };
}
