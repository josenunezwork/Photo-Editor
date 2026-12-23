// Saved-Look code fingerprints: lane declarations, the fingerprint manifest, and the landing settle step.
//
// The digests in methodLocalCatalog.ts are the identity of saved Looks, so they are never regenerated blindly. Lanes never
// write hashes. A lane that changes a covered file adds one declaration naming the files:
//   entries/declare/<lane>.json          { lane, files, kind: "equivalent" | "identity-change", reason }
// and the landing settle step, on the merged tree, turns the declarations into fingerprints of the merged bytes:
//   entries/fingerprints.json            written only by --settle: every accepted content of every covered file, and each part's fingerprint
//   entries/fingerprints-receipt.json    written only by --settle: the declarations that turned the base manifest into this one
// A part's fingerprint is a function of the covered files' bytes and nothing else, so an exact revert brings the old one back.
// Frozen since the split, read for equivalents that landed just before it:
//   entries/accepted.json, entries/settle-receipt.json
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CATALOG_DIGESTS, CODE_PART_NAMES, codeDigest, codePartOf, type CodePart, type FingerprintBaseline, type PartFingerprints } from './codeParts';

const ENTRIES_DIR = 'scripts/methodLocalDigest/entries';
export const FINGERPRINTS_FILE = `${ENTRIES_DIR}/fingerprints.json`;
const RECEIPT_FILE = `${ENTRIES_DIR}/fingerprints-receipt.json`;
const PRE_SPLIT_ACCEPTED_FILE = `${ENTRIES_DIR}/accepted.json`;
const PRE_SPLIT_EPOCH = 76;
const CATALOG_SOURCE = 'src/lib/automation/generalImage/methodLocalCatalog.ts';
const HEX64 = /^[0-9a-f]{64}$/;
const LANE = /^[a-z0-9][a-z0-9._-]*$/;
const constantPattern = (name: string) => new RegExp(`(const ${name}: string = ')([0-9a-f]{64})(';)`);

export interface Declaration {
  readonly lane: string; readonly files: readonly string[]; readonly kind: 'equivalent' | 'identity-change'; readonly reason: string;
}

/**
 * One covered file. `row` is what its part's fingerprint holds for it: the sha256 of the first content with this
 * behaviour, or empty when the file adds nothing (listed as equivalent, or taken off the list as an identity change).
 * `known` maps every content ever accepted to its row, so content seen before needs no declaration.
 */
export interface FingerprintedFile {
  readonly file: string; readonly part: string; readonly row: string; readonly unlisted?: true; readonly known: Readonly<Record<string, string>>;
}
export interface FingerprintManifest { readonly baseline: FingerprintBaseline; readonly parts: PartFingerprints; readonly files: readonly FingerprintedFile[] }

const sha256Text = (text: string) => createHash('sha256').update(text).digest('hex');
const sha256File = async (root: string, file: string) => createHash('sha256').update(await readFile(join(root, file))).digest('hex');

export async function readDeclarations(root: string): Promise<Declaration[]> {
  const dir = join(root, ENTRIES_DIR, 'declare');
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).filter(name => name.endsWith('.json')).sort();
  return Promise.all(names.map(async (name): Promise<Declaration> => {
    const where = `${ENTRIES_DIR}/declare/${name}`;
    const value = JSON.parse(await readFile(join(dir, name), 'utf8')) as Partial<Declaration> | null;
    if (typeof value?.lane !== 'string' || !LANE.test(value.lane) || `${value.lane}.json` !== name) throw new Error(`${where}: file name must be <lane>.json for a lowercase lane id.`);
    if (!Array.isArray(value.files) || !value.files.length || value.files.some(file => typeof file !== 'string' || !file)) throw new Error(`${where}: "files" must be a non-empty array of repository paths.`);
    if (value.kind !== 'equivalent' && value.kind !== 'identity-change') throw new Error(`${where}: "kind" must be "equivalent" or "identity-change".`);
    if (typeof value.reason !== 'string' || !value.reason) throw new Error(`${where}: "reason" must be a non-empty string.`);
    return { lane: value.lane, files: value.files, kind: value.kind, reason: value.reason };
  }));
}

