/** Words for looking through results one at a time. Nothing here counts or judges what the person saw. */
export const RESULT_WALK_COPY = {
  region: 'Look through results',
  notThisOne: 'Not This One',
  setAside: 'Set aside',
  next: 'Next',
  keep: 'Keep',
  spotCheck: (index: number, total: number) => `Spot check ${index} of ${total}`,
  ofRest: (index: number, total: number) => `${index} of ${total}`,
  help: '→ Next · ← Back · Enter Keep · H Not This One · B Before · Esc Close',
} as const;
