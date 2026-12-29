import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { openDocumentItem, openDocumentResult, type MarketplaceCanvasActions } from './openDocumentSource';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { downloadBlob } from '@/lib/export/exportFormats';
import { saveToDownloads } from '@/lib/export/saveToDownloads';
import { MARKETPLACE_PROFILES, resolveProfile } from '@/lib/marketplace/profiles';
import { SHADOW_PRESETS, type ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import { DIRECTORY_SCAN_MAX_DEPTH, DIRECTORY_SCAN_MAX_FILES, listOpenableFilesInDirectory, pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { useLibraryStore } from '@/state/libraryStore';
import { Dialog } from '@/ui/primitives/Dialog';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails } from '@/ui/primitives/dialogParts';
import { Check, CircleAlert, Image as ImageIcon, ImagePlus, Package, Scissors, ShoppingBag, ShoppingCart, Store, Tag, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { COPY, SHADOW_LABELS, SKIP_LABELS, marketplaceImageErrorCopy } from './marketplaceBatchCopy';
import { exportPlan, resultCards, ruleReasons, setNotes } from './marketplaceBatchModel';
import { prepareMarketplaceInput, downloadableMarketplaceReport, runMarketplaceBatchInBrowser, type LoadedInput, type MarketplaceInputItem, type MarketplaceInputRoute, type MarketplaceRunResult } from './marketplaceRun';
import { projectDocumentItems } from './projectSource';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { cutoutMarketplaceInput, needsSourceCutout, retainMarketplaceInput, MarketplaceSubjectNotFound, keepMarketplaceBackground } from './sourceCutout';

type Listed = { item: MarketplaceInputItem; route: MarketplaceInputRoute; size?: string; captured?: boolean; preview?: Blob; failed?: boolean; cutoutReason?: string; cutoutError?: string };
/** Radix items cannot carry an empty value, so the prompt row has its own; choosing it does nothing. */
const projectPromptValue = (ids: readonly string[]) => { let value = '__choose__'; while (ids.includes(value)) value += '_'; return value; };
const ids = ['amazon-main', 'shopify', 'ebay', 'walmart'] as const;
const secondary = BUTTON_SECONDARY_LARGE;
const quietIcon = 'btn btn-ghost focus-ring mo-press flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
const card = (selected: boolean, unavailable = false, compact = false) => (compact ? 'items-center gap-2 p-2 ' : 'flex-col items-start gap-1 p-3 ') + 'relative flex min-w-0 cursor-pointer rounded-floating text-left ' +
  (unavailable && !selected ? 'focus-ring-has cursor-default bg-control-fill text-muted' : choiceCardLabel(selected));
const checker = { backgroundColor: 'var(--bg-input)', backgroundImage: 'conic-gradient(var(--bg-hover) 25%, transparent 0 50%, var(--bg-hover) 0 75%, transparent 0)', backgroundSize: '12px 12px' };
const VERDICT_TONES = { error: 'text-danger', fail: 'text-danger', warn: 'text-ask', pass: 'text-primary' } as const;
const VERDICT_GLYPHS = { error: CircleAlert, fail: X, warn: TriangleAlert, pass: Check } as const;
const profileLabel = (id: string) => ids.find(known => known === id) ? MARKETPLACE_PROFILES[id as (typeof ids)[number]].label : id;
/** The canvas each profile exports. An adaptive one shrinks for a small photo; Walmart's is the minimum the person types. */
const outputHint = (id: (typeof ids)[number]) => {
  if (id === 'walmart') return COPY.sizeYouSet;
  const { exportCanvas: { width, height }, adaptiveCanvas } = MARKETPLACE_PROFILES[id];
  return adaptiveCanvas ? COPY.sizeUpTo(dimensionText(width, height)) : dimensionText(width, height);
};
// Neutral glyphs per profile: no marketplace logos.
const PROFILE_GLYPHS: Record<(typeof ids)[number], LucideIcon> = { 'amazon-main': Package, shopify: Store, ebay: Tag, walmart: ShoppingCart };
// The guide caveat is said once for the list, naming the profiles only when it does not cover all of them.
const unverified = ids.filter(id => MARKETPLACE_PROFILES[id].sourceStatus === 'third-party-guide-unverified');
let nextId = 0;
// Picked or dropped files, for thumbnails only. Weak, so a removed item lets its File go.
const fileBlobs = new WeakMap<MarketplaceInputItem, File>();
function fileItem(file: File, origin: 'file' | 'folder', path = file.name): MarketplaceInputItem { const item: MarketplaceInputItem = { id: `file-${nextId++}`, name: file.name, path, origin, async load() { return { kind: 'bytes', bytes: new Uint8Array(await file.arrayBuffer()) }; } }; fileBlobs.set(item, file); return item; }
export function MarketplaceBatchDialog({ onClose, sourceDocument, canvasActions: providedActions }: { onClose(): void; sourceDocument?: Document | null; canvasActions?: MarketplaceCanvasActions | null }) {
  const availableActions = useCanvasActionsView();
  const canvasActions = providedActions ?? availableActions;
  const engineSetup = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get);
  const projects = useLibraryStore(state => state.projects);
  const promptValue = projectPromptValue(projects.map(project => project.id));
  const readPixels = canvasActions?.readExportPreviewPixels;
  const [items, setItems] = useState<Listed[]>(() => sourceDocument && readPixels ? [{ item: openDocumentItem(sourceDocument, () => useEditorStore.getState().document, readPixels), route: { route: 'local' }, size: dimensionText(sourceDocument.width, sourceDocument.height) }] : []), [profiles, setProfiles] = useState<string[]>(['amazon-main']);
  const [walmart, setWalmart] = useState(''), [shadow, setShadow] = useState<ShadowPresetId>('none'), [includeWarnings, setIncludeWarnings] = useState(false);
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'stopped'>('idle');
  const [pending, setPending] = useState(false), [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState(false);
  const [cutting, setCutting] = useState(false), [cutoutFailed, setCutoutFailed] = useState(false);
  const [sourceUrls, setSourceUrls] = useState<Record<string, string>>({});
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [brokenThumbs, setBrokenThumbs] = useState<ReadonlySet<string>>(() => new Set());
  const [dragging, setDragging] = useState(false), [dropNote, setDropNote] = useState('');
  const documentSourcePath = useRef(items.find(entry => entry.item.origin === 'document')?.item.path);
  const mounted = useRef(true);
  const [doneCount, setDoneCount] = useState(0), [batchSize, setBatchSize] = useState(0);
  const [handled, setHandled] = useState<{ readonly settingsKey: string; readonly ids: ReadonlySet<string> } | null>(null);
  const [progress, setProgress] = useState(''), [result, setResult] = useState<MarketplaceRunResult | null>(null), [error, setError] = useState('');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const stop = useRef<HTMLButtonElement>(null), results = useRef<HTMLHeadingElement>(null);
  const finishingFocus = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (result) {
      results.current?.scrollIntoView?.({ block: 'start' });
      if (finishingFocus.current && (document.activeElement === finishingFocus.current || document.activeElement === document.body)) results.current?.focus();
    }
    finishingFocus.current = null;
  }, [result]);
  const itemList = useRef<HTMLUListElement>(null), addInput = useRef<HTMLInputElement>(null), removedAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (removedAt.current === null) return;
    // The removed row takes its button with it: focus goes to the row that took its place, then to Add Files.
    const buttons = itemList.current?.querySelectorAll<HTMLElement>('[data-marketplace-remove]');
    (buttons?.[Math.min(removedAt.current, buttons.length - 1)] ?? addInput.current)?.focus();
    removedAt.current = null;
  }, [items]);
  const abort = useRef(new AbortController());
  const intake = useRef(new AbortController());
  useEffect(() => { mounted.current = true; intake.current = new AbortController(); return () => { mounted.current = false; abort.current.abort(); intake.current.abort(); }; }, []);
  useEffect(() => { if (!result) { setUrls({}); return; } const next: Record<string, string> = {}; (result.previews ?? result.files).forEach((blob, path) => { next[path] = URL.createObjectURL(blob); }); setUrls(next); return () => { Object.values(next).forEach(url => URL.revokeObjectURL(url)); }; }, [result]);
  useEffect(() => {
    const next = Object.fromEntries(items.filter(entry => entry.preview).map(entry => [entry.item.id, URL.createObjectURL(entry.preview!)]));
    setSourceUrls(next);
    // Plain thumbnails for picked or dropped files that have no cutout preview yet.
    const thumbs = Object.fromEntries(items.filter(entry => !entry.preview && fileBlobs.has(entry.item)).map(entry => [entry.item.id, URL.createObjectURL(fileBlobs.get(entry.item)!)]));
    setThumbUrls(thumbs);
    return () => [...Object.values(next), ...Object.values(thumbs)].forEach(url => URL.revokeObjectURL(url));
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
          setItems(old => old.map(current => current.item.id === entry.item.id ? { ...current, ...prepared, route: { route: 'local' }, captured: true, failed: false, cutoutError: undefined } : current));
        } catch (e) {
          if (!mounted.current || controller.signal.aborted) return;
          const known = [COPY.cutoutEmpty, COPY.cutoutNeedsCheck, COPY.cutoutMoreThanOneProduct, COPY.cutoutTooLarge, COPY.cutoutChanged, SKIP_LABELS.undecodable];
          const reason = e instanceof Error && known.some(message => message === e.message) ? e.message : COPY.cutoutFailed;
          if (e instanceof MarketplaceSubjectNotFound) {
            setItems(old => old.map(current => current.item.id === entry.item.id ? { ...current, item: e.item, preview: e.preview, failed: true, cutoutReason: e.message, cutoutError: undefined } : current));
          } else {
            const terminalSkip = reason === COPY.cutoutTooLarge ? 'too-large' as const
              : reason === SKIP_LABELS.undecodable ? 'undecodable' as const
                : reason === COPY.cutoutChanged ? 'changed' as const
                  : null;
            setItems(old => old.map(current => current.item.id === entry.item.id ? {
              ...current,
              cutoutError: terminalSkip ? undefined : reason,
              ...(terminalSkip ? { route: { route: 'skip' as const, reason: terminalSkip } } : {}),
            } : current));
          }
          failures.push(reason);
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
        const file = fileBlobs.get(original);
        if (file && prepared.item !== original) fileBlobs.set(prepared.item, file);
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
  // A run that ended for want of room goes on with the photos it did not reach; other settings start from the first again.
  const settingsKey = JSON.stringify([profiles, minimum, shadow]);
  const reached = result?.completion.state === 'result-limit' && result.report.images.length > 0 && handled?.settingsKey === settingsKey ? handled.ids : null;
  const rest = reached ? items.filter(entry => !reached.has(entry.item.id)) : [];
  const goesOn = rest.some(entry => entry.route.route !== 'skip'), batch = goesOn ? rest : items;
  async function run() {
    abort.current = new AbortController(); setState('running'); setProgress(COPY.progress(0, batch.length, null)); setBatchSize(batch.length); setDoneCount(0); setResult(null); setError(''); setCutoutFailed(false);
    const captured = new Map<string, LoadedInput>();
    const sources = batch.map(entry => entry.item.origin !== 'document' || entry.captured ? entry.item : {
      ...entry.item, async load(signal: AbortSignal) {
        const loaded = await entry.item.load(signal);
        // The runner clears the loaded wrapper. Keep the pixels for possible cutout without copying them during every run.
        captured.set(entry.item.id, { ...loaded });
        return loaded;
      },
    });
    try {
      const next = await runMarketplaceBatchInBrowser(sources, { profileIds: profiles, walmartMin: minimum, shadow }, {}, { signal: abort.current.signal, progress: (done, total, current) => { setProgress(COPY.progress(done, total, current)); setDoneCount(done); } });
      if (!mounted.current) return;
      const terminalSkips = new Map(items.flatMap(entry => entry.route.route === 'skip' && !needsSourceCutout(entry.route) ? [[entry.item.id, entry.route.reason] as const] : []));
      const resolved = next.skipped.some(skip => skip.reason === 'jpeg' && terminalSkips.has(skip.item.id))
        ? { ...next, skipped: next.skipped.map(skip => skip.reason === 'jpeg' && terminalSkips.has(skip.item.id) ? { ...skip, reason: terminalSkips.get(skip.item.id)! } : skip) }
        : next;
      setItems(old => old.map(entry => {
        const skipped = resolved.skipped.find(skip => skip.item.id === entry.item.id);
        const saved = captured.get(entry.item.id);
        return saved && skipped && needsSourceCutout({ route: 'skip', reason: skipped.reason }) ? { ...entry, item: retainMarketplaceInput(entry.item, saved), captured: true, route: { route: 'skip', reason: skipped.reason } } : entry;
      }));
      finishingFocus.current = document.activeElement === stop.current ? stop.current : null; setResult(resolved);
      // The run takes its photos in order, so those it did not reach are the last ones.
      setHandled({ settingsKey, ids: new Set([...(goesOn ? reached! : []), ...batch.slice(0, batch.length - resolved.completion.unfinished).map(entry => entry.item.id)]) });
      setState(resolved.stopped ? 'stopped' : 'done');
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
  const canDownload = downloads.length > 0;
  // Never all at once: `saveToDownloads` keeps the pace at which the browser drops none, and says when one did not arrive.
  async function saveDownloads() {
    setSaving(true); setError('');
    try { for (const { blob, fileName } of downloads) await saveToDownloads(blob, fileName); }
    catch (e) { if (mounted.current && e instanceof Error) setError(e.message); }
    finally { if (mounted.current) setSaving(false); }
  }
  const readyCount = batch.filter(entry => entry.route.route !== 'skip').length;
  // Run's reason sits beside it, in the footer's one status line.
  const refused = invalid || (readyCount === 0 ? (cutoutItems.length > 0 ? COPY.cutoutFirst(cutoutItems.length) : COPY.noReadyPhotos) : '');
  const mixedNote = !running && !cutting && !refused && !result && readyCount > 0 && readyCount < items.length
    ? COPY.readySummary(readyCount, items.length - readyCount) : '';
  const cards = result ? resultCards(result) : [];
  const dropFiles = (list: FileList | null | undefined) => {
    if (locked) return;
    const all = Array.from(list ?? []), files = all.filter(file => /^image\/(png|jpeg)$/.test(file.type) || /\.(png|jpe?g)$/i.test(file.name));
    setDropNote(all.length > files.length ? COPY.wrongType(all.length - files.length) : '');
    if (files.length) void add(files.map(file => fileItem(file, 'file')));
  };
  return <Dialog open onOpenChange={open => { if (!open) { abort.current.abort(); intake.current.abort(); onClose(); } }} title={COPY.title} subtitle={COPY.subtitle} icon={ShoppingBag} tone="tool" surfaceWidthClass="w-[min(760px,calc(100vw-24px))]" footer={<>
    {/* At the far left, never where Check and Download arrive: a late press on Stop must not check again or save files. */}
    {running || cutting ? <button ref={stop} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => abort.current.abort()}>{COPY.stop}</button> : null}
    <div className="min-w-0 flex-1 space-y-1.5"><p id="marketplace-run-status" className="text-[12px] text-secondary" role="status" aria-atomic="true">{running || cutting ? progress : refused ? refused : result ? `${result.stopped ? COPY.stopped + ' ' : result.completion.state === 'result-limit' ? COPY.resultLimit + ' ' : ''}${COPY.results}: ${COPY.summary(result.report.summary.checked, result.report.summary.passed, result.report.summary.warned, result.report.summary.failed)}${result.completion.unfinished ? ' ' + COPY.unfinished(result.completion.unfinished) : ''}` : mixedNote}</p>
      {running && <div role="progressbar" aria-label={COPY.running} aria-valuemin={0} aria-valuemax={batchSize} aria-valuenow={doneCount} className="w-full max-w-80"><PhotoArches done={doneCount} total={batchSize} /></div>}</div>
    {running || cutting ? null : <>
      <button className={canDownload ? secondary : DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled={(opening && !refused) || undefined} disabled={!!refused} aria-describedby={refused ? 'marketplace-run-status' : undefined} onClick={() => { if (!opening) void run(); }}>{goesOn ? COPY.runRest(readyCount) : COPY.run(readyCount)}</button>
      {canDownload && <button className={DIALOG_SUBMIT_BUTTON_CLASS} aria-disabled={saving || undefined} aria-busy={saving} onClick={() => { if (!saving) void saveDownloads(); }}>{COPY.download(downloads.length, includeWarnings)}</button>}
    </>}
  </>}>
    <div className="space-y-4 text-[13px] text-primary" data-marketplace-run-state={state}>
      <section className="space-y-2"><div className="flex items-baseline gap-2"><h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.images}</h3>{items.length > 1 && <span className="text-[11px] tabular-nums text-muted">{COPY.imageCount(items.length)}</span>}</div>
        <div data-marketplace-drop-zone="" className={'flex flex-wrap items-center gap-2 rounded-floating border border-dashed p-3 transition-colors duration-150 ease-pro ' + (dragging ? 'border-accent bg-accent-surface' : 'border-hairline bg-control-fill')}
          onDragOver={event => { if (locked || !event.dataTransfer?.types.includes('Files')) return; event.preventDefault(); setDragging(true); }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
          onDrop={event => { event.preventDefault(); setDragging(false); dropFiles(event.dataTransfer?.files); }}>
          <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-accent-surface text-accent"><ImagePlus className="h-4 w-4" /></span>
          <span className="mr-auto text-[12px] text-secondary">{COPY.dropHint}</span><span className="basis-full sm:hidden" />
          <label className={secondary + ' inline-flex cursor-pointer items-center focus-ring-has'}>{COPY.addFiles}<input ref={addInput} className="sr-only" type="file" accept="image/png,image/jpeg" multiple disabled={locked} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void add(files.map(file => fileItem(file, 'file'))); }} /></label>
          {supportsDirectoryPicker() && <button className={secondary} disabled={locked} onClick={() => void folder()}>{COPY.addFolder}</button>}
          <div className="flex min-w-0 basis-full items-center gap-2 pl-10 text-[12px] text-secondary"><span className="shrink-0">{COPY.addProject}</span> <Select className="w-full min-w-0 max-w-64" disabled={locked} label={COPY.addProject} onChange={value => { const project = projects.find(p => p.id === value); if (project) void add(projectDocumentItems(project)); }} options={[{ value: promptValue, label: COPY.chooseProject }, ...projects.map(project => ({ value: project.id, label: project.name }))]} value={promptValue} /></div>
        </div>
        <p aria-live="polite" className={dropNote ? 'text-[12px] text-secondary' : 'sr-only'}>{dropNote}</p>
        {items.length > 0 && <ul ref={itemList} aria-label={COPY.images} className="flex max-h-72 flex-col divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill">{items.map((entry, index) => <li className="flex flex-wrap items-center gap-3 px-3 py-2" key={`${entry.item.id}-${index}`}>
          {sourceUrls[entry.item.id] ? <img className="h-12 w-12 shrink-0 rounded object-contain" style={checker} src={sourceUrls[entry.item.id]} alt={COPY.cutoutPreview(entry.item.name)} />
            : thumbUrls[entry.item.id] && !brokenThumbs.has(entry.item.id) ? <img className="h-12 w-12 shrink-0 rounded bg-inset object-cover" src={thumbUrls[entry.item.id]} alt="" onError={() => setBrokenThumbs(old => new Set(old).add(entry.item.id))} />
            : <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-control-fill-hover text-muted"><ImageIcon className="h-4 w-4" /></span>}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5"><span className="min-w-0 break-all font-medium">{entry.item.origin === 'document' ? COPY.thisPhoto(entry.item.name, entry.size!) : entry.item.name + (entry.size ? ` (${entry.size})` : '')}</span><span className={'flex items-center gap-1 text-[11px] ' + (entry.failed || entry.cutoutError || entry.route.route === 'skip' ? 'text-primary' : 'text-muted')}>{entry.failed || entry.cutoutError || entry.route.route === 'skip' ? <TriangleAlert aria-hidden="true" className="h-3 w-3 shrink-0 text-ask" /> : null}<span className="min-w-0">{entry.failed ? entry.cutoutReason ?? COPY.cutoutEmpty : entry.cutoutError ? entry.cutoutError : entry.item.keepBackground ? COPY.keptBackground : entry.preview ? COPY.cutoutReady : entry.captured ? COPY.capturedSource : entry.item.origin === 'document' ? COPY.captureOnRun : entry.route.route === 'local' ? COPY.runsHere : entry.route.route === 'worker' ? COPY.needsWorker : needsSourceCutout(entry.route) ? SKIP_LABELS[entry.route.reason] : `${COPY.skipped}: ${SKIP_LABELS[entry.route.reason]}`}</span></span></div>
          <Tooltip content={COPY.removeImage(entry.item.name)} side="left">
            <button data-marketplace-remove="" className={quietIcon} aria-label={COPY.removeImage(entry.item.name)} disabled={locked} onClick={() => { removedAt.current = index; setItems(old => old.filter((_, i) => i !== index)); }}><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
          </Tooltip>
          {entry.failed && <div className="basis-full space-y-2 pl-[60px]">
            <div className="flex flex-wrap gap-2"><button className={secondary} disabled={locked} onClick={() => void keepBackground(entry)}>{COPY.keepBackground}</button>
            <button className={secondary} disabled={locked || !canvasActions} onClick={() => void selectManually(entry, false)}>{COPY.manual}</button>
            {engineSetup && canvasActions?.openSamSelection && <button className={secondary} disabled={locked} onClick={() => void selectManually(entry, true)}>{COPY.engineSelection}</button>}</div>
            <p className="text-[11px] text-muted">{COPY.manualDetails}</p>{!canvasActions && <p className="text-[11px] text-muted">{COPY.editSource}</p>}
          </div>}</li>)}</ul>}
        {cutoutItems.length > 0 && <div className="space-y-2 rounded-floating border border-hairline bg-control-fill p-3">
          <div className="flex flex-wrap items-center gap-3"><Scissors aria-hidden="true" className="h-4 w-4 shrink-0 text-ask" /><p className="mr-auto">{COPY.cutoutNeeded(cutoutItems.length)}</p>
          <button className={secondary} disabled={locked} onClick={() => void cutOut()}>{cutoutFailed ? COPY.cutoutRetry : COPY.cutout}</button></div>
          <DialogDetails summary={COPY.howItWorks}><p className="text-[11px] text-muted">{COPY.cutoutDetails}</p></DialogDetails>
          {cutoutFailed && error && <p role="alert" className="rounded bg-danger-surface px-3 py-2 text-primary">{error}</p>}
        </div>}
      </section>
      <fieldset disabled={locked} aria-describedby={unverified.length ? 'marketplace-source-status' : undefined} className="space-y-2"><legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.profiles}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{ids.map(id => { const on = profiles.includes(id); const Glyph = PROFILE_GLYPHS[id]; return <label className={card(on)} key={id}><input className="sr-only" type="checkbox" checked={on} onChange={event => setProfiles(old => event.target.checked ? [...old, id] : old.filter(value => value !== id))} />
          <span aria-hidden="true" className={'flex h-7 w-7 items-center justify-center rounded ' + (on ? 'bg-action text-on-action' : 'bg-control-fill-hover text-secondary')}><Glyph className="h-4 w-4" /></span>
          <span className="text-[13px] font-medium leading-tight">{MARKETPLACE_PROFILES[id].label}</span><span className={'text-[11px] tabular-nums ' + (on ? 'text-secondary' : 'text-muted')}>{outputHint(id)}</span>{on && <CheckBadge />}</label>; })}</div>
        {unverified.length > 0 && <p className="text-[11px] text-muted" id="marketplace-source-status">{COPY.sourceStatus(unverified.length === ids.length ? null : unverified.map(id => MARKETPLACE_PROFILES[id].label))}</p>}
        {profiles.includes('walmart') && <label className="flex items-center gap-2 text-[12px] text-secondary">{COPY.minSide} <input type="number" min="1" step="1" className={FIELD_CLASS.dialog + FIELD_FIGURE_CLASS + ' w-28'} value={walmart} onChange={event => setWalmart(event.target.value)} /></label>}
      </fieldset>
      <fieldset disabled={locked} className="space-y-2"><legend className={DIALOG_SECTION_LABEL_CLASS + ' mb-2'}>{COPY.shadow}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.values(SHADOW_PRESETS).map(preset => { const on = shadow === preset.id; const off = preset.id !== 'none'; return <label className={card(on, off, true)} key={preset.id}><input className="sr-only" type="radio" name="shadow" checked={on} disabled={off} aria-describedby={off ? 'marketplace-shadow-reason' : undefined} onChange={() => setShadow(preset.id)} />
          <ShadowSample id={preset.id} /><span className="min-w-0 text-[12px] font-medium leading-tight">{SHADOW_LABELS[preset.id]}</span>{on && <CheckBadge />}</label>; })}</div>
        <p className="text-[11px] text-muted" id="marketplace-shadow-reason">{COPY.shadowRefusal}</p></fieldset>
      {error && !cutoutFailed && <p role="alert" className="rounded bg-danger-surface px-3 py-2 text-primary">{error}</p>}
      <DialogDetails summary={COPY.howItWorks}><div className="space-y-1 text-[11px] text-muted"><p>{COPY.worker}</p>{supportsDirectoryPicker() && <p>{COPY.folderBound(DIRECTORY_SCAN_MAX_DEPTH, DIRECTORY_SCAN_MAX_FILES)}</p>}</div></DialogDetails>
      {result && <section className="space-y-2"><h3 ref={results} tabIndex={-1} className={'focus-ring ' + DIALOG_SECTION_LABEL_CLASS}>{COPY.results}</h3>
        {setNotes(result.report.set).map(note => <p className="text-[12px] text-secondary" key={note.profileId}>{profileLabel(note.profileId)}: {note.text}</p>)}
        <div role="list" className="grid items-start gap-2 sm:grid-cols-2">{cards.map((card, index) => {
          const reasons = card.output ? ruleReasons(card.output.verdict) : [];
          const kept = items.some(entry => entry.item.keepBackground && entry.item.path === card.image.source.path);
          const Glyph = VERDICT_GLYPHS[card.verdict];
          return <article role="listitem" data-marketplace-verdict={card.verdict} className="flex min-w-0 gap-3 rounded-floating bg-control-fill p-3" key={`${card.name}-${index}`}>
            {card.output && urls[card.output.path] ? <img className="h-20 w-20 shrink-0 rounded bg-white object-contain" src={urls[card.output.path]} alt="" /> : <span aria-hidden="true" className="flex h-20 w-20 shrink-0 items-center justify-center rounded bg-control-fill-hover text-muted"><ImageIcon className="h-4 w-4" /></span>}
            <div className="min-w-0 flex-1 space-y-1"><p className="break-all text-[13px] font-medium leading-tight">{card.name}</p>
              {card.output && <p className="text-[11px] text-muted">{profileLabel(card.output.profileId)}</p>}
              <p className="flex items-center gap-1.5 text-[12px] font-medium"><Glyph aria-hidden="true" className={'h-3.5 w-3.5 shrink-0 ' + VERDICT_TONES[card.verdict]} strokeWidth={2} /><span>{COPY[card.verdict]}</span></p>
              {kept && <p className="text-[11px] text-secondary">{COPY.keptBackground}</p>}
              {card.image.error && <p className="text-[12px] text-secondary">{marketplaceImageErrorCopy(card.image.error)}</p>}
              {reasons.length > 0 && <><ul className="space-y-0.5 text-[12px] text-secondary">{reasons.map(reason => <li key={reason.rule}>{reason.help}</li>)}</ul>
                <DialogDetails summary={COPY.measurements}><ul className="space-y-0.5 break-words text-[11px] text-muted">{reasons.map(reason => <li key={reason.rule}>{reason.label}: {reason.value} — {reason.limit}</li>)}</ul></DialogDetails></>}
            </div></article>; })}</div>
        {result.skipped.map(({ item, reason }, index) => <p className="text-[12px] text-secondary" key={`${item.id}-${index}`}>{item.name}: {COPY.skipped} — {SKIP_LABELS[reason]}</p>)}<p className="text-[11px] text-muted">{COPY.notChecked}</p>
        <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.export}</h3>{result.report.summary.warned > 0 && <Checkbox label={COPY.includeWarnings} checked={includeWarnings} onChange={event => setIncludeWarnings(event.target.checked)} />}{!canDownload && <p className="text-[12px] text-secondary">{result.report.summary.warned > 0 ? COPY.nonePassedButWarned : COPY.nonePassed}</p>}<div className="flex flex-wrap gap-2"><button className={secondary} onClick={() => downloadBlob(new Blob([JSON.stringify(downloadableMarketplaceReport(result), null, 2)], { type: 'application/json' }), 'marketplace-report.json')}>{COPY.report}</button>{keptOutputs.map(({ name, blob }) => <button key={name} className={secondary} onClick={() => downloadBlob(blob!, name)}>{COPY.downloadKept(name)}</button>)}{documentOutputs.map(({ output, name, blob }) => <button key={output.path} className={secondary} disabled={locked || !canvasActions?.canAddDocumentTab} aria-describedby={!canvasActions?.canAddDocumentTab ? 'marketplace-tab-limit' : undefined} onClick={() => void openResult(blob!, name)}>{documentOutputs.length === 1 ? COPY.openResult : COPY.openNamedResult(profileLabel(output.profileId))}</button>)}</div>{documentOutputs.length > 0 && !canvasActions?.canAddDocumentTab && <p className="text-[11px] text-muted" id="marketplace-tab-limit">{COPY.tabLimit}</p>}
      </section>}
    </div>
  </Dialog>;
}

