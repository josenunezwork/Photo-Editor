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
  it('formats 12 MP+ camera photographs as compact megapixels and web/catalogue assets as pixel dimensions', () => {
    expect(projectPhotoCardMetaLine({ width: 6016, height: 4016 })).toBe('24 MP');
    expect(projectPhotoCardMetaLine({ width: 5792, height: 8688 })).toBe('50 MP');
    expect(projectPhotoCardMetaLine({ width: 4000, height: 3000 })).toBe('12 MP');
    expect(projectPhotoCardMetaLine({ width: 1000, height: 1000 })).toBe('1000 × 1000 px');
    expect(projectPhotoCardMetaLine({ width: 525, height: 639 })).toBe('525 × 639 px');
    expect(projectPhotoCardMetaLine({ width: 320, height: 320 })).toBe('320 × 320 px');
    expect(projectPhotoCardMetaLine({ width: 320, height: 240 })).toBe('320 × 240 px');
    expect(projectPhotoCardMetaLine({ width: 0, height: 0 })).toBeNull();
  });

  it('appends saved version counts on the single metadata line and hides V<n> when look-kept', () => {
    const item = { title: 'watch-0', width: 6016, height: 4016, versions: [version('1')] };
    expect(projectPhotoCardMetaLine(item)).toBe('24 MP · V2');
    expect(projectPhotoCardMetaLine(item, { hideVersion: true })).toBe('24 MP');
    expect(projectPhotoCardMetaLine({ width: 1000, height: 1000, versions: [version('1')] }, { hideVersion: true })).toBe('1000 × 1000 px');
    expect(projectPhotoCardTooltip(item)).toBe('watch-0 · 6016 × 4016 px · 2 saved versions');
  });

  it('includes the original file when the first edit replaces a linked file source', () => {
    const originalHandle = { kind: 'file', name: 'watch-0.jpg' } as FileSystemFileHandle;
    const item = { title: 'watch-0', width: 6016, height: 4016, originalHandle };
    expect(projectPhotoCardMetaLine(item)).toBe('24 MP · V2');
    expect(projectPhotoCardTooltip(item)).toBe('watch-0 · 6016 × 4016 px · 2 saved versions');
  });
});
