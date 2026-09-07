import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentClauseV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentOperationV1, CreativeAssignmentRefusedV1, CreativeAssignmentScopeV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
import { parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { creativeAssignmentOperationSupportV1 } from './capabilityRelease';

type Result = Awaited<ReturnType<CreativeAssignmentStagePortsV1['interpret']>>;
type Parsed = Readonly<{ operation: CreativeAssignmentOperationValueV1 | null; scope: CreativeAssignmentScopeV1; support: CreativeAssignmentSupportV1 }>;
const sameScope = (a: CreativeAssignmentScopeV1, b: CreativeAssignmentScopeV1): boolean => a.kind === b.kind && (a.kind === 'whole-photo' || b.kind === 'region' && a.regionId === b.regionId);
const scopeKey = (scope: CreativeAssignmentScopeV1): string => scope.kind === 'whole-photo' ? 'global' : `region:${scope.regionId}`;
const order = ['exposure', 'brightness-contrast', 'temperature', 'vibrance', 'clarity', 'gaussian-blur', 'sharpen'];

function extendedTreatment(text: string, request: CreativeAssignmentStageRequestV1, scope: CreativeAssignmentScopeV1): Parsed | null {
  const subjects = text.match(/\b(?:brightness|contrast|vibrance|saturation|clarity|blur|soften|sharpen|sharper)\b/gu) ?? [];
  if (subjects.length === 0) return null;
  const failure = (): Parsed => ({ operation: null, scope, support: 'needs-clarification' });
  if (subjects.length !== 1) return failure();
  const subject = subjects[0]!;
  const remainder = text.replace(/\b(?:please|make|it|the|this|that|photo|image|area|region|selection|selected|whole|entire|globally|overall|a|bit|little|slightly|more|less|to|by|set|increase|decrease|reduce|raise|lower|add|boost|again|further|brightness|contrast|vibrance|saturation|clarity|blur|soften|sharpen|sharper|px|pixels)\b/gu, '').replace(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?/gu, '').replace(/\s+/gu, '');
  if (remainder.length > 0) return failure();
  const numbers = text.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?/gu) ?? [];
  if (numbers.length > 1) return failure();
  const kind = subject === 'brightness' || subject === 'contrast' ? 'brightness-contrast'
    : subject === 'vibrance' || subject === 'saturation' ? 'vibrance'
      : subject === 'blur' || subject === 'soften' ? 'gaussian-blur' : subject === 'sharpen' || subject === 'sharper' ? 'sharpen' : 'clarity';
  const prior = request.graph.operations.find(operation => operation.kind === kind && sameScope(operation.scope, scope));
  const oldValue = prior?.kind === 'brightness-contrast' ? subject === 'brightness' ? prior.brightnessPermille : prior.contrastPermille
    : prior?.kind === 'vibrance' ? subject === 'vibrance' ? prior.vibrancePermille : prior.saturationPermille
      : prior?.kind === 'clarity' ? prior.amountPermille : prior?.kind === 'gaussian-blur' ? prior.stdDevMilliPixels : prior?.kind === 'sharpen' ? prior.scalePermille : 0;
  const decrease = /\b(?:less|decrease|reduce|lower)\b/u.test(text);
  let value: number;
  if (numbers.length === 1) {
    const numeric = numbers[0]!;
    if (kind === 'gaussian-blur' && numeric.includes('%') || kind !== 'gaussian-blur' && /\b(?:px|pixels)\b/u.test(text)) return failure();
    const amount = Number(numeric.replace('%', '').trim()) * (numeric.includes('%') ? 10 : 1000);
    if (!Number.isSafeInteger(amount) || Object.is(amount, -0)) return failure();
    value = /\b(?:by|increase|decrease|reduce|raise|lower|add|boost)\b/u.test(text) ? oldValue + amount * (decrease ? -1 : 1) : amount;
  } else {
    const small = /\b(?:little|bit|slightly)\b/u.test(text);
    const delta = kind === 'gaussian-blur' ? small ? 500 : 1500 : kind === 'sharpen' ? small ? 150 : 600 : small ? 50 : 100;
    value = oldValue + delta * (decrease ? -1 : 1);
  }
  const operation = parseCreativeAssignmentOperationValueV1(kind === 'brightness-contrast'
    ? { kind, brightnessPermille: subject === 'brightness' ? value : prior?.kind === kind ? prior.brightnessPermille : 0, contrastPermille: subject === 'contrast' ? value : prior?.kind === kind ? prior.contrastPermille : 0 }
    : kind === 'vibrance' ? { kind, vibrancePermille: subject === 'vibrance' ? value : prior?.kind === kind ? prior.vibrancePermille : 0, saturationPermille: subject === 'saturation' ? value : prior?.kind === kind ? prior.saturationPermille : 0 }
      : kind === 'clarity' ? { kind, amountPermille: value, radiusPixels: prior?.kind === kind ? prior.radiusPixels : 8 }
        : kind === 'gaussian-blur' ? { kind, stdDevMilliPixels: value }
          : { kind, stdDevMilliPixels: prior?.kind === kind ? prior.stdDevMilliPixels : 750, scalePermille: value, thresholdPermille: prior?.kind === kind ? prior.thresholdPermille : 0 });
  return operation ? { operation, scope, support: creativeAssignmentOperationSupportV1({ operation, scope, source: request.attempt.source, graph: request.graph }) } : failure();
}

