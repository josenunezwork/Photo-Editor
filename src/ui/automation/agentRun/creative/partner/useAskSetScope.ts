/**
 * The Ask set's scope: its one binding and its one watcher, both decided by the pure rule (`scope/askSetScope`) over
 * the facts `scope/askScopeFacts` reads. `useAskSetController` calls `useAskSetBinding` where its refs are declared
 * and `useAskSetScopeWatcher` where its scope effect was; `AskSetRuntime` only hides the review on `outOfScope`.
 * Nothing here decides a cell itself: a change to when a set closes is a change to the rule module and its table.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { readAskScopeFacts, useAskScopeFacts } from './scope/askScopeFacts';
import { askActiveScope, askSetLeftBehind, judgeAskSet, type AskActiveScope, type AskScopeFacts, type AskSetBinding, type AskSetCloseReason, type AskSetReader, type AskSetSettledPlace } from './scope/askSetScope';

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
function withSetWork(
  store: AskScopeFacts,
  ownWork: boolean,
  settled: AskScopeFacts['settled'],
  viewWork?: boolean,
  setSettledAt?: AskSetSettledPlace | null,
): AskScopeFacts {
  const facts: AskScopeFacts = {
    ...store,
    transient: store.transient || ownWork,
    settled,
    ...(setSettledAt !== undefined ? { setSettledAt } : {}),
  };
  return viewWork === undefined ? facts : { ...facts, runtimeTransient: store.transient || viewWork };
}

/** Tracks where a settled set finished: on the project page (`hub`), or beside the open photo it settled on. */
function nextSettledPlace(
  settled: boolean | undefined,
  facts: AskScopeFacts,
  previous: AskSetSettledPlace | null,
): AskSetSettledPlace | null {
  if (!settled) return null;
  if (facts.transient) return previous;
  if (facts.hubOpen && facts.hubPageProjectId !== null) return { kind: 'hub' };
  if (previous !== null) return previous;
  if (!facts.hubOpen && facts.shown.kind === 'photo') return { kind: 'photo', documentId: facts.shown.documentId };
  return { kind: 'hub' };
}

export interface AskSetScopeBinding {
  /** The live set's binding; null while no set is bound. Written by `runPreparation`, Stop and retire only. */
  readonly bindingRef: MutableRefObject<AskSetBinding | null>;
  /** The place last seen while Ask's own work did not hold the editor; the rule reads it while that work does. */
  readonly settledRef: MutableRefObject<AskScopeFacts['settled']>;
  readonly ownWorkDepthRef: { readonly current: number };
  /** Called, at once, each time Ask's own work lets go of the editor; the watcher puts its judge here. */
  readonly ownWorkEndedRef: MutableRefObject<(() => void) | null>;
  readonly boundProjectId: () => string | null;
  /** Whether the bound set stays where the person is now, asked by `reader`. False with nothing bound. */
  readonly boundSetStays: (reader: Exclude<AskSetReader, 'live'>) => boolean;
  /** Written by the watcher: the live set may wait while the person looks at another project or photo. */
  readonly mayWaitRef: MutableRefObject<boolean>;
  /** The set waits: it goes on by itself, is drawn nowhere and hears no words until the person is back in its project. */
  readonly waitsElsewhere: () => boolean;
  /** Records the place a set was bound in, as the facts its first read starts from. */
  readonly settleAt: (facts: AskScopeFacts) => void;
}

/**
 * Calls `ended` each time the controller's own-work depth falls back to 0, inside the write, before the work that
 * let go takes its next step. The depth is a ref the controller writes directly, so no render follows; without this,
 * a move the person made while the work held the editor (kept for its duration) would not be judged until some other
 * fact changed, and the work could send another photo first. Set-up turns `current` into an accessor over the same
 * value; cleanup puts the plain value back.
 */
function watchOwnWorkEnd(depthRef: { readonly current: number }, ended: () => void): () => void {
  let depth = depthRef.current;
  Object.defineProperty(depthRef, 'current', {
    configurable: true, enumerable: true,
    get: () => depth,
    set: (next: number) => { const held = depth > 0; depth = next; if (held && next <= 0) ended(); },
  });
  return () => { Object.defineProperty(depthRef, 'current', { configurable: true, enumerable: true, writable: true, value: depth }); };
}

