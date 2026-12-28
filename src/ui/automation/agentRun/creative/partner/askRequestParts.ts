import { namesCreativeAssignmentChangeToUndoV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { asksForSomething, sentencesOfMessage } from '@/lib/automation/agent/creativePartner/messageSentences';
import { thingAfter } from '@/lib/command/commandFollowUp';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { areSeveralJobs, meansOneCommand } from '@/lib/command/learned/learnedCommands';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { hasOwnVerb, splitWishes } from '@/lib/command/steps/splitWishes';
import { aboutTheThing } from '@/lib/command/steps/thingBefore';
import { inWorkingOrder, isSavedFirst } from '@/lib/command/steps/wishOrder';
import { saysOnlyAnAmount } from '@/lib/command/values/spokenFigures';

/** Pairs that name one look, not two changes. */
const ONE_LOOK = /\b(?:black (?:and|&) white|salt (?:and|&) pepper|teal (?:and|&) orange|orange (?:and|&) teal|\w+ and an? (?:half|quarter))\b/giu;
const JOINERS = /\s*(?:[,;]|\s(?:with|and|plus|then|also)\s)\s*/u;
const FILLER = /^(?:a|an|the|some|it|this|that|too|also|please|make it|add|give it)$/u;
const MAX_PARTS = 4, MAX_JOBS = 6;

/**
 * Splits one sentence that asks for several changes ("warm golden hour glow with a soft vignette") into the changes it
 * names, in order. Returns null for a single change, so a caller asks its ordinary question. Reading only: nothing here
 * decides whether a part can be drafted. The pieces Ask already found `unclear` stand as they are, where they are several jobs.
 */
export function askRequestParts(words: string, unclear: readonly string[] = []): readonly string[] | null {
  if (unclear.length >= 2 && areSeveralJobs(words, unclear)) return unclear;
  const spoken = stripConversationalEdgesV1(words).trim().replace(/[.!?]+$/u, '');
  // "Mix the red and blue channels" is one job of the app, whatever joins its words.
  // "Undo the warmth and vignette" takes back; its second half alone would add one.
  if (!spoken || meansOneCommand(words) || namesCreativeAssignmentChangeToUndoV1(words)) return null;
  const kept: string[] = [];
  const masked = spoken.replace(ONE_LOOK, match => { kept.push(match); return `\u0000${(kept.length - 1).toString()}\u0000`; });
  const pieces = masked.split(JOINERS);
  if (pieces.length > MAX_PARTS) return null;
  const parts = pieces
    .map(part => part.replace(/\u0000(\d+)\u0000/gu, (_match, index: string) => kept[Number(index)] ?? '').trim())
    .filter(part => part.length > 0 && !FILLER.test(part.toLowerCase()));
  return parts.length < 2 || !areSeveralJobs(words, parts) ? null : parts;
}

/** "Make the colors warmer" is said of the photo. */
const COLORS_OF_ALL = /^make (?:the|all the|its) colou?rs(?= \p{L}+er\b)/u;
/** The search by names knows this verb from Free Transform. */
const LEVELS_THE_PHOTO = /^(?:straighten|level) (?:it|(?:the|this|my) (?:photo|picture|image|shot|horizon))(?: out| up)?$/u;
/** "A border around it, 14 pixels, navy" and "write SALE at the top, in white": the color is that of the thing before it. */
const HAS_A_COLOR = /\b(?:borders?|frame|outline)\b|^(?:write|type)\b/u;
const COLOR_ALONE = /^(?:in )?(?:(?:a|the color) )?(?:(?:dark|light|pale|deep|bright|navy|sky|royal|soft) )*(?:#[\da-f]{3,8}|white|black|red|orange|yellow|green|blue|navy|teal|purple|pink|brown|gr[ae]y|beige|cream|gold|silver|maroon|burgundy|coral|turquoise|olive|ivory)$/iu;
/** "Unsharp mask 120%, radius 1.5" is one wish, and so are "export webp quality 82, 1600 wide" and "a black border, 50 px wide". */
const isPartOfWishBefore = (before: string, piece: string): boolean => saysOnlyAnAmount(piece) || HAS_A_COLOR.test(before) && COLOR_ALONE.test(piece) || /^(?:save|export|download)\b|\b(?:borders?|frame|margins?|outline|padding)\b/u.test(before.toLowerCase()) && /^\d[\d,.]*k? ?(?:px |pixels? )?(?:wide|high|tall|across)$/u.test(piece);
const WHERE_IT_IS = / (?:in|from|at|on) the (?:back|background|front|corner|left|right|sky|wall|floor|street)$/iu;
const TAKES_A_THING_AWAY = /^(?:remove|erase|delete|take out|take away|get rid of) (?:the|that|those|this|a|an|all)? ?(?!.*\b(?:layers?|selection|mask|text|background|guides?|group|effects?|styles?|label|color)\b)\p{L}/iu;
const STARTS_WITH_A_THING = /^(?:the|a|an|my|our|its|some|all)\b/u;
/** "And keep the edges" says how, not what else. */
const CONDITION = /^(?:but )?(?:no|not|without|keep|leave|don't|do not|only|never)\b/u;
/** Only looked at or arranged on the screen: in which order that is done changes nothing. */
const ON_SCREEN_ONLY = new Set(['View', 'Window', 'Help']);

export interface AskJob { readonly command: PaletteCommand; /** The words that name it, said out in full. */ readonly words: string }
export interface AskJobs { readonly jobs: readonly AskJob[]; /** The order said changes the result. */ readonly ordered: boolean; /** Pieces no command answers, in the person's words. */ readonly missed: readonly string[]; /** The command to press two times, by its title. */ readonly twice: string | null }

/** The verb a piece without one takes over: "hide" for "the guides" after "hide the rulers", "turn off" after "turn off the rulers". */
const verbOf = (piece: string): string => /^((?:[\p{L}'-]+ ){1,2}?)(?:the|a|an|my|our|this|that|all)\b/u.exec(piece)?.[1]?.trim() ?? piece.split(' ')[0]!;

/**
 * One command for each job a sentence names, in the order to do them. Null when it names one job only. `open` keeps the jobs
 * Ask did not draft itself. Reading only: every job becomes a button.
 */
export function readAskJobs(message: string, read: (words: string) => readonly PaletteCommand[], knows: (command: PaletteCommand, words: string) => boolean, open: readonly string[] | null = null): AskJobs | null {
  // In a message of several sentences many tell a story: only what orders something may become a button, and only one that knows a word of it.
  const isStory = sentencesOfMessage(message).length > 1, split = splitWishes(message).filter(piece => !isStory || asksForSomething(piece));
  const pieces = split.reduce<string[]>((all, piece) => (all.length > 0 && isPartOfWishBefore(all.at(-1)!, piece) ? [...all.slice(0, -1), `${all.at(-1)!}, ${piece}`] : [...all, piece]), []);
  const level = pieces.some(piece => LEVELS_THE_PHOTO.test(piece)) ? read('straighten').slice(0, 1) : [];
  // "Keep the selection only inside the letters" is a command of its own. "Keep the colors" is not, and is named as left over beside two wishes or more.
  const isCondition = (piece: string): boolean => CONDITION.test(piece) && !(piece.split(' ').length > 3 && read(piece).slice(0, 1).some(found => knows(found, piece)));
  if (split.length < 2 || pieces.length > MAX_JOBS || pieces.some(isCondition) && pieces.filter(piece => !isCondition(piece)).length < 2) return null;
  const readJob = (words: string): readonly PaletteCommand[] => {
    const found = level.length > 0 && LEVELS_THE_PHOTO.test(words) ? level : read(words);
    // "Remove the trash can" beside other wishes: the brush that takes a thing away, never Delete Layer.
    return TAKES_A_THING_AWAY.test(words.replace(WHERE_IT_IS, '')) && (found.length === 0 || /\b(?:layer|label|background)\b/iu.test(found[0]!.title)) ? read('heal') : found;
  };
  const jobs: AskJob[] = [], missed: string[] = [];
  let twice: string | null = null, verb: string | null = null, thing: string | null = null;
  for (const piece of pieces) {
    if (isCondition(piece)) { missed.push(piece); continue; }
    // "Rotate it left, then again": the one button is to be pressed twice.
    if (/^(?:(?:do )?(?:it|that|the same) )?(?:again|once more|twice)$/u.test(piece) && jobs.length > 0) { twice = jobs.at(-1)!.command.title; continue; }
    const aboutThing = thing && aboutTheThing(piece, thing);
    const withVerb: string[] = verb && !hasOwnVerb(piece) ? [`${verb} ${piece}`] : [];
    const tries: readonly string[] = [...aboutThing ? [aboutThing] : [], ...STARTS_WITH_A_THING.test(piece) ? [...withVerb, piece] : [piece, ...withVerb], ...COLORS_OF_ALL.test(piece) ? [piece.replace(COLORS_OF_ALL, 'make it')] : []];
    const words: string | undefined = tries.find(said => {
      const found = readJob(said)[0];
      // A verb taken over must fit: "zoom in and dance" is no second zoom.
      return found !== undefined && (!withVerb.includes(said) || STARTS_WITH_A_THING.test(piece) || knows(found, piece));
    });
    // The amount said after a comma goes on the button of the wish before it, though that wish alone names the command.
    const wish = piece.split(', ')[0]!;
    // "Fill it with black" opens Fill, where the color is chosen.
    const command: PaletteCommand | undefined = words === undefined ? read(piece.replace(/ with .+$/u, '')).find(found => found.automation?.requiresInput) ?? (wish === piece ? undefined : read(wish)[0]) : readJob(words)[0];
    const spoken: string = words ?? piece;
    if (command) thing = thingAfter(command, spoken) ?? thing;
    if (!STARTS_WITH_A_THING.test(spoken)) verb = verbOf(spoken);
    if (open && !open.some(wording => { const one = plainWords(wording), other = plainWords(piece); return one.includes(other) || other.includes(one); })) continue;
    if (!command || isStory && !knows(command, spoken)) missed.push(piece);
    else if (!jobs.some(job => job.command.id === command.id)) jobs.push({ command, words: spoken });
  }
  return { jobs: inWorkingOrder(jobs, isSavedFirst(message)), missed, twice, ordered: jobs.filter(job => !ON_SCREEN_ONLY.has(job.command.group)).length > 1 };
}

const plainWords = (words: string): string => ` ${words.toLowerCase().replace(/[’‘]/gu, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;

/**
 * The open wordings the latest message holds. A clause Ask could not draft stays in the brief through later turns, and
 * asking about it again would answer words the person has moved on from. With no message yet, all of them count.
 */
export function wordingsOfLatest(wordings: readonly string[], latestWords: string): readonly string[] {
  if (!latestWords.trim()) return wordings;
  const latest = plainWords(latestWords);
  return wordings.filter(wording => latest.includes(plainWords(wording)));
}

interface PartStarter { readonly label: string; readonly text: string }

/**
 * The on-device starting point a part names, by its label as a whole phrase ("warm golden hour glow" → Golden hour);
 * the longest label wins. Null when the part names none, so no unrelated offer is made for it.
 */
export function askRequestPartStarter<T extends PartStarter>(part: string, starters: readonly T[]): T | null {
  const lower = ` ${part.toLowerCase().replace(/[^a-z0-9 ]+/gu, ' ')} `;
  let best: T | null = null;
  for (const starter of starters) {
    const label = starter.label.toLowerCase();
    if (lower.includes(` ${label} `) && (!best || label.length > best.label.length)) best = starter;
  }
  return best;
}