export function parseFingerprints(text: string, where = FINGERPRINTS_FILE): FingerprintManifest {
  const value = JSON.parse(text) as FingerprintManifest | null;
  const parts = (candidate: unknown) => typeof candidate === 'object' && candidate !== null
    && CODE_PART_NAMES.every(name => HEX64.test(String((candidate as Record<string, unknown>)[name])));
  if (!value || !HEX64.test(String(value.baseline?.digest)) || !parts(value.baseline.parts) || !parts(value.parts) || !Array.isArray(value.files)
    || new Set(value.files.map(entry => entry?.file)).size !== value.files.length) throw new Error(`${where}: not a fingerprint manifest.`);
  for (const entry of value.files) {
    const rows = [entry.row, ...Object.values(entry.known ?? {})];
    if (typeof entry.file !== 'string' || typeof entry.part !== 'string' || !Object.keys(entry.known ?? {}).every(key => HEX64.test(key))
      || !rows.every(row => row === '' || HEX64.test(row))) throw new Error(`${where}: invalid entry for ${String(entry.file)}.`);
  }
  return value;
}

export const fingerprintText = (manifest: FingerprintManifest) => JSON.stringify({
  note: 'Written by `vite-node scripts/methodLocalDigest/cli.ts --settle` at landing. Do not edit by hand; declare in entries/declare/.',
  baseline: manifest.baseline, parts: manifest.parts, files: manifest.files,
}, null, 1) + '\n';

function partFingerprints(files: readonly FingerprintedFile[]): PartFingerprints {
  return Object.fromEntries(CODE_PART_NAMES.map(part => [part, sha256Text(JSON.stringify(files
    .filter(entry => entry.part === part && entry.row).map(entry => [entry.file, entry.row]).sort(([a], [b]) => (a! < b! ? -1 : 1))))]));
}

/** The manifest of a tree whose code is taken as the baseline named `digest`. */
export async function baselineManifest(root: string, files: readonly string[], digest: string): Promise<FingerprintManifest> {
  const entries = await Promise.all([...files].sort().map(async (file): Promise<FingerprintedFile> => {
    const bytes = await sha256File(root, file);
    return { file, part: codePartOf(file), row: bytes, known: { [bytes]: bytes } };
  }));
  const parts = partFingerprints(entries);
  return { baseline: { digest, parts }, parts, files: entries };
}

/** Contents declared equivalent to the baseline by lanes that landed under the single digest: file to sha256. */
async function preSplitEquivalents(root: string): Promise<ReadonlyMap<string, string>> {
  const path = join(root, PRE_SPLIT_ACCEPTED_FILE);
  if (!existsSync(path)) return new Map();
  const { epoch, rows } = JSON.parse(await readFile(path, 'utf8')) as { epoch: number; rows: { file: string; accepted?: string }[] };
  // Every identity change under the single digest bumped the epoch, so a later epoch holds more than equivalents.
  if (epoch !== PRE_SPLIT_EPOCH) return new Map();
  return new Map(rows.flatMap(row => row.accepted ? [[row.file, row.accepted] as const] : []));
}

type Change = { readonly file: string; readonly change: 'edited' | 'added' | 'removed' };

/** The refusal a lane sees; maingate reads the first line to declare the files of an automatic revert. */
function undeclaredChangeMessage(changes: readonly Change[]): string {
  return [
    `covered files changed without a declaration in ${ENTRIES_DIR}/declare/: ${changes.map(c => `${c.file} (${c.change})`).join(', ')}`,
    `Fix: add ${ENTRIES_DIR}/declare/<lane>.json naming every covered file your lane changed:`,
    `  ${JSON.stringify({ lane: '<lane>', files: changes.map(c => c.file), kind: 'equivalent', reason: '<evidence that no saved Look can change>' })}`,
    'Use "kind": "identity-change" instead when Looks that run this code must be qualified again (scripts/methodLocalDigest/README.md).',
    'Never edit the digest constants or entries/fingerprints.json, and never run --settle in a lane.',
    'Then rerun: npx vitest run src/lib/automation/generalImage/methodLocalCatalog.test.ts',
  ].join('\n');
}

