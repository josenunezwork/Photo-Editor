import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LIMITS, type Outcome } from '@/lib/export/pngSizePack/contract';
import { PackSession, createPackWorker, createZipWorker, type PackState } from '@/lib/export/pngSizePack/session';
import { deliverDirectory, makeIntent, type DeliveryReceipt } from '@/lib/export/pngSizePack/delivery';
import { browserDirectory } from '@/lib/export/pngSizePack/browserDirectory';
import { isZipReply } from '@/lib/export/pngSizePack/workerProtocol';
import type { ImageSizePackSurfaceProps } from '@/ui/projects/ImageSizePackOwner';
import { COPY, heldReason } from './copy';
import { outputKey, readyRows, resultBinding, selectedOutputs, targetErrors, toTargets, type Selection, type TargetDraft, type TargetField } from './model';

const button = 'focus-ring min-h-11 rounded border border-border px-3 text-xs text-primary hover:bg-hover disabled:opacity-40';
const input = 'focus-ring min-h-11 w-full min-w-0 rounded border border-control bg-input px-2 text-sm text-primary';
const primary = `${button} border-action-border bg-action text-white hover:bg-action-hover`;
const initialTargets: TargetDraft[] = [{ name: 'Square', width: '600', height: '600' }];

export function ImageSizePack({ onClose, registerClose }: ImageSizePackSurfaceProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [targets, setTargets] = useState<TargetDraft[]>(initialTargets);
  const [srgb, setSrgb] = useState(false);
  const [state, setState] = useState<PackState>({ generation: '', running: false, outcomes: [] });
  const [notice, setNotice] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [inspection, setInspection] = useState(0);
  const [previewHeight, setPreviewHeight] = useState(2);
  const resultsViewport = useRef<HTMLDivElement>(null);
  const previewStage = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'fit' | 'native'>('fit');
  const [visits, setVisits] = useState<Record<string, { fit?: true; native?: true }>>({});
  const [selected, setSelected] = useState<Selection | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<DeliveryReceipt | null>(null);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  const results = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const delivery = useRef<{ active: boolean } | null>(null);
  const zipWorker = useRef<Worker | null>(null);
  const cancelZip = useRef<(() => void) | null>(null);
  const downloadUrls = useRef<string[]>([]);
  const session = useRef<PackSession | null>(null);

  const active = state.outcomes.find(row => row.id === activeId && row.state === 'ready');
  const current = useRef({ generation: state.generation, activeId, mode });
  current.current = { generation: state.generation, activeId, mode };
  const stopDelivery = () => { if (delivery.current) delivery.current.active = false; zipWorker.current?.terminate(); zipWorker.current = null; cancelZip.current?.(); cancelZip.current = null; };
  const revoke = (clear = true) => {
    stopDelivery(); downloadUrls.current.forEach(URL.revokeObjectURL); downloadUrls.current = []; session.current!.revoke('stopped', clear); setSelected(null); setVisits({}); setActiveId(null); setNotice('');
  };
  useLayoutEffect(() => {
    mounted.current = true;
    session.current = new PackSession(setState, createPackWorker);
    return () => {
    mounted.current = false;
    if (delivery.current) delivery.current.active = false;
    zipWorker.current?.terminate(); cancelZip.current?.(); session.current?.dispose();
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
    previewStage.current?.scrollIntoView?.({ block: 'nearest' });
  }, [inspection, preview, previewHeight, mode]);
  const requestClose = () => {
    revoke();
    if (delivery.current) { setNotice(COPY.closedDelivery); return; }
    onClose();
  };
  useLayoutEffect(() => { registerClose(requestClose); return () => registerClose(null); });
  const editTarget = (index: number, patch: Partial<TargetDraft>) => { revoke(); setTargets(list => list.map((t, i) => i === index ? { ...t, ...patch } : t)); };
  const selectedRows = selectedOutputs(state, selected);
  const ready = readyRows(state);
  const held = state.outcomes.filter(row => row.state === 'held').length;
  const locked = state.running || busy;
  const settled = state.outcomes.length > 0 && !state.running;
  const directorySupported = typeof window.showDirectoryPicker === 'function';
  const errors = targetErrors(targets);
  const selectedBytes = selectedRows.reduce((n, r) => n + (r.bytes?.length ?? 0), 0);
  const reviewKey = (row: Outcome) => `${state.generation}:${row.id}:${row.hash}`;
  const canSelect = () => !delivery.current && !session.current?.state.running && resultBinding(state) !== null && resultBinding(session.current!.state) === resultBinding(state);
  const toggle = (row: Outcome, checked: boolean) => {
    if (!canSelect() || !ready.includes(row)) return;
    const keys = new Set(selectedRows.map(outputKey));
    if (checked) keys.add(outputKey(row)); else keys.delete(outputKey(row));
    setSelected({ binding: resultBinding(state)!, keys: [...keys] });
  };
  const prepare = () => {
    if (delivery.current || session.current?.state.running) return;
    const invalidIndex = errors.findIndex(error => Object.keys(error).length > 0);
    revoke(); setReceipt(null);
    if (invalidIndex !== -1) {
      setNotice(COPY.invalidTargets);
      const field = (['name', 'width', 'height'] as const).find(field => errors[invalidIndex]![field]);
      document.getElementById(`size-${invalidIndex}-${field}`)?.focus();
      return;
    }
    session.current!.run(files, toTargets(targets));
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
  const done = state.outcomes.filter(row => row.state !== 'pending').length;
  // The owner's surface widens to the results layout once there is something to prepare; until then the empty
  // results column is not drawn.
  const expanded = files.length > 0 || state.outcomes.length > 0;
  return <div data-image-size-pack-expanded={expanded || undefined} className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden text-xs text-primary">
    <p className="shrink-0 text-secondary">{COPY.intro}</p>
    <div ref={resultsViewport} className={`grid min-h-0 flex-1 gap-4 overflow-y-auto md:overflow-hidden ${expanded ? 'md:grid-cols-[290px_minmax(0,1fr)]' : ''}`}>
      <section className="min-w-0 space-y-3 md:overflow-y-auto md:pr-2" aria-label={COPY.targets}>
        <fieldset disabled={locked} className="min-w-0 space-y-3">
          <button className={button} type="button" onClick={() => fileInput.current?.click()}>{files.length ? COPY.replace : COPY.choose}</button>
          <input hidden disabled={locked} tabIndex={-1} aria-label={COPY.choose} ref={fileInput} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" multiple onChange={event => {
            const next = Array.from(event.target.files ?? []); event.target.value = ''; if (!next.length) return;
            revoke(); setSrgb(false); setFiles(next);
            if (next.length > LIMITS.sources) setNotice(COPY.countLimit);
          }} />
          <details><summary className="focus-ring cursor-pointer py-2">{COPY.sourceDetails} · {COPY.files(files.length)}</summary>
            <ul className="max-h-28 overflow-auto text-secondary">{files.map((file, i) => <li className="break-all" key={i}>{COPY.source(i, file.name)}{files.filter(f => f.name === file.name).length > 1 ? <span className="block">{COPY.duplicateName}</span> : null}</li>)}</ul>
          </details>
          <details><summary className="focus-ring cursor-pointer py-2">{COPY.formatDetails}</summary><p className="leading-5 text-secondary">{COPY.scope}</p></details>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={srgb} onChange={e => { revoke(); setSrgb(e.target.checked); }} />{COPY.srgb}</label>
          <h3 className="font-medium">{COPY.targets}</h3>
          {targets.map((target, index) => <fieldset key={index} className="grid grid-cols-2 gap-2 rounded border border-border p-2">
            {(['name', 'width', 'height'] as TargetField[]).map(field => <label className={field === 'name' ? 'col-span-2 block' : 'block'} key={field}>{COPY[field]}
              <input id={`size-${index}-${field}`} className={input} aria-label={`${COPY[field]} ${index + 1}`} inputMode={field === 'name' ? 'text' : 'numeric'} value={target[field]}
                aria-invalid={!!errors[index]![field]} aria-describedby={errors[index]![field] ? `error-${index}-${field}` : undefined}
                onChange={e => editTarget(index, { [field]: e.target.value })} />
              {errors[index]![field] ? <span id={`error-${index}-${field}`} className="mt-1 block text-secondary">{COPY.targetErrors[errors[index]![field]!]}</span> : null}
            </label>)}
            {targets.length > 1 ? <button type="button" className={button} onClick={() => { revoke(); setTargets(list => list.filter((_, i) => i !== index)); }}>{COPY.remove}</button> : null}
          </fieldset>)}
          <button type="button" className={button} disabled={targets.length >= LIMITS.targets} onClick={() => { revoke(); setTargets(list => [...list, { name: '', width: '', height: '' }]); }}>{COPY.add}</button>
        </fieldset>
      </section>
      <section ref={results} tabIndex={-1} hidden={!expanded} className="min-w-0 space-y-3 outline-none md:overflow-y-auto" aria-label={COPY.preview}>
        <p className="text-secondary">{busy ? COPY.delivering : settled ? COPY.selectionReadyHint : COPY.selectionHint}</p>
        {state.outcomes.length ? <ul aria-label={COPY.progress(done, state.outcomes.length)} className="max-h-60 space-y-1 overflow-y-auto rounded border border-border p-1">
          {state.outcomes.map(row => <li key={row.id} className="rounded border border-border p-2">
            <p className="break-words">{COPY.source(row.sourceIndex, row.sourceName)} · {row.target.name} · {COPY.dimensions(row.target.width, row.target.height)} · {row.state === 'ready' ? COPY.ready : row.state === 'held' ? COPY.held : COPY.pending}</p>
            {row.state === 'ready' ? <div className="flex flex-wrap items-center gap-2">
              <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2"><input type="checkbox" aria-label={COPY.selectOutput(row.filename!)} disabled={locked || !ready.includes(row)} checked={selectedRows.includes(row)} onChange={event => toggle(row, event.target.checked)} /><span className="break-all">{row.filename}</span></label>
              <button className={`${button} ${activeId === row.id ? 'bg-active' : ''}`} aria-label={COPY.inspect(row.filename!)} type="button"
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                  event.preventDefault();
                  const buttons = Array.from(event.currentTarget.closest('ul')!.querySelectorAll('button'));
                  const index = buttons.indexOf(event.currentTarget);
                  buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
                }} onClick={() => { setActiveId(row.id); setMode('fit'); setInspection(n => n + 1); }}>{COPY.preview}</button>
              <p className="w-full text-secondary">{COPY.visits(!!visits[reviewKey(row)]?.fit, !!visits[reviewKey(row)]?.native)}</p>
            </div> : null}
            {row.reason ? <p className="mt-1 text-secondary">{heldReason(row.reason)}</p> : null}
            {row.duplicateOf !== undefined ? <p className="mt-1 text-secondary">{COPY.duplicate(row.duplicateOf)}</p> : null}
          </li>)}
        </ul> : null}
        {active && preview && preview.bytes === active.bytes ? <>
          <div className="flex flex-wrap gap-2">
            <button className={`${button} aria-pressed:border-accent aria-pressed:bg-active`} type="button" aria-pressed={mode === 'fit'} onClick={() => { setMode('fit'); setInspection(n => n + 1); }}>{COPY.fit}</button>
            <button className={`${button} aria-pressed:border-accent aria-pressed:bg-active`} type="button" aria-pressed={mode === 'native'} onClick={() => { setMode('native'); setInspection(n => n + 1); }}>{COPY.native}</button>
          </div>
          <p className="break-all text-secondary">{active.filename}</p>
          <div ref={previewStage} style={{ height: previewHeight }} tabIndex={0} role="region" aria-label={COPY.preview} className={`focus-ring overflow-auto rounded border border-border bg-canvas ${mode === 'fit' ? 'flex items-center justify-center' : ''}`}>
            <img key={`${reviewKey(active)}:${mode}`} src={preview.url} alt={`${COPY.source(active.sourceIndex, active.sourceName)} · ${active.target.name}`} width={active.target.width} height={active.target.height}
              className={mode === 'fit' ? 'max-h-full max-w-full shrink-0 object-contain' : 'max-w-none'}
              style={mode === 'native' ? { width: active.target.width, height: active.target.height } : { width: 'auto', height: 'auto' }}
              onLoad={event => {
                if (!event.currentTarget.isConnected || session.current?.state.generation !== state.generation || current.current.generation !== state.generation || current.current.activeId !== active.id || current.current.mode !== mode) return;
                const key = reviewKey(active); setVisits(previous => ({ ...previous, [key]: { ...previous[key], [mode]: true } }));
              }} />
          </div>
          <p className="text-secondary">{COPY.reviewHint}</p>
        </> : null}
        {receipt ? <div role="status" className="space-y-1 break-all">
          <p>{receipt.directory}</p>
          {receipt.error ? <p>{COPY.deliveryError(receipt.error)}</p> : null}
          <ul>{receipt.files.map(file => <li key={file.filename}>{file.filename} · {file.state === 'saved' ? COPY.saved : file.state === 'uncertain' ? COPY.uncertain : file.state === 'download-requested' ? COPY.downloaded : COPY.unwritten}</li>)}</ul>
        </div> : null}
      </section>
    </div>
    <footer className="shrink-0 space-y-2 border-t border-border pt-2" aria-label={COPY.delivery}>
      <div role="status" aria-live="polite" className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2"><p>{state.outcomes.length ? COPY.progress(done, state.outcomes.length) : COPY.empty}</p>
          {state.outcomes.length && !locked ? <button className={button} onClick={() => { results.current?.scrollIntoView({ block: 'start' }); results.current?.focus({ preventScroll: true }); }}>{COPY.viewResults}</button> : null}
        </div>
        {state.outcomes.length ? <p>{COPY.counts(ready.length, held, selectedRows.length, state.outcomes.length - selectedRows.length)}</p> : null}
        {notice ? <p className="text-secondary">{notice}</p> : null}
        {locked ? <p className="text-secondary">{busy ? (delivery.current?.active ? COPY.delivering : COPY.closedDelivery) : COPY.setupLocked}</p> : null}
      </div>
      {state.outcomes.length && !state.running && !busy ? <>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={!ready.length} onClick={() => { if (canSelect()) setSelected({ binding: resultBinding(state)!, keys: ready.map(outputKey) }); }}>{COPY.allReady(ready.length)}</button>
          <button className={button} disabled={!selectedRows.length} onClick={() => setSelected(null)}>{COPY.clearSelection}</button>
        </div>
        <p>{selectedRows.length ? COPY.selected(selectedRows.length, selectedBytes) : COPY.none}</p>
        {selectedRows.length ? <details open><summary className="focus-ring cursor-pointer">{COPY.delivery}</summary><ul className="max-h-16 overflow-y-auto text-secondary">{selectedRows.map(row => <li key={row.id} className="break-all">{row.filename} · {COPY.dimensions(row.target.width, row.target.height)} · {COPY.bytes(row.bytes!.length)}</li>)}</ul></details> : null}
      </> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {locked ? <button className={button} type="button" onClick={() => { revoke(false); setNotice(busy ? COPY.closedDelivery : COPY.stopped); }}>{COPY.stop}</button> : <>
          <button type="button" className={settled ? button : primary} disabled={!files.length || files.length > LIMITS.sources || !srgb} onClick={prepare}>{COPY.prepare}</button>
          {state.outcomes.length ? <>
            {directorySupported ? <button className={primary} type="button" disabled={!selectedRows.length} onClick={() => startDelivery('directory')}>{COPY.directory}</button> : null}
            <button className={directorySupported ? button : primary} type="button" disabled={!selectedRows.length} onClick={() => startDelivery('zip')}>{COPY.zip}</button>
          </> : null}
        </>}
      </div>
      {!locked && state.outcomes.length ? <p className="text-secondary">{COPY.zipFact}</p> : null}
    </footer>
  </div>;
}
