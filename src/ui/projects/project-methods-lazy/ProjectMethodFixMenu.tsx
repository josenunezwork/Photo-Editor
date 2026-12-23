import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { MoreHorizontal } from 'lucide-react';
import { projectMethodFixHead, type ProjectMethodFix, type ProjectMethodFixHead, type ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { projectMethodRunEndedAt } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { loadFixes, subscribeFixes, type RecordedProjectMethodFixes, type RecordProjectMethodFixEntry } from '@/ui/projects/projectMethodFixes';
import { recordFix, recordFixesReplacing, clearFix, clearFixes } from '@/ui/projects/projectMethodFixRecords';
import { projectAskFixHeadKey, rememberProjectAskFixNote } from '@/lib/library/projectAskFixNote';
import type { GroupDecisionRead } from './projectMethodGroupDecisions';
import { classifyNeedCheckRow, ledgerFixStands, type ReviewedDeliveryFixes } from './projectMethodNeedCheckModel';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_FIX_COPY as FIX_COPY } from './projectMethodFixCopy';
import { ICON_GHOST } from '@/ui/projects/projectButtonStyles';
import { AskMark } from '@/ui/primitives/AskMark';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_STACKED_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';

/**
 * `Fix this photo…` on a Review card: the person's own way out when a result is wrong, recorded in the Fix ledger.
 * Use the original and Leave it out are recorded at once. Edit by hand and Ask are recorded only once the photo has
 * a new saved head, which Review checks each time it sees the project; until then they wait in this tab's memory.
 * Nothing here writes a photo, History or a version, and nothing here talks to a provider: Ask opens only on the
 * person's click and shows its own sharing choice as it does today.
 */

type PhotoProject = Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;

interface PendingFix {
  readonly projectId: string;
  readonly createdAt: number;
  readonly jobId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly kind: 'by-hand' | 'ask';
  readonly recordedHead: ProjectMethodFixHead;
  readonly openedHead: ProjectMethodFixHead;
}

const MAX_PENDING = 200;
const pending = new Map<string, PendingFix>();
const pendingKey = (projectId: string, createdAt: number, jobId: string, ordinal: number) =>
  JSON.stringify([projectId, createdAt, jobId, ordinal]);

const sameHead = (a: ProjectMethodFixHead, b: ProjectMethodFixHead) =>
  a.tileDocumentId === b.tileDocumentId && a.revisionAtAdd === b.revisionAtAdd && a.versionCount === b.versionCount;

function fixHeadOf(head: ProjectMethodSourceHead | undefined): ProjectMethodFixHead | undefined {
  return head ? { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd, versionCount: head.versionCount } : undefined;
}

const photoOf = (project: PhotoProject, id: string) => project.documents.find(ref => ref.id === id);

/** Records each waiting hand or Ask fix whose photo now has a new saved head. Returns how many were recorded. */
export function settleProjectMethodFixes(project: PhotoProject, jobId: string, storage?: Pick<Storage, 'getItem' | 'setItem'>): number {
  let recorded = 0;
  for (const [key, entry] of [...pending]) {
    if (entry.projectId !== project.id || entry.createdAt !== project.createdAt || entry.jobId !== jobId) continue;
    const photo = photoOf(project, entry.documentRefId);
    if (!photo) { pending.delete(key); continue; }
    const head = projectMethodFixHead(photo);
    if (!head || sameHead(head, entry.openedHead)) continue;
    pending.delete(key);
    if (recordFix(project, { jobId, ordinal: entry.ordinal, kind: entry.kind, recordedHead: entry.recordedHead }, photo, storage)) recorded += 1;
  }
  return recorded;
}

/** Test seam: forgets every waiting fix. */
export function resetPendingProjectMethodFixes(): void {
  pending.clear();
}