/** A bounded local grammar. Unconsumed meaning is a visible clause, never silently dropped. */
function parseClause(wording: string, request: CreativeAssignmentStageRequestV1): Parsed {
  const text = wording.toLowerCase().replace(/[.!?]+$/u, '').trim();
  const explicitWhole = /\b(?:whole|entire) (?:photo|image)|\b(?:globally|overall)\b/u.test(text);
  const scope = explicitWhole ? { kind: 'whole-photo' as const } : request.scope;
  const failure = (support: CreativeAssignmentSupportV1): Parsed => ({ operation: null, scope, support });
  // A semantic noun never supplies a mask. The region review owns that identity.
  if (/\b(?:sky|face|skin|background|foreground|subject|eyes|hair)\b/u.test(text)) return failure('needs-target');
  if (/\b(?:keep|protect|preserve|unchanged|remove|erase|replace|crop|rotate|straighten)\b/u.test(text)) return failure('guided');
  if (/\b(?:this|selected) (?:area|region|selection)\b/u.test(text) && scope.kind !== 'region' && !explicitWhole) return failure('needs-target');
  const extended = extendedTreatment(text, request, scope);
  if (extended) return extended;
  const warm = /\b(?:warm|warmer|warmth|warming)\b/u.test(text), cool = /\b(?:cool|cooler|cooling)\b/u.test(text);
  const bright = /\b(?:bright|brighter|brighten)\b/u.test(text), dark = /\b(?:dark|darker|darken)\b/u.test(text);
  const temperature = warm || cool || /\btemperature\b/u.test(text), exposure = bright || dark || /\bexposure\b/u.test(text);
  if (temperature === exposure || warm && cool || bright && dark) return failure(temperature || exposure ? 'needs-clarification' : 'unsupported');
  const remainder = text.replace(/\b(?:please|make|it|the|this|that|photo|image|area|region|selection|selected|whole|entire|globally|overall|a|bit|little|slightly|much|more|less|warmer|warm|warmth|warming|cool|cooler|cooling|temperature|exposure|bright|brighter|brighten|dark|darker|darken|to|by|ev|stop|stops|set|increase|decrease|reduce|raise|lower|add|again|further)\b/gu, '').replace(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?/gu, '').replace(/\s+/gu, '');
  if (remainder.length > 0) return failure('needs-clarification');
  const numbers = text.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*%?/gu) ?? [];
  if (numbers.length > 1) return failure('needs-clarification');
  const kind = temperature ? 'temperature' : 'exposure';
  const prior = request.graph.operations.find(operation => operation.kind === kind && sameScope(operation.scope, scope));
  const oldValue = prior?.kind === 'temperature' ? prior.temperaturePermille : prior?.kind === 'exposure' ? prior.exposureMilliEv : 0;
  const negative = /\b(?:less|decrease|reduce|lower)\b/u.test(text) ? -1 : 1;
  const direction = (cool || dark ? -1 : 1) * negative;
  let value: number;
  if (numbers.length === 1) {
    const numeric = numbers[0]!;
    if (exposure && numeric.includes('%')) return failure('needs-clarification');
    const scaled = Number(numeric.replace('%', '').trim()) * (numeric.includes('%') ? 10 : 1000);
    if (!Number.isSafeInteger(scaled) || Object.is(scaled, -0)) return failure('needs-clarification');
    const relative = /\b(?:by|increase|decrease|reduce|raise|lower|add)\b/u.test(text);
    value = relative ? oldValue + scaled * direction : scaled;
  } else {
    if (!warm && !cool && !bright && !dark) return failure('needs-clarification');
    const small = /\b(?:slightly|little|bit|less)\b/u.test(text);
    const delta = temperature ? small ? 60 : 180 : small ? 100 : 250;
    value = oldValue + delta * direction;
  }
  const operation = parseCreativeAssignmentOperationValueV1(temperature
    ? { kind: 'temperature', temperaturePermille: value, tintPermille: prior?.kind === 'temperature' ? prior.tintPermille : 0 }
    : { kind: 'exposure', exposureMilliEv: value });
  if (!operation) return failure('needs-clarification');
  return { operation, scope, support: creativeAssignmentOperationSupportV1({ operation, scope, source: request.attempt.source, graph: request.graph }) };
}

