import { countNoun } from '@/lib/shell/copyFormat';

export interface ArchiveResultItem {
  title: string;
  reason: string;
}

export type ArchiveResultKind = 'complete' | 'partial' | 'empty';

export interface ArchiveResultSummary {
  includedCount: number;
  excluded: ArchiveResultItem[];
  kind: ArchiveResultKind;
}

export function archiveResultSummary(includedCount: number, excluded: ArchiveResultItem[]): ArchiveResultSummary {
  return {
    includedCount,
    excluded,
    kind: includedCount === 0 ? 'empty' : excluded.length === 0 ? 'complete' : 'partial',
  };
}

export function archiveCountLabel(count: number, noun: string): string {
  return countNoun(count, noun);
}
