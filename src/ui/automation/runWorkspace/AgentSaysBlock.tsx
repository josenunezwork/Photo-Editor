/**
 * The one presentation of ADR 0009 "Agent says" narration.
 *
 * Model-authored display text has exactly one home on this surface, and it has
 * to look the same in both of that home's states: the in-flight stream
 * (`AgentSaysLiveStream`) and the finalized transcript entry
 * (`AgentConversationThread`). They were separately hand-written copies before,
 * so improving one of them made the type shift under the reader at the moment
 * the turn settled. Keeping the block here means the live → finalized
 * transition changes only the text.
 *
 * Presentation only: it renders the string it is handed inside the labeled,
 * visually distinct block and grants nothing. Callers own the surrounding
 * margin because that belongs to the layout around the block, not to the block.
 */
export function AgentSaysBlock({
  className,
  text,
}: {
  readonly className?: string;
  readonly text: string;
}) {
  return (
    <aside
      aria-label="Agent says"
      className={
        'min-w-0 border-l-2 border-border pl-3' + (className ? ' ' + className : '')
      }
    >
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
        Agent says
      </p>
      <p className="mt-1 break-words text-[12px] italic leading-5 text-secondary">
        {text}
      </p>
    </aside>
  );
}
