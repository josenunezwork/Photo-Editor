import { useCallback, useEffect, useId, useRef, useState } from 'react';

import {
  approveLocalCopyReview,
  approvePendingAgentExportReview,
  createLocalCopyReview,
  createPendingAgentExportReview,
  releasePreparedAgentExportReview,
  requestApprovedAgentExportDownload,
  type AgentOutputCoordinatorRuntime,
  type LocalCopyReview,
  type LocalExportDeclaration,
  type PendingAgentExportReview,
  type PreparedAgentExportReview,
} from '@/automationRuntime/agentOutputCoordinator';

import { AGENT_OUTPUT_COPY_SOURCE_COPY, AGENT_OUTPUT_EXPORT_DECLARATION_COPY } from './agentOutputWorkspaceCopy';

export interface AgentOutputWorkspaceProps {
  /** A capability starter opens exactly one locally-reviewed output task. */
  readonly task?: 'export' | 'embedded-copy' | 'all';
  readonly runId?: string;
  readonly runtime: AgentOutputCoordinatorRuntime;
}

const formats = ['png', 'jpeg', 'webp', 'avif', 'tiff'] as const;
const backgrounds = ['transparent', 'white', 'black'] as const;
const scopes = ['document', 'active-layer', 'selection'] as const;

interface FinalOutputTransaction {
  readonly id: number;
  readonly kind: 'download' | 'embedded-copy';
  readonly taskEpoch: number;
}

function numberValue(value: string, fallback: number): number { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }

/**
 * A deliberately local, non-persistent output station. It never accepts a
 * provider-selected filename or source document: every control is a direct
 * human choice, with two separate approval steps for browser downloads.
 */
