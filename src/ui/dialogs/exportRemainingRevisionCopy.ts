import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import type { ExportRemainingRevision } from './exportRemainingRevisionModel';

export const EXPORT_REMAINING_REVISION_COPY = {
  title: 'Revised Remaining Files',
  action: 'Export Revised Remaining',
  hint: 'Only unfinished files use the proposed quality and maximum size. Requested and omitted files keep their earlier settings and outcomes. Editing requests no downloads; use Export Revised Remaining to continue.',
  uncertain: 'Revised continuation requires Continue Without This File for every unconfirmed request. To retry those files, restore the unchanged settings and use Export Remaining; retrying may download a duplicate.',
  noEffectiveChange: 'No never-requested file has an effective quality or maximum-size change. Quality applies only to formats that use it; unconfirmed requests keep their earlier settings.',
  historicalSettings: 'Retained settings for this file',
  currentSettings: 'Settings for the latest attempt or next request',
  proposal: 'Proposed settings',
} as const;

export const exportRemainingRevisionSummary = (remaining: number, changed: number) =>
  countNoun(remaining, 'unfinished file') + ' · ' + countNoun(changed, 'file with revised settings', 'files with revised settings');

export function exportRemainingRevisionChange(change: ExportRemainingRevision): string {
  const parts: string[] = [];
  if (change.previous.quality !== change.next.quality) {
    const quality = (value: number | undefined) => value === undefined ? 'not applicable' : Math.round(value * 100).toString() + '%';
    parts.push('Quality: ' + arrowText(quality(change.previous.quality), quality(change.next.quality)));
  }
  if (change.previous.maxBytes !== change.next.maxBytes) {
    const limit = (value: number | undefined) => value === undefined ? 'unlimited' : countNoun(value, 'byte');
    parts.push('Maximum per file: ' + arrowText(limit(change.previous.maxBytes), limit(change.next.maxBytes)));
  }
  return parts.join(' · ');
}
