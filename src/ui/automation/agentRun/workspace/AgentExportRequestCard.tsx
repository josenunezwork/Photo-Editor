import { useEffect, useRef, useState } from 'react';

import {
  approvePendingAgentExportReview,
  createPendingAgentExportReview,
  localExportDeclarationFromAgentRequestV1,
  releasePreparedAgentExportReview,
  requestApprovedAgentExportDownload,
  type AgentOutputCoordinatorRuntime,
  type PendingAgentExportReview,
  type PreparedAgentExportReview,
} from '@/automationRuntime/agentOutputCoordinator';
import type { AgentExportRequestV1 } from '@/lib/automation/agent/agentExportRequest';
import {
  AGENT_EXPORT_REQUEST_AUTHORITY_COPY,
  AGENT_EXPORT_REQUEST_PREPARING_COPY,
  agentExportPreparedArtifactAuthoritySentenceV1,
} from './copy';

/**
 * The operator's decision on one agent-requested local export.
 *
 * IMP30 lane D presentation. The card is a stopped run waiting on a person, so
 * it now wears the foundation's waiting-on-the-operator frame (accent border)
 * instead of the ad-hoc yellow wash, and its two-stage nature — approve
 * encoding, then separately request the browser download — is legible as two
 * stages rather than one dense line. Nothing about the gate moved: the same
 * two presses, in the same order, calling the same ports, with the same copy.
 * The file was also a single 400-column JSX line; it is only wrapped here.
 */
