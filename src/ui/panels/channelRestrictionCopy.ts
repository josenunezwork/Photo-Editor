/**
 * The Channels panel's sentences about what a paint target actually restricts.
 *
 * These live apart from `channelsPanelCopy.ts` — which holds the panel's static precondition line —
 * because every name in them is **derived** from the tool registry rather than written down. The
 * panel used to claim, unconditionally, that painting was restricted everywhere except a mask; in
 * fact the channel write mask exists on a single shader (the paint-coverage pass), so Gradient,
 * Clone, Healing Brush, Blur / Sharpen, Smudge and Liquify rewrote all three channels while the
 * panel promised otherwise. A hand-written list here would be free to drift back into that lie the
 * next time a tool changes paths, so the two sides come from `channel-restricted` and
 * `channel-unrestricted`, whose memberships `toolRegistry.test.ts` pins and proves disjoint.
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
 * Which tools the target governs, and which it does not. Both halves are named: a reader who is
 * told only what is restricted will assume the rest is too, which is the claim that was false.
 */
export const CHANNEL_RESTRICTION_SCOPE =
  `The restriction reaches ${RESTRICTED_TOOLS}. ${UNRESTRICTED_TOOLS} write every colour channel `
  + 'whatever is targeted here.';

/**
 * The two boundaries around the restriction: where it does not apply, and the surfaces that read
 * the real composite while the canvas is showing one channel.
 */
export const CHANNEL_RESTRICTION_BOUNDARIES =
  'The restriction applies on ordinary layers only — a layer mask and Quick Mask have a single '
  + `channel, so a stroke there is never limited. ${TOOL_LABELS.picker}, ${TOOL_LABELS.wand} and `
  + `${TOOL_LABELS.bucket} set to Merged sample the true composite, not the channel on screen.`;
