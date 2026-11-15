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
): readonly SubjectBackgroundRequest[] | null {
  if (origin !== 'local' || typeof wording !== 'string' || wording.length > 2000) return null;
  const text = wording.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ')
    .replace(/^please /u, '').replace(/ please$/u, '');
  const subject = '(?:(?:the )?(?:subject|person)|them)';
  const background = '(?:the )?background';
  const at = (target: SubjectBackgroundTarget, operations: readonly CreativeAssignmentOperationValueV1[]): SubjectBackgroundRequest =>
    Object.freeze({ target, operations: Object.freeze(operations.map(operation => Object.freeze(operation))) });
  if (/^(?:(?:blur|soften) (?:the )?background(?: a lot| strong)?|(?:blur|soften) (?:the )?background (?:slightly|a little))$/u.test(text)) {
    const base = size && Number.isFinite(size.width) && Number.isFinite(size.height) ? Math.max(3000, Math.min(16000, Math.round(Math.min(size.width, size.height) / Math.max(size.width, size.height) * 1500 * 8))) : 8000;
    const amount = Math.min(24000, Math.round(base * (/(?: a lot| strong)$/u.test(text) ? 2 : / (?:slightly|a little)$/u.test(text) ? 0.375 : 1))); 
    return Object.freeze([at('background', [{ kind: 'gaussian-blur', stdDevMilliPixels: amount }])]);
  }
  if (new RegExp(`^(?:darken|dim) ${background}$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: -350 }])]);
  }
  if (new RegExp(`^(?:(?:brighten|lighten) ${background}|make ${background} (?:brighter|lighter)|(?:brighter|lighter) background)$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: 350 }])]);
  }
  if (new RegExp(`^(?:(?:whiten|clean up) ${background}|make ${background} (?:whiter|cleaner)|(?:whiter|cleaner) background)$`, 'u').test(text)) {
    return Object.freeze([at('background', [
      { kind: 'exposure', exposureMilliEv: 280 },
      { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -400 },
    ])]);
  }
  if (new RegExp(`^brighten ${subject}$`, 'u').test(text)) {
    return Object.freeze([at('subject', [{ kind: 'exposure', exposureMilliEv: 350 }])]);
  }
  if (new RegExp(`^(?:warm up|warm) ${subject}$`, 'u').test(text)) {
    return Object.freeze([at('subject', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }])]);
  }
  if (new RegExp(`^(?:make ${background} black and white|desaturate ${background}|colou?r pop|keep only ${subject} in colou?r)$`, 'u').test(text)) {
    return Object.freeze([at('background', [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }])]);
  }
  if (new RegExp(`^make ${subject} pop$`, 'u').test(text)) {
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
  request: import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>,
  bindings: readonly Readonly<{ target: SubjectBackgroundTarget; region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1 }>[],
): import('@/lib/automation/agent/creativePartner/intentCompiler').CreativeAssignmentSubmittedInterpretationV1 | import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRefusedV1 {
  const descriptions = readSubjectBackgroundRequest(request.text, request.attempt.origin, request.attempt.source);
  if (!descriptions || descriptions.length !== bindings.length) return { code: 'refused', reason: 'invalid-input' };
  const regions = [...request.graph.regions];
  const operations = [...request.graph.operations];
  const clauses = [...request.brief.clauses];
  const submittedClauseIds: string[] = [];
  let index = 0;
  for (const description of descriptions) {
    const binding = bindings.find(entry => entry.target === description.target);
    if (!binding || !subjectBackgroundCapabilityAdmitsV1(request.subjectBackgroundCapability, request.attempt.origin, binding.region)) return { code: 'refused', reason: 'stale-region' };
    if (!regions.some(region => region.regionId === binding.region.regionId)) regions.push(binding.region);
    const regionId = binding.region.regionId;
    for (const value of description.operations) {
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
  const order = ['exposure', 'brightness-contrast', 'temperature', 'vibrance', 'clarity', 'gaussian-blur', 'sharpen', 'vignette', 'film-grain', 'sepia', 'glow', 'invert', 'shadows-highlights'];
  const scopeOrder = (scope: typeof operations[number]['scope']): number => {
    if (scope.kind === 'whole-photo') return -1;
    return regions.findIndex(region => region.regionId === scope.regionId);
  };
  operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  const graph = parseCreativeAssignmentGraphV1({ ...request.graph, regions, operations });
  const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses });
  return graph && brief ? { code: 'interpreted', graph, brief, submittedClauseIds } : { code: 'refused', reason: 'capacity' };
}
