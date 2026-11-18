// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { ProjectMethodEngineCard } from './ProjectMethodEngineCard';
import type { ProjectMethodPreview } from './projectMethodAuthoringPreviews';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({ author: vi.fn(), ready: vi.fn(), prepare: vi.fn() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection, subscribe: () => () => undefined, discover: vi.fn(), connect: vi.fn(),
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageSessionSetup', () => ({ generalImageSessionSetup: { get: () => ({ pairingAddress: 'loopback-address' }), getOffer: () => null } }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createProjectMethodAuthoringClient: () => ({ author: mocks.author, ready: mocks.ready }) }));
vi.mock('./projectMethodAuthoringPreviews', () => ({ prepareProjectMethodPreviews: mocks.prepare }));

const ids = ['a', 'b', 'c'];
const project = { documents: [...ids, 'not-selected'].map(id => ({ id, title: `Photo ${id}` })) } as LibraryProject;
const previews: ProjectMethodPreview[] = ids.map((refId, index) => ({ refId, title: `Photo ${refId}`, byteDigest: refId,
  copy: { id: `sample-${index + 1}`, role: 'sample', width: 2, height: 2, dataUrl: `data:image/jpeg;base64,AAA${index}` } }));
let connection = { phase: 'connected', worker: { workerId: 'fixture' } };
const request = 'Centre each product';

beforeEach(() => {
  connection = { phase: 'connected', worker: { workerId: 'fixture' } };
  mocks.ready.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue(previews);
  mocks.author.mockImplementation(async (_input: ProjectMethodAuthoringRequest, _signal: AbortSignal, onCall: (call: number) => void) => {
    onCall(1);
    return { status: 'authored', spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } };
  });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('sends nothing on opening or reviewing and sends exactly the displayed copies once on confirmation', async () => {
  const onAuthored = vi.fn();
  render(<ProjectMethodEngineCard onAuthored={onAuthored} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  const review = await screen.findByRole('button', { name: COPY.engineReviewShare });
  expect(mocks.author).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: COPY.engineConfirm })).toHaveProperty('disabled', true);
  fireEvent.click(review);
  const shown = await screen.findAllByRole('img');
  expect(shown.map(img => img.getAttribute('src'))).toEqual(previews.map(preview => preview.copy.dataUrl));
  expect(mocks.author).not.toHaveBeenCalled();
  const confirm = screen.getByRole('button', { name: COPY.engineConfirm });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(onAuthored).toHaveBeenCalledOnce());
  expect(mocks.author).toHaveBeenCalledOnce();
  expect(mocks.author.mock.calls[0]?.[0]).toEqual({ version: PROJECT_METHOD_AUTHORING.version, runId: expect.any(String), request,
    samples: previews.map(preview => preview.copy), recipient: 'openai', confirmed: true, capMicros: 2_000_000 });
  expect(onAuthored).toHaveBeenCalledWith(expect.objectContaining({ status: 'authored' }), previews);
  expect(screen.getByText(COPY.engineSpend({ calls: 1, actualMicros: 1234, unsettledMicros: 0 }))).toBeTruthy();
});

it('explains a disconnected engine and keeps the confirmation disabled', () => {
  connection = { phase: 'absent', worker: { workerId: 'fixture' } };
  render(<ProjectMethodEngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  expect(screen.getByText(COPY.engineNotConnected)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.engineConfirm })).toHaveProperty('disabled', true);
  expect(mocks.author).not.toHaveBeenCalled();
});
