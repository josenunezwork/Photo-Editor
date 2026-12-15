import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import type { Document } from '@/model/Document';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { openAskSetProjectPhoto } from './askSetProject';
import { initialAskSetScope } from './askSetProjectScope';
import type { SnapshotFidelity } from '@/lib/library/types';
import { useEffect, useId, useRef, useState } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select } from '@/ui/primitives/Select';
import { Switch } from '@/ui/primitives/Switch';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { HistoryState } from '@/state/history';
import { commandPublishedForDocument, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { deferProjectPhotoKeepHistory } from '@/state/projectPhotoKeepHistory';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import { applyAskSet, reconcileAskSetSelection, type AskSetMode, type AskSetOutcome, type AskSetTarget, type KeptAskLook } from './askSetLook';
import { saveAskSetRecipe } from './askSetRecipe';

/** Shown on a photo with no preview: it is never ticked, counted or run. */
export const ASK_SET_LEFT_OUT = 'Preview failed, so this photo is left out.';

/** What a preview tab held when the sheet opened it: closing is allowed only while it still holds exactly this. */
export interface AskSetOpenedTab {
  readonly document: Document;
  readonly history: HistoryState | undefined;
}

/** How long an unmounted sheet keeps retrying closes another tab operation refused as busy. */
export const ASK_SET_CLOSE_RETRY_WINDOW_MS = 10_000;
const ASK_SET_CLOSE_RETRY_PAUSE_MS = 100;

/** The document and History a tab holds now (the live editor for the active tab), or null when it is gone. */
export function askSetTabSession(tabId: string): AskSetOpenedTab | null {
  const tabs = useDocumentTabsStore.getState();
  const tab = tabs.tabs.find(item => item.id === tabId);
  if (!tab) return null;
  if (tabId === tabs.activeTabId) {
    const editor = useEditorStore.getState();
    return editor.document ? { document: editor.document, history: editor.history } : null;
  }
  return tab.session?.document ? { document: tab.session.document, history: tab.session.history } : null;
}

function sameStack(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}

/** True while the tab holds the opened document and no undo or redo entry was made after opening. */
function stillAsOpened(tabId: string, opened: AskSetOpenedTab) {
  const current = askSetTabSession(tabId);
  if (!current || current.document !== opened.document) return false;
  if (current.history === opened.history) return true;
  if (!current.history || !opened.history) return false;
  return sameStack(current.history.undoStack, opened.history.undoStack) && sameStack(current.history.redoStack, opened.history.redoStack);
}

/** Resolves once no tab operation is published as busy, then after a short pause, or at the deadline. */
function waitForTabsToSettle(deadline: number) {
  return new Promise<void>(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = () => {};
    const pause = () => {
      unsubscribe();
      clearTimeout(timer);
      timer = setTimeout(resolve, Math.max(0, Math.min(ASK_SET_CLOSE_RETRY_PAUSE_MS, deadline - Date.now())));
    };
    if (!useDocumentTabsStore.getState().busy) { pause(); return; }
    unsubscribe = useDocumentTabsStore.subscribe(state => { if (!state.busy) pause(); });
    timer = setTimeout(() => { unsubscribe(); resolve(); }, Math.max(0, deadline - Date.now()));
  });
}

/**
 * Closes the preview tabs the sheet itself opened, one at a time (closes refuse while another is in flight).
 * A tab is skipped when it is gone or no longer holds exactly what the sheet opened (kept, edited, or edited and
 * undone). A close refused as busy is retried once the other tab operation settles, for a bounded time; the
 * check above runs again before every attempt.
 */
export async function closeAskSetPreviewTabs(opened: ReadonlyMap<string, AskSetOpenedTab>, actions: CanvasActions) {
  const deadline = Date.now() + ASK_SET_CLOSE_RETRY_WINDOW_MS;
  for (const [tabId, openedTab] of opened) {
    for (;;) {
      if (!stillAsOpened(tabId, openedTab)) break;
      let busy = false as boolean;
      try {
        await actions.closeDocumentTab(tabId, observation => {
          if (observation.phase === 'settled') busy = observation.outcome.disposition === 'refused' && observation.outcome.code === 'busy';
        });
      } catch { break; /* A tab that refuses to close stays open for the person. */ }
      if (!busy || Date.now() >= deadline) break;
      await waitForTabsToSettle(deadline);
    }
  }
}

