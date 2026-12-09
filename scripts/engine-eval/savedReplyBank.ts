/**
 * Saved-reply bank: walks a folder of saved receipts, classifies every reply-shaped value before counting it, and
 * records how today's contract treats each unique planner and critic reply. It answers "how does the planner actually
 * answer" for prompt-trim and admission lanes.
 *
 * The admission and schema verdicts use a SYNTHETIC context built from the reply itself (its mode, picks, parts and
 * repair target on a scene with every capability on). It is not the turn's real context: a reply admitted here may
 * have been refused live because its turn did not offer something. A repair or diff reply whose context needs a
 * currentProgram or repair family the reply cannot supply reads `unknown`, never `refused`.
 *
 * The schema check uses `compactPrompt` true, the agy setting the worker passes (modelContract.ts
 * `prepareGeneralImageModelContract` passes `compactLayerProgramPrompt`, which is true for agy), and the default
 * every-operation offer.
 *
 * Output holds counts, relative paths, kinds and verdicts only, never reply text, goal text or previews.
 *
 *   npx vite-node --script scripts/engine-eval/savedReplyBank.ts -- --root <dir> --out <scratch>/bank.json
 */
import { createHash } from 'node:crypto';
import { open, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  describeLayerProgramReplyRejection,
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
  type GeneralImageLayerProgramMode,
  type GeneralImageLayerProgramReply,
  type LayerProgramWirePart,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { parseReviewModelResponse } from '@/lib/automation/generalImage/reviewContract';
import { isEntryModule } from '../lib/isEntryModule';
import { developmentPath } from './removalPhysicsBank';
import { matchesJsonSchema } from './replayLayerProgramAdmission';

export const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const TEXT_EXTENSIONS = ['.json', '.jsonl', '.txt'] as const;
const HELD_OUT_DIR = /holdout|heldout|held-out/iu;
const NEVER_WALKED_DIRS = new Set(['node_modules', '.git']);

export interface DirEntry { readonly name: string; readonly kind: 'file' | 'dir' | 'other' }
export interface BankIo {
  /** Lists one directory. Called only for directories the walk enters. */
  readonly listDir: (path: string) => Promise<readonly DirEntry[]>;
  /** Reads one text file, or null when it is larger than `maxBytes`. Called only for .json, .jsonl and .txt. */
  readonly readText: (path: string, maxBytes: number) => Promise<string | null>;
}

export type ReplyClass = 'planner' | 'wrapper' | 'truncated' | 'admission' | 'critic' | 'other';
type Verdict = 'admitted' | 'refused' | 'unknown';
type Rec = Record<string, unknown>;

export interface BankRow {
  readonly sha: string;
  readonly class: Exclude<ReplyClass, 'wrapper'>;
  readonly kind: string | null;
  readonly mode: string | null;
  readonly path: string;
  readonly seen: number;
  readonly parsed?: boolean | null;
  readonly refusal?: string | null;
  readonly admission?: { readonly off: Verdict; readonly on: Verdict; readonly offReason: string | null; readonly onReason: string | null };
  readonly schema?: { readonly off: boolean | null; readonly on: boolean | null };
  readonly findings?: number | null;
  readonly savedAllowed?: boolean | null;
  readonly savedReasons?: number;
}

const isRec = (value: unknown): value is Rec => !!value && typeof value === 'object' && !Array.isArray(value);

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isRec(value)) {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function isPlannerShaped(value: Rec): boolean {
  if (typeof value.kind !== 'string') return false;
  return value.kind.startsWith('layer-program-') || (value.kind === 'question' && 'question' in value);
}

function isCriticShaped(value: Rec): boolean {
  if (!Array.isArray(value.findings) || 'kind' in value) return false;
  const keys = Object.keys(value);
  return keys.length === 1 || value.findings.some(item => isRec(item) && ('layerId' in item || 'l' in item));
}

/** The text a wrapper carries, or null when the value is not a wrapper. */
function wrapperText(value: Rec): string | null {
  if ('role' in value && typeof value.text === 'string') return value.text;
  if ('request' in value && typeof value.response === 'string') return value.response;
  if (value.type === 'output_text' && typeof value.text === 'string') return value.text;
  return null;
}

function parseText(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/u.exec(trimmed);
  for (const candidate of fenced ? [trimmed, fenced[1]!] : [trimmed]) {
    try { return { ok: true, value: JSON.parse(candidate) }; } catch { /* next */ }
  }
  return { ok: false };
}

export function modeOfKind(kind: string): GeneralImageLayerProgramMode | null {
  switch (kind) {
    case 'layer-program-plan': case 'layer-program-cannot-meet': case 'question': return 'plan';
    case 'layer-program-diff': return 'diff';
    case 'layer-program-repair': case 'layer-program-repair-findings': return 'repair';
    case 'layer-program-point': return 'point';
    case 'layer-program-review': case 'layer-program-rank': return 'review';
    default: return null;
  }
}

// ── synthetic context ──────────────────────────────────────────────────────────────────────────────────────────
const FULL_BOX = Object.freeze({ left: 0, top: 0, right: 10000, bottom: 10000 });

function collectRefs(value: unknown, picks: Set<number>, parts: Set<string>): void {
  if (Array.isArray(value)) { for (const item of value) collectRefs(item, picks, parts); return; }
  if (!isRec(value)) return;
  if (Number.isInteger(value.pick) && (value.pick as number) > 0) picks.add(value.pick as number);
  if (typeof value.part === 'string') parts.add(value.part);
  for (const item of Object.values(value)) collectRefs(item, picks, parts);
}

function definedQueryIds(value: unknown, ids: Set<string>): void {
  if (Array.isArray(value)) { for (const item of value) definedQueryIds(item, ids); return; }
  if (!isRec(value)) return;
  if (Array.isArray(value.queries)) for (const q of value.queries) if (isRec(q) && typeof q.id === 'string') ids.add(q.id);
  for (const item of Object.values(value)) definedQueryIds(item, ids);
}

/** A scene with every capability on and one part per pick or part id the reply names (query ids excluded). */
export function syntheticScene(raw: Rec, options: { readonly marked?: boolean; readonly perspective?: boolean } = {}): LayerProgramWireScene {
  const picks = new Set<number>();
  const parts = new Set<string>();
  const queryIds = new Set<string>();
  collectRefs(raw, picks, parts);
  definedQueryIds(raw, queryIds);
  const wireParts: LayerProgramWirePart[] = [
    ...[...picks].sort((a, b) => a - b).map(pick => ({ pick, id: `pick-${pick}`, kind: 'product', label: 'part', box: FULL_BOX, reliable: true })),
    ...[...parts].filter(id => !queryIds.has(id)).sort().map(id => ({ id, kind: 'region', label: 'part', box: FULL_BOX, reliable: true })),
  ];
  return {
    native: { width: 2000, height: 2000 },
    working: { width: 1000, height: 1000 },
    backdrop: 'plain',
    subject: { x: 100, y: 100, width: 800, height: 800 },
    tilt: 0,
    corners: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
    logoReference: true,
    toneReference: true,
    upscale: true,
    ...(options.perspective ? { perspective: true as const } : {}),
    ...(options.marked ? { hasUserMask: true as const } : {}),
    markRemoval: true,
    localSkills: 'qualified',
    localSkillSegmentation: true,
    semanticSegmentation: true,
    inpaintDonorAvailable: true,
    inpaintLamaAvailable: true,
    generativeEditAvailable: true,
    parts: wireParts,
  };
}

function program(pre: LayerProgram['pre'], reframe: LayerProgram['reframe']): LayerProgram {
  return { programId: 'bank', sourceSha256: '0'.repeat(64), steerEpoch: 0, intent: [], queries: [], pre, reframe, post: [], attempts: [] };
}

/** The context a reply's own fields can supply, or null when its mode needs one they cannot (admission `unknown`). */
export function syntheticContext(raw: Rec, reply: GeneralImageLayerProgramReply | null): GeneralImageLayerProgramContext | null {
  const kind = typeof raw.kind === 'string' ? raw.kind : '';
  const usesPerspective = isRec(raw.reframe) && raw.reframe.kind === 'perspective';
  const scene = syntheticScene(raw, { marked: !usesPerspective, perspective: usesPerspective });
  const base = { scene, refusedRungs: [] as string[] };
  if (kind === 'question' || kind === 'layer-program-plan' || kind === 'layer-program-cannot-meet') return { mode: 'plan', ...base };
  if (!reply) return kind.startsWith('layer-program-') ? { mode: modeOfKind(kind) ?? 'plan', ...base } : null;
  switch (reply.kind) {
    case 'layer-program-point': {
      const candidatePicks = reply.selectedPick === null ? [] : [{ pick: reply.selectedPick, label: 'part', box: FULL_BOX }];
      return { mode: 'point', ...base, point: { queryId: reply.queryId, query: { kind: 'find', noun: 'part', count: 'one' }, candidatePicks } };
    }
    case 'layer-program-review':
      if (reply.resolutions || reply.groundingPicks) return null;
      return { mode: 'review', ...base, review: { instructions: 'Review.', allowedLayerIds: [] } };
    case 'layer-program-repair': {
      const target = reply.replacementLayers.find(layer => layer.id === reply.targetLayerId);
      const reframeTarget = (reply.targetLayerId === 'reframe' || reply.targetLayerId === '__reframe__') && reply.reframe !== null;
      if (!target && !reframeTarget) return null;
      const current = target ? program([target], null) : program([], reply.reframe);
      const doubt = { layerId: reply.targetLayerId, primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Repair.' } as const;
      return {
        mode: 'repair', ...base, currentProgram: current,
        repair: { targetLayerId: reply.targetLayerId, doubt, triedRungs: [], frozenLayerIds: [], replayLayerIds: [] },
      };
    }
    default:
      // repair-findings needs openFindings, diff needs currentProgram, rank needs candidate labels: none come from the reply.
      return null;
  }
}

// ── classification ─────────────────────────────────────────────────────────────────────────────────────────────
interface Seen { readonly cls: Exclude<ReplyClass, 'wrapper'>; readonly value: unknown; readonly paths: string[] }

export interface BankTotals {
  documents: { read: number; tooLarge: number; unparsable: number };
  wrappers: { occurrences: number; unparsedText: number };
  occurrences: Record<Exclude<ReplyClass, 'wrapper'>, number>;
}

class Collector {
  readonly bySha = new Map<string, Seen>();
  readonly totals: BankTotals = {
    documents: { read: 0, tooLarge: 0, unparsable: 0 },
    wrappers: { occurrences: 0, unparsedText: 0 },
    occurrences: { planner: 0, truncated: 0, admission: 0, critic: 0, other: 0 },
  };

  private keep(cls: Seen['cls'], value: unknown, path: string, identity: string = canonicalJson(value)): void {
    this.totals.occurrences[cls] += 1;
    const sha = sha256(`${cls}\n${identity}`);
    const seen = this.bySha.get(sha);
    if (seen) seen.paths.push(path);
    // Only replies keep their value (to judge them); admission records keep the verdict fields, others nothing.
    else this.bySha.set(sha, { cls, value: cls === 'planner' || cls === 'critic' ? value : cls === 'admission' ? pickAdmission(value) : null, paths: [path] });
  }

  /** Classifies one value; returns true when it was reply-shaped (so the walk does not descend into it). */
  classify(value: unknown, path: string): boolean {
    if (!isRec(value)) return false;
    const text = wrapperText(value);
    if (text !== null) {
      // A wrapper is never a reply: its text is parsed and the inner value classified on its own.
      this.totals.wrappers.occurrences += 1;
      const parsed = parseText(text);
      if (!parsed.ok) {
        if (value.truncated === true) this.keep('truncated', null, path, `truncated:${text}`);
        else { this.totals.wrappers.unparsedText += 1; this.keep('other', null, path, `text:${text}`); }
      } else if (!this.classify(parsed.value, path)) {
        this.keep('other', null, path, canonicalJson(parsed.value));
      }
      return true;
    }
    if ('allowed' in value && 'reasons' in value) { this.keep('admission', value, path); return true; }
    if (Object.keys(value).length === 1 && isRec(value.proposal) && isPlannerShaped(value.proposal)) {
      this.keep('planner', value.proposal, path);
      return true;
    }
    if (isPlannerShaped(value)) { this.keep('planner', value, path); return true; }
    if (isCriticShaped(value)) { this.keep('critic', value, path); return true; }
    return false;
  }

  walk(value: unknown, path: string): void {
    if (this.classify(value, path)) return;
    if (Array.isArray(value)) for (const item of value) this.walk(item, path);
    else if (isRec(value)) for (const item of Object.values(value)) this.walk(item, path);
  }
}

function pickAdmission(value: unknown): Rec {
  const rec = isRec(value) ? value : {};
  return { allowed: typeof rec.allowed === 'boolean' ? rec.allowed : null, reasons: Array.isArray(rec.reasons) ? rec.reasons.length : 0 };
}

// ── judging ────────────────────────────────────────────────────────────────────────────────────────────────────
function admit(raw: Rec, context: GeneralImageLayerProgramContext | null, imageServices: boolean): { verdict: Verdict; reason: string | null } {
  if (!context) return { verdict: 'unknown', reason: null };
  let reason = null as string | null;
  const ok = generalImageLayerProgramReplyAllowed(raw as { kind: string }, context, imageServices, why => { reason ??= why; });
  return { verdict: ok ? 'admitted' : 'refused', reason: ok ? null : reason };
}

function schemaValid(raw: Rec, context: GeneralImageLayerProgramContext | null, imageServices: boolean): boolean | null {
  if (!context) return null;
  return matchesJsonSchema({ proposal: raw }, generalImageLayerProgramSchema(context, imageServices, true));
}

function judgePlanner(raw: Rec): Pick<BankRow, 'parsed' | 'refusal' | 'admission' | 'schema'> {
  const isQuestion = raw.kind === 'question';
  const reply = isQuestion ? null : parseGeneralImageLayerProgramReply(raw);
  const context = syntheticContext(raw, reply);
  const off = admit(raw, context, false);
  const on = admit(raw, context, true);
  return {
    parsed: isQuestion ? null : reply !== null,
    refusal: isQuestion || reply ? null : describeLayerProgramReplyRejection(raw) ?? 'parser refused without a reason',
    admission: { off: off.verdict, on: on.verdict, offReason: off.reason, onReason: on.reason },
    schema: { off: schemaValid(raw, context, false), on: schemaValid(raw, context, true) },
  };
}

// ── usage and gaps ─────────────────────────────────────────────────────────────────────────────────────────────
const LAYER_LISTS = ['pre', 'post', 'upsertPre', 'upsertPost', 'replacementLayers'];

function replyParts(raw: Rec): { layers: Rec[]; queries: Rec[]; reframes: Rec[] } {
  const layers: Rec[] = [];
  const queries: Rec[] = [];
  const reframes: Rec[] = [];
  const visit = (node: Rec) => {
    for (const key of LAYER_LISTS) if (Array.isArray(node[key])) layers.push(...(node[key] as unknown[]).filter(isRec));
    if (Array.isArray(node.queries)) for (const q of node.queries) if (isRec(q) && isRec(q.query)) queries.push(q.query);
    if (isRec(node.reframe)) reframes.push(node.reframe);
  };
  visit(raw);
  if (Array.isArray(raw.decisions)) for (const d of raw.decisions) if (isRec(d) && isRec(d.operation)) visit(d.operation);
  return { layers, queries, reframes };
}

/** Field -> value labels one reply uses (each label once per reply). */
export function replyUsage(raw: Rec): Map<string, Set<string>> {
  const usage = new Map<string, Set<string>>();
  const add = (field: string, value: string) => { if (!usage.has(field)) usage.set(field, new Set()); usage.get(field)!.add(value); };
  const { layers, queries, reframes } = replyParts(raw);
  for (const query of queries) if (typeof query.kind === 'string') add('query.kind', query.kind);
  for (const reframe of reframes) if (typeof reframe.kind === 'string') add('reframe.kind', reframe.kind);
  for (const layer of layers) {
    if (layer.blend !== undefined && layer.blend !== null) add('layer.blend', typeof layer.blend === 'string' ? layer.blend : 'set');
    if (layer.kind === 'adjust' && isRec(layer.node) && typeof layer.node.type === 'string') add('adjust.type', layer.node.type);
    if (layer.kind === 'patch' && isRec(layer.source)) {
      const [key] = Object.keys(layer.source).sort((a, b) => (a === 'params' ? 1 : 0) - (b === 'params' ? 1 : 0) || a.localeCompare(b));
      const val = key ? layer.source[key] : undefined;
      if (key) add('source.kind', typeof val === 'string' ? `${key}:${val}` : key);
      if (key === 'op' && typeof val === 'string' && isRec(layer.source.params)) {
        for (const param of Object.keys(layer.source.params)) if (/box/iu.test(param)) add('legacy.boxParam', `${val}.${param}`);
      }
    }
  }
  return usage;
}

/** Collects every enum under a `query.kind`, `reframe.kind` or `node.type` property path of a schema. */
export function schemaOffers(schema: Rec): { query: Set<string>; reframe: Set<string>; adjust: Set<string> } {
  const out = { query: new Set<string>(), reframe: new Set<string>(), adjust: new Set<string>() };
  const defs = isRec(schema.$defs) ? schema.$defs : {};
  const visit = (node: unknown, names: readonly string[], refs: readonly string[]) => {
    if (Array.isArray(node)) { for (const item of node) visit(item, names, refs); return; }
    if (!isRec(node)) return;
    if (typeof node.$ref === 'string') {
      const name = /^#\/\$defs\/(.+)$/u.exec(node.$ref)?.[1];
      if (name && !refs.includes(name)) visit(defs[name], names, [...refs, name]);
      return;
    }
    if (Array.isArray(node.enum)) {
      const [parent, leaf] = names.slice(-2);
      const target = leaf === 'kind' && parent === 'query' ? out.query : leaf === 'kind' && parent === 'reframe' ? out.reframe
        : leaf === 'type' && parent === 'node' ? out.adjust : null;
      for (const value of node.enum) if (target && typeof value === 'string') target.add(value);
    }
    if (isRec(node.properties)) for (const [key, child] of Object.entries(node.properties)) visit(child, [...names, key], refs);
    for (const key of ['anyOf', 'oneOf', 'allOf', 'items', 'additionalProperties']) if (key in node) visit(node[key], names, refs);
  };
  visit(schema, [], []);
  return out;
}

/** Plan-mode offers over both image-services values, on a marked scene and on a perspective scene. */
export function planModeOffers(): { query: string[]; reframe: string[]; adjust: string[] } {
  const all = { query: new Set<string>(), reframe: new Set<string>(), adjust: new Set<string>() };
  for (const options of [{ marked: true }, { perspective: true }]) {
    const scene = syntheticScene({ kind: 'layer-program-plan', queries: [], pre: [{ where: { pick: 1 } }] }, options);
    for (const imageServices of [false, true]) {
      const offers = schemaOffers(generalImageLayerProgramSchema({ mode: 'plan', scene, refusedRungs: [] }, imageServices, true));
      for (const key of ['query', 'reframe', 'adjust'] as const) for (const value of offers[key]) all[key].add(value);
    }
  }
  return { query: [...all.query].sort(), reframe: [...all.reframe].sort(), adjust: [...all.adjust].sort() };
}

// ── the walk ───────────────────────────────────────────────────────────────────────────────────────────────────
export function isTextPath(name: string): boolean {
  return TEXT_EXTENSIONS.some(ext => name.endsWith(ext));
}

async function walkTree(io: BankIo, root: string, rel: string, collector: Collector): Promise<void> {
  const dir = rel ? join(root, rel) : root;
  const entries = [...await io.listDir(dir)].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.kind === 'dir') {
      if (HELD_OUT_DIR.test(entry.name) || NEVER_WALKED_DIRS.has(entry.name)) continue;
      await walkTree(io, root, childRel, collector);
    } else if (entry.kind === 'file' && isTextPath(entry.name)) {
      const text = await io.readText(join(root, childRel), MAX_TEXT_BYTES);
      if (text === null) { collector.totals.documents.tooLarge += 1; continue; }
      collector.totals.documents.read += 1;
      readDocument(text, entry.name, childRel, collector);
    }
  }
}

