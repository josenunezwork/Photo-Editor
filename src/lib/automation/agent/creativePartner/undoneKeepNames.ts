import type { CreativeAssignmentRestorableKeepV1 } from './assignmentPorts';
import { CREATIVE_ASSIGNMENT_STEPS_V1, creativeAssignmentFieldChangesV1, readNamedChange, speaksOnlyOf, splitLocalCreativeAssignmentSubmissionV1, type CreativeAssignmentFieldChangeV1 } from './intentCompiler';
import { repairAskSpellingV1 } from './spellingRepair';
import { movesNamed, NAMED_CHANGE_RE } from './undoList';

/**
 * "Undo the warmth and vignette" said over the newest Keep: the names that Keep does not hold, so the answer can say so.
 * Null unless the Keep holds one of the names and nothing they leave out: no Keep goes back for more than was said.
 */
export function namesMissingFromUndoneKeepV1(wording: string, { clauses, graph, steps }: CreativeAssignmentRestorableKeepV1): readonly string[] | null {
  const first = steps[0], said = splitLocalCreativeAssignmentSubmissionV1(wording, true).map(words => ({ words, named: readNamedChange(words) }));
  if (!first || said.some(({ named }) => !named)) return null;
  const changes = creativeAssignmentFieldChangesV1(first.before, graph), held = said.filter(({ named }) => changes.some(movesNamed(named!, CREATIVE_ASSIGNMENT_STEPS_V1)));
  // A warmer photo may be darkened a little to keep its highlights: a control its own words moved goes with it.
  const isCompanion = (change: CreativeAssignmentFieldChangeV1) => clauses.some(clause => clause.operation?.kind === change.kind
    && held.some(({ named }) => speaksOnlyOf(clause.wording, named!.property)));
  if (held.length === 0 || !changes.every(change => isCompanion(change) || held.some(({ named }) => movesNamed(named!, CREATIVE_ASSIGNMENT_STEPS_V1)(change)))) return null;
  return said.filter(item => !held.includes(item)).map(({ words }) => NAMED_CHANGE_RE.exec(repairAskSpellingV1(words).text.toLowerCase().trim())?.[2] ?? words);
}
