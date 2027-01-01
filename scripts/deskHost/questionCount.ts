/**
 * What ends a wish early. Over the sign-in no amount of money does, so its questions are counted: the person is told when it takes long, and past the most nothing more is asked. With a key it is
 * the amount that the card named: main sends no question with which it could be passed (askWayByKey.ts), and here that is told once. Either way the best result so far stands.
 */
import { moneyText } from '@/lib/automation/askFace/moneyText';

import type { DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import { QUESTIONS_A_WISH } from '../../desktop/scripts/pydesk/deskLimits';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import type { Told } from './programJob';

const { long, most } = QUESTIONS_A_WISH;
/** For the person: the runner keeps the best result so far and says this of it. Main says the same where a host asks on (whoAnswers.ts). */
export const TOO_MANY_QUESTIONS = `Claude was asked ${most.toString()} times for this, which is the most for one wish`;
const isCounted = (job: DeskJob): boolean => job.is === 'wish' && job.way === 'plan';
/** What a job's runner asks with. */
export const askOf = (job: DeskJob, ask: AskModel, tell: (row: Told) => void): AskModel => (isCounted(job) ? countedAsk(ask, tell) : job.is === 'wish' ? cappedAsk(job.mostUsd, ask, tell) : ask);

function cappedAsk(mostUsd: number, ask: AskModel, tell: (row: Told) => void): AskModel {
  let isTold = false;
  return async (question, signal) => {
    try { return await ask(question, signal); } catch (error) {
      if ((error as { readonly isAtCap?: boolean } | null)?.isAtCap && !isTold) { isTold = true; tell({ is: 'limit', limit: 'usd', value: mostUsd, says: `This wish has come to the most that it may cost on your API key, which is ${moneyText(mostUsd)}` }); }
      throw error;
    }
  };
}

function countedAsk(ask: AskModel, tell: (row: Told) => void): AskModel {
  let asked = 0;
  return (question, signal) => {
    asked += 1;
    if (asked === long) tell({ is: 'step', does: 'long', says: 'This is taking long. You can stop it at any time', stage: null, of: null, title: null, why: null });
    if (asked === most + 1) tell({ is: 'limit', limit: 'questions', value: most, says: TOO_MANY_QUESTIONS });
    return asked > most ? Promise.reject(new Error(`${TOO_MANY_QUESTIONS}.`)) : ask(question, signal);
  };
}
