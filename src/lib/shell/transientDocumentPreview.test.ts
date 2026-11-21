import { describe, expect, it, vi } from 'vitest';

import {
  createTransientDocumentPreview,
  documentForTransientDocumentPreview,
  transientDocumentPreviewIsCurrent,
  transientDocumentPreviewMatchesLease,
  type TransientDocumentPreviewShowRequest,
} from '@/lib/shell/transientDocumentPreview';
import { makeSingleLayerDocument } from '@/test/factories';
import type { Document } from '@/model/Document';

const presentation = Object.freeze({
  announceCleared: 'cleared',
  announceShown: 'shown',
  visualLabel: 'label',
});

function showRequest(
  sourceDocument: Document,
  previewDocument: Document,
  overrides: Partial<TransientDocumentPreviewShowRequest> = {},
): TransientDocumentPreviewShowRequest {
  return Object.freeze({
    kind: 'show' as const,
    ownerToken: 'owner-1',
    sourceDocument,
    previewDocument,
    affectedEffectNodeIds: Object.freeze<string[]>([]),
    presentation,
    ...overrides,
  }) as TransientDocumentPreviewShowRequest;
}

/** A derived after-shape: a new object at the same id/revision/dimensions. */
function derived(source: Document): Document {
  return { ...source, layers: [...source.layers] };
}

describe('createTransientDocumentPreview', () => {
  it('admits a derived document and renders it at the transient revision', () => {
    const source = makeSingleLayerDocument();
    const preview = derived(source);

    const lease = createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', -2);

    expect(lease).not.toBeNull();
    expect(lease!.leaseToken).toBe('lease-1');
    expect(lease!.documentId).toBe(source.id);
    expect(lease!.baseRevision).toBe(source.revision);
    expect(lease!.renderRevision).toBe(-2);
    expect(lease!.previewDocument.revision).toBe(-2);
    expect(lease!.previewDocument.layers).toEqual(preview.layers);
    // The derived object itself is never mutated by admission.
    expect(preview.revision).toBe(source.revision);
  });

  it('refuses an ABA source: a different object carrying the same id and revision', () => {
    const source = makeSingleLayerDocument();
    // Same id, same revision, different object — the operator replaced the
    // document between derivation and admission.
    const impostor: Document = { ...source, layers: [...source.layers] };
    const preview = derived(impostor);

    expect(createTransientDocumentPreview(source, showRequest(impostor, preview), 'lease-1', -2)).toBeNull();
    expect(impostor.id).toBe(source.id);
    expect(impostor.revision).toBe(source.revision);
  });

  it('refuses when the live document is not the exact source object', () => {
    const source = makeSingleLayerDocument();
    const live: Document = { ...source };
    const preview = derived(source);

    expect(createTransientDocumentPreview(live, showRequest(source, preview), 'lease-1', -2)).toBeNull();
  });

  it('refuses a committed-revision drift between source and preview', () => {
    const source = makeSingleLayerDocument();
    const preview: Document = { ...derived(source), revision: source.revision + 1 };

    expect(createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', -2)).toBeNull();
  });

  it('refuses a document-id drift between source and preview', () => {
    const source = makeSingleLayerDocument();
    const preview: Document = { ...derived(source), id: source.id + '-other' };

    expect(createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', -2)).toBeNull();
  });

  it('refuses dimension and DPI drift', () => {
    const source = makeSingleLayerDocument();

    expect(createTransientDocumentPreview(source, showRequest(source, { ...derived(source), width: source.width + 1 }), 'lease-1', -2)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, { ...derived(source), height: source.height + 1 }), 'lease-1', -2)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, { ...derived(source), dpi: source.dpi + 1 }), 'lease-1', -2)).toBeNull();
  });

  it('admits a dimension-changed preview only when allowDimensionChange is explicitly set', () => {
    const source = makeSingleLayerDocument();
    const expanded = { ...derived(source), width: 100, height: 100 };
    const req = showRequest(source, expanded);
    const optedIn = { ...req, presentation: { ...req.presentation, allowDimensionChange: true } };
    const lease = createTransientDocumentPreview(source, optedIn, 'lease-1', -2);
    expect(lease).not.toBeNull();
    expect(lease!.previewDocument.width).toBe(100);
    expect(lease!.previewDocument.height).toBe(100);
    expect(lease!.presentation.allowDimensionChange).toBe(true);
    // DPI drift is still refused even with allowDimensionChange.
    expect(createTransientDocumentPreview(source, { ...optedIn, previewDocument: { ...expanded, dpi: source.dpi + 1 } }, 'lease-1', -2)).toBeNull();
  });

  it('refuses the source object as its own preview', () => {
    const source = makeSingleLayerDocument();

    expect(createTransientDocumentPreview(source, showRequest(source, source), 'lease-1', -2)).toBeNull();
  });

  it('refuses a reserved or non-transient render revision', () => {
    const source = makeSingleLayerDocument();
    const preview = derived(source);

    expect(createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', -1)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', 0)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', 7)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview), 'lease-1', -2.5)).toBeNull();
  });

  it('refuses an empty lease or owner token', () => {
    const source = makeSingleLayerDocument();
    const preview = derived(source);

    expect(createTransientDocumentPreview(source, showRequest(source, preview), '', -2)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview, { ownerToken: '' }), 'lease-1', -2)).toBeNull();
  });

  it('refuses a duplicated or non-string affected effect node id', () => {
    const source = makeSingleLayerDocument();
    const preview = derived(source);

    expect(createTransientDocumentPreview(source, showRequest(source, preview, { affectedEffectNodeIds: ['a', 'a'] }), 'lease-1', -2)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview, { affectedEffectNodeIds: [''] }), 'lease-1', -2)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview, { affectedEffectNodeIds: [1 as unknown as string] }), 'lease-1', -2)).toBeNull();
    expect(createTransientDocumentPreview(source, showRequest(source, preview, { affectedEffectNodeIds: ['a', 'b'] }), 'lease-1', -2)?.affectedEffectNodeIds).toEqual(['a', 'b']);
  });

  it('refuses a null current document', () => {
    const source = makeSingleLayerDocument();

    expect(createTransientDocumentPreview(null, showRequest(source, derived(source)), 'lease-1', -2)).toBeNull();
  });

  it('carries the presentation and the clear callback without invoking anything', () => {
    const source = makeSingleLayerDocument();
    const onCleared = vi.fn();
    const lease = createTransientDocumentPreview(
      source,
      showRequest(source, derived(source), { onCleared }),
      'lease-1',
      -3,
    );

    expect(lease!.presentation.visualLabel).toBe('label');
    expect(lease!.onCleared).toBe(onCleared);
    expect(onCleared).not.toHaveBeenCalled();
  });
});

