import { Sparkles } from '@/ui/icons/startupIcons';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import type { Document } from '@/model/Document';
import { useLibraryStore } from '@/state/libraryStore';
import { readProjectCollectionSaveReceipt } from '@/ui/projects/projectCollectionSaveState';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { unseenLossNotes } from '@/ui/projects/projectDocumentLinkState';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { LAYERS_LEFT_OUT_MESSAGE } from '@/lib/project/layersLeftOut';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { openAskSetProjectPhoto } from './askSetProject';
import { initialAskSetScope } from './askSetProjectScope';
import type { SnapshotFidelity } from '@/lib/library/types';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { Dialog } from '@/ui/primitives/Dialog';
import { Select } from '@/ui/primitives/Select';
import { Switch } from '@/ui/primitives/Switch';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, hasPendingRasterCommit, liveRasterGestureSettled, useEditorStore } from '@/state/editorStore';
import { deferProjectPhotoKeepHistory } from '@/state/projectPhotoKeepHistory';
import { FIELD_CLASS, TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import { applyAskSet, reconcileAskSetSelection, type AskSetMode, type AskSetOutcome, type AskSetTarget, type KeptAskLook } from './askSetLook';
import { createAskSetPreviewTabs } from './askSetPreviewTabs';
import { saveAskSetRecipe } from './askSetRecipe';

/** Fallback shown on a photo with no preview when no specific reason was given: it is never ticked, counted or run. */
export const ASK_SET_LEFT_OUT = 'Preview failed, so this photo is left out.';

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
    if (!claimed) focusUnlessTyping(askComposerForFocus());
  });
}

