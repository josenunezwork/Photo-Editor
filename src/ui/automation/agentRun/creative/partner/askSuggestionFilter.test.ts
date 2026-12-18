import { describe, expect, it } from 'vitest';
import { ASK_STARTERS } from './askCopy';
import { ASK_NEXT_SUGGESTIONS } from './askNextWordsChoice';
import {
  ASK_SUGGESTION_LIMIT,
  filterAskSuggestions,
  inferAskSuggestionKinds,
  normalizeAskSuggestionWords,
  recentKinds,
  type AskSuggestionStack,
} from './askSuggestionFilter';

describe('askSuggestionFilter', () => {
  it('drops suggestions matching a kept temperature step or a discarded "Increase contrast", and caps at three', () => {
    const stack: AskSuggestionStack = {
      keptKinds: ['temperature'],
      discarded: ['Increase contrast'],
    };
    const candidates = [
      { id: 'warmer', text: 'make it warmer' },
      { id: 'contrast', text: 'increase contrast' },
      { id: 'brighter', text: 'Make it brighter', kinds: ['exposure'] as const },
      { id: 'vibrant', text: 'Make it more vibrant', kinds: ['vibrance'] as const },
      { id: 'sharper', text: 'Make it sharper', kinds: ['sharpen'] as const },
      { id: 'vignette', text: 'vignette', kinds: ['vignette'] as const },
    ];

    const filtered = filterAskSuggestions(candidates, stack);
    expect(filtered.map(item => item.text)).toEqual([
      'Make it brighter',
      'Make it more vibrant',
      'Make it sharper',
    ]);
    expect(filtered.some(item => /warmer/iu.test(item.text))).toBe(false);
    expect(filtered.some(item => /contrast/iu.test(item.text))).toBe(false);
    expect(filtered.length).toBeLessThanOrEqual(ASK_SUGGESTION_LIMIT);
  });

  it('drops kinds currently in the draft and requests refused for this photo', () => {
    const stack: AskSuggestionStack = {
      draftKinds: ['vibrance'],
      refused: ['Blur the background.', 'replace the background with a sunny beach'],
    };
    const candidates = [
      { id: 'vibrant', text: 'Make it more vibrant', kinds: ['vibrance'] as const },
      { id: 'blur', text: 'Blur the background' },
      { id: 'beach', text: 'Replace the background with a sunny beach' },
      { id: 'white', text: 'Make the background pure white' },
      { id: 'clarity', text: 'Add clarity', kinds: ['clarity'] as const },
    ];

    const filtered = filterAskSuggestions(candidates, stack);
    expect(filtered.map(item => item.id)).toEqual(['white', 'clarity']);
  });

  it('filters AskStarter items by property and respects a tighter caller limit', () => {
    const stack: AskSuggestionStack = {
      keptKinds: ['temperature'],
      discarded: ['Increase contrast'],
    };
    const filtered = filterAskSuggestions(ASK_STARTERS, stack, 2);
    expect(filtered).toHaveLength(2);
    expect(filtered.map(item => item.id)).toEqual(['enhance', 'brighter']);
    // Never returns more than ASK_SUGGESTION_LIMIT even when a larger limit is asked for.
    expect(filterAskSuggestions(ASK_STARTERS, null, 10)).toHaveLength(ASK_SUGGESTION_LIMIT);
  });

  it('exports recentKinds covering kept, draft, discarded, and refused steps without duplicates', () => {
    const stack: AskSuggestionStack = {
      keptKinds: ['temperature'],
      draftKinds: ['exposure', 'temperature'],
      discarded: ['Increase contrast'],
      refused: ['Blur the background', 'replace the background with a sunny beach'],
      refusedKinds: ['mark-removal'],
    };

    expect(recentKinds(stack)).toEqual([
      'temperature',
      'exposure',
      'brightness-contrast',
      'mark-removal',
      'gaussian-blur',
    ]);
    expect(recentKinds(null)).toEqual([]);
  });

  it('infers every ASK_NEXT_SUGGESTIONS entry’s declared operation kinds from its text alone', () => {
    for (const suggestion of Object.values(ASK_NEXT_SUGGESTIONS)) {
      expect(inferAskSuggestionKinds(suggestion.text), suggestion.text).toEqual([...suggestion.kinds]);
    }
    expect(inferAskSuggestionKinds('Add a soft, natural contact shadow under the product.')).toEqual(['floor-shadow']);
    expect(inferAskSuggestionKinds('replace the background with a sunny beach')).toEqual([]);
  });

  it('normalizes casing, whitespace, and trailing punctuation', () => {
    expect(normalizeAskSuggestionWords('  Increase   contrast! ')).toBe('increase contrast');
    expect(normalizeAskSuggestionWords('Make it warmer…')).toBe('make it warmer');
  });
});
