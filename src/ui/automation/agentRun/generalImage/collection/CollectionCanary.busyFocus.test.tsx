// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { CollectionCanary } from './CollectionCanary';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const snapshot = { fence: { projectId: 'project', collectionId: 'collection' }, manifest: { method: { definition: { schema: 'general-image-method-v3' } }, members: [{ memberId: 'm', index: 0 }] }, parentReceipt: { canaryMemberId: 'm' } } as unknown as GeneralImageCollectionSnapshot;
const png = new Blob(['png'], { type: 'image/png' });
beforeEach(() => vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:checked'), revokeObjectURL: vi.fn() }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps Continue focused and inert while the continuation runs, and a second click starts nothing', async () => {
  const store = { readPage: vi.fn(async () => [{ memberId: 'm', revision: 1 }]), readCanary: vi.fn(async () => ({ source: png, result: png, overlay: png })), isCanaryCurrent: vi.fn(async () => true) } as unknown as GeneralImageCollectionStorePort;
  let finish = () => {};
  const onContinue = vi.fn(() => new Promise<void>(done => { finish = done; }));
  render(<CollectionCanary snapshot={snapshot} store={store} busy={false} onContinue={onContinue} />);
  await screen.findByRole('img', { name: COPY.result });
  const button = screen.getByRole('button', { name: COPY.continue }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'));
  expect(document.activeElement).toBe(button);
  expect(button.disabled).toBe(false);
  fireEvent.click(button);
  expect(onContinue).toHaveBeenCalledTimes(1);
  finish();
  await waitFor(() => expect(button.hasAttribute('aria-disabled')).toBe(false));
});
