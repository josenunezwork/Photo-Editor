/** A cut that failed does not lead to a paid picture while a free way was not tried: said once, before anybody is asked for money. */
import { BY_ITS_COLORS } from './contract';
import type { Memory } from './passes';

/** What the kit can do with a cut-out: a color, a plain ground, a shadow. */
const KIT_CAN = /#[\da-f]{6}\b|\b(?:colou?rs?|plain|background|backdrop|ground|shadow|white|black|gr[ae]y|red|pink|orange|yellow|green|blue|purple|brown|beige|cream|navy|teal|olive|burgundy|mustard|turquoise)\b/iu;
/** These need something drawn, whatever color is named with them. */
const NEEDS_DRAWING = /\b(?:remov\w+|tak(?:e|es|ing)\b[^.!?]{0,40}\b(?:away|out|off)|get(?:s|ting)? rid|without|delete|erase|replace|swap|add|hand|hands|scene|room|beach|forest|garden|kitchen|marble|wooden)\b/iu;

const told = new WeakSet<Memory['steps']>();
/** What the writer reads instead of a paid picture; null when it may ask for one. */
export function freeFirst(wish: string, program: string, { steps }: Memory, file: string): string | null {
  if (told.has(steps) || /\b(?:traced|clear|away)\s*\(/u.test(program) || NEEDS_DRAWING.test(wish) || !KIT_CAN.test(wish)) return null;
  // Something was to be taken away already: what lies behind it is in no kit.
  if ([...steps.values()].some(({ tool }) => tool === 'clear')) return null;
  const cuts = [...steps.values()].filter(({ of, tool }) => tool === 'cutOut' && of === file), failed = cuts.filter(({ isOnlyNow, state }) => state === 'refused' && !isOnlyNow);
  if (!failed.length) return null;
  told.add(steps);
  return `A drawn picture is not free, and what they asked for needs none: ${failed.at(-1)!.words} could not be cut out, but its rough mask costs nothing: the same cutOut with \`{rough: true}\` after the box, mended with \`.without(…)\` and \`.join(…)\`; or, ${BY_ITS_COLORS}. Then \`recolor\` or \`newGround\` goes on as always. Change nothing they did not name. Is it hidden in part or not to be told from what lies around it, let \`answer({did: 'ask'})\` ask them for a photo in which it lies free.`;
}
