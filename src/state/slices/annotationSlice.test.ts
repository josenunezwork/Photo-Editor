import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';

import { createAnnotationSlice } from './annotationSlice';

describe('annotationSlice', () => {
  it('normalizes points and records add, move, edit, and delete as reversible document maps', () => {
    let document = createDocument({ name: 'Notes', width: 100, height: 80 });
    const commits: Array<{ label: string; options: { coalesceKey?: string } | undefined }> = [];
    const commitDocumentChange = (label: string, buildNext: (current: typeof document) => typeof document, options?: { coalesceKey?: string }) => {
      document = buildNext(document);
      commits.push({ label, options });
    };
    const slice = createAnnotationSlice({
      get: () => ({ document }),
      commitDocumentChange,
      now: () => 123,
    });

    const id = slice.addAnnotation(120, -2, 'Initial note');
    expect(id).not.toBeNull();
    expect(document.annotations[0]).toMatchObject({ x: 100, y: 0, text: 'Initial note', createdAt: 123 });

    slice.moveAnnotation(id!, 40, 50);
    slice.updateAnnotationText(id!, 'Revised note');
    slice.deleteAnnotation(id!);

    expect(document.annotations).toEqual([]);
    expect(commits.map(({ label }) => label)).toEqual([
      'Add annotation', 'Move annotation', 'Edit annotation', 'Delete annotation',
    ]);
    expect(commits[1]?.options).toMatchObject({ coalesceKey: 'annotation-move:' + id });
    expect(commits[2]?.options).toMatchObject({ coalesceKey: 'annotation-text:' + id });
  });

  it('does not create an annotation for invalid coordinates or a missing document', () => {
    const commitDocumentChange = vi.fn();
    const missing = createAnnotationSlice({ get: () => ({ document: null }), commitDocumentChange });
    const document = createDocument({ name: 'Notes', width: 100, height: 80 });
    const invalid = createAnnotationSlice({ get: () => ({ document }), commitDocumentChange });

    expect(missing.addAnnotation(1, 1)).toBeNull();
    expect(invalid.addAnnotation(Number.NaN, 1)).toBeNull();
    expect(commitDocumentChange).not.toHaveBeenCalled();
  });
});
