export function collectionResumeMode(view: Readonly<{ phase: string; pauseReason: string | null; requiresResume: boolean }> | null): 'same-epoch' | 'fresh-epoch' | 'blocked' {
  if (!view || view.phase === 'stopped' || view.phase === 'complete') return 'fresh-epoch';
  if (view.phase !== 'paused') return 'blocked';
  if (view.pauseReason === 'source') return view.requiresResume ? 'fresh-epoch' : 'same-epoch';
  return !view.requiresResume && (view.pauseReason === 'destination' || view.pauseReason === 'storage') ? 'same-epoch' : 'blocked';
}