describe('transientDocumentPreviewIsCurrent / documentForTransientDocumentPreview', () => {
  it('renders the speculative document only while the exact source object is live', () => {
    const source = makeSingleLayerDocument();
    const lease = createTransientDocumentPreview(source, showRequest(source, derived(source)), 'lease-1', -2)!;

    expect(transientDocumentPreviewIsCurrent(lease, source)).toBe(true);
    expect(documentForTransientDocumentPreview(source, lease)).toBe(lease.previewDocument);

    const committed: Document = { ...source, revision: source.revision + 1 };
    expect(transientDocumentPreviewIsCurrent(lease, committed)).toBe(false);
    expect(documentForTransientDocumentPreview(committed, lease)).toBe(committed);

    // ABA again: same id and revision, different object.
    const aba: Document = { ...source };
    expect(transientDocumentPreviewIsCurrent(lease, aba)).toBe(false);
    expect(documentForTransientDocumentPreview(aba, lease)).toBe(aba);
  });

  it('is a referential no-op with no lease', () => {
    const source = makeSingleLayerDocument();

    expect(transientDocumentPreviewIsCurrent(null, source)).toBe(false);
    expect(documentForTransientDocumentPreview(source, null)).toBe(source);
  });
});

describe('transientDocumentPreviewMatchesLease', () => {
  it('requires both the owner token and the exact lease token', () => {
    const source = makeSingleLayerDocument();
    const lease = createTransientDocumentPreview(source, showRequest(source, derived(source)), 'lease-2', -2)!;

    expect(transientDocumentPreviewMatchesLease(lease, 'owner-1', 'lease-2')).toBe(true);
    // A StrictMode cleanup holding the previous lease must not clear this one.
    expect(transientDocumentPreviewMatchesLease(lease, 'owner-1', 'lease-1')).toBe(false);
    expect(transientDocumentPreviewMatchesLease(lease, 'owner-2', 'lease-2')).toBe(false);
    expect(transientDocumentPreviewMatchesLease(null, 'owner-1', 'lease-2')).toBe(false);
  });
});
