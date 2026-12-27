import type { SetMatchRequest } from '@/lib/automation/agent/creativePartner/setMatchWords';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProject } from '@/lib/library/types';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import type { AskSetReplyHandler } from '@/ui/automation/agentRun/creative/partner/askSetReplies';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { ASK_SET_REVIEW_THREAD_COPY as ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';

/** The drafts' own line, with the photos that were left out named after it. */
export function withMatchNote(reply: AskSetReplyHandler, note: string): AskSetReplyHandler {
  return note ? (line, drafted, ...rest) => { reply(drafted && !rest[2] && !ASK_SET_GRID_COPY.isPreparingStart(line) ? `${line} ${note}` : line, drafted, ...rest); } : reply;
}

/** Measures the photos, then drafts on each one what it needs to look like the others. Nothing is kept or sent. */
export async function startSetMatch(input: {
  readonly project: LibraryProject;
  readonly refIds: readonly string[];
  readonly match: SetMatchRequest;
  readonly words: string;
  /** What the same words mean for photos that share no plain backdrop, when this device has a reading of them. */
  readonly other: AskSetCompiledIntent | null;
  readonly reply: AskSetReplyHandler;
  /** False once the conversation moved on while the photos were measured. */
  readonly current: () => boolean;
  readonly onDraft: (plan: AskProjectRepeatPlan, reply: AskSetReplyHandler) => unknown;
  readonly onOther: (intent: AskSetCompiledIntent, reply: AskSetReplyHandler) => unknown;
}): Promise<void> {
  const { project, refIds, reply, other } = input;
  // Loaded here and not above: Ask's own chunk would otherwise bring the whole check of a project along.
  const [{ matchProjectPhotos }, { MIN_SET_PHOTOS }, { SET_MATCH_COPY }] = await Promise.all([
    import('@/ui/projects/consistency/matchProject'), import('@/lib/automation/agent/creativePartner/photoSet/consistencyFindings'), import('@/ui/projects/consistency/setMatchCopy')]);
  if (!input.current()) { reply(ASK_SET_REVIEW_COPY.measuringEnded, false); return; }
  // Two or three photos are too few to say what they share: nothing is measured, and what the words mean for them still serves.
  if (input.match.pattern === null && refIds.length < MIN_SET_PHOTOS) { if (other) input.onOther(other, reply); else reply(SET_MATCH_COPY.few, false); return; }
  reply(ASK_SET_REVIEW_COPY.measuringLooks, false);
  const answer = await matchProjectPhotos(project, refIds, input.match, input.words);
  if (!input.current()) { reply(ASK_SET_REVIEW_COPY.measuringEnded, false); return; }
  if ('line' in answer) { if (answer.mixed && other) input.onOther(other, reply); else reply(answer.line, false); return; }
  input.onDraft({
    kind: 'set', needsConsent: false, projectId: project.id, jobId: '', reason: 'unknown', words: input.words,
    refIds: answer.refIds, count: answer.refIds.length, intent: answer.intent,
  }, withMatchNote(reply, [SET_MATCH_COPY.changes(input.match.wants), answer.note].filter(Boolean).join(' ')));
}
