import { describe, expect, it } from 'vitest';

import { dialogCloseMeta } from './dialogMeta';

describe('dialogCloseMeta', () => {
  it('names the dialog being closed', () => {
    expect(dialogCloseMeta('New Document')).toEqual({
      ariaLabel: 'Close New Document dialog',
      tooltip: 'Close New Document (Esc)',
    });
  });

  it('trims dialog titles and supports custom shortcut labels', () => {
    expect(dialogCloseMeta('  Export As  ', 'Cmd+.')).toEqual({
      ariaLabel: 'Close Export As dialog',
      tooltip: 'Close Export As (Cmd+.)',
    });
  });

  it('falls back safely for untitled dialogs', () => {
    expect(dialogCloseMeta('   ')).toEqual({
      ariaLabel: 'Close dialog',
      tooltip: 'Close dialog (Esc)',
    });
  });
});
