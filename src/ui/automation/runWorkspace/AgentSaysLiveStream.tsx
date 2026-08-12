import { useEffect, useState } from "react";

/**
 * Streamed "Agent says" intent deltas for the in-flight turn. The host
 * publishes integrity-checked deltas through a ref-backed subscription, so
 * the ~64 deltas per turn re-render this one element rather than the whole
 * workspace. Model-authored display text renders only inside this labeled
 * block, exactly as before.
 */
export function AgentSaysLiveStream({
  subscribe,
}: {
  readonly subscribe: (
    listener: (text: string | null) => void,
  ) => () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => subscribe(setText), [subscribe]);
  if (!text) return null;
  return (
    <aside
      aria-label="Agent says"
      className="mt-2 min-w-0 border-l-2 border-border pl-3"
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
