// @vitest-environment jsdom
// The Send card names the open project's saved Looks exactly when Start would send them to the planner.
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { GeneralImageMethodVersion, GeneralImageSelectedMethodEvidence } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { GENERAL_IMAGE_SEND_CARD_COPY as CARD } from './generalImageSendCardCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const store = vi.hoisted(() => ({ listProjectMethods: vi.fn(), saveProjectMethod: vi.fn(), deleteProjectMethod: vi.fn() }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => store);

const TOKEN = 'ab'.repeat(32);
const source: GeneralImageAsset = { id: 'source', name: 'Photo.png', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const worker: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'local', runtime: 'ready', provider: 'openai', model: 'terra', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
const idle: GeneralImageTaskView = { taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000, modelReceipts: [], error: null };

const look: GeneralImageMethodVersion = { methodId: 'look-1', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null,
  definition: { schema: 'general-image-method-v1', name: 'Bright shelf', purpose: 'Brighten the shelf', appliesWhen: 'A shelf', excludes: 'Glass', guidance: 'Protect the product.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } };
const evidence = (qualified: boolean) => [{ methodId: look.methodId, contentDigest: look.contentDigest, sourceDigest: 'c'.repeat(64), ...(qualified ? { qualification: {} } : {}) }] as unknown as readonly GeneralImageSelectedMethodEvidence[];

async function openCard(methods: readonly GeneralImageMethodVersion[], projectId: string | null = 'project-1', selectedEvidence: readonly GeneralImageSelectedMethodEvidence[] = []) {
  store.listProjectMethods.mockResolvedValue({ status: 'ready', methods, selectedEvidence, fence: { incarnation: 'i', epoch: 'e' } });
  const start = vi.fn(async (_input: GeneralImageTaskInput) => {});
  const controller = { getSnapshot: () => idle, subscribe: () => () => {}, start, stop: vi.fn(), dispose: vi.fn(), setPace: vi.fn() } as unknown as GeneralImageTaskController;
  render(<TooltipProvider><GeneralImageTaskPanel initialGoal="Brighten the shelf" confirmFromAsk reviewBeforeSend projectId={projectId} projects={[{ id: 'project-1', name: 'Campaign' }]} onClose={vi.fn()} pairWorker={vi.fn(async () => ({ controller, status: worker }))}
    readAsset={vi.fn(async () => source)} captureCurrentPhoto={vi.fn(async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, asset: source }))}
    previewPhoto={() => 'data:image/png;base64,AAAA'} /></TooltipProvider>);
  await waitFor(() => expect(document.querySelector('[data-general-image-send-planner-recipient]')).not.toBeNull());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  const planner = document.querySelector('[data-general-image-send-planner-recipient]')!.textContent!;
  const send = screen.getByRole('button', { name: CARD.sendWithoutPhoto }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(start).toHaveBeenCalled());
  return { planner, sent: start.mock.calls[0]![0].selectedMethods ?? [] };
}

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'C12') }));
  window.history.replaceState(null, '', `/#engine=${TOKEN}`);
  act(() => { generalImageSessionSetup.consumeOfferFromLocation(); });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  generalImageSessionSetup.clear();
  window.history.replaceState(null, '', '/');
  act(() => useEditorStore.setState({ document: null }));
  store.listProjectMethods.mockReset();
});

it('names them when the open project has a tested Look that goes along', async () => {
  const { planner, sent } = await openCard([look], 'project-1', evidence(true));
  expect(sent.map(method => method.methodId)).toEqual([look.methodId]);
  expect(planner).toMatch(/Look names and descriptions/u);
});

it('says nothing about a Look the engine keeps from the planner: an untested one', async () => {
  const { planner } = await openCard([look], 'project-1', evidence(false));
  expect(planner).not.toMatch(/Look/u);
});

it('says nothing about a device recipe, which Start leaves out unless it is picked by hand', async () => {
  const { planner, sent } = await openCard([await sampleTestVersion()]);
  expect(sent).toEqual([]);
  expect(planner).not.toMatch(/Look/u);
});

it.each([['a project with no Looks', 'project-1'], ['no open project', null]] as const)('says nothing about Looks for %s', async (_, projectId) => {
  const { planner, sent } = await openCard([], projectId);
  expect(store.listProjectMethods.mock.calls.length > 0).toBe(projectId !== null);
  expect(sent).toEqual([]);
  expect(planner).not.toMatch(/Look/u);
});
