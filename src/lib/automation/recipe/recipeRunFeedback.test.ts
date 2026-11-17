import { describe, expect, it } from 'vitest';
import { recipeRunFeedback, recipeSetFeedback } from './recipeRunFeedback';
describe('recipe result feedback', () => {
  it('never shows a success toast for a photo needing a check', () => {
    expect(recipeRunFeedback({ needsCheck: 'Needs a check: no matte' }, 'Completed')).toEqual(['Needs a check: no matte', 'info']);
    expect(recipeRunFeedback({}, 'Completed')).toEqual(['Completed', 'success']);
  });
  it('reports checks in mixed batches and variant sets', () => {
    const [message, tone] = recipeSetFeedback([{}, { needsCheck: 'No matte' }], 'Completed');
    expect(message).toContain('1 photo needs a check');
    expect(tone).toBe('info');
    expect(recipeSetFeedback([{}], 'Completed')).toEqual(['Completed', 'success']);
  });
});
