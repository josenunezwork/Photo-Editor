import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { consolidateCreativeAssignmentClausesV1, pruneNeutralCarriedOperationsV1 } from '@/lib/automation/agent/creativePartner/clauseLedger';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1, CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { subjectBackgroundCapabilityAdmitsV1 } from './subjectBackgroundCapability';
import { parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

export type SubjectBackgroundTarget = 'subject' | 'background';
export interface SubjectBackgroundRequest {
  readonly target: SubjectBackgroundTarget;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
}

/** Target words describe a proposal only; they never supply a mask or admit an operation. */
export function readSubjectBackgroundRequest(
  wording: string,
  origin: CreativeAssignmentAttemptV1['origin'],
  size?: Readonly<{ width: number; height: number }>,
  options?: Readonly<{ studioLightBackground?: boolean }>,
): readonly SubjectBackgroundRequest[] | null {
  if (origin !== 'local' || typeof wording !== 'string' || wording.length > 2000) return null;
  const text = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);
  const personSubject = '(?:(?:the )?(?:subject|person|people|face|portrait)|them)';
  const productSubject = '(?:the )?(?:product|item|shoe|shoes|sneaker|sneakers|bottle|watch|bag)';
  const sceneSubject = '(?:the )?(?:dish|plate|food|meal|dog|puppy|cat|kitten|pet|animal)';
  const subject = `(?:${personSubject}|${productSubject}|${sceneSubject})`;
  const bareSubjectNoun = '(?:subject|person|people|face|portrait|product|item|shoe|shoes|sneaker|sneakers|bottle|watch|bag|dish|plate|food|meal|dog|puppy|cat|kitten|pet|animal)';
  const background = '(?:the )?background';
  const at = (target: SubjectBackgroundTarget, operations: readonly CreativeAssignmentOperationValueV1[]): SubjectBackgroundRequest =>
    Object.freeze({ target, operations: Object.freeze(operations.map(operation => Object.freeze(operation))) });
  if (/^(?:(?:blur|soften) (?:the )?background(?: a lot| strong)?|(?:blur|soften) (?:the )?background (?:slightly|a little|a bit))$/u.test(text)) {
    const hasSize = Boolean(size && Number.isFinite(size.width) && Number.isFinite(size.height));
    const base = hasSize ? Math.max(3000, Math.min(16000, Math.round(Math.min(size!.width, size!.height) / Math.max(size!.width, size!.height) * 1500 * 8))) : 8000;
    const gentle = / (?:slightly|a little|a bit)$/u.test(text);
    const amount = Math.min(
      24000,
      gentle
        ? (hasSize ? Math.max(5800, Math.round(base * 0.6)) : Math.round(base * 0.375))
        : Math.round(base * (/(?: a lot| strong)$/u.test(text) ? 2 : 1)),
    );
    return Object.freeze([at('background', [{ kind: 'gaussian-blur', stdDevMilliPixels: amount }])]);
  }
  if (new RegExp(`^(?:darken|dim) ${background}$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: -350 }])]);
  }
  if (new RegExp(`^(?:(?:brighten|lighten) ${background}|make ${background} (?:brighter|lighter)|(?:brighter|lighter) background)$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: 350 }])]);
  }
  if (new RegExp(`^(?:(?:make )?${background} (?:pure )?white|(?:a )?(?:pure |clean )?white background)$`, 'u').test(text)) {
    return Object.freeze([at('background', [
      { kind: 'exposure', exposureMilliEv: 350 },
      { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -600 },
    ])]);
  }
  if (new RegExp(`^(?:(?:whiten|clean up) ${background}|make ${background} (?:whiter|cleaner)|(?:whiter|cleaner) background)$`, 'u').test(text)) {
    return Object.freeze([at('background', [
      { kind: 'exposure', exposureMilliEv: 280 },
      { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -400 },
    ])]);
  }
  if (new RegExp(`^(?:(?:brighten|lighten) ${subject}|make ${subject} (?:brighter|lighter)|(?:brighter|lighter) (?:the )?${bareSubjectNoun})$`, 'u').test(text)) {
    return Object.freeze([at('subject', [{ kind: 'exposure', exposureMilliEv: 350 }])]);
  }
  if (/^(?:(?:warm up|warm) (?:the )?skin(?: tones)?|make (?:the )?skin(?: tones)? warmer|warmer skin(?: tones)?|warmer face)$/u.test(text)) {
    return Object.freeze([at('subject', [{ kind: 'temperature', temperaturePermille: 280, tintPermille: 0 }])]);
  }
  if (new RegExp(`^(?:(?:warm up|warm) ${subject}|make ${subject} warmer)$`, 'u').test(text)) {
    return Object.freeze([at('subject', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }])]);
  }
  if (new RegExp(`^(?:(?:more|increase|add) contrast (?:on|to|in) ${subject}|make ${subject} more contrasty)$`, 'u').test(text)) {
    return Object.freeze([at('subject', [
      { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 180 },
      { kind: 'shadows-highlights', shadowsPermille: 120, highlightsPermille: 0 },
    ])]);
  }
  if (new RegExp(`^(?:make ${background} black and white|desaturate ${background}|colou?r pop|keep only ${subject} in colou?r)$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }])]);
  }
  if (new RegExp(`^make ${productSubject} (?:pop|stand out)$`, 'u').test(text)
    || (options?.studioLightBackground === true && new RegExp(`^make ${subject} (?:pop|stand out)$`, 'u').test(text))) {
    return Object.freeze([at('subject', [
      { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 160 },
      { kind: 'vibrance', vibrancePermille: 200, saturationPermille: 0 },
      { kind: 'shadows-highlights', shadowsPermille: 240, highlightsPermille: 0 },
    ])]);
  }
  if (new RegExp(`^make ${subject} (?:pop|stand out)$`, 'u').test(text)) {
    return Object.freeze([
      at('subject', [{ kind: 'exposure', exposureMilliEv: 150 }, { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 },
        { kind: 'vibrance', vibrancePermille: 180, saturationPermille: 0 }]),
      at('background', [{ kind: 'exposure', exposureMilliEv: -180 }]),
    ]);
  }
  return null;
}

export function isBackgroundBlurOnlyRequestV1(wording: string, origin: CreativeAssignmentAttemptV1['origin']): boolean {
  const requests = readSubjectBackgroundRequest(wording, origin);
  return !!requests && requests.length > 0 && requests.every(item =>
    item.target === 'background' && item.operations.every(operation => operation.kind === 'gaussian-blur'));
}

/** Build a graph only from regions privately admitted for this source by the native host. */
export function interpretSubjectBackgroundRequestV1(
  request: import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentStageRequestV1 & Readonly<{ text: string; studioLightBackground?: boolean }>,
  bindings: readonly Readonly<{ target: SubjectBackgroundTarget; region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1 }>[],
): import('@/lib/automation/agent/creativePartner/intentCompiler').CreativeAssignmentSubmittedInterpretationV1 | import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRefusedV1 {
  const descriptions = readSubjectBackgroundRequest(request.text, request.attempt.origin, request.attempt.source, { studioLightBackground: request.studioLightBackground });
  if (!descriptions || descriptions.length !== bindings.length) return { code: 'refused', reason: 'invalid-input' };
  const regions = [...request.graph.regions];
  const operations = [...request.graph.operations];
  const clauses = [...request.brief.clauses];
  const submittedClauseIds: string[] = [];
  const submittedSlotKeys = new Set<string>();
  let index = 0;
  for (const description of descriptions) {
    const binding = bindings.find(entry => entry.target === description.target);
    if (!binding || !subjectBackgroundCapabilityAdmitsV1(request.subjectBackgroundCapability, request.attempt.origin, binding.region)) return { code: 'refused', reason: 'stale-region' };
    if (!regions.some(region => region.regionId === binding.region.regionId)) regions.push(binding.region);
    const regionId = binding.region.regionId;
    for (const value of description.operations) {
      submittedSlotKeys.add(`region:${regionId}:${value.kind}`);
      const previous = clauses.findIndex(clause => clause.operation?.kind === value.kind && clause.scope.kind === 'region' && clause.scope.regionId === regionId);
      const clauseId = previous < 0 ? `intent-${request.attempt.intentRevision}-${index}` : clauses[previous]!.clauseId;
      const slot = operations.findIndex(operation => operation.kind === value.kind && operation.scope.kind === 'region' && operation.scope.regionId === regionId);
      const operation = { ...value, scope: { kind: 'region' as const, regionId }, instanceId: slot < 0 ? `owned-${request.attempt.intentRevision}-${index}` : operations[slot]!.instanceId };
      if (slot < 0) operations.push(operation); else operations[slot] = operation;
      const clause = { clauseId, wording: request.text, required: true, acceptanceMethod: 'mechanical' as const, operation: { ...value }, scope: { kind: 'region' as const, regionId }, support: 'executable' as const, assessment: 'unattempted' as const, dependsOn: [], conflictsWith: [] };
      if (previous < 0) clauses.push(clause); else clauses[previous] = clause;
      submittedClauseIds.push(clauseId);
      index++;
    }
  }
  pruneNeutralCarriedOperationsV1(operations, submittedSlotKeys, CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1);
  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  const scopeOrder = (scope: typeof operations[number]['scope']): number => {
    if (scope.kind === 'whole-photo') return -1;
    return regions.findIndex(region => region.regionId === scope.regionId);
  };
  operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  const boundedSubmitted = submittedClauseIds.slice(0, 8);
  const consolidatedClauses = consolidateCreativeAssignmentClausesV1({
    clauses,
    operations,
    submittedIds: new Set(boundedSubmitted),
  });
  const graph = parseCreativeAssignmentGraphV1({ ...request.graph, regions, operations });
  const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses: consolidatedClauses });
  return graph && brief ? { code: 'interpreted', graph, brief, submittedClauseIds: boundedSubmitted } : { code: 'refused', reason: 'capacity' };
}
