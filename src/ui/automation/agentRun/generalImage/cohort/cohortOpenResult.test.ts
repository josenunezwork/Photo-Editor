import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { createCohortOpenGate, type CohortOpenInput } from './cohortOpenResult';

async function fixture() {
  const rgba = new Uint8Array([1, 9, 253, 1, 44, 55, 66, 0]);
  const bytes = encodeRgba8Png({ width: 2, height: 1, data: rgba });
  const result = { fence: { projectId: 'project-1', cohortId: 'cohort-1', projectIncarnation: 'inc', cohortEpoch: 'cohort-epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 }, itemId: 'item-1', revision: 1,
    identity: { cohortId: 'cohort-1', itemId: 'item-1', manifestDigest: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), candidatePixelDigest: await digestGeneralImagePixelBytes(rgba), candidatePngDigest: await sha256Bytes(bytes), methodContentDigest: 'c'.repeat(64), invocationDigest: 'd'.repeat(64), visualRequirementsDigest: 'e'.repeat(64) },
    reviewReceiptId: 'review-1', png: new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' }) };
  const store = { readReadyResult: vi.fn(async () => result), isReadyResultCurrent: vi.fn(async () => true), markOpened: vi.fn(async () => {}), withLease: vi.fn(async (_id, action) => action({})) } as unknown as CohortOpenInput['store'];
  const openFile = vi.fn(async (_file: File, _mode: 'open'): Promise<unknown> => ({ opened: true }));
  return { rgba, result, store, input: { projectId: 'project-1', cohortId: 'cohort-1', itemId: 'item-1', name: 'photo.jpg', store, openFile }, openFile };
}

describe('cohort result opening', () => {
  it('opens a verified ready PNG into a new document with exact alpha and records only a confirmed open', async () => {
    const { rgba, input, openFile, store } = await fixture();
    expect(await createCohortOpenGate().open(input)).toBe('opened');
    const [openedFile, mode] = openFile.mock.calls[0]!;
    expect(mode).toBe('open'); expect(openedFile.name).toBe('photo.png');
    expect((await decodeRgba8Png(new Uint8Array(await openedFile.arrayBuffer()))).data).toEqual(rgba);
    expect(store.markOpened).toHaveBeenCalledTimes(1);
  });
  it('does not mark an unstructured or refused open as successful', async () => {
    const { input, store } = await fixture();
    expect(await createCohortOpenGate().open({ ...input, openFile: async () => undefined })).toBe('failed');
    expect(await createCohortOpenGate().open({ ...input, openFile: async () => ({ opened: false }) })).toBe('failed');
    expect(await createCohortOpenGate().open({ ...input, openFile: async () => Object.create({ opened: true }) })).toBe('failed');
    expect(store.markOpened).not.toHaveBeenCalled();
  });
  it('refuses changed pixels and stale lifecycle without opening', async () => {
    const { input, result, openFile, store } = await fixture();
    const altered = { ...result, identity: { ...result.identity, candidatePixelDigest: '0'.repeat(64) } };
    vi.mocked(store.readReadyResult).mockResolvedValueOnce(altered);
    expect(await createCohortOpenGate().open(input)).toBe('unavailable');
    vi.mocked(store.isReadyResultCurrent).mockResolvedValueOnce(false);
    expect(await createCohortOpenGate().open(input)).toBe('unavailable');
    expect(openFile).not.toHaveBeenCalled();
  });
  it('revokes a pending gesture and permits a fresh gesture after Stop', async () => {
    const { input, result, store, openFile } = await fixture();
    let resolveRead: ((value: typeof result) => void) | undefined;
    vi.mocked(store.readReadyResult).mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve; }));
    const gate = createCohortOpenGate(); const pending = gate.open(input);
    gate.revoke(); resolveRead!(result);
    expect(await pending).toBe('cancelled'); expect(openFile).not.toHaveBeenCalled();
    expect(await gate.open(input)).toBe('opened');
  });
  it('does not dispatch an open when a permit is revoked during the final row check', async () => {
    const { input, store, openFile } = await fixture();
    let resolveCheck: ((current: boolean) => void) | undefined;
    vi.mocked(store.isReadyResultCurrent).mockImplementationOnce(() => new Promise(resolve => { resolveCheck = resolve; }));
    const gate = createCohortOpenGate(); const pending = gate.open(input);
    await vi.waitFor(() => expect(resolveCheck).toBeTypeOf('function'));
    gate.revoke(); resolveCheck!(true);
    expect(await pending).toBe('cancelled');
    expect(openFile).not.toHaveBeenCalled();
  });
  it('falls back to a fresh lease when live bookkeeping is no longer available', async () => {
    const { input, store } = await fixture();
    expect(await createCohortOpenGate().open({ ...input, markOpened: async () => { throw new Error('Lease ended'); } })).toBe('opened');
    expect(store.withLease).toHaveBeenCalledOnce();
    expect(store.markOpened).toHaveBeenCalledOnce();
  });
  it('uses a live controller bookkeeping port before requesting another lease', async () => {
    const { input, store } = await fixture(); const markOpened = vi.fn(async () => true);
    expect(await createCohortOpenGate().open({ ...input, markOpened })).toBe('opened');
    expect(markOpened).toHaveBeenCalledOnce(); expect(store.withLease).not.toHaveBeenCalled();
  });
});
