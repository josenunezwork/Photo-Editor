/**
 * Owns the Open Recent review's permission, read and native-open presentation.
 * An exact entry/handle pair survives explicit retries; filename lookup cannot
 * replace that capability. Retirement fences the next stage and presentation,
 * while an admitted permission helper or native open keeps its own lifetime.
 * Native publication remains authoritative through OpenFileResult.
 */
import { useLayoutEffect, useRef, useState } from 'react';

import { ensureReadPermission, isFsAccessAbort } from '@/lib/platform/fsAccess';
import type { RecentFileEntry } from '@/lib/recent/recent';
import type { OpenFileResult } from '@/ui/canvas/CanvasActionsContext';

import type { RecentFileReopenPhase } from './recentFileReopenCopy';

interface RecentFileReopenTarget {
  readonly visit: object;
  readonly entry: RecentFileEntry;
  readonly handle: FileSystemFileHandle;
}

interface RecentFileReopenPresentation {
  readonly entry: RecentFileEntry;
  readonly phase: RecentFileReopenPhase;
}

export function useRecentFileReopenWorkflow({
  open,
  onOpenChange,
  onOpenFile,
  onPickFile,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenFile: (file: File, handle: FileSystemFileHandle) => Promise<OpenFileResult>;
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

  const changeOpen = (nextOpen: boolean): void => {
    if (!nextOpen) {
      visitRef.current = null;
      clearPresentation();
    }
    onOpenChange(nextOpen);
  };

  const reopen = async (entry: RecentFileEntry, handle: FileSystemFileHandle): Promise<void> => {
    const visit = visitRef.current;
    if (!visit || pendingRef.current) return;

    const target: RecentFileReopenTarget = { visit, entry: { ...entry }, handle };
    pendingRef.current = target;
    targetRef.current = target;
    const isCurrent = (): boolean => visitRef.current === visit && pendingRef.current === target;
    let phase: 'permission' | 'reading' | 'opening' = 'permission';
    setAttempt({ entry: target.entry, phase });

    let opened = false;
    try {
      const granted = await ensureReadPermission(target.handle);
      if (!isCurrent()) return;
      if (!granted) {
        setAttempt({ entry: target.entry, phase: 'access-refused' });
        return;
      }

      phase = 'reading';
      setAttempt({ entry: target.entry, phase });
      if (!isCurrent()) return;
      const file = await target.handle.getFile();
      if (!isCurrent()) return;

      phase = 'opening';
      setAttempt({ entry: target.entry, phase });
      if (!isCurrent()) return;
      const result = await onOpenFile(file, target.handle);
      if (!isCurrent()) return;
      opened = result?.opened === true;
      if (!opened) setAttempt({ entry: target.entry, phase: 'open-unconfirmed' });
    } catch (error) {
      if (!isCurrent()) return;
      if (isFsAccessAbort(error)) {
        targetRef.current = null;
        setAttempt(null);
      } else {
        const failurePhase = phase === 'opening' ? 'open-unconfirmed' : phase === 'reading' ? 'read-failed' : 'access-failed';
        setAttempt({ entry: target.entry, phase: failurePhase });
      }
    } finally {
      if (pendingRef.current === target) pendingRef.current = null;
    }

    if (opened && visitRef.current === visit && targetRef.current === target) changeOpen(false);
  };

  const retry = (): void => {
    const target = targetRef.current;
    if (target && target.visit === visitRef.current) void reopen(target.entry, target.handle);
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
    retry,
  };
}
