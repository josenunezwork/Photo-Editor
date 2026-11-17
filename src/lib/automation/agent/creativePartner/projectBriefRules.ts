import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';

export interface ProjectBriefRules {
  readonly protectLabelColours: boolean;
  readonly protectWhiteBackground: boolean;
  readonly noted: readonly string[];
}

/** Unknown wording remains visible as unverified intent; it never grants a capability. */
export function mapProjectBriefRules(brief: LibraryProjectBriefV1 | undefined): ProjectBriefRules {
  let protectLabelColours = false, protectWhiteBackground = false;
  const noted: string[] = [];
  const lines = brief ? [brief.objective, ...brief.keep, ...brief.avoid.map(line => `Avoid ${line}`), ...brief.successChecks] : [];
  for (const line of lines.map(value => value.trim()).filter(Boolean)) {
    const labels = /\b(?:label|labels|text|logo|logos)\b/iu.test(line) && /\bcolou?rs?\b/iu.test(line)
      && /\b(?:never|unchanged|preserve|protect|keep|avoid|don[’']t|do not)\b/iu.test(line);
    const white = /\bbackgrounds?\b/iu.test(line) && /\b(?:pure\s+)?white\b/iu.test(line)
      && /\b(?:keep|preserve|protect|stay|remain|must)\b/iu.test(line);
    if (labels) protectLabelColours = true;
    if (white) protectWhiteBackground = true;
    if (!labels && !white) noted.push(line);
  }
  return { protectLabelColours, protectWhiteBackground, noted };
}

/** Without reliable text detection, refusing pixel treatments is the only honest label-colour guarantee. */
export function projectBriefGraphBlock(rules: ProjectBriefRules, graph: CreativeAssignmentGraphV1, whiteSubjectRegionId: string | null = null): 'labels' | 'white' | null {
  const treatments = graph.operations.filter(operation => operation.kind !== 'crop');
  if (rules.protectLabelColours && treatments.length) return 'labels';
  if (rules.protectWhiteBackground && treatments.some(operation => operation.scope.kind !== 'region' || operation.scope.regionId !== whiteSubjectRegionId)) return 'white';
  return null;
}
