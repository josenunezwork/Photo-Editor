/**
 * The project's export rows, read for the page (ADR 0307): which photos would come out the same as
 * they were last written, and the last export with its files. The record loads lazily; until it is read, and on any
 * failure, the view is {@link NO_EXPORT_RECORD}, which filters nothing.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { RecordEventType } from '@/lib/automation/project/record/recordEvents';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import { lastExportOf, lastWrittenNamesOf, sameContentIds, type ExportWrittenNames, type LastExport } from '@/lib/library/exportRecord/exportChanged';
import { exportContentKeysFromRecord, subscribeExportRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import { photoDeliveryHeadWitness, subscribeProjectDeliveryLedger } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

export interface ExportRecordView {
  readonly sameContent: ReadonlySet<string>;
  readonly last: LastExport | null;
  readonly writtenNames: ExportWrittenNames;
}

export const NO_EXPORT_RECORD: ExportRecordView = Object.freeze({ sameContent: new Set<string>(), last: null, writtenNames: new Map() });

/** Pages through one row type; stops after this many pages rather than read forever. */
const MAX_PAGES = 50;

// Typed as plain strings: until the integrator adds these names to `RecordEventV1`, they are not `RecordEventType`.
const EXPORTED: string = 'exported';
const EXPORT_FINISHED: string = 'export-finished';

/** Every readable row of one type, or null when any row was unreadable or the read did not reach the end. */
async function readAllOfType(db: ProjectRecordDb, project: ProjectKeyV1, type: string): Promise<readonly unknown[] | null> {
  const rows: unknown[] = [];
  let afterSeq = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const read = await db.readEventsOfType(project, type as RecordEventType, { afterSeq });
    if (read.unreadable > 0) return null;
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
async function readExportRecord(project: ProjectKeyV1, documents: readonly LibraryDocumentRef[]): Promise<ExportRecordView> {
  const { projectRecord } = await import('@/lib/automation/project/record/projectRecordHandle');
  const db = projectRecord();
  const [exported, finished] = await Promise.all([readAllOfType(db, project, EXPORTED), readAllOfType(db, project, EXPORT_FINISHED)]);
  if (!exported) return NO_EXPORT_RECORD;
  const ids = new Set(exported.map(row => (row as { refId: string }).refId));
  // A photo no longer among `documents` gets no key, so it never matches.
  const photos = documents.filter(ref => ids.has(ref.id));
  const now = photos.length > 0 ? await exportContentKeysFromRecord(async () => db)(project, photos) : new Map<string, string | null>();
  return { sameContent: sameContentIds(exported, now), last: finished ? lastExportOf(exported, finished) : null, writtenNames: lastWrittenNamesOf(exported) };
}

/**
 * `documents` are the project's photos as they are now; their heads are part of each photo's content key, so the
 * record is read again whenever a head moves (a retouch, a Keep, a replacement), not on every library change.
 */
export function useExportRecord(project: Pick<LibraryProject, 'id' | 'createdAt'>, documents: readonly LibraryDocumentRef[]): ExportRecordView {
  const [view, setView] = useState<{ readonly key: string; readonly view: ExportRecordView } | null>(null);
  const heads = useMemo(() => documents.map(ref => `${ref.id}\u0000${photoDeliveryHeadWitness(ref)}`).join('\n'), [documents]);
  const latest = useRef(documents);
  latest.current = documents;
  const key = `${project.createdAt}:${project.id}\n${heads}`;
  useEffect(() => {
    let live = true;
    let reading = 0;
    const read = () => {
      const ticket = ++reading;
      void readExportRecord({ projectId: project.id, projectCreatedAt: project.createdAt }, latest.current)
        .catch(() => NO_EXPORT_RECORD)
        .then(next => { if (live && ticket === reading) setView({ key, view: next }); });
    };
    read();
    const offLedger = subscribeProjectDeliveryLedger(read);
    const offRecord = subscribeExportRecord(read);
    return () => { live = false; offLedger(); offRecord(); };
  }, [key, project.id, project.createdAt]);
  return view && view.key === key ? view.view : NO_EXPORT_RECORD;
}
