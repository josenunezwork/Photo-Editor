import { Suspense, useState } from 'react';

import { retryableSurface } from './LazySurfaceBoundary';

import { hasEndedRecording, useHistoryRecordingStore } from '@/state/historyRecordingStore';

const RecordedAutomationHost = retryableSurface(() => import('@/ui/panels/recorded-lazy/RecordedAutomationHost'), 'Automation', 'corner');

/** Runs the recording and shows its steps after Stop, whichever panels are open. Nothing of it loads before the first Record. */
export function HistoryRecordingSeat() {
  const session = useHistoryRecordingStore((state) => state.session);
  // Steps kept by a reload are shown once, in the next start of the app.
  const [ended, setEnded] = useState(hasEndedRecording);
  if (!session && !ended) return null;
  return <Suspense fallback={null}><RecordedAutomationHost key={session ? 'live' : 'ended'} onEndedShown={() => setEnded(false)} session={session} /></Suspense>;
}
