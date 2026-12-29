import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LIMITS, pendingOutcomes, type Outcome } from '@/lib/export/pngSizePack/contract';
import { PackSession, createPackWorker, createZipWorker, type PackState, type PackWorker } from '@/lib/export/pngSizePack/session';
import { deliverDirectory, makeIntent, streamPackToDirectory, type DeliveryReceipt } from '@/lib/export/pngSizePack/delivery';
import { browserDirectory } from '@/lib/export/pngSizePack/browserDirectory';
import { isZipReply } from '@/lib/export/pngSizePack/workerProtocol';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import type { ImageSizePackSurfaceProps } from '@/ui/projects/ImageSizePackOwner';
import { Check, Circle, Images, Plus, TriangleAlert, X } from 'lucide-react';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Switch } from '@/ui/primitives/Switch';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useThrottledLiveAnnouncement } from '@/ui/hooks/useThrottledLiveAnnouncement';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { COPY, heldReason } from './copy';
import { copiesWithRoom, outputKey, readyRows, resultBinding, selectedOutputs, targetErrors, toTargets, type Selection, type TargetDraft, type TargetField } from './model';

const secondary = BUTTON_SECONDARY_LARGE;
const quiet = 'btn btn-ghost focus-ring mo-press min-h-8 rounded px-3 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';
const input = TEXT_FIELD_CLASS.dialog + ' mt-1';
const primary = DIALOG_SUBMIT_BUTTON_CLASS;

/** A box with the target's aspect ratio, `side` px on its longer side. */
function Shape({ width, height, side }: { width: number; height: number; side: number }) {
  const scale = side / Math.max(width, height);
  return <span className="block rounded-[3px] border-[1.5px] border-accent bg-accent-surface" style={{ width: Math.max(4, Math.round(width * scale)), height: Math.max(4, Math.round(height * scale)) }} />;
}
/**
 * One prepared copy, drawn as its shape and named by its size. Not a picture of the output: decoding every
 * row would hold up to 192 full-size images beside the one active preview the memory budget reserves for.
 */
