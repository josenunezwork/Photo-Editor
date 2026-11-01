import type { CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';

export function collectionLearningCriteria(goal: string, criteria: string): readonly string[] | null {
  const lines = criteria.split('\n').map(text => text.trim()).filter(Boolean);
  const result = lines.length ? lines : [goal.trim()];
  return goal.trim() && goal.length <= 4000 && result.length <= 6 && result.every(text => text.length > 0 && text.length <= 300) ? result : null;
}
export function collectionLearningChoices(census: readonly CollectionCensusEntry[]): readonly CollectionCensusEntry[] { return census.filter(entry => entry.status === 'ready'); }
