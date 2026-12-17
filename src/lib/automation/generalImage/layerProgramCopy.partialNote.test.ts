import { describe, expect, it } from 'vitest';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY,
  layerProgramPartialDraftNote,
  partialDraftNoteExcerpt,
} from './layerProgramCopy';
import type { Doubt, Primitive } from './layerProgramTypes';

const NOTE = 'The shadow under the product is not visible. It should fall to the right.';
const FIRST = 'The shadow under the product is not visible.';

function doubt(primitive: Primitive, note = NOTE, about: Doubt['about'] = 'what'): Doubt {
  return { layerId: 'l-1', primitive, about, box: null, from: 'review', gating: true, note };
}

const STOPS = ['cannot-meet', 'unconfirmed-area', undefined] as const;

describe('layerProgramPartialDraftNote', () => {
  const expected: Record<string, string> = {
    'surface': COPY.partialDraftResidue,
    'seam': COPY.partialDraftResidue,
    'edit-effect': `Part of the change isn’t visible yet: ${FIRST}`,
    'protected-detail': COPY.partialDraftDetail,
    'intent': `The draft doesn’t fully match the request yet: ${FIRST}`,
  };
  const rows = Object.entries(expected).flatMap(([primitive, line]) => STOPS.map(stop => [primitive as Primitive, stop, line] as const));

  it.each(rows)('%s doubt with stop %s gets its own line', (primitive, stop, line) => {
    const want = stop === 'unconfirmed-area' ? `${COPY.partialDraftUnconfirmedArea} ${line}` : line;
    expect(layerProgramPartialDraftNote([doubt(primitive)], stop)).toBe(want);
  });

  it('keeps the outline line only for surface and seam doubts', () => {
    expect(COPY.partialDraftResidue).toMatch(/faint outline/u);
    for (const primitive of ['edit-effect', 'intent', 'protected-detail'] as const) {
      expect(layerProgramPartialDraftNote([doubt(primitive)], 'cannot-meet')).not.toMatch(/faint outline/u);
    }
  });

  it('treats a composition doubt about intent as an intent doubt and leaves other composition doubts unchanged', () => {
    expect(layerProgramPartialDraftNote([doubt('composition', NOTE, 'intent')], 'cannot-meet'))
      .toBe(`The draft doesn’t fully match the request yet: ${FIRST}`);
    expect(layerProgramPartialDraftNote([doubt('composition')], 'cannot-meet')).toBe(COPY.partialDraftUnfinished);
  });

  it('keeps the no-doubt fallbacks', () => {
    expect(layerProgramPartialDraftNote([], 'cannot-meet')).toBe(COPY.partialDraftUnfinished);
    expect(layerProgramPartialDraftNote([], 'unconfirmed-area')).toBe(COPY.partialDraftUnconfirmedArea);
    expect(layerProgramPartialDraftNote([])).toBe(COPY.partialDraftRetained);
  });

  it('joins mixed doubts in a fixed order and quotes only the first edit-effect note', () => {
    const line = layerProgramPartialDraftNote(
      [doubt('intent', 'Wrong colour.'), doubt('edit-effect', 'No visible shadow.'), doubt('edit-effect', 'Second.'), doubt('seam'), doubt('protected-detail')],
      'cannot-meet',
    );
    expect(line).toBe([
      COPY.partialDraftDetail,
      COPY.partialDraftResidue,
      'Part of the change isn’t visible yet: No visible shadow.',
      'The draft doesn’t fully match the request yet: Wrong colour.',
    ].join(' '));
  });

  it('drops the colon when the note is empty', () => {
    expect(layerProgramPartialDraftNote([doubt('edit-effect', '  \n ')])).toBe('Part of the change isn’t visible yet.');
    expect(layerProgramPartialDraftNote([doubt('intent', '<br/>')])).toBe('The draft doesn’t fully match the request yet.');
  });
});

describe('partialDraftNoteExcerpt', () => {
  it('cuts a note with newlines and markup to its first plain sentence', () => {
    expect(partialDraftNoteExcerpt('<b>Colour cast</b> on the **left** panel\nsecond line. More.')).toBe('Colour cast on the left panel.');
    expect(partialDraftNoteExcerpt('`Residue` remains.\n\nThen more.')).toBe('Residue remains.');
  });

  it('cuts a 500-character note to at most 120 characters', () => {
    const words = 'shade '.repeat(84).trim();
    const unbroken = 'x'.repeat(500);
    for (const note of [words, unbroken, `<i>${words}</i>\n${words}`]) {
      const excerpt = partialDraftNoteExcerpt(note);
      expect(excerpt.length).toBeLessThanOrEqual(120);
      expect(excerpt.endsWith('…')).toBe(true);
      expect(excerpt).not.toMatch(/[<>\n*`]/u);
    }
    const line = layerProgramPartialDraftNote([doubt('edit-effect', words)]);
    expect(line.length).toBeLessThanOrEqual('Part of the change isn’t visible yet: '.length + 120);
  });
});