export function useProjectMethodFixes(project: PhotoProject, jobId: string, job: AutomationJobRecord | null, decisions: GroupDecisionRead) {
  const { id, createdAt } = project;
  const endedAt = job ? projectMethodRunEndedAt(job) : -Infinity;
  const [read, setRead] = useState(() => loadFixes({ id, createdAt }));
  const [failedOrdinal, setFailedOrdinal] = useState<number | null>(null);
  useEffect(() => {
    setRead(loadFixes({ id, createdAt }));
    return subscribeFixes(() => setRead(loadFixes({ id, createdAt })));
  }, [id, createdAt]);
  useEffect(() => { settleProjectMethodFixes(project, jobId); }, [project, jobId]);

  /** The answer the row's card may show: one that no longer counts would tell the person the photo is settled. */
  const recorded = (row: ProjectMethodResultRow): ProjectMethodFixKind | undefined => {
    if (!read.ok) return undefined;
    const fix = read.fixes.find(entry => entry.jobId === jobId && entry.ordinal === row.ordinal && entry.documentRefId === row.documentRefId);
    const photo = fix && photoOf(project, fix.documentRefId);
    const head = photo && projectMethodFixHead(photo);
    return fix && head && sameHead(head, fix.fixedHead) && ledgerFixStands(fix, row, decisions, endedAt) ? fix.kind : undefined;
  };
  /**
   * Whether this row can carry a ledger record: the run recorded its head and the photo is a real saved photo. While
   * another tab is changing the photo no delivery decision can join the record, and it would read as taken back.
   */
  const recordable = (row: ProjectMethodResultRow): boolean => {
    const photo = photoOf(project, row.documentRefId);
    return Boolean(read.ok && row.recordedHead && !row.peerBusy && photo && projectMethodFixHead(photo));
  };
  const begin = (row: ProjectMethodResultRow, kind: 'by-hand' | 'ask') => {
    const photo = photoOf(project, row.documentRefId);
    const openedHead = photo && projectMethodFixHead(photo);
    const recordedHead = fixHeadOf(row.recordedHead);
    // Ask learns why the photo was held even when the ledger cannot record this fix later.
    if (kind === 'ask') {
      rememberProjectAskFixNote({ projectId: id, documentRefId: row.documentRefId, kind: classifyNeedCheckRow(row), head: photo ? projectAskFixHeadKey(photo) : null, jobId });
    }
    if (!openedHead || !recordedHead) return;
    const key = pendingKey(id, createdAt, jobId, row.ordinal);
    pending.delete(key);
    pending.set(key, { projectId: id, createdAt, jobId, ordinal: row.ordinal, documentRefId: row.documentRefId, kind, recordedHead, openedHead });
    while (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value!);
  };
  const record = (row: ProjectMethodResultRow, kind: 'original' | 'left-out'): boolean => {
    const photo = photoOf(project, row.documentRefId);
    const recordedHead = fixHeadOf(row.recordedHead);
    pending.delete(pendingKey(id, createdAt, jobId, row.ordinal));
    const ok = Boolean(photo && recordedHead && recordFix({ id, createdAt }, { jobId, ordinal: row.ordinal, kind, recordedHead }, photo));
    setFailedOrdinal(ok ? null : row.ordinal);
    return ok;
  };
  const clear = (row: ProjectMethodResultRow) => {
    pending.delete(pendingKey(id, createdAt, jobId, row.ordinal));
    setFailedOrdinal(clearFix({ id, createdAt }, jobId, row.ordinal) ? null : row.ordinal);
  };
  /** `record` for several photos in one ledger write, all or nothing. Returns what the write did (for `clearMany`), or null. */
  const recordMany = (rows: readonly ProjectMethodResultRow[], kind: 'original' | 'left-out'): RecordedProjectMethodFixes | null => {
    const entries: RecordProjectMethodFixEntry[] = [];
    let unrecordable = null as number | null;
    for (const row of rows) {
      const photo = photoOf(project, row.documentRefId);
      const recordedHead = fixHeadOf(row.recordedHead);
      pending.delete(pendingKey(id, createdAt, jobId, row.ordinal));
      if (photo && recordedHead) entries.push({ fix: { jobId, ordinal: row.ordinal, kind, recordedHead }, photo });
      else unrecordable ??= row.ordinal;
    }
    const written = unrecordable === null ? recordFixesReplacing({ id, createdAt }, entries) : null;
    setFailedOrdinal(written ? null : unrecordable ?? rows[0]?.ordinal ?? null);
    return written;
  };
  /**
   * `clear` for several photos in one ledger write. With `written` (a `recordMany` result) it undoes that write for
   * these rows: each of its records is cleared only while it is still that record (same kind and time), and the
   * record it replaced is put back in its place, so a fix made since under the same photo stays and an earlier
   * decision is not lost.
   */
  const clearMany = (rows: readonly ProjectMethodResultRow[], written?: RecordedProjectMethodFixes): boolean => {
    for (const row of rows) pending.delete(pendingKey(id, createdAt, jobId, row.ordinal));
    const own = (entry: ProjectMethodFix, row: ProjectMethodResultRow) => entry.jobId === jobId && entry.ordinal === row.ordinal;
    const matches = rows.flatMap(row => {
      if (!written) return [{ ordinal: row.ordinal }];
      const fix = written.records.find(entry => own(entry, row));
      const restore = written.replaced.find(entry => own(entry, row));
      return fix ? [{ ordinal: fix.ordinal, kind: fix.kind, decidedAt: fix.decidedAt, ...(restore ? { restore } : {}) }] : [];
    });
    const ok = matches.length === 0 || clearFixes({ id, createdAt }, jobId, matches, undefined, written?.evicted);
    setFailedOrdinal(ok ? null : rows[0]?.ordinal ?? null);
    return ok;
  };
  const failed = (row: ProjectMethodResultRow) => failedOrdinal === row.ordinal;
  const ledger = useMemo<ReviewedDeliveryFixes | null>(() => read.ok ? { jobId, fixes: read.fixes, endedAt } : null, [endedAt, jobId, read]);
  return { unreadable: !read.ok, ledger, failed, recorded, recordable, begin, record, clear, recordMany, clearMany };
}

