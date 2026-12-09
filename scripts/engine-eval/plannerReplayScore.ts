/**
 * Pure scoring for the planner replay (`plannerReplay.ts`): what one planner reply asks for, whether today's contract
 * admits it in the turn's own context, and how often K repeats of the same turn agree with each other and with a
 * reference program.
 *
 * A reply's signature is read from its wire shape, which the saved LayerProgram shares (`pre`, `post`, `reframe`,
 * `queries`), so the captured live program can be scored with the same functions as a fresh reply.
 *
 * - layers: `pre` / `post` of a plan or saved program; `upsertPre` / `upsertPost` of a diff.
 * - op kind: `adjust:<node type>`, `patch:<source kind>` (an `op` source names its operation), `reframe:<kind>`; a
 *   reply that is not a plan (question, cannot-meet) is the single op kind `reply:<kind>`.
 * - source kind: `op`, `fill`, `inpaint`, `asset`, `generative` (patch layers only).
 * - query kind and noun: every `queries[].query`; nouns lower-cased and trimmed.
 * - per layer: its op kind, source kind and the query kinds and nouns its `where` reaches (`pick`, `part:<id>` for
 *   scene parts that are not queries).
 */
import {
  generalImageLayerProgramReplyAllowed,
  generalImageLayerProgramSchema,
  parseGeneralImageLayerProgramReply,
  type GeneralImageLayerProgramContext,
} from '@/lib/automation/generalImage/layerProgramContract';
import { parseGeneralImageProposal } from '@/lib/automation/generalImage/protocol';
import { matchesJsonSchema } from './replayLayerProgramAdmission';

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => !!value && typeof value === 'object' && !Array.isArray(value);

export interface LayerSignature {
  readonly section: 'pre' | 'post';
  readonly opKind: string;
  readonly sourceKind: string | null;
  readonly queryKinds: readonly string[];
  readonly queryNouns: readonly string[];
}

export interface ReplySignature {
  readonly kind: string;
  readonly layerCount: number;
  readonly opKinds: readonly string[];
  readonly sourceKinds: readonly string[];
  readonly queryKinds: readonly string[];
  /** Lower-cased. Private: written only to the out dir, never to a committed file. */
  readonly queryNouns: readonly string[];
  readonly layers: readonly LayerSignature[];
}

const sorted = (values: Iterable<string>) => [...values].sort();

export function sourceKindOf(source: unknown): string | null {
  if (!isRec(source)) return null;
  for (const key of ['op', 'fill', 'inpaint', 'asset', 'generative'] as const) if (key in source) return key;
  return 'other';
}

function opKindOf(layer: Rec): string {
  if (layer.kind === 'adjust') return `adjust:${isRec(layer.node) && typeof layer.node.type === 'string' ? layer.node.type : '?'}`;
  if (layer.kind === 'patch') {
    const source = isRec(layer.source) ? layer.source : null;
    if (source && typeof source.op === 'string') return `patch:op:${source.op}`;
    return `patch:${sourceKindOf(source) ?? '?'}`;
  }
  return `layer:${typeof layer.kind === 'string' ? layer.kind : '?'}`;
}

const noun = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : null;

/** Every part reference inside a matte expression: `{part}` ids and `{pick}` numbers. */
function matteRefs(value: unknown, out: { parts: string[]; picks: number }): void {
  if (Array.isArray(value)) { for (const item of value) matteRefs(item, out); return; }
  if (!isRec(value)) return;
  if (typeof value.part === 'string') out.parts.push(value.part);
  if (typeof value.pick === 'number') out.picks += 1;
  for (const item of Object.values(value)) if (typeof item === 'object') matteRefs(item, out);
}

