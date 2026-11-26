import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { ContextDependencyV1, CreativeAssignmentBriefV1, CreativeAssignmentClauseV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, ProjectContextMaterialV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1, parseCreativeAssignmentAttemptV1, parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1, parseProjectContextMaterialV1 } from './assignmentValidation';
import { consolidateCreativeAssignmentClausesV1 } from './clauseLedger';
import { applyCreativeAssignmentOperationValuesV1 } from './intentCompiler';
import { contextInfluenceCopy as copy } from './contextInfluenceCopy';
import { retainCreativeAssignmentProgramV1 } from './assignmentProgram';

type Result = Awaited<ReturnType<CreativeAssignmentStagePortsV1['interpret']>>;
type Entry = ProjectContextMaterialV1['entries'][number];
const temperature = (value: number): CreativeAssignmentOperationValueV1 => ({ kind: 'temperature', temperaturePermille: value, tintPermille: 0 });
const valueOf = (clause: CreativeAssignmentClauseV1): number | null => clause.scope.kind === 'whole-photo' && clause.operation?.kind === 'temperature' && clause.operation.tintPermille === 0 ? clause.operation.temperaturePermille : null;

/**
 * Consumes only CP12's explicitly selected, checked material. A copied material is
 * inert; CP03/CP19 still bind its exact manifest and CP12 private ticket to dispatch
 * and final Keep. Stored wording never enters the local operation grammar.
 */
