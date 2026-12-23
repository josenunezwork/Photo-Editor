import { useState } from 'react';
import type { CreativeAssignmentReplyV1 } from '@/lib/automation/agent/creativePartner/assignmentView';

/**
 * True while the view's line is still a prompt the person has just answered. Marking the area answers "Click the chair"
 * and sends the same words again; in between the prompt is still the view's reply, and recording it as Ask's answer
 * would leave it standing over the finished draft.
 */
export function useAskPromptAnswered(reply: CreativeAssignmentReplyV1 | null, waiting: boolean): boolean {
  const [prompt, setPrompt] = useState<CreativeAssignmentReplyV1 | null>(null);
  if (waiting && prompt !== reply) setPrompt(reply);
  return !waiting && reply !== null && reply === prompt;
}