/** Ask's composer when it is on screen and can take focus; the sheet hands focus back to it on close. */
export function askComposerForFocus(): HTMLElement | null {
  const composer = globalThis.document.querySelector<HTMLElement>('textarea[data-ask-composer="true"]');
  return composer?.isConnected && !composer.matches(':disabled') && !composer.closest('[hidden], [inert]') ? composer : null;
}

/**
 * After the preview tab closes settle (they switch tabs and re-render Ask, which can unmount what the Dialog
 * restored), focus the composer, but only when focus fell on the floor: the same unclaimed rule as the Dialog restore.
 */
function returnFocusToComposerIfUnclaimed() {
  globalThis.requestAnimationFrame(() => {
    const active = globalThis.document.activeElement;
    const claimed = active instanceof HTMLElement && active.isConnected
      && active !== globalThis.document.body && active !== globalThis.document.documentElement
      && active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]') === null;
    if (!claimed) askComposerForFocus()?.focus();
  });
}

export interface AskSetSheetProps {
  readonly look: KeptAskLook;
  readonly actions: CanvasActions;
  readonly onClose: () => void;
}

export function AskSetSheet({ look, actions, onClose }: AskSetSheetProps) {
  const [projectId] = useState(() => getProjectDocumentLink(look.sourceDocumentId)?.projectId ?? useLibraryStore.getState().hubProjectId);
  const project = useLibraryStore(state => state.projects.find(item => item.id === projectId));
  const [scope, setScope] = useState(() => initialAskSetScope(project, projectId ? projectPhotoSelection(projectId) : [], getProjectDocumentLink(look.sourceDocumentId)?.refId));
  const [fidelity, setFidelity] = useState<SnapshotFidelity>('editable');
  const [targets, setTargets] = useState<readonly AskSetTarget[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<AskSetMode>('same');
  const [preparing, setPreparing] = useState(true);
  const [preparedKey, setPreparedKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [processing, setProcessing] = useState<{ index: number; name: string } | null>(null);
  // Stop was pressed: the photo in hand still finishes. `name` is captured at the press, before the run marks the rest.
  const [stopping, setStopping] = useState<{ name?: string } | null>(null);
  const [stopped, setStopped] = useState(false);
  const [outcomes, setOutcomes] = useState<readonly AskSetOutcome[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const preparationKey = `${scope}:${mode}:${refresh}`;
  const ready = !preparing && preparedKey === preparationKey;
  const [adding, setAdding] = useState(false);
  const [fileFailures, setFileFailures] = useState<readonly string[]>([]);
  const [recipeName, setRecipeName] = useState(look.name);
  const [savedRecipeId, setSavedRecipeId] = useState<string | null>(null);
  const [recipeMessage, setRecipeMessage] = useState<string | null>(null);
  const leftOutId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const run = useRef<AbortController | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const busyRef = useRef(false);
  const knownTargets = useRef<ReadonlySet<string>>(new Set());
  // Preview tabs this sheet opened (tab id -> the document and History it opened with); a tab already open before stays out.
  const openedBySheet = useRef(new Map<string, AskSetOpenedTab>());
  // Every preparation and run this sheet started. An aborted one still finishes the photo in hand, then switches back to
  // the starting tab; closing before that is refused (the photo is held) or leaves the person on another tab.
  const work = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => () => {
    run.current?.abort();
    const opened = openedBySheet.current;
    openedBySheet.current = new Map();
    void work.current.then(async () => {
      if (!opened.size) return;
      await closeAskSetPreviewTabs(opened, actionsRef.current);
      returnFocusToComposerIfUnclaimed();
    });
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    // Held for the whole preparation: a tab that finishes opening after the sheet is gone still joins the tabs to close.
    const openedTabs = openedBySheet.current;
    setPreparing(true); setOutcomes(null);
    const tabs = useDocumentTabsStore.getState();
    const live = useEditorStore.getState().document;
    const projectSnapshot = useLibraryStore.getState().projects.find(item => item.id === projectId);
    const selectedIds = new Set(projectId ? projectPhotoSelection(projectId) : []);
    const documents = scope === 'tabs' ? tabs.tabs.flatMap(tab => {
      const document = tab.id === tabs.activeTabId ? live : tab.session?.document;
      return document && document.id !== look.sourceDocumentId ? [{ id: tab.id, name: tab.title, document }] : [];
    }) : [];
    const sourceRefId = getProjectDocumentLink(look.sourceDocumentId)?.refId;
    const refs = scope !== 'tabs' ? projectSnapshot?.documents.filter(ref => ref.id !== sourceRefId && (scope === 'project' || selectedIds.has(ref.id))) ?? [] : [];
    setTargets([]);
    const preparation = (async () => {
      const prepared: AskSetTarget[] = [];
      try {
        try { await actionsRef.current.prepareAskSetPaging?.(); } catch { /* Native tab admission reports unavailable paging per photo. */ }
        const entries: Array<{ id: string; name: string; document?: Document; projectRefId?: string }> = scope === 'tabs' ? documents : refs.map(ref => ({ id: ref.id, name: ref.title }));
        for (const entry of entries) {
          if (abort.signal.aborted) return;
          let target: AskSetTarget;
          try {
            const tabsBefore = new Set(useDocumentTabsStore.getState().tabs.map(tab => tab.id));
            const item = entry.document ? { ...entry, document: entry.document } : await openAskSetProjectPhoto(projectSnapshot!, entry.id, actionsRef.current);
            if (!entry.document && !tabsBefore.has(item.id)) {
              openedTabs.set(item.id, { document: item.document, history: askSetTabSession(item.id)?.history });
            }
            if (abort.signal.aborted) return;
            const briefRules = mapProjectBriefRules(projectSnapshot?.brief);
            if (briefRules.protectLabelColours || briefRules.protectWhiteBackground) throw new Error(briefRules.protectLabelColours ? ASK_PROJECT_COPY.briefBlocked : ASK_PROJECT_COPY.whiteBlocked);
            const preview = await actionsRef.current.previewAskSetLook?.(item.document, look, mode);
            target = { id: item.id, name: item.name, ...(item.projectRefId ? { projectRefId: item.projectRefId } : {}), preview: preview ?? null, ...(preview ? {} : { reason: COPY.previewFailed }) };
          } catch (error) {
            const message = error instanceof Error ? error.message : '';
            const reason = [ASK_PROJECT_COPY.briefBlocked, ASK_PROJECT_COPY.whiteBlocked, COPY.loadFailed].includes(message) ? message : COPY.previewFailed;
            target = { id: entry.id, name: entry.name, preview: null, reason };
          }
          if (abort.signal.aborted) return;
          prepared.push(target); setTargets([...prepared]);
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
        // Only previewed photos can be kept, so only they are ticked or remembered as seen.
        const ids = prepared.filter(item => item.preview).map(item => item.id);
        const known = knownTargets.current;
        knownTargets.current = new Set(ids);
        setSelected(current => reconcileAskSetSelection(ids, known, current));
      } finally {
        if (scope !== 'tabs' && tabs.activeTabId && useDocumentTabsStore.getState().tabs.some(tab => tab.id === tabs.activeTabId)) {
          try { await actionsRef.current.switchDocumentTab(tabs.activeTabId); } catch { /* Opened previews remain available in their tabs. */ }
        }
        if (!abort.signal.aborted) { setPreparedKey(`${scope}:${mode}:${refresh}`); setPreparing(false); }
      }
    })();
    work.current = Promise.allSettled([work.current, preparation]);
    return () => abort.abort();
  }, [look, mode, refresh, scope, projectId]);

  const apply = async () => {
    if (busyRef.current || !ready || adding || outcomes) return;
    busyRef.current = true; setRunning(true); setStopped(false);
    const controller = new AbortController();
    run.current = controller;
    const sourceTab = useDocumentTabsStore.getState().activeTabId;
    try {
      const result = await applyAskSet(look, keepTargets, controller.signal, {
        switchTo: async id => {
          if (!useDocumentTabsStore.getState().tabs.some(tab => tab.id === id)) throw new Error(COPY.missing);
          await actionsRef.current.switchDocumentTab(id);
          if (useDocumentTabsStore.getState().activeTabId !== id) throw new Error(COPY.loadFailed);
        },
        current: () => useEditorStore.getState().document,
        commit: (name, before, after) => {
          const liveRules = mapProjectBriefRules(useLibraryStore.getState().projects.find(item => item.id === projectId)?.brief);
          if (liveRules.protectLabelColours || liveRules.protectWhiteBackground) return false;
          return !!useEditorStore.getState().commitDocumentChange(name, before, after);
        },
        commitProject: async (target, name, before, after) => {
          const project = useLibraryStore.getState().projects.find(item => item.id === projectId);
          const ref = project?.documents.find(item => item.id === target.projectRefId);
          if (!projectId || !ref) throw new Error(COPY.saveFailed);
          const rules = mapProjectBriefRules(project?.brief);
          if (rules.protectLabelColours || rules.protectWhiteBackground) throw new Error(COPY.publicationFailed);
          const editor = useEditorStore.getState();
          if (editor.document !== before || hasPendingRasterCommit()) throw new Error(COPY.changed);
          const token = editor.acquireDocumentIsolation(before.id);
          const tentative = deferProjectPhotoKeepHistory(token);
          let expected = before;
          try {
            editor.commitCompletedDocumentResourceCommand(name, before, after, () => undefined, () => undefined, undefined, 0, tentative.options);
            const document = useEditorStore.getState().document;
            const command = document && commandPublishedForDocument(document);
            if (!document || !command || document.layers !== after.layers) throw new Error(COPY.publicationFailed);
            try {
              await saveProjectEdit(projectId, ref, document, actionsRef.current, fidelity, { assertMaySave: () => !controller.signal.aborted });
              expected = document;
            } catch (error) {
              tentative.rollback(command);
              throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.keep, document.width * document.height * 4) ?? error;
            }
          } finally {
            editor.releaseDocumentIsolation(token, () => useEditorStore.getState().document === expected
              && (expected !== before || useEditorStore.getState().history === editor.history), tentative.finish);
          }
        },
        onStart: (index, target) => setProcessing({ index, name: target.name }),
        onProgress: setOutcomes,
      });
      setOutcomes(result);
    } finally {
      try {
        if (sourceTab && useDocumentTabsStore.getState().tabs.some(tab => tab.id === sourceTab)) await actionsRef.current.switchDocumentTab(sourceTab);
      } catch { /* Applied documents remain reviewable if the original tab cannot be restored. */ }
      run.current = null; busyRef.current = false; setRunning(false); setStopping(null);
    }
  };
  const stop = () => {
    if (stopping || !run.current) return;
    setStopping({ name: processing?.name }); setStopped(true);
    run.current.abort();
  };
  const add = async (files: readonly File[]) => {
    if (busyRef.current) return;
    busyRef.current = true; setAdding(true);
    const failed: string[] = [];
    try {
      for (const file of files) {
        const before = useEditorStore.getState().document;
        try {
          const opened = await actionsRef.current.openImageFile(file);
          if (opened === false || useEditorStore.getState().document === before) failed.push(file.name);
        } catch { failed.push(file.name); }
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      setFileFailures(current => [...current, ...failed]); setScope('tabs'); setRefresh(value => value + 1);
    } finally { busyRef.current = false; setAdding(false); }
  };
  // One set drives the button count, the run and the progress denominator.
  const keepTargets = targets.filter(item => selected.has(item.id) && item.preview);
  const previewCount = keepTargets.length;
  const applied = outcomes?.filter(item => item.applied).length ?? 0;
  const skipped = outcomes?.filter(item => !item.applied) ?? [];
  const saved = outcomes?.filter(item => item.saved).length ?? 0;
  const storageRefusals = outcomes?.filter(item => item.storageFull) ?? [];
  const notStarted = outcomes?.filter(item => item.reason === COPY.stopped).length ?? 0;
  // Photos the Stop never reached are counted in the summary, not listed one by one.
  const failures = outcomes?.filter(item => item.reason && !item.storageFull && item.reason !== COPY.stopped) ?? [];
  const summary = stopped ? scope === 'tabs' ? COPY.stoppedSummary(applied, notStarted) : COPY.stoppedSavedSummary(saved, applied, notStarted)
    : scope === 'tabs' ? COPY.summary(applied, skipped.length) : COPY.savedSummary(saved, applied, skipped.length);
  return <Dialog open title={COPY.title} description={COPY.description} returnFocusFallback={askComposerForFocus} onOpenChange={open => { if (!open && !busyRef.current) onClose(); }} dismissable={!running && !adding && !preparing}
    surfaceWidthClass="w-[min(640px,calc(100vw-24px))]" footer={<>
      <p role="status" className="mr-auto text-[12px] text-secondary">{running ? stopping ? COPY.stoppingAfter(stopping.name) : COPY.progress(processing?.index ?? 0, previewCount, processing?.name)
        : outcomes ? summary : !ready ? COPY.preparing : COPY.reviewCount(previewCount, targets.length)}</p>
      {/* One footer slot without keys: Keep N, Stop and Done reuse one button element, so focus stays put as it swaps. */}
      {running ? <button className={`${ASK_CONTROL_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} aria-disabled={stopping ? true : undefined}
          onClick={stop}>{stopping ? COPY.stopping : COPY.stop}</button>
        : outcomes ? <button className={ASK_CONTROL_CLASS} onClick={onClose}>{COPY.close}</button>
        : <button className={`${ASK_PRIMARY_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-ask-action`} disabled={!ready || !previewCount} aria-disabled={adding || undefined}
          onClick={() => { if (!adding) work.current = Promise.allSettled([work.current, apply()]); }}>{COPY.keepCount(previewCount)}</button>}
    </>}>
    <div className="grid gap-4" data-ask-set-sheet="true">
      <p className="text-[13px] text-primary">{COPY.lookLabel}: {look.name}</p>
      {!running && storageRefusals.length > 0 ? <div className="grid gap-2">
        <ul role="status" className="text-[12px] text-primary">
          {storageRefusals.map(item => <li key={item.id}>{item.name}: {item.reason}</li>)}
        </ul>
        <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} onClick={() => {
          onClose();
          openProjectsForStorage();
        }}>{OPEN_PROJECTS_FOR_STORAGE}</button>
      </div> : null}
      <div className="grid gap-1 text-[13px]">{COPY.targets}
        <Select className="[@media(pointer:coarse)]:min-h-11" label={COPY.targets} value={scope} disabled={running || adding || preparing || !!outcomes} onChange={value => setScope(value as typeof scope)}
          options={[{ value: 'tabs', label: COPY.tabs }, { value: 'project', label: COPY.project, disabled: !project },
            { value: 'selection', label: COPY.selection, disabled: !project || !projectPhotoSelection(project.id).length }]} />
      </div>
      {scope !== 'tabs' ? <>
        <p className="text-[12px] text-secondary">{COPY.projectMeaning}</p>
        <div className="grid gap-1 text-[12px]">{COPY.fidelity}
          <Select className="[@media(pointer:coarse)]:min-h-11" label={COPY.fidelity} value={fidelity} disabled={running || !!outcomes} onChange={value => setFidelity(value as SnapshotFidelity)}
            options={[{ value: 'editable', label: COPY.editable }, { value: 'flattened', label: COPY.rendered }]} />
        </div>
        {fidelity === 'flattened' ? <p className="text-[12px] text-secondary">{COPY.renderedMeaning}</p> : null}
      </> : null}
      <Switch label={COPY.match} checked={mode === 'match'} disabled={running || adding || preparing || !!outcomes} onChange={event => setMode(event.target.checked ? 'match' : 'same')} rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" />
      <p className="text-[12px] text-secondary">{mode === 'same' ? `${COPY.same}: ${COPY.sameMeaning}` : COPY.matchMeaning}</p>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {targets.map((target, index) => <div key={target.id} className="grid min-w-0 content-start gap-1 text-[12px]">
          <Checkbox
            aria-label={target.name}
            aria-describedby={target.preview ? undefined : `${leftOutId}-${index}`}
            checked={!!target.preview && selected.has(target.id)}
            disabled={!target.preview || running || adding || preparing || !!outcomes}
            className="min-w-0"
            rowClassName="relative !grid w-full min-w-0 items-start gap-1 [&_input]:absolute [&_input]:left-1.5 [&_input]:top-1.5 [&_input]:z-10"
            label={<>
              <span className="block aspect-square overflow-hidden rounded border border-border bg-canvas">
                {target.preview ? <img alt="" src={target.preview.url} className="h-full w-full object-contain" /> : null}
              </span>
              <span className="mt-1 block break-words [overflow-wrap:anywhere]" title={target.name}>{target.name}</span>
            </>}
            onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(target.id); else next.delete(target.id); return next; })}
          />
          {target.reason ? <span className="text-secondary">{target.reason}</span> : null}
          {target.preview ? null : <span id={`${leftOutId}-${index}`} className="text-secondary">{ASK_SET_LEFT_OUT}</span>}
        </div>)}
      </div>
      {!targets.length ? <p className="text-[12px] text-secondary">{COPY.empty}</p> : null}
      <input hidden ref={picker} type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; void add(files); }} />
      <button type="button" className={`${ASK_CONTROL_CLASS} w-fit aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} disabled={!!outcomes} aria-disabled={running || adding || preparing || undefined}
        onClick={() => { if (!running && !adding && !preparing) picker.current?.click(); }}>{COPY.add}</button>
      {fileFailures.map((name, index) => <p key={`${name}-${index}`} className="text-[12px] text-secondary">{name}: {COPY.capacity}</p>)}
      {!running && failures.length > 0 ? <ul className="text-[12px] text-secondary">{failures.map(item => <li key={item.id}>{item.name}: {item.reason}</li>)}</ul> : null}
      <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <label className="grid gap-1 text-[12px]">{COPY.recipeName}<input value={recipeName} maxLength={120} className="rounded border border-border bg-input px-2 py-1" onChange={event => { setRecipeName(event.target.value); setRecipeMessage(null); setSavedRecipeId(null); }} /></label>
        <button type="button" disabled={!recipeName.trim()} aria-disabled={running || adding || recipeMessage === COPY.recipeSaved || undefined} className={`${ASK_CONTROL_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
          onClick={() => { if (running || adding || recipeMessage === COPY.recipeSaved) return; try { const recipe = saveAskSetRecipe(look, recipeName); setSavedRecipeId(recipe?.id ?? null); setRecipeMessage(recipe ? COPY.recipeSaved : COPY.recipeFailed); } catch { setRecipeMessage(COPY.recipeFailed); } }}>{COPY.recipe}</button>
      </div>
      <p className="text-[12px] text-secondary">{COPY.recipeMeaning}</p>
      {savedRecipeId ? <label className="grid gap-1 text-[12px]">{COPY.recipeId}<input readOnly value={savedRecipeId} onFocus={event => event.currentTarget.select()} className="w-full rounded border border-border bg-input px-2 py-1" /></label> : null}
      {recipeMessage ? <p role="status" className="text-[12px] text-secondary">{recipeMessage}</p> : null}
    </div>
  </Dialog>;
}