export function AgentExportRequestCard({
  request,
  runId,
  runtime,
  onResolved,
}: {
  readonly request: AgentExportRequestV1;
  readonly runId: string;
  readonly runtime: AgentOutputCoordinatorRuntime;
  readonly onResolved: (outcome: 'approved' | 'download-uncertain' | 'rejected' | 'unavailable') => void;
}) {
  const [pending, setPending] = useState<PendingAgentExportReview | null>(null);
  const pendingRef = useRef<PendingAgentExportReview | null>(null);
  const [prepared, setPrepared] = useState<PreparedAgentExportReview | null>(null);
  const preparedRef = useRef<PreparedAgentExportReview | null>(null);
  /**
   * Mounted-ness for the *async* paths, not just the effect body. Encoding is
   * awaited outside the effect, so an approval in flight can land after the
   * cleanup has already run — at which point the cleanup has nothing to
   * release and no later render will reach the artifacts either.
   */
  const mountedRef = useRef(true);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState(AGENT_EXPORT_REQUEST_PREPARING_COPY);
  useEffect(() => {
    let live = true;
    mountedRef.current = true;
    setPending(null);
    setPrepared(null);
    setBusy(true);
    setStatus(AGENT_EXPORT_REQUEST_PREPARING_COPY);
    void createPendingAgentExportReview(runtime, {
      declaration: localExportDeclarationFromAgentRequestV1(request),
      runId,
    }).then((review) => {
      if (!live) return;
      pendingRef.current = review;
      setPending(review);
      setBusy(false);
      setStatus(
        review
          ? 'Review the proposed local export before approving encoding.'
          : 'The document changed or the local preview is unavailable.',
      );
    });
    return () => {
      live = false;
      mountedRef.current = false;
      pendingRef.current = null;
      if (preparedRef.current) releasePreparedAgentExportReview(runtime, preparedRef.current);
      // Nulled as well as released: the ref outlives the effect, and a stale
      // handle left here would be discarded a second time on the next cleanup.
      preparedRef.current = null;
    };
  }, [request, runId, runtime]);

  const approve = async () => {
    if (!mountedRef.current || !pending || pendingRef.current !== pending) return;
    setBusy(true);
    setStatus('Encoding exact local artifact…');
    const result = await approvePendingAgentExportReview(runtime, pending);
    // Cleanup can precede artifact creation; release a retired encoding result
    // here without publishing it into the replacement review.
    if (!mountedRef.current || pendingRef.current !== pending) {
      if (result.code === 'prepared') releasePreparedAgentExportReview(runtime, result.review);
      return;
    }
    pendingRef.current = null;
    setPending(null);
    setBusy(false);
    if (result.code === 'prepared') {
      preparedRef.current = result.review;
      setPrepared(result.review);
      setStatus(
        'Prepared locally. Review the exact encoded preview before requesting the browser download.',
      );
      return;
    }
    setStatus(
      result.code === 'export-uncertain'
        ? 'Encoding status is uncertain. It will not retry automatically.'
        : 'The export review is no longer current.',
    );
    onResolved('unavailable');
  };

  const download = async () => {
    if (!mountedRef.current || !prepared || preparedRef.current !== prepared) return;
    setBusy(true);
    const result = await requestApprovedAgentExportDownload(runtime, prepared);
    if (!mountedRef.current || preparedRef.current !== prepared) return;
    preparedRef.current = null;
    setPrepared(null);
    setBusy(false);
    setStatus(
      result.code === 'download-requested'
        ? 'Browser download requested. Your browser controls the destination; this does not prove the file was saved.'
        : 'Browser download status is uncertain. No automatic retry will occur.',
    );
    onResolved(result.code === 'download-requested' ? 'approved' : 'download-uncertain');
  };

  const reject = () => {
    if (prepared) releasePreparedAgentExportReview(runtime, prepared);
    preparedRef.current = null;
    pendingRef.current = null;
    setPrepared(null);
    setPending(null);
    onResolved('rejected');
  };

  const filename = request.filenamePattern
    .replace('{index}', '1')
    .replace('{format}', request.format === 'jpeg' ? 'jpg' : request.format);
  const preparedPreview = prepared?.prepared[0]?.preview;

  return (
    <section
      aria-busy={busy}
      aria-labelledby="agent-export-request-title"
      className="mt-3 rounded border border-accent bg-panel p-4"
    >
      <h3 className="text-[13px] font-medium text-primary" id="agent-export-request-title">
        Review Export Request
      </h3>
      <p className="mt-2 text-[12px] leading-5 text-muted">
        {AGENT_EXPORT_REQUEST_AUTHORITY_COPY}
      </p>
      <p className="numeric mt-3 rounded border border-border bg-panel-raised px-2 py-2 text-[12px] leading-5 text-primary">
        “{filename}” · {request.format.toUpperCase()} · {request.scope} · {request.scale}× · at most{' '}
        {request.maxPixels} pixels and {request.maxBytes} bytes.
      </p>
      {pending?.previewUrl ? (
        <img
          alt="Proposed local export preview"
          className="mt-3 max-h-48 rounded border border-border"
          src={pending.previewUrl}
        />
      ) : null}
      {prepared ? (
        <>
          <p className="mt-3 text-[12px] leading-5 text-primary">
            {agentExportPreparedArtifactAuthoritySentenceV1(
              prepared.prepared[0]?.fileName,
            )}
          </p>
          {preparedPreview?.objectUrl || preparedPreview?.dataUrl ? (
            <img
              alt="Prepared export preview"
              className="mt-3 max-h-48 rounded border border-border"
              src={preparedPreview?.objectUrl ?? preparedPreview?.dataUrl}
            />
          ) : null}
        </>
      ) : null}
      {/* Stacked, not paired: both labels are long enough that a two-up grid
          would wrap or clip them in the decision column, and a clipped label
          on an approval control is the one place truncation cannot go. */}
      <div className="mt-4 grid gap-2">
        {!prepared ? (
          <button
            className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy || !pending}
            onClick={() => void approve()}
            type="button"
          >
            Approve Encoding Locally
          </button>
        ) : (
          <button
            className="focus-ring min-h-11 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[13px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
            onClick={() => void download()}
            type="button"
          >
            Request Browser Download
          </button>
        )}
        <button
          className="focus-ring min-h-11 rounded border border-border bg-panel-raised px-3 text-[13px] text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy}
          onClick={reject}
          type="button"
        >
          Reject and Remove Request
        </button>
      </div>
      <p aria-live="polite" className="mt-3 text-[12px] leading-5 text-secondary" role="status">
        {status}
      </p>
    </section>
  );
}
