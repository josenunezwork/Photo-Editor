import type { CreativePartnerSharingScopeV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CONTEXT_COPY as COPY } from './contextCopy';

/** Inspectable coverage only. This component cannot send or authorize a request. */
export function ContextSharingDisclosure({ scope, photoLabels = {}, referenceLabels = {}, onReview }: {
  readonly scope: CreativePartnerSharingScopeV1 | null;
  readonly photoLabels?: Readonly<Record<string, string>>;
  readonly referenceLabels?: Readonly<Record<string, string>>;
  readonly onReview?: () => void;
}) {
  return <section aria-label={COPY.sharing} className="space-y-2 rounded border border-border p-3">
    <h3 className="text-[12px] font-medium text-primary">{COPY.sharing}</h3>
    {scope ? <>
      <p className="text-[12px] text-secondary">{COPY.recipient(scope.provider, scope.model)}</p>
      <div><h4 className="text-[12px] font-medium text-primary">{COPY.sharedText}</h4>
        <ul className="space-y-1 text-[12px] text-secondary">{scope.selectedText.map((text, index) => <li key={index} className="whitespace-pre-wrap break-words">{text}</li>)}</ul></div>
      <div><h4 className="text-[12px] font-medium text-primary">{COPY.sharedPhotos}</h4>
        <ul className="text-[12px] text-secondary">{scope.sources.map(source => <li key={source.documentId} className="break-words">{photoLabels[source.documentId] ?? source.documentId}</li>)}</ul></div>
      {scope.referenceDigests.length > 0 && <div><h4 className="text-[12px] font-medium text-primary">{COPY.sharedReferences}</h4>
        <ul className="text-[12px] text-secondary">{scope.referenceDigests.map(digest => <li key={digest} className="break-words">{referenceLabels[digest] ?? digest}</li>)}</ul></div>}
      <p className="text-[12px] text-secondary">{scope.allowDerived ? COPY.derived : COPY.noDerived}</p>
      <p className="text-[12px] text-secondary">{COPY.sharingMeaning}</p>
    </> : <p className="text-[12px] text-secondary">{COPY.notShared}</p>}
    {onReview && <button type="button" className={ASK_CONTROL_CLASS} onClick={onReview}>{COPY.reviewSharing}</button>}
  </section>;
}
