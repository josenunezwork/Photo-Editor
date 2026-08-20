import { useEffect, useState } from 'react';

import { AgentSaysBlock } from './AgentSaysBlock';

/**
 * Streamed "Agent says" intent deltas for the in-flight turn. The host
 * publishes integrity-checked deltas through a ref-backed subscription, so
 * the ~64 deltas per turn re-render this one element rather than the whole
 * workspace. Model-authored display text renders only inside this labeled
 * block, exactly as before.
 *
 * The block itself is `AgentSaysBlock`, shared with the finalized transcript
 * entry so the type does not shift when the turn settles.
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
  return <AgentSaysBlock className="mt-2" text={text} />;
}
