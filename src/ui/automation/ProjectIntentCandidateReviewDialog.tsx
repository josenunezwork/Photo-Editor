import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Download } from 'lucide-react';

import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

export type ProjectIntentCandidateReviewSource = 'Local Companion Proposal' | 'Imported Plan';
export interface ProjectIntentCandidateReviewDownloadFeedback { readonly kind: 'failure' | 'status'; readonly message: string; }
export type ProjectIntentCandidateReviewCopyFeedback = ProjectIntentCandidateReviewDownloadFeedback;

export interface ProjectIntentCandidateReviewDialogProps {
  readonly canonicalJson: string;
  readonly capabilityGapCount: number;
  readonly copyFeedback?: ProjectIntentCandidateReviewCopyFeedback | null;
  readonly downloadFeedback?: ProjectIntentCandidateReviewDownloadFeedback | null;
  readonly fingerprint: string;
  readonly onCopy?: () => void;
  readonly onDownload: () => void;
  readonly onExactJsonVisibilityChange?: (visible: boolean) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly oneTimeCount: number;
  readonly open: boolean;
  readonly planningOnlyCount: number;
  readonly replayableStepLabels: readonly string[];
  readonly representativeTitle: string | null;
  readonly requestedOutcome: string | null;
  readonly sourceLabel: ProjectIntentCandidateReviewSource;
  readonly targetCount: number;
}

export const PROJECT_INTENT_CANDIDATE_REVIEW_BOUNDARY = 'Review does not approve, queue, run, contact provider, or authorize.';
export const PROJECT_INTENT_IMPORTED_OUTCOME_FALLBACK = 'Imported candidate plan.';

/** Imported candidates never render a supplied outcome, even if a caller retained one locally. */
export function projectIntentCandidateReviewOutcome(source: ProjectIntentCandidateReviewSource, requestedOutcome: string | null): string {
  if (source === 'Imported Plan') return PROJECT_INTENT_IMPORTED_OUTCOME_FALLBACK;
  return requestedOutcome?.trim() || 'No requested outcome was supplied.';
}

/** The exact local payload is intentionally absent until the reviewer chooses to reveal it. */
export function projectIntentCandidateReviewExactJsonVisible(open: boolean, revealed: boolean): boolean {
  return open && revealed;
}

/** Converts a physical viewport height into an inherited-zoom-safe CSS height. */
export function projectIntentCandidateReviewSurfaceMaxHeight(viewportHeight: number, zoom: string | number | undefined): string | undefined {
  const parsedZoom = typeof zoom === 'number' ? zoom : typeof zoom === 'string' ? Number(zoom) : Number.NaN;
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 24 || !Number.isFinite(parsedZoom) || parsedZoom <= 0) return undefined;
  if (parsedZoom === 1) return undefined;
  const maxHeight = Math.floor(viewportHeight / parsedZoom) - 24;
  return maxHeight > 0 ? `${maxHeight}px` : undefined;
}

/** Converts a physical viewport width into an inherited-zoom-safe CSS width. */
export function projectIntentCandidateReviewSurfaceWidth(viewportWidth: number, zoom: string | number | undefined): string | undefined {
  const parsedZoom = typeof zoom === 'number' ? zoom : typeof zoom === 'string' ? Number(zoom) : Number.NaN;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 24 || !Number.isFinite(parsedZoom) || parsedZoom <= 0 || parsedZoom === 1) return undefined;
  const width = Math.floor(viewportWidth / parsedZoom) - 24;
  return width > 0 ? `${width}px` : undefined;
}

/** Static advisory boundary shared by the dialog and server-rendered review artifacts. */
export function ProjectIntentCandidateReviewBoundary() {
  return <section aria-label="Candidate review boundary" className="rounded border border-accent-muted bg-accent-muted/20 p-3">
    <div className="flex flex-wrap gap-2">
      <span className="rounded border border-border px-2 py-0.5 text-[10px] text-secondary">Local Review</span>
      <span className="rounded border border-border px-2 py-0.5 text-[10px] text-secondary">Unverified Proposal</span>
      <span className="rounded border border-border px-2 py-0.5 text-[10px] text-secondary">Current Plan Unchanged</span>
    </div>
    <p className="mt-2 text-[12px] leading-5 text-secondary">{PROJECT_INTENT_CANDIDATE_REVIEW_BOUNDARY}</p>
  </section>;
}

