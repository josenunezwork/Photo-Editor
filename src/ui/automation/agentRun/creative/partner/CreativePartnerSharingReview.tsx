import type { CreativeAssignmentAllowanceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerSharingScopeV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { CREATIVE_PARTNER_SHARING_COPY as COPY, CREATIVE_PARTNER_OPERATION_COPY } from './creativePartnerSharingCopy';
export interface CreativePartnerSharingReviewProps {
  readonly review: Readonly<{
    reviewId: string;
    scope: CreativePartnerSharingScopeV1;
    sourceLabels: readonly string[];
    images: readonly Readonly<{ partId: string; label: string; dataUrl: string; width: number; height: number; bytes: number }>[];
    allowance: CreativeAssignmentAllowanceV1 | null;
  }>;
  readonly status: 'ready' | 'sending' | 'stale' | 'unavailable';
  readonly onSendReviewedRequest: (reviewId: string) => void;
  readonly onCancel: () => void;
}
/** Controlled review only: no key store, grant, coordinator or transport is imported. */
export function CreativePartnerSharingReview({ review, status, onSendReviewedRequest, onCancel }: CreativePartnerSharingReviewProps) {
  const { scope, allowance } = review;
  return <section aria-label={COPY.title} className="space-y-3 rounded border border-border bg-panel p-3">
    <h3 className="text-[13px] font-semibold text-primary">{COPY.title}</h3>
    <p className="text-[12px] font-medium text-primary">{COPY.recipient(scope.provider, scope.model)}</p>
    <p className="text-[12px] text-secondary">{COPY.detail}</p>
    <div className="text-[12px] text-primary"><p>{COPY.sources(scope.sources.length)}</p><ul>{review.sourceLabels.map((label, index) => <li key={index}>{label}</li>)}</ul></div>
    <div className="flex flex-wrap gap-2" aria-label={COPY.images} role="group">{review.images.map(image => <figure key={image.partId} className="max-w-40">
      <img src={image.dataUrl} alt={image.label} className="max-h-32 rounded object-contain" />
      <figcaption className="text-[12px] text-secondary">{image.label}<br />{COPY.image(image.width, image.height, image.bytes)}</figcaption>
    </figure>)}</div>
    <p className="text-[12px] text-secondary">{COPY.imageLimits(scope.maxImageEdge, scope.maxImageBytes)}</p>
    <p className="text-[12px] text-secondary">{scope.allowDerived ? COPY.derived : COPY.noDerived}</p>
    <div aria-label={COPY.text} className="space-y-2 whitespace-pre-wrap break-words text-[12px] text-primary" role="group">{scope.selectedText.map((text, index) => <p key={index}>{text}</p>)}</div>
    {scope.context ? <p className="text-[12px] text-secondary">{COPY.context}</p> : null}
    <p aria-label={COPY.operations} className="text-[12px] text-secondary" role="group">{scope.operations.map(operation => CREATIVE_PARTNER_OPERATION_COPY[operation]).join(' · ')}</p>
    <p className="text-[12px] text-primary">{allowance !== null && allowance.allowanceId !== null ? COPY.retainedLimits : COPY.limits}</p>
    {allowance?.expiresAt ? <p className="text-[12px] text-primary">{COPY.expiry(allowance.expiresAt)}</p> : null}
    {allowance ? <p className="text-[12px] text-primary">{COPY.remaining(Math.max(0, allowance.requestsLimit - allowance.requestsSpent), Math.max(0, allowance.modelAttemptsLimit - allowance.modelAttemptsSpent))}</p> : null}
    <p className="text-[12px] text-secondary">{COPY.accounting}</p><p className="text-[12px] text-secondary">{COPY.cost}</p>
    {status !== 'ready' ? <p role="status" className="text-[12px] text-primary">{status === 'sending' ? COPY.sending : status === 'stale' ? COPY.stale : COPY.unavailable}</p> : null}
    <div className="flex flex-wrap gap-2"><button type="button" disabled={status !== 'ready'} onClick={() => onSendReviewedRequest(review.reviewId)}
      className="btn btn-solid focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 min-w-7 [@media(pointer:coarse)]:min-w-11 rounded border border-action-border bg-action px-3 py-1 text-[12px] font-medium text-on-action hover:bg-action-hover">{COPY.send}</button>
    <button type="button" onClick={onCancel} className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 min-w-7 [@media(pointer:coarse)]:min-w-11 rounded border border-transparent bg-button-fill px-3 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover">{COPY.cancel}</button></div>
  </section>;
}