/** Pure interpretation only; no renderer, provider, resource, publication, or mask authority. */
function interpretCreativeAssignmentV1(input: CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>, route: 'local' | 'model'): Result {
  const attempt = parseCreativeAssignmentAttemptV1(input.attempt), brief = parseCreativeAssignmentBriefV1(input.brief), graph = parseCreativeAssignmentGraphV1(input.graph);
  if (!attempt || !brief || !graph || typeof input.text !== 'string' || input.text.trim().length === 0 || input.text.length > 2000
    || attempt.assignmentId !== brief.assignmentId || attempt.intentRevision !== brief.intentRevision) return { code: 'refused', reason: 'invalid-input' };
  // Parsing a graph with the requested scope validates the scope without inventing a parallel wire parser.
  const scopeProbe = parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ clauseId: 'scope-probe', wording: 'scope', required: true, acceptanceMethod: 'human', operation: null,
    scope: input.scope, support: 'needs-clarification', assessment: 'unserved', dependsOn: [], conflictsWith: [] }] });
  if (!scopeProbe) return { code: 'refused', reason: 'invalid-input' };
  if (route === 'model' && attempt.origin !== 'model') return { code: 'refused', reason: 'invalid-input' };
  const request = { ...input, attempt, brief, graph, scope: scopeProbe.clauses[0]!.scope };
  const words = input.text.split(/\s+(?:and|but|then)\s+|[;,\n]+/iu).map(piece => piece.trim()).filter(Boolean);
  // CP0 §35 / R101: the eight-clause canonical budget is a semantic limit on ONE submission.
  // This is where it is spent, and it is the only place the words a person just wrote are capped.
  if (words.length === 0 || words.length > 8) return { code: 'refused', reason: 'capacity' };
  const parsed = words.map(wording => ({ wording, ...parseClause(wording, request) }));
  const counts = new Map<string, number>();
  for (const item of parsed) if (item.operation) { const key = `${scopeKey(item.scope)}:${item.operation.kind}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  const operations = [...graph.operations];
  const clauses: CreativeAssignmentClauseV1[] = [...brief.clauses];
  const submittedIds = new Set<string>();
  for (let index = 0; index < parsed.length; index++) {
    const item = parsed[index]!;
    const duplicate = item.operation !== null && (counts.get(`${scopeKey(item.scope)}:${item.operation.kind}`) ?? 0) > 1;
    const support = duplicate ? 'needs-clarification' : item.support;
    const previous = item.operation ? clauses.findIndex(clause => clause.operation?.kind === item.operation!.kind && sameScope(clause.scope, item.scope)) : -1;
    const clauseId = previous >= 0 && !duplicate ? clauses[previous]!.clauseId : `intent-${attempt.intentRevision}-${index}`;
    const acceptanceMethod = route === 'model' && (item.operation === null || !/[0-9]/u.test(item.wording)) ? 'semantic-advisory' as const : 'mechanical' as const;
    const clause: CreativeAssignmentClauseV1 = { clauseId, wording: item.wording, required: true, acceptanceMethod, operation: item.operation, scope: { ...item.scope }, support,
      assessment: support === 'executable' ? 'unattempted' : 'unserved', dependsOn: [], conflictsWith: [] };
    if (previous >= 0 && !duplicate) clauses[previous] = clause; else clauses.push(clause);
    submittedIds.add(clauseId);
    if (route === 'model' || support !== 'executable' || !item.operation) continue;
    const slot = operations.findIndex(operation => operation.kind === item.operation!.kind && sameScope(operation.scope, item.scope));
    const instanceId = slot >= 0 ? operations[slot]!.instanceId : `owned-${attempt.intentRevision}-${index}`;
    const operation: CreativeAssignmentOperationV1 = { ...item.operation, scope: { ...item.scope }, instanceId };
    if (slot >= 0) operations[slot] = operation; else operations.push(operation);
  }
  // R101: clauses carried in from earlier submissions (CP1 §5) stay listed with their unmet
  // state, so they may not spend this submission's budget — eight accumulated carries must not
  // refuse the next executable request outright, which is what counting the whole brief did.
  // They keep a budget of their own so the brief stays bounded, and nothing is evicted: over it
  // the request is refused, and explicit withdrawal is how a person makes room.
  const carried = clauses.filter(clause => !submittedIds.has(clause.clauseId));
  if (carried.length > 8 || operations.length > 8) return { code: 'refused', reason: 'capacity' };
  const scopeOrder = (scope: CreativeAssignmentScopeV1): number => scope.kind === 'whole-photo' ? -1 : graph.regions.findIndex(region => region.regionId === scope.regionId);
  operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  const nextGraph = parseCreativeAssignmentGraphV1({ ...graph, operations }), nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses });
  if (!nextGraph || !nextBrief) return { code: 'refused', reason: 'invalid-input' };
  return { code: 'interpreted', brief: nextBrief, graph: nextGraph };
}

export function interpretCreativeAssignmentLocallyV1(input: CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>): Result {
  return interpretCreativeAssignmentV1(input, 'local');
}

/**
 * The explicit model route reuses the bounded photographic vocabulary. Qualitative
 * goals require visual review; numeric instructions retain mechanical acceptance.
 * Operation values are inert intent descriptors here: only a separately reviewed
 * provider proposal can enter the native graph. Unsupported meaning stays visible.
 */
export function interpretCreativeAssignmentForModelV1(input: CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>): Result {
  return interpretCreativeAssignmentV1(input, 'model');
}

/** Inert model/template values share local scope and slot semantics; they never claim clause completion. */
export function applyCreativeAssignmentOperationValuesV1(
  request: CreativeAssignmentStageRequestV1,
  values: readonly CreativeAssignmentOperationValueV1[],
  instanceIds: readonly string[],
): CreativeAssignmentGraphV1 | CreativeAssignmentRefusedV1 {
  const graph = parseCreativeAssignmentGraphV1(request.graph), attempt = parseCreativeAssignmentAttemptV1(request.attempt);
  const entries = readDenseDataArray(values, 8), ids = readDenseDataArray(instanceIds, 8);
  if (!graph || !attempt || !entries || entries.length === 0 || !ids || ids.length !== entries.length
    || ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(id)) || new Set(ids).size !== ids.length) return { code: 'refused', reason: 'invalid-input' };
  const operations = [...graph.operations], seen = new Set<string>();
  for (let index = 0; index < entries.length; index++) {
    const value = parseCreativeAssignmentOperationValueV1(entries[index]);
    if (!value || seen.has(value.kind)) return { code: 'refused', reason: 'invalid-input' };
    seen.add(value.kind);
    const support = creativeAssignmentOperationSupportV1({ operation: value, source: attempt.source, graph, scope: request.scope });
    if (support !== 'executable') return { code: 'refused', reason: support === 'needs-target' ? 'needs-target' : 'unsupported' };
    const slot = operations.findIndex(operation => operation.kind === value.kind && sameScope(operation.scope, request.scope));
    const operation: CreativeAssignmentOperationV1 = { ...value, scope: { ...request.scope }, instanceId: slot >= 0 ? operations[slot]!.instanceId : ids[index] as string };
    if (slot >= 0) operations[slot] = operation; else operations.push(operation);
  }
  const scopeOrder = (scope: CreativeAssignmentScopeV1): number => scope.kind === 'whole-photo' ? -1 : graph.regions.findIndex(region => region.regionId === scope.regionId);
  operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  return parseCreativeAssignmentGraphV1({ ...graph, operations }) ?? { code: 'refused', reason: 'invalid-input' };
}
