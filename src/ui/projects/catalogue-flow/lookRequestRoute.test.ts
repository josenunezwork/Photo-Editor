import { describe, expect, it } from 'vitest';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { lookRequestRoute } from './lookRequestRoute';

const baseLook: HandBuiltMethodSettings = {
  name: '',
  request: '',
  margin: 0.25,
  background: '#ffffff',
  shadow: 'keep',
  size: { width: 1600, height: 1600 },
};

describe('lookRequestRoute', () => {
  it('revises the look on the page when reviseHandBuiltLook understands the words', () => {
    const result = lookRequestRoute({
      words: 'light grey',
      look: { settings: baseLook },
    });
    expect(result).toEqual({
      kind: 'revise',
      settings: { ...baseLook, background: '#f2f2f2' },
      followsPhotos: false,
      changed: ['background'],
      line: 'Light gray background. Trying it on the 3 samples.',
    });
  });

  it('understands each default look-change phrasing and reflects the sample count', () => {
    for (const words of ['Light grey instead', 'Light gray instead']) {
      expect(lookRequestRoute({ words, look: { settings: baseLook } }), words).toMatchObject({
        kind: 'revise',
        settings: { background: '#f2f2f2' },
        line: 'Light gray background. Trying it on the 3 samples.',
      });
    }
    expect(lookRequestRoute({ words: 'More room', look: { settings: baseLook } })).toMatchObject({
      kind: 'revise',
      settings: { margin: 0.3 },
      line: 'More room. Trying it on the 3 samples.',
    });
    expect(lookRequestRoute({ words: 'Add a soft shadow', look: { settings: baseLook } })).toMatchObject({
      kind: 'revise',
      settings: { shadow: 'add' },
      line: 'Soft shadow. Trying it on the 3 samples.',
    });
    expect(lookRequestRoute({ words: 'Square 2000', look: { settings: baseLook, sampleCount: 1 } })).toMatchObject({
      kind: 'revise',
      settings: { size: { width: 2000, height: 2000 } },
      line: '2000 × 2000 px. Trying it on the 1 sample.',
    });
  });

  it('hands non-look requests to Ask with the words intact and no refusal text', () => {
    const words = 'remove the price sticker';
    const result = lookRequestRoute({ words, look: { settings: baseLook } });
    expect(result).toEqual({ kind: 'hand-to-ask', words });
    expect('reply' in result).toBe(false);
    expect('line' in result).toBe(false);
    expect('suggestions' in result).toBe(false);
  });

  it('preserves exact whitespace and casing on hand-to-ask, and hands off when there is no look on the page', () => {
    const words = '  Remove the price sticker on the jar  ';
    expect(lookRequestRoute({ words, look: { settings: baseLook } })).toEqual({ kind: 'hand-to-ask', words });
    expect(lookRequestRoute({ words: 'light grey', look: null })).toEqual({ kind: 'hand-to-ask', words: 'light grey' });
  });

  it('hands off without refusal text when the look already has the requested setting or words are blank', () => {
    expect(lookRequestRoute({ words: 'white background', look: { settings: baseLook } })).toEqual({
      kind: 'hand-to-ask',
      words: 'white background',
    });
    expect(lookRequestRoute({ words: '   ', look: { settings: baseLook } })).toEqual({
      kind: 'hand-to-ask',
      words: '   ',
    });
  });

  it('passes photoSize through for original size requests', () => {
    const result = lookRequestRoute({
      words: 'original size',
      look: { settings: baseLook, photoSize: { width: 4000, height: 3000 } },
    });
    expect(result).toMatchObject({
      kind: 'revise',
      followsPhotos: true,
      settings: { size: { width: 4000, height: 3000 } },
      line: 'Original size. Trying it on the 3 samples.',
    });
  });
});
