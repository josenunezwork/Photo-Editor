/**
 * The project's export rows, read for the page (ADR 0307): which photos would come out the same as
 * they were last written, and the last export with its files. The record loads lazily; until it is read, and on any
 * failure, the view is {@link NO_EXPORT_RECORD}, which filters nothing.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { RecordEventType } from '@/lib/automation/project/record/recordEvents';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import { exportedIdsByReceipt, lastExportOf, lastWrittenNamesOf, sameContentIds, type ExportWrittenNames, type LastExport } from '@/lib/library/exportRecord/exportChanged';
import { exportContentKeysFromRecord, subscribeExportRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import { photoDeliveredWitness, subscribeProjectDeliveryLedger } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

export interface ExportRecordView {
  readonly sameContent: ReadonlySet<string>;
  readonly last: LastExport | null;
  readonly writtenNames: ExportWrittenNames;
  /** Photo ids recorded under each receipt id, including interrupted folder exports before settlement. */
  readonly writtenByReceipt: ReadonlyMap<string, ReadonlySet<string>>;
}

export const NO_EXPORT_RECORD: ExportRecordView = Object.freeze({
  sameContent: new Set<string>(),
  last: null,
  writtenNames: new Map(),
  writtenByReceipt: new Map(),
});

/** Pages through one row type; stops after this many pages rather than read forever. */
const MAX_PAGES = 50;
/** Delay before a re-read after a head change or record update, so Keep All coalesces into one read. */
export const EXPORT_RECORD_RE_READ_DEBOUNCE_MS = 500;

// Typed as plain strings: until the integrator adds these names to `RecordEventV1`, they are not `RecordEventType`.
const EXPORTED: string = 'exported';
const EXPORT_FINISHED: string = 'export-finished';

/** Every readable row of one type, or null when aborted, any row was unreadable, or the read did not reach the end. */
export async function readAllOfType(
  db: ProjectRecordDb,
  project: ProjectKeyV1,
  type: string,
  signal: AbortSignal,
): Promise<readonly unknown[] | null> {
  const rows: unknown[] = [];
  let afterSeq = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    if (signal.aborted) return null;
    const read = await db.readEventsOfType(project, type as RecordEventType, { afterSeq });
    if (signal.aborted || read.unreadable > 0) return null;
    rows.push(...read.rows);
    if (!read.truncated) return rows;
    const last = read.rows.at(-1);
    if (!last) return null;
    afterSeq = last.seq;
  }
  return null;
}

/**
 * A read that cannot see every row says nothing is the same: a missing newer row could otherwise let an older one
 * take a photo out of "changed".
 */
async function readExportRecord(
  project: ProjectKeyV1,
  documents: readonly LibraryDocumentRef[],
  signal: AbortSignal,
): Promise<ExportRecordView> {
  if (signal.aborted) return NO_EXPORT_RECORD;
  const { projectRecord } = await import('@/lib/automation/project/record/projectRecordHandle');
  if (signal.aborted) return NO_EXPORT_RECORD;
  const db = projectRecord();
  const [exported, finished] = await Promise.all([
    readAllOfType(db, project, EXPORTED, signal),
    readAllOfType(db, project, EXPORT_FINISHED, signal),
  ]);
  if (signal.aborted || !exported) return NO_EXPORT_RECORD;
  const ids = new Set(exported.map(row => (row as { refId: string }).refId));
  // A photo no longer among `documents` gets no key, so it never matches.
  const photos = documents.filter(ref => ids.has(ref.id));
  const now = photos.length > 0
    ? await exportContentKeysFromRecord(async () => db)(project, photos, signal)
    : new Map<string, string | null>();
  if (signal.aborted) return NO_EXPORT_RECORD;
  return {
    sameContent: sameContentIds(exported, now),
    last: finished ? lastExportOf(exported, finished) : null,
    writtenNames: lastWrittenNamesOf(exported),
    writtenByReceipt: exportedIdsByReceipt(exported),
  };
}

/**
 * `documents` are the project's photos as they are now; their heads are part of each photo's content key, so the
 * record is read again whenever a head moves (a retouch, a Keep, a replacement), not on every library change.
 */
export function useExportRecord(project: Pick<LibraryProject, 'id' | 'createdAt'>, documents: readonly LibraryDocumentRef[]): ExportRecordView {
  const [view, setView] = useState<{ readonly key: string; readonly view: ExportRecordView } | null>(null);
  const heads = useMemo(() => documents.map(ref => `${ref.id}\u0000${photoDeliveredWitness(ref)}`).join('\n'), [documents]);
  const latest = useRef(documents);
  latest.current = documents;
  const projectKey = `${project.createdAt}:${project.id}`;
  const key = `${projectKey}\n${heads}`;
  const lastSeen = useRef<{ readonly project: string; readonly key: string } | null>(null);
  const lastAsked = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    let live = true;
    let controller = null as AbortController | null;
    let timer = null as ReturnType<typeof setTimeout> | null;
    const abort = () => {
      controller?.abort();
      controller = null;
    };
    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const startRead = () => {
      clearTimer();
      abort();
      const current = new AbortController();
      controller = current;
      void readExportRecord({ projectId: project.id, projectCreatedAt: project.createdAt }, latest.current, current.signal)
        .catch(() => NO_EXPORT_RECORD)
        .then(next => { if (live && !current.signal.aborted) setView({ key, view: next }); });
    };
    const scheduleRead = () => {
      abort();
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        if (live) startRead();
      }, EXPORT_RECORD_RE_READ_DEBOUNCE_MS);
    };
    // A change after a quiet spell reads at once, as a lone Keep or export always did; only changes that arrive
    // within the window of the one before (Keep All) wait for the window to pass, which coalesces them into one read.
    const readSoon = () => {
      const now = Date.now();
      const quiet = now - lastAsked.current >= EXPORT_RECORD_RE_READ_DEBOUNCE_MS;
      lastAsked.current = now;
      if (quiet) startRead();
      else scheduleRead();
    };
    const prev = lastSeen.current;
    lastSeen.current = { project: projectKey, key };
    // Read immediately on mount, on switching projects, or on StrictMode's replay of the same key.
    if (!prev || prev.project !== projectKey || prev.key === key) {
      lastAsked.current = Date.now();
      startRead();
    } else readSoon();
    const offLedger = subscribeProjectDeliveryLedger(readSoon);
    const offRecord = subscribeExportRecord(readSoon);
    return () => { live = false; clearTimer(); abort(); offLedger(); offRecord(); };
  }, [key, projectKey, project.id, project.createdAt]);
  return view && view.key === key ? view.view : NO_EXPORT_RECORD;
}
