import { useEffect, useRef, useState } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CollectionSourceRegistry, CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { CollectionLearningDraftLifecycle, OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import { captureCollectionLearningDraftLifecycle, issueCollectionLearningSourceRequest } from '@/lib/automation/generalImage/collection/collectionLearningHandoff';
import { collectionLearningCriteria } from './collectionLearningDraft';
import { COLLECTION_LEARNING_COPY as COPY } from './collectionLearningCopy';

export type CollectionLearningReady = Extract<OpenCollectionLearningSourceResult, { status: 'ready' }>;
/** Parking does not revoke the settled checked source; draft replacement and close do. */
export function useCollectionLearning(input: Readonly<{
  projectId: string; goal: string; criteria: string; registry: CollectionSourceRegistry;
  census: readonly CollectionCensusEntry[]; inactive: boolean; unsubmitted: boolean;
  actions?: CanvasActions | null; onDevelopMethod?: (seed: CollectionLearningReady, pairingAddress: string) => void;
  pairingAddress: string; onNotice: (text: string) => void;
}>) {
  const latest = useRef(input); latest.current = input;
  const lifecycle = useRef<CollectionLearningDraftLifecycle | null>(null);
  const generation = useRef(0); const mounted = useRef(true);
  const opening = useRef<AbortController | null>(null);
  const settled = useRef(false);
  const [isOpening, setOpening] = useState(false);
  const [selected, setSelected] = useState('');
  function invalidate() { generation.current += 1; opening.current?.abort(); opening.current = null; setOpening(false); }
  useEffect(() => { generation.current += 1; opening.current?.abort(); opening.current = null; setOpening(false); }, [input.projectId, input.goal, input.criteria]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current += 1; opening.current?.abort(); }; }, []);
  useEffect(() => { if (input.inactive && !settled.current) { opening.current?.abort(); setOpening(false); } }, [input.inactive]);
  async function beginSources(): Promise<CollectionLearningDraftLifecycle | null> {
    if (latest.current.inactive || !latest.current.unsubmitted) return null;
    invalidate(); setSelected(''); lifecycle.current = null;
    const revision = generation.current; const project = latest.current.projectId;
    const captured = await captureCollectionLearningDraftLifecycle(project);
    if (!mounted.current || latest.current.inactive || project !== latest.current.projectId || revision !== generation.current) return null;
    lifecycle.current = captured; return captured;
  }
  async function develop() {
    const draft = latest.current; const entry = draft.census.find(item => item.memberId === selected);
    const criteria = collectionLearningCriteria(draft.goal, draft.criteria);
    if (draft.inactive || !draft.unsubmitted || isOpening || !entry || entry.status !== 'ready' || !criteria || !lifecycle.current || !draft.actions?.openGeneralImageCollectionLearningSource || !draft.onDevelopMethod) return;
    invalidate(); settled.current = false; const revision = generation.current; const signal = new AbortController(); opening.current = signal; setOpening(true);
    const isCurrent = () => mounted.current && !signal.signal.aborted && generation.current === revision && latest.current.projectId === draft.projectId && latest.current.unsubmitted && latest.current.registry === draft.registry && latest.current.goal === draft.goal && latest.current.criteria === draft.criteria;
    try {
      const request = await issueCollectionLearningSourceRequest({ lifecycle: lifecycle.current, registry: draft.registry, entry, draftGeneration: revision, goal: draft.goal.trim(), criteria, isCurrent });
      if (!isCurrent() || latest.current.inactive) return;
      if (!request) throw new Error('source-unavailable');
      const result = await draft.actions.openGeneralImageCollectionLearningSource(request, signal.signal);
      if (!isCurrent() || latest.current.inactive) return;
      if (result.status === 'ready') { settled.current = true; draft.onDevelopMethod(result, draft.pairingAddress); }
      else draft.onNotice(result.status === 'opened-without-capture' ? COPY.opened : COPY.failed);
    } catch { if (isCurrent() && !latest.current.inactive) draft.onNotice(COPY.failed); }
    finally { if (mounted.current && opening.current === signal) setOpening(false); }
  }
  return { lifecycle, beginSources, selected, setSelected, develop, isOpening, invalidate, cancel: () => { if (latest.current.inactive) return; invalidate(); if (!latest.current.inactive) input.onNotice(COPY.cancelled); } };
}
