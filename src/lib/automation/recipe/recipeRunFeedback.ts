import { countNoun } from '@/lib/shell/copyFormat';
import type { AutomationRunResult } from './runtime';

type Feedback = [message: string, tone: 'info' | 'success'];

export function recipeRunFeedback(result: Pick<AutomationRunResult, 'needsCheck'>, completed: string): Feedback {
  return result.needsCheck ? [result.needsCheck, 'info'] : [completed, 'success'];
}

export function recipeSetFeedback(results: readonly Pick<AutomationRunResult, 'needsCheck'>[], completed: string): Feedback {
  const checks = results.filter(result => result.needsCheck).length;
  return checks ? [`${countNoun(checks, 'photo')} ${checks === 1 ? 'needs' : 'need'} a check. Those photos produced no catalogue exports; review the per-photo report.`, 'info'] : [completed, 'success'];
}