/** A held Enter presses a button again and again. */
function ignoreHeldEnter(event: KeyboardEvent) {
  if (event.repeat && event.key === 'Enter') event.preventDefault();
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
  const [preparingProgress, setPreparingProgress] = useState<{ key: string; done: number; total: number } | null>(null);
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
  const preparationAbort = useRef<AbortController | null>(null);
  const run = useRef<AbortController | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const busyRef = useRef(false);
  const knownTargets = useRef<ReadonlySet<string>>(new Set());
  const ownedPreviewTabs = useRef(new Map<string, Document>());
  const [previewTabs] = useState(() => createAskSetPreviewTabs(() => actionsRef.current));
  useEffect(() => {
    previewTabs.mount();
    return () => {
      run.current?.abort();
      previewTabs.leave(returnFocusToComposerIfUnclaimed);
    };
  }, [previewTabs]);
  useEffect(() => {
    const abort = new AbortController();
    preparationAbort.current = abort;
    setPreparing(true); setOutcomes(null); setPreparingProgress(null);
    setTargets([]);
    const preparation = (async () => {
      await previewTabs.start();
      if (abort.signal.aborted) return;
      const tabs = useDocumentTabsStore.getState();
      const live = useEditorStore.getState().document;
      const projectSnapshot = useLibraryStore.getState().projects.find(item => item.id === projectId);
      const selectedIds = new Set(projectId ? projectPhotoSelection(projectId) : []);
      const documents = scope === 'tabs' ? tabs.tabs.flatMap(tab => {
        const document = tab.id === tabs.activeTabId ? live : tab.session?.document;
        if (!document || document.id === look.sourceDocumentId) return [];
        if (ownedPreviewTabs.current.get(tab.id) === document) return [];
        return [{ id: tab.id, name: tab.title, document }];
      }) : [];
      const sourceRefId = getProjectDocumentLink(look.sourceDocumentId)?.refId;
      const refs = scope !== 'tabs' ? projectSnapshot?.documents.filter(ref => ref.id !== sourceRefId && (scope === 'project' || selectedIds.has(ref.id))) ?? [] : [];
      const entries: Array<{ id: string; name: string; document?: Document; projectRefId?: string }> = scope === 'tabs' ? documents : refs.map(ref => ({ id: ref.id, name: ref.title }));
      setPreparingProgress({ key: preparationKey, done: 0, total: entries.length });
      const prepared: AskSetTarget[] = [];
      try {
        try { await actionsRef.current.prepareAskSetPaging?.(); } catch { /* Native tab admission reports unavailable paging per photo. */ }
        if (abort.signal.aborted) return;
        for (const entry of entries) {
          if (abort.signal.aborted) return;
          let target: AskSetTarget;
          try {
            let item: { id: string; name: string; document: Document; projectRefId?: string };
            if (entry.document) {
              item = { ...entry, document: entry.document };
            } else {
              const beforeTabs = new Set(useDocumentTabsStore.getState().tabs.map(tab => tab.id));
              item = await previewTabs.open(() => openAskSetProjectPhoto(projectSnapshot!, entry.id, actionsRef.current));
              if (!beforeTabs.has(item.id)) ownedPreviewTabs.current.set(item.id, item.document);
            }
            if (abort.signal.aborted) return;
            const briefRules = mapProjectBriefRules(projectSnapshot?.brief);
            if (briefRules.protectLabelColours || briefRules.protectWhiteBackground) throw new Error(briefRules.protectLabelColours ? ASK_PROJECT_COPY.briefBlocked : ASK_PROJECT_COPY.whiteBlocked);
            const preview = await actionsRef.current.previewAskSetLook?.(item.document, look, mode);
            target = { id: item.id, name: item.name, ...(item.projectRefId ? { projectRefId: item.projectRefId } : {}), preview: preview ?? null, ...(preview ? {} : { reason: COPY.previewFailed }) };
          } catch (error) {
            const message = error instanceof Error ? error.message : '';
            const reason = [ASK_PROJECT_COPY.briefBlocked, ASK_PROJECT_COPY.whiteBlocked, COPY.loadFailed, LAYERS_LEFT_OUT_MESSAGE].includes(message) ? message : COPY.previewFailed;
            target = { id: entry.id, name: entry.name, preview: null, reason };
          }
          if (abort.signal.aborted) return;
          prepared.push(target); setTargets([...prepared]);
          setPreparingProgress({ key: preparationKey, done: prepared.length, total: entries.length });
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
        // Only previewed photos can be kept, so only they are ticked or remembered as seen.
        const ids = prepared.filter(item => item.preview).map(item => item.id);
        const known = knownTargets.current;
        knownTargets.current = new Set(ids);
        setSelected(current => reconcileAskSetSelection(ids, known, current));
      } finally {
        // Once the sheet is gone, leaving it goes back instead, in its turn.
        if (!abort.signal.aborted) await previewTabs.returnHome();
        if (!abort.signal.aborted) { setPreparedKey(preparationKey); setPreparing(false); }
      }
    })();
    previewTabs.trackPreparation(preparation);
    return () => {
      abort.abort();
      if (preparationAbort.current === abort) preparationAbort.current = null;
    };
  }, [look, mode, preparationKey, previewTabs, scope, projectId]);

  const apply = async () => {
    if (busyRef.current || !ready || adding || outcomes) return;
    busyRef.current = true; setRunning(true); setStopped(false);
    const controller = new AbortController();
    run.current = controller;
    try {
      const result = await applyAskSet(look, keepTargets, controller.signal, {
        switchTo: async id => {
          if (!useDocumentTabsStore.getState().tabs.some(tab => tab.id === id)) throw new Error(COPY.missing);
          // This Keep reaches each photo on its own schedule: a stroke in progress finishes before the tab
          // leaves it, and before the commit that follows this switch without yielding.
          await liveRasterGestureSettled();
          await previewTabs.switchTo(id);
          await liveRasterGestureSettled();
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
            // The save's own notice is behind this sheet.
            const keptDepth = readProjectCollectionSaveReceipt(document, projectId, ref.id)?.storedDepth === 16;
            const lost = unseenLossNotes(document, keptDepth).join(' ');
            if (lost) setTargets(current => current.map(item => item.id === target.id ? { ...item, reason: lost } : item));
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
      await previewTabs.returnHome();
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
  const preparingStatus = preparingProgress && preparingProgress.key === preparationKey && preparingProgress.total > 0
    ? `Preparing previews: ${COPY.progress(preparingProgress.done, preparingProgress.total)}…`
    : COPY.preparing;
  // Keep N, Stop and Done share one seat: a separate late click on Stop or Done must not keep.
  const slotHeld = useHeldAfterSwap(running ? 'stop' : outcomes ? 'done' : 'keep');
  return <Dialog open icon={Sparkles} tone="ask" title={COPY.title} description={COPY.description} returnFocusFallback={askComposerForFocus} onOpenChange={open => { if (!open && !busyRef.current) { preparationAbort.current?.abort(); onClose(); } }} dismissable={!running && !adding}
    surfaceWidthClass="w-[min(640px,calc(100vw-24px))]" footer={<>
      <p role="status" className="mr-auto text-[12px] tabular-nums text-secondary">{running ? stopping ? COPY.stoppingAfter(stopping.name) : COPY.progress(processing?.index ?? 0, previewCount, processing?.name)
        : outcomes ? summary : !ready ? preparingStatus : COPY.reviewCount(previewCount, targets.length)}</p>
      {/* One footer slot without keys: Keep N, Stop and Done reuse one button element, so focus stays put as it swaps.
          The rest of the press that swapped it (the second click of a double click, a held Enter) must not act on the new label. */}
      {running ? <button className={ASK_CONTROL_CLASS} aria-disabled={stopping ? true : undefined}
          onKeyDown={ignoreHeldEnter} onClick={event => { if (event.detail !== 2) stop(); }}><SteadyLabel busy={stopping !== null} rest={COPY.stop} working={COPY.stopping} /></button>
        : outcomes ? <button className={ASK_CONTROL_CLASS} onKeyDown={ignoreHeldEnter} onClick={event => { if (event.detail !== 2) onClose(); }}>{COPY.close}</button>
        : <button className={ASK_PRIMARY_CLASS} disabled={!ready || !previewCount}
          onKeyDown={ignoreHeldEnter} {...busyRefusal(adding || slotHeld, () => { previewTabs.trackRun(apply()); })}>{COPY.keepCount(previewCount)}</button>}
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
            rowClassName="relative !grid w-full min-w-0 items-start gap-1 [&_input]:absolute [&_input]:left-1.5 [&_input]:top-1.5 [&_input]:z-10 [&_input:not(:checked)]:bg-[var(--bg-floating)]"
            label={<>
              <span className="block aspect-square overflow-hidden rounded bg-canvas">
                {target.preview ? <img alt="" src={target.preview.url} className="h-full w-full object-contain" /> : null}
              </span>
              <span className="mt-1 block break-words [overflow-wrap:anywhere]" title={target.name}>{target.name}</span>
            </>}
            onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(target.id); else next.delete(target.id); return next; })}
          />
          {!target.preview ? <span id={`${leftOutId}-${index}`} className="text-secondary">{target.reason ?? ASK_SET_LEFT_OUT}</span>
            : target.reason ? <span className="text-secondary">{target.reason}</span> : null}
        </div>)}
      </div>
      {!targets.length ? <p className="p-6 text-center text-[12px] text-secondary">{COPY.empty}</p> : null}
      <input hidden ref={picker} type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; void add(files); }} />
      <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={!!outcomes} aria-disabled={running || adding || preparing || undefined}
        onClick={() => { if (!running && !adding && !preparing) picker.current?.click(); }}>{COPY.add}</button>
      {fileFailures.map((name, index) => <p key={`${name}-${index}`} className="text-[12px] text-secondary">{name}: {COPY.capacity}</p>)}
      {!running && failures.length > 0 ? <ul className="text-[12px] text-secondary">{failures.map(item => <li key={item.id}>{item.name}: {item.reason}</li>)}</ul> : null}
      <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <label className="grid gap-1 text-[12px]">{COPY.recipeName}<input value={recipeName} maxLength={120} className={FIELD_CLASS.panel} onChange={event => { setRecipeName(event.target.value); setRecipeMessage(null); setSavedRecipeId(null); }} /></label>
        <button type="button" disabled={!recipeName.trim()} aria-disabled={running || adding || recipeMessage === COPY.recipeSaved || undefined} className={ASK_CONTROL_CLASS}
          onClick={() => { if (running || adding || recipeMessage === COPY.recipeSaved) return; try { const recipe = saveAskSetRecipe(look, recipeName); setSavedRecipeId(recipe?.id ?? null); setRecipeMessage(recipe ? COPY.recipeSaved : COPY.recipeFailed); } catch { setRecipeMessage(COPY.recipeFailed); } }}>{COPY.recipe}</button>
      </div>
      <p className="text-[12px] text-secondary">{COPY.recipeMeaning}</p>
      {savedRecipeId ? <label className="grid gap-1 text-[12px]">{COPY.recipeId}<input readOnly value={savedRecipeId} onFocus={event => event.currentTarget.select()} className={TEXT_FIELD_CLASS.panel} /></label> : null}
      {recipeMessage ? <p role="status" className="text-[12px] text-secondary">{recipeMessage}</p> : null}
    </div>
  </Dialog>;
}
