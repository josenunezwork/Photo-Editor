// Saved-Look implementation digest: lane declarations, the accepted-bytes manifest, the digest computation and the landing
// settle step.
//
// The digest in methodLocalCatalog.ts is the identity of saved Looks (projectPhotoPrepStore compares it), so it is never
// regenerated blindly. Lanes never write hashes. A lane that changes a covered file adds one declaration naming the files:
//   entries/declare/<lane>.json         { lane, files, kind: "equivalent" | "identity-change", reason }
// and the landing settle step, on the merged tree, turns the declarations into hashes of the merged bytes:
//   entries/accepted.json               written only by --settle: per covered file, its digest row and accepted bytes
//   entries/settle-receipt.json         written only by --settle: the declarations that turned the base manifest into this one
//   entries/pinned/<path>.json          an extra source pinned to exact bytes outside the digest
//   entries/requalify/<digest>.json     an earlier digest whose Looks must be qualified again
// Read for in-flight lanes, never written any more:
//   entries/equivalent/<path>.json      a whole-file hash judged equivalent to an earlier qualified revision
//   entries/identity-change/<lane>.json a lane-wide identity-change declaration without a file list
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';

export const ENTRIES_DIR = 'scripts/methodLocalDigest/entries';
export const ACCEPTED_FILE = `${ENTRIES_DIR}/accepted.json`;
export const RECEIPT_FILE = `${ENTRIES_DIR}/settle-receipt.json`;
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
/** `epoch` counts identity changes since declarations began; every identity change bumps it, so the digest always moves. */
export interface AcceptedManifest { readonly epoch?: number; readonly rows: readonly AcceptedRow[] }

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

export function parseAcceptedManifest(text: string, where = ACCEPTED_FILE): AcceptedManifest {
  const value = JSON.parse(text) as { rows?: unknown; epoch?: unknown } | null;
  const rows = value?.rows;
  if (!Array.isArray(rows)) throw new Error(`${where}: expected { epoch, rows: [...] }.`);
  const epoch = value?.epoch ?? 0;
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) throw new Error(`${where}: "epoch" must be a non-negative integer.`);
  const seen = new Set<string>();
  return { epoch, rows: rows.map((raw: Record<string, unknown>, index): AcceptedRow => {
    const at = `${where} rows[${index}]`;
    const file = string(raw?.file, at, 'file');
    if (seen.has(file)) throw new Error(`${at}: duplicate file ${file}.`);
    seen.add(file);
    if (raw.retired === true) return { file, row: hex(raw.row, at, 'row', QUALIFIED), retired: true };
    return { file, ...(raw.row === undefined ? {} : { row: hex(raw.row, at, 'row', QUALIFIED) }), accepted: hex(raw.accepted, at, 'accepted') };
  }) };
}

export async function readAcceptedManifest(root: string): Promise<AcceptedManifest | null> {
  const path = join(root, ACCEPTED_FILE);
  return existsSync(path) ? parseAcceptedManifest(await readFile(path, 'utf8')) : null;
}

export const manifestText = (manifest: AcceptedManifest) => JSON.stringify({
  note: 'Written by `vite-node scripts/methodLocalDigest/cli.ts --settle` at landing. Do not edit by hand; declare in entries/declare/.',
  epoch: manifest.epoch ?? 0,
  rows: manifest.rows,
}, null, 2) + '\n';

export const sha256File = async (root: string, file: string) => createHash('sha256').update(await readFile(join(root, file))).digest('hex');
const sha256Text = (text: string) => createHash('sha256').update(text).digest('hex');
// Epoch 0 adds no row, so the digest of every manifest written before epochs existed is unchanged.
const digestOfRows = (rows: readonly (readonly [string, string])[], epoch = 0) => createHash('sha256')
  .update(canonicalStableJson(epoch ? [...rows, ['#epoch', String(epoch)]] : rows, DIGEST_BUDGET)).digest('hex');
/** The digest a manifest commits to: its rows in order, skipping rows not yet in the digest, then its epoch. */
export const manifestDigest = (manifest: AcceptedManifest) =>
  digestOfRows(manifest.rows.flatMap(row => row.row === undefined ? [] : [[row.file, row.row] as const]), manifest.epoch);

