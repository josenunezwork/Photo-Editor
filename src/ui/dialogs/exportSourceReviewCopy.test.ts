import { describe, expect, it } from 'vitest';
import { exportReviewedSourceLabel } from './exportSourceReviewCopy';

const source = { documentName: 'Honey jar', activeLayerName: 'Honey jar' } as never;

describe('export header words', () => {
  it('names only the photo for a whole-image export', () => {
    expect(exportReviewedSourceLabel(source, 'document')).toBe('“Honey jar”');
    expect(exportReviewedSourceLabel(source, 'layer')).toBe('“Honey jar” · layer “Honey jar”');
  });
});
