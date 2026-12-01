import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { readBackgroundReplacementRequestV1 } from './backgroundReplacement';
import { readSubjectBackgroundRequest } from './subjectBackgroundRequest';

const ARTICLE = '(?:the|this|that|these|those|my|our)';
const SUBJECT = String.raw`${ARTICLE} \p{L}[\p{L}'’-]*(?: \p{L}[\p{L}'’-]*){0,3}?`;
const CONTRAST = new RegExp(`^(?:no,? )?(?:keep|use) (?<subject>${SUBJECT}),? (?:but )?not (?<excluded>${SUBJECT})$`, 'u');
const IDENTIFY = new RegExp(`^(?<subject>${SUBJECT}) (?:is|are) (?:the|my|our) (?:product|subject|main subject|item)(?:,? (?<replacement>.+))?$`, 'u');
const PERSON = /\b(?:woman|women|man|men|person|people|girl|boy|child|model|customer)s?$/u;
const NON_OBJECT = /\b(?:background|backdrop|lighting|colo[u]?rs?|tones?|shadows?|highlights?|exposure|grain|contrast|look|details?|sharpness|and|or|not|instead)\b/u;

export interface SubjectCorrectionV1 {
  readonly subject: string;
  readonly excludesPerson: boolean;
  readonly replacement: string | null;
}

/** The words can replace the intended subject; a fresh mark supplies its outline. */
export function readSubjectCorrectionV1(wording: string): SubjectCorrectionV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const words = CONTRAST.exec(text)?.groups ?? IDENTIFY.exec(text)?.groups;
  if (!words?.subject || NON_OBJECT.test(words.subject) || (words.excluded && NON_OBJECT.test(words.excluded))) return null;
  const replacement = words.replacement?.replace(/ instead$/u, '') ?? null;
  if (replacement !== null && !readBackgroundReplacementRequestV1(replacement)) return null;
  return { subject: words.subject, excludesPerson: Boolean(words.excluded && PERSON.test(words.excluded) && !PERSON.test(words.subject)), replacement };
}

/** Repeats the active or still-unserved background replacement around the newly named subject. */
export function correctedBackgroundWordingV1(
  brief: CreativeAssignmentBriefV1,
  graph: CreativeAssignmentGraphV1,
  size: Readonly<{ width: number; height: number }>,
): string | null {
  for (let index = brief.clauses.length - 1; index >= 0; index -= 1) {
    const clause = brief.clauses[index]!;
    const replacement = readBackgroundReplacementRequestV1(clause.wording);
    if (!replacement) continue;
    const { scope, operation } = clause;
    // A white request can draft a light-backdrop cleanup. Its wording still names the replacement to retarget.
    const active = scope.kind === 'region' && operation !== null && (operation.kind === 'color-fill'
      || replacement.isWhiteStudio && (operation.kind === 'exposure' || operation.kind === 'vibrance'))
      && graph.operations.some(op => op.kind === operation.kind && op.scope.kind === 'region' && op.scope.regionId === scope.regionId);
    if (!active && (clause.support !== 'needs-target' || clause.scope.kind !== 'whole-photo')) continue;
    const targets = readSubjectBackgroundRequest(clause.wording, 'local', size);
    if (targets?.length === 1 && targets[0]?.target === 'background' && !targets[0].protectMarkedLettering) {
      return clause.wording;
    }
  }
  return null;
}
