/**
 * The Channels panel's tooltip about what a paint target restricts. Names are derived from the
 * `channel-restricted` / `channel-unrestricted` registry families (pinned by `toolRegistry.test.ts`),
 * so a tool that changes paths cannot leave this sentence stale.
 */
import { TOOL_LABELS, toolsInFamily, type ToolId } from '@/model/toolRegistry';

/** 'A, B and C' — the list form `channelsMeta` already uses for channel names. */
function joinToolLabels(ids: readonly ToolId[]): string {
  const labels = ids.map((id) => TOOL_LABELS[id]);

  if (labels.length <= 1) {
    return labels[0] ?? '';
  }

  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

const RESTRICTED_TOOLS = joinToolLabels(toolsInFamily('channel-restricted'));
const UNRESTRICTED_TOOLS = joinToolLabels(toolsInFamily('channel-unrestricted'));

/**
 * The Info tooltip: one paragraph naming both halves, because a reader told only what is
 * restricted assumes the rest is too. Both lists are derived from the registry, so it cannot drift.
 */
export const CHANNEL_RESTRICTION_INFO =
  `${RESTRICTED_TOOLS} paint only into the channels you choose. ${UNRESTRICTED_TOOLS}, `
  + 'and masks, change every channel.';