/** The signature of one reply or saved program; null for a value that is not a planner reply. */
export function replySignature(raw: unknown): ReplySignature | null {
  if (!isRec(raw)) return null;
  const isProgram = typeof raw.kind !== 'string' && Array.isArray(raw.pre);
  const kind = isProgram ? 'program' : typeof raw.kind === 'string' ? raw.kind : null;
  if (!kind) return null;
  const queries = new Map<string, Rec>();
  if (Array.isArray(raw.queries)) {
    for (const entry of raw.queries) if (isRec(entry) && typeof entry.id === 'string' && isRec(entry.query)) queries.set(entry.id, entry.query);
  }
  const layers: LayerSignature[] = [];
  // A diff reply carries its layers as `upsertPre` / `upsertPost`.
  const isDiff = kind === 'layer-program-diff';
  for (const section of ['pre', 'post'] as const) {
    const list = raw[isDiff ? (section === 'pre' ? 'upsertPre' : 'upsertPost') : section];
    if (!Array.isArray(list)) continue;
    for (const layer of list) {
      if (!isRec(layer)) continue;
      const refs = { parts: [] as string[], picks: 0 };
      matteRefs(layer.where, refs);
      const queryKinds: string[] = [];
      const queryNouns: string[] = [];
      for (const part of refs.parts) {
        const query = queries.get(part);
        if (query) {
          queryKinds.push(typeof query.kind === 'string' ? query.kind : '?');
          const n = noun(query.noun);
          if (n) queryNouns.push(n);
        } else {
          queryKinds.push(`part:${part}`);
        }
      }
      for (let i = 0; i < refs.picks; i += 1) queryKinds.push('pick');
      layers.push({
        section,
        opKind: opKindOf(layer),
        sourceKind: layer.kind === 'patch' ? sourceKindOf(layer.source) : null,
        queryKinds: sorted(queryKinds),
        queryNouns: sorted(queryNouns),
      });
    }
  }
  const reframe = isRec(raw.reframe) && typeof raw.reframe.kind === 'string' ? [`reframe:${raw.reframe.kind}`] : [];
  const planLike = isProgram || kind === 'layer-program-plan' || kind === 'layer-program-diff';
  const opKinds = planLike ? sorted([...layers.map(layer => layer.opKind), ...reframe]) : [`reply:${kind}`];
  return {
    kind,
    layerCount: layers.length,
    opKinds,
    sourceKinds: sorted(layers.flatMap(layer => layer.sourceKind ? [layer.sourceKind] : [])),
    queryKinds: sorted([...queries.values()].map(query => typeof query.kind === 'string' ? query.kind : '?')),
    queryNouns: sorted([...queries.values()].flatMap(query => { const n = noun(query.noun); return n ? [n] : []; })),
    layers,
  };
}

export type AttemptOutcome = 'admitted' | 'contract-refused' | 'provider-refused' | 'provider-error';

export interface AttemptScore {
  readonly outcome: AttemptOutcome;
  /** Reason code for a refusal or error (never reply text). */
  readonly reason: string | null;
  /** Schema check on the turn's own context (compact prompt, as the agy worker sends); null when there is no reply. */
  readonly schemaValid: boolean | null;
  readonly signature: ReplySignature | null;
}

/** Provider error reasons that mean the planner answered and the contract refused it. */
const CONTRACT_REASONS = new Set(['invalid-proposal', 'invalid-json']);

/**
 * Scores one attempt. `reply` is the provider's proposal (already past the worker's own validation); `error` is the
 * provider's error reason when it threw. Admission re-runs the flow's own check (`parseGeneralImageLayerProgramReply`
 * then `generalImageLayerProgramReplyAllowed`) in the rebuilt context.
 */
