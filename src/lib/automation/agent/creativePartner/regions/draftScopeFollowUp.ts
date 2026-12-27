import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { consolidateCreativeAssignmentClausesV1, pruneNeutralCarriedOperationsV1 } from '@/lib/automation/agent/creativePartner/clauseLedger';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, creativeAssignmentFieldRangesV1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { creativeAssignmentOperationSupportV1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';
import {
  CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1, CREATIVE_ASSIGNMENT_NEUTRAL_VALUES_V1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { isStudioLightBackground } from '@/lib/automation/agent/creativePartner/photoCorrection';
import type { CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type {
  CreativeAssignmentAttemptV1, CreativeAssignmentClauseV1, CreativeAssignmentGraphV1,
  CreativeAssignmentOperationV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusedV1,
  CreativeAssignmentRegionV1, CreativeAssignmentScopeV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { readLookExclusionV1 } from './lookExclusion';
import { SUBJECT_PRODUCT_NOUN_SOURCE, SUBJECT_SCENE_NOUN_SOURCE } from './subjectNouns';
import type { SubjectBackgroundCapabilityV1 } from './subjectBackgroundCapability';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';

export type DraftScopeRegionTargetV1 = 'subject' | 'background' | 'face' | 'hair' | 'sky' | 'non-sky' | 'non-face' | 'left' | 'right' | 'top' | 'bottom';
export type DraftScopeTargetV1 = DraftScopeRegionTargetV1 | 'whole-photo';

type OperationKind = CreativeAssignmentOperationValueV1['kind'];
type Values = Record<string, number>;

const ORDER = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
const NEUTRAL = CREATIVE_ASSIGNMENT_NEUTRAL_VALUES_V1;
const AMOUNT_FIELDS = CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1;

function normalizeScopeCandidates(raw: string): readonly string[] {
  const repaired = repairAskSpellingV1(raw).text;
  const keepJust = stripConversationalEdgesV1(repaired, { keepLeadingJust: true });
  const stripped = stripConversationalEdgesV1(repaired);
  return keepJust === stripped ? [keepJust] : [keepJust, stripped];
}

const SCOPE_PATTERNS: readonly Readonly<[RegExp, DraftScopeTargetV1]>[] = [
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?background|(?:the )?background only|(?:keep|leave) (?:the )?(?:subject|person|people|foreground) (?:as (?:it|they) (?:was|were)|alone|unchanged|untouched)|(?:not|except|without) (?:on )?(?:the )?(?:subject|person|people|foreground))(?: instead)?$/u, 'background'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?(?:subject|person|people|foreground)|(?:the )?(?:subject|person|foreground) only|(?:keep|leave) (?:the )?background (?:as it was|alone|unchanged|untouched)|(?:not|except|without) (?:on )?(?:the )?background)(?: instead)?$/u, 'subject'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:(?:only|just) )?(?:on |to |in )?(?:the )?faces?(?: only)?)(?: instead)?$/u, 'face'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:(?:only|just) )?(?:on |to |in )?(?:the |his |her |their |my )?hair(?: only)?)(?: instead)?$/u, 'hair'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?sky|(?:the )?sky only)(?: instead)?$/u, 'sky'],
  [/^(?:(?:keep|leave) (?:the )?sky (?:as it was|alone|unchanged|untouched)|(?:not|except|without) (?:on )?(?:the )?sky)(?: instead)?$/u, 'non-sky'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?left(?: side| half| part)?|(?:the )?left(?: side| half| part)? only)(?: instead)?$/u, 'left'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?right(?: side| half| part)?|(?:the )?right(?: side| half| part)? only)(?: instead)?$/u, 'right'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?(?:top|upper)(?: side| half| part)?|(?:the )?(?:top|upper)(?: side| half| part)? only)(?: instead)?$/u, 'top'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?(?:bottom|lower)(?: side| half| part)?|(?:the )?(?:bottom|lower)(?: side| half| part)? only)(?: instead)?$/u, 'bottom'],
  [/^(?:(?:apply|do|put) (?:it|that|this) (?:on|to) )?(?:(?:on )?(?:the )?(?:whole|entire|full) (?:photo|image|picture)|everywhere)(?: instead)?$/u, 'whole-photo'],
];