export function applyCreativeAssignmentContextV1(request: CreativeAssignmentStageRequestV1): Result {
  const attempt = parseCreativeAssignmentAttemptV1(request.attempt), brief = parseCreativeAssignmentBriefV1(request.brief), originalGraph = parseCreativeAssignmentGraphV1(request.graph);
  if (!attempt || !brief || !originalGraph || attempt.assignmentId !== brief.assignmentId || attempt.intentRevision !== brief.intentRevision) return { code: 'refused', reason: 'invalid-input' };
  retainCreativeAssignmentProgramV1(request.graph, originalGraph);
  if (request.contextMaterial == null) return brief.context === null
    ? { code: 'interpreted', brief, graph: originalGraph } : { code: 'refused', reason: 'stale-context' };
  if (brief.context === null) return { code: 'refused', reason: 'stale-context' };
  const material = parseProjectContextMaterialV1(request.contextMaterial, brief.context);
  if (!material) return { code: 'refused', reason: 'stale-context' };
  const previousContext = brief.clauses.filter(clause => (clause.contextDependencies?.length ?? 0) > 0);
  const previousIds = new Set(previousContext.map(clause => clause.clauseId));
  const clauses: CreativeAssignmentClauseV1[] = brief.clauses.filter(clause => !previousIds.has(clause.clauseId)).map(clause => ({ ...clause,
    dependsOn: clause.dependsOn.filter(id => !previousIds.has(id)), conflictsWith: clause.conflictsWith.filter(id => !previousIds.has(id)) }));
  let graph = originalGraph;
  let serial = 0;
  const vetoClauseIds = new Set<string>();
  const id = (): string => `context-${material.manifestDigest.slice(0, 16)}-${serial++}`;
  const add = (wording: string, dependencies: readonly ContextDependencyV1[], operation: CreativeAssignmentOperationValueV1 | null,
    support: CreativeAssignmentClauseV1['support'], conflictsWith: readonly string[] = []): void => {
    clauses.push({ clauseId: id(), wording, required: true, acceptanceMethod: operation ? 'mechanical' : 'human', operation,
      scope: { kind: 'whole-photo' }, support, assessment: support === 'executable' || support === 'already-satisfied' ? 'unattempted' : 'unserved', dependsOn: [], conflictsWith: [...conflictsWith],
      contextDependencies: dependencies.map(dependency => ({ ...dependency })) });
  };
  const positive = material.entries.filter(entry => entry.temperaturePermille !== null && (entry.payload.kind === 'direction' || entry.payload.kind === 'preference'));
  const vetoes = material.entries.filter(entry => entry.payload.kind === 'veto' && entry.payload.origin === 'compared');
  const values = new Set(positive.map(entry => entry.temperaturePermille));
  const current = graph.operations.find(operation => operation.scope.kind === 'whole-photo' && operation.kind === 'temperature');
  const currentValue = current?.kind === 'temperature' && current.tintPermille === 0 ? current.temperaturePermille : null;
  const previousContextValue = previousContext.some(clause => valueOf(clause) === currentValue && clause.support === 'executable');
  const conflictingUserClauses = clauses.filter(clause => clause.operation?.kind === 'temperature' && clause.scope.kind === 'whole-photo').map(clause => clause.clauseId);
  for (const value of values) {
    if (value === null) return { code: 'refused', reason: 'invalid-input' };
    const group = positive.filter(entry => entry.temperaturePermille === value);
    const conflicts = values.size > 1 || vetoes.some(entry => entry.temperaturePermille === value)
      || current !== undefined && currentValue !== value && (!previousContextValue || conflictingUserClauses.length > 0);
    let support: CreativeAssignmentClauseV1['support'] = conflicts ? 'needs-clarification' : 'executable';
    if (!conflicts) {
      const proposed = applyCreativeAssignmentOperationValuesV1({ ...request, attempt, brief, graph, scope: { kind: 'whole-photo' } }, [temperature(value)], [`context-temperature-${material.manifestDigest.slice(0, 16)}`]);
      if ('code' in proposed) support = proposed.reason === 'needs-target' ? 'needs-target' : 'guided'; else graph = proposed;
    }
    // The clause bound is eight; grouped provenance is also bounded by the canonical contract.
    for (let offset = 0; offset < group.length; offset += 8) add(copy.temperature(value), group.slice(offset, offset + 8).map(entry => entry.dependency), temperature(value), support, conflicts ? conflictingUserClauses : []);
  }
  const humanEntry = (entry: Entry): void => {
    const payload = entry.payload;
    if (entry.temperaturePermille === null && (payload.kind === 'direction' || payload.kind === 'preference' || payload.kind === 'veto' && payload.origin === 'compared')) {
      add(copy.unresolvedTemperature, [entry.dependency], null, 'needs-clarification');
    } else if (payload.kind === 'veto' && payload.origin === 'compared') {
      const contradicted = graph.operations.some(operation => operation.kind === 'temperature' && operation.scope.kind === 'whole-photo' && operation.temperaturePermille === entry.temperaturePermille);
      add(copy.comparedVeto(entry.temperaturePermille!), [entry.dependency], contradicted ? temperature(entry.temperaturePermille!) : null, contradicted ? 'needs-clarification' : 'guided');
      if (contradicted) vetoClauseIds.add(clauses[clauses.length - 1]!.clauseId);
    } else if (payload.kind === 'unresolved-choice' && payload.status === 'resolved') {
      add(copy.resolvedChoice(payload.text), [entry.dependency], null, 'already-satisfied');
    } else if (payload.kind === 'veto' && payload.origin === 'written' || payload.kind === 'unresolved-choice') {
      add(payload.text, [entry.dependency], null, 'needs-clarification');
    }
  };
  for (const entry of material.entries) if (!positive.includes(entry)) humanEntry(entry);
  if (material.standingBrief !== null) {
    const { dependency, brief: standing } = material.standingBrief;
    const wording = [standing.objective.trim() ? copy.standingObjective(standing.objective) : null,
      standing.keep.length ? copy.standingKeep(standing.keep) : null, standing.avoid.length ? copy.standingAvoid(standing.avoid) : null,
      standing.successChecks.length ? copy.standingChecks(standing.successChecks) : null].filter((text): text is string => text !== null);
    for (const text of wording.length ? wording : [copy.emptyBrief]) add(text, [dependency], null, 'needs-clarification');
  }
  // Link counterpart clauses when present. A checked veto can also contradict an
  // inherited kept slot without a current clause; its typed conflict still gates staging.
  for (let index = 0; index < clauses.length; index++) {
    const clause = clauses[index]!;
    if (!creativeAssignmentClauseHasContextConflictV1(clause)) continue;
    const value = valueOf(clause);
    const counterparts = clauses.filter(other => other.clauseId !== clause.clauseId && valueOf(other) !== null
      && (vetoClauseIds.has(clause.clauseId) ? valueOf(other) === value : valueOf(other) !== value));
    clauses[index] = { ...clause, conflictsWith: [...new Set([...clause.conflictsWith, ...counterparts.map(other => other.clauseId)])] };
    for (const other of counterparts) {
      const otherIndex = clauses.findIndex(item => item.clauseId === other.clauseId);
      clauses[otherIndex] = { ...clauses[otherIndex]!, conflictsWith: [...new Set([...clauses[otherIndex]!.conflictsWith, clause.clauseId])] };
    }
  }
  // Context clauses join the current submission beside carried ones; consolidate stale carried clauses before enforcing the brief ceiling.
  const currentPrefix = `intent-${attempt.intentRevision}-`;
  const fittedClauses = clauses.length > CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1
    ? consolidateCreativeAssignmentClausesV1({
        clauses,
        operations: graph.operations,
        submittedIds: new Set(clauses.filter(c => c.clauseId.startsWith(currentPrefix)).map(c => c.clauseId)),
        syncCarriedExecutableToGraph: false,
      })
    : clauses;
  if (fittedClauses.length > CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1) return { code: 'refused', reason: 'clause-budget' };
  const nextBrief = parseCreativeAssignmentBriefV1({ ...brief, clauses: fittedClauses });
  if (!nextBrief) return { code: 'refused', reason: 'invalid-input' };
  return { code: 'interpreted', brief: nextBrief, graph };
}