function readDocument(text: string, name: string, rel: string, collector: Collector): void {
  const whole = parseText(text);
  if (whole.ok) { collector.walk(whole.value, rel); return; }
  if (!name.endsWith('.jsonl') && !name.endsWith('.txt')) { collector.totals.documents.unparsable += 1; return; }
  let any = false;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
    try { collector.walk(JSON.parse(trimmed), rel); any = true; } catch { /* not a JSON line */ }
  }
  if (!any) collector.totals.documents.unparsable += 1;
}

export function assertRootAllowed(root: string): void {
  if (/(?:^|[\\/])tests[\\/]fixtures[\\/]photos(?:[\\/]|$)/u.test(root)) throw new Error('The reply bank refuses photo fixture roots.');
  if (/(?:^|[\\/])\.artifacts(?:[\\/]|$)/u.test(root)) throw new Error('The reply bank refuses .artifacts roots.');
  if (HELD_OUT_DIR.test(root)) throw new Error('The reply bank accepts development paths only.');
}

export interface ReplyBank {
  readonly note: string;
  readonly totals: BankTotals & { unique: Record<Exclude<ReplyClass, 'wrapper'>, number> };
  readonly planner: Record<string, number>;
  readonly byMode: Record<string, Record<string, number>>;
  readonly topRefusals: { parser: Record<string, number>; admissionOff: Record<string, number>; admissionOn: Record<string, number> };
  readonly usage: Record<string, Record<string, Record<string, number>>>;
  readonly gaps: { query: string[]; reframe: string[]; adjust: string[] };
  readonly offered: { query: string[]; reframe: string[]; adjust: string[] };
  readonly rows: BankRow[];
}