const ONLY_PRODUCT = new RegExp(`^(?:(?:apply|do|put) (?:it|that|this) (?:on|to|in) )?(?:(?:only|just) (?:on |to |in )?(?:the )?(?:${SUBJECT_PRODUCT_NOUN_SOURCE}|${SUBJECT_SCENE_NOUN_SOURCE})|(?:the )?(?:${SUBJECT_PRODUCT_NOUN_SOURCE}|${SUBJECT_SCENE_NOUN_SOURCE}) only)(?: instead)?$`, 'u');

/** Recognizes scope-redirecting follow-ups ("only the background", "keep the sky as it was") on the local route. */
export function readDraftScopeFollowUpV1(text: string, origin: CreativeAssignmentAttemptV1['origin']): DraftScopeTargetV1 | null {
  if (origin !== 'local' || typeof text !== 'string') return null;
  for (const cleaned of normalizeScopeCandidates(text)) {
    for (const [pattern, target] of SCOPE_PATTERNS) if (pattern.test(cleaned)) return target;
    if (ONLY_PRODUCT.test(cleaned)) return 'subject';
  }
  return readLookExclusionV1(text)?.target ?? null;
}

export function isSkyScopeFollowUpV1(text: string): boolean {
  const target = readDraftScopeFollowUpV1(text, 'local');
  return target === 'sky' || target === 'non-sky';
}

/** Smooth cosine-feathered half-plane mask across 40 %..60 % of the axis so directional scope edits leave no seam. */
export function buildHalfPlaneMaskAlpha8V1(target: 'left' | 'right' | 'top' | 'bottom', width: number, height: number): Uint8Array | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 || !Number.isSafeInteger(width * height)) return null;
  const out = new Uint8Array(width * height);
  const ramp = (t: number, flip: boolean): number => {
    const u = flip ? 1 - t : t;
    if (u <= 0.4) return 255;
    if (u >= 0.6) return 0;
    return Math.round((0.5 + 0.5 * Math.cos(Math.PI * (u - 0.4) / 0.2)) * 255);
  };
  if (target === 'left' || target === 'right') {
    const row = new Uint8Array(width);
    const flip = target === 'right';
    for (let x = 0; x < width; x += 1) row[x] = ramp((x + 0.5) / width, flip);
    for (let y = 0; y < height; y += 1) out.set(row, y * width);
    return out;
  }
  const flip = target === 'bottom';
  for (let y = 0; y < height; y += 1) {
    out.fill(ramp((y + 0.5) / height, flip), y * width, (y + 1) * width);
  }
  return out;
}

/**
 * Segments a contiguous upper-frame sky region from the downsampled composite sample, returning null on
 * studio backdrops, warm indoor walls, or scenes without a coherent smooth upper sky band.
 */
