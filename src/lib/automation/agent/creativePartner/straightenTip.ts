import type {
  CreativeAssignmentBriefV1,
  CreativeAssignmentGraphV1,
  CreativeAssignmentOperationValueV1,
} from './assignmentTypes';
import { parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import {
  readStraightenIntentV1,
  type CreativeAssignmentStraightenProposalV1,
  type StraightenOperationValueV1,
} from './geometryAndNoise';

const MAX_STRAIGHTEN_MILLIDEGREES = 45_000;
const MAX_TIP_MILLIDEGREES = 25_000;

/** Converts Crop Auto's `{ angle, tip }` into an Ask straighten proposal, gating `tip` through `canTip`. */
export function straightenProposalFromAutoLevelV1(
  proposal: Readonly<{ angle: number; tip: number }> | null,
  toTenths: (radians: number) => number,
  canTip: (angle: number, tip: number) => boolean,
): CreativeAssignmentStraightenProposalV1 {
  if (!proposal) return { confident: false };
  const angleTenths = toTenths(proposal.angle);
  const rawTipTenths = toTenths(proposal.tip);
  const tipTenths = rawTipTenths !== 0
    && canTip(angleTenths * Math.PI / 1800, rawTipTenths * Math.PI / 1800)
    ? rawTipTenths : 0;
  if (angleTenths === 0 && rawTipTenths !== 0 && tipTenths === 0) return { confident: false };
  const angleMillidegrees = angleTenths * 100;
  const tipMillidegrees = tipTenths * 100;
  return { confident: true, angleMillidegrees, ...(tipMillidegrees !== 0 ? { tipMillidegrees } : {}) };
}

const clampMillidegrees = (value: number, limit: number): number => {
  const clamped = Math.max(-limit, Math.min(limit, Math.round(value)));
  return Object.is(clamped, -0) ? 0 : clamped;
};

/**
 * Feeds `intentCompiler.ts` a non-zero angle placeholder when auto-level finds pure vertical tip
 * (`angleMillidegrees === 0` with non-zero `tipMillidegrees`), so the compiler creates the straighten
 * clause and checks capability release without treating it as already level. `withMeasuredStraightenTipV1`
 * then installs the true `angleMillidegrees` and `tipMillidegrees`.
 */
export function straightenProposalForCompilerV1(
  proposal: CreativeAssignmentStraightenProposalV1 | null,
): CreativeAssignmentStraightenProposalV1 | null {
  if (!proposal || !proposal.confident || proposal.angleMillidegrees !== 0 || !(proposal.tipMillidegrees ?? 0)) {
    return proposal;
  }
  return { confident: true, angleMillidegrees: 1, tipMillidegrees: proposal.tipMillidegrees };
}

/**
 * Installs a measured vertical `tipMillidegrees` onto an auto-straighten draft after local interpretation.
 * Photos that are only turned (absent or zero `tipMillidegrees`) pass through untouched.
 */
export function withMeasuredStraightenTipV1<
  T extends Readonly<{
    graph: CreativeAssignmentGraphV1;
    brief: CreativeAssignmentBriefV1;
    submittedClauseIds: readonly string[];
  }>,
>(
  interpreted: T,
  proposal: CreativeAssignmentStraightenProposalV1 | null,
): T {
  if (!proposal || !proposal.confident) return interpreted;
  const tipMillidegrees = clampMillidegrees(proposal.tipMillidegrees ?? 0, MAX_TIP_MILLIDEGREES);
  if (tipMillidegrees === 0) return interpreted;
  const submitted = new Set(interpreted.submittedClauseIds);
  const autoStraightenClauseIds = new Set(
    interpreted.brief.clauses
      .filter(clause => submitted.has(clause.clauseId)
        && clause.scope.kind === 'whole-photo'
        && clause.operation?.kind === 'straighten'
        && readStraightenIntentV1(clause.wording)?.kind === 'auto')
      .map(clause => clause.clauseId),
  );
  if (autoStraightenClauseIds.size === 0) return interpreted;
  const angleMillidegrees = clampMillidegrees(proposal.angleMillidegrees, MAX_STRAIGHTEN_MILLIDEGREES);
  const nextValue: StraightenOperationValueV1 = { kind: 'straighten', angleMillidegrees, tipMillidegrees };
  const updateOp = (op: CreativeAssignmentOperationValueV1): CreativeAssignmentOperationValueV1 =>
    op.kind === 'straighten' ? nextValue : op;
  const operations = interpreted.graph.operations.map(op =>
    op.kind === 'straighten' && op.scope.kind === 'whole-photo'
      ? { ...op, angleMillidegrees, tipMillidegrees }
      : op,
  );
  const clauses = interpreted.brief.clauses.map(clause =>
    autoStraightenClauseIds.has(clause.clauseId) && clause.operation?.kind === 'straighten'
      ? { ...clause, operation: updateOp(clause.operation) }
      : clause,
  );
  const graph = parseCreativeAssignmentGraphV1({ ...interpreted.graph, operations });
  const brief = parseCreativeAssignmentBriefV1({ ...interpreted.brief, clauses });
  if (!graph || !brief) return interpreted;
  return { ...interpreted, graph, brief };
}
