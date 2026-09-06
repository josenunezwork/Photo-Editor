// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { correctionCandidateFixture } from '@/lib/automation/agent/creative/creativeSessionTestFixtures';
import type { CreativeMemoryEventV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { saveProject } from '@/lib/library/libraryDb';
import * as creativeDb from '@/lib/library/creativeExampleDb';
import { appendCreativeMemoryEventV1, loadCreativeExamplesV1 } from '@/lib/library/creativeExampleDb';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createCreativeReferenceHostV1, CREATIVE_REFERENCE_HOST_COPY as copy } from './creativeReferenceHost';
import { CREATIVE_REFERENCE_COPY as referenceCopy } from './referenceCopy';
import { CreativeReferencesPanel } from './CreativeReferencesPanel';

beforeEach(async () => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({ ...await probeAiExampleEncodedDimensions(blob, blob.type), close() {} }));
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:owned');
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    drawImage: vi.fn(), getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4).fill(128) }),
  }) as unknown as CanvasRenderingContext2D);
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('connects explicit Save, reviewed Use and actual Delete controls to the real Library adapter', async () => {
  const onPropose = vi.fn(() => true);
  const capture = vi.fn(async () => new Blob([new Uint8Array(encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }))], { type: 'image/png' }));
  const host = createCreativeReferenceHostV1({
    getSaveContext: () => ({ projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 } }),
    captureCurrentPreview: capture, onPropose,
  });
  const view = render(<CreativeReferencesPanel host={host} projectId="project" />);
  await waitFor(() => expect(screen.getByRole('button', { name: copy.save }).hasAttribute('disabled')).toBe(false));
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: copy.save }));
  await screen.findByRole('button', { name: referenceCopy.useExample });
  expect(capture).toHaveBeenCalledOnce();
  expect(onPropose).not.toHaveBeenCalled();
  expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', events: [] });
  fireEvent.click(screen.getByRole('button', { name: referenceCopy.useExample }));
  await waitFor(() => expect(onPropose).toHaveBeenCalledExactlyOnceWith({ templateId: 'temperature-v1', temperaturePermille: 180 }));
  fireEvent.click(screen.getByRole('button', { name: referenceCopy.deleteExample }));
  await waitFor(() => expect(screen.queryByRole('button', { name: referenceCopy.useExample })).toBeNull());
  expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [], events: [] });
  view.unmount(); host.dispose();
});

it('borrows a named trusted version and persists a witnessed preference only through its explicit control', async () => {
  const candidate = correctionCandidateFixture();
  const context = { source: candidate.identity.source, parent: candidate, ownership: candidate.ownership, region: candidate.region! };
  let trusted = true;
  const onBorrow = vi.fn(() => true);
  const host = createCreativeReferenceHostV1({
    getSaveContext: () => ({ projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 } }),
    captureCurrentPreview: async () => new Blob([new Uint8Array(encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }))], { type: 'image/png' }),
    onPropose: vi.fn(() => true), getBorrowContext: () => context,
    borrowPort: { resolveBorrowSource: () => trusted ? candidate : null, readTemperature: () => 80 }, onBorrow,
  });
  await host.load('project'); await host.saveCurrent();
  const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'choice', exampleId: host.getSnapshot().examples[0]!.id, settlementId: 'settlement', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 100 };
  const view = render(<CreativeReferencesPanel host={host} projectId="project" borrowChoices={[{ candidateId: candidate.identity.candidateId, label: 'Earlier Warmth' }]} preferenceChoices={[{ label: 'Use This Warmth', event }]} />);
  await waitFor(() => expect(screen.getByRole('button', { name: copy.save }).hasAttribute('disabled')).toBe(false));
  expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', events: [] });
  expect(onBorrow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: copy.borrowAction('Earlier Warmth') }));
  await screen.findByText(copy.borrowed);
  expect(onBorrow).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ temperaturePermille: 80, parentCandidateId: candidate.identity.candidateId, referenceCandidateId: candidate.identity.referenceCandidateId }));
  onBorrow.mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: copy.borrowAction('Earlier Warmth') }));
  await screen.findByText(copy.borrowRefused);
  expect(onBorrow).toHaveBeenCalledTimes(2);
  trusted = false;
  fireEvent.click(screen.getByRole('button', { name: copy.borrowAction('Earlier Warmth') }));
  await screen.findByText(copy.borrowRefused);
  expect(onBorrow).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: copy.preferenceAction('Use This Warmth') }));
  await screen.findByText(copy.preferenceSaved);
  expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', events: [event] });
  for (let i = 0; i < 99; i++) await appendCreativeMemoryEventV1('project', 'assignment', { ...event, eventId: `event-${i}`, settlementId: `settlement-${i}` });
  await act(async () => { await host.revoke('unrecorded'); });
  await screen.findByText(copy.memoryPaused);
  expect(screen.getByRole('button', { name: copy.preferenceAction('Use This Warmth') }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('button', { name: copy.save }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByRole('button', { name: referenceCopy.useExample }).hasAttribute('disabled')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: referenceCopy.deleteExample }));
  await waitFor(() => expect(screen.queryByRole('button', { name: copy.preferenceAction('Use This Warmth') })).toBeNull());
  view.unmount(); host.dispose();
});

it('keeps failed withdrawal visible after a refresh instead of announcing saved preference success', async () => {
  const host = createCreativeReferenceHostV1({
    getSaveContext: () => ({ projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 } }),
    captureCurrentPreview: async () => null, onPropose: () => true,
  });
  const view = render(<CreativeReferencesPanel host={host} projectId="project" />);
  await screen.findByText(copy.loaded);
  vi.spyOn(creativeDb, 'revokeCreativeMemorySettlementV1').mockResolvedValueOnce({ code: 'refused', reason: 'corrupt-store' });
  await act(async () => { expect(await host.revoke('kept')).toBe(false); });
  await screen.findByText(copy.withdrawalFailed);
  fireEvent.click(screen.getByRole('button', { name: copy.refresh }));
  await screen.findByText(copy.loaded);
  expect(screen.getByRole('alert').textContent).toBe(copy.withdrawalFailed);
  view.unmount(); host.dispose();
});