export function buildSkyMaskAlpha8V1(
  sample: Readonly<{ width: number; height: number; data: Uint8Array }> | null | undefined,
  stats: PhotoStatistics | null | undefined,
  width: number,
  height: number,
  invert: boolean,
): Uint8Array | null {
  if (!sample || stats && isStudioLightBackground(stats)) return null;
  const w = sample.width, h = sample.height, d = sample.data;
  if (w < 8 || h < 8 || d.length !== w * h * 4 || width < 2 || height < 2 || !Number.isSafeInteger(width * height)) return null;

  const grad = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const rx = (y * w + Math.min(w - 1, x + 1)) * 4;
      const ry = (Math.min(h - 1, y + 1) * w + x) * 4;
      grad[y * w + x] = (
        Math.abs(d[i]! - d[rx]!) + Math.abs(d[i + 1]! - d[rx + 1]!) + Math.abs(d[i + 2]! - d[rx + 2]!) +
        Math.abs(d[i]! - d[ry]!) + Math.abs(d[i + 1]! - d[ry + 1]!) + Math.abs(d[i + 2]! - d[ry + 2]!)
      ) / 6;
    }
  }

  const seedRows = Math.max(2, Math.floor(h * 0.04));
  const seedCols = new Uint8Array(w);
  const seedRgb = new Float32Array(w * 3);
  let validCols = 0, meanR = 0, meanG = 0, meanB = 0;
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < seedRows; y += 1) {
      const idx = y * w + x, o = idx * 4;
      const r = d[o]!, g = d[o + 1]!, b = d[o + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const skyLike = grad[idx]! <= 8 && ((b >= r - 8 && b >= 68) || (luma >= 205 && g >= 145 && grad[idx]! <= 4.5));
      if (skyLike) {
        seedCols[x] = 1;
        seedRgb[x * 3] = r; seedRgb[x * 3 + 1] = g; seedRgb[x * 3 + 2] = b;
        meanR += r; meanG += g; meanB += b;
        validCols += 1;
        break;
      }
    }
  }
  if (validCols < w * 0.4) return null;
  meanR /= validCols; meanG /= validCols; meanB /= validCols;

  let bottomSame = 0;
  for (let x = 0; x < w; x += 1) {
    const idx = (h - 1) * w + x, o = idx * 4;
    if (grad[idx]! <= 5 && (Math.abs(d[o]! - meanR) + Math.abs(d[o + 1]! - meanG) + Math.abs(d[o + 2]! - meanB)) / 3 <= 24) {
      bottomSame += 1;
    }
  }
  if (bottomSame >= w * 0.5) return null;

  const maxY = Math.max(seedRows + 1, Math.floor(h * 0.68));
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  for (let x = 0; x < w; x += 1) {
    if (!seedCols[x]) continue;
    for (let y = 0; y < seedRows; y += 1) {
      const idx = y * w + x;
      if (!visited[idx] && grad[idx]! <= 9) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % w, cy = Math.floor(cur / w);
    const co = cur * 4;
    const cr = d[co]!, cg = d[co + 1]!, cb = d[co + 2]!;
    const sr = seedCols[cx] ? seedRgb[cx * 3]! : meanR;
    const sg = seedCols[cx] ? seedRgb[cx * 3 + 1]! : meanG;
    const sb = seedCols[cx] ? seedRgb[cx * 3 + 2]! : meanB;
    for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]] as const) {
      if (nx < 0 || nx >= w || ny < 0 || ny >= maxY) continue;
      const ni = ny * w + nx;
      if (visited[ni] || grad[ni]! > 11) continue;
      const no = ni * 4;
      const nr = d[no]!, ng = d[no + 1]!, nb = d[no + 2]!;
      const stepDiff = (Math.abs(nr - cr) + Math.abs(ng - cg) + Math.abs(nb - cb)) / 3;
      const seedDiff = (Math.abs(nr - sr) + Math.abs(ng - sg) + Math.abs(nb - sb)) / 3;
      const nluma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
      if (stepDiff <= 14 && seedDiff <= 52 && (nb >= nr - 18 || nluma >= 210)) {
        visited[ni] = 1;
        queue[tail++] = ni;
      }
    }
  }

  const qRows = Math.max(1, Math.floor(h * 0.25));
  let qSky = 0;
  for (let i = 0; i < qRows * w; i += 1) qSky += visited[i]!;
  const share = tail / (w * h);
  if (share < 0.09 || share > 0.72 || qSky < qRows * w * 0.35) return null;

  const soft = new Float32Array(w * h);
  for (let i = 0; i < soft.length; i += 1) soft[i] = visited[i]! * 255;
  const tmp = new Float32Array(w * h);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        tmp[row + x] = (soft[row + Math.max(0, x - 1)]! + soft[row + x]! + soft[row + Math.min(w - 1, x + 1)]!) / 3;
      }
    }
    for (let y = 0; y < h; y += 1) {
      const y0 = Math.max(0, y - 1) * w, y1 = y * w, y2 = Math.min(h - 1, y + 1) * w;
      for (let x = 0; x < w; x += 1) {
        soft[y1 + x] = (tmp[y0 + x]! + tmp[y1 + x]! + tmp[y2 + x]!) / 3;
      }
    }
  }
  if (invert) for (let i = 0; i < soft.length; i += 1) soft[i] = 255 - soft[i]!;

  const x0 = new Int32Array(width), x1 = new Int32Array(width);
  const wx = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const gx = Math.max(0, Math.min(w - 1, ((x + 0.5) * w) / width - 0.5));
    const ix = Math.floor(gx);
    x0[x] = ix; x1[x] = Math.min(w - 1, ix + 1); wx[x] = gx - ix;
  }
  const out = new Uint8Array(width * height);
  let hasZero = false, hasPos = false;
  for (let y = 0; y < height; y += 1) {
    const gy = Math.max(0, Math.min(h - 1, ((y + 0.5) * h) / height - 0.5));
    const iy = Math.floor(gy), iy1 = Math.min(h - 1, iy + 1), wy = gy - iy;
    const r0 = iy * w, r1 = iy1 * w, dst = y * width;
    for (let x = 0; x < width; x += 1) {
      const a0 = x0[x]!, a1 = x1[x]!, tx = wx[x]!;
      const top = soft[r0 + a0]! * (1 - tx) + soft[r0 + a1]! * tx;
      const bot = soft[r1 + a0]! * (1 - tx) + soft[r1 + a1]! * tx;
      const v = Math.round(top * (1 - wy) + bot * wy);
      out[dst + x] = v;
      if (v === 0) hasZero = true; else hasPos = true;
    }
  }
  return hasZero && hasPos ? out : null;
}