export type ProjectMethodFixes = ReturnType<typeof useProjectMethodFixes>;

const openers = new WeakMap<HTMLElement, () => void>();

/** Opens the Fix menu inside a Review card, for the X key. Returns false when the card has none or it is disabled. */
export function openProjectMethodFixMenu(card: HTMLElement): boolean {
  const trigger = card.querySelector<HTMLButtonElement>('[data-project-method-fix-menu]');
  const open = trigger && !trigger.disabled ? openers.get(trigger) : undefined;
  if (!trigger || !open) return false;
  trigger.focus({ preventScroll: true });
  open();
  return true;
}

/** The 14 px mark column plus its 6 px gap, so the Ask row's note lines up under the labels. */
const LABEL_INSET = 'pl-5';

/**
 * One label in the menu. Only Ask carries the Ask spark, so the door into Ask reads as Ask; the other rows keep an
 * empty 14 px slot so every label starts at the same x. The spark is the entry-safe primitive, never an Ask chunk.
 */
function MenuLabel({ ask = false, children }: { readonly ask?: boolean; readonly children: ReactNode }) {
  return <span className="flex items-center gap-1.5">
    {ask ? <AskMark size={14} tone="current" className="text-ask" /> : <span aria-hidden="true" className="w-3.5 shrink-0" />}
    <span>{children}</span>
  </span>;
}

