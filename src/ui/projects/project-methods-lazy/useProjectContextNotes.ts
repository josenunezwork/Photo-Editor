import { useEffect, useMemo, useState } from 'react';
import { contextNotesKey, readContextNotes } from '@/lib/automation/project/context/contextNotesStore';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';

const NONE: ReadonlyMap<number, ContextNoteV1> = new Map();

/** One job's notes by ordinal. Read once per job (and again when another tab writes that job's key); empty on any failure. */
export function useProjectContextNotes(projectId: string, jobId: string): ReadonlyMap<number, ContextNoteV1> {
  const [wrote, setWrote] = useState(0);
  useEffect(() => {
    const key = contextNotesKey(projectId, jobId);
    const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) setWrote(n => n + 1); };
    try { window.addEventListener('storage', onStorage); } catch { return undefined; }
    return () => window.removeEventListener('storage', onStorage);
  }, [projectId, jobId]);
  return useMemo(() => {
    void wrote;
    try {
      const job = readContextNotes(projectId, () => globalThis.localStorage).jobs.find(entry => entry.jobId === jobId);
      return job ? new Map(job.notes.map(note => [note.ordinal, note] as const)) : NONE;
    } catch {
      return NONE;
    }
  }, [projectId, jobId, wrote]);
}
