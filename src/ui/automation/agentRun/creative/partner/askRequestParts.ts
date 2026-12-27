import { thingAfter } from '@/lib/command/commandFollowUp';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { meansOneCommand } from '@/lib/command/learned/learnedCommands';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { saysOnlyAnAmount } from '@/lib/command/values/spokenFigures';

/** Pairs that name one look, not two changes. */
const ONE_LOOK = /\b(?:black (?:and|&) white|salt (?:and|&) pepper|teal (?:and|&) orange|orange (?:and|&) teal|\w+ and an? (?:half|quarter))\b/giu;
const JOINERS = /\s*(?:[,;]|\s(?:with|and|plus|then|also)\s)\s*/u;
const FILLER = /^(?:a|an|the|some|it|this|that|too|also|please|make it|add|give it)$/u;
const MAX_PARTS = 4;

/**
 * Splits one sentence that asks for several changes ("warm golden hour glow with a soft vignette") into the changes it
 * names, in order. Returns null for a single change, so a caller asks its ordinary question. Reading only: nothing here
 * decides whether a part can be drafted.
 */
export function askRequestParts(words: string): readonly string[] | null {
  const spoken = stripConversationalEdgesV1(words).trim().replace(/[.!?]+$/u, '');
  // "Mix the red and blue channels" is one job of the app, whatever joins its words.
  if (!spoken || meansOneCommand(words)) return null;
  const kept: string[] = [];
  const masked = spoken.replace(ONE_LOOK, match => { kept.push(match); return `\u0000${(kept.length - 1).toString()}\u0000`; });
  const pieces = masked.split(JOINERS);
  if (pieces.length > MAX_PARTS) return null;
  const parts = pieces
    .map(part => part.replace(/\u0000(\d+)\u0000/gu, (_match, index: string) => kept[Number(index)] ?? '').trim())
    .filter(part => part.length > 0 && !FILLER.test(part.toLowerCase()));
  return parts.length < 2 ? null : parts;
}

/** "Unsharp mask 120%, radius 1.5" is one wish, and so are "export webp quality 82, 1600 wide" and "a black border, 50 px wide". */
const isPartOfWishBefore = (before: string, piece: string): boolean => saysOnlyAnAmount(piece) || /^(?:save|export|download)\b|\b(?:borders?|frame|margins?|outline|padding)\b/u.test(before.toLowerCase()) && /^\d[\d,.]*k? ?(?:px |pixels? )?(?:wide|high|tall|across)$/u.test(piece);

const JOB_JOINERS = /\s*(?:[,;]\s+|[.!?]\s+|\s(?:and|then|plus|also|after that)\s)(?:(?:and|then|also|plus|after that)\s+)*/iu;
const OBJECT = /\b(?:it|them|the copy)\b/u;
const STARTS_WITH_A_THING = /^(?:the|a|an|my|our|its|some|all)\b/u;
/** "And keep the edges" says how, not what else. */
const CONDITION = /^(?:no|not|without|keep|leave|don't|do not|only|never)\b/u;
/** Only looked at or arranged on the screen: in which order that is done changes nothing. */
const ON_SCREEN_ONLY = new Set(['View', 'Window', 'Help']);

export interface AskJob { readonly command: PaletteCommand; /** The words that name it, said out in full. */ readonly words: string }
export interface AskJobs { readonly jobs: readonly AskJob[]; /** The order said changes the result. */ readonly ordered: boolean; /** Pieces no command answers, in the person's words. */ readonly missed: readonly string[] }

/** The verb a piece without one takes over: "hide" for "the guides" after "hide the rulers", "turn off" after "turn off the rulers". */
const verbOf = (piece: string): string => /^((?:[\p{L}'-]+ ){1,2}?)(?:the|a|an|my|our|this|that|all)\b/u.exec(piece)?.[1]?.trim() ?? piece.split(' ')[0]!;

/**
 * One command for each job a sentence names, in the order said. Null when it names one job only. `open` keeps the jobs
 * Ask did not draft itself. Reading only: every job becomes a button.
 */
export function readAskJobs(message: string, read: (words: string) => readonly PaletteCommand[], knows: (command: PaletteCommand, words: string) => boolean, open: readonly string[] | null = null): AskJobs | null {
  const split = stripConversationalEdgesV1(message).replace(ONE_LOOK, look => look.replaceAll(' ', '\u0001')).split(JOB_JOINERS)
    .map(piece => stripConversationalEdgesV1(piece.replaceAll('\u0001', ' '))).filter(piece => piece.length > 0 && !FILLER.test(piece));
  const pieces = split.reduce<string[]>((all, piece) => (all.length > 0 && isPartOfWishBefore(all.at(-1)!, piece) ? [...all.slice(0, -1), `${all.at(-1)!}, ${piece}`] : [...all, piece]), []);
  if (split.length < 2 || pieces.length > MAX_PARTS || pieces.some(piece => CONDITION.test(piece))) return null;
  const jobs: AskJob[] = [], missed: string[] = [];
  let verb: string | null = null, thing: string | null = null;
  for (const piece of pieces) {
    const withVerb: string[] = verb ? [`${verb} ${piece}`] : [];
    const tries: readonly string[] = [...thing && OBJECT.test(piece) ? [piece.replace(OBJECT, `the ${thing}`)] : [], ...STARTS_WITH_A_THING.test(piece) ? [...withVerb, piece] : [piece, ...withVerb]];
    const words: string | undefined = tries.find(said => {
      const found = read(said)[0];
      // A verb taken over must fit: "zoom in and dance" is no second zoom.
      return found !== undefined && (!withVerb.includes(said) || STARTS_WITH_A_THING.test(piece) || knows(found, piece));
    });
    // The amount said after a comma goes on the button of the wish before it, though that wish alone names the command.
    const wish = piece.split(', ')[0]!;
    // "Fill it with black" opens Fill, where the color is chosen.
    const command: PaletteCommand | undefined = words === undefined ? read(piece.replace(/ with .+$/u, '')).find(found => found.automation?.requiresInput) ?? (wish === piece ? undefined : read(wish)[0]) : read(words)[0];
    const spoken: string = words ?? piece;
    if (command) thing = thingAfter(command, spoken) ?? thing;
    if (!STARTS_WITH_A_THING.test(spoken)) verb = verbOf(spoken);
    if (open && !open.some(wording => { const one = plainWords(wording), other = plainWords(piece); return one.includes(other) || other.includes(one); })) continue;
    if (!command) missed.push(piece);
    else if (!jobs.some(job => job.command.id === command.id)) jobs.push({ command, words: spoken });
  }
  return { jobs, missed, ordered: jobs.filter(job => !ON_SCREEN_ONLY.has(job.command.group)).length > 1 };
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