/** A ghost "…" button: no fill until hover or open, so a card's one named action stays the visible one. */
const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_STACKED_CLASS}`;

export interface ProjectMethodFixMenuProps {
  readonly tabIndex?: number;
  readonly disabled?: boolean;
  readonly recorded?: ProjectMethodFixKind;
  readonly notSaved?: boolean;
  readonly onEditByHand?: (opener: HTMLButtonElement) => void;
  readonly onAsk?: () => void;
  readonly onOriginal?: () => void;
  readonly onLeftOut?: () => void;
  readonly onClear?: () => void;
}

export function ProjectMethodFixMenu({ tabIndex, disabled, recorded, notSaved, onEditByHand, onAsk, onOriginal, onLeftOut, onClear }: ProjectMethodFixMenuProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const openMenu = useCallback(() => setOpen(true), []);
  const bindTrigger = useCallback((element: HTMLButtonElement | null) => {
    if (trigger.current) openers.delete(trigger.current);
    trigger.current = element;
    if (element) openers.set(element, openMenu);
  }, [openMenu]);
  // Leaving for the editor or Ask moves focus on purpose; the menu does not pull it back to the trigger.
  const leaving = useRef(false);
  if (!onEditByHand && !onAsk && !onOriginal && !onLeftOut) return null;
  return <>
    {notSaved ? <span className="text-[12px] text-primary" role="status">{FIX_COPY.notSaved}</span> : null}
    {recorded ? <span className="text-[12px] font-medium text-primary" data-project-method-fix-recorded={recorded}>{FIX_COPY.recorded[recorded]}</span> : null}
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <Tooltip content={FIX_COPY.trigger} side="bottom">
        <DropdownMenu.Trigger asChild>
          <button className={ICON_GHOST} data-project-method-fix-menu="true" disabled={disabled} ref={bindTrigger} tabIndex={tabIndex} type="button">
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
            <span className="sr-only">{FIX_COPY.trigger}</span>
          </button>
        </DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" {...MENU_PLACEMENT} className={'min-w-[220px] ' + MENU_SURFACE_CLASS}
          onCloseAutoFocus={event => { if (leaving.current) { leaving.current = false; event.preventDefault(); } }} side="bottom" sideOffset={4}>
          {onEditByHand ? <DropdownMenu.Item className={ITEM} data-project-method-fix-choice="by-hand"
            onSelect={() => { leaving.current = true; if (trigger.current) onEditByHand(trigger.current); }}><MenuLabel>{FIX_COPY.byHand}</MenuLabel></DropdownMenu.Item> : null}
          {onAsk ? <DropdownMenu.Item className={ITEM} data-project-method-fix-choice="ask" onSelect={() => { leaving.current = true; onAsk(); }}>
            <MenuLabel ask>{FIX_COPY.ask}</MenuLabel>
            <span className={`${LABEL_INSET} text-[11px] text-secondary`}>{FIX_COPY.askNote}</span>
          </DropdownMenu.Item> : null}
          {onOriginal ? <DropdownMenu.Item className={ITEM} data-project-method-fix-choice="original" onSelect={onOriginal}><MenuLabel>{FIX_COPY.original}</MenuLabel></DropdownMenu.Item> : null}
          {onLeftOut ? <DropdownMenu.Item className={ITEM} data-project-method-fix-choice="left-out" onSelect={onLeftOut}><MenuLabel>{FIX_COPY.leftOut}</MenuLabel></DropdownMenu.Item> : null}
          {recorded && onClear ? <>
            <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            <DropdownMenu.Item className={ITEM} data-project-method-fix-choice="clear" onSelect={onClear}><MenuLabel>{FIX_COPY.clear}</MenuLabel></DropdownMenu.Item>
          </> : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  </>;
}

/** The menu for one Review row, wired to the ledger and the existing editor and Ask openers. */
export function ProjectMethodRowFixMenu({ row, photo, fixes, tabIndex, disabled, connected, onOpenInEditor, onOpenInAsk, onSetAside }: {
  readonly row: ProjectMethodResultRow;
  readonly photo: LibraryDocumentRef | undefined;
  readonly fixes: ProjectMethodFixes;
  readonly tabIndex?: number;
  readonly disabled?: boolean;
  /** The engine is connected; Ask keeps the gate the Need-a-check button has today. */
  readonly connected: boolean;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  /** Called after Use the original or Leave it out is recorded, so the card can leave Keep All Ready. */
  readonly onSetAside?: (row: ProjectMethodResultRow, kind: 'original' | 'left-out') => void;
}) {
  if (!photo || photo.source.kind === 'placeholder') return null;
  const recordable = fixes.recordable(row);
  const setAside = (kind: 'original' | 'left-out') => () => { if (fixes.record(row, kind)) onSetAside?.(row, kind); };
  return <ProjectMethodFixMenu disabled={disabled} notSaved={fixes.failed(row)} recorded={fixes.recorded(row)} tabIndex={tabIndex}
    onEditByHand={onOpenInEditor ? opener => { fixes.begin(row, 'by-hand'); onOpenInEditor(row.documentRefId, opener); } : undefined}
    onAsk={connected && onOpenInAsk ? () => { fixes.begin(row, 'ask'); onOpenInAsk(row.documentRefId); } : undefined}
    onOriginal={recordable ? setAside('original') : undefined}
    onLeftOut={recordable ? setAside('left-out') : undefined}
    onClear={() => fixes.clear(row)} />;
}