/** A manifest that accepts today's bytes for `files`, keeping each legacy-equivalent file's qualified row. */
export async function buildAcceptedManifest(root: string, files: readonly string[], equivalents: readonly EquivalentEntry[]): Promise<AcceptedManifest> {
  const byFile = new Map(equivalents.map(entry => [entry.file, entry]));
  return { epoch: 0, rows: await Promise.all(files.map(async file => {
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
  const declarations = await readDeclarations(root);
  const declared = new Set(declarations.filter(d => d.kind === 'equivalent').flatMap(d => d.files));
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
  const identity = declarations.some(d => d.kind === 'identity-change') || (await readLegacyIdentityDeclarations(root)).length > 0;
  return digestOfRows(rows, (manifest.epoch ?? 0) + (identity ? 1 : 0));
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

interface SettleInput {
  readonly files: readonly string[]; readonly manifest: AcceptedManifest; readonly equivalents: readonly EquivalentEntry[];
  readonly pins: readonly PinnedEntry[]; readonly declarations: readonly Declaration[]; readonly legacyIdentity: readonly IdentityDeclaration[];
}
type SettlePlan = { readonly refused: string } | {
  readonly refused?: undefined; readonly changes: readonly CoveredChange[]; readonly next: AcceptedManifest; readonly isIdentity: boolean;
};

/**
 * The refusal for covered files changed without a declaration. It is the text a lane sees in the catalog test and in
 * `projectMethodFlow.test.ts`, so it names the changed files, the exact file to add, its minimal shape and the rerun.
 */
export function undeclaredChangeMessage(changes: readonly { readonly file: string; readonly change: string }[]): string {
  const files = changes.map(change => change.file);
  return [
    `covered files changed without a declaration in ${ENTRIES_DIR}/declare/: ${changes.map(c => `${c.file} (${c.change})`).join(', ')}`,
    `Fix: add ${ENTRIES_DIR}/declare/<lane>.json naming every covered file your lane changed:`,
    `  ${JSON.stringify({ lane: '<lane>', files, kind: 'equivalent', reason: '<evidence that no saved Look can change>' })}`,
    'Use "kind": "identity-change" instead when saved Looks must be qualified again (scripts/methodLocalDigest/README.md).',
    'Never edit LOCAL_METHOD_IMPLEMENTATION_DIGEST or entries/accepted.json, and never run --settle in a lane.',
    'Then rerun: npx vitest run src/lib/automation/generalImage/methodLocalCatalog.test.ts',
  ].join('\n');
}

/** Why this tree's digest differs from the pinned constant, for an assertion message: runs the settle step read-only. */
export async function digestMismatchMessage(root: string, files: readonly string[]): Promise<string> {
  const settle = await settleImplementationDigest(root, files, { write: false, bases: readBaseAcceptedTexts(root) });
  return settle.status === 'refused' ? settle.reason
    : `the saved-Look digest moved although the settle step would ${settle.status === 'unchanged' ? 'leave it' : 'accept it'}; see scripts/methodLocalDigest/README.md`;
}

/** What settling `input` on this tree's bytes yields, or why it must be refused. `replay` (receipt check) skips the idle-declaration refusals. */
async function planSettle(root: string, input: SettleInput, replay = false): Promise<SettlePlan> {
  const { files, manifest, equivalents, pins, declarations, legacyIdentity } = input;
  const coverable = new Set([...files, ...manifest.rows.map(row => row.file), ...pins.map(pin => pin.file)]);
  for (const d of declarations) {
    const unknown = d.files.filter(file => !coverable.has(file));
    if (unknown.length) return { refused: `declaration ${d.lane} names files the saved-Look digest does not cover: ${unknown.join(', ')}` };
  }
  const changes = await coveredChanges(root, files, manifest, equivalents, pins);
  const changed = new Set(changes.map(change => change.file));
  const named = (file: string) => declarations.some(d => d.files.includes(file));
  // A legacy lane-wide identity-change file names no files, so it covers every listed change (it fails safe: the digest moves).
  const undeclared = changes.filter(change => !change.legacy && !named(change.file) && !(legacyIdentity.length && change.change !== 'pinned'));
  if (undeclared.length) {
    return { refused: undeclaredChangeMessage(undeclared) };
  }
  const identity = declarations.filter(d => d.kind === 'identity-change');
  const idle = identity.filter(d => !d.files.some(file => changed.has(file)));
  if (idle.length && !replay) return { refused: `identity change declared by ${idle.map(d => d.lane).join(', ')} but none of its files changed; declare equivalent or remove the declaration` };
  if (legacyIdentity.length && !replay && !changes.some(change => change.change !== 'pinned')) {
    return { refused: `identity change declared by ${legacyIdentity.map(d => d.lane).join(', ')} but the digest is unchanged; remove the declaration` };
  }
  const isIdentity = identity.length > 0 || legacyIdentity.length > 0;
  const actualOf = new Map(changes.map(change => [change.file, change.actual]));
  if (isIdentity) {
    return { changes, isIdentity, next: { epoch: (manifest.epoch ?? 0) + 1, rows: await Promise.all(files.map(async file => {
      const accepted = actualOf.get(file) ?? await sha256File(root, file);
      return { file, row: accepted, accepted };
    })) } };
  }
  const kept = manifest.rows.flatMap((row): AcceptedRow[] => {
    const change = changes.find(c => c.file === row.file);
    if (!change) return [row];
    if (change.change === 'added') return [{ file: row.file, row: row.row!, accepted: change.actual! }]; // a retired file listed again
    if (change.change === 'removed') return row.row === undefined ? [] : [{ file: row.file, row: row.row, retired: true }];
    return [{ file: row.file, ...(row.row === undefined ? {} : { row: row.row }), accepted: change.actual! }];
  });
  const tracked = new Set(manifest.rows.map(row => row.file));
  const added = changes.filter(c => c.change === 'added' && !tracked.has(c.file)).map((c): AcceptedRow => ({ file: c.file, accepted: c.actual! }));
  return { changes, isIdentity, next: { epoch: manifest.epoch ?? 0, rows: [...kept, ...added] } };
}

interface SettleReceipt {
  readonly base: string; readonly accepted: string;
  readonly declarations: readonly Declaration[]; readonly legacyIdentity: readonly IdentityDeclaration[];
}

/**
 * accepted.json may differ from its merge-base copy only as --settle left it: the receipt names the base text and the result,
 * and replaying its declarations from the base manifest on this tree's bytes must reproduce accepted.json byte for byte. A lane
 * that edits accepted.json (or runs --settle itself) is refused here unless the replay holds, which needs a recorded declaration.
 */
async function verifyAgainstBases(root: string, files: readonly string[], bases: readonly (string | null)[]): Promise<string | null> {
  const known = bases.filter((text): text is string => text !== null);
  if (!known.length) return null; // no base carries accepted.json yet: the change that introduces it
  const current = await readFile(join(root, ACCEPTED_FILE), 'utf8');
  if (known.includes(current)) return null;
  const refuse = `${ACCEPTED_FILE} differs from its merge-base copy without a matching ${RECEIPT_FILE}; it is written only by --settle at landing, declare in ${ENTRIES_DIR}/declare/ instead`;
  if (!existsSync(join(root, RECEIPT_FILE))) return refuse;
  const receipt = JSON.parse(await readFile(join(root, RECEIPT_FILE), 'utf8')) as SettleReceipt;
  const base = known.find(text => sha256Text(text) === receipt?.base);
  if (base === undefined || receipt.accepted !== sha256Text(current) || !Array.isArray(receipt.declarations) || !Array.isArray(receipt.legacyIdentity)) return refuse;
  const plan = await planSettle(root, { files, manifest: parseAcceptedManifest(base, `${ACCEPTED_FILE} (merge base)`),
    equivalents: await readEquivalentEntries(root), pins: await readPinnedEntries(root),
    declarations: receipt.declarations, legacyIdentity: receipt.legacyIdentity }, true);
  return plan.refused !== undefined || manifestText(plan.next) !== current ? refuse : null;
}

/**
 * accepted.json at the merge base of HEAD with each candidate base (GATE_BASE or origin/main, then main): its text, or null
 * where that base has none. Throws when no candidate resolves, so a check without a base fails closed.
 */
export function readBaseAcceptedTexts(root: string): (string | null)[] {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const refs = [...new Set([process.env.GATE_BASE || 'origin/main', 'main'])];
  const texts: (string | null)[] = [];
  for (const ref of refs) {
    let mergeBase: string;
    try { mergeBase = git('merge-base', 'HEAD', ref).trim(); } catch { continue; }
    try { texts.push(git('show', `${mergeBase}:${ACCEPTED_FILE}`)); } catch { texts.push(null); }
  }
  if (!texts.length) throw new Error(`no merge base found for ${refs.join(' or ')}; cannot check ${ACCEPTED_FILE}`);
  return texts;
}

/**
 * Landing step on the merged tree. Every covered file whose bytes differ from the manifest (or its pinned entry) must be named
 * by a pending declaration, a matching legacy equivalent entry, or (for listed files) a legacy identity-change declaration;
 * otherwise the landing is refused. All equivalent: the manifest accepts the merged bytes and the digest stays. Any identity
 * change: the epoch is bumped, the digest is recomputed from the merged bytes and the previous one is requalified. Declarations
 * are then deleted and a receipt records them. `bases` (accepted.json at the merge bases; see readBaseAcceptedTexts) makes
 * the step refuse an accepted.json that --settle did not produce; leave it out only in fixtures without git.
 */
export async function settleImplementationDigest(root: string, files: readonly string[],
  options: { write: boolean; bases?: readonly (string | null)[] }): Promise<SettleResult> {
  const catalogPath = join(root, CATALOG_SOURCE);
  const source = await readFile(catalogPath, 'utf8');
  const pinned = readPinnedConstant(source);
  const manifest = await readAcceptedManifest(root);
  if (!manifest) return { status: 'refused', reason: `${ACCEPTED_FILE} is missing` };
  if (options.bases) {
    const forged = await verifyAgainstBases(root, files, options.bases);
    if (forged) return { status: 'refused', reason: forged };
  }
  if (manifestDigest(manifest) !== pinned) return { status: 'refused', reason: `${ACCEPTED_FILE} does not commit to the pinned digest ${pinned}; it is written only by --settle` };
  const equivalents = await readEquivalentEntries(root);
  const pins = await readPinnedEntries(root);
  const declarations = await readDeclarations(root);
  const legacyIdentity = await readLegacyIdentityDeclarations(root);
  const plan = await planSettle(root, { files, manifest, equivalents, pins, declarations, legacyIdentity });
  if (plan.refused !== undefined) return { status: 'refused', reason: plan.refused };
  const { changes, next, isIdentity } = plan;
  const digest = manifestDigest(next);
  const lanes = [...legacyIdentity.map(d => d.lane), ...declarations.map(d => d.lane)].sort();
  if (options.write) {
    const before = await readFile(join(root, ACCEPTED_FILE), 'utf8');
    const after = manifestText(next);
    await writeFile(join(root, ACCEPTED_FILE), after);
    if (after !== before) {
      const receipt: SettleReceipt = { base: sha256Text(before), accepted: sha256Text(after), declarations, legacyIdentity };
      await writeFile(join(root, RECEIPT_FILE), JSON.stringify(receipt, null, 2) + '\n');
    }
    for (const change of changes.filter(c => c.change === 'pinned')) {
      const pin = pins.find(p => p.file === change.file)!;
      const reason = declarations.filter(d => d.files.includes(change.file)).map(d => `${d.lane}: ${d.reason}`).join('; ') || pin.reason;
      await writeFile(join(root, ENTRIES_DIR, 'pinned', entryFileName(pin.file)),
        JSON.stringify({ file: pin.file, sha256: change.actual, ...(reason ? { reason } : {}) }, null, 2) + '\n');
    }
    if (isIdentity) {
      const identity = declarations.filter(d => d.kind === 'identity-change');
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
