import { expect, it } from 'vitest';
import { mapProjectBriefRules, projectBriefGraphBlock } from './projectBriefRules';
import { creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import type { LibraryProjectBriefV1 } from '@/lib/library/types';

const brief = (keep: readonly string[], avoid: readonly string[] = []): LibraryProjectBriefV1 => ({ objective: '', keep, avoid, successChecks: [], updatedAt: 1 });
it('maps label/text colour protection and white-background protection, retaining uncheckable wording', () => {
  expect(mapProjectBriefRules(brief(['Never change label colours', 'Keep backgrounds pure white', 'Look premium']))).toEqual({ protectLabelColours: true, protectWhiteBackground: true, noted: ['Look premium'] });
  expect(mapProjectBriefRules(brief([], ['changing text colors']))).toMatchObject({ protectLabelColours: true });
  expect(mapProjectBriefRules(undefined)).toEqual({ protectLabelColours: false, protectWhiteBackground: false, noted: [] });
});
it('refuses colour drafts without pretending to detect labels, including region drafts', () => {
  const graph = creativeAssignmentGraphFixtureV1();
  const rules = mapProjectBriefRules(brief(['Preserve label colors']));
  expect(projectBriefGraphBlock(rules, graph)).toBe('labels');
  expect(projectBriefGraphBlock(rules, { ...graph, operations: [] })).toBeNull();
});
it('requires the private white-background subject mask for every pixel treatment', () => {
  const graph = creativeAssignmentGraphFixtureV1();
  const rules = mapProjectBriefRules(brief(['Keep the background white']));
  expect(projectBriefGraphBlock(rules, graph)).toBe('white');
  const scoped = { ...graph, operations: graph.operations.map(operation => ({ ...operation, scope: { kind: 'region' as const, regionId: 'subject' } })) };
  expect(projectBriefGraphBlock(rules, scoped, 'subject')).toBeNull();
  expect(projectBriefGraphBlock(rules, scoped, 'other')).toBe('white');
});