const sameScope = (a: CreativeAssignmentScopeV1, b: CreativeAssignmentScopeV1): boolean =>
  a.kind === b.kind && (a.kind === 'whole-photo' || (b.kind === 'region' && a.regionId === b.regionId));

const valuesOf = (op: CreativeAssignmentOperationValueV1 | CreativeAssignmentOperationV1 | undefined | null): Values | null => {
  if (!op) return null;
  const { kind: _k, instanceId: _i, scope: _s, ...rest } = op as CreativeAssignmentOperationV1;
  return { ...rest } as Values;
};

function clampField(kind: OperationKind, field: string, value: number): number {
  const range = creativeAssignmentFieldRangesV1('local')[kind]?.find(([name]) => name === field);
  const rounded = Math.round(value);
  const clamped = range ? Math.min(range[2], Math.max(range[1], rounded)) : rounded;
  return Object.is(clamped, -0) ? 0 : clamped;
}

export function hasUnkeptDraftOperationsV1(
  currentGraph: CreativeAssignmentGraphV1,
  baselineGraph: CreativeAssignmentGraphV1 | null,
): boolean {
  const base = baselineGraph ?? { ...currentGraph, operations: [], regions: [], protection: null };
  return currentGraph.operations.some(op => {
    const baseOp = base.operations.find(item => item.kind === op.kind && sameScope(item.scope, op.scope));
    if (op.kind === 'invert') return (op.enabled !== false) !== (baseOp?.kind === 'invert' && baseOp.enabled !== false);
    const nowVals = valuesOf(op) ?? NEUTRAL[op.kind];
    const baseVals = valuesOf(baseOp) ?? NEUTRAL[op.kind];
    return AMOUNT_FIELDS[op.kind].some(f => (nowVals[f] ?? 0) !== (baseVals[f] ?? 0));
  });
}

/**
 * Moves the unkept operations added since `baselineGraph` onto `region` (or back to `whole-photo`),
 * returning null when no unkept operations exist so standalone requests keep their normal target refusal.
 */
