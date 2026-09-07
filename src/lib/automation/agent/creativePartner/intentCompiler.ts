import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentClauseV1, CreativeAssignmentOperationValueV1, CreativeAssignmentOperationV1, CreativeAssignmentScopeV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { creativeAssignmentOperationSupportV1 } from './capabilityRelease';

type Result = Awaited<ReturnType<CreativeAssignmentStagePortsV1['interpret']>>;
type Parsed = Readonly<{ operation: CreativeAssignmentOperationValueV1 | null; scope: CreativeAssignmentScopeV1; support: CreativeAssignmentSupportV1 }>;
const sameScope = (a: CreativeAssignmentScopeV1, b: CreativeAssignmentScopeV1): boolean => a.kind === b.kind && (a.kind === 'whole-photo' || b.kind === 'region' && a.regionId === b.regionId);
const scopeKey = (scope: CreativeAssignmentScopeV1): string => scope.kind === 'whole-photo' ? 'global' : `region:${scope.regionId}`;
const order = ['exposure', 'brightness-contrast', 'temperature', 'vibrance', 'clarity', 'gaussian-blur', 'sharpen'];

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
export function interpretCreativeAssignmentLocallyV1(input: CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>): Result {
  const attempt = parseCreativeAssignmentAttemptV1(input.attempt), brief = parseCreativeAssignmentBriefV1(input.brief), graph = parseCreativeAssignmentGraphV1(input.graph);
  if (!attempt || !brief || !graph || typeof input.text !== 'string' || input.text.trim().length === 0 || input.text.length > 2000
    || attempt.assignmentId !== brief.assignmentId || attempt.intentRevision !== brief.intentRevision) return { code: 'refused', reason: 'invalid-input' };
  // Parsing a graph with the requested scope validates the scope without inventing a parallel wire parser.
  const scopeProbe = parseCreativeAssignmentBriefV1({ ...brief, clauses: [{ clauseId: 'scope-probe', wording: 'scope', required: true, acceptanceMethod: 'human', operation: null,
    scope: input.scope, support: 'needs-clarification', assessment: 'unserved', dependsOn: [], conflictsWith: [] }] });
  if (!scopeProbe) return { code: 'refused', reason: 'invalid-input' };
  const request = { ...input, attempt, brief, graph, scope: scopeProbe.clauses[0]!.scope };
  const words = input.text.split(/\s+(?:and|but|then)\s+|[;,\n]+/iu).map(piece => piece.trim()).filter(Boolean);
  if (words.length === 0 || words.length > 8) return { code: 'refused', reason: 'capacity' };
  const parsed = words.map(wording => ({ wording, ...parseClause(wording, request) }));
  const counts = new Map<string, number>();
  for (const item of parsed) if (item.operation) { const key = `${scopeKey(item.scope)}:${item.operation.kind}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
  const operations = [...graph.operations];
  const clauses: CreativeAssignmentClauseV1[] = [...brief.clauses];
  for (let index = 0; index < parsed.length; index++) {
    const item = parsed[index]!;
    const duplicate = item.operation !== null && (counts.get(`${scopeKey(item.scope)}:${item.operation.kind}`) ?? 0) > 1;
    const support = duplicate ? 'needs-clarification' : item.support;
    const previous = item.operation ? clauses.findIndex(clause => clause.operation?.kind === item.operation!.kind && sameScope(clause.scope, item.scope)) : -1;
    const clauseId = previous >= 0 && !duplicate ? clauses[previous]!.clauseId : `intent-${attempt.intentRevision}-${index}`;
    const clause: CreativeAssignmentClauseV1 = { clauseId, wording: item.wording, required: true, acceptanceMethod: 'mechanical', operation: item.operation, scope: { ...item.scope }, support,
      assessment: support === 'executable' ? 'unattempted' : 'unserved', dependsOn: [], conflictsWith: [] };
    if (previous >= 0 && !duplicate) clauses[previous] = clause; else clauses.push(clause);
    if (support !== 'executable' || !item.operation) continue;
    const slot = operations.findIndex(operation => operation.kind === item.operation!.kind && sameScope(operation.scope, item.scope));
    const instanceId = slot >= 0 ? operations[slot]!.instanceId : `owned-${attempt.intentRevision}-${index}`;
    const operation: CreativeAssignmentOperationV1 = { ...item.operation, scope: { ...item.scope }, instanceId };
    if (slot >= 0) operations[slot] = operation; else operations.push(operation);
  }
  if (clauses.length > 8 || operations.length > 8) return { code: 'refused', reason: 'capacity' };
  const scopeOrder = (scope: CreativeAssignmentScopeV1): number => scope.kind === 'whole-photo' ? -1 : graph.regions.findIndex(region => region.regionId === scope.regionId);
  operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  const nextGraph = parseCreativeAssignmentGraphV1({ ...graph, operations }), nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses });
  if (!nextGraph || !nextBrief) return { code: 'refused', reason: 'invalid-input' };
  return { code: 'interpreted', brief: nextBrief, graph: nextGraph };
}