export function scoreAttempt(
  input: Readonly<{ reply: unknown; error: string | null; context: GeneralImageLayerProgramContext; imageServicesAllowed: boolean }>,
): AttemptScore {
  if (input.error !== null || input.reply === undefined || input.reply === null) {
    const reason = input.error ?? 'no-reply';
    return { outcome: CONTRACT_REASONS.has(reason.split('/')[0]!) ? 'provider-refused' : 'provider-error', reason, schemaValid: null, signature: null };
  }
  const raw = input.reply;
  const signature = replySignature(raw);
  const schema = generalImageLayerProgramSchema(input.context, input.imageServicesAllowed, true);
  const schemaValid = matchesJsonSchema({ proposal: raw }, schema);
  if (isRec(raw) && raw.kind === 'question') {
    // The flow's own checks: the proposal parser (question text, at most four options) and the mode gate.
    const question = parseGeneralImageProposal(raw);
    if (!question || question.kind !== 'question') return { outcome: 'contract-refused', reason: 'parse', schemaValid, signature };
    const ok = generalImageLayerProgramReplyAllowed(question, input.context, input.imageServicesAllowed);
    return ok ? { outcome: 'admitted', reason: null, schemaValid, signature } : { outcome: 'contract-refused', reason: 'question-not-allowed', schemaValid, signature };
  }
  const parsed = parseGeneralImageLayerProgramReply(raw);
  if (!parsed) return { outcome: 'contract-refused', reason: 'parse', schemaValid, signature };
  let reason = null as string | null;
  const ok = generalImageLayerProgramReplyAllowed(parsed, input.context, input.imageServicesAllowed, why => { reason ??= why; });
  return ok ? { outcome: 'admitted', reason: null, schemaValid, signature } : { outcome: 'contract-refused', reason: reason ?? 'refused', schemaValid, signature };
}

const multisetKey = (values: readonly string[]) => JSON.stringify(sorted(values));

export interface Agreement {
  /** Replies with a signature (provider errors and refusals without a reply are left out). */
  readonly replies: number;
  readonly pairs: number;
  /** Share of repeat pairs with the same multiset of op kinds; null with fewer than two replies. */
  readonly opKinds: number | null;
  /** Share of repeat pairs with the same multiset of lower-cased query nouns. */
  readonly queryNouns: number | null;
}

/** Self-agreement across the repeats of one turn. */
export function selfAgreement(signatures: readonly (ReplySignature | null)[]): Agreement {
  const present = signatures.filter((value): value is ReplySignature => value !== null);
  let pairs = 0, sameOps = 0, sameNouns = 0;
  for (let i = 0; i < present.length; i += 1) {
    for (let j = i + 1; j < present.length; j += 1) {
      pairs += 1;
      if (multisetKey(present[i]!.opKinds) === multisetKey(present[j]!.opKinds)) sameOps += 1;
      if (multisetKey(present[i]!.queryNouns) === multisetKey(present[j]!.queryNouns)) sameNouns += 1;
    }
  }
  return {
    replies: present.length, pairs,
    opKinds: pairs === 0 ? null : sameOps / pairs,
    queryNouns: pairs === 0 ? null : sameNouns / pairs,
  };
}

/** Share of attempts whose op-kind multiset equals the reference's (an attempt without a reply counts as a miss). */
export function referenceAgreement(signatures: readonly (ReplySignature | null)[], reference: ReplySignature | null): number | null {
  if (!reference || signatures.length === 0) return null;
  const key = multisetKey(reference.opKinds);
  return signatures.filter(signature => signature !== null && multisetKey(signature.opKinds) === key).length / signatures.length;
}

export interface SignTest { readonly n: number; readonly bWins: number; readonly aWins: number; readonly ties: number; readonly p: number }

/** Two-sided exact sign test on paired per-capture values (ties dropped); p = 1 when nothing differs. */
export function exactSignTest(pairs: readonly Readonly<{ a: number; b: number }>[]): SignTest {
  let aWins = 0, bWins = 0, ties = 0;
  for (const { a, b } of pairs) {
    if (b > a) bWins += 1; else if (a > b) aWins += 1; else ties += 1;
  }
  const n = aWins + bWins;
  if (n === 0) return { n, aWins, bWins, ties, p: 1 };
  const k = Math.min(aWins, bWins);
  let tail = 0;
  let c = 1; // C(n, 0)
  for (let i = 0; i <= k; i += 1) {
    tail += c;
    c = c * (n - i) / (i + 1);
  }
  return { n, aWins, bWins, ties, p: Math.min(1, 2 * tail / 2 ** n) };
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Counts of each label across signatures, for the committed-safe summary (kinds only, never nouns). */
export function countKinds(signatures: readonly (ReplySignature | null)[], pick: (signature: ReplySignature) => readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const signature of signatures) if (signature) for (const label of pick(signature)) counts[label] = (counts[label] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}
