// Why a run stopped by a closed tab was not continued on its own: read back from the info event the coordinator
// left, so Review can say it next to Stopped instead of leaving the person to guess.
import { useEffect, useState } from 'react';
import type { AutoResumeRefusal } from '@/lib/automation/project/jobs/coordinator';
import type { AutomationJobEventRecord } from '@/lib/automation/project/jobs/types';

export const PROJECT_METHOD_AUTO_RESUME_REFUSAL_COPY: Readonly<Record<AutoResumeRefusal, string>> = Object.freeze({
  'uncertain-ledger': 'It didn’t continue on its own because the last photo’s result couldn’t be confirmed.',
  'attempt-limit': 'It didn’t continue on its own because it has restarted too many times.',
  'no-progress': 'It didn’t continue on its own because the last restarts prepared no photos.',
  'photos-need-access': 'It didn’t continue on its own because some photos need access again. Resume asks for it, or names the photos it leaves out.',
  'photo-gone': 'It didn’t continue on its own because a remaining photo left this project or isn’t on this device. Resume can’t finish it: run the look again.',
  'project-gone': 'It didn’t continue on its own because the project it was made for is gone. Run the look again in a project with these photos.',
  'library-unreadable': 'It didn’t continue on its own because your projects couldn’t be read just then. Resume tries again.',
  'sources-need-access': 'It didn’t continue on its own because some photos couldn’t be reached. Resume says what is missing.',
  'control-pending': 'It didn’t continue on its own because a Pause or Cancel was waiting.',
  'stopped-by-quit': 'It didn’t continue on its own because the app was quit while it was working.',
});

/** The coordinator's own reader and continued note, passed in so this screen loads the coordinator only when it needs it. */
export interface AutoResumeNoteReader {
  readonly continuedMessage: string;
  readonly refusalFromMessage: (message: string) => AutoResumeRefusal | null;
}

async function coordinatorNoteReader(): Promise<AutoResumeNoteReader> {
  const { AUTO_RESUME_CONTINUED_MESSAGE, autoResumeRefusalFromMessage } = await import('@/lib/automation/project/jobs/coordinator');
  return { continuedMessage: AUTO_RESUME_CONTINUED_MESSAGE, refusalFromMessage: autoResumeRefusalFromMessage };
}

/** The refusal in the newest note, or null when the newest note says it continued (or there is no note). */
export function latestAutoResumeRefusal(events: readonly AutomationJobEventRecord[], reader: AutoResumeNoteReader): AutoResumeRefusal | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const payload = events[index]!.payload;
    if (payload.type !== 'info') continue;
    if (payload.message === reader.continuedMessage) return null;
    const refusal = reader.refusalFromMessage(payload.message);
    if (refusal) return refusal;
  }
  return null;
}

export interface ProjectMethodAutoResumeNotePort {
  listEvents(jobId: string): Promise<{ readonly events: readonly AutomationJobEventRecord[] }>;
}

/** Reads the note only while the run shows as Stopped; `readKey` (the job's `updatedAt`) re-reads it. */
export function useProjectMethodAutoResumeNote(database: ProjectMethodAutoResumeNotePort, jobId: string, stopped: boolean, readKey: unknown,
  readNotes: () => Promise<AutoResumeNoteReader> = coordinatorNoteReader): string | null {
  const [refusal, setRefusal] = useState<AutoResumeRefusal | null>(null);
  useEffect(() => {
    if (!stopped) { setRefusal(null); return; }
    let active = true;
    // A note is optional: any failed read, even a synchronous one, leaves the plain Stopped line.
    Promise.resolve().then(() => Promise.all([database.listEvents(jobId), readNotes()])).then(
      ([{ events }, reader]) => { if (active) setRefusal(latestAutoResumeRefusal(events, reader)); },
      () => { if (active) setRefusal(null); },
    );
    return () => { active = false; };
  }, [database, jobId, stopped, readKey, readNotes]);
  return refusal ? PROJECT_METHOD_AUTO_RESUME_REFUSAL_COPY[refusal] : null;
}
