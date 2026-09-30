import type { FocusHandoffs } from '@/ui/automation/agentRun/workspace/focusHandoff';

/** Return a departing slider to its original usable review without replacing a newer focus choice. */
export function scheduleAgentRunStrengthCancelFocus<Name extends string>({
  focus,
  isCurrent,
  origin,
  targets,
}: {
  readonly focus: Pick<FocusHandoffs<Name>, 'afterFrame' | 'peek'>;
  readonly isCurrent: () => boolean;
  readonly origin: HTMLElement;
  readonly targets: readonly Name[];
}): void {
  for (const name of targets) {
    const target = focus.peek(name);
    if (!(target instanceof HTMLElement) || !target.isConnected) continue;
    focus.afterFrame(() => {
      if (!isCurrent() || !target.isConnected || focus.peek(name) !== target) return null;
      // The canvas preview keeps review inert until its own presentation exit settles.
      if (target.closest('[hidden], [inert], [aria-hidden="true"]')) return null;
      const active = document.activeElement;
      if (active !== null && active !== document.body && active.isConnected && active !== origin) return null;
      return { preventScroll: true, target: name };
    });
    return;
  }
}
