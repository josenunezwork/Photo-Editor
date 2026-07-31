import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createProjectTargetCriteriaV1 } from '@/lib/automation/projectTargetCriteria';
import {
  formatProjectTargetCriteriaReview,
  ProjectTargetCriteriaPlanner,
  requestProjectTargetCriteriaPlannerProposal,
} from './ProjectTargetCriteriaPlanner';

describe('ProjectTargetCriteriaPlanner', () => {
  const criteria = createProjectTargetCriteriaV1({
    match: 'all',
    predicates: [
      { field: 'rating', operator: 'gte', value: 4 },
      { field: 'orientation', operator: 'eq', value: 'landscape' },
      { field: 'megapixels', operator: 'lte', value: 24 },
    ],
    order: 'rating-desc',
    take: 12,
  });

  it('formats every closed AST field for human review', () => {
    expect(formatProjectTargetCriteriaReview(criteria)).toEqual([
      'Match: all predicates',
      'Predicate 1: Rating is at least 4 stars',
      'Predicate 2: Orientation equals Landscape',
      'Predicate 3: Megapixels is at most 24',
      'Order: Highest rating first',
      'Maximum matches: 12',
    ]);
    expect(formatProjectTargetCriteriaReview(createProjectTargetCriteriaV1({
      match: 'any',
      predicates: [
        { field: 'flag', operator: 'eq', value: 'pick' },
        { field: 'source-kind', operator: 'eq', value: 'handle' },
      ],
      order: 'added-newest',
      take: 1,
    }))).toEqual([
      'Match: any predicate',
      'Predicate 1: Flag equals Picked',
      'Predicate 2: Source kind equals Original file',
      'Order: Newest added first',
      'Maximum matches: 1',
    ]);
    expect(formatProjectTargetCriteriaReview(createProjectTargetCriteriaV1({ match: 'any', predicates: [], order: 'project-order', take: null }))).toEqual([
      'Match: any predicate', 'Predicates: no filters', 'Order: Project order', 'Maximum matches: all matches',
    ]);
  });

  it('renders a bounded retry consent gate and never auto-applies rules', () => {
    const onApply = vi.fn();
    const html = renderToStaticMarkup(createElement(ProjectTargetCriteriaPlanner, { invalidationKey: 'v1', onApply }));
    expect(html).toContain('Gemini Rule Helper');
    expect(html).toContain('I approve this interpretation attempt, including up to two bounded remote requests');
    expect(html).toContain('The sentence may be sent in up to two bounded requests if one correction is needed.');
    expect(html).toContain('No project metadata is attached automatically');
    expect(html).toContain('any details typed into the sentence itself are sent');
    expect(html).toContain('disabled=""');
    expect(onApply).not.toHaveBeenCalled();
  });

  it('executes the injected request only after synchronously consuming consent with the exact closed payload', async () => {
    const events: string[] = [];
    const request = vi.fn(async (payload: unknown, options: { signal: AbortSignal }) => {
      events.push(`request:${JSON.stringify(payload)}:${options.signal.aborted}`);
      return { kind: 'criteria' as const, criteria };
    });
    const response = await requestProjectTargetCriteriaPlannerProposal({
      criteriaText: 'picked landscapes',
      onConsentConsumed: () => events.push('consent-consumed'),
      request,
      signal: new AbortController().signal,
    });
    expect(events).toEqual(['consent-consumed', 'request:{"allowRemoteContent":true,"criteriaText":"picked landscapes"}:false']);
    expect(request).toHaveBeenCalledWith({ allowRemoteContent: true, criteriaText: 'picked landscapes' }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(response).toEqual({ kind: 'criteria', criteria });
  });

  it('keeps provider imports dynamic, sends only the closed text envelope, and fences late responses', () => {
    const source = readFileSync(new URL('./ProjectTargetCriteriaPlanner.tsx', import.meta.url), 'utf8');
    expect(source).toContain("import('@/lib/automation/projectTargetCriteriaCompanion')");
    expect(source).not.toContain("from '@/lib/automation/projectTargetCriteriaCompanion'");
    expect(source).toContain('{ allowRemoteContent: true, criteriaText }');
    expect(source).toContain('requestCriteria?: ProjectTargetCriteriaPlannerRequest');
    expect(source).toContain('operationRef.current !== operation');
    expect(source).toContain('controllerRef.current?.abort()');
    expect(source).toContain('[invalidationKey]');
    expect(source).toContain('onConsentConsumed();');
    expect(source).toContain('mountedRef.current = true;');
    expect(source).toContain('onPlanningChangeRef.current?.(false);');
  });

  it('revokes interpretation-attempt approval whenever the reviewed sentence changes', () => {
    const source = readFileSync(new URL('./ProjectTargetCriteriaPlanner.tsx', import.meta.url), 'utf8');
    expect(source).toContain('const updateText = (event: ChangeEvent<HTMLTextAreaElement>) => {\n    setCriteriaText(event.target.value);\n    // A checkbox authorizes only the exact sentence reviewed above.\n    setConsented(false);');
    expect(source).toContain('Cancel Rule Request');
    expect(source).toContain('onClick={cancelActiveRequest}');
  });

  it('resets on parent invalidation without scheduling helper focus', () => {
    const source = readFileSync(new URL('./ProjectTargetCriteriaPlanner.tsx', import.meta.url), 'utf8');
    const invalidationEffect = source.slice(source.indexOf('useEffect(() => {\n    if (latestInvalidationRef.current === invalidationKey)'), source.indexOf('  useEffect(() => {\n    if (phase === \'review-criteria\')'));
    expect(invalidationEffect).toContain('controllerRef.current?.abort();');
    expect(invalidationEffect).toContain("setPhase('draft');");
    expect(invalidationEffect).not.toContain('requestAnimationFrame');
    expect(invalidationEffect).not.toContain('focus(');
  });

  it('provides bounded generic visual, unsupported, and may-have-sent failure outcomes without rendering provider reasons', () => {
    const source = readFileSync(new URL('./ProjectTargetCriteriaPlanner.tsx', import.meta.url), 'utf8');
    expect(source).toContain("result.kind === 'requires-visual-review'");
    expect(source).toContain("result.kind === 'criteria'");
    expect(source).toContain('This sentence depends on visual image content.');
    expect(source).toContain('could not be represented as supported local match rules');
    expect(source).toContain('criteria sentence may have been sent in up to two bounded requests');
    expect(source).not.toContain('{result.reason}');
    expect(source).toContain('Replace Local Match Rules');
    expect(source).toContain('Discard');
    expect(source).toContain('min-h-11');
    expect(source).toContain('Sent sentence:');
    expect(source).toContain('Exact normalized sentence for this interpretation attempt:');
    expect(source).toContain('No images were sent and Gemini did not preselect anything.');
    expect(source).toContain('manual metadata filters above, or use Back to AI Treatment below');
  });

  it('retains a sent sentence in a distinct cancelled terminal state until acknowledged', () => {
    const source = readFileSync(new URL('./ProjectTargetCriteriaPlanner.tsx', import.meta.url), 'utf8');
    expect(source).toContain("| 'cancelled';");
    expect(source).toContain("if (phase === 'requesting') {\n      setPhase('cancelled');");
    expect(source).toContain('setSentCriteriaText(normalizedCriteriaText);');
    expect(source).toContain('The interpretation attempt was canceled locally. Sent content cannot be retracted. No rules were applied and there is no automatic retry; fresh consent is required.');
    expect(source).toContain('Acknowledge and Edit Rule');
    expect(source).toContain('setSentCriteriaText(null);\n    setPhase(\'draft\');');
    expect(source).not.toContain('{result.reason}');
  });
});
