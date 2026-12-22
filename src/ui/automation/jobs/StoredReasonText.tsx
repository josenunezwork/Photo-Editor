import { DialogDetails } from '@/ui/primitives/dialogParts';

import { storedRunReason, type StoredRunReasonSubject } from './storedRunReason';

export const STORED_REASON_DETAILS = 'Details';

/** The saved text itself, one press away. */
export function StoredReasonDetails({ stored }: { readonly stored: string }) {
  return <DialogDetails summary={STORED_REASON_DETAILS}>
    <p className="whitespace-pre-wrap break-words text-secondary" data-stored-run-reason="true">{stored}</p>
  </DialogDetails>;
}

/** A stored reason in plain words. The saved text stays under Details: always in a history, else only when it has no plain words. */
export function StoredReasonText({ stored, subject, keepRecord = false }: {
  readonly stored: string;
  readonly subject: StoredRunReasonSubject;
  readonly keepRecord?: boolean;
}) {
  const reason = storedRunReason(stored, subject);
  return <>
    <span className="whitespace-pre-wrap break-words">{reason.text}</span>
    {!reason.known || (keepRecord && reason.text !== stored) ? <StoredReasonDetails stored={stored} /> : null}
  </>;
}
