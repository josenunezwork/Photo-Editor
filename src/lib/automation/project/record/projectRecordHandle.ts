/**
 * The page's one project record (ADR draft-ps-m1-recorder): made on first use over the shared jobs database. Making it
 * also retries any removal a permanent project delete could not finish.
 */
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { drainPendingRecordRemovals } from './deleteProjectRecord';
import { createProjectRecordDb, type ProjectRecordDb, type ProjectRecordDbPort } from './projectRecordDb';

let handle: ProjectRecordDb | null = null;

/** Made once. `port` exists for tests; the page always uses the shared jobs database. */
export function projectRecord(port: ProjectRecordDbPort = automationJobsDatabase): ProjectRecordDb {
  if (handle) return handle;
  handle = createProjectRecordDb(port, { now: Date.now });
  void drainPendingRecordRemovals(port).catch(() => undefined);
  return handle;
}

/** Forgets the handle so the next call makes and drains again. Tests only. */
export function resetProjectRecordHandleForTests(): void {
  handle = null;
}
