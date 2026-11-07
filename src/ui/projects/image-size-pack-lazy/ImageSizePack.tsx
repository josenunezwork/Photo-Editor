import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LIMITS, type Outcome, type Target } from '@/lib/export/pngSizePack/contract';
import { PackSession, createPackWorker, createZipWorker, type PackState } from '@/lib/export/pngSizePack/session';
import { deliverDirectory, makeIntent, type DeliveryReceipt } from '@/lib/export/pngSizePack/delivery';
import { browserDirectory } from '@/lib/export/pngSizePack/browserDirectory';
import type { ImageSizePackSurfaceProps } from '@/ui/projects/ImageSizePackOwner';
import { COPY, heldReason } from './copy';

const button = 'focus-ring min-h-11 rounded border border-border px-3 text-xs text-primary hover:bg-hover disabled:opacity-40';
const input = 'focus-ring min-h-11 w-full min-w-0 rounded border border-control bg-input px-2 text-sm text-primary';
const primary = `${button} border-action-border bg-action text-white hover:bg-action-hover`;
const initialTargets: Target[] = [{ name: 'Square', width: 600, height: 600 }];

export function ImageSizePack({ onClose, registerClose }: ImageSizePackSurfaceProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [targets, setTargets] = useState<Target[]>(initialTargets);
  const [srgb, setSrgb] = useState(false);
  const [state, setState] = useState<PackState>({ generation: '', running: false, outcomes: [] });
  const [notice, setNotice] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mode, setMode] = useState<'fit' | 'native'>('fit');
  const [visits, setVisits] = useState<Record<string, { fit?: true; native?: true }>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<DeliveryReceipt | null>(null);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; url: string } | null>(null);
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
    stopDelivery(); downloadUrls.current.forEach(URL.revokeObjectURL); downloadUrls.current = []; session.current!.revoke('stopped', clear); setSelected(new Set()); setVisits({}); setActiveId(null); setNotice('');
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
  const requestClose = () => {
    revoke();
    if (delivery.current) { setNotice(COPY.closedDelivery); return; }
    onClose();
  };
  useLayoutEffect(() => { registerClose(requestClose); return () => registerClose(null); });
  const editTarget = (index: number, patch: Partial<Target>) => { revoke(); setTargets(list => list.map((t, i) => i === index ? { ...t, ...patch } : t)); };
  const selectedRows = state.outcomes.filter(row => row.state === 'ready' && selected.has(row.id));
  const selectedBytes = selectedRows.reduce((n, r) => n + (r.bytes?.length ?? 0), 0);
  const reviewKey = (row: Outcome) => `${state.generation}:${row.id}:${row.hash}`;
  const isReviewed = (row: Outcome) => { const visit = visits[reviewKey(row)]; return visit?.fit && visit.native; };
  const startDelivery = (kind: 'directory' | 'zip') => {
    if (delivery.current || !selectedRows.length || selectedRows.some(row => !isReviewed(row))) return;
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
              if (event.data.id !== intent.id) return;
              if ('failed' in event.data) reject(new Error('zip-failed')); else resolve(event.data.zip);
            };
            worker.onerror = () => reject(new Error('zip-failed'));
            worker.postMessage(intent);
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
  return <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden text-xs text-primary">
    <p className="shrink-0 text-secondary">{COPY.intro}</p>
    <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto md:overflow-hidden md:grid-cols-[290px_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3 md:overflow-y-auto md:pr-2" aria-label={COPY.targets}>
        <button className={button} type="button" onClick={() => fileInput.current?.click()}>{files.length ? COPY.replace : COPY.choose}</button>
        <input hidden tabIndex={-1} aria-label={COPY.choose} ref={fileInput} type="file" multiple onChange={event => {
          const next = Array.from(event.target.files ?? []); event.target.value = ''; if (!next.length) return;
          revoke(); setSrgb(false); setFiles(next);
          if (next.length > LIMITS.sources) setNotice(COPY.countLimit);
        }} />
        <p>{COPY.files(files.length)}</p>
        {files.length ? <ul className="max-h-28 overflow-auto text-secondary">{files.map((file, i) => <li className="break-all" key={i}>{COPY.source(i, file.name)}{files.filter(f => f.name === file.name).length > 1 ? <span className="block">{COPY.duplicateName}</span> : null}</li>)}</ul> : null}
        <p className="leading-5 text-secondary">{COPY.scope}</p>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={srgb} onChange={e => { revoke(); setSrgb(e.target.checked); }} />{COPY.srgb}</label>
        <h3 className="font-medium">{COPY.targets}</h3>
        {targets.map((target, index) => <fieldset key={index} className="space-y-2 rounded border border-border p-2">
          <label className="block">{COPY.name}<input className={input} aria-label={`${COPY.name} ${index + 1}`} value={target.name} maxLength={80} onChange={e => editTarget(index, { name: e.target.value })} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label>{COPY.width}<input className={input} aria-label={`${COPY.width} ${index + 1}`} type="number" min={1} max={4096} value={target.width || ''} onChange={e => editTarget(index, { width: Number(e.target.value) })} /></label>
            <label>{COPY.height}<input className={input} aria-label={`${COPY.height} ${index + 1}`} type="number" min={1} max={4096} value={target.height || ''} onChange={e => editTarget(index, { height: Number(e.target.value) })} /></label>
          </div>
          {targets.length > 1 ? <button type="button" className={button} onClick={() => { revoke(); setTargets(list => list.filter((_, i) => i !== index)); }}>{COPY.remove}</button> : null}
        </fieldset>)}
        <button type="button" className={button} disabled={targets.length >= LIMITS.targets} onClick={() => { revoke(); setTargets(list => [...list, { name: '', width: 0, height: 0 }]); }}>{COPY.add}</button>
        <button type="button" className={`${primary} w-full`} disabled={!files.length || files.length > LIMITS.sources || !srgb || state.running || busy} onClick={() => {
          revoke(); setReceipt(null); session.current!.run(files, targets);
        }}>{COPY.prepare}</button>
      </section>
      <section className="min-w-0 space-y-3 md:overflow-y-auto" aria-label={COPY.preview}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status">{state.outcomes.length ? COPY.progress(done, state.outcomes.length) : COPY.empty}</p>
          {state.running || busy ? <button className={button} type="button" onClick={() => { revoke(false); setNotice(busy ? COPY.closedDelivery : COPY.stopped); }}>{COPY.stop}</button> : null}
        </div>
        {state.outcomes.length ? <ul aria-label={COPY.progress(done, state.outcomes.length)} className="max-h-44 space-y-1 overflow-y-auto rounded border border-border p-1">
          {state.outcomes.map(row => <li key={row.id} className="rounded border border-border p-2">
            {row.state === 'ready' ? <button className={`${button} w-full break-all text-left ${activeId === row.id ? 'bg-active' : ''}`} type="button" tabIndex={activeId === row.id || (!activeId && state.outcomes.find(r => r.state === 'ready')?.id === row.id) ? 0 : -1}
              onKeyDown={event => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                const buttons = Array.from(event.currentTarget.closest('ul')!.querySelectorAll('button'));
                const index = buttons.indexOf(event.currentTarget);
                buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
              }} onClick={() => { setActiveId(row.id); setMode('fit'); }}>
              {selected.has(row.id) ? '✓ ' : ''}{COPY.source(row.sourceIndex, row.sourceName)} · {row.target.name} · {COPY.dimensions(row.target.width, row.target.height)} · {COPY.ready}
            </button> : <p className="break-words">{COPY.source(row.sourceIndex, row.sourceName)} · {row.target.name} · {COPY.dimensions(row.target.width, row.target.height)} · {row.state === 'held' ? COPY.held : COPY.pending}</p>}
            {row.reason ? <p className="mt-1 text-secondary">{heldReason(row.reason)}</p> : null}
            {row.duplicateOf !== undefined ? <p className="mt-1 text-secondary">{COPY.duplicate(row.duplicateOf)}</p> : null}
          </li>)}
        </ul> : null}
        {active && preview && preview.bytes === active.bytes ? <>
          <div className="flex flex-wrap gap-2">
            <button className={`${button} aria-pressed:border-accent aria-pressed:bg-active`} type="button" aria-pressed={mode === 'fit'} onClick={() => setMode('fit')}>{COPY.fit}</button>
            <button className={`${button} aria-pressed:border-accent aria-pressed:bg-active`} type="button" aria-pressed={mode === 'native'} onClick={() => setMode('native')}>{COPY.native}</button>
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" aria-label={COPY.select} disabled={!isReviewed(active) || busy} checked={selected.has(active.id)} onChange={e => {
              if (!isReviewed(active)) return; const next = new Set(selected); if (e.target.checked) next.add(active.id); else next.delete(active.id); setSelected(next);
            }} />{COPY.select}</label>
          </div>
          <p className="break-all text-secondary">{active.filename}</p>
          <div tabIndex={0} role="region" aria-label={COPY.preview} className={`focus-ring h-72 overflow-auto rounded border border-border bg-canvas md:h-[360px] ${mode === 'fit' ? 'flex items-center justify-center' : ''}`}>
            <img key={`${reviewKey(active)}:${mode}`} src={preview.url} alt={`${COPY.source(active.sourceIndex, active.sourceName)} · ${active.target.name}`} width={active.target.width} height={active.target.height}
              className={mode === 'fit' ? 'max-h-full max-w-full object-contain' : 'max-w-none'}
              style={mode === 'native' ? { width: active.target.width, height: active.target.height } : undefined}
              onLoad={event => {
                if (!event.currentTarget.isConnected || current.current.generation !== state.generation || current.current.activeId !== active.id || current.current.mode !== mode) return;
                const key = reviewKey(active); setVisits(previous => ({ ...previous, [key]: { ...previous[key], [mode]: true } }));
              }} />
          </div>
          {!isReviewed(active) ? <p className="text-secondary">{COPY.reviewHint}</p> : null}
        </> : null}
        <section aria-label={COPY.delivery} className="space-y-2 rounded border border-border p-3">
          <h3 className="font-medium">{COPY.delivery}</h3>
          <p>{selectedRows.length ? COPY.selected(selectedRows.length, selectedBytes) : COPY.none}</p>
          <ul className="max-h-32 overflow-y-auto text-secondary">{selectedRows.map(row => <li key={row.id} className="break-all">{row.filename} · {COPY.dimensions(row.target.width, row.target.height)} · {COPY.bytes(row.bytes!.length)}</li>)}</ul>
          <div className="flex flex-wrap gap-2">
            {typeof window.showDirectoryPicker === 'function' ? <button className={primary} type="button" disabled={!selectedRows.length || busy} onClick={() => startDelivery('directory')}>{COPY.directory}</button> : null}
            <button className={button} type="button" disabled={!selectedRows.length || busy} onClick={() => startDelivery('zip')}>{COPY.zip}</button>
          </div>
          <p className="text-secondary">{busy ? (delivery.current?.active ? COPY.delivering : COPY.closedDelivery) : COPY.zipFact}</p>
          {receipt ? <div role="status" className="space-y-1 break-all">
            <p>{receipt.directory}</p>
            {receipt.error ? <p>{COPY.deliveryError(receipt.error)}</p> : null}
            <ul>{receipt.files.map(file => <li key={file.filename}>{file.filename} · {file.state === 'saved' ? COPY.saved : file.state === 'uncertain' ? COPY.uncertain : file.state === 'download-requested' ? COPY.downloaded : COPY.unwritten}</li>)}</ul>
          </div> : null}
        </section>
      </section>
    </div>
    {notice ? <p role="status" className="text-secondary">{notice}</p> : null}
    <div className="flex shrink-0 justify-end"><button className={button} type="button" onClick={requestClose}>{COPY.close}</button></div>
  </div>;
}