/** Used badges require a current native draft separately; unresolved mentions are not consumption. */
export function creativeAssignmentConsumedContextDependenciesV1(brief: CreativeAssignmentBriefV1, graph: CreativeAssignmentGraphV1): readonly ContextDependencyV1[] {
  const checkedBrief = parseCreativeAssignmentBriefV1(brief), checkedGraph = parseCreativeAssignmentGraphV1(graph);
  if (!checkedBrief || !checkedGraph) return [];
  const result = new Map<string, ContextDependencyV1>();
  for (const clause of checkedBrief.clauses) {
    const value = valueOf(clause);
    if (clause.support !== 'executable' || value === null || !checkedGraph.operations.some(operation => operation.scope.kind === 'whole-photo'
      && operation.kind === 'temperature' && operation.temperaturePermille === value && operation.tintPermille === 0)) continue;
    for (const dependency of clause.contextDependencies ?? []) result.set(`${dependency.kind}:${dependency.id}`, { ...dependency });
  }
  return Object.freeze([...result.values()].map(dependency => Object.freeze(dependency)));
}

/** Checked property conflicts require a constraint decision before proposal or rendering. */
export function creativeAssignmentClauseHasContextConflictV1(clause: CreativeAssignmentClauseV1): boolean {
  return clause.required && clause.support === 'needs-clarification' && (clause.contextDependencies?.length ?? 0) > 0 && valueOf(clause) !== null;
}

export function creativeAssignmentContextConflictClauseIdsV1(brief: CreativeAssignmentBriefV1): readonly string[] {
  const checked = parseCreativeAssignmentBriefV1(brief);
  if (!checked) return [];
  const result = new Set<string>();
  for (const clause of checked.clauses) if (creativeAssignmentClauseHasContextConflictV1(clause)) {
    result.add(clause.clauseId);
    for (const other of clause.conflictsWith) result.add(other);
  }
  return Object.freeze([...result]);
}