type Plan = { readonly refused: string } | { readonly refused?: undefined; readonly next: FingerprintManifest; readonly changed: readonly string[] };

/** What the declarations make of this tree's bytes, or why they must be refused. */
async function planSettle(root: string, files: readonly string[], manifest: FingerprintManifest, declarations: readonly Declaration[]): Promise<Plan> {
  const declared = (kind: Declaration['kind']) => new Set(declarations.filter(d => d.kind === kind).flatMap(d => d.files));
  const identity = declared('identity-change'), equivalent = declared('equivalent');
  const preSplit = await preSplitEquivalents(root);
  const listed = new Set(files);
  const byFile = new Map(manifest.files.map(entry => [entry.file, entry]));
  const undeclared: Change[] = [], regrouped: string[] = [], changed: string[] = [];
  const next = await Promise.all([...new Set([...byFile.keys(), ...files])].sort().map(async (file): Promise<FingerprintedFile> => {
    const entry = byFile.get(file);
    if (!listed.has(file)) {
      if (entry!.unlisted || !entry!.row) return { ...entry!, unlisted: true };
      if (!identity.has(file) && !equivalent.has(file)) undeclared.push({ file, change: 'removed' });
      changed.push(file);
      return { ...entry!, row: identity.has(file) ? '' : entry!.row, unlisted: true };
    }
    const bytes = await sha256File(root, file);
    const part = codePartOf(file);
    const moved = entry !== undefined && entry.part !== part;
    if (moved && equivalent.has(file) && !identity.has(file)) regrouped.push(file);
    if (moved && !identity.has(file) && !equivalent.has(file)) undeclared.push({ file, change: 'edited' });
    const seen = entry?.known[bytes];
    if (seen !== undefined) {
      if (moved || seen !== entry!.row) changed.push(file);
      return { file, part, row: seen, known: entry!.known };
    }
    changed.push(file);
    let row = bytes;
    if (!identity.has(file)) {
      if (entry && preSplit.get(file) === bytes) row = Object.values(entry.known)[0]!; // the baseline row, always first
      else if (equivalent.has(file)) row = entry?.row ?? '';
      else undeclared.push({ file, change: entry ? 'edited' : 'added' });
    }
    return { file, part, row, known: { ...entry?.known, [bytes]: row } };
  }));
  if (undeclared.length) return { refused: undeclaredChangeMessage([...new Map(undeclared.map(c => [c.file, c])).values()]) };
  if (regrouped.length) return { refused: `moved to another part of codeParts.ts, which changes what depends on them, so declare identity-change: ${regrouped.join(', ')}` };
  return { changed, next: { baseline: manifest.baseline, parts: partFingerprints(next), files: next } };
}

interface SettleReceipt { readonly base: string; readonly result: string; readonly declarations: readonly Declaration[] }

/**
 * fingerprints.json may differ from its merge-base copy only as --settle left it: replaying the receipt's declarations from
 * the base copy on this tree's bytes must reproduce it exactly, so a lane that edits it (or settles itself) is refused.
 */
async function verifyAgainstBases(root: string, files: readonly string[], current: string, bases: readonly (string | null)[]): Promise<string | null> {
  const known = bases.filter((text): text is string => text !== null);
  if (!known.length || known.includes(current)) return null; // no base carries it yet: the change that introduces it
  const refuse = `${FINGERPRINTS_FILE} differs from its merge-base copy without a matching ${RECEIPT_FILE}; it is written only by --settle at landing, declare in ${ENTRIES_DIR}/declare/ instead`;
  if (!existsSync(join(root, RECEIPT_FILE))) return refuse;
  const receipt = JSON.parse(await readFile(join(root, RECEIPT_FILE), 'utf8')) as SettleReceipt;
  const base = known.find(text => sha256Text(text) === receipt?.base);
  if (base === undefined || receipt.result !== sha256Text(current) || !Array.isArray(receipt.declarations)) return refuse;
  const plan = await planSettle(root, files, parseFingerprints(base, `${FINGERPRINTS_FILE} (merge base)`), receipt.declarations);
  return plan.refused !== undefined || fingerprintText(plan.next) !== current ? refuse : null;
}