export function AgentOutputWorkspace({ runId = 'local-output', runtime, task = 'all' }: AgentOutputWorkspaceProps) {
  const id = useId();
  const [prefix, setPrefix] = useState('gimpshop-');
  const [pattern, setPattern] = useState('gimpshop-{index}.{format}');
  const [format, setFormat] = useState<(typeof formats)[number]>('png');
  const [count, setCount] = useState('1');
  const [background, setBackground] = useState<(typeof backgrounds)[number]>('transparent');
  const [scope, setScope] = useState<(typeof scopes)[number]>('document');
  const [scale, setScale] = useState('1');
  const [quality, setQuality] = useState('0.92');
  const [maxBytes, setMaxBytes] = useState('25000000');
  const [maxPixels, setMaxPixels] = useState('268435456');
  const [pending, setPending] = useState<PendingAgentExportReview | null>(null);
  const [prepared, setPrepared] = useState<PreparedAgentExportReview | null>(null);
  const [copyReview, setCopyReview] = useState<LocalCopyReview | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [operationLabel, setOperationLabel] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const operationRef = useRef(0);
  const taskEpochRef = useRef(0);
  const finalTransactionRef = useRef<FinalOutputTransaction | null>(null);
  const releasedPreparedReviewsRef = useRef(new WeakSet<object>());
  const preparedRef = useRef<PreparedAgentExportReview | null>(null);
  const approveEncodingRef = useRef<HTMLButtonElement | null>(null);
  const downloadRef = useRef<HTMLButtonElement | null>(null);
  const exportFirstControlRef = useRef<HTMLInputElement | null>(null);
  const copyFirstControlRef = useRef<HTMLSelectElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const tabs = runtime.openTabs();
  const targetId = runtime.currentTarget()?.witness.documentId ?? null;
  const copySourceAvailable = targetId !== null && sourceId !== targetId
    && tabs.some((tab) => tab.witness.documentId === sourceId);
  preparedRef.current = prepared;
  const releasePreparedOnce = useCallback((review: PreparedAgentExportReview | null | undefined) => {
    if (!review || releasedPreparedReviewsRef.current.has(review)) return;
    releasedPreparedReviewsRef.current.add(review);
    releasePreparedAgentExportReview(runtime, review);
    // `runtime` is the only render-scoped authority captured by this helper;
    // refs remain stable, so its identity changes exactly at that boundary.
  }, [runtime]);

  const declaration = (): LocalExportDeclaration => ({
    filenamePrefix: prefix, filenamePattern: pattern, format, background, scope,
    count: Math.floor(numberValue(count, 1)),
    scale: numberValue(scale, 1), quality: numberValue(quality, 0.92),
    maxBytes: Math.floor(numberValue(maxBytes, 25_000_000)), maxPixels: Math.floor(numberValue(maxPixels, 268_435_456)),
  });
  useEffect(() => {
    // React StrictMode intentionally runs setup → cleanup → setup in
    // development. Reassert mountedness on every setup so a real approval is
    // never stranded as permanently "busy" after the probe cleanup.
    mountedRef.current = true;
    return () => { mountedRef.current = false; operationRef.current += 1; };
  }, []);
  // A replaced canvas runtime is a new local authority boundary. Any earlier
  // encode completion must release its handles instead of publishing state.
  useEffect(() => { operationRef.current += 1; }, [runtime]);
  useEffect(() => () => { releasePreparedOnce(prepared); }, [
    prepared,
    // The callback changes exactly when `runtime` does, preserving the former
    // prepared/runtime cleanup firing discipline without a duplicate dep.
    releasePreparedOnce,
  ]);
  useEffect(() => {
    // A new route is a new human-review boundary. Never retain a review from
    // an output task that is no longer visible, and release encoded artifact
    // handles synchronously before revealing the next task.
    taskEpochRef.current += 1;
    operationRef.current += 1;
    setPending(null);
    setCopyReview(null);
    setSourceId('');
    // A final browser/Canvas transaction owns its exact handles until its
    // coordinator settles. A route switch revokes its UI liveness but does
    // not tear down a handle while the browser or checked Canvas boundary is
    // consuming it.
    if (!finalTransactionRef.current) {
      setBusy(false);
      setOperationLabel(null);
      releasePreparedOnce(preparedRef.current);
      setPrepared(null);
    }
    if (task === 'all') return;
    // This workspace is a route destination, not an always-visible settings
    // pane. Move the operator directly to the one human choice that starts
    // the selected bounded task and announce the handoff without stealing
    // focus from later review controls.
    const frame = window.requestAnimationFrame(() => {
      const control = task === 'export' ? exportFirstControlRef.current : copyFirstControlRef.current;
      control?.focus();
      if (typeof control?.scrollIntoView === 'function') control.scrollIntoView({ block: 'nearest' });
      setStatus(`Output Assembly opened for ${task === 'export' ? 'local export' : 'embedded document copy'}.`);
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Route state resets only when task changes; helper identity follows the separately fenced runtime boundary.
  }, [task]);
  const prepare = async () => {
    const taskEpoch = taskEpochRef.current;
    setBusy(true); setOperationLabel('Preparing local export review…'); setStatus(null); setPending(null);
    releasePreparedOnce(prepared); setPrepared(null);
    try {
      const next = await createPendingAgentExportReview(runtime, { declaration: declaration(), runId });
      if (taskEpoch !== taskEpochRef.current) return;
      setPending(next);
      if (next) queueMicrotask(() => approveEncodingRef.current?.focus());
      setStatus(next ? 'Exact local export preview prepared. Review the declared output before approving encoding.' : AGENT_OUTPUT_EXPORT_DECLARATION_COPY.reviewUnavailable);
    } catch {
      if (taskEpoch === taskEpochRef.current) {
        setPending(null);
        setStatus('The export declaration is invalid. Check the filename pattern and limits.');
      }
    } finally {
      if (taskEpoch === taskEpochRef.current) { setOperationLabel(null); setBusy(false); }
    }
  };
  const approveEncoding = async () => {
    if (!pending) return;
    const operation = ++operationRef.current;
    setBusy(true); setOperationLabel('Encoding exact local artifacts…'); setStatus(null); setPending(null);
    releasePreparedOnce(prepared); setPrepared(null);
    try {
      const result = await approvePendingAgentExportReview(runtime, pending);
      if (!mountedRef.current || operation !== operationRef.current) {
        if (result.code === 'prepared') releasePreparedAgentExportReview(runtime, result.review);
        return;
      }
      if (result.code === 'prepared') { setPrepared(result.review); queueMicrotask(() => downloadRef.current?.focus()); setStatus('Prepared locally. Review the exact encoded preview, then request the browser download.'); }
      else {
        setStatus(result.code === 'export-uncertain'
          ? 'Encoding may have begun but did not produce a confirmed prepared export. It will not retry automatically; prepare a new review only after checking locally.'
          : 'The document changed or the declaration was no longer valid. Prepare a new review.');
        queueMicrotask(() => {
          if (!mountedRef.current || operation !== operationRef.current) return;
          const statusNode = statusRef.current;
          const active = document.activeElement;
          if (active === statusNode || active === null || active === document.body || !active.isConnected)
            statusNode?.focus();
        });
      }
    } catch {
      if (mountedRef.current && operation === operationRef.current) setStatus('Encoding status is uncertain. It will not retry automatically; check locally before preparing a new export review.');
    } finally { if (mountedRef.current && operation === operationRef.current) { setOperationLabel(null); setBusy(false); } }
  };
  const requestDownload = async () => {
    if (!prepared) return;
    const transaction: FinalOutputTransaction = {
      id: ++operationRef.current,
      kind: 'download',
      taskEpoch: taskEpochRef.current,
    };
    finalTransactionRef.current = transaction;
    // The coordinator consumes/releases these handles in its own final I/O
    // finally block. Mark them here so React cleanup cannot discard them in
    // parallel while that transaction is in flight.
    releasedPreparedReviewsRef.current.add(prepared);
    const isCurrentTransaction = () => mountedRef.current
      && taskEpochRef.current === transaction.taskEpoch
      && operationRef.current === transaction.id
      && finalTransactionRef.current === transaction;
    const guardedRuntime: AgentOutputCoordinatorRuntime = {
      ...runtime,
      actions: {
        ...runtime.actions,
        downloadPreparedExport: (handle, before) => {
          if (!isCurrentTransaction()) return Promise.reject(new Error('output-download-revoked'));
          return runtime.actions.downloadPreparedExport(handle, async () => {
            if (!isCurrentTransaction()) throw new Error('output-download-revoked');
            await before?.();
            if (!isCurrentTransaction()) throw new Error('output-download-revoked');
          });
        },
      },
    };
    setBusy(true); setOperationLabel('Requesting browser download…'); setStatus(null);
    try {
      const result = await requestApprovedAgentExportDownload(guardedRuntime, prepared);
      if (isCurrentTransaction()) setStatus(result.code === 'download-requested' ? `Download requested for ${prepared.prepared.length} artifact${prepared.prepared.length === 1 ? '' : 's'}. Your browser controls the destination; GIMPshop Web cannot confirm that ${prepared.prepared.length === 1 ? 'it was' : 'they were'} saved.` : 'Browser download status is uncertain. No automatic retry will occur; check your browser before preparing a new export.');
    } catch {
      if (isCurrentTransaction()) setStatus('Browser download status is uncertain. No automatic retry will occur; check your browser before preparing a new export.');
    } finally {
      if (finalTransactionRef.current === transaction) {
        finalTransactionRef.current = null;
        if (mountedRef.current) { setPrepared(null); setOperationLabel(null); setBusy(false); }
      }
    }
  };
  const reviseDeclaration = () => {
    setPending(null);
    setStatus('Export declaration review cleared. Revise the declaration before preparing a new local review.');
    queueMicrotask(() => exportFirstControlRef.current?.focus());
  };
  const discardPreparedExport = () => {
    // This is a synchronous release rather than an unmount side effect. The
    // per-review guard makes cleanup idempotent under StrictMode.
    releasePreparedOnce(prepared);
    setPrepared(null);
    setStatus('Prepared export discarded locally. Exact artifact handles were released; revise the declaration to prepare again.');
    queueMicrotask(() => exportFirstControlRef.current?.focus());
  };
  const chooseDifferentSource = () => {
    setCopyReview(null);
    setSourceId('');
    setStatus('Copy review cleared. Choose a different local source before preparing another review.');
    queueMicrotask(() => copyFirstControlRef.current?.focus());
  };
  const prepareCopy = async () => {
    if (!sourceId) return;
    const currentTargetId = runtime.currentTarget()?.witness.documentId;
    if (!currentTargetId || sourceId === currentTargetId
      || !runtime.openTabs().some((tab) => tab.witness.documentId === sourceId)) {
      setCopyReview(null);
      setStatus(AGENT_OUTPUT_COPY_SOURCE_COPY.unavailable);
      return;
    }
    const taskEpoch = taskEpochRef.current;
    setBusy(true); setOperationLabel('Preparing local copy review…'); setStatus(null); setCopyReview(null);
    try {
      const next = await createLocalCopyReview(runtime, sourceId);
      if (taskEpoch !== taskEpochRef.current) return;
      setCopyReview(next);
      setStatus(next ? 'Local source preview prepared. Confirm this source and the current target before placing an embedded copy.' : 'The source or target changed while preparing the copy. Select a source again.');
    } catch {
      if (taskEpoch === taskEpochRef.current) setStatus('The local source preview could not be prepared. No copy was placed; select the source and review again.');
    } finally {
      if (taskEpoch === taskEpochRef.current) { setOperationLabel(null); setBusy(false); }
    }
  };
  const approveCopy = async () => {
    if (!copyReview) return;
    const transaction: FinalOutputTransaction = {
      id: ++operationRef.current,
      kind: 'embedded-copy',
      taskEpoch: taskEpochRef.current,
    };
    finalTransactionRef.current = transaction;
    const isCurrentTransaction = () => mountedRef.current
      && taskEpochRef.current === transaction.taskEpoch
      && operationRef.current === transaction.id
      && finalTransactionRef.current === transaction;
    setBusy(true); setOperationLabel('Placing embedded copy locally…'); setStatus(null); setCopyReview(null);
    try {
      const result = await approveLocalCopyReview(runtime, copyReview, { assertCurrent: isCurrentTransaction });
      if (isCurrentTransaction()) setStatus(result.code === 'published' ? 'Embedded Document Copy placed as one local history entry. It is not a file handle or live link.' : result.code === 'publication-uncertain' ? 'The copy may have changed the target but could not be verified. Check the document and history; do not retry automatically.' : 'The source or target changed, or no copy was published. Review again before another attempt.');
    } catch {
      if (isCurrentTransaction()) setStatus('The copy may have changed the target but could not be verified. Check the document and history; do not retry automatically.');
    } finally {
      if (finalTransactionRef.current === transaction) {
        finalTransactionRef.current = null;
        if (mountedRef.current) { setOperationLabel(null); setBusy(false); }
      }
    }
  };

  const activity = busy ? operationLabel ?? 'Working locally…' : status;
  return <section aria-busy={busy} aria-labelledby={`${id}-title`} className="cq-inline min-w-0 rounded border border-border bg-panel p-3">
    <h3 className="text-[13px] font-medium text-primary" id={`${id}-title`}>Output Assembly</h3>
    <p className="mt-1 text-[11px] leading-4 text-muted">Local-only export and document assembly. Provider proposals cannot select a filename, tab, or approval.</p>
    {task !== 'embedded-copy' ? <><fieldset className="cq-grid-pair mt-3 grid min-w-0 gap-2 rounded border border-border bg-input p-3">
      <legend className="px-1 text-[12px] font-medium text-primary">Declare Export</legend>
      <label className="min-w-0 text-[11px] text-secondary">Filename pattern
        <input aria-describedby={`${id}-filename-pattern-hint`} aria-label="Filename pattern" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" onChange={(event) => setPattern(event.target.value)} ref={exportFirstControlRef} value={pattern} />
        <span className="mt-1 block text-[11px] leading-4 text-muted" id={`${id}-filename-pattern-hint`}>{AGENT_OUTPUT_EXPORT_DECLARATION_COPY.patternHint}</span>
      </label>
      <label className="min-w-0 text-[11px] text-secondary">Approved file count<input aria-label="Approved file count" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" max="8" min="1" onChange={(event) => setCount(event.target.value)} type="number" value={count} /></label>
      <label className="min-w-0 text-[11px] text-secondary">Format<select aria-label="Format" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" onChange={(event) => setFormat(event.target.value as typeof format)} value={format}>{formats.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="min-w-0 text-[11px] text-secondary">Scope<select aria-label="Export scope" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" onChange={(event) => setScope(event.target.value as typeof scope)} value={scope}>{scopes.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="min-w-0 text-[11px] text-secondary">Scale<input aria-label="Scale" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" min="0.01" onChange={(event) => setScale(event.target.value)} step="0.01" type="number" value={scale} /></label>
      <label className="min-w-0 text-[11px] text-secondary">Quality<input aria-label="Quality" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" max="1" min="0" onChange={(event) => setQuality(event.target.value)} step="0.01" type="number" value={quality} /></label>
      <label className="min-w-0 text-[11px] text-secondary">Background<select aria-label="Background" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" onChange={(event) => setBackground(event.target.value as typeof background)} value={background}>{backgrounds.map((value) => <option key={value}>{value}</option>)}</select></label>
      <details className="col-span-full min-w-0"><summary className="flex min-h-11 cursor-pointer items-center text-[12px] text-secondary sm:text-[11px]">Advanced limits</summary><div className="cq-grid-thumbs mt-2 grid min-w-0 gap-2"><label className="min-w-0 text-[11px] text-secondary">Filename prefix<input aria-label="Filename prefix" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" onChange={(event) => setPrefix(event.target.value)} value={prefix} /></label><label className="min-w-0 text-[11px] text-secondary">Max bytes per file<input aria-label="Max bytes per file" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" min="1" onChange={(event) => setMaxBytes(event.target.value)} type="number" value={maxBytes} /></label><label className="min-w-0 text-[11px] text-secondary">Max pixels<input aria-label="Max pixels" className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" min="1" onChange={(event) => setMaxPixels(event.target.value)} type="number" value={maxPixels} /></label></div></details>
    </fieldset>
    <button className="focus-ring mt-3 min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:opacity-50" disabled={busy} onClick={() => void prepare()} type="button">Prepare Local Export Review</button>
    {pending ? <div className="mt-3 min-w-0 rounded border border-warn-border bg-warn-surface p-3"><p className="min-w-0 text-[12px] text-primary [overflow-wrap:anywhere]">Review current target “{pending.targetLabel}”: {pending.declaration.count} {pending.declaration.format.toUpperCase()} file{pending.declaration.count === 1 ? '' : 's'}, “{pending.declaration.filenamePattern}”, {pending.declaration.scale}×, quality {pending.declaration.quality}, {pending.declaration.background} background, {pending.declaration.scope} scope, at most {pending.declaration.maxBytes} bytes per file and {pending.declaration.maxPixels} pixels each.</p>{pending.previewUrl ? <img alt="Local export preview" className="mt-2 max-h-48 max-w-full rounded border border-border" src={pending.previewUrl} /> : null}<div className="mt-3 flex flex-wrap gap-2"><button ref={approveEncodingRef} className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:opacity-50" disabled={busy} onClick={() => void approveEncoding()} type="button">Approve Encoding Locally</button><button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover" disabled={busy} onClick={reviseDeclaration} type="button">Revise Declaration</button></div></div> : null}
    {prepared ? <div className="mt-3 min-w-0 rounded border border-accent bg-accent-surface p-3"><p className="min-w-0 text-[12px] text-primary [overflow-wrap:anywhere]">Prepared {prepared.prepared.length} exact {prepared.declaration.format.toUpperCase()} artifact{prepared.prepared.length === 1 ? '' : 's'} for current target “{prepared.targetLabel}”. Final review is required immediately before browser I/O.</p><div className="cq-grid-pair mt-2 grid min-w-0 gap-2">{prepared.prepared.map((artifact) => <figure className="min-w-0 rounded border border-border p-2" key={artifact.handle}><figcaption className="min-w-0 text-[11px] text-secondary [overflow-wrap:anywhere]">{artifact.fileName} ({artifact.byteLength} bytes)</figcaption>{artifact.preview?.objectUrl || artifact.preview?.dataUrl ? <img alt={`Prepared export preview for ${artifact.fileName}`} className="mt-2 max-h-48 max-w-full rounded border border-border" src={artifact.preview.objectUrl ?? artifact.preview.dataUrl} /> : <p className="mt-2 text-[11px] text-muted">Exact local artifact prepared.</p>}{artifact.previewKind === 'tiff-source-thumbnail' ? <p className="mt-1 text-[11px] text-muted">Bounded PNG thumbnail from the same local pixels, bound to this exact TIFF digest.</p> : null}</figure>)}</div><div className="mt-3 flex flex-wrap gap-2"><button ref={downloadRef} className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:opacity-50" disabled={busy} onClick={() => void requestDownload()} type="button">{prepared.prepared.length === 1 ? 'Request Browser Download' : `Request ${prepared.prepared.length} Browser Downloads`}</button><button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover" disabled={busy} onClick={discardPreparedExport} type="button">Discard Prepared Export</button></div></div> : null}</> : null}
    {task !== 'export' ? <fieldset className="mt-4 min-w-0 rounded border border-border bg-input p-3"><legend className="px-1 text-[12px] font-medium text-primary">Place Embedded Document Copy</legend><p className="text-[11px] leading-4 text-muted">Copies source pixels into the current document. No path, file handle, or live link is retained.</p><label className="mt-2 block min-w-0 text-[11px] text-secondary">{AGENT_OUTPUT_COPY_SOURCE_COPY.label}<select aria-label={AGENT_OUTPUT_COPY_SOURCE_COPY.label} className="mt-1 min-h-11 w-full rounded border border-border bg-panel px-2 text-[16px] text-primary sm:text-[12px]" onChange={(event) => setSourceId(event.target.value)} ref={copyFirstControlRef} value={sourceId}><option value="">Select a local tab…</option>{tabs.map((tab) => <option disabled={tab.witness.documentId === targetId} key={tab.witness.documentId} value={tab.witness.documentId}>{tab.label}</option>)}</select></label><button className="focus-ring mt-3 min-h-11 rounded bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover disabled:opacity-50" disabled={busy || !copySourceAvailable} onClick={() => void prepareCopy()} type="button">{AGENT_OUTPUT_COPY_SOURCE_COPY.prepare}</button>{copyReview ? <div className="mt-3 min-w-0 rounded border border-warn-border bg-warn-surface p-3"><p className="min-w-0 text-[12px] text-primary [overflow-wrap:anywhere]">Source “{copyReview.source.label}” will be placed into current target “{copyReview.target.label}” as an Embedded Document Copy.</p>{copyReview.previewUrl ? <img alt="Local source preview" className="mt-2 max-h-48 max-w-full rounded border border-border" src={copyReview.previewUrl} /> : null}<div className="mt-3 flex flex-wrap gap-2"><button className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white hover:bg-action-hover disabled:opacity-50" disabled={busy} onClick={() => void approveCopy()} type="button">Place Embedded Document Copy</button><button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover" disabled={busy} onClick={chooseDifferentSource} type="button">Choose Different Source</button></div></div> : null}</fieldset> : null}
    {activity ? <p ref={statusRef} aria-live="polite" className="mt-3 text-[11px] text-secondary" role="status" tabIndex={-1}>{activity}</p> : null}
  </section>;
}
