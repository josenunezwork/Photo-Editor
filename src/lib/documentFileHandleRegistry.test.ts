import { describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { bindDocumentFileHandle, documentFileHandleBindingMatches, getExactDocumentFileHandleForSave, unbindDocumentFileHandleExact } from './documentFileHandleRegistry';

describe('document file handle registry', () => {
  it('keeps handles process-local while exposing a presence-only proof', () => {
    const document = createBlankDocument(2, 2); const handle = {} as FileSystemFileHandle;
    expect(documentFileHandleBindingMatches('tab', document)).toBe(false);
    const binding = bindDocumentFileHandle('tab', document, handle);
    expect(documentFileHandleBindingMatches('tab', document)).toBe(true);
    expect(getExactDocumentFileHandleForSave('tab', document)).toBe(handle);
    expect(getExactDocumentFileHandleForSave('tab', createBlankDocument(2, 2))).toBeNull();
    expect(unbindDocumentFileHandleExact(binding)).toBe(true);
    expect(documentFileHandleBindingMatches('tab', document)).toBe(false);
  });
});