/** Keeps the canonical payload out of the rendered tree until explicit local disclosure. */
export function ProjectIntentCandidateReviewJsonDisclosure({ canonicalJson, copyFeedback = null, onCopy, onVisibilityChange, visible }: { readonly canonicalJson: string; readonly copyFeedback?: ProjectIntentCandidateReviewCopyFeedback | null; readonly onCopy?: () => void; readonly onVisibilityChange: (visible: boolean) => void; readonly visible: boolean }) {
  return <section aria-labelledby="candidate-exact-json" className="mt-4 rounded border border-border bg-input p-3">
    <h2 className="text-[12px] font-medium text-primary" id="candidate-exact-json">Exact Candidate JSON</h2>
    <p className="mt-1 text-[12px] leading-5 text-secondary">This local content may include IDs, model-authored text, arguments, gap prose, and paths already present locally. Nothing is sent.</p>
    {!visible ? <button aria-expanded="false" aria-controls="candidate-exact-json-content" className="focus-ring mt-3 inline-flex min-h-11 items-center rounded border border-border bg-panel px-3 text-[12px] text-primary transition-colors hover:bg-hover" onClick={() => onVisibilityChange(true)} type="button">Show Exact Candidate JSON</button> : <><button aria-expanded="true" aria-controls="candidate-exact-json-content" className="focus-ring mt-3 inline-flex min-h-11 items-center rounded border border-border bg-panel px-3 text-[12px] text-primary transition-colors hover:bg-hover" onClick={() => onVisibilityChange(false)} type="button">Hide Exact Candidate JSON</button>{onCopy ? <div className="mt-3 min-w-0 max-w-full"><button className="focus-ring inline-flex min-h-11 max-w-full items-center break-words rounded border border-border bg-panel px-3 text-left text-[12px] text-primary transition-colors hover:bg-hover" onClick={onCopy} type="button">Copy Candidate JSON</button>{copyFeedback ? <ProjectIntentCandidateReviewCopyFeedbackNotice feedback={copyFeedback} /> : null}</div> : null}<pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-border bg-app p-3 font-mono text-[11px] leading-4 text-secondary" id="candidate-exact-json-content">{canonicalJson}</pre></>}
  </section>;
}

/** Parent-owned, fixed action feedback; this dialog never derives or augments its text. */
export function ProjectIntentCandidateReviewDownloadFeedbackNotice({ feedback }: { readonly feedback: ProjectIntentCandidateReviewDownloadFeedback }) {
  return <p aria-atomic="true" className={feedback.kind === 'failure' ? 'mt-2 max-w-full break-words text-[11px] leading-4 text-red-100' : 'mt-2 max-w-full break-words text-[11px] leading-4 text-secondary'} role={feedback.kind === 'failure' ? 'alert' : 'status'}>{feedback.message}</p>;
}

/** Copy feedback is deliberately separate from download feedback to preserve each local handoff result. */
export function ProjectIntentCandidateReviewCopyFeedbackNotice({ feedback }: { readonly feedback: ProjectIntentCandidateReviewCopyFeedback }) {
  return <p aria-atomic="true" className={feedback.kind === 'failure' ? 'mt-2 max-w-full break-words text-[11px] leading-4 text-red-100' : 'mt-2 max-w-full break-words text-[11px] leading-4 text-secondary'} role={feedback.kind === 'failure' ? 'alert' : 'status'}>{feedback.message}</p>;
}

function countLabel(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

/**
 * A read-only inspection surface. Its parent retains all plan-replacement and
 * download authority; this dialog only exposes the supplied local review data.
 */
export function ProjectIntentCandidateReviewDialog({
  canonicalJson,
  capabilityGapCount,
  copyFeedback = null,
  downloadFeedback = null,
  fingerprint,
  onCopy,
  onDownload,
  onExactJsonVisibilityChange,
  onOpenChange,
  oneTimeCount,
  open,
  planningOnlyCount,
  replayableStepLabels,
  representativeTitle,
  requestedOutcome,
  sourceLabel,
  targetCount,
}: ProjectIntentCandidateReviewDialogProps) {
  const [revealed, setRevealed] = useState(false);
  const [surfaceStyle, setSurfaceStyle] = useState<CSSProperties | undefined>(undefined);
  const initialFocusRef = useRef<HTMLDivElement>(null);
  const exactJsonVisible = projectIntentCandidateReviewExactJsonVisible(open, revealed);

  useEffect(() => {
    if (!open) setRevealed(false);
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === 'undefined' || typeof window === 'undefined') {
      setSurfaceStyle(undefined);
      return;
    }
    const root = document.documentElement;
    const updateSurfaceHeight = () => {
      const viewport = window.visualViewport;
      const zoom = window.getComputedStyle(root).zoom;
      const maxHeight = projectIntentCandidateReviewSurfaceMaxHeight(viewport?.height ?? window.innerHeight, zoom);
      const width = projectIntentCandidateReviewSurfaceWidth(viewport?.width ?? window.innerWidth, zoom);
      setSurfaceStyle(maxHeight || width ? { ...(maxHeight ? { maxHeight } : {}), ...(width ? { width } : {}) } : undefined);
    };
    updateSurfaceHeight();
    const visualViewport = window.visualViewport;
    window.addEventListener('resize', updateSurfaceHeight);
    visualViewport?.addEventListener('resize', updateSurfaceHeight);
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(updateSurfaceHeight);
    observer?.observe(root, { attributeFilter: ['class', 'style'], attributes: true });
    return () => {
      window.removeEventListener('resize', updateSurfaceHeight);
      visualViewport?.removeEventListener('resize', updateSurfaceHeight);
      observer?.disconnect();
    };
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setRevealed(false);
    onOpenChange(nextOpen);
  };
  const handleExactJsonVisibilityChange = (visible: boolean) => {
    onExactJsonVisibilityChange?.(visible);
    setRevealed(visible);
  };

  return (
    <Dialog
      description="Inspect this staged candidate locally before any separate replacement decision."
      initialFocusRef={initialFocusRef}
      onOpenChange={handleOpenChange}
      open={open}
      showCloseButton={false}
      surfaceWidthClass="w-[min(640px,calc(100vw-24px))]"
      surfaceStyle={surfaceStyle}
      title="Candidate Plan Review"
    >
      <div className="focus-ring rounded" ref={initialFocusRef} tabIndex={-1}><ProjectIntentCandidateReviewBoundary /></div>

      <dl className="mt-4 grid gap-x-4 gap-y-3 text-[12px] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0"><dt className="text-muted">Source</dt><dd className="mt-0.5 break-words text-primary">{sourceLabel}</dd></div>
        <div className="min-w-0"><dt className="text-muted">Plan Fingerprint</dt><dd className="mt-0.5 break-all font-mono text-primary">{fingerprint}</dd><p className="mt-1 text-[11px] leading-4 text-muted">Correlation only; not authentication or authorization.</p></div>
        <div className="min-w-0"><dt className="text-muted">Requested Outcome</dt><dd className="mt-0.5 break-words text-primary">{projectIntentCandidateReviewOutcome(sourceLabel, requestedOutcome)}</dd></div>
        <div className="min-w-0"><dt className="text-muted">Representative</dt><dd className="mt-0.5 break-words text-primary">{representativeTitle?.trim() || 'No representative document available.'}</dd></div>
      </dl>

      <section aria-labelledby="candidate-plan-scope" className="mt-4 rounded border border-border bg-input p-3">
        <h2 className="text-[12px] font-medium text-primary" id="candidate-plan-scope">Candidate Scope</h2>
        <p className="mt-1 text-[12px] leading-5 text-secondary">{countLabel(targetCount, 'target')} · {countLabel(oneTimeCount, 'one-time action')} · {countLabel(planningOnlyCount, 'planning-only action')} · {countLabel(capabilityGapCount, 'capability gap')}</p>
      </section>

      <section aria-labelledby="candidate-plan-steps" className="mt-4 rounded border border-border bg-input p-3">
        <h2 className="text-[12px] font-medium text-primary" id="candidate-plan-steps">Replayable Steps</h2>
        {replayableStepLabels.length ? <ol className="mt-2 list-decimal space-y-1 break-words pl-5 text-[12px] leading-5 text-secondary">{replayableStepLabels.map((label, index) => <li key={`${index}-${label}`}>{label}</li>)}</ol> : <p className="mt-1 text-[12px] leading-5 text-secondary">No replayable steps are staged.</p>}
      </section>

      <ProjectIntentCandidateReviewJsonDisclosure canonicalJson={canonicalJson} copyFeedback={copyFeedback} onCopy={onCopy} onVisibilityChange={handleExactJsonVisibilityChange} visible={exactJsonVisible} />

      <footer className={`${DIALOG_SPLIT_FOOTER_CLASS} flex-wrap`}>
        <div className="min-w-0 max-w-full"><button className="focus-ring inline-flex min-h-11 items-center gap-2 rounded border border-border bg-input px-3 text-[12px] text-primary transition-colors hover:bg-hover" onClick={onDownload} type="button"><Download aria-hidden="true" className="h-4 w-4" />Download Candidate JSON</button>{downloadFeedback ? <ProjectIntentCandidateReviewDownloadFeedbackNotice feedback={downloadFeedback} /> : null}</div>
        <button className="focus-ring inline-flex min-h-11 items-center rounded border border-border bg-input px-4 text-[12px] text-primary transition-colors hover:bg-hover" onClick={() => handleOpenChange(false)} type="button">Close Review</button>
      </footer>
    </Dialog>
  );
}
