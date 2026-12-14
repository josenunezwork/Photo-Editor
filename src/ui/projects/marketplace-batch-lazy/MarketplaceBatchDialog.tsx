import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { openDocumentItem, openDocumentResult, type MarketplaceCanvasActions } from './openDocumentSource';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { downloadBlob } from '@/lib/export/encode';
import { MARKETPLACE_PROFILES, resolveProfile } from '@/lib/marketplace/profiles';
import { SHADOW_PRESETS, type ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import { DIRECTORY_SCAN_MAX_DEPTH, DIRECTORY_SCAN_MAX_FILES, listOpenableFilesInDirectory, pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives/Dialog';
import { COPY, SHADOW_LABELS, SKIP_LABELS } from './marketplaceBatchCopy';
import { exportPlan, resultCards, ruleReasons } from './marketplaceBatchModel';
import { prepareMarketplaceInput, downloadableMarketplaceReport, runMarketplaceBatchInBrowser, type LoadedInput, type MarketplaceInputItem, type MarketplaceInputRoute, type MarketplaceRunResult } from './marketplaceRun';
import { projectDocumentItems } from './projectSource';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { cutoutMarketplaceInput, needsSourceCutout, retainMarketplaceInput, MarketplaceSubjectNotFound, keepMarketplaceBackground } from './sourceCutout';

type Listed = { item: MarketplaceInputItem; route: MarketplaceInputRoute; size?: string; captured?: boolean; preview?: Blob; failed?: boolean; cutoutReason?: string };
const button = 'focus-ring rounded border border-control px-3 py-2 hover:bg-hover disabled:opacity-50 [@media(pointer:coarse)]:min-h-[44px]';
const verdictBorder = { error: 'border-danger', fail: 'border-danger', warn: 'border-warn', pass: 'border-success' } as const;
const ids = ['amazon-main', 'shopify', 'ebay', 'walmart'] as const;
// The guide caveat is said once for the list, naming the profiles only when it does not cover all of them.
const unverified = ids.filter(id => MARKETPLACE_PROFILES[id].sourceStatus === 'third-party-guide-unverified');
let nextId = 0;
function fileItem(file: File, origin: 'file' | 'folder', path = file.name): MarketplaceInputItem { return { id: `file-${nextId++}`, name: file.name, path, origin, async load() { return { kind: 'bytes', bytes: new Uint8Array(await file.arrayBuffer()) }; } }; }
export function MarketplaceBatchDialog({ onClose, sourceDocument, canvasActions: providedActions }: { onClose(): void; sourceDocument?: Document | null; canvasActions?: MarketplaceCanvasActions | null }) {
  const availableActions = useCanvasActionsView();
  const canvasActions = providedActions ?? availableActions;
  const engineSetup = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get);
  const projects = useLibraryStore(state => state.projects);
  const readPixels = canvasActions?.readExportPreviewPixels;
  const [items, setItems] = useState<Listed[]>(() => sourceDocument && readPixels ? [{ item: openDocumentItem(sourceDocument, () => useEditorStore.getState().document, readPixels), route: { route: 'local' }, size: dimensionText(sourceDocument.width, sourceDocument.height) }] : []), [profiles, setProfiles] = useState<string[]>(['amazon-main']);
  const [walmart, setWalmart] = useState(''), [shadow, setShadow] = useState<ShadowPresetId>('none'), [includeWarnings, setIncludeWarnings] = useState(false);
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'stopped'>('idle');
  const [pending, setPending] = useState(false);
  const [opening, setOpening] = useState(false);
  const [cutting, setCutting] = useState(false), [cutoutFailed, setCutoutFailed] = useState(false);
  const [sourceUrls, setSourceUrls] = useState<Record<string, string>>({});
  const documentSourcePath = useRef(items.find(entry => entry.item.origin === 'document')?.item.path);
  const mounted = useRef(true);
  const [progress, setProgress] = useState(''), [result, setResult] = useState<MarketplaceRunResult | null>(null), [error, setError] = useState('');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const stop = useRef<HTMLButtonElement>(null), results = useRef<HTMLHeadingElement>(null);
  const finishingFocus = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (result && finishingFocus.current && (document.activeElement === finishingFocus.current || document.activeElement === document.body)) results.current?.focus();
    finishingFocus.current = null;
  }, [result]);
  const abort = useRef(new AbortController());
  const intake = useRef(new AbortController());
  useEffect(() => { mounted.current = true; intake.current = new AbortController(); return () => { mounted.current = false; abort.current.abort(); intake.current.abort(); }; }, []);
  useEffect(() => { if (!result) { setUrls({}); return; } const next: Record<string, string> = {}; result.files.forEach((blob, path) => { next[path] = URL.createObjectURL(blob); }); setUrls(next); return () => { Object.values(next).forEach(url => URL.revokeObjectURL(url)); }; }, [result]);
  useEffect(() => {
    const next = Object.fromEntries(items.filter(entry => entry.preview).map(entry => [entry.item.id, URL.createObjectURL(entry.preview!)]));
    setSourceUrls(next);
    return () => Object.values(next).forEach(url => URL.revokeObjectURL(url));
  }, [items]);
  const running = state === 'running';
  const locked = running || pending || opening || cutting;
  const cutoutItems = items.filter(entry => needsSourceCutout(entry.route));
  async function cutOut() {
    if (locked) return;
    const controller = new AbortController(); abort.current = controller;
    setCutting(true); setCutoutFailed(false); setError(''); setResult(null);
    try {
      const failures: string[] = [];
      for (const entry of cutoutItems) {
        try {
          const prepared = await cutoutMarketplaceInput(entry.item, controller.signal, setProgress);
          if (!mounted.current || controller.signal.aborted) return;
          setItems(old => old.map(current => current.item.id === entry.item.id ? { ...current, ...prepared, route: { route: 'local' }, captured: true, failed: false } : current));
        } catch (e) {
          if (!mounted.current || controller.signal.aborted) return;
          if (e instanceof MarketplaceSubjectNotFound) setItems(old => old.map(current => current.item.id === entry.item.id ? { ...current, item: e.item, preview: e.preview, failed: true, cutoutReason: e.message } : current));
          const known = [COPY.cutoutEmpty, COPY.cutoutNeedsCheck, COPY.cutoutMoreThanOneProduct, COPY.cutoutTooLarge, COPY.cutoutChanged];
          failures.push(e instanceof Error && known.some(message => message === e.message) ? e.message : COPY.cutoutFailed);
        }
      }
      if (failures.length) { setCutoutFailed(true); setError(failures.length === 1 ? failures[0]! : COPY.cutoutFailures(failures.length)); }
    } finally { if (mounted.current) setCutting(false); }
  }

  async function keepBackground(entry: Listed) {
    if (locked) return;
    setPending(true); setError(''); setResult(null);
    try {
      const item = await keepMarketplaceBackground(entry.item, intake.current.signal);
      if (mounted.current) setItems(old => old.map(current => current.item.id === entry.item.id ? { ...current, item, route: { route: 'local' }, failed: false, captured: true } : current));
    } catch { if (mounted.current) setError(COPY.cutoutFailed); }
    finally { if (mounted.current) setPending(false); }
  }
  async function selectManually(entry: Listed, engine: boolean) {
    if (locked || !canvasActions || (engine && (!engineSetup || !canvasActions.openSamSelection))) return;
    setOpening(true); setError('');
    try {
      if (entry.item.origin !== 'document' || useEditorStore.getState().document?.id !== sourceDocument?.id) {
        if (!canvasActions.canAddDocumentTab || !entry.preview) throw new Error(COPY.tabLimit);
        await openDocumentResult(entry.preview, entry.item.name, canvasActions);
      }
      if (!mounted.current) return;
      onClose();
      if (engine) canvasActions.openSamSelection?.();
      else useEditorStore.getState().setActiveTool('wand');
    } catch (e) { if (mounted.current) setError(e instanceof Error && e.message === COPY.tabLimit ? COPY.tabLimit : COPY.openFailed); }
    finally { if (mounted.current) setOpening(false); }
  }

  async function add(input: MarketplaceInputItem[]) {
    const signal = intake.current.signal;
    setPending(true); const listed: Listed[] = [];
    for (const original of input) {
      if (!mounted.current || signal.aborted) break;
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      try {
        if (signal.aborted) break;
        const prepared = await prepareMarketplaceInput(original, signal);
        listed.push({ ...prepared, size: prepared.size ? dimensionText(prepared.size.width, prepared.size.height) : undefined });
      } catch { listed.push({ item: original, route: { route: 'skip', reason: 'unavailable' } }); }
    }
    if (mounted.current && !signal.aborted) { setItems(old => [...old, ...listed]); setPending(false); }
  }
  async function folder() {
    const signal = intake.current.signal;
    setPending(true);
    try {
      const dir = await pickDirectory();
      if (dir && !signal.aborted) {
        const found = await listOpenableFilesInDirectory(dir, name => /\.(png|jpe?g)$/i.test(name));
        if (!signal.aborted) await add(found.map(({ handle, path, file: { name } }) => ({ id: `file-${nextId++}`, name, path, origin: 'folder', async load() { return { kind: 'bytes', bytes: new Uint8Array(await (await handle.getFile()).arrayBuffer()) }; } })));
      }
    } catch { if (mounted.current) setError(COPY.folderFailed); }
    finally { if (mounted.current) setPending(false); }
  }

  let minimum: number | null = walmart.trim() ? Number(walmart) : null;
  let invalid = '';
  if (pending) invalid = COPY.classifying;
  else if (!items.length) invalid = COPY.noImages;
  else if (!profiles.length) invalid = COPY.noProfiles;
  else if (profiles.includes('walmart')) {
    if (minimum === null) invalid = COPY.walmart;
    else {
      try { resolveProfile('walmart', { walmartMin: minimum }); }
      catch { invalid = COPY.walmart; }
    }
  }
  if (!profiles.includes('walmart')) minimum = null;
  async function run() {
    abort.current = new AbortController(); setState('running'); setResult(null); setError(''); setCutoutFailed(false);
    const captured = new Map<string, LoadedInput>();
    const sources = items.map(entry => entry.item.origin !== 'document' || entry.captured ? entry.item : {
      ...entry.item, async load(signal: AbortSignal) {
        const loaded = await entry.item.load(signal);
        // The runner clears the loaded wrapper. Keep the pixels for possible cutout without copying them during every run.
        captured.set(entry.item.id, { ...loaded });
        return loaded;
      },
    });
    try {
      const next = await runMarketplaceBatchInBrowser(sources, { profileIds: profiles, walmartMin: minimum, shadow }, {}, { signal: abort.current.signal, progress: (done, total, current) => setProgress(COPY.progress(done, total, current)) });
      if (!mounted.current) return;
      setItems(old => old.map(entry => {
        const skipped = next.skipped.find(skip => skip.item.id === entry.item.id);
        const saved = captured.get(entry.item.id);
        return saved && skipped && needsSourceCutout({ route: 'skip', reason: skipped.reason }) ? { ...entry, item: retainMarketplaceInput(entry.item, saved), captured: true, route: { route: 'skip', reason: skipped.reason } } : entry;
      }));
      finishingFocus.current = document.activeElement === stop.current ? stop.current : null; setResult(next); setState(next.stopped ? 'stopped' : 'done');
    }
    catch { setError(COPY.runFailed); setState('idle'); }
  }
  async function openResult(blob: Blob, name: string) {
    if (!canvasActions || opening) return;
    setOpening(true); setError('');
    try { await openDocumentResult(blob, name, canvasActions); onClose(); }
    catch (e) { if (mounted.current) setError(e instanceof Error && e.message === COPY.tabLimit ? COPY.tabLimit : COPY.openFailed); }
    finally { if (mounted.current) setOpening(false); }
  }
  const documentOutputs = result?.report.images.filter(image => image.source.path === documentSourcePath.current).flatMap(image => image.outputs.map(output => ({ output, name: `${image.stem}-${output.profileId}.png`, blob: result.files.get(output.path) }))).filter(entry => entry.blob) ?? [];
  const keptOutputs = result?.report.images.filter(image => items.some(entry => entry.item.keepBackground && entry.item.path === image.source.path)).flatMap(image => image.outputs.map(output => ({ name: `${image.stem}-${output.profileId}.png`, blob: result.files.get(output.path) }))).filter(entry => entry.blob) ?? [];
  const downloads = result ? exportPlan(result, includeWarnings) : [];
  const cards = result ? resultCards(result) : [];
  return <Dialog open onOpenChange={open => { if (!open) { abort.current.abort(); intake.current.abort(); onClose(); } }} title={COPY.title} surfaceWidthClass="w-[min(760px,calc(100vw-24px))]" footer={<>
    <p className="min-w-0 flex-1 text-primary" role="status" aria-atomic="true">{running || cutting ? progress : result ? `${result.stopped ? COPY.stopped + ' ' : result.completion.state === 'result-limit' ? COPY.resultLimit + ' ' : ''}${COPY.results}: ${COPY.summary(result.report.summary.checked, result.report.summary.passed, result.report.summary.warned, result.report.summary.failed)}${result.completion.unfinished ? ' ' + COPY.unfinished(result.completion.unfinished) : ''}` : ''}</p>
    {running || cutting ? <button ref={stop} className={button} onClick={() => abort.current.abort()}>{COPY.stop}</button> : <button className={button + ' border-action-border bg-action text-white hover:bg-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} aria-disabled={((opening || cutting) && !invalid && cutoutItems.length < items.length) || undefined} disabled={!!invalid || cutoutItems.length === items.length} onClick={() => { if (!opening && !cutting) void run(); }}>{COPY.run(items.length)}</button>}
  </>}>
    <div className="space-y-4 p-1 text-primary" data-marketplace-run-state={state}>
      <section className="space-y-2"><h3 className="font-semibold">{COPY.images}</h3>
        <div className="flex flex-wrap gap-2"><label className={button + ' focus-within:ring-2 focus-within:ring-accent'}>{COPY.addFiles}<input className="sr-only" type="file" accept="image/png,image/jpeg" multiple disabled={locked} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void add(files.map(file => fileItem(file, 'file'))); }} /></label>
          {supportsDirectoryPicker() && <button className={button} disabled={locked} onClick={() => void folder()}>{COPY.addFolder}</button>}
          <label className="min-w-0 max-w-full flex-1 basis-48">{COPY.addProject} <select className="w-full min-w-0 max-w-full rounded border border-control bg-input p-2 [@media(pointer:coarse)]:min-h-[44px]" defaultValue="" disabled={locked} onChange={event => { const project = projects.find(p => p.id === event.target.value); if (project) void add(projectDocumentItems(project)); event.target.value = ''; }}><option value="">{COPY.chooseProject}</option>{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label></div>
        {supportsDirectoryPicker() && <p>{COPY.folderBound(DIRECTORY_SCAN_MAX_DEPTH, DIRECTORY_SCAN_MAX_FILES)}</p>}
        <ul>{items.map((entry, index) => <li className="flex flex-wrap items-center gap-2 border-b border-border py-2" key={`${entry.item.id}-${index}`}>{sourceUrls[entry.item.id] && <img className="h-24 w-32 rounded border border-border object-contain" style={{ backgroundColor: 'var(--bg-input)', backgroundImage: 'conic-gradient(var(--bg-hover) 25%, transparent 0 50%, var(--bg-hover) 0 75%, transparent 0)', backgroundSize: '16px 16px' }} src={sourceUrls[entry.item.id]} alt={COPY.cutoutPreview(entry.item.name)} />}<span className="min-w-0 break-all">{entry.item.origin === 'document' ? COPY.thisPhoto(entry.item.name, entry.size!) : entry.item.name + (entry.size ? ` (${entry.size})` : '')}</span><span>{entry.failed ? entry.cutoutReason ?? COPY.cutoutEmpty : entry.item.keepBackground ? COPY.keptBackground : entry.preview ? COPY.cutoutReady : entry.captured ? COPY.capturedSource : entry.item.origin === 'document' ? COPY.captureOnRun : entry.route.route === 'local' ? COPY.runsHere : entry.route.route === 'worker' ? COPY.needsWorker : `${COPY.skipped}: ${SKIP_LABELS[entry.route.reason]}`}</span>{entry.failed && <div className="basis-full space-y-2">
          <div className="flex flex-wrap gap-2"><button className={button} disabled={locked} onClick={() => void keepBackground(entry)}>{COPY.keepBackground}</button>
          <button className={button} disabled={locked || !canvasActions} onClick={() => void selectManually(entry, false)}>{COPY.manual}</button>
          {engineSetup && canvasActions?.openSamSelection && <button className={button} disabled={locked} onClick={() => void selectManually(entry, true)}>{COPY.engineSelection}</button>}</div>
          <p className="text-secondary">{COPY.manualDetails}</p>{!canvasActions && <p>{COPY.editSource}</p>}
        </div>}<button className={button} aria-label={COPY.removeImage(entry.item.name)} disabled={locked} onClick={() => setItems(old => old.filter((_, i) => i !== index))}>{COPY.remove}</button></li>)}</ul>
        {cutoutItems.length > 0 && <div className="space-y-2 rounded border border-border p-3">
          <p>{COPY.cutoutNeeded(cutoutItems.length)}</p>
          <button className={button} disabled={locked} onClick={() => void cutOut()}>{cutoutFailed ? COPY.cutoutRetry : COPY.cutout}</button>
          <p className="text-secondary">{COPY.cutoutDetails}</p>
          {cutoutFailed && error && <p role="alert">{error}</p>}
        </div>}
      </section>
      <fieldset disabled={locked} aria-describedby={unverified.length ? 'marketplace-source-status' : undefined} className="space-y-2"><legend className="font-semibold">{COPY.profiles}</legend>{ids.map(id => <label className="block [@media(pointer:coarse)]:min-h-[44px]" key={id}><input type="checkbox" checked={profiles.includes(id)} onChange={event => setProfiles(old => event.target.checked ? [...old, id] : old.filter(value => value !== id))} /> {MARKETPLACE_PROFILES[id].label}</label>)}
        {unverified.length > 0 && <p className="text-secondary" id="marketplace-source-status">{COPY.sourceStatus(unverified.length === ids.length ? null : unverified.map(id => MARKETPLACE_PROFILES[id].label))}</p>}
        {profiles.includes('walmart') && <label className="block">{COPY.minSide} <input type="number" min="1" step="1" className="w-28 rounded border border-control bg-input p-2 [@media(pointer:coarse)]:min-h-[44px]" value={walmart} onChange={event => setWalmart(event.target.value)} /></label>}
      </fieldset>
      <fieldset disabled={locked} className="space-y-1"><legend className="font-semibold">{COPY.shadow}</legend>{Object.values(SHADOW_PRESETS).map(preset => <label className="mr-3 inline-flex items-center [@media(pointer:coarse)]:min-h-[44px]" key={preset.id}><input type="radio" name="shadow" checked={shadow === preset.id} disabled={preset.id !== 'none'} aria-describedby={preset.id !== 'none' ? 'marketplace-shadow-reason' : undefined} onChange={() => setShadow(preset.id)} /> {SHADOW_LABELS[preset.id]}</label>)}<p id="marketplace-shadow-reason">{COPY.shadowRefusal}</p></fieldset>
      <p>{COPY.worker}</p>
      {invalid && <p>{invalid}</p>}{error && !cutoutFailed && <p role="alert">{error}</p>}
      {result && <section className="space-y-2"><h3 ref={results} tabIndex={-1} className="focus-ring font-semibold">{COPY.results}</h3>
        {Object.entries(result.report.set).map(([id, set]) => <p key={id}>{id}: {COPY.set(set.outliers.length, set.presetHashIdentical, set.layoutHashIdentical)}</p>)}
        <div role="list" className="grid gap-2 sm:grid-cols-2">{cards.map((card, index) => <article role="listitem" className={'min-w-0 rounded border p-2 ' + verdictBorder[card.verdict]} key={`${card.name}-${index}`}>{card.output && urls[card.output.path] && <img className="h-28 max-w-full object-contain" src={urls[card.output.path]} alt="" />}<p className="break-all">{card.name} {card.output?.profileId}</p><strong>{COPY[card.verdict]}</strong>{card.image.error && <p>{COPY.imageFailed}</p>}{card.output && <ul>{ruleReasons(card.output.verdict).map(reason => <li key={reason.rule}>{reason.label}: {reason.value} — {reason.limit}</li>)}</ul>}</article>)}</div>
        <ul aria-label={COPY.results}>{result.report.images.map(image => {
          const entry = items.find(candidate => candidate.item.path === image.source.path);
          return <li key={image.source.path}>{entry?.item.name ?? image.stem}: {image.error ? COPY.skipped : entry?.item.keepBackground ? COPY.keptBackground : COPY.cutOut}</li>;
        })}</ul>
        {result.skipped.map(({ item, reason }, index) => <p key={`${item.id}-${index}`}>{item.name}: {COPY.skipped} — {SKIP_LABELS[reason]}</p>)}<p>{COPY.notChecked}</p>
        <h3 className="font-semibold">{COPY.export}</h3><label className="inline-flex items-center [@media(pointer:coarse)]:min-h-[44px]"><input type="checkbox" checked={includeWarnings} onChange={event => setIncludeWarnings(event.target.checked)} /> {COPY.includeWarnings}</label><div className="flex flex-wrap gap-2"><button className={button} disabled={!downloads.length} onClick={() => downloads.forEach(({ blob, fileName }) => downloadBlob(blob, fileName))}>{COPY.download(downloads.length)}</button><button className={button} onClick={() => downloadBlob(new Blob([JSON.stringify(downloadableMarketplaceReport(result), null, 2)], { type: 'application/json' }), 'marketplace-report.json')}>{COPY.report}</button>{keptOutputs.map(({ name, blob }) => <button key={name} className={button} onClick={() => downloadBlob(blob!, name)}>{COPY.downloadKept(name)}</button>)}{documentOutputs.map(({ output, name, blob }) => <button key={output.path} className={button} disabled={locked || !canvasActions?.canAddDocumentTab} aria-describedby={!canvasActions?.canAddDocumentTab ? 'marketplace-tab-limit' : undefined} onClick={() => void openResult(blob!, name)}>{documentOutputs.length === 1 ? COPY.openResult : COPY.openNamedResult(output.profileId)}</button>)}</div>{documentOutputs.length > 0 && !canvasActions?.canAddDocumentTab && <p id="marketplace-tab-limit">{COPY.tabLimit}</p>}
      </section>}
    </div>
  </Dialog>;
}
