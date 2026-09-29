import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';

interface AgentRunProposalRevisionFocusInput<Name extends string> {
  readonly eligible: () => boolean;
  readonly focus: Pick<FocusHandoffs<Name>, 'afterFrame'>;
  readonly goalInput: Name;
}

/**
 * Returns an accepted Start Over gesture to the preserved goal once the review
 * has finished clearing. A newer connected focus owner remains in charge.
 */
export function scheduleAgentRunProposalRevisionFocus<Name extends string>({
  eligible,
  focus,
  goalInput,
}: AgentRunProposalRevisionFocusInput<Name>): void {
  const origin = document.activeElement;
  focus.afterFrame(() => {
    if (!eligible()) return null;
    const active = document.activeElement;
    if (
      active !== null &&
      active !== document.body &&
      active.isConnected &&
      active !== origin
    )
      return null;
    return {
      preventScroll: true,
      scrollIntoView: { block: 'start' },
      target: goalInput,
    };
  });
}
