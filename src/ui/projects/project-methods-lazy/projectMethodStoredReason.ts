import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { storedRunReason } from '@/ui/automation/jobs/storedRunReason';

import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';

/**
 * A photo's reason as the project page says it. `row.reason` stays as stored, since grouping matches it by equality.
 * `stored` is the saved text when it has no plain words, for Details.
 */
export function projectMethodShownReason(row: Pick<ProjectMethodResultRow, 'reason' | 'failure'>): { readonly text: string; readonly stored: string | null } {
  if (row.reason === null) return { text: PROJECT_METHODS_COPY.checkFailed, stored: null };
  const { failures, failedCapability, capabilityVerdicts, capabilityMeasurements } = row.failure ?? {};
  // A reason built from recorded checks is already this page's own copy.
  if (failures?.length || failedCapability || capabilityVerdicts || capabilityMeasurements) return { text: row.reason, stored: null };
  const reason = storedRunReason(row.reason, 'photo');
  return reason.known ? { text: reason.text, stored: null } : { text: PROJECT_METHOD_COPY.failedChecks, stored: reason.stored };
}