/**
 * fingerprints.json at the merge base of HEAD with each candidate base (GATE_BASE or origin/main, then main): its text, or
 * null where that base has none. Throws when no candidate resolves, so a check without a base fails closed.
 */
export function readBaseFingerprintTexts(root: string): (string | null)[] {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const refs = [...new Set([process.env.GATE_BASE || 'origin/main', 'main'])];
  const texts: (string | null)[] = [];
  for (const ref of refs) {
    let mergeBase: string;
    try { mergeBase = git('merge-base', 'HEAD', ref).trim(); } catch { continue; }
    try { texts.push(git('show', `${mergeBase}:${FINGERPRINTS_FILE}`)); } catch { texts.push(null); }
  }
  if (!texts.length) throw new Error(`no merge base found for ${refs.join(' or ')}; cannot check ${FINGERPRINTS_FILE}`);
  return texts;
}

export type SettleResult =
  | { readonly status: 'refused'; readonly reason: string }
  | { readonly status: 'unchanged' }
  /** `movedParts` is empty when every changed file is equivalent: then no saved Look is affected. */
  | { readonly status: 'settled'; readonly files: readonly string[]; readonly movedParts: readonly CodePart[]; readonly lanes: readonly string[] };

/**
 * Landing step on the merged tree. Every covered file whose content was never accepted before must be named by a pending
 * declaration; otherwise the landing is refused. Equivalent content keeps the file's row; an identity change gives it its own,
 * which moves only the parts that hold such a file. Declarations are then deleted and a receipt records them. `bases`
 * (see readBaseFingerprintTexts) refuses a manifest that --settle did not produce; leave it out only in fixtures without git.
 */
export async function settleImplementationDigest(root: string, files: readonly string[],
  options: { write: boolean; bases?: readonly (string | null)[] }): Promise<SettleResult> {
  if (!existsSync(join(root, FINGERPRINTS_FILE))) return { status: 'refused', reason: `${FINGERPRINTS_FILE} is missing` };
  const before = await readFile(join(root, FINGERPRINTS_FILE), 'utf8');
  const manifest = parseFingerprints(before);
  const forged = options.bases && await verifyAgainstBases(root, files, before, options.bases);
  if (forged) return { status: 'refused', reason: forged };
  let source = await readFile(join(root, CATALOG_SOURCE), 'utf8');
  for (const [name, parts] of Object.entries(CATALOG_DIGESTS)) {
    if (constantPattern(name).exec(source)?.[2] !== codeDigest(manifest, parts)) {
      return { status: 'refused', reason: `${name} in ${CATALOG_SOURCE} does not match ${FINGERPRINTS_FILE}; both are written only by --settle` };
    }
  }
  const declarations = await readDeclarations(root);
  const plan = await planSettle(root, files, manifest, declarations);
  if (plan.refused !== undefined) return { status: 'refused', reason: plan.refused };
  const after = fingerprintText(plan.next);
  if (options.write) {
    if (after !== before) {
      for (const [name, parts] of Object.entries(CATALOG_DIGESTS)) source = source.replace(constantPattern(name), `$1${codeDigest(plan.next, parts)}$3`);
      const receipt: SettleReceipt = { base: sha256Text(before), result: sha256Text(after), declarations };
      await writeFile(join(root, FINGERPRINTS_FILE), after);
      await writeFile(join(root, RECEIPT_FILE), JSON.stringify(receipt, null, 2) + '\n');
      await writeFile(join(root, CATALOG_SOURCE), source);
    }
    await Promise.all(declarations.map(d => rm(join(root, ENTRIES_DIR, 'declare', `${d.lane}.json`))));
  }
  if (after === before && !declarations.length) return { status: 'unchanged' };
  return { status: 'settled', files: plan.changed, lanes: declarations.map(d => d.lane),
    movedParts: CODE_PART_NAMES.filter(part => plan.next.parts[part] !== manifest.parts[part]) };
}
