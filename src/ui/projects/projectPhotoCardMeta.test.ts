import { describe, expect, it } from 'vitest';

import type { LibraryDocumentVersion } from '@/lib/library/types';
import { projectPhotoCardMetaLine, projectPhotoCardTooltip } from './projectPhotoCardMeta';

const version = (id: string): LibraryDocumentVersion => ({
  id,
  tileDocumentId: `tile-${id}`,
  savedAt: 1,
  estimatedBytes: 1024,
  revisionAtSave: 1,
});

describe('projectPhotoCardMeta', () => {
  it('formats ordinary camera photographs as compact megapixels and small assets as dimensions', () => {
    expect(projectPhotoCardMetaLine({ width: 6016, height: 4016 })).toBe('24 MP');
    expect(projectPhotoCardMetaLine({ width: 5792, height: 8688 })).toBe('50 MP');
    expect(projectPhotoCardMetaLine({ width: 320, height: 240 })).toBe('320 × 240');
    expect(projectPhotoCardMetaLine({ width: 0, height: 0 })).toBeNull();
  });

  it('appends saved version counts on the single metadata line and spells full dimensions in the tooltip', () => {
    const item = { title: 'watch-0', width: 6016, height: 4016, versions: [version('1')] };
    expect(projectPhotoCardMetaLine(item)).toBe('24 MP · V2');
    expect(projectPhotoCardTooltip(item)).toBe('watch-0 · 6016 × 4016 px · 2 saved versions');
  });

  it('includes the original file when the first edit replaces a linked file source', () => {
    const originalHandle = { kind: 'file', name: 'watch-0.jpg' } as FileSystemFileHandle;
    const item = { title: 'watch-0', width: 6016, height: 4016, originalHandle };
    expect(projectPhotoCardMetaLine(item)).toBe('24 MP · V2');
    expect(projectPhotoCardTooltip(item)).toBe('watch-0 · 6016 × 4016 px · 2 saved versions');
  });
});
