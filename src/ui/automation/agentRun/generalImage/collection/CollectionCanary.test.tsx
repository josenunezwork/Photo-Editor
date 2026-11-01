// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionCanary } from './CollectionCanary';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const snapshot = { fence: { projectId: 'project', collectionId: 'collection' }, manifest: { method: { definition: { schema: 'general-image-method-v3' } }, members: [{ memberId: 'unsupported', index: 0 }, { memberId: 'first-eligible', index: 1 }] }, parentReceipt: { canaryMemberId: 'first-eligible' } } as unknown as GeneralImageCollectionSnapshot;
const png = new Blob(['png'], { type: 'image/png' });
const token = { source: png, result: png, overlay: png };
beforeEach(() => vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:checked'), revokeObjectURL: vi.fn() }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function setup(overlay: Blob | null = png, selectedSnapshot = snapshot) {
  const current = vi.fn(async () => true);
  const store = { readPage: vi.fn(async () => [{ memberId: selectedSnapshot.parentReceipt!.canaryMemberId, revision: 2 }]), readCanary: vi.fn(async () => ({ ...token, overlay })), isCanaryCurrent: current } as unknown as GeneralImageCollectionStorePort;
  const proceed = vi.fn(async () => {});
  render(<CollectionCanary snapshot={selectedSnapshot} store={store} busy={false} onContinue={proceed} />);
  return { store, current, proceed };
}

describe('collection expert canary checkpoint', () => {
  it('reviews the settled worker-selected sample member instead of choosing the first member in the browser', async () => {
    const selected = { ...snapshot, manifest: { ...snapshot.manifest, members: [{ memberId: 'first', index: 0 }, { memberId: 'second', index: 1 }], canaryPolicy: { kind: 'sample-trial', memberIds: ['first', 'second'] } }, selection: { status: 'selected' }, parentReceipt: { canaryMemberId: 'second', selection: { state: 'selected', settlement: { chosenMemberId: 'second', chosenIndex: 1 } } } } as unknown as GeneralImageCollectionSnapshot;
    const { store, proceed } = setup(png, selected);
    await screen.findByRole('img', { name: COPY.result });
    expect(store.readCanary).toHaveBeenCalledWith({ fence: selected.fence, memberId: 'second', expectedRevision: 2 });
    expect(proceed).not.toHaveBeenCalled();
  });

  it('reads the actual first eligible member and requires explicit Continue over current checked support', async () => {
    const { store, proceed } = setup();
    await screen.findByRole('img', { name: COPY.support });
    expect(store.readPage).toHaveBeenCalledWith({ fence: snapshot.fence, offset: 1, limit: 1 });
    expect(store.readCanary).toHaveBeenCalledWith({ fence: snapshot.fence, memberId: 'first-eligible', expectedRevision: 2 });
    expect(proceed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    await waitFor(() => expect(proceed).toHaveBeenCalledWith(expect.objectContaining(token)));
  });
  it('refuses continuation when the V3 support overlay is absent', async () => {
    const { proceed } = setup(null);
    expect(await screen.findByText(COPY.previewUnavailable)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.continue }) as HTMLButtonElement).disabled).toBe(true);
    expect(proceed).not.toHaveBeenCalled();
  });
  it('rechecks currentness after the user inspects the canary', async () => {
    const { current, proceed } = setup();
    await screen.findByRole('img', { name: COPY.support });
    current.mockResolvedValue(false);
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    expect(await screen.findByText(COPY.previewUnavailable)).toBeTruthy();
    expect(proceed).not.toHaveBeenCalled();
  });
});
