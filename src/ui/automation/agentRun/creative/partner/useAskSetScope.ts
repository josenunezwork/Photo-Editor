/**
 * The Ask set's scope: its one binding and its one watcher, both decided by the pure rule (`scope/askSetScope`) over
 * the facts `scope/askScopeFacts` reads. `useAskSetController` calls `useAskSetBinding` where its refs are declared
 * and `useAskSetScopeWatcher` where its scope effect was; `AskSetRuntime` only hides the review on `outOfScope`.
 * Nothing here decides a cell itself: a change to when a set closes is a change to the rule module and its table.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { readAskScopeFacts, useAskScopeFacts } from './scope/askScopeFacts';
import { askActiveScope, judgeAskSet, type AskActiveScope, type AskScopeFacts, type AskSetBinding, type AskSetReader } from './scope/askSetScope';

type AskSettledPlace = NonNullable<AskScopeFacts['settled']>;

function placeOf(facts: AskScopeFacts): AskSettledPlace {
  return {
    hubOpen: facts.hubOpen,
    hubPageProjectId: facts.hubPageProjectId,
    hubRememberedProjectId: facts.hubRememberedProjectId,
    shown: facts.shown,
    seatedProjectId: facts.seatedProjectId,
  };
}

/** The store facts plus the set's own work: the controller's lease depth always, the review's busy view when given. */
function withSetWork(store: AskScopeFacts, ownWork: boolean, settled: AskScopeFacts['settled'], viewWork?: boolean): AskScopeFacts {
  const facts: AskScopeFacts = { ...store, transient: store.transient || ownWork, settled };
  return viewWork === undefined ? facts : { ...facts, runtimeTransient: store.transient || viewWork };
}

export interface AskSetScopeBinding {
  /** The live set's binding; null while no set is bound. Written by `runPreparation`, Stop and retire only. */
  readonly bindingRef: MutableRefObject<AskSetBinding | null>;
  /** The place last seen while Ask's own work did not hold the editor; the rule reads it while that work does. */
  readonly settledRef: MutableRefObject<AskScopeFacts['settled']>;
  readonly ownWorkDepthRef: { readonly current: number };
  readonly boundProjectId: () => string | null;
  /** Whether the bound set stays where the person is now, asked by `reader`. False with nothing bound. */
  readonly boundSetStays: (reader: Exclude<AskSetReader, 'live'>) => boolean;
  /** Records the place a set was bound in, as the facts its first read starts from. */
  readonly settleAt: (facts: AskScopeFacts) => void;
}

export function useAskSetBinding(ownWorkDepthRef: { readonly current: number }): AskSetScopeBinding {
  const bindingRef = useRef<AskSetBinding | null>(null);
  const settledRef = useRef<AskScopeFacts['settled']>(null);
  const boundProjectId = useCallback(() => {
    const binding = bindingRef.current;
    return binding?.kind === 'project' ? binding.projectId : null;
  }, []);
  const boundSetStays = useCallback((reader: Exclude<AskSetReader, 'live'>) => {
    const binding = bindingRef.current;
    if (binding === null) return false;
    const facts = withSetWork(readAskScopeFacts(), ownWorkDepthRef.current > 0, settledRef.current);
    if (!facts.transient) settledRef.current = placeOf(facts);
    return judgeAskSet(binding, facts, 'as-shipped', reader).action === 'keep';
  }, [ownWorkDepthRef]);
  const settleAt = useCallback((facts: AskScopeFacts) => { settledRef.current = placeOf(facts); }, []);
  return useMemo(() => ({ bindingRef, settledRef, ownWorkDepthRef, boundProjectId, boundSetStays, settleAt }),
    [boundProjectId, boundSetStays, ownWorkDepthRef, settleAt]);
}

/**
 * The one scope watcher. A bound project set is judged on every change of the facts, of its review's busy work and
 * of whether its review has shown; a tabs set once its review has shown. A set that does not stay is retired. With
 * no set live, it relabels what Ask is about. `outOfScope` is the same verdict in render, so the review is never
 * drawn for a set the watcher is about to retire.
 */
export function useAskSetScopeWatcher(scope: AskSetScopeBinding, options: {
  readonly open: boolean;
  readonly intent: object | null;
  /** The review's own busy work: Keep All, a 100% view loading, a busy photo. */
  readonly viewWork: boolean;
  readonly retire: () => void;
  readonly scopeRef: MutableRefObject<AskActiveScope>;
  readonly setScope: (scope: AskActiveScope) => void;
}): { readonly outOfScope: boolean } {
  const { bindingRef, settledRef, ownWorkDepthRef } = scope;
  const { open, intent, viewWork, retire, scopeRef, setScope } = options;
  const storeFacts = useAskScopeFacts();
  const reviewShown = open || intent !== null;
  const readerFor = (binding: AskSetBinding): AskSetReader => (binding.kind === 'project' && !reviewShown ? 'unshown' : 'live');
  const renderBinding = bindingRef.current;
  const outOfScope = renderBinding === null || judgeAskSet(renderBinding,
    withSetWork(storeFacts, ownWorkDepthRef.current > 0, settledRef.current, viewWork), 'as-shipped', readerFor(renderBinding)).action === 'close';
  useLayoutEffect(() => {
    let facts = withSetWork(storeFacts, ownWorkDepthRef.current > 0, settledRef.current, viewWork);
    if (!facts.transient) {
      settledRef.current = placeOf(facts);
      facts = { ...facts, settled: settledRef.current };
    }
    const binding = bindingRef.current;
    const shown = open || intent !== null;
    if (binding !== null && (binding.kind === 'project' || shown)) {
      if (judgeAskSet(binding, facts, 'as-shipped', binding.kind === 'project' && !shown ? 'unshown' : 'live').action === 'close') retire();
    } else if (!shown && !facts.transient) {
      const idleScope = askActiveScope(facts, null);
      if (scopeRef.current !== idleScope) {
        scopeRef.current = idleScope;
        setScope(idleScope);
      }
    }
  }, [bindingRef, intent, open, ownWorkDepthRef, retire, scopeRef, setScope, settledRef, storeFacts, viewWork]);
  return { outOfScope };
}