export function relocateDraftOperationsToScopeV1(input: Readonly<{
  request: CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>;
  baselineGraph: CreativeAssignmentGraphV1 | null;
  target: DraftScopeTargetV1;
  region: CreativeAssignmentRegionV1 | null;
  subjectBackgroundCapability?: SubjectBackgroundCapabilityV1;
  /** A look said with the part it leaves out: its clauses keep the message's words, and every look moves. */
  exclusion?: Readonly<{ wording: string; clauseOffset: number }>;
}>): Readonly<{ code: 'interpreted'; brief: NonNullable<ReturnType<typeof parseCreativeAssignmentBriefV1>>; graph: CreativeAssignmentGraphV1; submittedClauseIds: readonly string[] }> | CreativeAssignmentRefusedV1 | null {
  const { request, target, region } = input;
  const base = input.baselineGraph ?? { ...request.graph, operations: [], regions: [], protection: null };
  const targetScope: CreativeAssignmentScopeV1 = target === 'whole-photo'
    ? { kind: 'whole-photo' }
    : region ? { kind: 'region', regionId: region.regionId } : { kind: 'whole-photo' };
  if (target !== 'whole-photo' && !region) return null;

  const deltaByKind = new Map<OperationKind, { value: CreativeAssignmentOperationValueV1; instanceId: string }>();
  for (const op of request.graph.operations) {
    const baseOp = base.operations.find(item => item.kind === op.kind && sameScope(item.scope, op.scope));
    if (op.kind === 'invert') {
      const baseEnabled = baseOp?.kind === 'invert' && baseOp.enabled !== false;
      const nowEnabled = op.enabled !== false;
      if (nowEnabled !== baseEnabled) {
        deltaByKind.set('invert', { value: { kind: 'invert', enabled: nowEnabled }, instanceId: op.instanceId });
      }
      continue;
    }
    const nowVals = valuesOf(op) ?? NEUTRAL[op.kind];
    const baseVals = valuesOf(baseOp) ?? NEUTRAL[op.kind];
    const fields = AMOUNT_FIELDS[op.kind];
    if (fields.every(f => (nowVals[f] ?? 0) === (baseVals[f] ?? 0))) continue;
    const existingTarget = base.operations.find(item => item.kind === op.kind && sameScope(item.scope, targetScope));
    const targetBaseVals = valuesOf(existingTarget) ?? { ...nowVals, ...NEUTRAL[op.kind] };
    const merged: Values = { ...nowVals };
    for (const f of fields) {
      merged[f] = clampField(op.kind, f, (targetBaseVals[f] ?? 0) + ((nowVals[f] ?? 0) - (baseVals[f] ?? 0)));
    }
    const parsed = parseCreativeAssignmentOperationValueV1({ kind: op.kind, ...merged });
    if (parsed) deltaByKind.set(op.kind, { value: parsed, instanceId: existingTarget?.instanceId ?? op.instanceId });
  }
  if (deltaByKind.size === 0) return null;

  const operations: CreativeAssignmentOperationV1[] = [...base.operations];
  const regions: CreativeAssignmentRegionV1[] = [...base.regions];
  if (region && !regions.some(r => r.regionId === region.regionId)) regions.push(region);
  const probeGraph: CreativeAssignmentGraphV1 = { ...request.graph, regions, operations };

  const submittedIds: string[] = [];
  const submittedSlotKeys = new Set<string>();
  const nextClauses: CreativeAssignmentClauseV1[] = request.brief.clauses.filter(clause => {
    if (clause.support !== 'executable' || !clause.operation) return true;
    return base.operations.some(op => op.kind === clause.operation!.kind && sameScope(op.scope, clause.scope)
      && canonicalStableJson(valuesOf(op), CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)
        === canonicalStableJson(valuesOf(clause.operation), CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1));
  });

  let idx = input.exclusion?.clauseOffset ?? 0;
  for (const [kind, entry] of deltaByKind) {
    const scopeForOp: CreativeAssignmentScopeV1 = kind === 'vignette' && deltaByKind.size > 1 && !input.exclusion ? { kind: 'whole-photo' } : targetScope;
    const support = creativeAssignmentOperationSupportV1({
      operation: entry.value,
      scope: scopeForOp,
      source: request.attempt.source,
      graph: probeGraph,
      subjectBackgroundCapability: input.subjectBackgroundCapability,
      attemptOrigin: request.attempt.origin,
    });
    const clauseId = `intent-${request.attempt.intentRevision}-${idx++}`;
    submittedIds.push(clauseId);
    nextClauses.push({
      clauseId,
      wording: input.exclusion?.wording ?? request.text,
      required: true,
      acceptanceMethod: 'mechanical',
      operation: entry.value,
      scope: { ...scopeForOp },
      support,
      assessment: support === 'executable' ? 'unattempted' : 'unserved',
      dependsOn: [],
      conflictsWith: [],
    });
    if (support === 'executable') {
      submittedSlotKeys.add(`${scopeForOp.kind === 'whole-photo' ? 'global' : `region:${scopeForOp.regionId}`}:${kind}`);
      const slot = operations.findIndex(item => item.kind === kind && sameScope(item.scope, scopeForOp));
      // The earlier look on this control stays in its own slot, so the moved change needs an identity of its own.
      const instanceId = operations.some((item, index) => index !== slot && item.instanceId === entry.instanceId)
        ? `owned-${clauseId}` : entry.instanceId;
      const built: CreativeAssignmentOperationV1 = { ...entry.value, scope: { ...scopeForOp }, instanceId };
      if (slot >= 0) operations[slot] = built; else operations.push(built);
    }
  }

  const unsupported = nextClauses.filter(clause => submittedIds.includes(clause.clauseId) && clause.support !== 'executable');
  if (unsupported.length > 0) {
    const submitted = new Set(unsupported.map(clause => clause.clauseId));
    const brief = parseCreativeAssignmentBriefV1({
      ...request.brief,
      clauses: consolidateCreativeAssignmentClausesV1({
        clauses: [...request.brief.clauses, ...unsupported], operations: [...request.graph.operations], submittedIds: submitted,
      }),
    });
    return brief ? { code: 'interpreted', brief, graph: request.graph, submittedClauseIds: [...submitted] }
      : { code: 'refused', reason: 'invalid-input' };
  }
  pruneNeutralCarriedOperationsV1(operations, submittedSlotKeys, AMOUNT_FIELDS);
  const usedRegionIds = new Set<string>(
    operations.flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []),
  );
  if (request.graph.protection) usedRegionIds.add(request.graph.protection.regionId);
  for (const r of base.regions) usedRegionIds.add(r.regionId);
  const keptRegions = regions.filter(r => r.provenance !== 'local-match' || usedRegionIds.has(r.regionId));

  const scopeOrder = (s: CreativeAssignmentScopeV1): number =>
    s.kind === 'whole-photo' ? -1 : keptRegions.findIndex(r => r.regionId === s.regionId);
  if (request.graph.operationOrder !== 'request') {
    operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  }

  const boundedSubmitted = submittedIds.slice(0, 8);
  const consolidatedClauses = consolidateCreativeAssignmentClausesV1({
    clauses: nextClauses,
    operations,
    submittedIds: new Set(boundedSubmitted),
  });
  const nextGraph = parseCreativeAssignmentGraphV1({ ...request.graph, regions: keptRegions, operations });
  const nextBrief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses: consolidatedClauses });
  if (!nextGraph || !nextBrief) return { code: 'refused', reason: 'invalid-input' };
  return { code: 'interpreted', brief: nextBrief, graph: nextGraph, submittedClauseIds: Object.freeze(boundedSubmitted) };
}
