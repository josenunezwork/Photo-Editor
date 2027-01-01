/** How often Claude is asked for one wish over the sign-in, where no amount of money ends it: the person is told when it takes long, and past the most nothing more is asked. */
import type { DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import { QUESTIONS_A_WISH } from '../../desktop/scripts/pydesk/deskLimits';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import type { Told } from './programJob';

const { long, most } = QUESTIONS_A_WISH;
/** For the person: the runner keeps the best result so far and says this of it. Main says the same where a host asks on (whoAnswers.ts). */
export const TOO_MANY_QUESTIONS = `Claude was asked ${most.toString()} times for this, which is the most for one wish`;
const isCounted = (job: DeskJob): boolean => job.is === 'wish' && job.way === 'plan';
/** What a job's runner asks with. A wish by key has its amount instead. */
export const askOf = (job: DeskJob, ask: AskModel, tell: (row: Told) => void): AskModel => (isCounted(job) ? countedAsk(ask, tell) : ask);

function countedAsk(ask: AskModel, tell: (row: Told) => void): AskModel {
  let asked = 0;
  return (question, signal) => {
    asked += 1;
    if (asked === long) tell({ is: 'step', does: 'long', says: 'This is taking long. You can stop it at any time', stage: null, of: null, title: null, why: null });
    if (asked === most + 1) tell({ is: 'limit', limit: 'questions', value: most, says: TOO_MANY_QUESTIONS });
    return asked > most ? Promise.reject(new Error(`${TOO_MANY_QUESTIONS}.`)) : ask(question, signal);
  };
}
