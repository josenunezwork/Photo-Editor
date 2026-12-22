import type { AskGlyphName } from '@/ui/primitives/askGlyphs';

const KIND_BY_STARTER: Readonly<Record<string, AskGlyphName>> = Object.freeze({
  remove: 'remove', 'clean-up-text': 'cleanUp', recolor: 'recolour',
  'white-background': 'background', 'subject-white-background': 'background', 'blur-background': 'background',
  'darken-background': 'background', 'set-white-background': 'background',
  'contact-shadow': 'add', 'set-even-lighting': 'relight', brighter: 'relight',
  tighter: 'reframe', wider: 'reframe', landscape: 'reframe',
});

/** `undo` is not an edit; every other starter, mood and follow-up is a tone-level change when no kind names it. */
const NO_KIND = new Set(['undo']);

/** The family glyph naming the kind of edit a starter chip will do, or null for an id with no kind (undo, unknown). */
export function askStarterGlyph(starter: Readonly<{ id: string }>): AskGlyphName | null {
  const named = KIND_BY_STARTER[starter.id];
  if (named) return named;
  return NO_KIND.has(starter.id) || !starter.id ? null : 'tone';
}
