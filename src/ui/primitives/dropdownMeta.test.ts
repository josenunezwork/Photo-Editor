import { describe, expect, it } from 'vitest';

import { dropdownItemDisabledMeta } from './dropdownMeta';

describe('dropdownItemDisabledMeta', () => {
  it('does not add metadata for enabled menu items', () => {
    expect(dropdownItemDisabledMeta('Export As...', false, 'Open a document')).toEqual({
      ariaLabel: undefined,
      reasonLabel: null,
    });
  });

  it('marks disabled items as unavailable when no reason is known', () => {
    expect(dropdownItemDisabledMeta('Export As...', true, undefined)).toEqual({
      ariaLabel: 'Export As..., unavailable',
      reasonLabel: null,
    });
  });

  it('trims and exposes disabled reasons for visible badges and aria labels', () => {
    expect(dropdownItemDisabledMeta('Export As...', true, '  Open or create a document first  ')).toEqual({
      ariaLabel: 'Export As..., unavailable: Open or create a document first',
      reasonLabel: 'Open or create a document first',
    });
  });
});
