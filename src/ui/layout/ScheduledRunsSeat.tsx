import { useEffect } from 'react';

import { useAutomationJobCoordinatorPublished } from '@/automationRuntime/automationJobCoordinatorStore';
import type { RUN_SCHEDULE_STORAGE_KEY } from '@/lib/automation/project/schedule/runSchedule';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useLibraryStore } from '@/state/libraryStore';
import { useStorageFullNotice } from './useStorageFullNotice';

// The type keeps it equal to the schedule's own key; a value import would put automation code in the boot files.
const SCHEDULE_KEY: typeof RUN_SCHEDULE_STORAGE_KEY = 'gimpshop.runSchedule.v1';

const hasSchedule = (): boolean => {
  try { return localStorage.getItem(SCHEDULE_KEY) !== null; } catch { return false; }
};

/**
 * Starts the scheduler for scheduled runs on whatever screen the app opens (desktop app only). It waits for the runner
 * and the project list: a due run judged before the list is read would be refused for good as a deleted project. With no
 * schedule saved it loads nothing; the schedule dialog starts the scheduler with the first one.
 */
export function ScheduledRunsSeat() {
  // Here because this seat is on every screen; a full disk is told on all of them.
  useStorageFullNotice();
  const runnerReady = useAutomationJobCoordinatorPublished();
  const projectsRead = useLibraryStore(state => state.hydrationStatus === 'ready');
  const ready = runnerReady && projectsRead;
  useEffect(() => {
    if (!ready || !getPlatformHost().background || !hasSchedule()) return;
    const start = () => {
      // A chunk that fails to load leaves every run waiting; the next start of the app tries again.
      void import('@/ui/projects/scheduledRunStart').then(module => { module.realScheduler(); }, () => undefined);
    };
    if (typeof requestIdleCallback !== 'function') {
      const timer = setTimeout(start, 1000);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(start, { timeout: 3000 });
    return () => cancelIdleCallback(idle);
  }, [ready]);
  return null;
}
