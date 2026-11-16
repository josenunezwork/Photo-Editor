import { useEffect, useRef, useState } from 'react';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Dialog } from '@/ui/primitives/Dialog';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import { applyAskSet, reconcileAskSetSelection, type AskSetMode, type AskSetOutcome, type AskSetTarget, type KeptAskLook } from './askSetLook';
import { saveAskSetRecipe } from './askSetRecipe';

export interface AskSetSheetProps {
  readonly look: KeptAskLook;
  readonly actions: CanvasActions;
  readonly onClose: () => void;
}

export function AskSetSheet({ look, actions, onClose }: AskSetSheetProps) {
  const [targets, setTargets] = useState<readonly AskSetTarget[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<AskSetMode>('same');
  const [preparing, setPreparing] = useState(true);
  const [preparedKey, setPreparedKey] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [processing, setProcessing] = useState<{ index: number; name: string } | null>(null);
  const [outcomes, setOutcomes] = useState<readonly AskSetOutcome[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const preparationKey = `${mode}:${refresh}`;
  const ready = !preparing && preparedKey === preparationKey;
  const [adding, setAdding] = useState(false);
  const [fileFailures, setFileFailures] = useState<readonly string[]>([]);
  const [recipeName, setRecipeName] = useState(look.name);
  const [savedRecipeId, setSavedRecipeId] = useState<string | null>(null);
  const [recipeMessage, setRecipeMessage] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const run = useRef<AbortController | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const busyRef = useRef(false);
  const knownTargets = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => () => { run.current?.abort(); }, []);
  useEffect(() => {
    const abort = new AbortController();
    setPreparing(true); setOutcomes(null);
    const tabs = useDocumentTabsStore.getState();
    const live = useEditorStore.getState().document;
    const documents = tabs.tabs.flatMap(tab => {
      const document = tab.id === tabs.activeTabId ? live : tab.session?.document;
      return document && document.id !== look.sourceDocumentId ? [{ id: tab.id, name: tab.title, document }] : [];
    });
    const ids = documents.map(item => item.id);
    const known = knownTargets.current;
    knownTargets.current = new Set(ids);
    setSelected(current => reconcileAskSetSelection(ids, known, current));
    setTargets(documents.map(item => ({ ...item, preview: null })));
    void (async () => {
      try { await actionsRef.current.prepareAskSetPaging?.(); } catch { /* Ordinary tab admission remains in force when local scratch storage is unavailable. */ }
      for (const item of documents) {
        if (abort.signal.aborted) return;
        let target: AskSetTarget;
        try {
          const preview = await actionsRef.current.previewAskSetLook?.(item.document, look, mode);
          target = { id: item.id, name: item.name, preview: preview ?? null, ...(preview ? {} : { reason: COPY.previewFailed }) };
        } catch (error) { target = { id: item.id, name: item.name, preview: null, reason: error instanceof Error && [COPY.locked, COPY.unsupported].includes(error.message) ? error.message : COPY.previewFailed }; }
        if (abort.signal.aborted) return;
        setTargets(current => current.map(entry => entry.id === item.id ? target : entry));
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      if (!abort.signal.aborted) { setPreparedKey(`${mode}:${refresh}`); setPreparing(false); }
    })();
    return () => abort.abort();
  }, [look, mode, refresh]);

  const apply = async () => {
    if (busyRef.current || !ready || adding || outcomes) return;
    busyRef.current = true; setRunning(true);
    const controller = new AbortController();
    run.current = controller;
    const sourceTab = useDocumentTabsStore.getState().activeTabId;
    try {
      const result = await applyAskSet(look, targets.filter(item => selected.has(item.id)), controller.signal, {
        switchTo: async id => {
          if (!useDocumentTabsStore.getState().tabs.some(tab => tab.id === id)) throw new Error(COPY.missing);
          await actionsRef.current.switchDocumentTab(id);
          if (useDocumentTabsStore.getState().activeTabId !== id) throw new Error(COPY.loadFailed);
        },
        current: () => useEditorStore.getState().document,
        commit: (name, before, after) => !!useEditorStore.getState().commitDocumentChange(name, before, after),
        onStart: (index, target) => setProcessing({ index, name: target.name }),
        onProgress: setOutcomes,
      });
      setOutcomes(result);
    } finally {
      try {
        if (sourceTab && useDocumentTabsStore.getState().tabs.some(tab => tab.id === sourceTab)) await actionsRef.current.switchDocumentTab(sourceTab);
      } catch { /* Applied documents remain reviewable if the original tab cannot be restored. */ }
      run.current = null; busyRef.current = false; setRunning(false);
    }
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
      setFileFailures(current => [...current, ...failed]); setRefresh(value => value + 1);
    } finally { busyRef.current = false; setAdding(false); }
  };
  const applied = outcomes?.filter(item => item.applied).length ?? 0;
  const skipped = outcomes?.filter(item => !item.applied) ?? [];
  return <Dialog open title={COPY.title} description={COPY.description} onOpenChange={open => { if (!open && !busyRef.current) onClose(); }} dismissable={!running && !adding}
    surfaceWidthClass="w-[min(640px,calc(100vw-24px))]" footer={<>
      <p role="status" className="mr-auto text-[12px] text-secondary">{running ? COPY.progress(processing?.index ?? 0, selected.size, processing?.name)
        : outcomes ? COPY.summary(applied, skipped.length) : !ready ? COPY.preparing : COPY.ready}</p>
      {running ? <button className={ASK_CONTROL_CLASS} onClick={() => run.current?.abort()}>{COPY.stop}</button>
        : outcomes ? <button className={ASK_CONTROL_CLASS} onClick={onClose}>{COPY.close}</button>
        : <button className={ASK_PRIMARY_CLASS} disabled={!ready || adding || !selected.size} onClick={() => { void apply(); }}>{COPY.apply}</button>}
    </>}>
    <div className="grid gap-4" data-ask-set-sheet="true">
      <p className="text-[13px] text-primary">{COPY.lookLabel}: {look.name}</p>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" role="switch" checked={mode === 'match'} disabled={running || adding || !!outcomes} onChange={event => setMode(event.target.checked ? 'match' : 'same')} />
        {COPY.match}
      </label>
      <p className="text-[12px] text-secondary">{mode === 'same' ? `${COPY.same}: ${COPY.sameMeaning}` : COPY.matchMeaning}</p>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
        {targets.map(target => <label key={target.id} className="grid min-w-0 gap-1 text-[12px]">
          <span className="relative aspect-square overflow-hidden rounded border border-border bg-canvas">
            {target.preview ? <img alt="" src={target.preview.url} className="h-full w-full object-contain" /> : null}
            <input type="checkbox" aria-label={target.name} checked={selected.has(target.id)} disabled={running || adding || !!outcomes}
              className="absolute left-1 top-1" onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(target.id); else next.delete(target.id); return next; })} />
          </span>
          <span className="break-words [overflow-wrap:anywhere]" title={target.name}>{target.name}</span>
          {target.reason ? <span className="text-secondary">{target.reason}</span> : null}
        </label>)}
      </div>
      {!targets.length ? <p className="text-[12px] text-secondary">{COPY.empty}</p> : null}
      <input hidden ref={picker} type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; void add(files); }} />
      <button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={running || adding || preparing || !!outcomes} onClick={() => picker.current?.click()}>{COPY.add}</button>
      {fileFailures.map((name, index) => <p key={`${name}-${index}`} className="text-[12px] text-secondary">{name}: {COPY.capacity}</p>)}
      {outcomes && !running ? <ul className="text-[12px] text-secondary">{skipped.map(item => <li key={item.id}>{item.name}: {item.reason}</li>)}</ul> : null}
      <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <label className="grid gap-1 text-[12px]">{COPY.recipeName}<input value={recipeName} maxLength={120} className="rounded border border-border bg-input px-2 py-1" onChange={event => { setRecipeName(event.target.value); setRecipeMessage(null); setSavedRecipeId(null); }} /></label>
        <button type="button" disabled={running || adding || !recipeName.trim() || recipeMessage === COPY.recipeSaved} className={ASK_CONTROL_CLASS}
          onClick={() => { try { const recipe = saveAskSetRecipe(look, recipeName); setSavedRecipeId(recipe?.id ?? null); setRecipeMessage(recipe ? COPY.recipeSaved : COPY.recipeFailed); } catch { setRecipeMessage(COPY.recipeFailed); } }}>{COPY.recipe}</button>
      </div>
      <p className="text-[12px] text-secondary">{COPY.recipeMeaning}</p>
      {savedRecipeId ? <label className="grid gap-1 text-[12px]">{COPY.recipeId}<input readOnly value={savedRecipeId} onFocus={event => event.currentTarget.select()} className="w-full rounded border border-border bg-input px-2 py-1" /></label> : null}
      {recipeMessage ? <p role="status" className="text-[12px] text-secondary">{recipeMessage}</p> : null}
    </div>
  </Dialog>;
}