function CheckBadge() {
  return <span aria-hidden="true" className="absolute right-2 top-2 flex h-4 w-4 animate-pop-in items-center justify-center rounded-full bg-action text-on-action"><Check className="h-2.5 w-2.5" strokeWidth={3} /></span>;
}

/** A synthetic product (a bottle shape) on white, drawn with the preset's kind of shadow. Not a photo. */
function ShadowSample({ id }: { id: ShadowPresetId }) {
  const filter = `marketplace-shadow-${id}`;
  return <svg aria-hidden="true" className="h-9 w-9 shrink-0 rounded bg-white" viewBox="12 0 56 56" preserveAspectRatio="xMidYMid meet">
    <defs><filter id={filter} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={id === 'contact-firm' ? 1 : id === 'drop-soft' ? 3 : 2} /></filter></defs>
    {id === 'contact-soft' && <ellipse cx="40" cy="47" rx="13" ry="3" fill="#000" opacity="0.28" filter={`url(#${filter})`} />}
    {id === 'contact-firm' && <ellipse cx="40" cy="47" rx="11" ry="2" fill="#000" opacity="0.5" filter={`url(#${filter})`} />}
    {id === 'drop-soft' && <g filter={`url(#${filter})`} opacity="0.25"><path d="M35 12h10v6l4 5v25H31V23l4-5z" fill="#000" transform="translate(5 3) skewX(-12)" /><ellipse cx="40" cy="47" rx="12" ry="2.5" fill="#000" /></g>}
    <path d="M35 10h10v6l4 5v26H31V21l4-5z" fill="#8e8e93" /><rect x="34" y="6" width="12" height="5" rx="1" fill="#636366" /><rect x="33" y="27" width="14" height="10" rx="1" fill="#e5e5ea" />
  </svg>;
}
