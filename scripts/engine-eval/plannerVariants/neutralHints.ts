/**
 * plannerReplay variant `neutralHints`: the plan-turn Source guidance (`modelContract.ts`, the generative branch of
 * `sourceHint`) rewritten as neutral capability facts. Every fact stays; the preference wording ("Prefer", "first",
 * "Reserve", "only if", "start with") goes. Eval only: the product prompt is unchanged.
 *
 *   npx vite-node scripts/engine-eval/plannerReplay.ts -- ... --variant scripts/engine-eval/plannerVariants/neutralHints.ts
 *
 * The rewrite is applied to the projected agy prompt of arm-B requests. Each sentence must occur exactly once in
 * the prompt, or the turn throws: a contract that drifted away from these sentences fails loudly instead of
 * replaying main under the variant's name.
 */
import type { AgyCliProjectedRequest } from '../../generalImageWorker/agyCliProtocol';

/** [today's sentence, its neutral rewrite]. */
export const NEUTRAL_HINT_REWRITES: readonly (readonly [string, string])[] = Object.freeze([
  ['Choose a generative Source for photographic pixels that the input does not contain, such as outpaint.',
    'A generative Source can produce photographic pixels that the input does not contain, such as outpaint.'],
  ['For removal, start with a tight grounded target and the on-device repair.',
    'For removal, the target is a tight grounded area, and the on-device repair and a generative Source can both fill it.'],
  ['Generate only if the bounded repair needs missing texture or structure.',
    'The bounded on-device repair reuses texture already in the photo; a generative Source can synthesize missing texture or structure.'],
  ['Prefer a single generative patch that covers the necessary edit.',
    'A single generative patch can cover the necessary edit.'],
  ['For crops, ordinary tone and colour, flat backgrounds, and other transformations of existing pixels, use the deterministic on-device operation first.',
    'Crops, ordinary tone and colour, flat backgrounds, and other transformations of existing pixels are available as deterministic on-device operations.'],
  ['When integrating a pasted subject into an existing scene, start with deterministic grounding for matching its tone and adding contact shadows.',
    'For integrating a pasted subject into an existing scene, deterministic grounding matches its tone and adds contact shadows.'],
  ['Reserve generation for genuinely missing scene effects that the local draft cannot provide.',
    'Generation can supply scene effects that the local draft cannot provide.'],
]);

const occurrences = (text: string, needle: string) => text.split(needle).length - 1;

/** Rewrites the hint sentences in one prompt text; throws unless every sentence occurs exactly once. */
export function neutralizeHints(text: string): string {
  let out = text;
  for (const [from, to] of NEUTRAL_HINT_REWRITES) {
    if (occurrences(out, from) !== 1) throw new Error('neutralHints: a hint sentence is not in the plan instructions exactly once.');
    out = out.replace(from, () => to);
  }
  return out;
}

export function projection(projected: AgyCliProjectedRequest): AgyCliProjectedRequest {
  const index = projected.promptBlocks.findIndex(block => block.type === 'text' && block.text.includes(NEUTRAL_HINT_REWRITES[0]![0]));
  if (index < 0) throw new Error('neutralHints: the plan instructions block is missing.');
  const block = projected.promptBlocks[index]!;
  if (block.type !== 'text') throw new Error('neutralHints: unreachable');
  const promptBlocks = projected.promptBlocks.map((entry, at) => at === index ? Object.freeze({ type: 'text' as const, text: neutralizeHints(block.text) }) : entry);
  return Object.freeze({ ...projected, promptBlocks: Object.freeze(promptBlocks) });
}