export function useAskSetBinding(ownWorkDepthRef: { readonly current: number }): AskSetScopeBinding {
  const ownWorkEndedRef = useRef<(() => void) | null>(null);
  useEffect(() => watchOwnWorkEnd(ownWorkDepthRef, () => { ownWorkEndedRef.current?.(); }), [ownWorkDepthRef]);
  const bindingRef = useRef<AskSetBinding | null>(null);
  const settledRef = useRef<AskScopeFacts['settled']>(null);
  const boundProjectId = useCallback(() => {
    const binding = bindingRef.current;
    return binding?.kind === 'project' ? binding.projectId : null;
  }, []);
  const mayWaitRef = useRef(false);
  const judgeNow = useCallback((reader: Exclude<AskSetReader, 'live'>) => {
    const binding = bindingRef.current;
    if (binding === null) return null;
    const facts = withSetWork(readAskScopeFacts(), ownWorkDepthRef.current > 0, settledRef.current);
    if (!facts.transient) settledRef.current = placeOf(facts);
    return judgeAskSet(binding, facts, reader);
  }, [ownWorkDepthRef]);
  // A Keep under way goes on while another project's page shows, as it does on Start: it needs the editor, not the page.
  const boundSetStays = useCallback((reader: Exclude<AskSetReader, 'live'>) => {
    const verdict = judgeNow(reader);
    return verdict?.action === 'keep' || verdict?.action === 'close' && verdict.reason === 'other-project-page' && mayWaitRef.current;
  }, [judgeNow]);
  const waitsElsewhere = useCallback(() => {
    if (!mayWaitRef.current) return false;
    const verdict = judgeNow('action');
    return verdict !== null && askSetLeftBehind(verdict);
  }, [judgeNow]);
  const settleAt = useCallback((facts: AskScopeFacts) => { settledRef.current = placeOf(facts); }, []);
  return useMemo(() => ({ bindingRef, settledRef, ownWorkDepthRef, ownWorkEndedRef, mayWaitRef, boundProjectId, boundSetStays, waitsElsewhere, settleAt }),
    [boundProjectId, boundSetStays, ownWorkDepthRef, settleAt, waitsElsewhere]);
}

/**
 * The one scope watcher. A bound project set is judged on every change of the facts, of its review's busy work, of
 * whether its review has shown, and when Ask's own work lets go of the editor; a tabs set once its review has shown.
 * A set that does not stay is retired, or waits for the person when it may. With no set live, it relabels what Ask is about. `outOfScope` is the same verdict in render, so the review is never
 * drawn for a set the watcher is about to retire.
 */
export function useAskSetScopeWatcher(scope: AskSetScopeBinding, options: {
  readonly open: boolean;
  readonly intent: object | null;
  /** The review's own busy work: Keep All, a 100% view loading, a busy photo. */
  readonly viewWork: boolean;
  /** Every draft was kept and nothing unresolved remains; leaving the project page or photo for another photo retires the set. */
  readonly settled?: boolean;
  /** Nothing in the set needs the person's eye while it works (no image engine), so it may wait for them. */
  readonly mayWait: boolean;
  readonly retire: (reason?: AskSetCloseReason) => void;
  readonly scopeRef: MutableRefObject<AskActiveScope>;
  readonly setScope: (scope: AskActiveScope) => void;
}): { readonly outOfScope: boolean } {
  const { bindingRef, settledRef, ownWorkDepthRef, ownWorkEndedRef, mayWaitRef } = scope;
  const { open, intent, viewWork, settled, mayWait, retire, scopeRef, setScope } = options;
  const settledAtRef = useRef<AskSetSettledPlace | null>(null);
  const storeFacts = useAskScopeFacts();
  const reviewShown = open || intent !== null;
  const readerFor = (binding: AskSetBinding): AskSetReader => (binding.kind === 'project' && !reviewShown ? 'unshown' : 'live');
  const renderBinding = bindingRef.current;
  const baseRenderFacts = withSetWork(storeFacts, ownWorkDepthRef.current > 0, settledRef.current, viewWork);
  const renderSettledAt = nextSettledPlace(settled, baseRenderFacts, settledAtRef.current);
  const renderFacts = withSetWork(storeFacts, ownWorkDepthRef.current > 0, settledRef.current, viewWork, renderSettledAt);
  const outOfScope = renderBinding === null || judgeAskSet(renderBinding, renderFacts, readerFor(renderBinding)).action === 'close';
  useLayoutEffect(() => {
    mayWaitRef.current = mayWait && !settled;
    const judge = (store: AskScopeFacts) => {
      let facts = withSetWork(store, ownWorkDepthRef.current > 0, settledRef.current, viewWork);
      if (!facts.transient) {
        settledRef.current = placeOf(facts);
        facts = { ...facts, settled: settledRef.current };
      }
      const binding = bindingRef.current;
      const shown = open || intent !== null;
      if (binding !== null && (binding.kind === 'project' || shown)) {
        const nextPlace = nextSettledPlace(settled, facts, settledAtRef.current);
        settledAtRef.current = nextPlace;
        facts = { ...facts, setSettledAt: nextPlace };
        const verdict = judgeAskSet(binding, facts, binding.kind === 'project' && !shown ? 'unshown' : 'live');
        if (verdict.action === 'close' && !(mayWaitRef.current && askSetLeftBehind(verdict))) {
          settledAtRef.current = null;
          retire(verdict.reason);
        }
      } else {
        settledAtRef.current = null;
        if (!shown && !facts.transient) {
          const idleScope = askActiveScope(facts, null);
          if (scopeRef.current !== idleScope) {
            scopeRef.current = idleScope;
            setScope(idleScope);
          }
        }
      }
    };
    judge(storeFacts);
    // Ask's own work letting go of the editor changes no store fact: judge again then, on the stores as they are.
    ownWorkEndedRef.current = () => { judge(readAskScopeFacts()); };
    return () => { ownWorkEndedRef.current = null; };
  }, [bindingRef, intent, open, ownWorkDepthRef, ownWorkEndedRef, mayWait, mayWaitRef, retire, scopeRef, setScope, settled, settledRef, storeFacts, viewWork]);
  return { outOfScope };
}
