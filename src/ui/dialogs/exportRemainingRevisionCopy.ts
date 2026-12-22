import { exportLimitText } from '@/lib/export/exportByteText';
import { arrowText, countNoun } from '@/lib/shell/copyFormat';
import type { ExportRemainingRevision } from './exportRemainingRevisionModel';

export const EXPORT_REMAINING_REVISION_COPY = {
  title: 'New Settings for Remaining Files',
  action: 'Export the Rest with New Settings',
  hint: 'Only files not yet exported use the new quality and size limit. Files already requested or skipped keep their old settings. Nothing downloads until you choose Export the Rest with New Settings.',
  uncertain: 'To use new settings, first choose Continue Without This File for each request that may not have finished. To retry those files instead, put the old settings back and choose Export Remaining. A retry may download a duplicate.',
  noEffectiveChange: 'None of the files left to export change with these settings. Quality applies only to formats that use it; unconfirmed requests keep their earlier settings.',
  historicalSettings: 'Settings kept for this file',
  currentSettings: 'Settings for the latest attempt or next request',
  proposal: 'Proposed settings',
} as const;

export const exportRemainingRevisionSummary = (remaining: number, changed: number) =>
  countNoun(remaining, 'unfinished file') + ' · ' + countNoun(changed, 'file with new settings', 'files with new settings');

export function exportRemainingRevisionChange(change: ExportRemainingRevision): string {
  const parts: string[] = [];
  if (change.previous.quality !== change.next.quality) {
    const quality = (value: number | undefined) => value === undefined ? 'not applicable' : Math.round(value * 100).toString() + '%';
    parts.push('Quality: ' + arrowText(quality(change.previous.quality), quality(change.next.quality)));
  }
  if (change.previous.maxBytes !== change.next.maxBytes) {
    const limit = (value: number | undefined) => value === undefined ? 'unlimited' : exportLimitText(value);
    parts.push('Maximum per file: ' + arrowText(limit(change.previous.maxBytes), limit(change.next.maxBytes)));
  }
  return parts.join(' · ');
}
