import { describe, expect, it } from 'vitest';
import { ASK_GLYPH_NAMES } from '@/ui/primitives/askGlyphs';
import { ASK_CLEAN_UP_TEXT_STARTER, ASK_CROP_FOLLOW_UPS, ASK_ENGINE_STARTERS, ASK_FOLLOW_UPS, ASK_IMAGE_STARTERS, ASK_MORE_MOODS, ASK_SET_STARTERS, ASK_SHOP_SET_STARTERS, ASK_STARTERS, ASK_SUBJECT_STARTERS } from './askCopy';
import { askChangeKindGlyph, askStarterGlyph } from './askStarterGlyphs';

const names = new Set<string>(ASK_GLYPH_NAMES);

describe('askStarterGlyph', () => {
  const all = [...ASK_STARTERS, ...ASK_SET_STARTERS, ...ASK_SHOP_SET_STARTERS, ...ASK_SUBJECT_STARTERS, ...ASK_MORE_MOODS,
    ...ASK_CROP_FOLLOW_UPS, ...ASK_ENGINE_STARTERS, ...ASK_IMAGE_STARTERS, ASK_CLEAN_UP_TEXT_STARTER, ...ASK_FOLLOW_UPS];
  it('gives every starter that is an edit a glyph that exists', () => {
    for (const starter of all) {
      const glyph = askStarterGlyph(starter);
      if (starter.id === 'undo') expect(glyph).toBeNull();
      else expect(names.has(glyph ?? ''), starter.id).toBe(true);
    }
  });
  it('maps the named kinds and leaves unknown ids without one', () => {
    expect(askStarterGlyph({ id: 'remove' })).toBe('remove');
    expect(askStarterGlyph({ id: 'clean-up-text' })).toBe('cleanUp');
    expect(askStarterGlyph({ id: 'recolor' })).toBe('recolour');
    expect(askStarterGlyph({ id: 'contact-shadow' })).toBe('add');
    expect(askStarterGlyph({ id: 'tighter' })).toBe('reframe');
    expect(askStarterGlyph({ id: 'noir' })).toBe('tone');
    expect(askStarterGlyph({ id: '' })).toBeNull();
  });
});

describe('askChangeKindGlyph', () => {
  it('maps every named kind to a glyph that exists and falls back to the spark', () => {
    for (const kind of ['exposure', 'curves', 'temperature', 'color-range', 'crop', 'frame-subject', 'mark-removal', 'color-fill', 'floor-shadow', 'sharpen', 'pixelate', 'other-kind'])
      expect(names.has(askChangeKindGlyph(kind)), kind).toBe(true);
    expect(askChangeKindGlyph('other-kind')).toBe('spark');
    expect(askChangeKindGlyph('mark-removal')).toBe('remove');
  });
});
