import { describe, expect, it } from 'vitest';

import { folderImportMeta } from './StartSection';

describe('folderImportMeta', () => {
  it('offers real folder import only when directory picking is available', () => {
    expect(folderImportMeta(true)).toEqual({
      actionLabel: 'Import Folder',
      ariaLabel: 'Import a folder of images',
      subtitle: 'Open supported images in a folder',
      tooltip: 'Open every supported image in a folder',
    });
  });

  it('describes the multi-file-picker fallback without promising folder traversal', () => {
    const fallback = folderImportMeta(false);

    expect(fallback.actionLabel).toBe('Select Multiple Images');
    expect(fallback.ariaLabel).toBe('Select multiple images');
    expect(fallback.subtitle).toContain('multi-file picker');
    expect(fallback.tooltip).toContain('multi-file picker');
    expect(`${fallback.subtitle} ${fallback.tooltip}`.toLowerCase()).not.toContain('folder');
  });
});
