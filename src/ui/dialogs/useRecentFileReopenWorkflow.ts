/**
 * Owns the Open Recent review's permission, read and native-open presentation.
 * An exact entry/handle pair survives explicit retries; filename lookup cannot
 * replace that capability. Retirement fences the next stage and presentation,
 * while an admitted permission helper or native open keeps its own lifetime.
 * Native publication remains authoritative through OpenFileResult.
 * A Library photo linked by a desktop folder grant reopens from that link,
 * read without prompting (as the Hub does) and opened with no handle.
 */
import { useLayoutEffect, useRef, useState } from 'react';

import { readLinkedFile } from '@/lib/library/linkedSource';
import type { LibraryDocumentFolderSource } from '@/lib/library/types';
import { askReadPermission, isFsAccessAbort } from '@/lib/platform/fsAccess';
import { beginOpening } from '@/lib/platform/openingWait';
import type { RecentFileEntry } from '@/lib/recent/recentFiles';
import type { OpenFileResult } from '@/ui/canvas/CanvasActionsContext';

import type { RecentFileReopenPhase } from './recentFileReopenCopy';

/** What a recent entry reopens from: a re-grantable handle, or a folder-granted link. */
export type RecentFileReopenSource =
  | { readonly handle: FileSystemFileHandle; readonly link?: undefined }
  | { readonly handle?: undefined; readonly link: LibraryDocumentFolderSource };

interface RecentFileReopenTarget {
  readonly visit: object;
  readonly entry: RecentFileEntry;
  readonly source: RecentFileReopenSource;
}

interface RecentFileReopenPresentation {
  readonly entry: RecentFileEntry;
  readonly phase: RecentFileReopenPhase;
}

/** A moved or deleted file: a retry fails the same way. Matched by name, as a relayed error keeps only that. */
function isNotFound(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'NotFoundError';
}

export function useRecentFileReopenWorkflow({
  open,
  onOpenChange,
  onOpenFile,
  onPickFile,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenFile: (file: File, handle?: FileSystemFileHandle) => Promise<OpenFileResult>;
  onPickFile: () => void;
}) {
  const [attempt, setAttempt] = useState<RecentFileReopenPresentation | null>(null);
  const visitRef = useRef<object | null>(null);
  const pendingRef = useRef<RecentFileReopenTarget | null>(null);
  const targetRef = useRef<RecentFileReopenTarget | null>(null);

  useLayoutEffect(() => {
    visitRef.current = open ? {} : null;
    pendingRef.current = null;
    targetRef.current = null;
    setAttempt(null);
    return () => {
      visitRef.current = null;
      pendingRef.current = null;
      targetRef.current = null;
    };
  }, [open]);

  const clearPresentation = (): void => {
    pendingRef.current = null;
    targetRef.current = null;
    setAttempt(null);
  };

  /** Retires a settled attempt on `entry`; false when the review has since moved on to something else. */
  const retireEntry = (entry: RecentFileEntry): boolean => {
    if (pendingRef.current || targetRef.current?.entry !== entry) return false;
    clearPresentation();
    return true;
  };

  const changeOpen = (nextOpen: boolean): void => {
    if (!nextOpen) {
      visitRef.current = null;
      clearPresentation();
    }
    onOpenChange(nextOpen);
  };

  const reopen = async (entry: RecentFileEntry, source: RecentFileReopenSource): Promise<void> => {
    const visit = visitRef.current;
    if (!visit || pendingRef.current) return;

    const target: RecentFileReopenTarget = { visit, entry: { ...entry }, source };
    pendingRef.current = target;
    targetRef.current = target;
    const isCurrent = (): boolean => visitRef.current === visit && pendingRef.current === target;
    const { handle, link } = target.source;
    // A folder grant is the permission itself: a link starts at reading.
    let phase: 'permission' | 'reading' | 'opening' = handle ? 'permission' : 'reading';
    setAttempt({ entry: target.entry, phase });

    let opened = false;
    try {
      let file: File;
      if (handle) {
        const answer = await askReadPermission(handle);
        if (!isCurrent()) return;
        if (answer === 'cancelled') {
          targetRef.current = null;
          setAttempt(null);
          return;
        }
        if (answer === 'refused') {
          setAttempt({ entry: target.entry, phase: 'access-refused' });
          return;
        }

        phase = 'reading';
        setAttempt({ entry: target.entry, phase });
        if (!isCurrent()) return;
        const opening = beginOpening(target.entry.name, 'reading');
        try {
          file = await opening.race(handle.getFile());
        } finally {
          opening.end();
        }
      } else {
        const read = await readLinkedFile(link, { mustBe: 'whatever-is-there', prompt: false });
        if (!isCurrent()) return;
        if (!read.ok) {
          setAttempt({ entry: target.entry, phase: read.reason === 'missing' ? 'not-found' : 'read-failed' });
          return;
        }
        file = read.file;
      }
      if (!isCurrent()) return;

      phase = 'opening';
      setAttempt({ entry: target.entry, phase });
      if (!isCurrent()) return;
      const result = handle ? await onOpenFile(file, handle) : await onOpenFile(file);
      if (!isCurrent()) return;
      opened = result?.opened === true;
      if (!opened) setAttempt({ entry: target.entry, phase: 'open-unconfirmed' });
    } catch (error) {
      if (!isCurrent()) return;
      if (isFsAccessAbort(error)) {
        targetRef.current = null;
        setAttempt(null);
      } else {
        const failurePhase = phase === 'opening' ? 'open-unconfirmed'
          : phase === 'reading' ? (isNotFound(error) ? 'not-found' : 'read-failed')
          : 'access-failed';
        setAttempt({ entry: target.entry, phase: failurePhase });
      }
    } finally {
      if (pendingRef.current === target) pendingRef.current = null;
    }

    if (opened && visitRef.current === visit && targetRef.current === target) changeOpen(false);
  };

  const retry = (): void => {
    const target = targetRef.current;
    if (target && target.visit === visitRef.current) void reopen(target.entry, target.source);
  };

  const pickAgain = (): void => {
    if (!visitRef.current || pendingRef.current) return;
    visitRef.current = null;
    clearPresentation();
    onPickFile();
  };

  return {
    attempt: open ? attempt : null,
    busy: attempt?.phase === 'permission' || attempt?.phase === 'reading' || attempt?.phase === 'opening',
    changeOpen,
    clearPresentation,
    isPending: () => pendingRef.current !== null,
    pickAgain,
    reopen,
    retireEntry,
    retry,
  };
}
