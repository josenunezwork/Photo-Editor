import { useCallback, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import type { LocalRequestComposerProps } from '@/ui/automation/agentRun/workspace/request-composer-lazy/LocalRequestComposer';

/**
 * The workspace captures its synchronous goal generation, source and target.
 * Replacement must recheck that same owner immediately before writeGoal;
 * rendered text alone cannot detect a same-turn edit or an edit-and-return.
 */
export interface LocalRequestComposerOwner {
  readonly isCurrent: () => boolean;
  readonly replace: (next: string) => boolean;
}

/** Refuse unless these rendered words and source still match the synchronous owner. */
export type CaptureLocalRequestComposerOwner = (expectedGoal: string, expectedSource: string) =>
  | Readonly<{ kind: 'accepted'; owner: LocalRequestComposerOwner }>
  | Readonly<{ kind: 'refused'; reason: 'busy' | 'stale' }>;

interface Visit {
  readonly goal: string;
  readonly source: string;
  readonly owner: LocalRequestComposerOwner;
  readonly retired: boolean;
}

type LoadedBody =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'failed' }>
  | Readonly<{ kind: 'refused'; reason: 'busy' | 'stale' }>
  | Readonly<{ kind: 'ready'; Body: ComponentType<LocalRequestComposerProps> }>;

export function useLocalRequestComposer({
  captureOwner,
  goal,
  source,
  readOnly,
  onInserted,
}: {
  readonly captureOwner?: CaptureLocalRequestComposerOwner;
  readonly goal: string;
  readonly source: string;
  readonly readOnly: boolean;
  readonly onInserted?: () => void;
}) {
  const [visit, setVisit] = useState<Visit | null>(null);
  const [loaded, setLoaded] = useState<LoadedBody>({ kind: 'loading' });
  const visitRef = useRef<Visit | null>(null);
  const lifetimeRef = useRef({ mounted: false, loading: false });
  const latestRef = useRef({ goal, source, readOnly, onInserted });

  useLayoutEffect(() => {
    const lifetime = lifetimeRef.current;
    lifetime.mounted = true;
    return () => {
      lifetime.mounted = false;
      visitRef.current = null;
    };
  }, []);

  const retireInvalidVisit = useCallback(() => {
    const current = visitRef.current;
    const latest = latestRef.current;
    if (current && !current.retired && (
      latest.readOnly || latest.goal !== current.goal || latest.source !== current.source || !current.owner.isCurrent()
    )) {
      const retired = { ...current, retired: true };
      visitRef.current = retired;
      setVisit(retired);
    }
  }, []);

  useLayoutEffect(() => {
    latestRef.current = { goal, source, readOnly, onInserted };
    // Synchronous ownership may retire without changing the rendered words or source.
    retireInvalidVisit();
  });

  const close = () => {
    visitRef.current = null;
    setVisit(null);
  };

  const open = () => {
    if (readOnly || visitRef.current || !lifetimeRef.current.mounted) return;
    if (!captureOwner) return;
    const captured = captureOwner(goal, source);
    if (captured.kind === 'refused') {
      setLoaded(captured);
      return;
    }
    const owner = captured.owner;
    if (!owner.isCurrent()) {
      setLoaded({ kind: 'refused', reason: 'stale' });
      return;
    }
    const next: Visit = { goal, source, owner, retired: false };
    visitRef.current = next;
    setVisit(next);
    setLoaded({ kind: 'loading' });
    if (lifetimeRef.current.loading) return;
    lifetimeRef.current.loading = true;
    // A module load carries no visit data; one settlement serves only the live visit.
    void import('@/ui/automation/agentRun/workspace/request-composer-lazy/LocalRequestComposer').then(
      ({ LocalRequestComposer }) => {
        lifetimeRef.current.loading = false;
        if (lifetimeRef.current.mounted && visitRef.current) {
          setLoaded({ kind: 'ready', Body: LocalRequestComposer });
        }
      },
      () => {
        lifetimeRef.current.loading = false;
        if (lifetimeRef.current.mounted && visitRef.current) setLoaded({ kind: 'failed' });
      },
    );
  };

  const useRequest = (next: string): boolean => {
    const current = visitRef.current;
    const latest = latestRef.current;
    if (!current || !lifetimeRef.current.mounted || current.retired) return false;
    const retired = { ...current, retired: true };
    visitRef.current = retired;
    if (latest.readOnly || latest.goal !== current.goal || latest.source !== current.source ||
      !current.owner.isCurrent() || !current.owner.replace(next)) {
      setVisit(retired);
      return false;
    }
    close();
    latest.onInserted?.();
    return true;
  };

  return { visit, loaded, open, close, useRequest };
}
