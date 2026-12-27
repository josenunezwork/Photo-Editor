import { describe, expect, it } from 'vitest';
import type { Document } from '@/model/Document';
import { inspectInitialLocalSubmissionV1 } from './askFastPath';

const document = { id: 'photo', revision: 1, width: 400, height: 300, selection: null,
  layers: [{ id: 'layer', type: 'raster', locked: false, visible: true, opacity: 1, blendMode: 'normal', hasMask: false }] } as unknown as Document;
const first = (text: string) => inspectInitialLocalSubmissionV1({ text, document, photoStatistics: null }).kind;

describe('the first answer before the photo is measured', () => {
  it('waits for the photo when the words say what is wrong with its light or color', () => {
    for (const text of ['One side is too dark', 'It’s too bright', 'It looks washed out', 'It looks yellow']) expect(first(text), text).toBe('admit-first');
  });
  it('still answers a plain step at once', () => {
    expect(first('Brighter')).toBe('instant-global-preview');
  });
});
