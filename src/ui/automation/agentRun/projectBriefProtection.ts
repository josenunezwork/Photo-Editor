import { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';

export interface ProjectBriefProtection {
  /** The lines Ask reads as "label colours stay as they are", in the person's words. */
  readonly labels: readonly string[];
  /** The lines Ask reads as "the background stays white". */
  readonly white: readonly string[];
  /** Lines Ask only shows. */
  readonly noted: number;
}

const EMPTY: LibraryProjectBriefV1 = { objective: '', keep: [], avoid: [], successChecks: [], updatedAt: 0 };

/** Asks Ask's own rule reader about one line at a time, so this list can never promise more than Ask enforces. */
export function projectBriefProtection(brief: LibraryProjectBriefV1): ProjectBriefProtection {
  const labels: string[] = [], white: string[] = [];
  let noted = 0;
  const read = (line: string, alone: Partial<LibraryProjectBriefV1>) => {
    const rules = mapProjectBriefRules({ ...EMPTY, ...alone });
    if (rules.protectLabelColours) labels.push(line);
    if (rules.protectWhiteBackground) white.push(line);
    noted += rules.noted.length;
  };
  read(brief.objective, { objective: brief.objective });
  for (const key of ['keep', 'avoid', 'successChecks'] as const) for (const line of brief[key]) read(line, { [key]: [line] });
  return { labels, white, noted };
}
