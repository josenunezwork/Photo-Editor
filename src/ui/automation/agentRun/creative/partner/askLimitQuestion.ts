import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { LEAVES_AS_IT_IS } from '@/lib/automation/agent/creativePartner/messageSentences';

const LEAVE_OUT = /^(?:but )?(?:(?:while )?(?:keep|keeping|leave|leaving|preserve|preserving)|(?:without|do(?:n'?t| not)) (?:chang(?:e|ing)|affect(?:ing)?|touch(?:ing)?|alter(?:ing)?)|not|except(?: for)?|excluding|apart from) (?:(?:on|in|to) )?/iu;
const AS_IT_IS = / (?:as (?:it|they) (?:is|are|was|were)|as is|(?:just )?the way (?:it|they) (?:is|are|was|were)|alone|unchanged|untouched|intact|natural|the same)$/iu;

/**
 * "Brighter but leave the window alone" where Ask has no mask for the window: says so in one line, and offers the change
 * without the limit as a press of its own. Nothing is drafted before that.
 */
export function askLimitQuestion(message: string, part: string, areaMarked: boolean) {
  const named = part.replace(/[’‘]/gu, "'").trim().replace(/[.!?]+$/u, '').replace(LEAVE_OUT, '').replace(AS_IT_IS, '');
  const thing = /^(?:the|my|our|this|that|its|their|his|her) \S+(?: \S+){0,3}$/iu.test(named) ? named : 'that part';
  // One line for each wish: joined by commas, a wish ran into the next, and a limit left among them asked the same question again.
  const rest = readCreativeAssignmentCompoundStepsV1(message).steps.filter(step => !LEAVES_AS_IT_IS.test(step) && !/^(?:but )?not\b/iu.test(step)).join('\n');
  return {
    question: `I can’t find ${thing} on my own, so I can’t leave it out. Nothing has changed. ${areaMarked ? 'Mark less, or change all of the marked part.' : 'Mark only what should change, or change the whole photo.'}`,
    answers: rest ? [{ label: areaMarked ? 'Change the Marked Part' : 'Change the Whole Photo', words: rest }] : [],
  };
}