function OutputLabel({ row, detail, reason }: { row: Outcome; detail: string; reason?: string }) {
  return <span className="flex min-w-0 items-center gap-3">
    <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center ${row.state === 'ready' ? '' : 'opacity-dim'}`}><Shape width={row.target.width} height={row.target.height} side={26} /></span>
    <span className="min-w-0"><span className="block break-words text-[12px]">{row.target.name}</span>
      <span className="block text-[11px] tabular-nums text-muted">{COPY.dimensions(row.target.width, row.target.height)} · {detail}</span>
      {reason ? <span className="block text-[11px] text-secondary">{reason}</span> : null}</span>
  </span>;
}
/** The size's shape at a glance: a box with the target's aspect ratio and its W × H. */
function AspectBox({ width, height }: { width: number; height: number }) {
  const valid = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  return <div aria-hidden="true" className="flex w-14 shrink-0 flex-col items-center gap-1 pt-1">
    <div className="flex h-12 w-12 items-center justify-center">
      {valid ? <Shape width={width} height={height} side={44} />
        : <div className="h-8 w-8 rounded-[3px] border-[1.5px] border-dashed border-hairline" />}
    </div>
    <span className="text-center text-[11px] leading-3 tabular-nums text-muted">{valid ? `${width} × ${height}` : '–'}</span>
  </div>;
}
/** A count that ticks: drawn on every tick, spoken at its start, each quarter and at most every five seconds. Give it a mounted live region. */
function CountLine({ text, done, total, className }: { text: string; done: number; total: number; className?: string }) {
  const spoken = useThrottledLiveAnnouncement({ phase: 'counting', text, progress: total ? done / total : null });
  return <><p aria-hidden="true" className={className}>{text}</p><span className="sr-only">{spoken}</span></>;
}
/** What each selected file came to: the summary first, every file name behind a disclosure unless one needs a look. */
function Receipt({ receipt }: { receipt: DeliveryReceipt }) {
  const requested = receipt.files.every(file => file.state === 'download-requested');
  const saved = receipt.files.filter(file => file.state === 'saved').length;
  const settled = requested || (!receipt.error && saved === receipt.files.length);
  const icon = receipt.error ? <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-ask" /> : settled ? <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-primary" /> : null;
  return <div data-size-pack-receipt={receipt.error ? 'error' : settled ? 'done' : 'saving'} className="space-y-1 rounded-floating border border-hairline bg-control-fill p-3">
    {/* The outcome only: the file list below changes with every file, and in here all of it would be read again each time. */}
    <div className="space-y-1" role="status">
      {receipt.error || settled ? <p className="flex items-center gap-2 font-medium">{icon}{requested ? COPY.zipRequested(receipt.files.length) : COPY.savedCount(saved, receipt.files.length)}</p>
        : <CountLine className="font-medium" done={saved} text={COPY.savedCount(saved, receipt.files.length)} total={receipt.files.length} />}
      {receipt.error ? <p>{COPY.deliveryError(receipt.error)}</p> : null}
    </div>
    <p className="break-all text-secondary">{receipt.directory}</p>
    {requested ? <p className="text-[11px] text-muted">{COPY.zipFact}</p> : null}
    <DialogDetails key={receipt.error ? 'error' : 'files'} defaultOpen={!!receipt.error} summary={COPY.receiptFiles}><ul className="max-h-32 space-y-0.5 overflow-y-auto break-all text-[11px] text-secondary">{receipt.files.map(file => <li key={file.filename}>{file.filename} · {file.state === 'saved' ? COPY.saved : file.state === 'uncertain' ? COPY.uncertain : file.state === 'download-requested' ? COPY.downloaded : COPY.unwritten}</li>)}</ul></DialogDetails>
  </div>;
}
const initialTargets: TargetDraft[] = [{ name: 'Square', width: '600', height: '600' }];

export function ImageSizePack({ onClose, registerClose }: ImageSizePackSurfaceProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [targets, setTargets] = useState<TargetDraft[]>(initialTargets);
  // A blank field is not a mistake until Prepare is tried; a typed one is checked as it is typed.
  const [tried, setTried] = useState(false);
  const focusAfterSizes = useRef<string | null>(null);
  const [srgb, setSrgb] = useState(false);
  const [state, setState] = useState<PackState>({ generation: '', running: false, outcomes: [] });
  const [notice, setNotice] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [inspection, setInspection] = useState(0);
  const [previewHeight, setPreviewHeight] = useState(2);
  const resultsViewport = useRef<HTMLDivElement>(null);
  const previewStage = useRef<HTMLDivElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const wasLocked = useRef(false);
  const pressedPreview = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<'fit' | 'native'>('fit');
  const [dragging, setDragging] = useState(false);
  // null until the person ticks, unticks or clears: every ready copy counts as selected.
  const [selected, setSelected] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<DeliveryReceipt | null>(null);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  const results = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const delivery = useRef<{ active: boolean } | null>(null);
  const streamWorker = useRef<PackWorker | null>(null);
  const zipWorker = useRef<Worker | null>(null);
  const cancelZip = useRef<(() => void) | null>(null);
  const downloadUrls = useRef<string[]>([]);
  const session = useRef<PackSession | null>(null);

  const active = state.outcomes.find(row => row.id === activeId && row.state === 'ready');
  const stopDelivery = () => { if (delivery.current) delivery.current.active = false; streamWorker.current?.terminate(); streamWorker.current = null; zipWorker.current?.terminate(); zipWorker.current = null; cancelZip.current?.(); cancelZip.current = null; };
  const revoke = (clear = true) => {
    stopDelivery(); downloadUrls.current.forEach(URL.revokeObjectURL); downloadUrls.current = []; session.current!.revoke('stopped', clear); setSelected(null); setActiveId(null); setNotice('');
  };
  useLayoutEffect(() => {
    mounted.current = true;
    session.current = new PackSession(setState, createPackWorker);
    return () => {
    mounted.current = false;
    if (delivery.current) delivery.current.active = false;
    streamWorker.current?.terminate(); zipWorker.current?.terminate(); cancelZip.current?.(); session.current?.dispose();
    downloadUrls.current.forEach(URL.revokeObjectURL);
    };
  }, []);
  useEffect(() => {
    if (!active?.bytes) { setPreview(null); return; }
    const next = URL.createObjectURL(new Blob([active.bytes], { type: 'image/png' }));
    setPreview({ bytes: active.bytes, url: next });
    return () => URL.revokeObjectURL(next);
  }, [active?.bytes]);
  useLayoutEffect(() => {
    const viewport = resultsViewport.current, section = results.current;
    if (!viewport || !section) return;
    // The footer and setup/results layout own the available space, including on resize.
    const measure = () => setPreviewHeight(Math.max(2, Math.floor(Math.min(viewport.clientHeight, section.clientHeight))));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport); observer.observe(section);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    // Only an explicit inspection mounts this stage; preparation never moves focus or scroll.
    // The list shortens beside a preview, so the pressed row is brought back into it first.
    if (previewStage.current) pressedPreview.current?.scrollIntoView?.({ block: 'nearest' });
    previewStage.current?.scrollIntoView?.({ block: 'nearest' });
  }, [inspection, preview, previewHeight, mode]);
  useLayoutEffect(() => {
    if (focusAfterSizes.current) document.getElementById(focusAfterSizes.current)?.focus();
    focusAfterSizes.current = null;
  }, [targets.length]);
  const addSize = () => { if (targets.length >= LIMITS.targets) return; revoke(); setTried(false); focusAfterSizes.current = `size-${targets.length}-name`; setTargets(list => [...list, { name: '', width: '', height: '' }]); };
  const removeSize = (index: number) => { revoke(); focusAfterSizes.current = 'size-pack-add'; setTargets(list => list.filter((_, i) => i !== index)); };
  const requestClose = () => {
    revoke();
    if (delivery.current) { setNotice(COPY.closedDelivery); return; }
    onClose();
  };
  useLayoutEffect(() => { registerClose(requestClose); return () => registerClose(null); });
  const choose = (next: File[], skipped = 0) => {
    const note = skipped ? COPY.wrongType(skipped) : '';
    if (!next.length) { if (note) setNotice(note); return; }
    revoke(); setSrgb(false); setFiles(next); setNotice(note);
  };
  const editTarget = (index: number, patch: Partial<TargetDraft>) => { revoke(); setTargets(list => list.map((t, i) => i === index ? { ...t, ...patch } : t)); };
  const selectedRows = selectedOutputs(state, selected);
  const ready = readyRows(state);
  const savedDirectly = state.outcomes.filter(row => row.state === 'ready' && !row.bytes && row.byteLength !== undefined).length;
  const held = state.outcomes.filter(row => row.state === 'held').length;
  const locked = state.running || busy;
  useLayoutEffect(() => {
    if (wasLocked.current === locked) return;
    wasLocked.current = locked;
    // Stop and Prepare replace each other (Stop is keyed, or React would reuse its element and leave a second Enter on
    // Prepare), so whichever had focus takes it off the page with it. Focus anywhere else stays put.
    if (document.activeElement !== document.body) return;
    if (locked) stopButton.current?.focus(); else results.current?.focus({ preventScroll: true });
  }, [locked]);
  const settled = state.outcomes.length > 0 && !state.running;
  const directorySupported = typeof window.showDirectoryPicker === 'function';
  const errors = targetErrors(targets);
  const shownError = (index: number, field: TargetField) => tried || targets[index]![field] ? errors[index]![field] : undefined;
  const selectedBytes = selectedRows.reduce((n, r) => n + (r.bytes?.length ?? 0), 0);
  const reviewKey = (row: Outcome) => `${state.generation}:${row.id}:${row.hash}`;
  const canSelect = () => !delivery.current && !session.current?.state.running && resultBinding(state) !== null && resultBinding(session.current!.state) === resultBinding(state);
  const toggle = (row: Outcome, checked: boolean) => {
    if (!canSelect() || !ready.includes(row)) return;
    const keys = new Set(selectedRows.map(outputKey));
    if (checked) keys.add(outputKey(row)); else keys.delete(outputKey(row));
    setSelected({ binding: resultBinding(state)!, keys: [...keys] });
  };
  const blocked = !files.length ? COPY.needFiles : files.length > LIMITS.sources ? COPY.countLimit : !srgb ? COPY.needSrgb : '';
  const prepare = () => {
    if (blocked) return;
    if (delivery.current || session.current?.state.running) return;
    const invalidIndex = errors.findIndex(error => Object.keys(error).length > 0);
    revoke(); setReceipt(null);
    if (invalidIndex !== -1) {
      setTried(true); setNotice(COPY.invalidTargets);
      const field = (['name', 'width', 'height'] as const).find(field => errors[invalidIndex]![field]);
      document.getElementById(`size-${invalidIndex}-${field}`)?.focus();
      return;
    }
    session.current!.run(files, toTargets(targets));
  };
  const streamToFolder = () => {
    if (blocked) return;
    if (delivery.current || session.current?.state.running) return;
    const invalidIndex = errors.findIndex(error => Object.keys(error).length > 0);
    revoke(); setReceipt(null);
    if (invalidIndex !== -1) {
      setTried(true); setNotice(COPY.invalidTargets);
      const field = (['name', 'width', 'height'] as const).find(field => errors[invalidIndex]![field]);
      document.getElementById(`size-${invalidIndex}-${field}`)?.focus();
      return;
    }
    const operation = { active: true }; delivery.current = operation; setBusy(true); setNotice('');
    const generation = crypto.randomUUID();
    const resolvedTargets = toTargets(targets);
    const live = () => mounted.current && operation.active;
    void (async () => {
      try {
        // Invoke the picker before the first await, within transient user activation.
        const parent = await window.showDirectoryPicker?.({ mode: 'readwrite' });
        if (!live()) return;
        if (!parent) throw new Error('destination-unavailable');
        setState({ generation, running: true, outcomes: pendingOutcomes(files, resolvedTargets) });
        await streamPackToDirectory({
          files,
          targets: resolvedTargets,
          parent: browserDirectory(parent),
          createWorker: createPackWorker,
          isLive: live,
          onWorker: worker => { streamWorker.current = worker; },
          onOutcome: outcome => {
            if (!mounted.current) return;
            setState(current => current.generation !== generation ? current
              : { ...current, outcomes: current.outcomes.map(row => row.id === outcome.id ? outcome : row) });
          },
          onReceipt: result => { if (mounted.current) setReceipt(result); },
        });
        if (mounted.current) {
          setState(current => current.generation !== generation ? current : {
            ...current, running: false,
            outcomes: current.outcomes.map(row => row.state === 'pending' ? { ...row, state: 'held', reason: operation.active ? 'processing-failed' : 'stopped' } : row),
          });
        }
      } catch (error) {
        if (mounted.current && operation.active) setNotice(error instanceof DOMException && error.name === 'AbortError' ? '' : COPY.deliveryStartError);
      } finally {
        streamWorker.current?.terminate(); streamWorker.current = null;
        if (delivery.current === operation) delivery.current = null;
        if (mounted.current) setBusy(false);
      }
    })();
  };
  const startDelivery = (kind: 'directory' | 'zip') => {
    if (!canSelect() || !selectedRows.length) return;
    const operation = { active: true }; delivery.current = operation; setBusy(true); setReceipt(null); setNotice('');
    const generation = state.generation, rows = selectedRows;
    const live = () => mounted.current && operation.active && session.current?.state.generation === generation;
    void (async () => {
      let localZipWorker: Worker | null = null;
      try {
        // Invoke the picker before the first await, within transient user activation.
        const destination = kind === 'directory' ? window.showDirectoryPicker?.({ mode: 'readwrite' }) : undefined;
        const [intent, parent] = await Promise.all([makeIntent(generation, rows), destination]);
        if (!live()) return;
        if (kind === 'directory') {
          if (!parent) throw new Error('destination-unavailable');
          await deliverDirectory(intent, browserDirectory(parent), live, result => { if (mounted.current) setReceipt(result); });
        } else {
          const worker = createZipWorker();
          zipWorker.current = worker; localZipWorker = worker;
          const zip = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
            cancelZip.current = () => reject(new Error('stopped'));
            worker.onmessage = (event: MessageEvent<{ id: string; zip: Uint8Array<ArrayBuffer> } | { id: string; failed: true }>) => {
              if (!isZipReply(event.data)) { reject(new Error('zip-failed')); return; }
              if (event.data.id !== intent.id) return;
              if ('failed' in event.data) reject(new Error('zip-failed')); else resolve(event.data.zip);
            };
            worker.onerror = () => reject(new Error('zip-failed'));
            worker.postMessage({ ...intent, task: 'zip' });
          });
          worker.terminate(); zipWorker.current = null; cancelZip.current = null;
          if (!live()) return;
          const downloadUrl = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
          downloadUrls.current.forEach(URL.revokeObjectURL); downloadUrls.current = [downloadUrl];
          const anchor = document.createElement('a'); anchor.href = downloadUrl; anchor.download = `image-sizes-${intent.id}.zip`;
          document.body.append(anchor); anchor.click(); anchor.remove();
          setReceipt({ directory: anchor.download, digest: intent.digest, files: intent.files.map(file => ({ filename: file.filename, state: 'download-requested' })) });
        }
      } catch (error) {
        if (mounted.current && operation.active) setNotice(error instanceof DOMException && error.name === 'AbortError' ? '' : COPY.deliveryStartError);
      } finally {
        localZipWorker?.terminate();
        if (zipWorker.current === localZipWorker) { zipWorker.current = null; cancelZip.current = null; }
        if (delivery.current === operation) delivery.current = null;
        if (mounted.current) setBusy(false);
      }
    })();
  };
  const sources = files.map((_, index) => state.outcomes.filter(row => row.sourceIndex === index)).filter(rows => rows.length > 0);
  const done = state.outcomes.filter(row => row.state !== 'pending').length;
  // The owner's surface widens to the results layout once there is something to prepare; until then the empty
  // results column is not drawn.
  const expanded = files.length > 0 || state.outcomes.length > 0;
  return <div data-image-size-pack-expanded={expanded || undefined} className="-mx-4 -mb-4 flex min-h-0 flex-1 flex-col gap-3 overflow-hidden text-[12px] text-primary">
    <div ref={resultsViewport} className={`grid min-h-0 flex-1 gap-4 overflow-y-auto px-4 md:overflow-hidden ${expanded ? 'md:grid-cols-[290px_minmax(0,1fr)]' : ''}`}>
      <section className="min-w-0 space-y-4 md:-mr-2 md:overflow-y-auto md:pr-2" aria-label={COPY.targets}>
        <fieldset disabled={locked} className="min-w-0 space-y-4">
          <input hidden disabled={locked} tabIndex={-1} aria-label={COPY.choose} ref={fileInput} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" multiple onChange={event => {
            const next = Array.from(event.target.files ?? []); event.target.value = ''; choose(next);
          }} />
          <div data-image-size-pack-drop-zone="" className={`rounded-floating border border-dashed transition-colors duration-150 ease-pro ${dragging ? 'border-accent bg-accent-surface' : 'border-hairline bg-control-fill'}`}
            onDragOver={event => { if (locked || !event.dataTransfer?.types.includes('Files')) return; event.preventDefault(); setDragging(true); }}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
            onDrop={event => { event.preventDefault(); setDragging(false); if (locked) return; const all = Array.from(event.dataTransfer?.files ?? []), usable = all.filter(file => /^image\/(png|jpeg)$/.test(file.type) || /\.(png|jpe?g)$/i.test(file.name)); choose(usable, all.length - usable.length); }}>
            {files.length ? <div className="flex items-center gap-3 p-3">
              <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-accent-surface text-accent"><Images className="h-4 w-4" /></span>
              <span className="mr-auto text-[13px] font-medium tabular-nums">{COPY.files(files.length)}</span>
              <button className={`${secondary} whitespace-nowrap`} type="button" onClick={() => fileInput.current?.click()}>{COPY.replace}</button>
            </div> : <DialogEmptyState spot="photoDrop" message={COPY.dropHint} action={<button className={secondary} type="button" onClick={() => fileInput.current?.click()}>{COPY.choose}</button>} />}
          </div>
          {files.length ? <DialogDetails summary={COPY.sourceDetails}>
            <ul className="max-h-28 overflow-auto pb-2 text-[11px] text-secondary">{files.map((file, i) => <li className="break-all" key={i}>{COPY.source(i, file.name)}{files.filter(f => f.name === file.name).length > 1 ? <span className="block">{COPY.duplicateName}</span> : null}</li>)}</ul>
          </DialogDetails> : null}
          <Switch className="w-full rounded-floating bg-control-fill px-3 py-2" label={COPY.srgbLabel} description={COPY.srgb} checked={srgb} onChange={e => { revoke(); setSrgb(e.target.checked); }} />
          <div className="space-y-2">
            <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.targets}</h3>
            {targets.map((target, index) => <fieldset key={index} aria-label={COPY.sizeGroup(index)} className="relative flex gap-3 rounded-floating bg-control-fill p-3">
              <AspectBox width={Number(target.width)} height={Number(target.height)} />
              <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
                {(['name', 'width', 'height'] as TargetField[]).map(field => { const error = shownError(index, field); return <label className={`${field !== 'name' ? '' : targets.length > 1 ? 'col-span-2 pr-8' : 'col-span-2'} block text-[11px] text-muted`} key={field}>{COPY[field]}
                  <input id={`size-${index}-${field}`} className={`${input} ${field === 'name' ? '' : 'text-right tabular-nums'}`} aria-label={`${COPY[field]} ${index + 1}`} inputMode={field === 'name' ? 'text' : 'numeric'} value={target[field]}
                    aria-invalid={!!error} aria-describedby={error ? `error-${index}-${field}` : undefined}
                    onChange={e => editTarget(index, { [field]: e.target.value })} />
                  {error ? <span id={`error-${index}-${field}`} className="mt-1 block text-ai-error-raised">{COPY.targetErrors[error]}</span> : null}
                </label>; })}
              </div>
              {targets.length > 1 ? <Tooltip content={COPY.removeSize(index)} side="left"><button type="button" className="focus-ring absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={COPY.removeSize(index)} onClick={() => removeSize(index)}><X aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip> : null}
            </fieldset>)}
            <button id="size-pack-add" type="button" className={`${secondary} inline-flex items-center gap-1.5`} {...busyRefusal(targets.length >= LIMITS.targets, addSize, targets.length >= LIMITS.targets ? COPY.sizeLimit : undefined)}><Plus aria-hidden="true" className="h-3.5 w-3.5" />{COPY.add}</button>
          </div>
          <DialogDetails summary={COPY.formatDetails}><p className="text-[11px] leading-5 text-muted">{COPY.scope}</p></DialogDetails>
        </fieldset>
      </section>
      <section ref={results} tabIndex={-1} hidden={!expanded} className="min-w-0 space-y-3 outline-none md:overflow-y-auto" aria-label={COPY.preview}>
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          <p className="mr-auto text-secondary">{!settled ? COPY.selectionHint : ready.length ? COPY.selectionReadyHint : savedDirectly > 0 ? COPY.streamDoneHint : COPY.noneReady}</p>
          {settled && ready.length ? <>
            <button type="button" className={quiet} {...busyRefusal(busy || !selectedRows.length, () => { if (canSelect()) setSelected({ binding: resultBinding(state)!, keys: [] }); })}>{COPY.clearSelection}</button>
            <button type="button" className={secondary} {...busyRefusal(busy || selectedRows.length === ready.length, () => { if (canSelect()) setSelected({ binding: resultBinding(state)!, keys: ready.map(outputKey) }); })}>{COPY.allReady(ready.length)}</button>
          </> : null}
        </div>
        {receipt ? <Receipt receipt={receipt} /> : null}
        {state.outcomes.length ? <ul data-size-pack-results="" aria-label={COPY.results} className={`space-y-2 overflow-y-auto pb-2 ${active ? 'max-h-60' : ''}`}>
          {sources.map(rows => { const first = rows[0]!; const duplicateOf = rows.find(row => row.duplicateOf !== undefined)?.duplicateOf; return <li key={first.sourceIndex} className="rounded-floating bg-control-fill px-3 py-2">
            <p className="flex min-w-0 items-baseline gap-2"><span className="min-w-0 break-words text-[13px] font-medium">{first.sourceName}</span><span className="shrink-0 text-[11px] tabular-nums text-muted">{COPY.photo(first.sourceIndex)}</span></p>
            {duplicateOf !== undefined ? <p className="text-[11px] text-muted">{COPY.duplicate(duplicateOf)}</p> : null}
            <ul className="mt-1 divide-y divide-hairline">{rows.map(row => <li key={row.id} data-size-pack-row={row.state} className="flex min-h-11 items-center gap-3 py-1">
              {row.state === 'ready' && row.bytes ? <Checkbox aria-label={COPY.selectOutput(row.filename!)} checked={selectedRows.includes(row)} className="min-w-0 flex-1" disabled={locked || !ready.includes(row)} label={<OutputLabel row={row} detail={COPY.bytes(row.bytes.length)} />} onChange={event => toggle(row, event.target.checked)} rowClassName="min-h-9" />
                : row.state === 'ready' ? <div className="flex min-w-0 flex-1 items-center gap-2"><span aria-hidden="true" className="flex w-4 shrink-0 justify-center"><Check className="h-3.5 w-3.5 text-primary" /></span><OutputLabel row={row} detail={`${COPY.bytes(row.byteLength ?? 0)} · ${COPY.saved}`} /></div>
                : <div className="flex min-w-0 flex-1 items-center gap-2"><span aria-hidden="true" className="flex w-4 shrink-0 justify-center">{row.state === 'held' ? <TriangleAlert className="h-3.5 w-3.5 text-ask" /> : <Circle className="h-3 w-3 text-muted" />}</span><OutputLabel row={row} detail={row.state === 'held' ? COPY.held : COPY.pending} reason={row.reason ? heldReason(row.reason) : undefined} /></div>}
              {row.state === 'ready' && row.bytes ? <button className={`${secondary} shrink-0 aria-pressed:bg-active`} aria-label={COPY.inspect(row.filename!)} aria-pressed={activeId === row.id} type="button"
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                  event.preventDefault();
                  const buttons = Array.from(event.currentTarget.closest('[data-size-pack-results]')!.querySelectorAll('button'));
                  const index = buttons.indexOf(event.currentTarget);
                  buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
                }} onClick={event => { pressedPreview.current = event.currentTarget; if (activeId === row.id) { setActiveId(null); return; } setActiveId(row.id); setMode('fit'); setInspection(n => n + 1); }}>{COPY.previewAction}</button> : null}
            </li>)}</ul>
          </li>; })}
        </ul> : null}
        {active && preview && preview.bytes === active.bytes ? <>
          <div className="flex items-center gap-3">
            <p className="mr-auto min-w-0 truncate text-secondary" title={active.filename}>{active.filename}</p>
            <ToggleGroup label={COPY.previewSize} value={mode} items={[{ value: 'fit', label: COPY.fit }, { value: 'native', label: COPY.native }]} onValueChange={next => { setMode(next === 'native' ? 'native' : 'fit'); setInspection(n => n + 1); }} />
          </div>
          <div ref={previewStage} style={{ height: previewHeight }} tabIndex={0} role="region" aria-label={COPY.preview} className={`focus-ring overflow-auto rounded bg-canvas ${mode === 'fit' ? 'flex items-center justify-center' : ''}`}>
            <img key={`${reviewKey(active)}:${mode}`} src={preview.url} alt={`${COPY.source(active.sourceIndex, active.sourceName)} · ${active.target.name}`} width={active.target.width} height={active.target.height}
              className={mode === 'fit' ? 'max-h-full max-w-full shrink-0 object-contain' : 'max-w-none'}
              style={mode === 'native' ? { width: active.target.width, height: active.target.height } : { width: 'auto', height: 'auto' }} />
          </div>
        </> : null}
      </section>
    </div>
    <footer role="group" className="flex shrink-0 flex-wrap items-center gap-3 border-t border-hairline bg-dialog-footer px-4 py-3 text-[12px]" aria-label={COPY.delivery}>
      {/* At the far left, never where Prepare and the saves arrive: a late press on Stop must not start one. */}
      {locked ? <button key="stop" ref={stopButton} className={secondary} type="button" onClick={() => { revoke(false); setNotice(busy ? COPY.closedDelivery : COPY.stopped); }}>{COPY.stop}</button> : null}
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <div role="status" aria-live="polite" className="space-y-1">
          {state.running && !busy ? <CountLine className="tabular-nums" done={done} text={COPY.progress(done, state.outcomes.length)} total={state.outcomes.length} />
            : locked || settled ? <p className="tabular-nums">{busy ? (delivery.current?.active ? (state.running ? COPY.progress(done, state.outcomes.length) : COPY.delivering) : COPY.closedDelivery) : selectedRows.length ? COPY.selected(selectedRows.length, selectedBytes, held) : savedDirectly > 0 ? COPY.savedDirectly(savedDirectly, held) : COPY.counts(ready.length, held)}</p>
            : blocked ? null : <p className="tabular-nums">{(() => {
              const total = files.length * targets.length;
              const room = errors.some(error => Object.keys(error).length > 0) ? undefined : copiesWithRoom(files.length, toTargets(targets));
              return directorySupported && room !== undefined && room < total ? COPY.planStream(total, room) : COPY.plan(total, room);
            })()}</p>}
          {notice ? <p className="text-secondary">{notice}</p> : null}
        </div>
        {state.running ? <>
          <div role="progressbar" aria-label={COPY.preparing} aria-valuemin={0} aria-valuemax={state.outcomes.length} aria-valuenow={done} className="w-full max-w-80">
            <PhotoArches done={done} failed={held} total={state.outcomes.length} />
          </div>
          <p className="text-[11px] text-muted">{COPY.setupLocked}</p>
        </> : null}
        {!locked && blocked ? <p id="size-pack-prepare-why" className="text-secondary">{blocked}</p> : null}
      </div>
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        {locked ? null : <>
          {directorySupported && !ready.length ? <button type="button" className={secondary} aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? 'size-pack-prepare-why' : undefined} onClick={streamToFolder}>{COPY.prepareToFolder}</button> : null}
          <button type="button" className={settled && ready.length > 0 ? secondary : primary} aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? 'size-pack-prepare-why' : undefined} onClick={prepare}>{COPY.prepare(targets.length)}</button>
          {ready.length > 0 ? <>
            <button className={directorySupported ? secondary : primary} type="button" {...busyRefusal(!selectedRows.length, () => startDelivery('zip'), selectedRows.length ? undefined : COPY.selectFirst)}>{COPY.zip}</button>
            {directorySupported ? <button className={primary} type="button" {...busyRefusal(!selectedRows.length, () => startDelivery('directory'), selectedRows.length ? undefined : COPY.selectFirst)}>{COPY.directory}</button> : null}
          </> : null}
        </>}
      </div>
    </footer>
  </div>;
}
