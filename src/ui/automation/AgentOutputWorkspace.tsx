import { useEffect, useId, useMemo, useRef, useState } from "react";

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
} from "@/app/agentOutputCoordinator";

export interface AgentOutputWorkspaceProps {
  readonly runId?: string;
  readonly runtime: AgentOutputCoordinatorRuntime;
}

const formats = ["png", "jpeg", "webp", "avif", "tiff"] as const;
const backgrounds = ["transparent", "white", "black"] as const;
const scopes = ["document", "active-layer", "selection"] as const;

function numberValue(value: string, fallback: number): number { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }

/**
 * A deliberately local, non-persistent output station. It never accepts a
 * provider-selected filename or source document: every control is a direct
 * human choice, with two separate approval steps for browser downloads.
 */
export function AgentOutputWorkspace({ runId = "local-output", runtime }: AgentOutputWorkspaceProps) {
  const id = useId();
  const [prefix, setPrefix] = useState("gimpshop-");
  const [pattern, setPattern] = useState("gimpshop-{index}.{format}");
  const [format, setFormat] = useState<(typeof formats)[number]>("png");
  const [count, setCount] = useState("1");
  const [background, setBackground] = useState<(typeof backgrounds)[number]>("transparent");
  const [scope, setScope] = useState<(typeof scopes)[number]>("document");
  const [scale, setScale] = useState("1");
  const [quality, setQuality] = useState("0.92");
  const [maxBytes, setMaxBytes] = useState("25000000");
  const [maxPixels, setMaxPixels] = useState("268435456");
  const [pending, setPending] = useState<PendingAgentExportReview | null>(null);
  const [prepared, setPrepared] = useState<PreparedAgentExportReview | null>(null);
  const [copyReview, setCopyReview] = useState<LocalCopyReview | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [operationLabel, setOperationLabel] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const operationRef = useRef(0);
  const approveEncodingRef = useRef<HTMLButtonElement | null>(null);
  const downloadRef = useRef<HTMLButtonElement | null>(null);
  const statusRef = useRef<HTMLParagraphElement | null>(null);
  const tabs = useMemo(() => runtime.openTabs(), [runtime, pending, prepared, copyReview]);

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
  useEffect(() => () => { releasePreparedAgentExportReview(runtime, prepared); }, [prepared, runtime]);
  const prepare = async () => {
    setBusy(true); setOperationLabel("Preparing local export review…"); setStatus(null); setPending(null);
    releasePreparedAgentExportReview(runtime, prepared); setPrepared(null);
    try {
      const next = await createPendingAgentExportReview(runtime, { declaration: declaration(), runId });
      setPending(next);
      if (next) queueMicrotask(() => approveEncodingRef.current?.focus());
      setStatus(next ? "Exact local export preview prepared. Review the declared output before approving encoding." : "The document changed or the local preview is unavailable. Prepare a new review.");
    } catch { setPending(null); setStatus("The export declaration is invalid. Check the filename pattern and limits."); }
    finally { setOperationLabel(null); setBusy(false); }
  };
  const approveEncoding = async () => {
    if (!pending) return;
    const operation = ++operationRef.current;
    setBusy(true); setOperationLabel("Encoding exact local artifacts…"); setStatus(null); setPending(null);
    releasePreparedAgentExportReview(runtime, prepared); setPrepared(null);
    try {
      const result = await approvePendingAgentExportReview(runtime, pending);
      if (!mountedRef.current || operation !== operationRef.current) {
        if (result.code === "prepared") releasePreparedAgentExportReview(runtime, result.review);
        return;
      }
      if (result.code === "prepared") { setPrepared(result.review); queueMicrotask(() => downloadRef.current?.focus()); setStatus("Prepared locally. Review the exact encoded preview, then request the browser download."); }
      else if (result.code === "export-uncertain") { setStatus("Encoding may have begun but did not produce a confirmed prepared export. It will not retry automatically; prepare a new review only after checking locally."); queueMicrotask(() => statusRef.current?.focus()); }
      else { setStatus("The document changed or the declaration was no longer valid. Prepare a new review."); queueMicrotask(() => statusRef.current?.focus()); }
    } catch {
      if (mountedRef.current && operation === operationRef.current) setStatus("Encoding status is uncertain. It will not retry automatically; check locally before preparing a new export review.");
    } finally { if (mountedRef.current && operation === operationRef.current) { setOperationLabel(null); setBusy(false); } }
  };
  const requestDownload = async () => {
    if (!prepared) return;
    setBusy(true); setOperationLabel("Requesting browser download…"); setStatus(null);
    try {
      const result = await requestApprovedAgentExportDownload(runtime, prepared);
      setStatus(result.code === "download-requested" ? `Download requested for ${prepared.prepared.length} artifact${prepared.prepared.length === 1 ? "" : "s"}. Your browser controls the destination; GIMPshop Web cannot confirm that ${prepared.prepared.length === 1 ? "it was" : "they were"} saved.` : "Browser download status is uncertain. No automatic retry will occur; check your browser before preparing a new export.");
    } catch {
      setStatus("Browser download status is uncertain. No automatic retry will occur; check your browser before preparing a new export.");
    } finally { setPrepared(null); setOperationLabel(null); setBusy(false); }
  };
  const prepareCopy = async () => {
    if (!sourceId) return;
    setBusy(true); setOperationLabel("Preparing local copy review…"); setStatus(null); setCopyReview(null);
    try {
      const next = await createLocalCopyReview(runtime, sourceId);
      setCopyReview(next);
      setStatus(next ? "Local source preview prepared. Confirm this source and the current target before placing an embedded copy." : "The source or target changed while preparing the copy. Select a source again.");
    } catch {
      setStatus("The local source preview could not be prepared. No copy was placed; select the source and review again.");
    } finally { setOperationLabel(null); setBusy(false); }
  };
  const approveCopy = async () => {
    if (!copyReview) return;
    setBusy(true); setOperationLabel("Placing embedded copy locally…"); setStatus(null); setCopyReview(null);
    try {
      const result = await approveLocalCopyReview(runtime, copyReview);
      setStatus(result.code === "published" ? "Embedded Document Copy placed as one local history entry. It is not a file handle or live link." : result.code === "publication-uncertain" ? "The copy may have changed the target but could not be verified. Check the document and history; do not retry automatically." : "The source or target changed, or no copy was published. Review again before another attempt.");
    } catch {
      setStatus("The copy may have changed the target but could not be verified. Check the document and history; do not retry automatically.");
    } finally { setOperationLabel(null); setBusy(false); }
  };

  const activity = busy ? operationLabel ?? "Working locally…" : status;
  return <section aria-busy={busy} aria-labelledby={`${id}-title`} className="rounded border border-border bg-panel p-3">
    <h3 className="text-[13px] font-medium text-primary" id={`${id}-title`}>Output Assembly</h3>
    <p className="mt-1 text-[11px] leading-4 text-muted">Local-only export and document assembly. Provider proposals cannot select a filename, tab, or approval.</p>
    <fieldset className="mt-3 grid gap-2 rounded border border-border bg-input p-3 sm:grid-cols-2">
      <legend className="px-1 text-[12px] font-medium text-primary">Declare Export</legend>
      <label className="text-[11px] text-secondary">Filename pattern<input aria-label="Filename pattern" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" onChange={(event) => setPattern(event.target.value)} value={pattern} /></label>
      <label className="text-[11px] text-secondary">Approved file count<input aria-label="Approved file count" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" max="8" min="1" onChange={(event) => setCount(event.target.value)} type="number" value={count} /></label>
      <label className="text-[11px] text-secondary">Format<select aria-label="Format" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" onChange={(event) => setFormat(event.target.value as typeof format)} value={format}>{formats.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="text-[11px] text-secondary">Scope<select aria-label="Export scope" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" onChange={(event) => setScope(event.target.value as typeof scope)} value={scope}>{scopes.map((value) => <option key={value}>{value}</option>)}</select></label>
      <label className="text-[11px] text-secondary">Scale<input aria-label="Scale" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" min="0.01" onChange={(event) => setScale(event.target.value)} step="0.01" type="number" value={scale} /></label>
      <label className="text-[11px] text-secondary">Quality<input aria-label="Quality" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" max="1" min="0" onChange={(event) => setQuality(event.target.value)} step="0.01" type="number" value={quality} /></label>
      <label className="text-[11px] text-secondary">Background<select aria-label="Background" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" onChange={(event) => setBackground(event.target.value as typeof background)} value={background}>{backgrounds.map((value) => <option key={value}>{value}</option>)}</select></label>
      <details className="sm:col-span-2"><summary className="cursor-pointer text-[11px] text-secondary">Advanced limits</summary><div className="mt-2 grid gap-2 sm:grid-cols-3"><label className="text-[11px] text-secondary">Filename prefix<input aria-label="Filename prefix" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" onChange={(event) => setPrefix(event.target.value)} value={prefix} /></label><label className="text-[11px] text-secondary">Max bytes per file<input aria-label="Max bytes per file" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" min="1" onChange={(event) => setMaxBytes(event.target.value)} type="number" value={maxBytes} /></label><label className="text-[11px] text-secondary">Max pixels<input aria-label="Max pixels" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" min="1" onChange={(event) => setMaxPixels(event.target.value)} type="number" value={maxPixels} /></label></div></details>
    </fieldset>
    <button className="focus-ring mt-3 min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:opacity-50" disabled={busy} onClick={() => void prepare()} type="button">Prepare Local Export Review</button>
    {pending ? <div className="mt-3 rounded border border-yellow-400/35 bg-yellow-400/10 p-3"><p className="text-[12px] text-yellow-50">Review current target “{pending.targetLabel}”: {pending.declaration.count} {pending.declaration.format.toUpperCase()} file{pending.declaration.count === 1 ? "" : "s"}, “{pending.declaration.filenamePattern}”, {pending.declaration.scale}×, quality {pending.declaration.quality}, {pending.declaration.background} background, {pending.declaration.scope} scope, at most {pending.declaration.maxBytes} bytes per file and {pending.declaration.maxPixels} pixels each.</p>{pending.previewUrl ? <img alt="Local export preview" className="mt-2 max-h-48 rounded border border-border" src={pending.previewUrl} /> : null}<button ref={approveEncodingRef} className="focus-ring mt-3 min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:opacity-50" disabled={busy} onClick={() => void approveEncoding()} type="button">Approve Encoding Locally</button></div> : null}
    {prepared ? <div className="mt-3 rounded border border-accent/50 bg-accent/10 p-3"><p className="text-[12px] text-primary">Prepared {prepared.prepared.length} exact {prepared.declaration.format.toUpperCase()} artifact{prepared.prepared.length === 1 ? "" : "s"} for current target “{prepared.targetLabel}”. Final review is required immediately before browser I/O.</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{prepared.prepared.map((artifact) => <figure className="rounded border border-border p-2" key={artifact.handle}><figcaption className="text-[11px] text-secondary">{artifact.fileName} ({artifact.byteLength} bytes)</figcaption>{artifact.preview?.objectUrl || artifact.preview?.dataUrl ? <img alt={`Prepared export preview for ${artifact.fileName}`} className="mt-2 max-h-48 rounded border border-border" src={artifact.preview.objectUrl ?? artifact.preview.dataUrl} /> : <p className="mt-2 text-[11px] text-muted">Exact local artifact prepared.</p>}{artifact.previewKind === "tiff-source-thumbnail" ? <p className="mt-1 text-[11px] text-muted">Bounded PNG thumbnail from the same local pixels, bound to this exact TIFF digest.</p> : null}</figure>)}</div><button ref={downloadRef} className="focus-ring mt-3 min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:opacity-50" disabled={busy} onClick={() => void requestDownload()} type="button">{prepared.prepared.length === 1 ? "Request Browser Download" : `Request ${prepared.prepared.length} Browser Downloads`}</button></div> : null}
    <fieldset className="mt-4 rounded border border-border bg-input p-3"><legend className="px-1 text-[12px] font-medium text-primary">Place Embedded Document Copy</legend><p className="text-[11px] leading-4 text-muted">Copies source pixels into the current document. No path, file handle, or live link is retained.</p><label className="mt-2 block text-[11px] text-secondary">Local source tab<select aria-label="Local source tab" className="mt-1 w-full rounded border border-border bg-panel px-2 py-1 text-primary" onChange={(event) => setSourceId(event.target.value)} value={sourceId}><option value="">Select a local tab…</option>{tabs.map((tab) => <option key={tab.witness.documentId} value={tab.witness.documentId}>{tab.label}</option>)}</select></label><button className="focus-ring mt-3 min-h-11 rounded bg-panel-raised px-3 text-[12px] font-medium text-primary hover:bg-hover disabled:opacity-50" disabled={busy || !sourceId} onClick={() => void prepareCopy()} type="button">Prepare Local Embedded Document Copy Review</button>{copyReview ? <div className="mt-3 rounded border border-yellow-400/35 bg-yellow-400/10 p-3"><p className="text-[12px] text-yellow-50">Source “{copyReview.source.label}” will be placed into current target “{copyReview.target.label}” as an Embedded Document Copy.</p>{copyReview.previewUrl ? <img alt="Local source preview" className="mt-2 max-h-48 rounded border border-border" src={copyReview.previewUrl} /> : null}<button className="focus-ring mt-3 min-h-11 rounded bg-accent px-3 text-[12px] font-medium text-white hover:bg-accent-hover disabled:opacity-50" disabled={busy} onClick={() => void approveCopy()} type="button">Place Embedded Document Copy</button></div> : null}</fieldset>
    {activity ? <p ref={statusRef} aria-live="polite" className="mt-3 text-[11px] text-secondary" role="status" tabIndex={-1}>{activity}</p> : null}
  </section>;
}
