import type { AgentLocalToolExecutionResultV1 } from '@/lib/automation/agent/local/agentLocalToolExecution';

export const EXISTING_TEXT_UPDATE_COPY = Object.freeze({
  'existing-text-already-satisfied': 'The active editable text already matches the requested copy. No change was needed.',
  'existing-text-formatting-refused': 'The active text has mixed formatting that this content update cannot preserve. Edit it with the text tool.',
  'existing-text-fit-refused': 'The replacement text does not fit the existing text bounds at the original type size. Edit the copy or text box locally.',
  'existing-text-layout-unavailable': 'The current font layout could not be verified. The text was not changed. Use the text tool or prepare a new preview when the font and canvas are ready.',
  'existing-text-target-refused': 'The active layer is not an available unlocked editable text layer. Select an editable text layer and prepare a new preview.',
  'existing-text-update-unavailable': 'The checked text update is unavailable. The text was not changed. Use the text tool or prepare a new exact preview.',
});

/** A clean text refusal stops this operation instead of asking the model to repeat it. */
export function existingTextUpdateStopOutcome(tool: string, result: AgentLocalToolExecutionResultV1): Readonly<{
  code: keyof typeof EXISTING_TEXT_UPDATE_COPY;
  satisfied: boolean;
}> | null {
  if (tool !== 'gimpshop.update_text_content' || (result.kind !== 'failed' && result.kind !== 'rejected')) return null;
  const code = result.code === 'no-op' ? 'existing-text-already-satisfied'
    : result.code === 'text-formatting-ambiguous' ? 'existing-text-formatting-refused'
    : result.code === 'text-does-not-fit' ? 'existing-text-fit-refused'
    : result.code === 'text-layout-unavailable' ? 'existing-text-layout-unavailable'
    : result.code === 'target-locked' || result.code === 'target-incompatible' ? 'existing-text-target-refused'
    : 'existing-text-update-unavailable';
  return Object.freeze({ code, satisfied: result.code === 'no-op' });
}
