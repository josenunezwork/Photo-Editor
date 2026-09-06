import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreativeCandidateProposalV1, CreativeCritiqueReplyV1, CreativeCritiqueRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { CreativePlannerHostV1, CreativePlannerSharingReviewV1 } from './creativePlannerHost';
import { CREATIVE_PLANNER_FAILURE_COPY, CREATIVE_PLANNER_UI_COPY as COPY, creativePlannerCandidateTitle, creativePlannerCandidateValues, creativePlannerImageLabel, creativePlannerPreviewLabel, creativePlannerProviderLabel } from './creativePlannerUiCopy';

export interface CreativePlannerPanelProps {
  readonly host: CreativePlannerHostV1;
  /** Original source/provider/request identity; exclude own audition candidate/reference epochs. */
  readonly contextKey: string;
  readonly canPlan?: boolean;
  readonly canReview?: boolean;
}

const BUTTON = 'focus-ring min-h-11 rounded border border-control bg-input px-3 py-2 text-[13px] text-primary hover:bg-hover disabled:opacity-50';

export function CreativePlannerPanel({ host, contextKey, canPlan = false, canReview = false }: CreativePlannerPanelProps) {
  const [sharing, setSharing] = useState<CreativePlannerSharingReviewV1 | null>(null);
  const [proposal, setProposal] = useState<CreativeCandidateProposalV1 | null>(null);
  const [critique, setCritique] = useState<{ request: CreativeCritiqueRequestV1; reply: CreativeCritiqueReplyV1 } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [presentedImages, setPresentedImages] = useState<ReadonlySet<string>>(new Set());
  const [imageFailed, setImageFailed] = useState(false);
  const active = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const epoch = useRef(0);
  const sharingHeading = useRef<HTMLHeadingElement>(null);
  const candidateHeading = useRef<HTMLHeadingElement>(null);
  const critiqueHeading = useRef<HTMLHeadingElement>(null);
  const invalidatePending = useCallback(() => {
    epoch.current++;
    active.current?.abort();
    host.cancel();
  }, [host]);

  useEffect(() => {
    epoch.current++;
    active.current?.abort(); active.current = null; sending.current = false;
    setSharing(null); setProposal(null); setCritique(null); setSelected(null); setPending(false); setStatus(null);
    return invalidatePending;
  }, [host, contextKey, invalidatePending]);
  useEffect(() => { if (sharing) sharingHeading.current?.focus(); }, [sharing]);
  useEffect(() => { if (proposal) candidateHeading.current?.focus(); }, [proposal]);
  useEffect(() => { if (critique) critiqueHeading.current?.focus(); }, [critique]);

  const cancel = (): void => {
    epoch.current++;
    active.current?.abort(); active.current = null; sending.current = false; host.cancel();
    setSharing(null); setPending(false); setStatus(COPY.cancelled);
  };
  const prepare = async (kind: 'directions' | 'critique'): Promise<void> => {
    if (sending.current || (kind === 'directions' ? !canPlan : !canReview)) return;
    sending.current = true;
    active.current?.abort(); host.cancel();
    const controller = new AbortController(); active.current = controller;
    const currentEpoch = ++epoch.current;
    if (kind === 'directions') { setProposal(null); setSelected(null); setCritique(null); }
    setPending(true); setSharing(null); setPresentedImages(new Set()); setImageFailed(false); setStatus(COPY.preparing);
    let review: CreativePlannerSharingReviewV1 | null = null;
    try { review = await (kind === 'directions' ? host.prepareDirections(controller.signal) : host.prepareCritique(controller.signal)); } catch { /* Admission failure remains local. */ }
    if (controller.signal.aborted || currentEpoch !== epoch.current) return;
    sending.current = false; setPending(false); setSharing(review); setStatus(review ? null : COPY.preparationRefused);
  };
  const send = async (): Promise<void> => {
    if (sending.current || !sharing || imageFailed || !sharing.review.request.images.every((part) => presentedImages.has(part.partId)) || !active.current || active.current.signal.aborted) return;
    sending.current = true;
    const controller = active.current, currentEpoch = epoch.current;
    const review = sharing;
    setPending(true); setSharing(null);
    setStatus(review.review.request.version === 'creative-planning-request-v1' ? COPY.requesting : COPY.reviewing);
    try {
      const result = await host.send(review, controller.signal);
      if (controller.signal.aborted || currentEpoch !== epoch.current) return;
      if (result.code === 'proposed') { setProposal(result.proposal); setSelected(null); setCritique(null); setStatus(null); }
      else if (result.code === 'reviewed' && review.review.request.version === 'creative-critique-request-v1') {
        setCritique({ request: review.review.request, reply: result.reply }); setStatus(null);
      } else if (result.code === 'refused') setStatus(CREATIVE_PLANNER_FAILURE_COPY[result.reason]);
    } catch { if (!controller.signal.aborted && currentEpoch === epoch.current) setStatus(CREATIVE_PLANNER_FAILURE_COPY['provider-unavailable']); }
    finally { if (currentEpoch === epoch.current) { sending.current = false; setPending(false); } }
  };
  const select = async (index: number): Promise<void> => {
    if (sending.current || !proposal) return;
    sending.current = true;
    const controller = new AbortController(), currentEpoch = epoch.current;
    active.current?.abort(); active.current = controller;
    host.cancel(); setSharing(null);
    setPending(true); setStatus(COPY.selecting);
    let shown = false;
    try { shown = await host.select(proposal.requestId, index, controller.signal); } catch { /* A failed frame cannot become selected. */ }
    if (controller.signal.aborted || currentEpoch !== epoch.current) return;
    sending.current = false; setPending(false);
    if (shown) { setSelected(index); setCritique(null); setStatus(null); }
    else setStatus(COPY.selectionRefused);
  };

  return <section aria-label={COPY.title} className="space-y-3 rounded border border-border bg-panel p-3" data-automation-workspace-host="true">
    <h3 className="text-[13px] font-semibold text-primary">{COPY.title}</h3>
    {!canPlan && !canReview ? <p className="text-[12px] text-secondary">{COPY.unavailable}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button className={BUTTON} disabled={!canPlan || pending} onClick={() => void prepare('directions')} type="button">{COPY.prepareDirections}</button>
      <button className={BUTTON} disabled={!canReview || pending} onClick={() => void prepare('critique')} title={canReview ? undefined : COPY.reviewUnavailable} type="button">{COPY.prepareCritique}</button>
    </div>
    {sharing ? <section aria-label={COPY.sharingTitle} className="space-y-3 rounded border border-accent bg-panel-raised p-3">
      <h4 className="text-[13px] font-semibold text-primary" ref={sharingHeading} tabIndex={-1}>{COPY.sharingTitle}</h4>
      <p className="text-[12px] text-secondary">{creativePlannerProviderLabel(sharing.review.provider, sharing.review.model)}</p>
      <p className="text-[12px] text-secondary">{COPY.sharingDetail}</p>
      {sharing.review.request.version === 'creative-planning-request-v1'
        ? <div><h5 className="text-[12px] text-secondary">{COPY.requestLabel}</h5><p className="mt-1 whitespace-pre-wrap break-words text-[13px] text-primary">{sharing.review.request.goal}</p></div>
        : <div><h5 className="text-[12px] text-secondary">{COPY.clausesLabel}</h5><ul className="mt-1 space-y-1 text-[13px] text-primary">{sharing.review.request.clauses.map((clause) => <li key={clause.clauseId}>{clause.text}</li>)}</ul></div>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{sharing.review.request.images.map((part) => {
        const image = sharing.images.find((candidate) => candidate.partId === part.partId);
        const label = creativePlannerImageLabel(part.role, part.width, part.height);
        return <figure className="min-w-0" key={part.partId}>{image ? <img alt={label} className="max-h-52 w-full rounded border border-border bg-canvas object-contain" onError={() => { setImageFailed(true); setStatus(COPY.imageUnavailable); }} onLoad={(event) => {
          if (event.currentTarget.naturalWidth !== part.width || event.currentTarget.naturalHeight !== part.height) { setImageFailed(true); setStatus(COPY.imageUnavailable); return; }
          setPresentedImages((prior) => new Set(prior).add(part.partId));
        }} src={image.dataUrl} /> : null}<figcaption className="mt-1 text-[12px] text-secondary">{label}</figcaption></figure>;
      })}</div>
      <div className="flex flex-wrap gap-2"><button className={BUTTON + ' border-action-border bg-action text-white hover:bg-action-hover'} disabled={pending || imageFailed || !sharing.review.request.images.every((part) => presentedImages.has(part.partId))} onClick={() => void send()} type="button">{sharing.review.request.version === 'creative-planning-request-v1' ? COPY.requestDirections : COPY.reviewResult}</button><button className={BUTTON} onClick={cancel} type="button">{COPY.cancel}</button></div>
    </section> : null}
    {proposal ? <section aria-label={COPY.candidatesTitle} className="space-y-2">
      <h4 className="text-[13px] font-semibold text-primary" ref={candidateHeading} tabIndex={-1}>{COPY.candidatesTitle}</h4>
      <p className="text-[12px] text-secondary">{COPY.candidatesDetail}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{proposal.candidates.map((candidate, index) => <article className="rounded border border-border bg-panel-raised p-3" key={`${proposal.requestId}-${index}`}>
        <h5 className="text-[13px] font-medium text-primary">{creativePlannerCandidateTitle(candidate, index)}</h5>
        <p className="mt-1 text-[12px] text-secondary">{creativePlannerCandidateValues(candidate)}</p>
        <button aria-pressed={selected === index} className={BUTTON + ' mt-2 w-full'} disabled={pending} onClick={() => void select(index)} type="button">{creativePlannerPreviewLabel(candidate, index)}</button>
        {selected === index ? <p className="mt-2 text-[12px] text-primary">{COPY.selected}</p> : null}
      </article>)}</div>
    </section> : null}
    {critique ? <section aria-label={COPY.judgmentsTitle} className="space-y-2">
      <h4 className="text-[13px] font-semibold text-primary" ref={critiqueHeading} tabIndex={-1}>{COPY.judgmentsTitle}</h4>
      <p className="text-[12px] text-secondary">{COPY.judgmentDetail}</p>
      {critique.reply.judgments.map((judgment) => <article className="rounded border border-border bg-panel-raised p-3" key={judgment.clauseId}>
        <h5 className="text-[13px] font-medium text-primary">{critique.request.clauses.find((clause) => clause.clauseId === judgment.clauseId)?.text}</h5>
        <p className="mt-1 text-[12px] text-secondary">{COPY[judgment.verdict]}</p><p className="mt-2 break-words text-[13px] text-primary">{judgment.observation}</p>
      </article>)}
    </section> : null}
    {status ? <p aria-live="polite" className="text-[12px] text-secondary" role="status">{status}</p> : null}
    {pending ? <button className={BUTTON} onClick={cancel} type="button">{COPY.stop}</button> : null}
  </section>;
}
