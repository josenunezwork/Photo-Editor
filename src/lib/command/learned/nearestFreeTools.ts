import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandKnowsAWord } from '@/lib/command/commandSentence';
import { asksForNewPicture } from '@/lib/automation/generalImage/newPictureRequest';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';
import { catalogId, likelyJobs } from './learnedCommands';

/** Measured on the open half of 400 wishes strangers wrote, and on 60 sealed ones: `.tmp` of the lane, not here. */
const LIMITS = {
  /** The first three jobs hold this much together, and a new picture is at most half as likely as the first. */
  together: 0.15, picture: 0.5,
  /** Less will do for a job whose own word stands in the message, as long as a new picture is no likelier. */
  named: 0.03,
  /** A second or third button has this part of the first one's share. */
  near: 0.15, least: 0.03,
};

const SOMEBODY = "(?:you|u|we|someone|somebody|anyone|anybody|any ?one|one of you|any of you)";
/** Strangers ask for a wish, whatever story stands around it; a question about the app, praise or "don't" asks for nothing. */
const ASKS_FOR_IT = new RegExp([
  `\\b(?:can|could|would|will|might) (?:${SOMEBODY}|it|this|that|the \\S+|(?:my|his|her|their) \\S+)\\b`, `\\b(?:is|are|if) (?:there )?${SOMEBODY} (?:\\S+ )?(?:able|willing|out there|who|can|could|to)\\b`,
  `\\b(?:is (?:it|this)|would it be|if (?:it(?:['’]?s| is)|at all)) possible\\b`, '\\bis there (?:a|any) (?:way|chance)\\b', '\\bany chance\\b', '\\b(?:please|pls|plz)\\b', '\\bhelp me\\b',
  "\\b(?:i|we)(?:['’´]?d| would)(?: (?:really|just|absolutely|dearly))? (?:like|love|be (?:so |very |ever so |forever )?(?:grateful|thankful|happy))\\b", '\\b(?:i|we)(?: (?:really|just|only))? (?:want|need|wish)\\b', "\\b(?:i['’´]?m|i am|we['’´]?re|we are) (?:looking|hoping)\\b", '\\bmay i (?:get|have)\\b',
].join('|'), 'iu');
const FORBIDS = /^(?:(?:please|no|nope),? )?(?:don['’´]?t|do not|never|not|no|without|stop|leave|keep)\b/iu;

/**
 * Asked last, when nothing else answered and only the paid card or "I can't" is left: the tools of this app that come closest
 * to the wish, or none. They stand before the paid way and never in its place, so a guess costs a person nothing but a look.
 */
export function nearestFreeTools(commands: readonly PaletteCommand[], sentence: string): PaletteCommand[] {
  if (FORBIDS.test(sentence.trim()) || !(ASKS_FOR_IT.test(sentence) || asksForNewPicture(sentence) || imageEngineFallbackKind(sentence) !== null)) return [];
  const { jobs, picture } = likelyJobs(sentence);
  const row = jobs.slice(0, 3).flatMap(({ id, share }) => { const command = commands.find(one => catalogId(one) === id); return command ? [{ command, share }] : []; });
  const sum = row.reduce((all, { share }) => all + share, 0);
  const found = row[0] && sum >= LIMITS.together && picture <= row[0].share * LIMITS.picture ? row
    : row.filter(({ command, share }) => share >= LIMITS.named && picture <= share && commandKnowsAWord(commands, command, sentence));
  return found.filter(({ share }) => share >= Math.max(LIMITS.least, found[0]!.share * LIMITS.near)).map(({ command }) => command);
}