const bump = (record: Record<string, number>, key: string, by = 1) => { record[key] = (record[key] ?? 0) + by; };

/** Walks `root` (already checked) through the injected io and builds the bank. */
export async function buildReplyBank(root: string, io: BankIo): Promise<ReplyBank> {
  assertRootAllowed(root);
  const collector = new Collector();
  await walkTree(io, root, '', collector);
  const rows: BankRow[] = [];
  const unique = { planner: 0, truncated: 0, admission: 0, critic: 0, other: 0 };
  const planner: Record<string, number> = {};
  const byMode: Record<string, Record<string, number>> = {};
  const parserRefusals: Record<string, number> = {};
  const offRefusals: Record<string, number> = {};
  const onRefusals: Record<string, number> = {};
  const usage: Record<string, Record<string, Record<string, number>>> = {};
  const used = { query: new Set<string>(), reframe: new Set<string>(), adjust: new Set<string>() };
  for (const [sha, seen] of collector.bySha) {
    unique[seen.cls] += 1;
    const paths = [...seen.paths].sort();
    const base = { sha, class: seen.cls, path: paths[0]!, seen: paths.length };
    if (seen.cls === 'planner') {
      const raw = seen.value as Rec;
      const kind = raw.kind as string;
      const mode = modeOfKind(kind) ?? 'unknown';
      const judged = judgePlanner(raw);
      rows.push({ ...base, kind, mode, ...judged });
      byMode[mode] ??= {};
      bump(byMode[mode]!, kind);
      bump(planner, 'replies');
      if (judged.parsed === true) bump(planner, 'parsed');
      if (judged.parsed === false) { bump(planner, 'refusedByParser'); bump(parserRefusals, judged.refusal!); }
      if (judged.parsed === null) bump(planner, 'questions');
      for (const flag of ['off', 'on'] as const) {
        const verdict = judged.admission![flag];
        bump(planner, `admission.${flag}.${verdict}`);
        const reason = flag === 'off' ? judged.admission!.offReason : judged.admission!.onReason;
        if (verdict === 'refused' && judged.parsed !== false) bump(flag === 'off' ? offRefusals : onRefusals, reason ?? 'refused without a reason');
        const schema = judged.schema![flag];
        bump(planner, `schema.${flag}.${schema === null ? 'unknown' : schema ? 'valid' : 'invalid'}`);
      }
      usage[mode] ??= {};
      for (const [field, values] of replyUsage(raw)) {
        usage[mode]![field] ??= {};
        for (const value of values) bump(usage[mode]![field]!, value);
        const target = field === 'query.kind' ? used.query : field === 'reframe.kind' ? used.reframe : field === 'adjust.type' ? used.adjust : null;
        for (const value of values) target?.add(value);
      }
    } else if (seen.cls === 'critic') {
      const findings = parseReviewModelResponse(seen.value);
      rows.push({ ...base, kind: null, mode: 'critic', parsed: findings !== null, findings: findings?.length ?? null });
    } else if (seen.cls === 'admission') {
      const record = seen.value as Rec;
      rows.push({ ...base, kind: null, mode: null, savedAllowed: record.allowed as boolean | null, savedReasons: record.reasons as number });
    } else {
      rows.push({ ...base, kind: null, mode: null });
    }
  }
  rows.sort((a, b) => (a.sha < b.sha ? -1 : 1));
  const offered = planModeOffers();
  const gaps = {
    query: offered.query.filter(kind => !used.query.has(kind)),
    reframe: offered.reframe.filter(kind => !used.reframe.has(kind)),
    adjust: offered.adjust.filter(op => !used.adjust.has(op)),
  };
  const top = (record: Record<string, number>) => Object.fromEntries(
    Object.entries(record).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 20));
  return {
    note: 'Admission and schema verdicts use a synthetic context built from each reply (every capability on); they are not the turn\'s real context. unknown = the reply cannot supply the context its mode needs.',
    totals: { ...collector.totals, unique },
    planner,
    byMode,
    topRefusals: { parser: top(parserRefusals), admissionOff: top(offRefusals), admissionOn: top(onRefusals) },
    usage,
    gaps,
    offered,
    rows,
  };
}

