import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { canonicalCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { replaceTasteCoordinateV1, tasteCoordinateV1, tasteCoordinateValueV1 } from './tasteExperiment';

/**
 * An explicit Prefer A/B is a deliberate correction of the one coordinate the comparison varied,
 * not a new clause and not a verdict on any other clause. The brief follows the chosen value so
 * the clause that already owns that slot keeps describing the graph the host actually proved.
 *
 * It refuses unless the chosen graph is exactly the base graph with that single coordinate
 * replaced, and unless exactly one whole-photo clause owns the coordinate the base graph had.
 * Wording, identity, support, acceptance method and every other clause stay untouched: an
 * unserved clause can never become served because a comparison was answered.
 */
export function refineCreativeAssignmentTasteClauseV1(
  briefInput: CreativeAssignmentBriefV1,
  baseInput: CreativeAssignmentGraphV1,
  chosenInput: CreativeAssignmentGraphV1,
  instanceId: string,
): CreativeAssignmentBriefV1 | null {
  const brief = parseCreativeAssignmentBriefV1(briefInput);
  const base = parseCreativeAssignmentGraphV1(baseInput);
  const chosen = parseCreativeAssignmentGraphV1(chosenInput);
  if (!brief || !base || !chosen) return null;
  const from = tasteCoordinateV1(base, instanceId);
  const to = tasteCoordinateV1(chosen, instanceId);
  if (!from || !to || from.kind !== to.kind) return null;
  const replaced = replaceTasteCoordinateV1(base, instanceId, tasteCoordinateValueV1(to));
  if (!replaced || canonicalCreativeAssignmentGraphV1(replaced) !== canonicalCreativeAssignmentGraphV1(chosen)) return null;
  if (canonicalCreativeAssignmentGraphV1(base) === canonicalCreativeAssignmentGraphV1(chosen)) return brief;
  const { instanceId: _fromInstance, scope: _fromScope, ...previous } = from;
  const { instanceId: _toInstance, scope: _toScope, ...next } = to;
  const key = canonicalStableJson(previous, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  const owners = brief.clauses.filter(clause => clause.scope.kind === 'whole-photo' && clause.operation !== null
    && canonicalStableJson(clause.operation, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === key);
  if (owners.length !== 1) return null;
  const owner = owners[0]!.clauseId;
  return parseCreativeAssignmentBriefV1({ ...brief, clauses: brief.clauses.map(clause =>
    clause.clauseId === owner ? { ...clause, operation: next } : clause) });
}
