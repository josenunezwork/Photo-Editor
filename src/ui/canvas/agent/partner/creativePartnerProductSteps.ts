import type { CreativeAssignmentStagePortsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusedV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { consolidateCreativeAssignmentClausesV1 } from '@/lib/automation/agent/creativePartner/clauseLedger';
import {
  CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1, readCreativeAssignmentShopOperationV1,
  type CreativeAssignmentConversationV1, type interpretCreativeAssignmentLocallyV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { creativeAssignmentParseRefusalV1, recordCreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/refusalDiagnostics';
import { readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { hasUnkeptDraftOperationsV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { productEditNeedsFlatPhotoV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { whiteAskedLastV1, type InterpretedMessageV1 } from './creativePartnerProductDraft';
import { PRODUCT_DRAFT_COPY } from './creativePartnerSubjectBackgroundCopy';
type ProductEditValue = Extract<CreativeAssignmentOperationValueV1, { kind: 'frame-subject' | 'floor-shadow' }>;
const isProductEdit = (operation: CreativeAssignmentOperationValueV1): operation is ProductEditValue =>
  operation.kind === 'frame-subject' || operation.kind === 'floor-shadow';

export type PhotoStepRequest = Parameters<CreativeAssignmentStagePortsV1['interpret']>[0]
  & Readonly<{ conversation?: CreativeAssignmentConversationV1 | null; placeLight?: Readonly<{ thingsLight: number; draftExposureMilliEv: number }> }>;
type Interpreted = ReturnType<typeof interpretCreativeAssignmentLocallyV1>;
const refused = (reason: CreativeAssignmentRefusedV1['reason']): CreativeAssignmentRefusedV1 => ({ code: 'refused', reason });

/** Centring and floor shadows in one message: what the photo can take, what is left out by name, and the steps in order. */
export function createCreativePartnerProductStepsV1(ports: Readonly<{
  keptGraph(): CreativeAssignmentGraphV1 | null;
  productEditBlock(graph: CreativeAssignmentGraphV1): 'photo' | 'beside' | null | undefined;
  interpretPhotoStep(request: PhotoStepRequest, signal: AbortSignal, briefWhite: boolean, stepOffset?: number): Promise<Interpreted>;
  isWebCutoutRefused?(): boolean;
}>) {
  const productEditNextStep = (request: PhotoStepRequest, besideNoise = false) => besideNoise ? PRODUCT_DRAFT_COPY.besideNoise : hasUnkeptDraftOperationsV1(request.graph, ports.keptGraph())
    ? PRODUCT_DRAFT_COPY.besideDraft : PRODUCT_DRAFT_COPY.layered;
  const photoBlocks = (graph: CreativeAssignmentGraphV1, operation: ProductEditValue): boolean => ports.productEditBlock({ ...graph, regions: [], protection: null,
    operations: [{ ...operation, scope: { kind: 'whole-photo' }, instanceId: 'product-edit' }] }) === 'photo';
  /** Centring and a floor shadow on a photo that is not one flat layer: said before a subject is looked for. */
  const photoBlocksProductEdit = (request: PhotoStepRequest, operation: ProductEditValue): boolean => {
    if (!photoBlocks(request.graph, operation)) return false;
    productSteps.failure = productEditNextStep(request); productSteps.blockedEdit = operation;
    return true;
  };
  /**
   * “Make the background white and centre the product”: a white background asked for first only brightens a near-white one,
   * as a masked look the centring cannot be drafted with. Asked for after the centring it is the plate the product is
   * laid on, and both are drafted. The two orders ask for the same picture.
   */
  const productEditsBeforeWhiteBackdrop = (request: PhotoStepRequest, steps: readonly string[]): readonly string[] => {
    const at = steps.findIndex(text => readBackgroundReplacementRequestV1(text)?.isWhiteStudio === true);
    if (at < 0) return steps;
    const later = steps.slice(at).filter(text => readCreativeAssignmentShopOperationV1(text, request) !== null
      || readSubjectBackgroundRequest(text, 'local', request.attempt.source)?.some(target => target.operations.some(isProductEdit)) === true);
    return later.length === 0 ? steps : [...steps.slice(0, at), ...later, ...steps.slice(at).filter(text => !later.includes(text))];
  };
  /**
   * Centring and a floor shadow rewrite one flat photo layer, so some edits cannot be drafted with them. The part asked
   * for now is then left out by name and the rest is drafted, instead of the adapter refusing the whole request.
   */
  const leaveOutBlockedProductEdits = (request: PhotoStepRequest,
    interpreted: ReturnType<typeof interpretCreativeAssignmentLocallyV1>): ReturnType<typeof interpretCreativeAssignmentLocallyV1> => {
    if (interpreted.code !== 'interpreted' || request.attempt.origin !== 'local') return interpreted;
    const submitted = new Set(interpreted.submittedClauseIds);
    const asked = interpreted.brief.clauses.filter(clause => submitted.has(clause.clauseId));
    if (asked.length > 0 && asked.every(clause => clause.support === 'guided' && clause.operation && isProductEdit(clause.operation))) {
      productSteps.failure = productEditNextStep(request);
      return refused('unsupported');
    }
    const block = ports.productEditBlock(interpreted.graph);
    if (!block) return interpreted;
    if (request.graph.operations.some(isProductEdit)) {
      productSteps.failure = PRODUCT_DRAFT_COPY.besideProduct;
      return refused('unsupported');
    }
    const operations = interpreted.graph.operations.filter(operation => !isProductEdit(operation));
    if (JSON.stringify(operations) === JSON.stringify(request.graph.operations)) {
      productSteps.failure = productEditNextStep(request, block === 'beside' && !productEditNeedsFlatPhotoV1({ operations }));
      return refused('unsupported');
    }
    const clauses = interpreted.brief.clauses.map(clause => submitted.has(clause.clauseId) && clause.support === 'executable'
      && clause.operation && isProductEdit(clause.operation) ? { ...clause, support: 'guided' as const, assessment: 'unserved' as const } : clause);
    // With one edit left there is no order to keep. Left in, the next look would count as said with the crop and lie on the backdrop too.
    const { operationOrder, ...rest } = interpreted.graph;
    const graph = parseCreativeAssignmentGraphV1({ ...rest, operations,
      ...(operationOrder && (operations.length > 1 || request.graph.operationOrder) ? { operationOrder } : {}) });
    const brief = parseCreativeAssignmentBriefV1({ ...interpreted.brief, clauses });
    return graph && brief ? { ...interpreted, graph, brief }
      : refused(recordCreativeAssignmentRefusalV1('photo-step-brief', creativeAssignmentParseRefusalV1({ operations, clauses })));
  };
  const interpretCompoundPhoto = async (request: PhotoStepRequest, signal: AbortSignal, briefWhite: boolean,
    words: readonly string[], said: readonly string[] = words): Promise<InterpretedMessageV1> => {
    const limit = CREATIVE_ASSIGNMENT_SUBMISSION_CLAUSE_BUDGET_V1;
    let graph = request.graph;
    let brief = request.brief;
    const submitted = new Set<string>();
    const appliedWordings: string[] = [];
    let overflowWordings: readonly string[] = [];
    // `words` may run in another order than they were said; the background is decided by the order said.
    let whiteAskedLast: boolean | null = null, whiteAskedAt = -1;
    for (const [index, text] of words.entries()) {
      if (signal.aborted) return refused('cancelled');
      if (index >= limit) {
        overflowWordings = words.slice(index);
        break;
      }
      productSteps.blockedEdit = null;
      const result = await ports.interpretPhotoStep({ ...request, graph, brief, text }, signal, briefWhite, index * limit);
      const blocked = productSteps.blockedEdit as ProductEditValue | null;
      if (result.code === 'refused') {
        if (ports.isWebCutoutRefused?.()) return result;
        if (result.reason === 'capacity' || result.reason === 'clause-budget') {
          overflowWordings = words.slice(index);
          break;
        }
        if (result.reason !== 'unsupported' && result.reason !== 'needs-target' && result.reason !== 'needs-clarification') return result;
        const clauseId = `intent-${request.attempt.intentRevision}-${index * limit}`;
        const clauses = consolidateCreativeAssignmentClausesV1({
          clauses: [...brief.clauses, {
            clauseId, wording: text, required: true, acceptanceMethod: 'mechanical', operation: blocked,
            scope: request.scope, support: blocked ? 'guided' : result.reason, assessment: 'unserved', dependsOn: [], conflictsWith: [],
          }],
          operations: graph.operations, submittedIds: new Set([...submitted, clauseId]),
        });
        const next = parseCreativeAssignmentBriefV1({ ...brief, clauses });
        if (!next) return refused(recordCreativeAssignmentRefusalV1('photo-step-brief', creativeAssignmentParseRefusalV1({ clauses })));
        brief = next;
        submitted.add(clauseId);
        continue;
      }
      const nextIds = new Set([...submitted, ...result.submittedClauseIds]);
      if (nextIds.size > limit) {
        overflowWordings = words.slice(index);
        break;
      }
      // A later backdrop stage can cover an earlier edit of the same area. Keep the live graph and its
      // clause list together so a covered edit never claims a separate native operation.
      for (const id of nextIds) {
        if (result.brief.clauses.some(clause => clause.clauseId === id)) submitted.add(id);
        else submitted.delete(id);
      }
      if (result.brief.clauses.some(clause => result.submittedClauseIds.includes(clause.clauseId) && clause.support === 'executable')) {
        appliedWordings.push(text);
      }
      const asksWhite = whiteAskedLastV1(result), at = said.lastIndexOf(text);
      if (asksWhite !== null && at >= whiteAskedAt) { whiteAskedLast = asksWhite; whiteAskedAt = at; }
      graph = result.graph;
      brief = result.brief;
    }
    if (submitted.size === 0) return refused('clause-budget');
    return {
      code: 'interpreted', graph, brief, submittedClauseIds: [...submitted], whiteAskedLast,
      ...(overflowWordings.length > 0 ? { clauseBudgetExceeded: true, appliedWordings, overflowWordings } : {}),
    };
  };

  /** One set of answers per request; the host clears them when a request starts. */
  const productSteps = {
    failure: null as string | null,
    /** The centring or floor shadow the last step asked for on a photo that cannot take it. */
    blockedEdit: null as ProductEditValue | null,
    blockedByLayers: false,
    skippedReasons: new Map<string, string>(),
    productEditNextStep, photoBlocks, photoBlocksProductEdit, productEditsBeforeWhiteBackdrop, leaveOutBlockedProductEdits, interpretCompoundPhoto,
  };
  return productSteps;
}