export function serializeBank(bank: ReplyBank): string {
  return `${JSON.stringify(JSON.parse(canonicalJson(bank)), null, 1)}\n`;
}

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const nodeIo: BankIo = {
  async listDir(path) {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map(entry => ({ name: entry.name, kind: entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : 'other' }));
  },
  async readText(path, maxBytes) {
    if (!isTextPath(path) || HELD_OUT_DIR.test(path)) throw new Error(`refusing to read ${path}`);
    const handle = await open(path, 'r');
    try {
      if ((await handle.stat()).size > maxBytes) return null;
      return await handle.readFile('utf8');
    } finally {
      await handle.close();
    }
  },
};

function argValue(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1]!.startsWith('--') ? args[index + 1]! : null;
}

if (isEntryModule(import.meta.url)) {
  const args = process.argv.slice(2).filter(arg => arg !== '--');
  const rootArg = argValue(args, '--root');
  const outArg = argValue(args, '--out');
  if (!rootArg || !outArg) {
    console.error('usage: savedReplyBank.ts --root <dir> --out <file>');
    process.exit(2);
  }
  const root = await developmentPath(rootArg);
  const out = await developmentPath(outArg, true);
  const bank = await buildReplyBank(root, nodeIo);
  await writeFile(out, serializeBank(bank));
  console.log(JSON.stringify({ out, totals: bank.totals, planner: bank.planner, gaps: bank.gaps }));
}
