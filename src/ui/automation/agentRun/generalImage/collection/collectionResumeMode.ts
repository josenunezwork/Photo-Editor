export function collectionResumeMode(view: Readonly<{ phase: string; pauseReason: string | null; requiresResume: boolean }> | null): 'same-epoch' | 'fresh-epoch' {
  return view?.phase === 'paused' && !view.requiresResume && view.pauseReason !== 'exception' ? 'same-epoch' : 'fresh-epoch';
}
