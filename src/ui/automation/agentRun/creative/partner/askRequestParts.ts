import { meansOneCommand } from '@/lib/command/learned/learnedCommands';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** Pairs that name one look, not two changes. */
const ONE_LOOK = /\b(?:black (?:and|&) white|salt (?:and|&) pepper|teal (?:and|&) orange|orange (?:and|&) teal)\b/giu;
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
