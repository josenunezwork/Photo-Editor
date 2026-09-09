import { describe, expect, it } from 'vitest';

import { createTextContent } from '@/model/Layer';

import { tryNormalizeTextUpdate } from './textStateHelpers';

describe('tryNormalizeTextUpdate', () => {
  it('rebases legacy content replacements without dropping the current run sidecars', () => {
    const current = {
      ...createTextContent(80, 40),
      content: 'ab',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    };

    const result = tryNormalizeTextUpdate(current, { content: 'axb' }, 80, 40);

    expect(result).toMatchObject({ ok: true, text: { content: 'axb', runs: [{ start: 0, end: 3, style: { bold: true } }] } });
  });

  it('keeps absent and explicitly-cleared style sidecars distinct', () => {
    const current = {
      ...createTextContent(80, 40),
      content: 'ab',
      runs: [{ start: 0, end: 2, style: { bold: true } }],
    };

    const retained = tryNormalizeTextUpdate(current, { content: 'axb' }, 80, 40);
    const cleared = tryNormalizeTextUpdate(current, { content: 'axb', runs: undefined }, 80, 40);

    expect(retained.ok && retained.text.runs).toHaveLength(1);
    expect(cleared).toMatchObject({ ok: true, text: { content: 'axb' } });
    expect(cleared.ok && cleared.text.runs).toBeUndefined();
  });
});
